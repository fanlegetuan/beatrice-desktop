import { signal } from "nsh";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
} from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { isTeamRequestCanceledError } from "../../transport/teamClient";
import {
  bulkTeamInboxAction,
  deleteTeamComment,
  fetchArchivedInboxPage,
  fetchFeedbackUpdates,
  fetchInboxUnreadSummary,
  fetchIssueChildDoneWakeup,
  fetchIssueChildren,
  fetchIssueInboxSnooze,
  fetchIssuePullRequestDiff,
  fetchRunDetail,
  fetchRunMessages,
  fetchSnoozedInbox,
  markFeedbackUpdatesRead,
  markInboxUnread,
  markIssueInboxRead,
  markIssueUnreadRead,
  setIssueInboxSnooze,
  toggleIssueReaction,
  unarchiveInboxItem,
  undoUnsubscribeArchiveInboxItem,
  unsubscribeArchiveInboxItem,
  updateTeamComment,
  type FeedbackUpdateEvent,
  type IssueChildDoneState,
  type IssuePullRequestDiff,
  type TeamRunMessageEntry,
} from "../../transport/teamP2Client";
import type { AwbSessionCredentials, ConnectionMode } from "../../transport/types";
import { orNothing } from "../orNothing";

// ---------------------------------------------------------------------------
// Signals — Issues, Comments, Inbox, Runs, Blobs & Feedback
// ---------------------------------------------------------------------------

export const issueReactionsByIssue = signal<Record<string, Record<string, number>>>({});
export const issueReactedByMeByIssue = signal<Record<string, string[]>>({});
export const issueSnoozeByIssue = signal<Record<string, { eligible: boolean; until: string | null }>>({});
export const activePrDiffPreview = signal<{ prId: string; diff: IssuePullRequestDiff } | null>(null);
export const issueChildDoneByIssue = signal<Record<string, IssueChildDoneState>>({});
export const issueChildrenGroups = signal<Array<{ stage: number | null; issue_ids: string[]; total: number; closed: number }>>([]);
export const inboxUnreadBySpace = signal<Record<string, number>>({});
export const archivedInboxItems = signal<Array<Record<string, unknown>>>([]);
export const archivedInboxCursor = signal<string | null>(null);
export const snoozedInboxItems = signal<Array<Record<string, unknown>>>([]);
/** One-shot Inbox view tab handoff (e.g. from Space Settings -> Notifications -> "View archived inbox"). */
export const requestedInboxViewTab = signal<"inbox" | "snoozed" | "archived" | null>(null);
/** Target comment or failed run captured on clicking an unread Inbox entry (`B8` auto-scroll & highlight). */
export const pendingIssueLanding = signal<{
  issueId: string;
  kind: "comment" | "run";
  id: string;
  attempt: number;
} | null>(null);
let issueLandingAttempt = 0;

export function setPendingIssueLanding(issueId: string, landing: { kind: "comment" | "run"; id: string } | null): void {
  if (!issueId || !landing || !landing.id) {
    pendingIssueLanding.set(null);
    return;
  }
  issueLandingAttempt += 1;
  pendingIssueLanding.set({ issueId, kind: landing.kind, id: landing.id, attempt: issueLandingAttempt });
}

export function clearPendingIssueLanding(issueId?: string): void {
  if (!issueId || pendingIssueLanding()?.issueId === issueId) {
    pendingIssueLanding.set(null);
  }
}

// Monotonic request generations & active AbortControllers for Inbox secondary lists & summary (`I01`/`I02`).
let archivedInboxReqSeq = 0;
let archivedInboxController: AbortController | null = null;
let snoozedInboxReqSeq = 0;
let snoozedInboxController: AbortController | null = null;
let inboxSummaryReqSeq = 0;

/** Invalidates and cancels all in-flight archived/snoozed/summary inbox reads (space switch, logout, unmount). */
export function invalidateInboxSecondaryRequests(): void {
  archivedInboxReqSeq += 1;
  snoozedInboxReqSeq += 1;
  inboxSummaryReqSeq += 1;
  if (archivedInboxController) {
    archivedInboxController.abort();
    archivedInboxController = null;
  }
  if (snoozedInboxController) {
    snoozedInboxController.abort();
    snoozedInboxController = null;
  }
}
export const activeRunTranscript = signal<{
  runId: string;
  detail?: Record<string, unknown>;
  messages: TeamRunMessageEntry[];
} | null>(null);
export const feedbackUpdatesList = signal<FeedbackUpdateEvent[]>([]);

export function resetIssuesInboxP2State(): void {
  invalidateInboxSecondaryRequests();
  issueReactionsByIssue.set({});
  issueReactedByMeByIssue.set({});
  issueSnoozeByIssue.set({});
  activePrDiffPreview.set(null);
  issueChildDoneByIssue.set({});
  issueChildrenGroups.set([]);
  inboxUnreadBySpace.set({});
  archivedInboxItems.set([]);
  archivedInboxCursor.set(null);
  snoozedInboxItems.set([]);
  requestedInboxViewTab.set(null);
  pendingIssueLanding.set(null);
  activeRunTranscript.set(null);
  feedbackUpdatesList.set([]);
}

export function seedDemoIssuesInboxP2State(): void {
  issueReactionsByIssue.set({
    "iss-101": { "👍": 2, "🚀": 1 },
  });
  issueReactedByMeByIssue.set({
    "iss-101": ["👍"],
  });
  inboxUnreadBySpace.set({ "space-eng": 3 });
  feedbackUpdatesList.set([
    { id: "fb-1", number: 42, kind: "reply", noteId: 101, occurredAt: "2026-12-12T03:00:00Z" },
  ]);
}

// ---------------------------------------------------------------------------
// Actions — Issues, Comments, Inbox, Runs, Blobs & Feedback
// ---------------------------------------------------------------------------

export async function mutateCommentP2Action(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  op:
    | { kind: "edit"; commentId: string; content: string; expectedRevision: number; attachmentIds?: string[]; inlineAttachmentIds?: string[]; suppressEmployeeIds?: string[] }
    | { kind: "delete"; commentId: string },
  refreshToken?: RefreshTokenFn,
): Promise<string> {
  if (mode === "demo" || !creds) {
    return `Comment ${op.kind}d`;
  }
  if (op.kind === "edit") {
    await updateTeamComment(creds, op.commentId, { content: op.content, expected_revision: op.expectedRevision, attachment_ids: op.attachmentIds, inline_attachment_ids: op.inlineAttachmentIds, suppress_employee_ids: op.suppressEmployeeIds }, refreshToken);
    return "Comment updated";
  }
  await deleteTeamComment(creds, op.commentId, refreshToken);
  return "Comment deleted";
}

export async function loadIssueP2ExtrasAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  refreshToken?: RefreshTokenFn,
  options?: { markUnreadRead?: boolean },
): Promise<void> {
  if (mode === "demo" || !creds) {
    issueChildDoneByIssue.set({
      ...issueChildDoneByIssue(),
      [issueId]: {
        id: "cd-demo",
        revision: 1,
        enabled: true,
        space_enabled: true,
        instruction: "Summarize all child issue results and review diffs.",
        default_instruction: "Notify parent issue when all child issues complete.",
        customized: true,
        paused_reason: null,
        blocked: "",
        issue_closed: false,
      },
    });
    return;
  }
  const owner = captureAccountOwnership(creds);
  const [children, snooze, childDone] = await Promise.all([
    orNothing(fetchIssueChildren(creds, issueId, refreshToken), "team.issueChildren"),
    orNothing(fetchIssueInboxSnooze(creds, issueId, refreshToken), "team.issueSnooze"),
    orNothing(fetchIssueChildDoneWakeup(creds, issueId, refreshToken), "team.issueChildDone"),
  ]);
  if (!isAccountOwnershipCurrent(owner)) return;
  if (children) issueChildrenGroups.set(children.groups);
  if (snooze) issueSnoozeByIssue.set({ ...issueSnoozeByIssue(), [issueId]: snooze });
  if (childDone) {
    issueChildDoneByIssue.set({ ...issueChildDoneByIssue(), [issueId]: childDone });
  }
  if (options?.markUnreadRead) {
    void markIssueInboxRead(creds, issueId, refreshToken).catch((err) => reportSilentError("state.teamP2.issuesInboxP2Store", err));
    void markIssueUnreadRead(creds, issueId, refreshToken).catch((err) => reportSilentError("state.teamP2.issuesInboxP2Store#2", err));
  }
}

export async function toggleIssueReactionAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  emoji: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const map = issueReactionsByIssue()[issueId] ?? {};
  const mineList = issueReactedByMeByIssue()[issueId] ?? [];
  const active = mineList.includes(emoji);
  if (mode === "real" && creds) {
    await toggleIssueReaction(creds, issueId, emoji, active, refreshToken);
  }
  const nextCount = active ? Math.max(0, (map[emoji] ?? 1) - 1) : (map[emoji] ?? 0) + 1;
  const nextMap = { ...map };
  if (nextCount <= 0) delete nextMap[emoji];
  else nextMap[emoji] = nextCount;
  issueReactionsByIssue.set({
    ...issueReactionsByIssue(),
    [issueId]: nextMap,
  });
  issueReactedByMeByIssue.set({
    ...issueReactedByMeByIssue(),
    [issueId]: active ? mineList.filter((e) => e !== emoji) : [...mineList, emoji],
  });
}

export async function snoozeIssueInboxAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  until: string | null,
  refreshToken?: RefreshTokenFn,
): Promise<{ previous_until: string | null }> {
  let prevUntil: string | null = issueSnoozeByIssue()[issueId]?.until ?? null;
  if (mode === "real" && creds) {
    const res = await setIssueInboxSnooze(creds, issueId, until, refreshToken);
    prevUntil = res.previous_until ?? null;
  }
  issueSnoozeByIssue.set({
    ...issueSnoozeByIssue(),
    [issueId]: { eligible: true, until },
  });
  return { previous_until: prevUntil };
}

export async function loadPrDiffAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  prId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) {
    activePrDiffPreview.set({
      prId,
      diff: {
        files: [
          {
            old_path: "src/transport/teamP2Client.ts",
            new_path: "src/transport/teamP2Client.ts",
            status: "modified",
            diff: "@@ -1,3 +1,5 @@\n+export async function fetchIssuePullRequestDiff() {}\n",
            too_large: false,
          },
        ],
        truncated: false,
        web_url: `https://gitlab.internal/eng/beatrice/-/merge_requests/${prId}`,
      },
    });
    return;
  }
  const diff = await fetchIssuePullRequestDiff(creds, issueId, prId, refreshToken);
  activePrDiffPreview.set({ prId, diff });
}

export async function manageInboxP2Action(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  op:
    | { kind: "unarchive"; inboxId: string; spaceId?: string }
    | { kind: "unread"; inboxId: string }
    | { kind: "unsubscribe-archive"; inboxId: string; scope?: "issue" | "subtree" }
    | { kind: "undo-unsubscribe"; inboxId: string; unsubscribedAt: string | null }
    | { kind: "load-archived"; spaceId: string; cursor?: string; filters?: { unreadOnly?: boolean; actors?: string[]; statuses?: string[]; priorities?: string[]; types?: string[]; receivedDates?: string[]; projects?: string[]; assignees?: string[]; labels?: string[]; dueDates?: string[]; negated?: string[]; today?: string; timeZone?: string } }
    | { kind: "load-snoozed"; spaceId: string }
    | { kind: "bulk"; spaceId: string; action: "mark-all-read" | "archive-all" | "archive-all-read" | "archive-completed" }
    | { kind: "refresh-summary" },
  refreshToken?: RefreshTokenFn,
): Promise<{ unsubscribed_at?: string | null; stale?: boolean; canceled?: boolean }> {
  if (mode === "demo" || !creds) {
    if (op.kind === "load-archived") {
      archivedInboxItems.set([
        { id: "arch-1", title: "Archived: Wave 4 parity sign-off", issue_identifier: "BEA-101", archived_at: "1d ago" },
      ]);
      archivedInboxCursor.set(null);
    } else if (op.kind === "unarchive") {
      archivedInboxItems.set(archivedInboxItems().filter((i) => String(i.id) !== op.inboxId));
    }
    return {};
  }
  const owner = captureAccountOwnership(creds);
  if (op.kind === "unarchive") {
    await unarchiveInboxItem(creds, op.inboxId, refreshToken);
    if (!isAccountOwnershipCurrent(owner)) return { stale: true };
    if (op.spaceId && !isTargetSpaceCurrent(op.spaceId, "active", owner)) return { stale: true };
    archivedInboxItems.set(archivedInboxItems().filter((i) => String(i.id) !== op.inboxId));
  } else if (op.kind === "unread") {
    await markInboxUnread(creds, op.inboxId, refreshToken);
  } else if (op.kind === "unsubscribe-archive") {
    return unsubscribeArchiveInboxItem(creds, op.inboxId, op.scope ?? "issue", refreshToken);
  } else if (op.kind === "undo-unsubscribe") {
    await undoUnsubscribeArchiveInboxItem(creds, op.inboxId, op.unsubscribedAt, refreshToken);
  } else if (op.kind === "load-archived") {
    const reqSeq = ++archivedInboxReqSeq;
    const isAppend = Boolean(op.cursor);
    if (archivedInboxController) {
      archivedInboxController.abort();
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    archivedInboxController = ctrl;
    try {
      const page = await fetchArchivedInboxPage(
        creds,
        op.spaceId,
        { cursor: op.cursor, ...(op.filters ?? {}), signal: ctrl?.signal },
        refreshToken,
      );
      if (
        reqSeq !== archivedInboxReqSeq ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(op.spaceId, "active", owner) ||
        (isAppend && archivedInboxCursor() !== op.cursor)
      ) {
        return { stale: true };
      }
      if (isAppend) {
        const existing = archivedInboxItems();
        const seenIds = new Set(existing.map((it) => String(it.id ?? "")));
        const dedupedNext = page.items.filter((it) => {
          const id = String(it.id ?? "");
          if (!id) return true;
          if (seenIds.has(id)) return false;
          seenIds.add(id);
          return true;
        });
        archivedInboxItems.set([...existing, ...dedupedNext]);
      } else {
        archivedInboxItems.set(page.items);
      }
      archivedInboxCursor.set(page.next_cursor);
    } catch (err) {
      if (
        isTeamRequestCanceledError(err) ||
        reqSeq !== archivedInboxReqSeq ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(op.spaceId, "active", owner)
      ) {
        return { stale: true, canceled: isTeamRequestCanceledError(err) };
      }
      throw err;
    } finally {
      if (archivedInboxController === ctrl) archivedInboxController = null;
    }
  } else if (op.kind === "load-snoozed") {
    const reqSeq = ++snoozedInboxReqSeq;
    if (snoozedInboxController) {
      snoozedInboxController.abort();
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    snoozedInboxController = ctrl;
    try {
      const rows = await fetchSnoozedInbox(
        creds,
        op.spaceId,
        refreshToken,
        ctrl ? { signal: ctrl.signal } : undefined,
      );
      if (
        reqSeq !== snoozedInboxReqSeq ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(op.spaceId, "active", owner)
      ) {
        return { stale: true };
      }
      snoozedInboxItems.set(rows);
    } catch (err) {
      if (
        isTeamRequestCanceledError(err) ||
        reqSeq !== snoozedInboxReqSeq ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(op.spaceId, "active", owner)
      ) {
        return { stale: true, canceled: isTeamRequestCanceledError(err) };
      }
      throw err;
    } finally {
      if (snoozedInboxController === ctrl) snoozedInboxController = null;
    }
  } else if (op.kind === "bulk") {
    await bulkTeamInboxAction(creds, op.spaceId, op.action, refreshToken);
  } else {
    const reqSeq = ++inboxSummaryReqSeq;
    const summary = await fetchInboxUnreadSummary(creds, refreshToken).catch((err) => {
      reportSilentError("team.inbox.unreadSummary", err);
      return null;
    });
    if (reqSeq !== inboxSummaryReqSeq || !isAccountOwnershipCurrent(owner)) {
      return { stale: true };
    }
    if (summary) inboxUnreadBySpace.set(summary);
  }
  return {};
}

/** The run opened last wins, whichever answers first. */
let openedRuns = 0;

export async function inspectTeamRunAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  op: { kind: "open"; runId: string },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) {
    activeRunTranscript.set({
      runId: op.runId,
      detail: { id: op.runId, status: "completed", model: "claude-sonnet-4-6" },
      messages: [
        { run_id: op.runId, seq: 1, type: "assistant", tool: null, call_id: null, content: "Verified all wire contracts and ran test suite.", input: null, output: null },
      ],
    });
    return;
  }
  const opened = ++openedRuns;
  const [detail, messages] = await Promise.all([
    fetchRunDetail(creds, op.runId, refreshToken).catch((err) => {
      reportSilentError("team.run.detail", err);
      return {};
    }),
    fetchRunMessages(creds, op.runId, 0, refreshToken).catch((err) => {
      reportSilentError("team.run.messages", err);
      return [];
    }),
  ]);
  if (opened === openedRuns) activeRunTranscript.set({ runId: op.runId, detail, messages });
}

export async function loadAndAckFeedbackUpdatesAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  ackIds?: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) {
    if (ackIds?.length) {
      feedbackUpdatesList.set(feedbackUpdatesList().filter((e) => !ackIds.includes(e.id)));
    }
    return;
  }
  if (ackIds?.length) {
    await markFeedbackUpdatesRead(creds, ackIds, refreshToken);
    feedbackUpdatesList.set(feedbackUpdatesList().filter((e) => !ackIds.includes(e.id)));
    return;
  }
  const res = await fetchFeedbackUpdates(creds, refreshToken).catch((err) => {
    reportSilentError("team.feedback.updates", err);
    return { projectUrl: "", events: [] };
  });
  feedbackUpdatesList.set(res.events);
}
