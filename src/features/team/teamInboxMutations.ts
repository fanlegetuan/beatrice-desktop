/**
 * [INPUT]:  Team Inbox signals/callbacks from `TeamInboxPane.tsx`.
 * [OUTPUT]: `createTeamInboxMutations` encapsulating undo, archive/restore, source-context retry,
 *           manual recreate, snooze, read/unread toggle, mute/unmute, and bulk actions.
 * [POS]:    `src/features/team/`, extracted from `TeamInboxPane.tsx`.
 */
import type { Signal } from "nsh";
import { requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeIssueId,
  activeSpaceId,
  archiveTeamInbox,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  teamInbox,
} from "../../state/appStore";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
} from "../../state/authEpoch";
import { openCreateIssueDialog } from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  manageInboxP2Action,
  snoozeIssueInboxAction,
  snoozedInboxItems,
} from "../../state/teamP2Store";
import { resolveActorName } from "../../team/spaceCatalog";
import { markTeamInboxRead } from "../../transport/teamClient";
import { retryRunSourceContext } from "../../transport/teamP2/issuesInboxApi";
import type { TeamInboxEntry } from "../../transport/types";
import type { InboxBulkAction, InboxViewTab } from "./inboxModel";
import type { TeamInboxUndoEntry } from "./TeamInboxSubpanels";

export interface TeamInboxMutationContext {
  viewTab: () => InboxViewTab;
  visibleRows: () => TeamInboxEntry[];
  lastUndo: Signal<TeamInboxUndoEntry>;
  mutedUndoByInboxId: Signal<Record<string, string | null | undefined>>;
  advanceSelectionAfterRemove: (removedIssueId: string, beforeRows: readonly TeamInboxEntry[]) => void;
  refreshMainInbox: (opts?: { unreadOnly?: boolean; replaceAll?: boolean }) => Promise<void>;
}

export function createTeamInboxMutations(ctx: TeamInboxMutationContext) {
  const {
    viewTab,
    visibleRows,
    lastUndo,
    mutedUndoByInboxId,
    advanceSelectionAfterRemove,
    refreshMainInbox,
  } = ctx;

  async function handleUndoBanner(): Promise<void> {
    const undo = lastUndo();
    if (!undo) return;
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    lastUndo.set(null);
    try {
      if (undo.kind === "snooze") {
        await snoozeIssueInboxAction(
          connectionMode(),
          creds,
          undo.entry.issue_id,
          undo.previousUntil,
          refreshCurrentCredentials,
        );
        if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
        if (sp && activeSpaceId() !== sp) return;
        if (undo.previousUntil) {
          teamInbox.set(teamInbox().filter((it) => it.id !== undo.entry.id));
        } else {
          snoozedInboxItems.set(snoozedInboxItems().filter((s) => String(s.id) !== undo.entry.id));
          if (!teamInbox().some((it) => it.id === undo.entry.id)) {
            teamInbox.set([{ ...undo.entry, snoozed_until: null }, ...teamInbox()]);
          }
        }
        await refreshMainInbox();
        return;
      }
      if (undo.kind === "mute") {
        await manageInboxP2Action(
          connectionMode(),
          creds,
          { kind: "undo-unsubscribe", inboxId: undo.entry.id, unsubscribedAt: undo.unsubscribedAt },
          refreshCurrentCredentials,
        );
        if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
        if (sp && activeSpaceId() !== sp) return;
        const nextMuted = { ...mutedUndoByInboxId() };
        delete nextMuted[undo.entry.id];
        mutedUndoByInboxId.set(nextMuted);
      } else {
        await manageInboxP2Action(
          connectionMode(),
          creds,
          { kind: "unarchive", inboxId: undo.entry.id },
          refreshCurrentCredentials,
        );
        if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
        if (sp && activeSpaceId() !== sp) return;
      }
      if (!teamInbox().some((it) => it.id === undo.entry.id)) {
        teamInbox.set([undo.entry, ...teamInbox()]);
      }
      await refreshMainInbox();
    } catch (err) {
      if (owner && !isAccountOwnershipCurrent(owner)) return;
      reportSilentError("team.inbox.undo", err);
      showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
    }
  }

  function handleArchiveOrRestore(entry: TeamInboxEntry): void {
    const beforeRows = visibleRows();
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    if (viewTab() === "archived") {
      void manageInboxP2Action(connectionMode(), creds, { kind: "unarchive", inboxId: entry.id }, refreshCurrentCredentials)
        .then(() => {
          if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
          if (sp && activeSpaceId() !== sp) return;
          advanceSelectionAfterRemove(entry.issue_id, beforeRows);
          if (!teamInbox().some((it) => it.id === entry.id)) teamInbox.set([entry, ...teamInbox()]);
          void refreshMainInbox();
        })
        .catch((err) => {
          if (owner && !isAccountOwnershipCurrent(owner)) return;
          reportSilentError("team.inbox.unarchive", err);
          showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
        });
      return;
    }
    lastUndo.set({ kind: "archive", entry });
    if (viewTab() === "snoozed") {
      snoozedInboxItems.set(snoozedInboxItems().filter((s) => String(s.id) !== entry.id));
    }
    archiveTeamInbox(entry.id);
    advanceSelectionAfterRemove(entry.issue_id, beforeRows);
    showToast({ title: tr("team.inbox.toast.archived"), tone: "info" });
  }

  async function retryWithSourceContext(runId: string): Promise<void> {
    const creds = credentials();
    if (!creds) return;
    try {
      await retryRunSourceContext(creds, runId, refreshCurrentCredentials);
      showToast({ title: tr("team.inbox.sourceRetryStarted"), tone: "success" });
    } catch (err) {
      reportSilentError("team.inbox.retrySourceContext", err);
      const gone = (err as { code?: unknown } | null)?.code === "source_context_retry_unavailable";
      showToast({ title: tr(gone ? "team.inbox.sourceRetryUnavailable" : "team.inbox.sourceRetryFailed"), tone: "error" });
    }
  }

  /** Puts what was asked for in the full form, assigned to the employee that could not create it. */
  function recreateByHand(entry: TeamInboxEntry): void {
    const { prompt = "", employee_id: employeeId = "" } = entry.quick_create ?? {};
    openCreateIssueDialog({
      ...(prompt ? { description: prompt } : {}),
      ...(employeeId
        ? {
            assigneeType: "employee" as const,
            assigneeId: employeeId,
            assigneeName: resolveActorName(activeSpaceId(), "employee", employeeId),
          }
        : {}),
    });
  }

  async function handleSnooze(entry: TeamInboxEntry, until: string | null): Promise<void> {
    const beforeRows = visibleRows();
    const previousUntil = entry.snoozed_until ?? null;
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    try {
      await snoozeIssueInboxAction(connectionMode(), creds, entry.issue_id, until, refreshCurrentCredentials);
      if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
      if (sp && activeSpaceId() !== sp) return;
      lastUndo.set({ kind: "snooze", entry, previousUntil });
      if (until) {
        teamInbox.set(teamInbox().filter((it) => it.id !== entry.id));
        snoozedInboxItems.set([
          {
            id: entry.id,
            issue_id: entry.issue_id,
            issue_identifier: entry.identifier,
            issue_title: entry.title,
            issue_status: entry.status_name,
            issue_priority: entry.priority,
            body: entry.summary,
            snoozed_until: until,
          },
          ...snoozedInboxItems().filter((s) => String(s.id) !== entry.id),
        ]);
        if (viewTab() === "inbox") advanceSelectionAfterRemove(entry.issue_id, beforeRows);
      } else {
        snoozedInboxItems.set(snoozedInboxItems().filter((s) => String(s.id) !== entry.id));
        if (!teamInbox().some((it) => it.id === entry.id)) {
          teamInbox.set([{ ...entry, snoozed_until: null }, ...teamInbox()]);
        }
        if (viewTab() === "snoozed") advanceSelectionAfterRemove(entry.issue_id, beforeRows);
      }
      showToast({ title: until ? tr("team.inbox.snooze.snoozed") : tr("team.inbox.snooze.returned"), tone: "info" });
    } catch (err) {
      if (owner && !isAccountOwnershipCurrent(owner)) return;
      reportSilentError("team.inbox.snooze", err);
      showToast({ title: tr("team.inbox.snooze.failed"), tone: "error" });
    }
  }

  // Upstream `InboxPage.tsx:1079-1089`: markRead calls `POST /team/v1/inbox/:id/read` directly without opening the issue.
  async function handleToggleRead(entry: TeamInboxEntry, markRead: boolean): Promise<void> {
    const prevUnread = entry.unread;
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    teamInbox.set(teamInbox().map((it) => (it.id === entry.id ? { ...it, unread: !markRead } : it)));
    try {
      if (markRead) {
        if (connectionMode() === "real" && creds) {
          await markTeamInboxRead(creds, sp, entry.id, refreshCurrentCredentials);
        }
      } else {
        await manageInboxP2Action(connectionMode(), creds, { kind: "unread", inboxId: entry.id }, refreshCurrentCredentials);
      }
    } catch (err) {
      if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
      if (sp && activeSpaceId() !== sp) return;
      reportSilentError(markRead ? "team.inbox.markRead" : "team.inbox.markUnread", err);
      teamInbox.set(teamInbox().map((it) => (it.id === entry.id ? { ...it, unread: prevUnread } : it)));
      showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
    }
  }

  async function handleMuteArchive(entry: TeamInboxEntry, scope: "issue" | "subtree" = "issue"): Promise<void> {
    const beforeRows = visibleRows();
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    try {
      const res = await manageInboxP2Action(
        connectionMode(),
        creds,
        { kind: "unsubscribe-archive", inboxId: entry.id, scope },
        refreshCurrentCredentials,
      );
      if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
      if (sp && activeSpaceId() !== sp) return;
      const unsubAt = res.unsubscribed_at ?? null;
      mutedUndoByInboxId.set({ ...mutedUndoByInboxId(), [entry.id]: unsubAt });
      lastUndo.set({ kind: "mute", entry, unsubscribedAt: unsubAt });
      teamInbox.set(teamInbox().filter((it) => it.id !== entry.id));
      snoozedInboxItems.set(snoozedInboxItems().filter((s) => String(s.id) !== entry.id));
      advanceSelectionAfterRemove(entry.issue_id, beforeRows);
      showToast({ title: tr("team.inbox.toast.unsubscribedArchived"), tone: "info" });
    } catch (err) {
      if (owner && !isAccountOwnershipCurrent(owner)) return;
      reportSilentError("team.inbox.muteArchive", err);
      showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
    }
  }

  async function handleUndoMute(entry: TeamInboxEntry): Promise<void> {
    const ts = mutedUndoByInboxId()[entry.id] ?? null;
    const sp = activeSpaceId();
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    try {
      await manageInboxP2Action(
        connectionMode(),
        creds,
        { kind: "undo-unsubscribe", inboxId: entry.id, unsubscribedAt: ts },
        refreshCurrentCredentials,
      );
      if (owner && (!isAccountOwnershipCurrent(owner) || (sp && !isTargetSpaceCurrent(sp, "active", owner)))) return;
      if (sp && activeSpaceId() !== sp) return;
      const next = { ...mutedUndoByInboxId() };
      delete next[entry.id];
      mutedUndoByInboxId.set(next);
      await refreshMainInbox();
    } catch (err) {
      if (owner && !isAccountOwnershipCurrent(owner)) return;
      reportSilentError("team.inbox.undoMute", err);
      showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
    }
  }

  async function handleBulkAction(action: InboxBulkAction): Promise<void> {
    const sp = activeSpaceId();
    const creds = credentials();
    if (!sp) return;
    const owner = creds ? captureAccountOwnership(creds) : null;
    if (action === "archive-all") {
      const ok = await requestConfirm({
        title: tr("team.inbox.menu.archiveAll"),
        description: tr("team.inbox.menu.archiveAllConfirm"),
        confirmLabel: tr("team.inbox.menu.archiveAll"),
        destructive: true,
      });
      if (!ok || activeSpaceId() !== sp) return;
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(sp, "active", owner))) return;
    }
    try {
      await manageInboxP2Action(connectionMode(), creds, { kind: "bulk", spaceId: sp, action }, refreshCurrentCredentials);
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(sp, "active", owner))) return;
      if (activeSpaceId() !== sp) return;
      if (action === "mark-all-read") {
        teamInbox.set(teamInbox().map((it) => ({ ...it, unread: false })));
        showToast({ title: tr("team.inbox.toast.markedAllRead"), tone: "success" });
      } else if (action === "archive-all") {
        teamInbox.set([]);
        activeIssueId.set("");
        showToast({ title: tr("team.inbox.toast.bulkArchived"), tone: "info" });
      } else if (action === "archive-all-read") {
        teamInbox.set(teamInbox().filter((it) => it.unread));
        showToast({ title: tr("team.inbox.toast.bulkArchived"), tone: "info" });
      } else if (action === "archive-completed") {
        teamInbox.set(
          teamInbox().filter((it) => {
            const cat = (it.status_category ?? "").toLowerCase();
            const st = (it.status_name ?? "").toLowerCase();
            return cat !== "done" && cat !== "closed" && !st.includes("done") && !st.includes("complete");
          }),
        );
        showToast({ title: tr("team.inbox.toast.bulkArchived"), tone: "info" });
      }
      await refreshMainInbox();
    } catch {
      if (owner && !isAccountOwnershipCurrent(owner)) return;
      showToast({ title: tr("team.inbox.toast.actionFailed"), tone: "error" });
    }
  }

  return {
    handleUndoBanner,
    handleArchiveOrRestore,
    retryWithSourceContext,
    recreateByHand,
    handleSnooze,
    handleToggleRead,
    handleMuteArchive,
    handleUndoMute,
    handleBulkAction,
  };
}
