/**
 * [INPUT]:  Real Claude/Codex agent stream events (`AgentEvent`) for an active Solo turn.
 * [OUTPUT]: `openSteeredReply` and `applyRealAgentEvent` driving message patching, tool steps, approvals, usage, compact cards, and turn completion.
 * [POS]:    `src/state/app/`, called by `src/state/app/soloTurnActions.ts` with `SoloTurnEventHooks` (zero circular imports).
 */
import { batch } from "nsh";
import { closeLiveAgent } from "../../agent/agentManager";
import type { AgentEvent } from "../../agent/types";
import { stopUnansweredTasks } from "../../agent/tasks/sessionTasks";
import { totalUsageTokens } from "../../agent/usage/turnUsage";
import { tr } from "../../i18n";
import { showToast } from "../../utils/toast";
import type { SoloMessage } from "../../transport/types";
import { setLiveSessionError } from "../chatBannersStore";
import { dispatchSoloTurnNotification } from "../notificationsController";
import { scheduleHomeUsageDashboardRefresh } from "../p2NodeStore";
import { attentionOfRun, finishRunTurn, runOfTurn } from "../schedulerHostStore";
import { leadAwaitsReports } from "../orcaTurns";
import { soloAutomations } from "../m3Store";
import { buildLocalContextUsageEstimate } from "../models/chatContextUsageModel";
import {
  applySessionTodoUpdate,
  queueSteerUncertainBySession,
  queuedMessagesBySession,
  recordTurnChanges,
  recordUserMessageUuid,
  removeQueuedMessage,
  sealSessionTodos,
  setErrorRetryText,
  setPendingAsk,
  setPendingPlan,
  setQueuePaused,
  steeringQueuedIdsBySession,
} from "../soloInteractionStore";
import {
  AWB_QUOTA_EXCEEDED_REASON,
  AWB_QUOTA_RESUME_WHEN_RECOVERED,
  resolveModelUnavailableReason,
} from "../models/chatErrorsModel";
import {
  silentEncryptedRetryEnabled,
  soloQuotaAutoResume,
} from "../models/settingsAdvancedBatchModel";
import { rateHistoryBySession, recordSessionTokenSpeed } from "../tokenRateStore";
import {
  activeSessionId,
  connectionMode,
  credentials,
  isAuthEpochCurrent,
  messagesBySession,
  refreshCurrentCredentials,
  sessions,
  setSessionPendingApproval,
  streamingStartedAtBySession,
  syncRealPersistence,
} from "./coreSignals";
import { addEvent, endTool } from "./replySteps";
import { invalidateSessionHistoryHydration } from "./soloSessionHistory";
import { dropTurnSavepoint, finishTurnSavepoint } from "./turnSavepoints";
import { refreshReviewEverywhere } from "./workspaceActions";
import {
  abortedAssistantIds,
  activeTurnBySession,
  appendMessage,
  clearPendingStreamDeltas,
  compactTurnSessions,
  enqueueStreamDelta,
  finishedTurnBySession,
  flushPendingStreamDeltas,
  goalGoesOn,
  isNoopAutomationReply,
  lastStreamFlushAtBySession,
  noteOpenTurn,
  patchMessage,
  replyOf,
  resentTurnBySession,
  setActiveTurn,
  setSessionStreamingFlag,
  setSessionStreamingPhase,
  showTokenCount,
  soloTurnState,
  startsFollowUpReply,
  visiblePrompt,
  type ActiveSoloTurn,
  type SoloSendOptions,
} from "./soloTurnStreamState";

export interface SoloTurnEventHooks {
  drainQueue: (sessionId: string) => void;
  retrySend: (prompt: string, opts: SoloSendOptions) => Promise<void>;
}

/** Continues a turn in a new reply below the steered message; the one above it ends (or goes, if still empty). */
export function openSteeredReply(sessionId: string, turn: ActiveSoloTurn, dropPrevious: boolean): ActiveSoloTurn {
  const next: ActiveSoloTurn = {
    ...turn,
    turnSeq: ++soloTurnState.turnSeqCounter,
    assistantId: `msg-a-${Date.now()}-${++soloTurnState.messageIdSeq}`,
    continues: turn.continues ?? turn.turnSeq,
    steered: "answered",
  };
  if (dropPrevious) {
    messagesBySession.set({
      ...messagesBySession(),
      [sessionId]: (messagesBySession()[sessionId] ?? []).filter((m) => m.id !== turn.assistantId),
    });
  } else {
    patchMessage(sessionId, turn.assistantId, (m) => ({ ...m, streaming: false }));
  }
  lastStreamFlushAtBySession.delete(sessionId);
  setActiveTurn(sessionId, next);
  appendMessage(sessionId, {
    id: next.assistantId,
    sessionId,
    role: "assistant",
    content: "",
    streaming: true,
    createdAt: Date.now(),
  });
  return next;
}

export function applyRealAgentEvent(
  sessionId: string,
  sourceAssistantId: string,
  sourceTurnSeq: number,
  turnEpoch: number,
  ev: AgentEvent,
  hooks: SoloTurnEventHooks,
): void {
  if (!isAuthEpochCurrent(turnEpoch)) return;
  const own = sessions().find((s) => s.id === sessionId);
  if (!own) return;

  if (ev.type === "session_ready") {
    return;
  }

  let currentTurn = activeTurnBySession.get(sessionId);
  if (
    !currentTurn &&
    finishedTurnBySession.get(sessionId) === sourceTurnSeq &&
    own.engine === "claude-code" &&
    startsFollowUpReply(ev)
  ) {
    currentTurn = {
      turnSeq: ++soloTurnState.turnSeqCounter,
      assistantId: `msg-a-${Date.now()}-${++soloTurnState.messageIdSeq}`,
      epoch: turnEpoch,
      continues: sourceTurnSeq,
    };
    setActiveTurn(sessionId, currentTurn);
    appendMessage(sessionId, {
      id: currentTurn.assistantId,
      sessionId,
      role: "assistant",
      content: "",
      streaming: true,
      createdAt: Date.now(),
    });
    setSessionStreamingFlag(sessionId, true);
  }
  if (
    currentTurn?.steered === "pending" &&
    (currentTurn.turnSeq === sourceTurnSeq || currentTurn.continues === sourceTurnSeq) &&
    startsFollowUpReply(ev)
  ) {
    flushPendingStreamDeltas(sessionId);
    const before = (messagesBySession()[sessionId] ?? []).find((m) => m.id === currentTurn!.assistantId);
    const unanswered = !before?.content.trim() && !before?.thinking?.trim() && !before?.toolCalls?.length;
    if (unanswered || ev.type !== "text_delta" || /^\s*\n/.test(ev.text)) {
      currentTurn = openSteeredReply(sessionId, currentTurn, unanswered);
      if (ev.type === "text_delta") ev = { ...ev, text: ev.text.trimStart() };
    }
  }
  const isFollowUp = currentTurn?.continues === sourceTurnSeq;
  const assistantId = isFollowUp ? currentTurn!.assistantId : sourceAssistantId;
  const turnSeq = isFollowUp ? currentTurn!.turnSeq : sourceTurnSeq;
  const ownsTurn =
    !abortedAssistantIds.has(assistantId) &&
    currentTurn !== undefined &&
    currentTurn.turnSeq === turnSeq &&
    currentTurn.assistantId === assistantId &&
    currentTurn.epoch === turnEpoch;

  if (ev.type === "agent_task_update") {
    // Background work reports to the reply it was started from, also after that reply has ended.
    const { update } = ev;
    const holder = (messagesBySession()[sessionId] ?? []).findLast((m) =>
      m.agentTasks?.some((task) => task.taskId === update.taskId),
    );
    if (!holder && !ownsTurn) return;
    const ended = update.status !== "running" && !ownsTurn;
    const report = ev;
    patchMessage(sessionId, holder?.id ?? assistantId, (m) => addEvent(m, report));
    if (ended) syncRealPersistence(sessionId);
    return;
  }

  if (!ownsTurn) {
    if (ev.type === "turn_complete" || ev.type === "closed" || ev.type === "error") {
      abortedAssistantIds.delete(assistantId);
    }
    return;
  }

  // Coalesce high-frequency text/thinking deltas at 30fps (with immediate flush on first chunk for 0ms TTFT);
  // flush any buffered chunks synchronously before every structural or terminal event to preserve exact ordering.
  if (ev.type === "text_delta") {
    enqueueStreamDelta(sessionId, assistantId, turnEpoch, "text", ev.text);
    return;
  }
  if (ev.type === "thinking_delta") {
    enqueueStreamDelta(sessionId, assistantId, turnEpoch, "thinking", ev.text);
    return;
  }
  if (ev.type === "token_speed") {
    recordSessionTokenSpeed(sessionId, streamingStartedAtBySession()[sessionId] ?? null, ev.speed);
    showTokenCount(sessionId, ev.speed.totalOutputTokens ?? ev.speed.tokens);
    return;
  }

  flushPendingStreamDeltas(sessionId);

  if (ev.type === "plan_mode_changed") {
    sessions.set(
      sessions().map((s) => (s.id === sessionId ? { ...s, planModeEnabled: ev.enabled } : s)),
    );
    syncRealPersistence(sessionId);
    return;
  }

  let suppressTurnCompleteNotification = false;
  if (ev.type === "turn_complete") {
    const run = runOfTurn(sessionId);
    const auto = run && soloAutomations().find((a) => a.id === run.scheduleId);
    const replyText = (messagesBySession()[sessionId] ?? []).find((m) => m.id === assistantId)?.content?.trim();
    const attention = attentionOfRun(run?.id);
    suppressTurnCompleteNotification = attention === "silent" || (attention !== "notify" && Boolean(auto?.silentIfNoop && isNoopAutomationReply(replyText)));
  }
  // A review reports in the task it is about; a goal that goes on is not done either.
  const quiet = own.purpose?.kind === "review" || (ev.type === "turn_complete" && goalGoesOn(sessionId, assistantId));
  if (!suppressTurnCompleteNotification && !quiet && !(ev.type === "turn_complete" && leadAwaitsReports(sessionId))) {
    dispatchSoloTurnNotification(sessionId, ev);
  }
  if (ev.type === "tool_start") {
    batch(() => {
      setSessionStreamingPhase(sessionId, { kind: "tool", tool: ev.name, summary: ev.summary });
      // Claude announces a tool when its block opens and again with the full arguments.
      const started = ev;
      patchMessage(sessionId, assistantId, (m) => addEvent(m, started));
    });
  } else if (ev.type === "tool_result") {
    // A tool started before a steered message reports to the reply it was started from.
    const caller = (messagesBySession()[sessionId] ?? []).findLast((m) => m.toolCalls?.some((tc) => tc.id === ev.id));
    const { id, output, images } = ev;
    patchMessage(sessionId, caller?.id ?? assistantId, (m) => endTool(m, id, output, undefined, images));
  } else if (ev.type === "todo_update") {
    const msgIdx = Math.max(0, (messagesBySession()[sessionId]?.length ?? 1) - 1);
    batch(() => {
      applySessionTodoUpdate(sessionId, ev.items, ev.source, ev.clear, msgIdx);
      const plan = ev;
      patchMessage(sessionId, assistantId, (m) => addEvent(m, plan));
    });
  } else if (ev.type === "turn_diff_update") {
    recordTurnChanges(assistantId, ev.diff, ev.files);
  } else if (ev.type === "user_uuid") {
    const uid = soloTurnState.lastUserMessageIdBySession[sessionId];
    if (uid) {
      recordUserMessageUuid(uid, ev.uuid);
      if (ev.confirmed && ev.uuid.trim()) {
        patchMessage(sessionId, uid, (m) => ({ ...m, remoteUuid: ev.uuid.trim() }));
      }
    }
  } else if (ev.type === "assistant_uuid") {
    const cleanUuid = ev.uuid.trim();
    if (cleanUuid) {
      patchMessage(sessionId, assistantId, (m) => ({ ...m, remoteUuid: cleanUuid }));
    }
  } else if (ev.type === "compact_boundary") {
    const compactMeta = compactTurnSessions.get(sessionId);
    if (compactMeta) compactMeta.sawBoundary = true;
    const existing = messagesBySession()[sessionId] ?? [];
    const fallbackPre = compactMeta?.preTokens ?? buildLocalContextUsageEstimate(existing, own.model ?? "").totalTokens;
    const preTokens = ev.preTokens ?? fallbackPre;
    const postTokens = ev.postTokens ?? Math.max(0, Math.round(preTokens * 0.35));
    appendMessage(sessionId, {
      id: `msg-sys-compact-${Date.now()}-${++soloTurnState.messageIdSeq}`,
      sessionId,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "compact",
        data: {
          trigger: ev.trigger,
          preTokens,
          postTokens,
          ...(compactMeta ? { durationMs: Math.max(0, Date.now() - compactMeta.startedAt) } : {}),
        },
      },
      createdAt: Date.now(),
    });
  } else if (ev.type === "approval_request") {
    if (ev.kind === "ask_user_question" && ev.questions?.length) {
      setPendingAsk(sessionId, {
        requestId: ev.requestId,
        sessionId,
        questions: ev.questions,
        currentIndex: 0,
        answers: {},
        customDrafts: {},
        viewerState: "expanded",
      });
      return;
    }
    if (ev.kind === "plan_review") {
      const prevMode = own.permissionMode === "plan" ? "acceptEdits" : (own.permissionMode ?? "default");
      const planText = ev.plan || ev.commandOrPath || "# Execution Plan\n\n(No plan details returned)";
      setPendingPlan(sessionId, {
        requestId: ev.requestId,
        sessionId,
        plan: planText,
        editedPlan: planText,
        planFilePath: ev.planFilePath,
        viewerState: "expanded",
        lastExpandedState: "expanded",
        feedbackDraft: "",
        previousPermissionMode: prevMode,
        status: "pending",
      });
      return;
    }
    batch(() => {
      patchMessage(sessionId, assistantId, (m) => ({
        ...m,
        approval: {
          id: ev.requestId,
          requestId: ev.requestId,
          kind: ev.kind,
          toolName: ev.toolName,
          commandOrPath: ev.commandOrPath,
          reason: ev.reason,
          status: "pending",
        },
      }));
      setSessionPendingApproval(sessionId, true);
    });
  } else if (ev.type === "turn_complete") {
    clearPendingStreamDeltas(sessionId);
    batch(() => {
      if (ev.usage?.outputTokens) showTokenCount(sessionId, ev.usage.outputTokens);
      setErrorRetryText(sessionId, undefined);
      setLiveSessionError(sessionId, null);
      setSessionPendingApproval(sessionId, false);
      patchMessage(sessionId, assistantId, (m) => ({
        ...m,
        streaming: false,
        ...(ev.turnId && !m.remoteUuid ? { remoteUuid: ev.turnId } : {}),
        ...(ev.usage ? { usage: ev.usage } : {}),
      }));
      if (ev.turnId) {
        const uid = soloTurnState.lastUserMessageIdBySession[sessionId];
        if (uid) {
          patchMessage(sessionId, uid, (m) => (m.remoteUuid ? m : { ...m, remoteUuid: ev.turnId }));
        }
      }
    });
    const compactMeta = compactTurnSessions.get(sessionId);
    if (compactMeta) {
      compactTurnSessions.delete(sessionId);
      if (!compactMeta.sawBoundary) {
        const postTokens = ev.usage?.inputTokens ?? compactMeta.preTokens;
        appendMessage(sessionId, {
          id: `msg-sys-compact-${Date.now()}-${++soloTurnState.messageIdSeq}`,
          sessionId,
          role: "assistant",
          content: "",
          systemCard: {
            cardType: "compact",
            data: {
              trigger: "manual",
              preTokens: compactMeta.preTokens,
              postTokens,
              durationMs: Math.max(0, Date.now() - compactMeta.startedAt),
            },
          },
          createdAt: Date.now(),
        });
      }
    }
    const { origin = "user" } = activeTurnBySession.get(sessionId) ?? {};
    if (activeTurnBySession.get(sessionId)?.turnSeq === turnSeq) {
      activeTurnBySession.delete(sessionId);
      finishedTurnBySession.set(sessionId, sourceTurnSeq);
    }
    resentTurnBySession.delete(sessionId);
    if (!isFollowUp || currentTurn?.steered) void finishTurnSavepoint(sessionId);
    setSessionStreamingFlag(sessionId, false);
    showTokenCount(sessionId, 0);
    sealSessionTodos(sessionId);
    const replyText = (messagesBySession()[sessionId] ?? []).find((m) => m.id === assistantId)?.content?.trim();
    finishRunTurn(sessionId, suppressTurnCompleteNotification ? "skipped" : "success", replyText?.slice(0, 200));
    syncRealPersistence(sessionId, true);
    refreshReviewEverywhere();
    scheduleHomeUsageDashboardRefresh(connectionMode(), credentials(), refreshCurrentCredentials);
    setTimeout(() => hooks.drainQueue(sessionId), 0);
    soloTurnState.afterTurn({ sessionId, status: "success", origin: isFollowUp && !currentTurn?.steered ? "user" : origin, ...replyOf(sessionId, assistantId), ...(ev.silent ? { silent: true } : {}) });
  } else if (ev.type === "quota_exceeded" || ev.type === "error") {
    dropTurnSavepoint(sessionId);
    const failedPrompt = soloTurnState.lastSentPromptBySession[sessionId];
    const failedTurn = soloTurnState.lastTurnBySession[sessionId];
    const sess = sessions().find((s) => s.id === sessionId);
    // The node no longer has the conversation to resume; every further turn would fail the same way.
    const conversationLost =
      ev.type === "error" &&
      sess?.engine === "claude-code" &&
      Boolean(sess.resumeId || sess.pendingBranch) &&
      /No conversation found with session ID/i.test(ev.message);
    const badReasoning =
      ev.type === "error" &&
      silentEncryptedRetryEnabled() &&
      /encrypted[_ ]?(content|reasoning)|invalid encrypted/i.test(ev.message);
    if (failedPrompt && (conversationLost || badReasoning) && !resentTurnBySession.has(sessionId)) {
      resentTurnBySession.add(sessionId);
      if (activeTurnBySession.get(sessionId)?.turnSeq === turnSeq) {
        activeTurnBySession.delete(sessionId);
      }
      setSessionStreamingFlag(sessionId, false);
      const list = messagesBySession()[sessionId] ?? [];
      messagesBySession.set({
        ...messagesBySession(),
        [sessionId]: list.flatMap((m) => (m.id !== assistantId ? [m] : m.content.trim() ? [{ ...m, streaming: false }] : [])),
      });
      if (conversationLost) {
        invalidateSessionHistoryHydration(sessionId);
        sessions.set(
          sessions().map((s) =>
            s.id === sessionId ? { ...s, serverSessionId: null, resumeId: null, pendingBranch: null, rebuild: true } : s,
          ),
        );
        showToast({ title: tr("solo.conversationLost"), tone: "warning" });
      }
      const closed = conversationLost ? closeLiveAgent(sessionId) : Promise.resolve();
      void closed.then(() => {
        if (!isAuthEpochCurrent(turnEpoch)) return;
        return hooks.retrySend(failedPrompt, {
          sessionId,
          literalText: true,
          independent: true,
          reuseTrailingUserTurn: true,
          ...failedTurn,
        });
      });
      return;
    }
    const retryText = visiblePrompt(sessionId);
    if (retryText) setErrorRetryText(sessionId, retryText);
    const reason =
      ev.type === "quota_exceeded"
        ? AWB_QUOTA_EXCEEDED_REASON
        : resolveModelUnavailableReason(ev.message, null);
    const quotaResumeAt =
      ev.type === "quota_exceeded" && soloQuotaAutoResume()
        ? (typeof ev.resetAt === "number" && Number.isFinite(ev.resetAt) && ev.resetAt > 0
            ? ev.resetAt
            : AWB_QUOTA_RESUME_WHEN_RECOVERED)
        : null;
    setLiveSessionError(sessionId, {
      message: ev.message,
      reason,
      retryText: retryText ?? null,
      awbQuotaResumeAt: quotaResumeAt,
    });
    const errorRecord = {
      rawMessage: ev.message,
      reason,
      kind: "reply-error" as const,
      quotaResumeAt,
    };
    const existingList = messagesBySession()[sessionId] ?? [];
    const curAssistant = existingList.find((m) => m.id === assistantId);
    if (curAssistant && curAssistant.content.trim().length > 0) {
      // Preserve partial assistant output and append a dedicated persisted error row.
      patchMessage(sessionId, assistantId, (m) => ({ ...m, streaming: false }));
      appendMessage(sessionId, {
        id: `msg-err-${Date.now()}`,
        sessionId,
        role: "assistant",
        content: "",
        errorRecord,
        createdAt: Date.now(),
      });
    } else {
      patchMessage(sessionId, assistantId, (m) => ({
        ...m,
        streaming: false,
        errorRecord,
      }));
    }
    const { origin = "user" } = activeTurnBySession.get(sessionId) ?? {};
    if (activeTurnBySession.get(sessionId)?.turnSeq === turnSeq) {
      activeTurnBySession.delete(sessionId);
    }
    setSessionStreamingFlag(sessionId, false);
    showTokenCount(sessionId, 0);
    sealSessionTodos(sessionId, { turnFailed: true });
    finishRunTurn(sessionId, "failed", ev.message);
    syncRealPersistence(sessionId, true);
    const error = ev.type === "quota_exceeded" ? { message: ev.message, quota: { resetAt: ev.resetAt ?? null } } : { message: ev.message, cause: ev.cause, resetAt: ev.resetAt };
    soloTurnState.afterTurn({ sessionId, status: "failed", origin, ...replyOf(sessionId, assistantId), error });
  } else if (ev.type === "closed") {
    const wasStreaming = Boolean(
      (messagesBySession()[sessionId] ?? []).find((m) => m.id === assistantId)?.streaming,
    );
    patchMessage(sessionId, assistantId, (m) => (m.streaming ? { ...m, streaming: false } : m));
    const { origin = "user" } = activeTurnBySession.get(sessionId) ?? {};
    if (activeTurnBySession.get(sessionId)?.turnSeq === turnSeq) {
      activeTurnBySession.delete(sessionId);
    }
    setSessionStreamingFlag(sessionId, false);
    showTokenCount(sessionId, 0);
    if (wasStreaming) {
      dropTurnSavepoint(sessionId);
      if ((queuedMessagesBySession()[sessionId]?.length ?? 0) > 0) {
        setQueuePaused(sessionId, true);
      }
      const failedPrompt = visiblePrompt(sessionId);
      finishRunTurn(sessionId, "failed", ev.reason || "Connection closed");
      if (failedPrompt) setErrorRetryText(sessionId, failedPrompt);
      setLiveSessionError(sessionId, {
        message: ev.reason || "Connection closed",
        reason: "disconnected",
        retryText: failedPrompt ?? null,
        queuedSendRecovery: true,
      });
      sealSessionTodos(sessionId, { turnFailed: true });
      syncRealPersistence(sessionId, true);
      soloTurnState.afterTurn({ sessionId, status: "failed", origin, ...replyOf(sessionId, assistantId), error: { message: ev.reason || "Connection closed" } });
    }
  }
}

