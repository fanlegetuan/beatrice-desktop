/**
 * [INPUT]:  Which team chats are on screen, their events on the server and those the server sends as they happen.
 * [OUTPUT]: `chatRepliesOf`: the reply of each run of a chat as it is written; the anchors one can go back to or fork from.
 * [POS]:    `src/state/teamP2/`. Events are read once and then only what is new. Upstream: `main/team/teamConversation.ts`,
 *           `features/team/chat/useTeamConversation.ts`.
 */
import { signal } from "nsh";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { extractChatForkAnchors, fetchChatConversationEvents, type TeamChatForkAnchor, type TeamRawConversationEvent } from "../../transport/teamP2/chatApi";
import { fetchRunsBatch, type TeamConversationRunMetadata } from "../../transport/teamP2/issuesInboxApi";
import type { AwbSessionCredentials, SoloMessage, SoloMessageUsage } from "../../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import type { ConversationFile, ConversationReplies, RunChanges } from "./conversationReplies";

let conversationRepliesCtorPromise: Promise<typeof import("./conversationReplies").ConversationReplies> | null = null;
function loadConversationRepliesCtor(): Promise<typeof import("./conversationReplies").ConversationReplies> {
  if (!conversationRepliesCtorPromise) {
    conversationRepliesCtorPromise = import("./conversationReplies").then((m) => m.ConversationReplies);
  }
  return conversationRepliesCtorPromise;
}

/** As often as text that comes in is drawn. */
const DRAW_MS = 50;
/** Chats whose events are kept; the one not looked at for longest goes first. */
const KEPT = 8;

interface Conversation {
  replies: ConversationReplies | null;
  cursor: number;
  generation: string;
  revision: number;
  /** Under way; what is asked for meanwhile is read right after. */
  reading: Promise<void> | null;
  again: boolean;
  read: () => Promise<void>;
  hydrateRuns?: () => void;
  drawing?: ReturnType<typeof setTimeout>;
}

const conversations = new Map<string, Conversation>();
const runUsageCache = new Map<string, SoloMessageUsage>();
const runUsageInFlight = new Set<string>();

function finiteNonNeg(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function usageFromRunMetadata(run: TeamConversationRunMetadata): SoloMessageUsage | null {
  if (!run.completed_at || !run.usage || typeof run.usage !== "object") return null;
  const inputTokens = finiteNonNeg(run.usage.input_tokens);
  const outputTokens = finiteNonNeg(run.usage.output_tokens);
  const cacheReadTokens = finiteNonNeg(run.usage.cache_read_tokens);
  const cacheCreateTokens = finiteNonNeg(run.usage.cache_creation_tokens);
  const rawCost = run.usage.cost_usd;
  const costUsd = typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost > 0 ? rawCost : undefined;
  if (inputTokens + outputTokens + cacheReadTokens + cacheCreateTokens <= 0 && costUsd === undefined) {
    return null;
  }
  const rawDuration =
    run.started_at && run.completed_at ? Date.parse(run.completed_at) - Date.parse(run.started_at) : Number.NaN;
  const turnDurationMs = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : undefined;
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens > 0 || run.usage.cache_read_tokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheCreateTokens > 0 || run.usage.cache_creation_tokens !== undefined ? { cacheCreateTokens } : {}),
    ...(costUsd !== undefined ? { costUsd, costIsEstimate: true } : {}),
    ...(turnDurationMs !== undefined ? { turnDurationMs } : {}),
    ...(run.model ? { model: run.model } : {}),
  };
}

async function hydrateChatRunUsage(
  chatId: string,
  conversation: Conversation,
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (!conversation.replies) return;
  const completedIds = conversation.replies.completedRunIds();
  let appliedCached = false;
  for (const runId of completedIds) {
    const cached = runUsageCache.get(runId);
    if (cached && conversation.replies.applyRunUsage(runId, cached)) {
      appliedCached = true;
    }
  }
  if (appliedCached && conversations.get(chatId) === conversation) {
    draw(chatId, conversation);
  }
  const missing = completedIds.filter((id) => !runUsageCache.has(id) && !runUsageInFlight.has(id)).slice(0, 100);
  if (missing.length === 0) return;
  for (const id of missing) runUsageInFlight.add(id);
  const owner = captureAccountOwnership(creds);
  try {
    const rows = await fetchRunsBatch(creds, missing, refreshToken);
    if (!isAccountOwnershipCurrent(owner)) return;
    const changedChats = new Set<string>();
    for (const row of rows) {
      const usage = usageFromRunMetadata(row);
      if (!usage) continue;
      runUsageCache.set(row.id, usage);
      for (const [cid, conv] of conversations) {
        if (conv.replies?.applyRunUsage(row.id, usage)) changedChats.add(cid);
      }
    }
    for (const cid of changedChats) {
      const conv = conversations.get(cid);
      if (conv) draw(cid, conv);
    }
  } finally {
    for (const id of missing) runUsageInFlight.delete(id);
  }
}
const shown = new Map<string, number>();
const repliesByChat = signal<Record<string, ReadonlyMap<string, SoloMessage>>>({});
const changesByChat = signal<Record<string, ReadonlyMap<string, RunChanges>>>({});
const filesByChat = signal<Record<string, readonly ConversationFile[]>>({});
const NONE = new Map<string, never>();
const NO_FILES: readonly ConversationFile[] = [];

/** By the id of the run; empty until they have been read. */
export const chatRepliesOf = (chatId: string): ReadonlyMap<string, SoloMessage> => repliesByChat()[chatId] ?? NONE;

/** The files each run changed. */
export const chatChangesOf = (chatId: string): ReadonlyMap<string, RunChanges> => changesByChat()[chatId] ?? NONE;

/** Copies of files its tools touched. */
export const chatFilesOf = (chatId: string): readonly ConversationFile[] => filesByChat()[chatId] ?? NO_FILES;
export const chatCallSeq = (chatId: string, runId: string, callId: string): number | undefined => conversations.get(chatId)?.replies?.callSeq(runId, callId);

/** Per-chatId anchor/revision caches so Page, Docked, and Floating windows never clobber each other. */
export const chatForkAnchorsByChatId = signal<Record<string, TeamChatForkAnchor[]>>({});
export const chatEventsRevisionByChatId = signal<Record<string, number>>({});

/** A window shows the chat until the answer is called. */
export function showChatConversation(chatId: string): () => void {
  shown.set(chatId, (shown.get(chatId) ?? 0) + 1);
  return () => {
    const left = (shown.get(chatId) ?? 1) - 1;
    if (left > 0) shown.set(chatId, left);
    else shown.delete(chatId);
  };
}
export const isChatShown = (chatId: string): boolean => shown.has(chatId);

function draw(chatId: string, conversation: Conversation): void {
  clearTimeout(conversation.drawing);
  conversation.drawing = undefined;
  const replies = conversation.replies;
  if (conversations.get(chatId) !== conversation || !replies) return;
  repliesByChat.update((all) => ({ ...all, [chatId]: replies.replies() }));
  const changes = replies.changes();
  if (changes !== changesByChat()[chatId] && (changes.size > 0 || changesByChat()[chatId])) changesByChat.update((all) => ({ ...all, [chatId]: changes }));
  const files = replies.files();
  if (files !== (filesByChat()[chatId] ?? NO_FILES) && (files.length > 0 || filesByChat()[chatId])) filesByChat.update((all) => ({ ...all, [chatId]: files }));
}

function forgetOldest(): void {
  for (const [chatId, conversation] of conversations) {
    if (conversations.size <= KEPT) return;
    if (shown.has(chatId) || conversation.reading) continue;
    clearTimeout(conversation.drawing);
    conversations.delete(chatId);
    repliesByChat.update(({ [chatId]: _gone, ...rest }) => rest);
    changesByChat.update(({ [chatId]: _gone, ...rest }) => rest);
    filesByChat.update(({ [chatId]: _gone, ...rest }) => rest);
  }
}

async function readOn(chatId: string, conversation: Conversation, creds: AwbSessionCredentials, refreshToken?: RefreshTokenFn): Promise<void> {
  const owner = captureAccountOwnership(creds);
  const RepliesCtor = await loadConversationRepliesCtor();
  if (!isAccountOwnershipCurrent(owner) || conversations.get(chatId) !== conversation) return;
  conversation.replies ??= new RepliesCtor(chatId);
  for (;;) {
    const page = await fetchChatConversationEvents(creds, chatId, conversation.cursor, refreshToken);
    if (!isAccountOwnershipCurrent(owner) || conversations.get(chatId) !== conversation) return;
    // Another line of events, or fewer than were read: from the start.
    if (conversation.cursor > 0 && (page.generation !== conversation.generation || page.high_watermark < conversation.cursor)) {
      conversation.replies = new RepliesCtor(chatId);
      conversation.cursor = 0;
      conversation.generation = "";
      continue;
    }
    const before = conversation.cursor;
    conversation.replies.add(page.events.filter((event) => event.seq > before));
    conversation.cursor = Math.max(before, page.next_cursor, page.events.at(-1)?.seq ?? 0);
    conversation.generation = page.generation;
    conversation.revision = page.revision;
    if (conversation.cursor >= page.high_watermark || conversation.cursor === before) break;
  }
  const { anchors, revision } = extractChatForkAnchors({ events: [...conversation.replies.events], next_cursor: conversation.cursor, high_watermark: conversation.cursor, generation: conversation.generation, revision: conversation.revision });
  chatForkAnchorsByChatId.update((all) => ({ ...all, [chatId]: anchors }));
  chatEventsRevisionByChatId.update((all) => ({ ...all, [chatId]: revision }));
  draw(chatId, conversation);
  void hydrateChatRunUsage(chatId, conversation, creds, refreshToken).catch((err) =>
    reportSilentError("chat.runUsage", err),
  );
}

/** Reads what is new; fails when the server does not answer. */
export function loadChatConversation(creds: AwbSessionCredentials, chatId: string, refreshToken?: RefreshTokenFn): Promise<void> {
  const known = conversations.get(chatId);
  if (known?.reading) {
    known.again = true;
    return known.reading;
  }
  const conversation: Conversation = known ?? { replies: null, cursor: 0, generation: "", revision: 0, reading: null, again: false, read: () => Promise.resolve() };
  conversation.read = () => loadChatConversation(creds, chatId, refreshToken);
  conversation.hydrateRuns = () => {
    void hydrateChatRunUsage(chatId, conversation, creds, refreshToken).catch((err) =>
      reportSilentError("chat.runUsage", err),
    );
  };
  // The last of the map is the one looked at last.
  conversations.delete(chatId);
  conversations.set(chatId, conversation);
  const reading = (async () => {
    do {
      conversation.again = false;
      await readOn(chatId, conversation, creds, refreshToken);
    } while (conversation.again && conversations.get(chatId) === conversation);
  })().finally(() => {
    conversation.reading = null;
    forgetOldest();
  });
  conversation.reading = reading;
  return reading;
}

/** One event as the server sends it. False when the chat is not followed here. */
export function takeChatEvent(payload: Record<string, unknown>): boolean {
  const chatId = typeof payload.chat_id === "string" ? payload.chat_id : "";
  const conversation = conversations.get(chatId);
  if (!conversation || typeof payload.seq !== "number") return false;
  const raw = payload as unknown as TeamRawConversationEvent;
  if (raw.seq <= conversation.cursor) return true;
  if (conversation.reading || !conversation.replies || raw.seq !== conversation.cursor + 1 || raw.generation !== conversation.generation) {
    // Some are missing; the server has them all.
    void conversation.read().catch((err) => reportSilentError("chat.events", err));
    return true;
  }
  conversation.replies.add([raw]);
  conversation.cursor = raw.seq;
  conversation.drawing ??= setTimeout(() => draw(chatId, conversation), DRAW_MS);
  const eventType = (raw.event as Record<string, unknown> | undefined)?.type;
  if (eventType === "team_branch_reset") {
    void conversation.read().catch((err) => reportSilentError("chat.events", err));
  } else if (eventType === "team_run_finished" || eventType === "team_native_turn_completed") {
    const { anchors } = extractChatForkAnchors({
      events: [...conversation.replies.events],
      next_cursor: conversation.cursor,
      high_watermark: conversation.cursor,
      generation: conversation.generation,
      revision: conversation.revision,
    });
    chatForkAnchorsByChatId.update((all) => ({ ...all, [chatId]: anchors }));
  }
  if (eventType === "team_run_finished") {
    conversation.hydrateRuns?.();
  }
  return true;
}

export function resetChatConversations(): void {
  for (const { drawing } of conversations.values()) clearTimeout(drawing);
  conversations.clear();
  runUsageCache.clear();
  runUsageInFlight.clear();
  repliesByChat.set({});
  changesByChat.set({});
  filesByChat.set({});
  chatForkAnchorsByChatId.set({});
  chatEventsRevisionByChatId.set({});
}

/** For the examples of the demo. */
export function setChatReplies(chatId: string, replies: ReadonlyMap<string, SoloMessage>): void {
  repliesByChat.update((all) => ({ ...all, [chatId]: replies }));
}
