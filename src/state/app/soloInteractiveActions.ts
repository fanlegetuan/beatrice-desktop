import { closeLiveAgent, resolveLiveApproval, rewindLiveAgentFiles, setLivePlanMode } from "../../agent/agentManager";
import { tr, trVars } from "../../i18n";
import { parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import {
  execWorkspaceGitBatch,
} from "../../transport/nodeM3Client";
import {
  redactSensitiveText,
  type ErrorDiagnosisSource,
} from "../models/chatErrorsModel";
import { reportSilentError } from "../diagnosticsStore";
import {
  buildBatchedGitApplyCommands,
  editingMessageDraft,
  editingMessageId,
  errorRetryTextBySession,
  markTurnChangesUndone,
  pendingAskBySession,
  pendingPlanBySession,
  queuedMessagesBySession,
  recordSessionLineage,
  rewindPreviewModal,
  setErrorRetryText,
  setPendingAsk,
  setPendingPlan,
  turnChangesByMessageId,
  updatePendingPlan,
  userUuidByMessageId,
  type RewindPreviewModalState,
} from "../soloInteractionStore";
import { liveErrorBySession, setLiveSessionError } from "../chatBannersStore";
import { stopAllMediaPlayback } from "../lightboxStore";
import {
  clearSessionComposerDraft,
  saveSessionComposerDraft,
} from "../composerDraftStore";
import { requestComposerEditorFocus } from "../models/composerEditorBus";
import {
  docJsonContainsAtomChip,
  plainTextToComposerDocJson,
} from "../models/composerEditorNodesModel";
import { getRasterMimeForPath } from "../models/reviewDiffModel";
import { resolveUserMessageAttachedFiles } from "../models/userMessageAttachments";
import { showToast } from "../../utils/toast";
import type { SoloMessage, SoloSessionItem } from "../../transport/types";
import {
  appMode,
  credentials,
  connectionMode,
  workspaces,
  activeWorkspaceId,
  sessions,
  sessionWorkdir,
  activeSessionId,
  messagesBySession,
  composerDraft,
  settingsOpen,
  activeWorkspace,
  activeSession,
  setSessionPendingApproval,
  syncRealPersistence,
  refreshCurrentCredentials,
} from "./coreSignals";
import { CONTINUE_AFTER_ERROR } from "./agentText";
import { clarifyGoal } from "./goals";
import { createSoloSession, refreshReviewEverywhere } from "./workspaceActions";
import { perWindow, stay, thisWindow } from "../windowState";
import { invalidateSessionHistoryHydration } from "./soloSessionHistory";
import { appendMessage, isSessionActivelyStreaming, patchMessage, sendSoloMessage, stopStreaming } from "./soloTurnActions";
import { previewFileRestore, restoreFiles } from "./turnSavepoints";
import { messageOf } from "../../utils/errors";

// ---------------------------------------------------------------------------
// P1-Wave 1 Interactive Solo Actions: AskUserQuestion, Plan Review, Fork, Edit, Retry, Rewind, Turn Undo
// ---------------------------------------------------------------------------

export async function submitPendingAskWizard(sessionId: string): Promise<void> {
  const state = pendingAskBySession()[sessionId];
  if (!state) return;
  const answers = { ...state.answers };
  setPendingAsk(sessionId, undefined);
  if (connectionMode() === "real" && !state.isDemo) {
    try {
      await stay(resolveLiveApproval(sessionId, state.requestId, {
        behavior: "allow",
        answers,
      }));
    } catch (err) {
      setPendingAsk(sessionId, state);
      throw err;
    }
    clarifyGoal(sessionId, state.questions, answers);
    return;
  }
  const summary = Object.entries(answers)
    .map(([k, v]) => `- **${k}**: ${v || "(skipped)"}`)
    .join("\n");
  appendMessage(sessionId, {
    id: `msg-ask-ans-${Date.now()}`,
    sessionId,
    role: "assistant",
    content: `已提交问答向导答复：\n${summary || "- (全部跳过)"}`,
    createdAt: Date.now(),
  });
}

export async function skipPendingAskWizard(sessionId: string): Promise<void> {
  const state = pendingAskBySession()[sessionId];
  if (!state) return;
  setPendingAsk(sessionId, undefined);
  if (connectionMode() === "real" && !state.isDemo) {
    try {
      await stay(resolveLiveApproval(sessionId, state.requestId, {
        behavior: "allow",
        answers: {},
      }));
    } catch (err) {
      setPendingAsk(sessionId, state);
      throw err;
    }
    return;
  }
  appendMessage(sessionId, {
    id: `msg-ask-skip-${Date.now()}`,
    sessionId,
    role: "assistant",
    content: "已跳过本次问答向导。",
    createdAt: Date.now(),
  });
}

export async function approvePendingPlanAction(sessionId: string): Promise<void> {
  const state = pendingPlanBySession()[sessionId];
  if (!state) return;
  const edited = state.editedPlan;
  const restoreMode = state.previousPermissionMode;
  const applyLocalRestoreMode = () => {
    sessions.set(
      sessions().map((item) =>
        item.id === sessionId
          ? { ...item, permissionMode: restoreMode, planModeEnabled: false, updatedAt: Date.now() }
          : item,
      ),
    );
    syncRealPersistence(sessionId);
  };
  updatePendingPlan(sessionId, (p) => ({ ...p, status: "approved", viewerState: "minimized" }));
  if (connectionMode() === "real" && !state.isDemo) {
    const sess = sessions().find((s) => s.id === sessionId);
    if (sess?.engine === "codex") {
      applyLocalRestoreMode();
      await stay(setLivePlanMode(sessionId, false));
      setPendingPlan(sessionId, undefined);
      const changed = edited.trim() !== state.plan.trim();
      await stay(sendSoloMessage(
        changed
          ? `Implement the plan. Follow this revised plan:\n\n${edited}`
          : "Implement the plan.",
        { sessionId, independent: true },
      ));
      return;
    }
    try {
      await stay(resolveLiveApproval(sessionId, state.requestId, {
        behavior: "allow",
        editedPlan: edited,
        restorePermissionMode: restoreMode,
      }));
    } catch (err) {
      setPendingPlan(sessionId, state);
      throw err;
    }
    applyLocalRestoreMode();
    setPendingPlan(sessionId, undefined);
    return;
  }
  applyLocalRestoreMode();
  setPendingPlan(sessionId, undefined);
  appendMessage(sessionId, {
    id: `msg-plan-ok-${Date.now()}`,
    sessionId,
    role: "assistant",
    content: `计划已批准并恢复权限模式为 \`${restoreMode}\`，开始按计划执行。`,
    createdAt: Date.now(),
  });
}

export async function revisePendingPlanAction(sessionId: string): Promise<void> {
  const state = pendingPlanBySession()[sessionId];
  if (!state) return;
  const feedback = state.feedbackDraft.trim();
  if (!feedback) return;
  updatePendingPlan(sessionId, (p) => ({ ...p, status: "revised", feedbackDraft: "" }));
  if (connectionMode() === "real" && !state.isDemo) {
    const sess = sessions().find((s) => s.id === sessionId);
    if (sess?.engine === "codex") {
      sessions.set(
        sessions().map((item) =>
          item.id === sessionId ? { ...item, planModeEnabled: true, updatedAt: Date.now() } : item,
        ),
      );
      syncRealPersistence(sessionId);
      await stay(setLivePlanMode(sessionId, true));
      setPendingPlan(sessionId, undefined);
      await stay(sendSoloMessage(feedback, { sessionId, independent: true }));
      return;
    }
    try {
      await stay(resolveLiveApproval(sessionId, state.requestId, {
        behavior: "deny",
        reason: feedback,
      }));
    } catch (err) {
      setPendingPlan(sessionId, state);
      throw err;
    }
    setPendingPlan(sessionId, undefined);
    return;
  }
  setPendingPlan(sessionId, undefined);
  appendMessage(sessionId, {
    id: `msg-plan-rev-${Date.now()}`,
    sessionId,
    role: "assistant",
    content: `已提交计划修改意见：${feedback}`,
    createdAt: Date.now(),
  });
}

export async function cancelPendingPlanAction(sessionId: string): Promise<void> {
  const state = pendingPlanBySession()[sessionId];
  if (!state) return;
  setPendingPlan(sessionId, undefined);
  if (connectionMode() === "real" && !state.isDemo) {
    const sess = sessions().find((s) => s.id === sessionId);
    if (sess?.engine === "codex") {
      sessions.set(
        sessions().map((item) =>
          item.id === sessionId ? { ...item, planModeEnabled: false, updatedAt: Date.now() } : item,
        ),
      );
      syncRealPersistence(sessionId);
      await stay(setLivePlanMode(sessionId, false));
      return;
    }
    await stay(resolveLiveApproval(sessionId, state.requestId, {
      behavior: "deny",
      dismissed: true,
      reason: "Plan review dismissed by user",
    }));
    return;
  }
  appendMessage(sessionId, {
    id: `msg-plan-cancel-${Date.now()}`,
    sessionId,
    role: "assistant",
    content: "已取消本次计划审查。",
    createdAt: Date.now(),
  });
}

let forkSessionIdSeq = 0;

/**
 * The last remote message / turn a conversation cut at `targetIndex` keeps. Both engines cut *after* the
 * anchor, so a user message is excluded by naming the one before it.
 */
export function resolveForkAnchorTurnId(
  list: ReadonlyArray<{ role: string; remoteUuid?: string }>,
  targetIndex: number,
): string | null {
  const target = list[targetIndex];
  if (!target) return null;
  const kept = list.slice(0, target.role === "user" ? targetIndex : targetIndex + 1);
  return kept.findLast((m) => m.remoteUuid?.trim())?.remoteUuid?.trim() ?? null;
}

/** Forks a Solo session at a user or assistant message matching Beatrice useForkAtMessage.ts boundary rules. */
export function forkSessionAtMessage(sessionId: string, messageId: string): SoloSessionItem | null {
  const source = sessions().find((s) => s.id === sessionId);
  if (!source) return null;
  const list = messagesBySession()[sessionId] ?? [];
  const idx = list.findIndex((m) => m.id === messageId);
  if (idx < 0) return null;
  const target = list[idx];

  // User message: copy strictly BEFORE target and pre-fill target text into forked composer (zero attachments).
  // Assistant message: copy THROUGH target (end of assistant turn) with empty forked composer (zero attachments).
  const copied = (target.role === "user" ? list.slice(0, idx) : list.slice(0, idx + 1)).map(
    (m, i) => ({
      ...m,
      id: `msg-fork-${Date.now()}-${i}`,
      streaming: false,
    }),
  );

  const newId = `sess-fork-${Date.now()}-${++forkSessionIdSeq}`;
  const cleanTitle = source.title.startsWith("[Fork]") ? source.title : `[Fork] ${source.title}`;
  const forked: SoloSessionItem = {
    ...source,
    id: newId,
    title: cleanTitle,
    pinned: false,
    archived: false,
    ephemeralDraft: false,
    serverSessionId: null,
    resumeId: null,
    pendingBranch: null,
    sideChat: null,
    forkOrigin: {
      parentSessionId: source.id,
      forkedAtMessageId: messageId,
      copiedCount: copied.length,
    },
    updatedAt: Date.now(),
  };

  const forkedAtTurnId = resolveForkAnchorTurnId(list, idx);
  const sourceResumeId = source.pendingBranch?.resumeId ?? source.resumeId;
  // Forking at the very first message keeps nothing: that is a new conversation, not an uncut copy.
  if (sourceResumeId && (forkedAtTurnId || copied.length > 0)) {
    forked.pendingBranch = { resumeId: sourceResumeId, atTurnId: forkedAtTurnId };
  }

  sessions.set([forked, ...sessions()]);
  messagesBySession.set({
    ...messagesBySession(),
    [newId]: copied.map((m) => ({ ...m, sessionId: newId })),
  });
  recordSessionLineage(newId, {
    parentSessionId: source.id,
    forkedAtMessageId: messageId,
    forkedAtTurnId,
    forkedFromResumeId: sourceResumeId ?? null,
    copiedMessageCount: copied.length,
    forkedAtMs: Date.now(),
  });
  stopAllMediaPlayback();

  const forkPrefillText =
    target.role === "user"
      ? target.userPromptText !== undefined
        ? target.userPromptText
        : target.content
      : "";
  if (target.role === "user" && forkPrefillText) {
    const prefillDoc = plainTextToComposerDocJson(forkPrefillText);
    saveSessionComposerDraft(newId, {
      text: forkPrefillText,
      docJson: prefillDoc,
      hasAtomChips: docJsonContainsAtomChip(prefillDoc),
      attachments: [],
    });
  } else {
    clearSessionComposerDraft(newId);
  }
  activeSessionId.set(newId);
  if (source.workspaceId && activeWorkspaceId() !== source.workspaceId) {
    activeWorkspaceId.set(source.workspaceId);
  }
  if (!settingsOpen() && appMode() === "solo") {
    requestComposerEditorFocus();
  }
  syncRealPersistence(newId);
  return forked;
}

export async function editLastUserMessageAndResend(
  sessionId: string,
  messageId: string,
  newText: string,
  allowFileRestore = true,
  opts?: { quotesEncoded?: boolean },
): Promise<void> {
  const clean = newText.trim();
  const list = messagesBySession()[sessionId] ?? [];
  const idx = list.findIndex((m) => m.id === messageId && m.role === "user");
  if (idx < 0) {
    throw new Error("EDIT_NOT_LAST_MESSAGE");
  }
  // Its files go out with it again.
  const attachments = resolveUserMessageAttachedFiles(list[idx]!).map((file, at) => ({ ...file, id: `resent-${messageId}-${at}`, size: file.size ?? 0, mimeType: file.mimeType ?? getRasterMimeForPath(file.remotePath) ?? "" }));
  if (!clean && attachments.length === 0) {
    throw new Error("EDIT_EMPTY_TEXT");
  }
  // What waits was written for what is taken back now, and would go out first.
  if ((queuedMessagesBySession()[sessionId]?.length ?? 0) > 0) {
    throw new Error("EDIT_QUEUE_NOT_EMPTY");
  }
  let lastUserIdx = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (idx !== lastUserIdx) {
    throw new Error("EDIT_NOT_LAST_MESSAGE");
  }

  const here = thisWindow();
  const beside = activeSession()?.id !== sessionId;
  await stay(executeRewind(sessionId, messageId, allowFileRestore));
  await stay(sendSoloMessage(clean, { ...opts, sessionId, independent: true, attachments, ...(beside ? { background: true } : {}) }));
  here(() => {
    editingMessageId.set(null);
    editingMessageDraft.set("");
  });
}

/**
 * Single-message local deletion matching upstream `useDeleteMessage.ts` rules:
 * - Blocked while a turn is actively streaming (returns false).
 * - User message: removes only that message.
 * - Assistant message: removes the assistant turn following the preceding user message.
 */
export function deleteSoloMessage(sessionId: string, messageId: string): boolean {
  if (isSessionActivelyStreaming(sessionId)) return false;
  const list = messagesBySession()[sessionId] ?? [];
  const idx = list.findIndex((m) => m.id === messageId);
  if (idx < 0) return false;

  const target = list[idx];
  let next: typeof list;
  if (target.role === "user") {
    next = [...list.slice(0, idx), ...list.slice(idx + 1)];
  } else {
    let start = idx;
    while (start > 0 && list[start - 1].role !== "user") start -= 1;
    let end = idx + 1;
    while (end < list.length && list[end].role !== "user") end += 1;
    next = [...list.slice(0, start), ...list.slice(end)];
  }

  messagesBySession.set({
    ...messagesBySession(),
    [sessionId]: next,
  });
  if (next.length === 0) {
    invalidateSessionHistoryHydration(sessionId);
  } else if (!target.systemCard && connectionMode() === "real") {
    // The agent still remembers it: it starts over and is told what is left.
    void closeLiveAgent(sessionId);
    sessions.set(sessions().map((s) => (s.id === sessionId ? { ...s, serverSessionId: null, resumeId: null, pendingBranch: null, rebuild: true } : s)));
  }
  if (editingMessageId() === messageId) {
    editingMessageId.set(null);
    editingMessageDraft.set("");
  }
  syncRealPersistence(sessionId);
  return true;
}

export async function retryLastFailedTurn(sessionId: string): Promise<void> {
  const prompt = errorRetryTextBySession()[sessionId] ?? liveErrorBySession()[sessionId]?.retryText;
  if (!prompt) return;
  setErrorRetryText(sessionId, undefined);
  setLiveSessionError(sessionId, null);
  await stay(sendSoloMessage(prompt, { sessionId, independent: true, reuseTrailingUserTurn: true }));
}

/** Dismisses the active live error banner and marks any matching undismissed trailing error row dismissed in SQLite. */
export function dismissLiveSessionError(sessionId: string): void {
  setLiveSessionError(sessionId, null);
  setErrorRetryText(sessionId, undefined);
  const msgs = messagesBySession()[sessionId] ?? [];
  const last = msgs[msgs.length - 1];
  if (last?.errorRecord && !last.errorRecord.dismissed) {
    patchMessage(sessionId, last.id, (m) =>
      m.errorRecord
        ? {
            ...m,
            errorRecord: { ...m.errorRecord, dismissed: true },
          }
        : m,
    );
    syncRealPersistence(sessionId);
  }
}

/** Marks a persisted trailing error message as dismissed in SQLite so it demotes to a static ErrorMessageCard. */
export function dismissTailErrorMessage(sessionId: string, messageId: string): void {
  patchMessage(sessionId, messageId, (m) =>
    m.errorRecord
      ? {
          ...m,
          errorRecord: { ...m.errorRecord, dismissed: true },
        }
      : m,
  );
  syncRealPersistence(sessionId);
}

/** Sends a continuation turn after an interrupted or failed trailing error row. */
export async function continueAfterTailError(
  sessionId: string,
  messageId?: string,
): Promise<void> {
  if (messageId) {
    dismissTailErrorMessage(sessionId, messageId);
  }
  setLiveSessionError(sessionId, null);
  setErrorRetryText(sessionId, undefined);
  await stay(sendSoloMessage(
    CONTINUE_AFTER_ERROR,
    { sessionId, independent: true, literalText: true, hidden: true },
  ));
}

/** Cancels scheduled AWB quota auto-continue on the active session's live/tail error state. */
export function cancelAwbQuotaAutoResume(sessionId: string, messageId?: string): void {
  const live = liveErrorBySession()[sessionId];
  if (live && live.awbQuotaResumeAt != null) {
    setLiveSessionError(sessionId, { ...live, awbQuotaResumeAt: null });
  }
  if (messageId) {
    patchMessage(sessionId, messageId, (m) =>
      m.errorRecord ? { ...m, errorRecord: { ...m.errorRecord, quotaResumeAt: null } } : m,
    );
    syncRealPersistence(sessionId);
  }
}

/** Opens a new Solo session in the same workspace pre-seeded with the localized diagnose error prompt. */
export function diagnoseSessionError(sessionId: string, source: ErrorDiagnosisSource): void {
  const sess = sessions().find((s) => s.id === sessionId);
  const wsId = sess?.workspaceId ?? activeWorkspace()?.id;
  createSoloSession(wsId);
  const redactedDetails = redactSensitiveText(source.details).trim();
  const detailsWithReason = source.reason
    ? `${redactedDetails}\nreason: ${redactSensitiveText(source.reason).trim()}`
    : redactedDetails;
  const prompt = trVars("chat.errorBanner.diagnosePrompt", {
    sessionUrl: `beatrice://session/${sessionId}`,
    message: redactSensitiveText(source.message).trim(),
    details: detailsWithReason,
  });
  composerDraft.set(prompt);
}

const rewindPreviews = perWindow(() => ({ count: 0 }));

/** Asks, in the window it was asked for in, what going back to before a message would change. */
export async function openRewindPreview(sessionId: string, messageId: string): Promise<void> {
  const sess = sessions().find((s) => s.id === sessionId);
  const ws = workspaces().find((w) => w.id === sess?.workspaceId) ?? activeWorkspace();
  if (!sess || !ws) return;

  const here = thisWindow();
  const own = rewindPreviews();
  const count = ++own.count;
  const nothing: RewindPreviewModalState = { open: true, sessionId, messageId, status: "empty", files: [], insertions: 0, deletions: 0, conversationOnly: true, allowFileRestore: false };
  rewindPreviewModal.set({ ...nothing, status: "loading", conversationOnly: false, allowFileRestore: true });
  const show = (found: Partial<RewindPreviewModalState>) =>
    here(() => {
      if (count === own.count && rewindPreviewModal()?.open) rewindPreviewModal.set({ ...nothing, ...found });
    });

  if (parseSshProjectWorkingDir(ws.rootUri)) return show({});
  if (connectionMode() === "demo") {
    return show({ status: "default", files: ["src/state/appStore.ts", "src/features/solo/SoloMessageStream.tsx"], insertions: 14, deletions: 3, conversationOnly: false, allowFileRestore: true });
  }
  if (!credentials()) return;

  const userUuid = userUuidByMessageId()[messageId];
  try {
    if (sess.engine === "claude-code" && userUuid) {
      const { canRewind, filesChanged = [], insertions = 0, deletions = 0, error } = await stay(rewindLiveAgentFiles(sessionId, userUuid, true));
      return show({ status: canRewind && filesChanged.length > 0 ? "default" : "empty", files: filesChanged, insertions, deletions, conversationOnly: !canRewind, error, allowFileRestore: canRewind });
    }
    const diff = sess.engine === "codex" ? await stay(previewFileRestore(sessionId, sessionWorkdir(sess, ws), userMessageIds(sessionId), messageId)) : null;
    if (!diff) return show({});
    show({ status: diff.paths.length > 0 ? "default" : "empty", files: diff.paths, insertions: diff.insertions, deletions: diff.deletions, conversationOnly: false, allowFileRestore: true });
  } catch (err) {
    show({ status: "error", error: messageOf(err) });
  }
}

const userMessageIds = (sessionId: string): string[] =>
  (messagesBySession()[sessionId] ?? []).filter((m) => m.role === "user").map((m) => m.id);

/**
 * How the agent's own conversation goes back to before message `idx`: continue from a copy cut there, or
 * start over when nothing comes before it. Without this the model still remembers what was taken back.
 */
function rewoundConversation(
  sess: SoloSessionItem,
  list: readonly SoloMessage[],
  idx: number,
): Pick<SoloSessionItem, "resumeId" | "pendingBranch"> & Partial<Pick<SoloSessionItem, "serverSessionId">> {
  const source = sess.pendingBranch?.resumeId ?? sess.resumeId;
  if (!source || !list.slice(0, idx).some((m) => m.role === "user")) {
    return { serverSessionId: null, resumeId: null, pendingBranch: null };
  }
  const atTurnId = resolveForkAnchorTurnId(list, idx);
  if (!atTurnId) throw new Error(tr("solo.rewind.unsupportedHistory"));
  return { resumeId: null, pendingBranch: { resumeId: source, atTurnId } };
}

/** Takes the conversation (and, if asked, the files) back to before a user message. Throws without changing the list. */
async function executeRewind(sessionId: string, messageId: string, allowFileRestore: boolean): Promise<void> {
  const sess = sessions().find((s) => s.id === sessionId);
  const ws = workspaces().find((w) => w.id === sess?.workspaceId) ?? activeWorkspace();
  if (!sess || !ws) return;
  const list = messagesBySession()[sessionId] ?? [];
  const idx = list.findIndex((m) => m.id === messageId);
  if (idx < 0) return;

  if (list.some((m) => m.streaming)) stopStreaming(sessionId);

  if (connectionMode() === "real") {
    const conversation = rewoundConversation(sess, list, idx);
    const workdir = sessionWorkdir(sess, ws);
    if (allowFileRestore && !parseSshProjectWorkingDir(workdir)) {
      const userUuid = userUuidByMessageId()[messageId];
      if (sess.engine === "codex") {
        await stay(restoreFiles(sessionId, workdir, userMessageIds(sessionId), messageId));
      } else if (userUuid) {
        await stay(rewindLiveAgentFiles(sessionId, userUuid, false));
      }
    }
    await stay(closeLiveAgent(sessionId));
    sessions.set(sessions().map((s) => (s.id === sessionId ? { ...s, ...conversation, updatedAt: Date.now() } : s)));
  }

  const remaining = list.slice(0, idx);
  messagesBySession.set({
    ...messagesBySession(),
    [sessionId]: remaining,
  });
  if (remaining.length === 0) {
    invalidateSessionHistoryHydration(sessionId);
  }
  syncRealPersistence(sessionId, true);
  refreshReviewEverywhere();
}

export async function commitRewindAction(): Promise<void> {
  const modal = rewindPreviewModal();
  if (!modal || modal.status === "loading") return;
  rewindPreviews().count += 1;
  rewindPreviewModal.set(null);
  try {
    await stay(executeRewind(modal.sessionId, modal.messageId, modal.allowFileRestore && !modal.conversationOnly));
  } catch (err) {
    reportSilentError("solo.rewind", err);
    showToast({ title: tr("solo.rewind.failed"), description: messageOf(err), tone: "error" });
  }
}

export async function undoOrReapplyTurnChanges(
  sessionId: string,
  messageId: string,
  reverse: boolean,
): Promise<{ ok: boolean; message: string }> {
  const record = turnChangesByMessageId()[messageId];
  const sess = sessions().find((s) => s.id === sessionId);
  const ws = workspaces().find((w) => w.id === sess?.workspaceId) ?? activeWorkspace();
  if (!record || !ws || !sess) return { ok: false, message: "No turn changes found" };
  if (parseSshProjectWorkingDir(ws.rootUri)) {
    return { ok: false, message: "SSH workspaces do not support git_exec patch apply" };
  }
  if (connectionMode() === "real") {
    const creds = credentials();
    if (!creds || !record.diff.trim()) {
      return { ok: false, message: "No patch available for git apply" };
    }
    try {
      const results = await stay(execWorkspaceGitBatch(
        creds,
        sessionWorkdir(sess, ws),
        buildBatchedGitApplyCommands(record.diff, reverse),
        refreshCurrentCredentials,
      ));
      const failed = results.find((r) => r.exitCode !== 0);
      if (failed) {
        return { ok: false, message: failed.stderr || `git apply exited ${failed.exitCode}` };
      }
      markTurnChangesUndone(messageId, reverse);
      refreshReviewEverywhere();
      return { ok: true, message: reverse ? tr("chat.turnChanges.undoSuccess") : tr("chat.turnChanges.reapplySuccess") };
    } catch (err) {
      return { ok: false, message: messageOf(err) };
    }
  }
  markTurnChangesUndone(messageId, reverse);
  return { ok: true, message: reverse ? tr("chat.turnChanges.undoSuccess") : tr("chat.turnChanges.reapplySuccess") };
}

export async function resolveApproval(
  messageId: string,
  decision: "approved" | "approved_session" | "denied",
  sessionId = activeSession()?.id,
): Promise<void> {
  const sess = sessions().find((s) => s.id === sessionId);
  if (!sess) return;
  const target = (messagesBySession()[sess.id] ?? []).find((m) => m.id === messageId);
  patchMessage(sess.id, messageId, (m) =>
    m.approval ? { ...m, approval: { ...m.approval, status: decision } } : m,
  );
  setSessionPendingApproval(sess.id, false);
  if (connectionMode() === "real" && target?.approval?.requestId) {
    await stay(resolveLiveApproval(sess.id, target.approval.requestId, {
      behavior:
        decision === "approved_session"
          ? "allow_session"
          : decision === "approved"
            ? "allow"
            : "deny",
    }));
  }
}
