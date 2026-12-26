/**
 * [INPUT]:  Chat session id, target `TeamChatMessage`, space id, and optional switch callback.
 * [OUTPUT]: Shared Team Chat command executors (`executeTeamChatFork`, `executeTeamChatEditResend`,
 *           `executeTeamChatRollback`, `changeRunFiles`) reused identically across Full-Page, Docked, and Floating chat windows.
 * [POS]:    Team Chat conversation command coordinator (`src/features/team/teamChatCommands.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { getAuthEpoch, isAuthEpochCurrent } from "../../state/authEpoch";
import {
  chatChangesOf,
  chatEventsRevisionByChatId,
  loadChatConversation,
  loadChatP2StateAction,
  resolveChatCommandAnchorAction,
  runChatCommandAction,
} from "../../state/teamP2Store";
import {
  chatMessagesById,
  loadRealTeamDomain,
  refreshActiveChatMessages,
  teamChats,
} from "../../state/teamStore";
import { fetchTeamChats } from "../../transport/teamClient";
import {
  buildChatEditResendCommandBody,
  buildChatForkCommandBody,
  buildChatRollbackCommandBody,
  buildTurnChangeCommandBody,
  type TeamChatForkAnchor,
} from "../../transport/teamP2Client";
import type { TeamChatMessage } from "../../transport/types";
import { messageOf } from "../../utils/errors";

function isChatCommandSucceeded(status: string): boolean {
  return status === "completed" || status === "succeeded";
}

function formatChatCommandError(res: { status: string; error?: unknown }): string {
  const err = res.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") {
    const obj = err as { message?: unknown; error?: unknown };
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
    try {
      const serialized = JSON.stringify(err);
      if (serialized && serialized !== "{}") return serialized;
    } catch (serializeErr) {
      reportSilentError("teamChat.formatCommandError", serializeErr);
    }
  }
  return tr("team.inbox.toast.actionFailed");
}

function isRevisionConflictError(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown } | null | undefined;
  if (e?.code === "team_chat_revision_conflict") return true;
  return e?.status === 409 && /revision/i.test(messageOf(err));
}

async function runAnchoredChatCommand(params: {
  chatId: string;
  runId?: string;
  command: "fork" | "edit_resend" | "rollback";
  role?: "user" | "assistant";
  buildBody: (revision: number, anchor: TeamChatForkAnchor) => Record<string, unknown>;
}): Promise<{ status: string; targetChatId?: string; revision?: number; error?: unknown } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resolved = await resolveChatCommandAnchorAction(
      connectionMode(),
      credentials(),
      params.chatId,
      { runId: params.runId, command: params.command, role: params.role },
      refreshCurrentCredentials,
    );
    if (!resolved) return null;
    try {
      return await runChatCommandAction(
        connectionMode(),
        credentials(),
        params.chatId,
        params.buildBody(resolved.revision, resolved.anchor),
        refreshCurrentCredentials,
      );
    } catch (err) {
      if (attempt === 0 && isRevisionConflictError(err)) continue;
      throw err;
    }
  }
  return null;
}

export async function executeTeamChatFork(params: {
  chatId: string;
  msg: TeamChatMessage;
  spaceId: string;
  onSwitchChat: (targetChatId: string) => void;
}): Promise<void> {
  if (!params.chatId || !params.msg.run_id) return;
  try {
    const res = await runAnchoredChatCommand({
      chatId: params.chatId,
      runId: params.msg.run_id,
      command: "fork",
      role: params.msg.role,
      buildBody: (revision, anchor) => buildChatForkCommandBody(revision, anchor),
    });
    if (!res) {
      showToast({ title: tr("team.p2.noRunToFork"), tone: "info" });
      return;
    }
    if (!isChatCommandSucceeded(res.status)) {
      showToast({ title: formatChatCommandError(res), tone: "error" });
      return;
    }
    if (res.targetChatId) {
      const creds = credentials();
      const epoch = getAuthEpoch();
      if (connectionMode() === "real" && creds && params.spaceId) {
        try {
          const chats = await fetchTeamChats(creds, params.spaceId, refreshCurrentCredentials, "active");
          if (isAuthEpochCurrent(epoch) && Array.isArray(chats)) {
            teamChats.set(chats);
          }
        } catch (err) {
          reportSilentError("features.team.teamChatCommands.forkChats", err);
        }
        if (!isAuthEpochCurrent(epoch)) return;
        params.onSwitchChat(res.targetChatId);
        void refreshActiveChatMessages(creds, res.targetChatId, refreshCurrentCredentials, {
          expectedSpaceId: params.spaceId,
        });
        void loadChatP2StateAction("real", creds, params.spaceId, res.targetChatId, refreshCurrentCredentials).catch(
          (err) => reportSilentError("features.team.teamChatCommands.forkP2", err),
        );
        void loadRealTeamDomain(creds, params.spaceId, refreshCurrentCredentials).catch((err) =>
          reportSilentError("features.team.teamChatCommands.fork", err),
        );
      } else {
        params.onSwitchChat(res.targetChatId);
      }
    }
    showToast({ title: tr("team.p2.forkChat"), tone: "success" });
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
  }
}

export async function executeTeamChatEditResend(params: {
  chatId: string;
  msg: TeamChatMessage;
  nextText: string;
  spaceId: string;
}): Promise<boolean> {
  const trimmed = params.nextText.trim();
  if (!params.chatId || !trimmed) return false;
  try {
    const res = await runAnchoredChatCommand({
      chatId: params.chatId,
      runId: params.msg.run_id ?? undefined,
      command: "edit_resend",
      role: "user",
      buildBody: (revision, anchor) => buildChatEditResendCommandBody(revision, anchor, trimmed),
    });
    if (!res) {
      showToast({ title: tr("team.chat.action.noAnchor"), tone: "info" });
      return false;
    }
    if (!isChatCommandSucceeded(res.status)) {
      showToast({ title: formatChatCommandError(res), tone: "error" });
      return false;
    }
    const creds = credentials();
    if (connectionMode() === "real" && creds) {
      await refreshActiveChatMessages(creds, params.chatId, refreshCurrentCredentials, {
        expectedSpaceId: params.spaceId,
      });
      void loadChatP2StateAction(
        connectionMode(),
        creds,
        params.spaceId,
        params.chatId,
        refreshCurrentCredentials,
      );
    } else {
      chatMessagesById.update((map) => {
        const list = map[params.chatId] ?? [];
        const idx = list.findIndex((m) => m.id === params.msg.id);
        if (idx < 0) return map;
        const nextList = [...list.slice(0, idx), { ...params.msg, content: trimmed }];
        return { ...map, [params.chatId]: nextList };
      });
    }
    showToast({ title: tr("team.chat.action.editResendDone"), tone: "success" });
    return true;
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
    return false;
  }
}

export async function executeTeamChatRollback(params: {
  chatId: string;
  msg: TeamChatMessage;
  spaceId: string;
}): Promise<boolean> {
  if (!params.chatId) return false;
  const ok = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("team.chat.action.rewindTitle"),
    description: tr("team.chat.action.rewindDesc"),
    confirmLabel: tr("team.chat.action.rewindConfirm"),
    destructive: true,
  });
  if (!ok) return false;
  try {
    const res = await runAnchoredChatCommand({
      chatId: params.chatId,
      runId: params.msg.run_id ?? undefined,
      command: "rollback",
      role: params.msg.role,
      buildBody: (revision, anchor) => buildChatRollbackCommandBody(revision, anchor),
    });
    if (!res) {
      showToast({ title: tr("team.chat.action.noAnchor"), tone: "info" });
      return false;
    }
    if (!isChatCommandSucceeded(res.status)) {
      showToast({ title: formatChatCommandError(res), tone: "error" });
      return false;
    }
    const creds = credentials();
    if (connectionMode() === "real" && creds) {
      await refreshActiveChatMessages(creds, params.chatId, refreshCurrentCredentials, {
        expectedSpaceId: params.spaceId,
      });
      void loadChatP2StateAction(
        connectionMode(),
        creds,
        params.spaceId,
        params.chatId,
        refreshCurrentCredentials,
      );
    } else {
      chatMessagesById.update((map) => {
        const list = map[params.chatId] ?? [];
        const idx = list.findIndex((m) => m.id === params.msg.id);
        if (idx < 0) return map;
        const cut = params.msg.role === "user" ? idx : idx + 1;
        return { ...map, [params.chatId]: list.slice(0, cut) };
      });
    }
    showToast({ title: tr("team.chat.action.rewindDone"), tone: "info" });
    return true;
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
    return false;
  }
}

/** Takes the changes of a run back, turn by turn, or does them again. */
export async function changeRunFiles(chatId: string, runId: string, reverse: boolean): Promise<{ ok: boolean; message: string }> {
  const creds = credentials();
  const epoch = getAuthEpoch();
  const turns = chatChangesOf(chatId).get(runId)?.turns.filter((turn) => turn.undone !== reverse) ?? [];
  if (connectionMode() !== "real" || !creds) return { ok: false, message: tr("chat.turnChanges.actionFailed") };
  try {
    for (const turn of reverse ? [...turns].reverse() : turns) {
      const revision = chatEventsRevisionByChatId()[chatId] ?? 0;
      const { status, error } = await runChatCommandAction("real", creds, chatId, buildTurnChangeCommandBody(revision, runId, turn.id, turn.undone ? "undone" : "applied"), refreshCurrentCredentials);
      if (!isAuthEpochCurrent(epoch)) return { ok: false, message: tr("chat.turnChanges.actionFailed") };
      if (status !== "completed" && status !== "succeeded") throw Object.assign(new Error(JSON.stringify(error ?? status)), { code: (error as { code?: unknown } | null | undefined)?.code });
      // The next one has to name the state this one left behind.
      await loadChatConversation(creds, chatId, refreshCurrentCredentials);
    }
    return { ok: true, message: tr(reverse ? "chat.turnChanges.undoSuccess" : "chat.turnChanges.reapplySuccess") };
  } catch (err) {
    reportSilentError("team.chat.changes", err);
    void loadChatConversation(creds, chatId, refreshCurrentCredentials).catch((again) => reportSilentError("team.chat.changes", again));
    return { ok: false, message: tr(FAILURES[String((err as { code?: unknown } | null)?.code)] ?? "chat.turnChanges.actionFailed") };
  }
}

const FAILURES: Readonly<Record<string, string>> = {
  team_turn_change_busy: "chat.turnChanges.actionRunning",
  team_turn_change_wrong_state: "chat.turnChanges.actionConflict",
  team_turn_change_unsupported: "chat.turnChanges.actionUnavailable",
};
