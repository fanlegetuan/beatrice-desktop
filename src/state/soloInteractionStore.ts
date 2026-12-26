import { Storage, signal } from "nsh";
import type { RichNodeJSON } from "nsh/base";
import { paneSignal, windowSignal } from "./windowState";
import { reportSilentError } from "./diagnosticsStore";
import type {
  AskUserQuestionItem,
  AskUserQuestionOption,
  SoloTodoItem,
  TurnChangedFile,
} from "../agent/types";
import type { GoalLimitValues } from "../components/new-chat/goalPlanModel";
import type { ComposerAttachment, PermissionMode, SoloSessionItem } from "../transport/types";

const FOLLOW_UP_BEHAVIOR_KEY = "chat.followUpBehavior";

export type FollowUpBehavior = "queue" | "steer";
export type PlanViewerState = "expanded" | "half" | "minimized" | "edit";

export interface PendingAskState {
  requestId: string;
  sessionId: string;
  questions: AskUserQuestionItem[];
  currentIndex: number;
  answers: Record<string, string>;
  customDrafts: Record<string, string>;
  viewerState: "expanded" | "minimized";
  isDemo?: boolean;
}

export interface PendingPlanState {
  requestId: string;
  sessionId: string;
  plan: string;
  editedPlan: string;
  planFilePath?: string;
  viewerState: PlanViewerState;
  lastExpandedState: "expanded" | "half" | "edit";
  feedbackDraft: string;
  previousPermissionMode: PermissionMode;
  status: "pending" | "approved" | "revised" | "cancelled";
  isDemo?: boolean;
}

export interface SessionTodoState {
  items: SoloTodoItem[];
  source: "todo_write" | "task_tools" | "codex_plan";
  sealed: boolean;
  expanded: boolean;
  /** Epoch ms when the plan snapshot was sealed (drives 2s retirement in PinnedPlanPanel). */
  sealedAtMs?: number;
  /** Epoch ms of the latest todo/plan update. */
  updatedAtMs?: number;
  /** True when a codex turn ended in failure/interruption without sealing the plan. */
  turnFailed?: boolean;
  /** Message count snapshot at the last todo update to detect subsequent real user-turn superseding. */
  messageIndex?: number;
}

/** A message as the composer had it: with its chips, which `text` alone does not tell. */
export interface WrittenMessage {
  text: string;
  docJson: RichNodeJSON | null;
  hasAtomChips: boolean;
}

export interface QueuedFollowUpItem {
  id: string;
  text: string;
  /** What `text` was written as, to go on from when it is edited. Of no use once a tool has changed `text`. */
  written?: WrittenMessage;
  /** Attachments captured when this follow-up was queued (owned exclusively by this queued turn). */
  attachments?: ComposerAttachment[];
  createdAt: number;
  origin?: {
    kind: "user" | "orca" | "scheduler";
    label?: string;
    /** The worker that wrote it. */
    workerId?: string;
  };
}

export interface SessionLineageRecord {
  parentSessionId: string;
  forkedAtMessageId: string;
  forkedFromResumeId?: string | null;
  forkedAtTurnId?: string | null;
  copiedMessageCount?: number;
  forkedAtMs?: number;
}

export interface SessionBranchNode {
  session: SoloSessionItem;
  depth: number;
  children: SessionBranchNode[];
}

export interface TurnChangesRecord {
  diff: string;
  files: TurnChangedFile[];
  undone: boolean;
  /** Not everything that was changed is known. */
  partial?: boolean;
}

export interface RewindPreviewModalState {
  open: boolean;
  sessionId: string;
  messageId: string;
  status: "loading" | "default" | "empty" | "error";
  files: string[];
  insertions: number;
  deletions: number;
  conversationOnly: boolean;
  error?: string;
  allowFileRestore: boolean;
}

/** Matches model-emitted "Other"/"其他" options so the pinned custom free-text input is never duplicated. */
export function isFreeTextAskOptionLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase().replace(/[.:：…]+$/g, "");
  return (
    normalized === "other" ||
    normalized === "others" ||
    normalized === "custom" ||
    normalized === "其他" ||
    normalized === "其它" ||
    normalized === "自定义" ||
    normalized.startsWith("other (") ||
    normalized.startsWith("其他（")
  );
}

export function visibleAskOptions(options: readonly AskUserQuestionOption[]): AskUserQuestionOption[] {
  return options.filter((o) => !isFreeTextAskOptionLabel(o.label));
}

export function askAnswerKey(q: Pick<AskUserQuestionItem, "id" | "question">): string {
  return q.id || q.question;
}

/** Encodes AskUserQuestion answer matching Beatrice interaction.ts (plain string single-select, JSON array multi-select). */
export function encodeAskAnswer(
  selectedLabels: readonly string[],
  customText: string,
  multiSelect?: boolean,
): string {
  const cleanCustom = customText.trim();
  if (multiSelect) {
    const combined = [...selectedLabels.map((s) => s.trim()).filter(Boolean)];
    if (cleanCustom && !combined.includes(cleanCustom)) {
      combined.push(cleanCustom);
    }
    return combined.length > 0 ? JSON.stringify(combined) : "";
  }
  if (cleanCustom) return cleanCustom;
  return selectedLabels[0]?.trim() ?? "";
}

/** Parses unified diff text into per-file insertion/deletion summaries. */
export function parseUnifiedDiffFiles(diff: string): TurnChangedFile[] {
  if (!diff.trim()) return [];
  const files: TurnChangedFile[] = [];
  let current: TurnChangedFile | null = null;
  let chunkLines: string[] = [];

  const flush = () => {
    if (current) {
      current.patch = chunkLines.join("\n");
      files.push(current);
    }
  };

  for (const line of diff.split(/\r?\n/)) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (header) {
      flush();
      current = { path: header[2], insertions: 0, deletions: 0 };
      chunkLines = [line];
      continue;
    }
    if (!current) {
      const plusFile = /^\+\+\+ b\/(.+)$/.exec(line);
      if (plusFile) {
        current = { path: plusFile[1], insertions: 0, deletions: 0 };
        chunkLines = [line];
      }
      continue;
    }
    chunkLines.push(line);
    if (line.startsWith("+") && !line.startsWith("+++")) {
      current.insertions += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      current.deletions += 1;
    }
  }
  flush();
  return files;
}

/** Builds batched `git_exec` commands matching Beatrice TurnChangesCard.tsx (`apply --check` + `apply`). */
export function buildBatchedGitApplyCommands(
  patch: string,
  reverse: boolean,
): Array<{ argv: string[]; stdin: string; timeout_sec: number }> {
  const flags = reverse ? ["apply", "-R", "--whitespace=nowarn"] : ["apply", "--whitespace=nowarn"];
  return [
    { argv: [...flags, "--check", "-"], stdin: patch, timeout_sec: 30 },
    { argv: [...flags, "-"], stdin: patch, timeout_sec: 30 },
  ];
}

/** Builds recursive session branch tree rooted at the top-most ancestor of `currentSessionId`. */
export function buildSessionBranchTree(
  allSessions: readonly SoloSessionItem[],
  lineageMap: Readonly<Record<string, SessionLineageRecord>>,
  currentSessionId: string,
): SessionBranchNode | null {
  const byId = new Map<string, SoloSessionItem>();
  for (const s of allSessions) byId.set(s.id, s);
  if (!byId.has(currentSessionId)) return null;

  // Walk upward to root ancestor (guarding against cycles)
  let rootId = currentSessionId;
  const visited = new Set<string>([rootId]);
  while (lineageMap[rootId]?.parentSessionId && byId.has(lineageMap[rootId].parentSessionId)) {
    const parentId = lineageMap[rootId].parentSessionId;
    if (visited.has(parentId)) break;
    visited.add(parentId);
    rootId = parentId;
  }

  const childrenByParent = new Map<string, SoloSessionItem[]>();
  for (const s of allSessions) {
    const pid = lineageMap[s.id]?.parentSessionId;
    if (pid && byId.has(pid)) {
      const list = childrenByParent.get(pid) ?? [];
      list.push(s);
      childrenByParent.set(pid, list);
    }
  }

  const buildNode = (id: string, depth: number, seen: Set<string>): SessionBranchNode => {
    const sess = byId.get(id)!;
    const kids = (childrenByParent.get(id) ?? [])
      .filter((child) => !seen.has(child.id))
      .map((child) => {
        const nextSeen = new Set(seen);
        nextSeen.add(child.id);
        return buildNode(child.id, depth + 1, nextSeen);
      });
    return { session: sess, depth, children: kids };
  };

  return buildNode(rootId, 0, new Set([rootId]));
}

// ---------------------------------------------------------------------------
// Reactive signals
// ---------------------------------------------------------------------------

export const pendingAskBySession = signal<Record<string, PendingAskState | undefined>>({});
export const pendingPlanBySession = signal<Record<string, PendingPlanState | undefined>>({});
export const todosBySession = signal<Record<string, SessionTodoState | undefined>>({});
/** Per-session dismissed todo snapshot signature so dismissing hides only the current snapshot. */
export const dismissedTodoSignatureBySession = signal<Record<string, string | undefined>>({});

export const followUpBehavior = signal<FollowUpBehavior>("queue");
export const queuedMessagesBySession = signal<Record<string, QueuedFollowUpItem[]>>({});
export const queuePausedBySession = signal<Record<string, boolean>>({});
export const queueEditingIdBySession = signal<Record<string, string | null>>({});

/** The queued message that is changed in the composer of its task (`app/queueEdit.ts`). */
export const queueEditOf = (sessionId: string): QueuedFollowUpItem | null => {
  const id = queueEditingIdBySession()[sessionId];
  return (id && queuedMessagesBySession()[sessionId]?.find((item) => item.id === id)) || null;
};

/** Tasks whose next message would have gone out, had it not been edited just then. */
const heldByEdit = new Set<string>();
export const takeHeldQueue = (sessionId: string): boolean => heldByEdit.delete(sessionId);
export const queueSteerUncertainBySession = signal<Record<string, boolean>>({});

export const sessionLineageMap = signal<Record<string, SessionLineageRecord>>({});
export const userUuidByMessageId = signal<Record<string, string>>({});
export const turnChangesByMessageId = signal<Record<string, TurnChangesRecord>>({});
export const errorRetryTextBySession = signal<Record<string, string | undefined>>({});

export interface NewGoalDialogModalState {
  open: boolean;
  sessionId?: string;
  initialObjective: string;
  saving: boolean;
  onSubmitOverride?: (objective: string, limits?: GoalLimitValues) => void;
}

export interface EditGoalDialogModalState {
  open: boolean;
  sessionId: string;
  saving: boolean;
}

export const editingMessageId = paneSignal<string | null>(null);
export const editingMessageDraft = paneSignal("");
export const editingMessageSubmitting = paneSignal(false);
export const branchTreeModalOpen = windowSignal(false);
export const rewindPreviewModal = windowSignal<RewindPreviewModalState | null>(null);
export const newGoalDialogModal = windowSignal<NewGoalDialogModalState>({
  open: false,
  initialObjective: "",
  saving: false,
});
export const editGoalDialogModal = windowSignal<EditGoalDialogModalState>({
  open: false,
  sessionId: "",
  saving: false,
});
export const planFeedbackEditing = paneSignal(false);

/** Collapses PlanActionCard's inline feedback editor and clears any draft (upstream PlanActionCard.tsx:222-227). */
export function cancelPlanFeedbackEdit(sessionId?: string): void {
  planFeedbackEditing.set(false);
  if (sessionId && pendingPlanBySession()[sessionId]) {
    updatePendingPlan(sessionId, (prev) => ({ ...prev, feedbackDraft: "" }));
  }
}

export function openNewGoalDialog(args?: {
  sessionId?: string;
  initialObjective?: string;
  onSubmitOverride?: (objective: string, limits?: GoalLimitValues) => void;
}): void {
  newGoalDialogModal.set({
    open: true,
    sessionId: args?.sessionId,
    initialObjective: args?.initialObjective ?? "",
    saving: false,
    onSubmitOverride: args?.onSubmitOverride,
  });
}

export function closeNewGoalDialog(force = false): void {
  const cur = newGoalDialogModal();
  if (!force && cur.saving) return;
  newGoalDialogModal.set({ open: false, initialObjective: "", saving: false });
}

export function openEditGoalDialog(sessionId: string): void {
  if (!sessionId) return;
  editGoalDialogModal.set({ open: true, sessionId, saving: false });
}

export function closeEditGoalDialog(force = false): void {
  const cur = editGoalDialogModal();
  if (!force && cur.saving) return;
  editGoalDialogModal.set({ open: false, sessionId: "", saving: false });
}

import { scopedStorageKey } from "./persistence";

export const steeringQueuedIdsBySession = signal<Record<string, string[]>>({});

export function markQueuedSteering(sessionId: string, itemId: string, steering: boolean): void {
  const prev = steeringQueuedIdsBySession()[sessionId] ?? [];
  const next = steering
    ? prev.includes(itemId)
      ? prev
      : [...prev, itemId]
    : prev.filter((id) => id !== itemId);
  steeringQueuedIdsBySession.set({
    ...steeringQueuedIdsBySession(),
    [sessionId]: next,
  });
}

let followUpHydrationGen = 0;

function omitSessionKey<T>(map: Record<string, T>, sessionId: string): Record<string, T> {
  if (!(sessionId in map)) return map;
  const next = { ...map };
  delete next[sessionId];
  return next;
}

/** Removes all per-session interaction entries when a session is deleted so maps never grow unbounded. */
export function cleanupSoloInteractionForSession(sessionId: string): void {
  if (!sessionId) return;
  pendingAskBySession.set(omitSessionKey(pendingAskBySession(), sessionId));
  pendingPlanBySession.set(omitSessionKey(pendingPlanBySession(), sessionId));
  todosBySession.set(omitSessionKey(todosBySession(), sessionId));
  dismissedTodoSignatureBySession.set(omitSessionKey(dismissedTodoSignatureBySession(), sessionId));
  queuedMessagesBySession.set(omitSessionKey(queuedMessagesBySession(), sessionId));
  queuePausedBySession.set(omitSessionKey(queuePausedBySession(), sessionId));
  queueEditingIdBySession.set(omitSessionKey(queueEditingIdBySession(), sessionId));
  heldByEdit.delete(sessionId);
  queueSteerUncertainBySession.set(omitSessionKey(queueSteerUncertainBySession(), sessionId));
  steeringQueuedIdsBySession.set(omitSessionKey(steeringQueuedIdsBySession(), sessionId));
  sessionLineageMap.set(omitSessionKey(sessionLineageMap(), sessionId));
  errorRetryTextBySession.set(omitSessionKey(errorRetryTextBySession(), sessionId));
}

export function resetSoloInteractionState(): void {
  followUpHydrationGen += 1;
  pendingAskBySession.set({});
  pendingPlanBySession.set({});
  todosBySession.set({});
  dismissedTodoSignatureBySession.set({});
  followUpBehavior.set("queue");
  queuedMessagesBySession.set({});
  queuePausedBySession.set({});
  queueEditingIdBySession.set({});
  heldByEdit.clear();
  queueSteerUncertainBySession.set({});
  steeringQueuedIdsBySession.set({});
  sessionLineageMap.set({});
  userUuidByMessageId.set({});
  turnChangesByMessageId.set({});
  errorRetryTextBySession.set({});
  editingMessageId.set(null);
  editingMessageDraft.set("");
  editingMessageSubmitting.set(false);
  branchTreeModalOpen.set(false);
  rewindPreviewModal.set(null);
  newGoalDialogModal.set({ open: false, initialObjective: "", saving: false });
  editGoalDialogModal.set({ open: false, sessionId: "", saving: false });
  planFeedbackEditing.set(false);
}

export async function hydrateFollowUpBehaviorForAccount(owner?: string): Promise<void> {
  const gen = ++followUpHydrationGen;
  const key = scopedStorageKey(FOLLOW_UP_BEHAVIOR_KEY, owner) ?? FOLLOW_UP_BEHAVIOR_KEY;
  try {
    const saved = await Storage.getItem(key);
    if (gen !== followUpHydrationGen) return;
    followUpBehavior.set(saved === "steer" ? "steer" : "queue");
  } catch {
    if (gen !== followUpHydrationGen) return;
    followUpBehavior.set("queue");
  }
}

export function setFollowUpBehavior(mode: FollowUpBehavior): void {
  followUpBehavior.set(mode);
  const key = scopedStorageKey(FOLLOW_UP_BEHAVIOR_KEY) ?? FOLLOW_UP_BEHAVIOR_KEY;
  void Storage.setItem(key, mode).catch((err) => reportSilentError("state.soloInteractionStore", err));
}

// ---------------------------------------------------------------------------
// AskUserQuestion helpers
// ---------------------------------------------------------------------------

export function setPendingAsk(sessionId: string, state: PendingAskState | undefined): void {
  pendingAskBySession.set({ ...pendingAskBySession(), [sessionId]: state });
}

export function updatePendingAsk(
  sessionId: string,
  updater: (prev: PendingAskState) => PendingAskState,
): void {
  const prev = pendingAskBySession()[sessionId];
  if (!prev) return;
  pendingAskBySession.set({ ...pendingAskBySession(), [sessionId]: updater(prev) });
}

// ---------------------------------------------------------------------------
// Plan Viewer helpers
// ---------------------------------------------------------------------------

export function setPendingPlan(sessionId: string, state: PendingPlanState | undefined): void {
  pendingPlanBySession.set({ ...pendingPlanBySession(), [sessionId]: state });
}

export function updatePendingPlan(
  sessionId: string,
  updater: (prev: PendingPlanState) => PendingPlanState,
): void {
  const prev = pendingPlanBySession()[sessionId];
  if (!prev) return;
  pendingPlanBySession.set({ ...pendingPlanBySession(), [sessionId]: updater(prev) });
}

export function setPlanViewerMode(sessionId: string, nextMode: PlanViewerState): void {
  updatePendingPlan(sessionId, (prev) => ({
    ...prev,
    viewerState: nextMode,
    lastExpandedState: nextMode === "minimized" ? prev.lastExpandedState : nextMode,
  }));
}

// ---------------------------------------------------------------------------
// Sticky Todo helpers
// ---------------------------------------------------------------------------

export function applySessionTodoUpdate(
  sessionId: string,
  items: SoloTodoItem[],
  source: "todo_write" | "task_tools" | "codex_plan",
  clear?: boolean,
  messageIndex?: number,
): void {
  const prev = todosBySession()[sessionId];
  const now = Date.now();
  if (source === "task_tools") {
    const existing = [...(prev?.items ?? [])];
    if (clear && items.length === 0) {
      todosBySession.set({ ...todosBySession(), [sessionId]: undefined });
      return;
    }
    for (const incoming of items) {
      const idx = existing.findIndex((it) => it.id === incoming.id);
      if (idx >= 0) {
        existing[idx] = { ...existing[idx], ...incoming };
      } else {
        existing.push(incoming);
      }
    }
    todosBySession.set({
      ...todosBySession(),
      [sessionId]: {
        items: existing,
        source,
        sealed: false,
        sealedAtMs: undefined,
        turnFailed: false,
        updatedAtMs: now,
        messageIndex: messageIndex ?? prev?.messageIndex,
        expanded: prev?.expanded ?? false,
      },
    });
    return;
  }

  if (clear || items.length === 0) {
    todosBySession.set({ ...todosBySession(), [sessionId]: undefined });
    return;
  }
  todosBySession.set({
    ...todosBySession(),
    [sessionId]: {
      items,
      source,
      sealed: false,
      sealedAtMs: undefined,
      turnFailed: false,
      updatedAtMs: now,
      messageIndex: messageIndex ?? prev?.messageIndex,
      expanded: prev?.expanded ?? false,
    },
  });
}

export function setSessionTodoExpanded(sessionId: string, expanded: boolean): void {
  const prev = todosBySession()[sessionId];
  if (!prev || prev.expanded === expanded) return;
  todosBySession.set({
    ...todosBySession(),
    [sessionId]: { ...prev, expanded },
  });
}

export function dismissSessionTodoPill(sessionId: string, signature: string): void {
  if (!sessionId) return;
  dismissedTodoSignatureBySession.set({
    ...dismissedTodoSignatureBySession(),
    [sessionId]: signature,
  });
  setSessionTodoExpanded(sessionId, false);
}

export function sealSessionTodos(sessionId: string, options?: { turnFailed?: boolean }): void {
  const prev = todosBySession()[sessionId];
  if (!prev) return;
  if (options?.turnFailed && prev.source === "codex_plan") {
    todosBySession.set({
      ...todosBySession(),
      [sessionId]: { ...prev, turnFailed: true, expanded: false },
    });
    return;
  }
  todosBySession.set({
    ...todosBySession(),
    [sessionId]: { ...prev, sealed: true, sealedAtMs: Date.now(), expanded: false },
  });
}

// ---------------------------------------------------------------------------
// Pending Queue helpers
// ---------------------------------------------------------------------------

export function enqueueFollowUpMessage(
  sessionId: string,
  text: string,
  origin?: QueuedFollowUpItem["origin"],
  attachments?: readonly ComposerAttachment[],
  written?: WrittenMessage | null,
): QueuedFollowUpItem {
  const capturedAttachments =
    attachments && attachments.length > 0 ? attachments.map((a) => ({ ...a })) : undefined;
  const item: QueuedFollowUpItem = {
    id: `q-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    text,
    ...(written ? { written } : {}),
    ...(capturedAttachments ? { attachments: capturedAttachments } : {}),
    createdAt: Date.now(),
    origin: origin ?? { kind: "user" },
  };
  const current = queuedMessagesBySession()[sessionId] ?? [];
  queuedMessagesBySession.set({
    ...queuedMessagesBySession(),
    [sessionId]: [...current, item],
  });
  return item;
}

export function removeQueuedMessage(sessionId: string, itemId: string): void {
  const rest = (queuedMessagesBySession()[sessionId] ?? []).filter((it) => it.id !== itemId);
  queuedMessagesBySession.set({ ...queuedMessagesBySession(), [sessionId]: rest });
  if (queueEditingIdBySession()[sessionId] === itemId) {
    queueEditingIdBySession.set({ ...queueEditingIdBySession(), [sessionId]: null });
  }
  // Nothing is left to go on with.
  if (rest.length === 0 && queuePausedBySession()[sessionId]) setQueuePaused(sessionId, false);
}

/** `before`: the place in the queue as it is now that it goes in front of; the length of the queue for its end. */
export function moveQueuedMessage(sessionId: string, itemId: string, before: number): void {
  const current = queuedMessagesBySession()[sessionId] ?? [];
  const from = current.findIndex((it) => it.id === itemId);
  if (from < 0 || (steeringQueuedIdsBySession()[sessionId] ?? []).includes(itemId)) return;
  const at = Math.max(0, Math.min(before, current.length)) - (from < before ? 1 : 0);
  if (at === from) return;
  const next = current.filter((it) => it.id !== itemId);
  next.splice(at, 0, current[from]!);
  queuedMessagesBySession.set({ ...queuedMessagesBySession(), [sessionId]: next });
}

export function changeQueuedMessage(sessionId: string, itemId: string, change: Pick<QueuedFollowUpItem, "text" | "attachments" | "written">): void {
  const current = queuedMessagesBySession()[sessionId] ?? [];
  queuedMessagesBySession.set({
    ...queuedMessagesBySession(),
    [sessionId]: current.map((it) => (it.id === itemId ? { ...it, ...change } : it)),
  });
}

export function setQueuePaused(sessionId: string, paused: boolean): void {
  queuePausedBySession.set({ ...queuePausedBySession(), [sessionId]: paused });
  if (!paused) {
    queueSteerUncertainBySession.set({ ...queueSteerUncertainBySession(), [sessionId]: false });
  }
}

export function popNextQueuedMessage(sessionId: string): QueuedFollowUpItem | null {
  if (queuePausedBySession()[sessionId]) return null;
  const current = queuedMessagesBySession()[sessionId] ?? [];
  if (current.length === 0) return null;
  const editingId = queueEditingIdBySession()[sessionId];
  if (editingId && current[0].id === editingId) {
    heldByEdit.add(sessionId);
    return null;
  }
  const [first, ...rest] = current;
  queuedMessagesBySession.set({
    ...queuedMessagesBySession(),
    [sessionId]: rest,
  });
  return first;
}

// ---------------------------------------------------------------------------
// Lineage, Turn Changes & Error Retry helpers
// ---------------------------------------------------------------------------

export function recordSessionLineage(sessionId: string, record: SessionLineageRecord): void {
  sessionLineageMap.set({ ...sessionLineageMap(), [sessionId]: record });
}

const MAX_MESSAGE_AUX_ENTRIES = 2000;

function trimMapToCap<T>(map: Record<string, T>, cap: number): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= cap) return map;
  const trimmed: Record<string, T> = {};
  for (const k of keys.slice(-cap)) {
    trimmed[k] = map[k];
  }
  return trimmed;
}

export function recordUserMessageUuid(messageId: string, uuid: string): void {
  userUuidByMessageId.set(trimMapToCap({ ...userUuidByMessageId(), [messageId]: uuid }, MAX_MESSAGE_AUX_ENTRIES));
}

export function recordTurnChanges(
  messageId: string,
  diff: string,
  explicitFiles?: TurnChangedFile[],
): void {
  const prev = turnChangesByMessageId()[messageId];
  const parsedFiles = explicitFiles?.length ? explicitFiles : parseUnifiedDiffFiles(diff);
  const mergedFiles = [...(prev?.files ?? [])];
  for (const f of parsedFiles) {
    const idx = mergedFiles.findIndex((m) => m.path === f.path);
    if (idx >= 0) mergedFiles[idx] = f;
    else mergedFiles.push(f);
  }
  turnChangesByMessageId.set(
    trimMapToCap(
      {
        ...turnChangesByMessageId(),
        [messageId]: {
          diff: diff || prev?.diff || "",
          files: mergedFiles,
          undone: false,
        },
      },
      MAX_MESSAGE_AUX_ENTRIES,
    ),
  );
}

export function markTurnChangesUndone(messageId: string, undone: boolean): void {
  const prev = turnChangesByMessageId()[messageId];
  if (!prev) return;
  turnChangesByMessageId.set({
    ...turnChangesByMessageId(),
    [messageId]: { ...prev, undone },
  });
}

export function setErrorRetryText(sessionId: string, text: string | undefined): void {
  errorRetryTextBySession.set({ ...errorRetryTextBySession(), [sessionId]: text });
}
