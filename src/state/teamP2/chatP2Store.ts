import { signal, untracked } from "nsh";
import { reportSilentError } from "../../utils/diagnostics";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import {
  cancelChatQueued,
  cancelChatWakeup,
  deleteChatDraftRestore,
  dismissChatMessageFailure,
  fetchChatDraftRestores,
  fetchChatInteractions,
  fetchChatPending,
  fetchChatUnreadSummary,
  fetchChatWakeups,
  fetchPinnedChatEmployees,
  fetchSpacePendingChats,
  isEditableChatAnchor,
  isForkableChatAnchor,
  isRollbackableChatAnchor,
  pinChatEmployee,
  pollChatCommand,
  prioritizeChatQueued,
  regenerateChatQuickActions,
  retryChatWakeup,
  submitChatCommand,
  unpinChatEmployee,
  type ChatDraftRestoreItem,
  type ChatInteractionItem,
  type ChatPendingRun,
  type ChatWakeupItem,
  type TeamChatForkAnchor,
} from "../../transport/teamP2Client";
import type { AwbSessionCredentials, ConnectionMode } from "../../transport/types";
import { sleep } from "../../utils/wait";
import { getAuthEpoch, isAuthEpochCurrent } from "../authEpoch";
import { chatEventsRevisionByChatId, chatForkAnchorsByChatId, loadChatConversation, resetChatConversations, setChatReplies } from "./chatConversationStore";
import { orNothing } from "../orNothing";

// ---------------------------------------------------------------------------
// Signals — Chat 1:1 Depth
// ---------------------------------------------------------------------------

export const chatUnreadBySpace = signal<Record<string, number>>({});
export const pinnedChatEmployeeIds = signal<string[]>([]);
export const spacePendingChats = signal<Array<{ run_id: string; status: string; chat_id: string; awaiting: boolean }>>([]);
export const activeChatPending = signal<ChatPendingRun | null>({
  run_id: null,
  status: null,
  queued: [],
});
export const activeChatWakeups = signal<ChatWakeupItem[]>([]);
export const activeChatInteractions = signal<{
  interactions: ChatInteractionItem[];
  generation: string;
  revision: number;
}>({ interactions: [], generation: "", revision: 0 });
export const activeChatDraftRestores = signal<ChatDraftRestoreItem[]>([]);
export const activeChatForkAnchors = signal<TeamChatForkAnchor[]>([]);
export const activeChatEventsRevision = signal<number>(0);

interface ChatState {
  pending: ChatPendingRun | null;
  wakeups: ChatWakeupItem[];
  interactions: { interactions: ChatInteractionItem[]; generation: string; revision: number };
  restores: ChatDraftRestoreItem[];
}

const NOTHING_YET: ChatState = { pending: null, wakeups: [], interactions: { interactions: [], generation: "", revision: 0 }, restores: [] };

/**
 * What the server says of each chat. Several can be open at once (page, docked, floating): what waits in one must
 * never show, or be stopped, in another. The `activeChat*` signals above are the examples of the demo.
 */
const chatStateById = signal<Record<string, ChatState>>({});
const chatLoads = new Map<string, number>();
let spaceLoads = 0;
let loadedSpaceId = "";

export const chatPendingOf = (chatId: string | undefined): ChatPendingRun | null => (chatId && chatStateById()[chatId] ? chatStateById()[chatId]!.pending : activeChatPending());
export const chatWakeupsOf = (chatId: string): ChatWakeupItem[] => chatStateById()[chatId]?.wakeups ?? activeChatWakeups();
export const chatInteractionsOf = (chatId: string): ChatState["interactions"] => chatStateById()[chatId]?.interactions ?? activeChatInteractions();
export const chatDraftRestoresOf = (chatId: string | undefined): ChatDraftRestoreItem[] => (chatId && chatStateById()[chatId] ? chatStateById()[chatId]!.restores : activeChatDraftRestores());

/** Changes one part of a chat's state where it is kept. */
function changeChat<K extends keyof ChatState>(chatId: string, part: K, change: (now: ChatState[K]) => ChatState[K]): void {
  const own = chatStateById()[chatId];
  if (own) {
    chatStateById.set({ ...chatStateById(), [chatId]: { ...own, [part]: change(own[part]) } });
    return;
  }
  const examples = { pending: activeChatPending, wakeups: activeChatWakeups, interactions: activeChatInteractions, restores: activeChatDraftRestores };
  const example = examples[part] as unknown as { (): ChatState[K]; set: (next: ChatState[K]) => void };
  example.set(change(example()));
}

/** An answered question leaves the list at once; the server's own word follows. */
export function markChatInteractionReplied(chatId: string, interactionId: string, revision?: number): void {
  changeChat(chatId, "interactions", (now) => ({
    ...now,
    revision: revision ?? now.revision,
    interactions: now.interactions.map((row) => (row.id === interactionId ? { ...row, status: "replied" as const } : row)),
  }));
}

export function resetChatP2State(): void {
  chatStateById.set({});
  chatLoads.clear();
  loadedSpaceId = "";
  chatUnreadBySpace.set({});
  pinnedChatEmployeeIds.set([]);
  spacePendingChats.set([]);
  activeChatPending.set({ run_id: null, status: null, queued: [] });
  activeChatWakeups.set([]);
  activeChatInteractions.set({ interactions: [], generation: "", revision: 0 });
  activeChatDraftRestores.set([]);
  activeChatForkAnchors.set([]);
  activeChatEventsRevision.set(0);
  resetChatConversations();
}

export function seedDemoChatP2State(): void {
  chatUnreadBySpace.set({ "space-eng": 2 });
  pinnedChatEmployeeIds.set(["emp-amadeus"]);
  const demoAnchors: TeamChatForkAnchor[] = [
    {
      kind: "user",
      runId: "run-demo-1",
      seq: 2,
      generation: "gen-demo-1",
      engine: "claude",
      sessionId: "sdk-sess-demo-1",
      userUuid: "u-uuid-demo-1",
      turnId: "u-uuid-demo-1",
      threadStart: true,
    },
    {
      kind: "assistant",
      runId: "run-demo-1",
      seq: 4,
      generation: "gen-demo-1",
      engine: "claude",
      sessionId: "sdk-sess-demo-1",
      userUuid: "u-uuid-demo-1",
      assistantUuid: "a-uuid-demo-1",
      turnId: "u-uuid-demo-1",
      threadStart: false,
    },
  ];
  activeChatForkAnchors.set(demoAnchors);
  activeChatEventsRevision.set(2);
  chatForkAnchorsByChatId.set({ "chat-amadeus": demoAnchors });
  chatEventsRevisionByChatId.set({ "chat-amadeus": 2 });
  const at = Date.parse("2026-12-12T09:00:00Z");
  setChatReplies(
    "chat-amadeus",
    new Map([
      [
        "run-demo-1",
        {
          id: "run-demo-1",
          sessionId: "chat-amadeus",
          role: "assistant",
          content: "",
          thinking: "Checking contract tests and workspace status before preparing the summary.",
          toolCalls: [{ id: "demo-step-2", name: "Bash", summary: "nsh check", args: { command: "nsh check" }, output: "Checked beatrice-native (0 errors)", endedAt: at + 8_000 }],
          steps: [
            { kind: "thinking", from: 0, at },
            { kind: "tool", id: "demo-step-2", at: at + 3_000 },
          ],
          createdAt: at,
          completedAt: at + 9_000,
        },
      ],
    ]),
  );
  activeChatWakeups.set([
    {
      id: "cw-demo-1",
      title: "Check nightly parity build status",
      kind: "time",
      status: "active",
      source_message_id: null,
      last_run_id: null,
      last_run_status: null,
      next_eval_at: "2026-12-13T09:00:00Z",
      expires_at: "2026-12-20T09:00:00Z",
      end_reason: null,
    },
  ]);
}

// ---------------------------------------------------------------------------
// Actions — Chat 1:1 Depth
// ---------------------------------------------------------------------------

export async function loadChatP2StateAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) return;
  const epoch = getAuthEpoch();
  const spaceRun = ++spaceLoads;
  void orNothing(loadChatConversation(creds, chatId, refreshToken), "chat.events");
  const chatRun = (chatLoads.get(chatId) ?? 0) + 1;
  chatLoads.set(chatId, chatRun);
  if (loadedSpaceId !== spaceId) {
    loadedSpaceId = spaceId;
    if (untracked(pinnedChatEmployeeIds).length > 0) pinnedChatEmployeeIds.set([]);
    if (untracked(spacePendingChats).length > 0) spacePendingChats.set([]);
  }
  const [unread, pinned, spPending, pending, wakeups, interactions, restores] = await Promise.all([
    orNothing(fetchChatUnreadSummary(creds, refreshToken), "chat.unread"),
    orNothing(fetchPinnedChatEmployees(creds, spaceId, refreshToken), "chat.pinned"),
    orNothing(fetchSpacePendingChats(creds, spaceId, refreshToken), "chat.spacePending"),
    orNothing(fetchChatPending(creds, chatId, refreshToken), "chat.pending"),
    orNothing(fetchChatWakeups(creds, chatId, refreshToken), "chat.wakeups"),
    orNothing(fetchChatInteractions(creds, chatId, refreshToken), "chat.interactions"),
    orNothing(fetchChatDraftRestores(creds, chatId, refreshToken), "chat.draftRestores"),
  ]);
  if (!isAuthEpochCurrent(epoch)) return;
  if (spaceRun === spaceLoads) {
    if (unread) chatUnreadBySpace.set(unread);
    if (pinned) pinnedChatEmployeeIds.set(pinned.map((p) => p.employee_id));
    if (spPending) spacePendingChats.set(spPending);
  }
  if (chatLoads.get(chatId) !== chatRun) return;
  // An empty state of its own from the first time on, so that nothing of another chat shows through.
  chatStateById.set({
    ...chatStateById(),
    [chatId]: {
      ...(chatStateById()[chatId] ?? NOTHING_YET),
      ...(pending ? { pending } : {}),
      ...(wakeups ? { wakeups } : {}),
      ...(interactions ? { interactions } : {}),
      ...(restores ? { restores } : {}),
    },
  });
}

/** Resolves an eligible engine anchor for fork / edit_resend / rollback scoped strictly to `chatId`. */
export async function resolveChatCommandAnchorAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  opts: {
    runId?: string;
    command: "fork" | "edit_resend" | "rollback";
    role?: "user" | "assistant";
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ revision: number; anchor: TeamChatForkAnchor } | null> {
  const predicate = (a: TeamChatForkAnchor): boolean => {
    if (opts.command === "fork") return isForkableChatAnchor(a);
    if (opts.command === "edit_resend") return isEditableChatAnchor(a);
    return isRollbackableChatAnchor(a);
  };

  let anchors = chatForkAnchorsByChatId()[chatId] ?? activeChatForkAnchors();
  const resolveRevision = () => {
    const storedRev = chatEventsRevisionByChatId()[chatId];
    const fallbackRev = activeChatEventsRevision() || chatInteractionsOf(chatId).revision;
    return typeof storedRev === "number" && storedRev > 0 ? storedRev : (fallbackRev || storedRev || 0);
  };
  let revision = resolveRevision();

  const pickAnchor = (list: TeamChatForkAnchor[]): TeamChatForkAnchor | undefined => {
    const strictUserFork = opts.command === "fork" && opts.role === "user";
    const eligible = list.filter((a) => predicate(a) && (!strictUserFork || a.kind === "user"));
    if (eligible.length === 0) return undefined;
    const preferredKind = opts.command === "edit_resend" ? "user" : opts.role;
    if (opts.runId) {
      const forRun = eligible.filter((a) => a.runId === opts.runId);
      if (forRun.length === 0) return undefined;
      if (preferredKind) {
        const exact = [...forRun].reverse().find((a) => a.kind === preferredKind);
        if (exact) return exact;
      }
      if (strictUserFork) return undefined;
      return forRun[forRun.length - 1];
    }
    if (preferredKind) {
      const byKind = [...eligible].reverse().find((a) => a.kind === preferredKind);
      if (byKind) return byKind;
    }
    if (strictUserFork) return undefined;
    return [...eligible].reverse().find((a) => a.kind === "assistant") ?? eligible[eligible.length - 1];
  };

  if (mode === "real" && creds) {
    await orNothing(loadChatConversation(creds, chatId, refreshToken), "chat.events");
    anchors = chatForkAnchorsByChatId()[chatId] ?? [];
    revision = resolveRevision();
  }

  const chosen = pickAnchor(anchors);
  if (!chosen) return null;
  return { revision, anchor: chosen };
}

/** Resolves the latest fork-eligible engine anchor for a Team 1:1 chat (fetching raw events on demand in Real mode). */
export async function resolveChatForkAnchorAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  preferredRunId?: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ revision: number; anchor: TeamChatForkAnchor } | null> {
  return resolveChatCommandAnchorAction(
    mode,
    creds,
    chatId,
    { runId: preferredRunId, command: "fork", role: "assistant" },
    refreshToken,
  );
}

export async function togglePinChatEmployeeAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const isPinned = pinnedChatEmployeeIds().includes(employeeId);
  if (mode === "real" && creds) {
    if (isPinned) await unpinChatEmployee(creds, spaceId, employeeId, refreshToken);
    else await pinChatEmployee(creds, spaceId, employeeId, refreshToken);
  }
  pinnedChatEmployeeIds.set(
    isPinned
      ? pinnedChatEmployeeIds().filter((id) => id !== employeeId)
      : [...pinnedChatEmployeeIds(), employeeId],
  );
}

export async function manageChatQueueAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  op: { kind: "cancel"; runId?: string } | { kind: "prioritize"; runId: string } | { kind: "dismiss-failure"; messageId: string },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    if (op.kind === "cancel") await cancelChatQueued(creds, chatId, op.runId, refreshToken);
    else if (op.kind === "prioritize") await prioritizeChatQueued(creds, chatId, op.runId, refreshToken);
    else await dismissChatMessageFailure(creds, chatId, op.messageId, refreshToken);
  }
  if (op.kind === "cancel") {
    changeChat(chatId, "pending", (now) => now && { ...now, queued: op.runId ? now.queued.filter((q) => q.run_id !== op.runId) : [] });
  }
}

export async function mutateChatWakeupAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  wakeupId: string,
  action: "cancel" | "retry",
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    const updated =
      action === "cancel"
        ? await cancelChatWakeup(creds, chatId, wakeupId, refreshToken)
        : await retryChatWakeup(creds, chatId, wakeupId, refreshToken);
    changeChat(chatId, "wakeups", (now) => now.map((w) => (w.id === wakeupId ? updated : w)));
    return;
  }
  changeChat(chatId, "wakeups", (now) =>
    now.map((w) => (w.id === wakeupId ? { ...w, status: action === "cancel" ? "cancelled" : "active" } : w)),
  );
}

const COMMAND_WAIT_MS = 60_000;
const TERMINAL_COMMAND_STATUSES = new Set(["completed", "succeeded", "failed", "rejected", "cancelled"]);

export async function runChatCommandAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  body: Record<string, unknown>,
  refreshToken?: RefreshTokenFn,
): Promise<{ status: string; targetChatId?: string; revision?: number; error?: unknown }> {
  if (mode === "demo" || !creds) {
    return { status: "completed" };
  }
  let current = await submitChatCommand(creds, chatId, body, refreshToken);
  // The engine answers in its own time; taking files back can last a while.
  const until = Date.now() + COMMAND_WAIT_MS;
  for (let i = 0; !TERMINAL_COMMAND_STATUSES.has(current.status) && Date.now() < until; i += 1) {
    await sleep(i === 0 ? 250 : i < 10 ? 350 : 1_000);
    const polled = await pollChatCommand(creds, chatId, current.command_id, refreshToken).catch((err) => {
      reportSilentError("teamChat.pollCommand", err);
      return null;
    });
    if (!polled) continue;
    current = polled;
  }
  if (typeof current.revision === "number" && current.revision > 0) {
    chatEventsRevisionByChatId.set({ ...chatEventsRevisionByChatId(), [chatId]: current.revision });
  }
  if (!TERMINAL_COMMAND_STATUSES.has(current.status)) {
    return {
      status: "timeout",
      revision: current.revision,
      error: "Command acknowledgement timed out",
    };
  }
  const succeeded = current.status === "completed" || current.status === "succeeded";
  return {
    status: current.status,
    ...(succeeded && current.result?.target_chat_id ? { targetChatId: current.result.target_chat_id } : {}),
    revision: current.revision,
    error: current.error,
  };
}

export async function regenerateChatQuickActionsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  messageId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    await regenerateChatQuickActions(creds, chatId, messageId, refreshToken);
  }
}

export async function dismissChatDraftRestoreAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  chatId: string,
  restoreId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    await deleteChatDraftRestore(creds, chatId, restoreId, refreshToken);
  }
  changeChat(chatId, "restores", (now) => now.filter((r) => r.id !== restoreId));
}
