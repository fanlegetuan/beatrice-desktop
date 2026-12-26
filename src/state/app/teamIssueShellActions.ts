/**
 * [INPUT]:  Active Team issue selection, window list, and Control Plane issue/comment APIs.
 * [OUTPUT]: Issue detail loading (`loadIssueDetail`, `openIssue*`, `loadingIssueIds`, `stopIssueLoads`),
 *           comment posting (`postTeamComment`), creation/patch/save/assign/delete actions.
 * [POS]:    `src/state/app/`, re-exported by `teamShellActions.ts`.
 */
import { signal } from "nsh";
import { Window } from "nsh/desktop";
import { isChinese, zhText } from "../../i18n";
import { resolveActorName } from "../../team/spaceCatalog";
import {
  deleteTeamIssue,
  fetchTeamIssueDetail,
  isTeamRequestCanceledError,
  markTeamInboxRead,
  parseTeamIssueDetail,
  parseTriggerOutcomes,
  patchTeamIssue,
  postTeamCommentRich,
  resolveIssueStatusFields,
  type IssuePatchInput,
} from "../../transport/teamClient";
import type {
  TeamCommentEntry,
  TeamCommentTriggerOutcome,
  TeamIssueDetail,
  TeamIssueSummary,
} from "../../transport/types";
import { messageOf } from "../../utils/errors";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
} from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import {
  addIssueWindow,
  closeIssueWindows,
  closeWindowsOfIssue,
  issueWindows,
  turnToIssue,
} from "../issueWindowStore";
import { announceIssueDispatch, guardIssueWrite } from "../issueWriteGuard";
import { saveIssueTextField, type EditableIssueTextField } from "../models/issueDetailModel";
import { loadIssueP1DetailsAction } from "../teamP1Store";
import {
  issueReactedByMeByIssue,
  issueReactionsByIssue,
  loadIssueP2ExtrasAction,
} from "../teamP2Store";
import { spaceStatuses } from "../teamSpaceSettingsStore";
import {
  captureTeamWriteScope,
  changeIssueRows,
  createIssueAction,
  isTeamWriteScopeCurrent,
  loadIssueRunsAction,
  myIssues,
  removeIssueRows,
  spaceIssues,
} from "../teamStore";
import { loadIssueWaveCExtras } from "../teamWaveCStore";
import {
  activeIssue,
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  issuesById,
  refreshCurrentCredentials,
  registerAccountResetHook,
  resolveTargetSpaceId,
  teamError,
  teamInbox,
} from "./coreSignals";

/** What is being read for the issues on screen; an issue that is no longer shown needs none. */
const issueLoads = new Map<string, AbortController>();
/** Those of them that have nothing to show yet are said to be loading. */
export const loadingIssueIds = signal<ReadonlySet<string>>(new Set());
const tellIssueLoads = (): void => loadingIssueIds.set(new Set(issueLoads.keys()));

export function stopIssueLoads(except: (issueId: string) => boolean = () => false): void {
  for (const [issueId, load] of issueLoads) {
    if (except(issueId)) continue;
    load.abort();
    issueLoads.delete(issueId);
  }
  tellIssueLoads();
}

/** In the main window, or in one of its own. */
export const isIssueShown = (issueId: string): boolean =>
  Boolean(issueId) && (activeIssueId() === issueId || issueWindows().some((window) => window.issueId === issueId));

registerAccountResetHook(closeIssueWindows);

/** Shows it where it was asked for: the main window, or the window of an issue whose link was pressed. */
export async function openIssue(issueId: string): Promise<void> {
  if (turnToIssue(issueId)) await loadIssueDetail(issueId);
  else await openIssueInMain(issueId);
}

/** For what does not come from a press in a window: a notification, the start of the app. */
export async function openIssueInMain(issueId: string): Promise<void> {
  activeIssueId.set(issueId);
  await loadIssueDetail(issueId);
}

/** Opens it in a window of its own; one that shows it already comes to the front. */
export function openIssueInWindow(issueId: string): void {
  const known = issueWindows().find((window) => window.issueId === issueId);
  if (known) return Window.get(known.id)?.focus();
  addIssueWindow(issueId);
  void loadIssueDetail(issueId);
}

/** Reads the issue again, and what belongs to it. Nothing happens to what is on screen but its contents. */
export async function loadIssueDetail(issueId: string): Promise<void> {
  stopIssueLoads((other) => other !== issueId && isIssueShown(other));
  const isInboxNav = activeTeamNav() === "inbox";
  const unreadInbox = isInboxNav ? undefined : teamInbox().find((item) => item.issue_id === issueId && item.unread);
  if (unreadInbox) {
    teamInbox.set(teamInbox().map((item) => (item.issue_id === issueId ? { ...item, unread: false } : item)));
  }
  if (connectionMode() === "demo") {
    void loadIssueP1DetailsAction("demo", null, issueId);
    return;
  }
  const creds = credentials();
  if (!creds) return;
  const owner = captureAccountOwnership(creds);
  const spId = resolveTargetSpaceId();
  const load = new AbortController();
  issueLoads.set(issueId, load);
  tellIssueLoads();
  try {
    if (unreadInbox && spId) {
      void markTeamInboxRead(creds, spId, unreadInbox.id, refreshCurrentCredentials).catch(
        (err) => reportSilentError("team.markInboxRead", err),
      );
    }
    void loadIssueWaveCExtras("real", creds, issueId, refreshCurrentCredentials);
    void loadIssueRunsAction("real", creds, issueId, refreshCurrentCredentials);
    void loadIssueP1DetailsAction("real", creds, issueId, refreshCurrentCredentials);
    void loadIssueP2ExtrasAction("real", creds, issueId, refreshCurrentCredentials, {
      markUnreadRead: Boolean(unreadInbox),
    });
    const detail = await fetchTeamIssueDetail(creds, issueId, refreshCurrentCredentials, { signal: load.signal });
    if (
      issueLoads.get(issueId) !== load ||
      !isAccountOwnershipCurrent(owner) ||
      (spId && !isTargetSpaceCurrent(spId, "active", owner)) ||
      !isIssueShown(issueId)
    ) {
      return;
    }
    // ADR-0030: resolve display names against live space catalog by actor ID
    const sp = detail.space_id || activeSpaceId();
    const enriched: TeamIssueDetail = {
      ...detail,
      assignee_name: resolveActorName(
        sp,
        detail.assignee_type ?? "member",
        detail.assignee_id,
        detail.assignee_name,
      ),
      comments: detail.comments.map((c) => ({
        ...c,
        author_name: resolveActorName(sp, c.author_type, c.author_id, c.author_name),
      })),
    };
    issuesById.set({ ...issuesById(), [issueId]: enriched });
    if (enriched.reactions) {
      issueReactionsByIssue.set({ ...issueReactionsByIssue(), [issueId]: enriched.reactions });
    }
    if (enriched.reacted_emojis) {
      issueReactedByMeByIssue.set({ ...issueReactedByMeByIssue(), [issueId]: enriched.reacted_emojis });
    }
  } catch (err) {
    if (isTeamRequestCanceledError(err) || issueLoads.get(issueId) !== load || !isAccountOwnershipCurrent(owner)) return;
    teamError.set(messageOf(err));
  } finally {
    if (issueLoads.get(issueId) === load) issueLoads.delete(issueId);
    tellIssueLoads();
  }
}

export async function postTeamComment(
  markdownText: string,
  opts?: {
    issueId?: string;
    parent_id?: string | null;
    attachment_ids?: string[];
    inline_attachment_ids?: string[];
    suppress_employee_ids?: string[];
    steer_run_ids?: string[];
    request_id?: string;
    onOutcomes?: (outcomes: TeamCommentTriggerOutcome[]) => void;
    onError?: (err: unknown) => void;
  },
): Promise<boolean> {
  const content = markdownText.trim();
  const attachmentIds = opts?.attachment_ids?.filter(Boolean) ?? [];
  const targetIssueId = opts?.issueId ?? activeIssue()?.id ?? "";
  const issue = issuesById()[targetIssueId];
  if ((!content && attachmentIds.length === 0) || !issue || issue.id !== targetIssueId) return false;

  if (connectionMode() === "demo") {
    const parentId = opts?.parent_id ?? null;
    const parentComment = parentId ? issue.comments.find((c) => c.id === parentId) : null;
    const threadRootId = parentComment?.thread_root_id ?? parentId ?? null;
    const nextComment: TeamCommentEntry = {
      id: `c-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      issue_id: issue.id,
      author_id: credentials()?.userId ?? "usr-demo-1",
      author_name: credentials()?.displayName ?? "Allen",
      author_type: "member",
      content,
      parent_id: parentId,
      thread_root_id: threadRootId,
      created_at: isChinese() ? zhText("刚刚") : "just now",
    };
    issuesById.set({
      ...issuesById(),
      [issue.id]: { ...issue, comments: [...issue.comments, nextComment] },
    });
    // D-216 Demo parity: emit a `"queued"` trigger outcome when an active employee is mentioned and not suppressed.
    const suppressed = new Set(opts?.suppress_employee_ids ?? []);
    const demoOutcomes: TeamCommentTriggerOutcome[] = [];
    if (!/^\s*\/note(\s|$)/i.test(content)) {
      const mentionRe = /\[@?([^\]]+)\]\(mention:\/\/employee\/([0-9A-Za-z_-]+)\)/g;
      for (const m of content.matchAll(mentionRe)) {
        const empId = m[2];
        if (!suppressed.has(empId)) {
          demoOutcomes.push({
            target_type: "employee",
            target_id: empId,
            target_name: m[1].replace(/^@/, ""),
            status: opts?.steer_run_ids?.length ? "steered" : "queued",
            reason_code: "",
          });
        }
      }
    }
    opts?.onOutcomes?.(demoOutcomes);
    return true;
  }

  const creds = credentials();
  if (!creds) return false;
  const owner = captureAccountOwnership(creds);
  try {
    const res = await postTeamCommentRich(
      creds,
      targetIssueId,
      {
        content,
        ...(opts?.parent_id ? { parent_id: opts.parent_id } : {}),
        ...(attachmentIds.length > 0 ? { attachment_ids: attachmentIds } : {}),
        ...(opts?.inline_attachment_ids?.length ? { inline_attachment_ids: opts.inline_attachment_ids } : {}),
        ...(opts?.suppress_employee_ids?.length ? { suppress_employee_ids: opts.suppress_employee_ids } : {}),
        ...(opts?.steer_run_ids?.length ? { steer_run_ids: opts.steer_run_ids } : {}),
        ...(opts?.request_id ? { request_id: opts.request_id } : {}),
      },
      refreshCurrentCredentials,
    );
    if (!isAccountOwnershipCurrent(owner)) return true;
    opts?.onOutcomes?.(parseTriggerOutcomes(res?.trigger_outcomes));
    // Only refresh detail view if user is still viewing the same issue; never yank user back after switch!
    // Not awaited: the comment is stored, and a slow reload must not leave it in the box as if unsent.
    if (isIssueShown(targetIssueId)) void loadIssueDetail(targetIssueId);
    return true;
  } catch (err) {
    if (isAccountOwnershipCurrent(owner)) {
      teamError.set(messageOf(err));
      opts?.onError?.(err);
    }
    return false;
  }
}

export async function createIssueInActiveSpace(
  title: string,
  priority?: TeamIssueSummary["priority"],
  statusKey?: string,
  opts?: {
    description?: string;
    projectId?: string | null;
    parentId?: string | null;
    stage?: number | null;
    startDate?: string | null;
    dueDate?: string | null;
    labelIds?: string[];
    attachmentIds?: string[];
    inlineAttachmentIds?: string[];
    assigneeType?: "member" | "employee" | "squad" | null;
    assigneeId?: string | null;
    assigneeName?: string | null;
    goalId?: string | null;
    allowDuplicate?: boolean;
    properties?: Record<string, unknown>;
    openAfterCreate?: boolean;
  },
): Promise<TeamIssueSummary | null> {
  const spId = resolveTargetSpaceId();
  if (!spId) return null;
  const scope = captureTeamWriteScope(spId);
  const created = await createIssueAction({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    title,
    description: opts?.description,
    priority,
    statusKey,
    projectId: opts?.projectId,
    parentId: opts?.parentId,
    stage: opts?.stage,
    startDate: opts?.startDate,
    dueDate: opts?.dueDate,
    labelIds: opts?.labelIds,
    attachmentIds: opts?.attachmentIds,
    inlineAttachmentIds: opts?.inlineAttachmentIds,
    assigneeType: opts?.assigneeType,
    assigneeId: opts?.assigneeId,
    assigneeName: opts?.assigneeName,
    goalId: opts?.goalId,
    allowDuplicate: opts?.allowDuplicate,
    properties: opts?.properties,
    refreshToken: refreshCurrentCredentials,
    onSaved: (raw) => {
      if (isTeamWriteScopeCurrent(scope)) {
        announceIssueDispatch(raw, String(raw.identifier ?? ""));
      }
    },
    onDetailCreated: (detail) => {
      if (!isTeamWriteScopeCurrent(scope)) return;
      issuesById.set({ ...issuesById(), [detail.id]: detail });
      if (opts?.openAfterCreate !== false) {
        activeIssueId.set(detail.id);
      }
    },
  });
  if (created && isTeamWriteScopeCurrent(scope)) {
    teamInbox.set([
      {
        id: `inb-${created.id}`,
        issue_id: created.id,
        title: created.title,
        identifier: created.identifier,
        status_name: created.status_name,
        priority: created.priority,
        unread: false,
        summary: created.title,
        updated_at: created.updated_at,
      },
      ...teamInbox(),
    ]);
  }
  return created;
}

function applyDetailPatchLocally(
  issue: TeamIssueDetail,
  patch: IssuePatchInput & { status_name?: string; priority?: TeamIssueSummary["priority"] },
): TeamIssueDetail {
  const statusInput = patch.status ?? patch.status_name;
  const statusPatch = statusInput ? resolveIssueStatusFields(statusInput, spaceStatuses()) : null;
  const archivedAt =
    patch.archived === true
      ? new Date().toISOString()
      : patch.archived === false
        ? null
        : issue.archived_at;
  const parentIssueId =
    patch.parent_id !== undefined
      ? patch.parent_id
      : patch.parent_issue_id !== undefined
        ? patch.parent_issue_id
        : issue.parent_issue_id;
  const next: TeamIssueDetail = {
    ...issue,
    ...(statusPatch ?? {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.project_id !== undefined ? { project_id: patch.project_id } : {}),
    ...(patch.goal_id !== undefined ? { goal_id: patch.goal_id } : {}),
    ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
    ...(patch.start_date !== undefined ? { start_date: patch.start_date } : {}),
    ...(patch.due_date !== undefined ? { due_date: patch.due_date } : {}),
    ...(patch.label_ids !== undefined ? { label_ids: patch.label_ids } : {}),
    ...(patch.archived !== undefined ? { archived_at: archivedAt } : {}),
    ...(parentIssueId !== issue.parent_issue_id ? { parent_issue_id: parentIssueId } : {}),
    ...(patch.properties !== undefined
      ? {
          properties: (() => {
            const merged: Record<string, unknown> = { ...(issue.properties ?? {}) };
            for (const [k, v] of Object.entries(patch.properties)) {
              if (v === null) delete merged[k];
              else merged[k] = v;
            }
            return merged;
          })(),
        }
      : {}),
    revision: typeof patch.revision === "number" ? patch.revision : (issue.revision ?? 1) + 1,
    updated_at: isChinese() ? zhText("刚刚") : "just now",
  };
  issuesById.set({ ...issuesById(), [issue.id]: next });
  const applySummary = (it: TeamIssueSummary): TeamIssueSummary =>
    it.id === issue.id
      ? {
          ...it,
          ...(statusPatch ?? {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.project_id !== undefined ? { project_id: patch.project_id ?? undefined } : {}),
          ...(patch.goal_id !== undefined ? { goal_id: patch.goal_id } : {}),
          ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
          ...(patch.start_date !== undefined ? { start_date: patch.start_date } : {}),
          ...(patch.due_date !== undefined ? { due_date: patch.due_date } : {}),
          ...(patch.archived !== undefined ? { archived_at: archivedAt } : {}),
          ...(parentIssueId !== issue.parent_issue_id ? { parent_issue_id: parentIssueId } : {}),
          updated_at: next.updated_at,
        }
      : it;
  changeIssueRows(applySummary);
  teamInbox.set(
    teamInbox().map((entry) =>
      entry.issue_id === issue.id
        ? {
            ...entry,
            ...(statusPatch ? { status_name: statusPatch.status_name } : {}),
            ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
          }
        : entry,
    ),
  );
  return next;
}

/** The fields a summary row shares with the detail, for keeping list rows in step with it. */
function summaryFieldsOf(detail: TeamIssueDetail): Partial<TeamIssueSummary> {
  return {
    title: detail.title,
    description: detail.description,
    status_id: detail.status_id,
    status_key: detail.status_key,
    status_name: detail.status_name,
    status_category: detail.status_category,
    priority: detail.priority,
    assignee_id: detail.assignee_id,
    assignee_type: detail.assignee_type,
    assignee_name: detail.assignee_name,
    project_id: detail.project_id ?? undefined,
    goal_id: detail.goal_id,
    parent_issue_id: detail.parent_issue_id,
    stage: detail.stage,
    start_date: detail.start_date,
    due_date: detail.due_date,
    label_ids: detail.label_ids,
    ...(detail.properties ? { properties: detail.properties } : {}),
    archived_at: detail.archived_at,
    updated_at: detail.updated_at,
  };
}

function showIssueInLists(detail: TeamIssueDetail): void {
  const fields = summaryFieldsOf(detail);
  const apply = (it: TeamIssueSummary): TeamIssueSummary => (it.id === detail.id ? { ...it, ...fields } : it);
  changeIssueRows(apply);
  teamInbox.set(
    teamInbox().map((entry) =>
      entry.issue_id === detail.id
        ? { ...entry, title: detail.title, status_name: detail.status_name, priority: detail.priority }
        : entry,
    ),
  );
}

/**
 * Settles a write on the issue the server returned: a workflow may have moved it to another
 * assignee, and `unblock` names are only known there. Rows without a full issue are ignored.
 */
export function commitServerIssue(raw: Record<string, unknown> | null): TeamIssueDetail | null {
  const id = typeof raw?.id === "string" ? raw.id : "";
  if (!raw || !id || typeof raw.title !== "string" || typeof raw.status !== "string") return null;
  const cached = issuesById()[id];
  const parsed = parseTeamIssueDetail(raw, id, cached?.comments ?? [], credentials()?.userId);
  const spaceId = parsed.space_id || cached?.space_id || activeSpaceId();
  const status = resolveIssueStatusFields(raw.status, spaceStatuses());
  const saved: TeamIssueDetail = {
    ...parsed,
    space_id: spaceId,
    status_name: typeof raw.status_name === "string" ? raw.status_name : status.status_name,
    status_category: parsed.status_category ?? status.status_category ?? null,
    assignee_name: parsed.assignee_id
      ? resolveActorName(spaceId, parsed.assignee_type, parsed.assignee_id, parsed.assignee_name)
      : "",
    // Only the single-issue GET carries this.
    source_context: parsed.source_context ?? cached?.source_context ?? null,
  };
  if (cached) issuesById.set({ ...issuesById(), [id]: saved });
  showIssueInLists(saved);
  return saved;
}

/** Puts an issue the server just created at the top of the lists. */
export function addServerIssue(raw: Record<string, unknown>): TeamIssueDetail | null {
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!id) return null;
  if (!issuesById()[id]) issuesById.set({ ...issuesById(), [id]: parseTeamIssueDetail(raw, id, []) });
  const saved = commitServerIssue(raw);
  if (!saved) return null;
  const row = {
    id,
    space_id: saved.space_id,
    identifier: saved.identifier,
    creator_id: saved.creator_id,
    ...summaryFieldsOf(saved),
  } as TeamIssueSummary;
  if (!spaceIssues().some((it) => it.id === id)) spaceIssues.set([row, ...spaceIssues()]);
  if (!myIssues().some((it) => it.id === id)) myIssues.set([row, ...myIssues()]);
  return saved;
}

/** Shows the change at once, sends it, then settles on the server's issue; a failure puts the old values back. */
async function writeIssue(
  issue: TeamIssueDetail,
  patch: IssuePatchInput,
  optimistic: () => TeamIssueDetail,
): Promise<TeamIssueDetail> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return optimistic();
  const scope = captureTeamWriteScope();
  const before = issuesById()[issue.id] ?? issue;
  const shown = optimistic();
  try {
    const raw = await patchTeamIssue(creds, issue.id, patch, refreshCurrentCredentials, spaceStatuses());
    if (!isTeamWriteScopeCurrent(scope)) return shown;
    announceIssueDispatch(raw, issue.identifier);
    const saved = commitServerIssue(raw);
    if (saved) return saved;
    const revision = typeof raw?.revision === "number" ? raw.revision : null;
    const current = issuesById()[issue.id];
    if (revision === null || !current) return shown;
    const next = { ...current, revision };
    issuesById.set({ ...issuesById(), [issue.id]: next });
    return next;
  } catch (err) {
    if (isTeamWriteScopeCurrent(scope)) {
      const comments = issuesById()[issue.id]?.comments ?? before.comments;
      issuesById.set({ ...issuesById(), [issue.id]: { ...before, comments } });
      showIssueInLists(before);
    }
    throw err;
  }
}

/** Runs the questions a write needs; `null` when the user backed out or the space/account changed meanwhile. */
async function confirmIssueWrite<P extends IssuePatchInput>(issue: TeamIssueDetail, patch: P): Promise<P | null> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return patch;
  const scope = captureTeamWriteScope();
  const confirmed = await guardIssueWrite(issue, patch, { askWhoBlocks: true });
  return confirmed && isTeamWriteScopeCurrent(scope) ? confirmed : null;
}

/** Returns `null` when the issue is gone or the user cancelled a confirmation. */
export async function patchIssue(
  issueId: string,
  patch: IssuePatchInput & { status_name?: string; priority?: TeamIssueSummary["priority"] },
): Promise<TeamIssueDetail | null> {
  const issue = issuesById()[issueId];
  if (!issue) return null;
  const confirmed = await confirmIssueWrite(issue, patch);
  if (!confirmed) return null;
  return writeIssue(issue, confirmed, () => applyDetailPatchLocally(issuesById()[issue.id] ?? issue, confirmed));
}

/**
 * Upstream `RevisionConflict.tsx` `saveTextField`: optimistic concurrency save for issue title/description.
 * Returns `{ issue, conflict: true }` when server value diverged from `base` so UI opens `RevisionConflictCompare`.
 */
export async function saveIssueText(
  issueId: string,
  field: EditableIssueTextField,
  value: string,
  base: string,
): Promise<{ issue: TeamIssueDetail; conflict: boolean } | null> {
  const issue = issuesById()[issueId];
  if (!issue) return null;
  const creds = credentials();
  const isReal = connectionMode() === "real" && Boolean(creds);
  const scope = isReal && creds ? captureTeamWriteScope() : null;
  return saveIssueTextField(issue, field, value, base, {
    patch: async (id, body) => {
      const target = issuesById()[id] ?? issue;
      if (isReal && creds) {
        const raw = await patchTeamIssue(
          creds,
          id,
          body as IssuePatchInput,
          refreshCurrentCredentials,
          spaceStatuses(),
        );
        const rev = typeof raw?.revision === "number" ? raw.revision : (target.revision ?? 1) + 1;
        if (scope && !isTeamWriteScopeCurrent(scope)) {
          return { ...target, [field]: value, revision: rev };
        }
        return applyDetailPatchLocally(target, { [field]: value, revision: rev });
      }
      return applyDetailPatchLocally(target, { [field]: value });
    },
    fetchLatest: async (id) => {
      if (isReal && creds) {
        const latest = await fetchTeamIssueDetail(creds, id, refreshCurrentCredentials);
        if (!scope || isTeamWriteScopeCurrent(scope)) {
          issuesById.set({ ...issuesById(), [id]: latest });
        }
        return latest;
      }
      return issuesById()[id] ?? issue;
    },
  });
}

/** Upstream `IssueActionsMenu.tsx`: DELETE /team/v1/issues/{id} + prune local stores. */
export async function deleteIssue(targetId: string): Promise<boolean> {
  const creds = credentials();
  const scope = captureTeamWriteScope();
  if (connectionMode() === "real" && creds) {
    try {
      await deleteTeamIssue(creds, targetId, refreshCurrentCredentials);
    } catch (err) {
      if (isTeamWriteScopeCurrent(scope)) {
        teamError.set(messageOf(err));
      }
      return false;
    }
    if (!isTeamWriteScopeCurrent(scope)) return true;
  }
  const nextMap = { ...issuesById() };
  delete nextMap[targetId];
  issuesById.set(nextMap);
  teamInbox.set(teamInbox().filter((entry) => entry.issue_id !== targetId));
  removeIssueRows(new Set([targetId]));
  closeWindowsOfIssue(targetId);
  if (activeIssueId() === targetId) activeIssueId.set("");
  return true;
}

/** Returns `false` when the user cancelled the confirmation. */
export async function assignIssue(
  issueId: string,
  assigneeId: string,
  assigneeType: "member" | "employee" | "squad",
  assigneeName: string,
): Promise<boolean> {
  const issue = issuesById()[issueId];
  if (!issue) return false;
  const confirmed = await confirmIssueWrite<IssuePatchInput>(
    issue,
    assigneeId
      ? { assignee_id: assigneeId, assignee_type: assigneeType }
      : { assignee_id: null, assignee_type: null },
  );
  if (!confirmed) return false;
  try {
    await writeIssue(issue, confirmed, () => {
      const next: TeamIssueDetail = {
        ...(issuesById()[issue.id] ?? issue),
        assignee_id: assigneeId || undefined,
        assignee_type: assigneeId ? assigneeType : undefined,
        assignee_name: assigneeId ? assigneeName : "",
      };
      issuesById.set({ ...issuesById(), [issue.id]: next });
      showIssueInLists(next);
      return next;
    });
    return true;
  } catch (err) {
    reportSilentError("team.assignIssue", err);
    throw err;
  }
}
