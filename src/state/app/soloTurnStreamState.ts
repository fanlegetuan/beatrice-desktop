/**
 * [INPUT]:  Per-session Solo turn lifecycle state, stream delta coalescing, message patching, and title generation.
 * [OUTPUT]: Shared mutable turn maps/state (`soloTurnState`, `activeTurnBySession`, `appendMessage`, `patchMessage`,
 *           stream delta coalescers, `isSessionActivelyStreaming`, `resetSoloTurnTransientState`, `maybeAutoGenerateSoloSessionTitle`, etc.).
 * [POS]:    `src/state/app/`, leaf module re-exported by `src/state/app/soloTurnActions.ts`.
 */
import { batch } from "nsh";
import type { BeatriceStore } from "beatrice-native";
import { runModelOneshot } from "../../transport/nodeM3Client";
import type { AgentEvent } from "../../agent/types";
import { parseVerdict } from "../../agent/upstream/goalVerdict";
import type { TurnErrorCause } from "../../agent/turnErrors";
import { accountNamespace, savesChanges } from "../persistence";
import { reportSilentError } from "../diagnosticsStore";
import { leadAwaitsReports } from "../orcaTurns";
import { requestChatFollowLatest } from "../chatScrollStore";
import { rateHistoryBySession, recordSessionTokenSpeed, resetTokenRateStore } from "../tokenRateStore";
import {
  clearStreamTimer,
  connectionMode,
  credentials,
  getAuthEpoch,
  getNativeStore,
  isAuthEpochCurrent,
  isStreaming,
  messagesBySession,
  refreshCurrentCredentials,
  registerAccountResetHook,
  sessions,
  setSessionPendingApproval,
  setStreamTimer,
  streamingPhaseBySession,
  streamingStartedAtBySession,
  streamingTokenCount,
  syncRealPersistence,
  activeSessionId,
  activeStreamingSessionIds,
  workFolder,
  type SoloStreamingPhase,
} from "./coreSignals";
import { addText, addThinking } from "./replySteps";
import { inEveryWindow, thisWindow } from "../windowState";
import { isTaskOpen, whereTaskIsOpen, whereTaskIsSeen } from "../openTask";
import { followWorkFolder } from "./workspaceActions";
import type { AgentEngine, ComposerAttachment, SoloMessage, SoloSessionItem } from "../../transport/types";

export const resentTurnBySession = new Set<string>();
export const compactTurnSessions = new Map<string, { preTokens: number; sawBoundary: boolean; startedAt: number }>();

export function deriveOptimisticFirstTitle(rawText: string, fallback: string): string {
  const clean = rawText.replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  return clean.length > 36 ? `${clean.slice(0, 36)}…` : clean;
}

/** Detects explicit NOOP reply for silent-when-idle Solo automations (`B13`). */
export function isNoopAutomationReply(text: string | null | undefined): boolean {
  const clean = (text ?? "").trim();
  if (!clean) return false;
  return /^\[?NOOP\]?(?:[\s.:!—-]|$)/i.test(clean);
}

export function appendMessage(sessionId: string, msg: SoloMessage): void {
  const map = messagesBySession();
  const list = map[sessionId] ?? [];
  messagesBySession.set({ ...map, [sessionId]: [...list, msg] });
  if (sessions().some((s) => s.id === sessionId && s.ephemeralDraft)) {
    sessions.set(
      sessions().map((s) => (s.id === sessionId ? { ...s, ephemeralDraft: false } : s)),
    );
  }
  // With a store that takes single changes the message is written at once, together with its task.
  const store = connectionMode() === "real" ? getNativeStore() : null;
  const atOnce = savesChanges(store);
  if (store && !atOnce) {
    const creds = credentials();
    if (creds) {
      try {
        (store as BeatriceStore).appendMessageJson(
          JSON.stringify({
            owner: accountNamespace(creds),
            id: msg.id,
            session_id: msg.sessionId,
            role: msg.role,
            content: msg.content,
            created_at: msg.createdAt,
          }),
        );
      } catch (err) {
        reportSilentError("persistence.appendMessageLive", err);
      }
    }
  }
  syncRealPersistence(sessionId, atOnce);
}

export function patchMessage(
  sessionId: string,
  messageId: string,
  updater: (prev: SoloMessage) => SoloMessage,
): void {
  const map = messagesBySession();
  const list = map[sessionId] ?? [];
  messagesBySession.set({
    ...map,
    [sessionId]: list.map((m) => (m.id === messageId ? stampCompletion(m, updater(m)) : m)),
  });
}

/**
 * Record when an assistant turn stops streaming (normal completion, error, close) so the work
 * group can show "Worked Xs" like upstream. Never overwrites an existing stamp.
 */
export function stampCompletion(prev: SoloMessage, next: SoloMessage): SoloMessage {
  if (prev.streaming && !next.streaming && next.completedAt === undefined && next.role === "assistant") {
    return { ...next, completedAt: Date.now() };
  }
  return next;
}

/** Who a turn is from: the user, a goal that goes on by itself, or the app picking up what broke off. */
export type TurnOrigin = "user" | "goal" | "auto";

export interface HostedTurn {
  /** What the agent gets instead of the text that is shown. */
  modelText?: string;
  /** The text is for the agent alone: no message of the user is shown. */
  hidden?: boolean;
  origin?: TurnOrigin;
}

export type SoloSendOptions = {
  sessionId?: string;
  quotesEncoded?: boolean;
  /** `overrideText` is what the composer holds: the comments waiting there go along. */
  fromComposer?: boolean;
  literalText?: boolean;
  independent?: boolean;
  attachments?: readonly ComposerAttachment[];
  delivery?: "queue" | "steer";
  reuseTrailingUserTurn?: boolean;
  /** Nobody is looking at this session: the new-chat page's worktree choice is not about it. */
  background?: boolean;
  goalObjective?: SoloMessage["goalObjective"];
} & HostedTurn;

export interface TurnEnd {
  sessionId: string;
  status: "success" | "failed" | "aborted";
  origin: TurnOrigin;
  /** As it stands; absent if there was none. */
  reply?: SoloMessage;
  /** The model ended without a word. */
  silent?: boolean;
  error?: { message: string; cause?: TurnErrorCause; resetAt?: number; quota?: { resetAt: number | null } };
}

export interface ActiveSoloTurn {
  turnSeq: number;
  assistantId: string;
  epoch: number;
  /** Set on a reply opened by late output of this earlier turn. */
  continues?: number;
  origin?: TurnOrigin;
  /** A message was steered into this turn: what the agent says from its next paragraph on answers it. */
  steered?: "pending" | "answered";
}

export const soloTurnState = {
  messageIdSeq: 0,
  turnSeqCounter: 0,
  lastUserMessageIdBySession: {} as Record<string, string>,
  lastSentPromptBySession: {} as Record<string, string>,
  lastTurnBySession: {} as Record<string, HostedTurn>,
  afterTurn: ((_end: TurnEnd) => {}) as (end: TurnEnd) => void,
  userTakesOver: ((_sessionId: string) => {}) as (sessionId: string) => void,
};

export const visiblePrompt = (sessionId: string): string | undefined =>
  soloTurnState.lastTurnBySession[sessionId]?.hidden ? undefined : soloTurnState.lastSentPromptBySession[sessionId];

/** One for all (`afterTurn.ts`): whoever goes on with the task first keeps the others from it. `taken` when the user writes. */
export function onTurnEnd(ended: (end: TurnEnd) => void, taken: (sessionId: string) => void): void {
  soloTurnState.afterTurn = ended;
  soloTurnState.userTakesOver = taken;
}

/** They do not concern the agent, so they need not wait for it. */
export const APP_COMMANDS = /^\/(?:cmd|jump-session|workflows|review|learn|side|help|cost|context|pwd|status|goal|savepoint)(?:\s|$)/i;

/** What the agent was sent last, for sending it again. */
export const lastSentTo = (sessionId: string): string | undefined =>
  soloTurnState.lastTurnBySession[sessionId]?.modelText ?? soloTurnState.lastSentPromptBySession[sessionId];

export const activeTurnBySession = new Map<string, ActiveSoloTurn>();
/**
 * Last turn that ended normally, per session. Claude reports on background work after the turn's result
 * without a new prompt; that output opens a follow-up reply (`continues`) instead of being dropped.
 */
export const finishedTurnBySession = new Map<string, number>();

export function setActiveTurn(sessionId: string, turn: ActiveSoloTurn): void {
  finishedTurnBySession.delete(sessionId);
  activeTurnBySession.set(sessionId, turn);
}

/** Whether events of `turnSeq` still belong on screen: its own turn, or the follow-up it left open. */
export function ownsSessionOutput(sessionId: string, turnSeq: number, turnEpoch: number): boolean {
  if (!isAuthEpochCurrent(turnEpoch) || !sessions().some((s) => s.id === sessionId)) return false;
  const active = activeTurnBySession.get(sessionId);
  if (active) return active.turnSeq === turnSeq || active.continues === turnSeq;
  return finishedTurnBySession.get(sessionId) === turnSeq;
}

export function startsFollowUpReply(ev: AgentEvent): boolean {
  return (
    ((ev.type === "text_delta" || ev.type === "thinking_delta") && ev.text.trim().length > 0) ||
    ev.type === "tool_start" ||
    ev.type === "approval_request"
  );
}
export const abortedAssistantIds = new Set<string>();

export function setSessionStreamingPhase(sessionId: string, phase: SoloStreamingPhase): void {
  streamingPhaseBySession.update((prev) => {
    const cur = prev[sessionId];
    if (cur && cur.kind === phase.kind && (cur.kind !== "tool" || (phase.kind === "tool" && cur.tool === phase.tool && cur.summary === phase.summary))) {
      return prev;
    }
    return { ...prev, [sessionId]: phase };
  });
}

export function setSessionStreamingFlag(sessionId: string, streaming: boolean): void {
  activeStreamingSessionIds.update((prev) => {
    const cur = Boolean(prev[sessionId]);
    if (cur === streaming) return prev;
    const next = { ...prev };
    if (streaming) next[sessionId] = true;
    else delete next[sessionId];
    return next;
  });
  streamingStartedAtBySession.update((prev) => {
    if (streaming) {
      if (prev[sessionId] !== undefined) return prev;
      return { ...prev, [sessionId]: Date.now() };
    }
    if (prev[sessionId] === undefined) return prev;
    const next = { ...prev };
    delete next[sessionId];
    return next;
  });
  streamingPhaseBySession.update((prev) => {
    if (streaming) {
      return { ...prev, [sessionId]: { kind: "turnStart" } };
    }
    if (prev[sessionId] === undefined) return prev;
    const next = { ...prev };
    delete next[sessionId];
    return next;
  });
  whereTaskIsSeen(sessionId, () => isStreaming.set(streaming));
  noteOpenTurn(sessionId, streaming);
}

/** Turns begun since the app runs. */
export const openTurns = new Set<string>();
registerAccountResetHook(() => openTurns.clear());

/** Written down at once: the app may be gone before the turn ends. */
export function noteOpenTurn(sessionId: string, open: boolean): void {
  if (connectionMode() !== "real" || openTurns.has(sessionId) === open) return;
  if (open) openTurns.add(sessionId);
  else openTurns.delete(sessionId);
  sessions.set(sessions().map((session) => (session.id === sessionId ? { ...session, openTurnAt: open ? Date.now() : null } : session)));
  syncRealPersistence(sessionId, open);
}

export function isSessionActivelyStreaming(sessionId: string): boolean {
  return activeTurnBySession.has(sessionId) || Boolean(activeStreamingSessionIds()[sessionId]) || (activeSessionId() === sessionId && isStreaming());
}

const STREAM_DELTA_COALESCE_MS = 33;
/** The longer a reply, the more one more word costs to show: past this many characters it comes less often. */
const LONG_REPLIES: ReadonlyArray<[chars: number, ms: number]> = [[80_000, 120], [30_000, 66]];
const shownEvery = new Map<string, number>();
const everyMs = (sessionId: string): number => shownEvery.get(sessionId) ?? STREAM_DELTA_COALESCE_MS;

interface PendingStreamDelta {
  assistantId: string;
  epoch: number;
  textChunks: string[];
  thinkingChunks: string[];
  lastPhase: "generating" | "thinking";
  timer: ReturnType<typeof setTimeout> | null;
}

const pendingStreamDeltaBySession = new Map<string, PendingStreamDelta>();
export const lastStreamFlushAtBySession = new Map<string, number>();

export function flushPendingStreamDeltas(sessionId: string): void {
  const pending = pendingStreamDeltaBySession.get(sessionId);
  if (!pending) return;
  if (pending.timer !== null) {
    clearTimeout(pending.timer);
    pending.timer = null;
  }
  pendingStreamDeltaBySession.delete(sessionId);
  if (!isAuthEpochCurrent(pending.epoch)) return;
  if (abortedAssistantIds.has(pending.assistantId)) return;
  const textBatch = pending.textChunks.length > 0 ? pending.textChunks.join("") : "";
  const thinkingBatch = pending.thinkingChunks.length > 0 ? pending.thinkingChunks.join("") : "";
  if (!textBatch && !thinkingBatch) return;
  lastStreamFlushAtBySession.set(sessionId, Date.now());
  batch(() => {
    setSessionStreamingPhase(sessionId, { kind: pending.lastPhase });
    patchMessage(sessionId, pending.assistantId, (m) => {
      let next = m;
      if (thinkingBatch) next = addThinking(next, thinkingBatch);
      if (textBatch) next = addText(next, textBatch);
      const length = next.content.length + (next.thinking?.length ?? 0);
      updateStreamingMetrics(sessionId, length);
      shownEvery.set(sessionId, LONG_REPLIES.find(([chars]) => length > chars)?.[1] ?? STREAM_DELTA_COALESCE_MS);
      return next;
    });
  });
}

export function enqueueStreamDelta(
  sessionId: string,
  assistantId: string,
  epoch: number,
  kind: "text" | "thinking",
  chunk: string,
): void {
  if (!chunk) return;
  let pending = pendingStreamDeltaBySession.get(sessionId);
  if (pending && (pending.assistantId !== assistantId || pending.epoch !== epoch)) {
    flushPendingStreamDeltas(sessionId);
    pending = undefined;
  }
  if (!pending) {
    pending = {
      assistantId,
      epoch,
      textChunks: [],
      thinkingChunks: [],
      lastPhase: kind === "text" ? "generating" : "thinking",
      timer: null,
    };
    pendingStreamDeltaBySession.set(sessionId, pending);
  }
  if (kind === "text") {
    pending.textChunks.push(chunk);
    pending.lastPhase = "generating";
  } else {
    pending.thinkingChunks.push(chunk);
    pending.lastPhase = "thinking";
  }
  const now = Date.now();
  const lastFlush = lastStreamFlushAtBySession.get(sessionId) ?? 0;
  if (pending.timer === null && now - lastFlush >= everyMs(sessionId)) {
    flushPendingStreamDeltas(sessionId);
    return;
  }
  if (pending.timer === null) {
    const waitMs = Math.max(1, everyMs(sessionId) - (now - lastFlush));
    pending.timer = setTimeout(() => flushPendingStreamDeltas(sessionId), waitMs);
  }
}

export function clearPendingStreamDeltas(sessionId?: string): void {
  if (sessionId) {
    const pending = pendingStreamDeltaBySession.get(sessionId);
    if (pending?.timer != null) clearTimeout(pending.timer);
    pendingStreamDeltaBySession.delete(sessionId);
    lastStreamFlushAtBySession.delete(sessionId);
    return;
  }
  for (const pending of pendingStreamDeltaBySession.values()) {
    if (pending.timer != null) clearTimeout(pending.timer);
  }
  pendingStreamDeltaBySession.clear();
  lastStreamFlushAtBySession.clear();
}

/** Clears account-scoped transient turn caches (prompts, last user IDs, active/aborted turns) on sign-out/switch. */
export function resetSoloTurnTransientState(): void {
  clearStreamTimer();
  clearPendingStreamDeltas();
  soloTurnState.lastUserMessageIdBySession = {};
  soloTurnState.lastSentPromptBySession = {};
  soloTurnState.lastTurnBySession = {};
  activeTurnBySession.clear();
  finishedTurnBySession.clear();
  abortedAssistantIds.clear();
  resentTurnBySession.clear();
  compactTurnSessions.clear();
  activeStreamingSessionIds.set({});
  streamingStartedAtBySession.set({});
  streamingPhaseBySession.set({});
  inEveryWindow(() => {
    isStreaming.set(false);
    streamingTokenCount.set(0);
  });
  resetTokenRateStore();
}
registerAccountResetHook(resetSoloTurnTransientState);

/** How much came so far, above the composer of each window that shows the task. */
export const showTokenCount = (sessionId: string, tokens: number): void => whereTaskIsSeen(sessionId, () => streamingTokenCount.set(tokens));

export function updateStreamingMetrics(sessionId: string, contentLength: number): void {
  if (!isTaskOpen(sessionId)) return;
  // A measured count for this turn is better than one guessed from the text's length.
  const measured = rateHistoryBySession()[sessionId];
  if (measured?.speed && measured.history.startedAt === streamingStartedAtBySession()[sessionId]) return;
  showTokenCount(sessionId, Math.max(1, Math.round(contentLength / 3)));
}

/** An uploaded file as the session's agent reaches it: uploads go to the workspace, a worktree lies below it. */
export function attachmentPath(sess: { worktreePath?: string | null }, att: Pick<ComposerAttachment, "remotePath">): string {
  if (!sess.worktreePath || att.remotePath.startsWith("/")) return att.remotePath;
  return `${"../".repeat(sess.worktreePath.split("/").filter(Boolean).length)}${att.remotePath}`;
}

export function formatOutgoingWithAttachments(
  rawText: string,
  atts: readonly ComposerAttachment[],
  sess: { worktreePath?: string | null } | undefined,
): string {
  const attPrefix =
    atts.length > 0
      ? `${atts.map((a) => `[附件: ${sess ? attachmentPath(sess, a) : a.remotePath} (${a.size} B)]`).join(" ")}${rawText ? "\n\n" : ""}`
      : "";
  return `${attPrefix}${rawText}`.trim();
}

export function formatAutoGeneratedTitle(raw: string): string {
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  const cleaned = firstLine
    .replace(/^["'`#\-\s*]+|["'`\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 48 ? `${cleaned.slice(0, 48).trim()}` : cleaned;
}

export async function maybeAutoGenerateSoloSessionTitle(
  sessionId: string,
  firstPrompt: string,
  optimisticTitle: string,
  engine: AgentEngine,
): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return;
  const epoch = getAuthEpoch();
  const promptSnippet = firstPrompt.trim().slice(0, 400);
  if (promptSnippet.length < 6) return;
  try {
    const res = await runModelOneshot(
      creds,
      `Generate a concise title (max 18 chars in the same language, no quotes or punctuation) summarizing this request:\n\n${promptSnippet}`,
      engine,
      { maxTokens: 64 },
      refreshCurrentCredentials,
    );
    if (!isAuthEpochCurrent(epoch)) return;
    const generated = formatAutoGeneratedTitle(res.text || "");
    if (!generated || generated === optimisticTitle) return;
    const cur = sessions().find((s) => s.id === sessionId);
    // Respect manual user renames: only replace if the session still carries the optimistic title.
    if (!cur || cur.title !== optimisticTitle) return;
    sessions.set(
      sessions().map((s) => (s.id === sessionId ? { ...s, title: generated, updatedAt: Date.now() } : s)),
    );
    syncRealPersistence(sessionId);
  } catch {
    // Non-blocking best-effort title refinement
  }
}


export const replyOf = (sessionId: string, messageId: string): Pick<TurnEnd, "reply"> => {
  const reply = (messagesBySession()[sessionId] ?? []).find((m) => m.id === messageId);
  return reply ? { reply } : {};
};

/** Whether another turn follows this one by itself. */
export function goalGoesOn(sessionId: string, messageId: string): boolean {
  if (sessions().find((s) => s.id === sessionId)?.goal?.status !== "active") return false;
  const verdict = parseVerdict(replyOf(sessionId, messageId).reply?.content);
  return verdict?.status !== "complete" && verdict?.status !== "blocked";
}


/** The folders the task's windows show now; called again once it has another one, they follow. */
export function whereTaskOpened(sessionId: string): () => void {
  const follow: Array<() => void> = [];
  whereTaskIsOpen(sessionId, () => {
    const here = thisWindow();
    const before = workFolder()?.rootUri;
    follow.push(() => here(() => followWorkFolder(before)));
  });
  return () => follow.forEach((go) => go());
}

export const sentFiles = (atts: readonly ComposerAttachment[]): SoloMessage["attachedFiles"] =>
  atts.map(({ name, remotePath, size, mimeType, drawn }) => ({ name, remotePath, size, mimeType, ...(drawn ? { drawn } : {}) }));

