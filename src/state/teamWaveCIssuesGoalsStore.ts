/**
 * INPUT: Team issues/goals/projects transport APIs, `teamStore`, `teamSpaceSettingsCore`, `projectFilesP1Store`
 * OUTPUT: Issue batch selection/mutations, issue wakeups/PRs, and Goal/Project detail signals & actions
 * POS: Focused Wave C state module for Issues/Goals/Projects (re-exported by `teamWaveCStore.ts`)
 */
import { signal } from "nsh";
import type { RefreshTokenFn } from "../transport/nodeClient";
import type { GoalMergeRequest } from "../transport/team/orgApi";
import {
  addProjectMember,
  batchDeleteSpaceIssues,
  batchUpdateSpaceIssues,
  createSpaceIssue,
  fetchGoalDetail,
  fetchGoalRuns,
  fetchIssuePullRequestsBundle,
  fetchIssueWakeups,
  fetchProjectActivityPage,
  fetchProjectMembers,
  fetchProjectProgress,
  linkIssuePullRequest,
  postGoalComment,
  removeProjectMember,
  resolveIssueStatusFields,
  runIssueQuickAction,
  setIssuePrAutoComplete,
  triggerGoalAction,
  unlinkIssuePullRequest,
} from "../transport/teamClient";
import { patchTeamGoal } from "../transport/teamP2/employeesProjectsApi";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  TeamGoalComment,
  TeamGoalRun,
  TeamIssuePrAutoComplete,
  TeamIssuePullRequest,
  TeamIssuePullRequestsBundle,
  TeamIssueSummary,
  TeamIssueWakeup,
  TeamProjectActivity,
  TeamProjectProgress,
} from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { orNothing } from "./orNothing";
import { loadProjectResourcesAction } from "./teamP1/projectFilesP1Store";
import { spaceStatuses } from "./teamSpaceSettingsCore";
import {
  changeIssueRows,
  removeIssueRows,
  spaceGoals,
  spaceIssues,
} from "./teamStore";

export const projectFilesPageOpen = signal(false);

/** The page of the projects opens the dialog for a new one. */
export const requestedNewProject = signal(false);

// --- Issues batch, labels, meta, wakeups, PRs ---
export const selectedIssueIds = signal<string[]>([]);
export const wakeupsByIssue = signal<Record<string, TeamIssueWakeup[]>>({});
export const prsByIssue = signal<Record<string, TeamIssuePullRequest[]>>({});
export const prAutoCompleteByIssue = signal<Record<string, TeamIssuePrAutoComplete>>({});

// --- Goal / Project detail state ---
export const selectedGoalDetailId = signal<string | null>(null);
export const goalRunsById = signal<Record<string, TeamGoalRun[]>>({});
export const goalCommentsById = signal<Record<string, TeamGoalComment[]>>({});
export const goalDetailMetaById = signal<
  Record<string, { waitSummary: string | null; issues: TeamIssueSummary[]; mergeRequests: GoalMergeRequest[] }>
>({});

export const selectedProjectDetailId = signal<string | null>(null);
export const projectProgressById = signal<Record<string, TeamProjectProgress>>({});
export const projectActivityById = signal<Record<string, TeamProjectActivity[]>>({});
export const projectActivityCursorById = signal<Record<string, string | null>>({});
export const projectMembersById = signal<Record<string, string[]>>({});

export function resetTeamWaveCIssuesGoalsState(): void {
  selectedIssueIds.set([]);
  wakeupsByIssue.set({});
  prsByIssue.set({});
  prAutoCompleteByIssue.set({});
  selectedGoalDetailId.set(null);
  goalRunsById.set({});
  goalCommentsById.set({});
  goalDetailMetaById.set({});
  selectedProjectDetailId.set(null);
  projectProgressById.set({});
  projectActivityById.set({});
  projectActivityCursorById.set({});
  projectMembersById.set({});
}

export function toggleIssueSelected(issueId: string): void {
  selectedIssueIds.update((ids) =>
    ids.includes(issueId) ? ids.filter((id) => id !== issueId) : [...ids, issueId],
  );
}

export function setIssuesSelected(issueIds: readonly string[], on: boolean): void {
  selectedIssueIds.update((prev) => {
    const next = new Set(prev);
    for (const id of issueIds) {
      if (on) next.add(id);
      else next.delete(id);
    }
    return [...next];
  });
}

export function clearIssueSelection(): void {
  selectedIssueIds.set([]);
}

export type BatchIssuePatchFields = {
  status?: string;
  priority?: TeamIssueSummary["priority"];
  assignee_type?: "member" | "employee" | "squad" | null;
  assignee_id?: string | null;
  assignee_name?: string;
  project_id?: string | null;
  stage?: number | null;
};

export async function batchUpdateSelectedIssuesAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  fields: BatchIssuePatchFields;
  suppressRun?: boolean;
  refreshToken: RefreshTokenFn;
  updateDetailMap: (
    ids: string[],
    fields: BatchIssuePatchFields & { status_key?: string; status_category?: string },
  ) => void;
}): Promise<{ updated: number; unchanged: number; skipped: number }> {
  const ids = [...selectedIssueIds()];
  if (!ids.length) return { updated: 0, unchanged: 0, skipped: 0 };
  const statuses = spaceStatuses();
  let result = { updated: ids.length, unchanged: 0, skippedIds: [] as string[] };
  if (params.mode === "real" && params.creds) {
    result = await batchUpdateSpaceIssues(
      params.creds,
      params.spaceId,
      ids,
      params.fields,
      params.refreshToken,
      statuses,
      params.suppressRun,
    );
  }
  const skippedSet = new Set(result.skippedIds);
  const appliedIds = ids.filter((id) => !skippedSet.has(id));
  const idSet = new Set(appliedIds);
  const statusPatch = params.fields.status ? resolveIssueStatusFields(params.fields.status, statuses) : null;
  const patchRow = (it: TeamIssueSummary): TeamIssueSummary =>
    idSet.has(it.id)
      ? {
          ...it,
          ...(statusPatch ?? {}),
          ...(params.fields.priority ? { priority: params.fields.priority } : {}),
          ...(params.fields.assignee_type !== undefined
            ? { assignee_type: params.fields.assignee_type ?? undefined }
            : {}),
          ...(params.fields.assignee_id !== undefined
            ? { assignee_id: params.fields.assignee_id ?? undefined }
            : {}),
          ...(params.fields.assignee_name !== undefined ? { assignee_name: params.fields.assignee_name } : {}),
          ...(params.fields.project_id !== undefined ? { project_id: params.fields.project_id ?? undefined } : {}),
          ...(params.fields.stage !== undefined ? { stage: params.fields.stage } : {}),
        }
      : it;
  if (appliedIds.length > 0) {
    changeIssueRows(patchRow);
    params.updateDetailMap(appliedIds, {
      ...params.fields,
      ...(statusPatch
        ? {
            status: statusPatch.status_name,
            status_key: statusPatch.status_key,
            status_category: statusPatch.status_category,
          }
        : {}),
    });
  }
  selectedIssueIds.set(result.skippedIds);
  return { updated: result.updated, unchanged: result.unchanged, skipped: result.skippedIds.length };
}

export async function batchDeleteSelectedIssuesAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  refreshToken: RefreshTokenFn;
  onDeleted: (ids: string[]) => void;
}): Promise<number> {
  const ids = [...selectedIssueIds()];
  if (!ids.length) return 0;
  if (params.mode === "real" && params.creds) {
    await batchDeleteSpaceIssues(params.creds, params.spaceId, ids, params.refreshToken);
  }
  const idSet = new Set(ids);
  removeIssueRows(idSet);
  params.onDeleted(ids);
  selectedIssueIds.set([]);
  return ids.length;
}

export async function createSubIssueAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  parentIssueId: string;
  /** The parent's project: a sub-issue stays with it. */
  projectId?: string | null;
  stage?: number | null;
  title: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamIssueSummary | null> {
  const title = params.title.trim();
  if (!title) return null;
  const created =
    params.mode === "real" && params.creds
      ? await createSpaceIssue(
          params.creds,
          params.spaceId,
          {
            title,
            parent_issue_id: params.parentIssueId,
            priority: "none",
            ...(params.projectId ? { project_id: params.projectId } : {}),
            ...(params.stage ? { stage: params.stage } : {}),
          },
          params.refreshToken,
        )
      : {
          id: `iss-sub-${Date.now()}`,
          space_id: params.spaceId,
          identifier: `BEA-${100 + spaceIssues().length + 1}`,
          title,
          status_name: "Open",
          priority: "medium" as const,
          assignee_name: params.creds?.displayName ?? "Allen",
          parent_issue_id: params.parentIssueId,
          stage: params.stage ?? null,
          updated_at: "刚刚",
        };
  spaceIssues.update((list) => [...list, created]);
  return created;
}

export async function loadIssueWaveCExtras(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) return;
  const [wakeups, prBundle] = await Promise.all([
    orNothing(fetchIssueWakeups(creds, issueId, refreshToken), "team.issueWakeups"),
    orNothing(fetchIssuePullRequestsBundle(creds, issueId, refreshToken), "team.issuePullRequests"),
  ]);
  if (wakeups) wakeupsByIssue.update((m) => ({ ...m, [issueId]: wakeups }));
  if (prBundle) prsByIssue.update((m) => ({ ...m, [issueId]: prBundle.pull_requests }));
  if (prBundle?.auto_complete) {
    prAutoCompleteByIssue.update((m) => ({ ...m, [issueId]: prBundle.auto_complete! }));
  }
}

const keepPullRequests = (issueId: string, bundle: TeamIssuePullRequestsBundle): void => {
  prsByIssue.update((m) => ({ ...m, [issueId]: bundle.pull_requests }));
  if (bundle.auto_complete) {
    prAutoCompleteByIssue.update((m) => ({ ...m, [issueId]: bundle.auto_complete! }));
  }
};

/** Links one by its address, or again one that was taken away. Throws if the server knows none. */
export async function linkIssuePrAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  which: { url: string } | { again: TeamIssuePullRequest };
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const { which, issueId } = params;
  if (params.mode === "real" && params.creds) {
    keepPullRequests(
      issueId,
      await linkIssuePullRequest(
        params.creds,
        issueId,
        "url" in which ? { url: which.url.trim() } : { pull_request_id: which.again.id },
        params.refreshToken,
      ),
    );
    return;
  }
  const linked =
    "again" in which
      ? which.again
      : {
          id: `pr-${Date.now()}`,
          title: which.url.split("/").slice(-2).join("/") || which.url,
          url: which.url,
          state: "open",
        };
  prsByIssue.update((m) => ({
    ...m,
    [issueId]: [...(m[issueId] ?? []).filter((pr) => pr.id !== linked.id), linked],
  }));
}

export async function unlinkIssuePrAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  prId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    keepPullRequests(
      params.issueId,
      await unlinkIssuePullRequest(params.creds, params.issueId, params.prId, params.refreshToken),
    );
    return;
  }
  prsByIssue.update((m) => ({
    ...m,
    [params.issueId]: (m[params.issueId] ?? []).filter((pr) => pr.id !== params.prId),
  }));
}

/** Upstream `PullRequestsSection.tsx:113-115`: toggle per-issue PR merge auto-complete (`PUT /team/v1/issues/{id}/pr-auto-complete`). */
export async function setIssuePrAutoCompleteAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  disabled: boolean;
  refreshToken: RefreshTokenFn;
}): Promise<TeamIssuePrAutoComplete> {
  if (params.mode === "real" && params.creds) {
    const bundle = await setIssuePrAutoComplete(
      params.creds,
      params.issueId,
      params.disabled,
      params.refreshToken,
    );
    if (bundle.pull_requests.length > 0 || (prsByIssue()[params.issueId]?.length ?? 0) === 0) {
      prsByIssue.update((m) => ({ ...m, [params.issueId]: bundle.pull_requests }));
    }
    const next: TeamIssuePrAutoComplete = bundle.auto_complete ?? {
      issue_disabled: params.disabled,
      workspace_enabled: true,
      state: params.disabled ? "issue_disabled" : "waiting",
    };
    prAutoCompleteByIssue.update((m) => ({ ...m, [params.issueId]: next }));
    return next;
  }
  const prev = prAutoCompleteByIssue()[params.issueId];
  const next: TeamIssuePrAutoComplete = {
    ...(prev ?? { workspace_enabled: true }),
    workspace_enabled: prev?.workspace_enabled ?? true,
    issue_disabled: params.disabled,
    state: params.disabled ? "issue_disabled" : "waiting",
  };
  prAutoCompleteByIssue.update((m) => ({ ...m, [params.issueId]: next }));
  return next;
}

export async function runQuickActionOnIssueAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  quickActionId: string;
  quickActionName: string;
  refreshToken: RefreshTokenFn;
  onDemoComment: (text: string) => void;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await runIssueQuickAction(params.creds, params.issueId, params.quickActionId, params.refreshToken);
    return;
  }
  params.onDemoComment(`⚡ 已触发快捷操作「${params.quickActionName}」并排队派发执行。`);
}

// --- Goals & Projects details ---

export async function openGoalDetailAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  goalId: string,
  refreshToken: RefreshTokenFn,
  opts?: { forceOpen?: boolean },
): Promise<void> {
  const next = opts?.forceOpen ? goalId : selectedGoalDetailId() === goalId ? null : goalId;
  selectedGoalDetailId.set(next);
  if (next && mode === "real" && creds) await loadGoalDetail(creds, next, refreshToken);
}

/** What could not be read stays as it was; so for the other details below. */
async function loadGoalDetail(
  creds: AwbSessionCredentials,
  goalId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const owner = captureAccountOwnership(creds);
  const [runs, detail] = await Promise.all([
    orNothing(fetchGoalRuns(creds, goalId, refreshToken), "team.goalRuns"),
    orNothing(fetchGoalDetail(creds, goalId, refreshToken), "team.goalDetail"),
  ]);
  if (selectedGoalDetailId() !== goalId || !isAccountOwnershipCurrent(owner)) return;
  goalRunsById.update((m) => ({ ...m, [goalId]: runs ?? m[goalId] ?? [] }));
  if (!detail) return;
  goalDetailMetaById.update((m) => ({
    ...m,
    [goalId]: {
      waitSummary: detail.waitSummary,
      issues: detail.issues,
      mergeRequests: detail.mergeRequests,
    },
  }));
  if (detail.comments && detail.comments.length > 0) {
    goalCommentsById.update((m) => ({ ...m, [goalId]: detail.comments! }));
  }
  const known = Object.fromEntries(
    Object.entries(detail.goal).filter(([, value]) => value !== undefined),
  );
  spaceGoals.update((list) => list.map((g) => (g.id === goalId ? { ...g, ...known } : g)));
}

/** The server said that something changed: reads again what is open, since the lists do not carry it. */
export async function refreshOpenTeamDetails(
  creds: AwbSessionCredentials,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const goal = selectedGoalDetailId();
  const project = selectedProjectDetailId();
  await Promise.all([
    goal && spaceGoals().some((g) => g.id === goal) ? loadGoalDetail(creds, goal, refreshToken) : null,
    project ? loadProjectDetail(creds, project, refreshToken) : null,
  ]);
}

export async function runGoalLifecycleAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  goalId: string;
  action: "pause" | "resume" | "reopen" | "cancel";
  content?: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await triggerGoalAction(
      params.creds,
      params.goalId,
      params.action,
      params.refreshToken,
      params.content,
    );
  }
  spaceGoals.update((list) =>
    list.map((g) => {
      if (g.id !== params.goalId) return g;
      if (params.action === "pause") {
        return {
          ...g,
          status: "running",
          paused: true,
          pause_reason: "manual",
        };
      }
      if (params.action === "resume" || params.action === "reopen") {
        return {
          ...g,
          status: "running",
          paused: false,
          pause_reason: null,
          pause_detail: null,
          situation: null,
        };
      }
      return {
        ...g,
        status: "cancelled",
        paused: false,
        situation: null,
      };
    }),
  );
}

export async function updateGoalTokenBudgetAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  goalId: string;
  tokenBudget: number | null;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await patchTeamGoal(
      params.creds,
      params.goalId,
      { token_budget: params.tokenBudget },
      params.refreshToken,
    );
  }
  spaceGoals.update((list) =>
    list.map((g) => {
      if (g.id !== params.goalId) return g;
      const used = g.usage?.used_tokens ?? 0;
      const unpausedBudget =
        g.pause_reason === "budget" && (params.tokenBudget === null || params.tokenBudget > used);
      return {
        ...g,
        token_budget: params.tokenBudget,
        usage: g.usage ? { ...g.usage, budget_limit: params.tokenBudget } : g.usage,
        ...(unpausedBudget ? { paused: false, pause_reason: null, pause_detail: null } : {}),
      };
    }),
  );
}

export async function postGoalCommentAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  goalId: string;
  content: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const content = params.content.trim();
  if (!content) return;
  const entry =
    params.mode === "real" && params.creds
      ? await postGoalComment(params.creds, params.goalId, content, params.refreshToken)
      : {
          id: `gc-${Date.now()}`,
          author_name: params.creds?.displayName ?? "Allen (Local Demo)",
          content,
          created_at: "刚刚",
        };
  goalCommentsById.update((m) => ({ ...m, [params.goalId]: [...(m[params.goalId] ?? []), entry] }));
}

export async function openProjectDetailAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  projectId: string,
  refreshToken: RefreshTokenFn,
  opts?: { forceOpen?: boolean },
): Promise<void> {
  const next = !opts?.forceOpen && selectedProjectDetailId() === projectId ? null : projectId;
  selectedProjectDetailId.set(next);
  if (next && mode === "real" && creds) await loadProjectDetail(creds, next, refreshToken);
}

async function loadProjectDetail(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const owner = captureAccountOwnership(creds);
  const [progress, activity, members] = await Promise.all([
    orNothing(fetchProjectProgress(creds, projectId, refreshToken), "team.projectProgress"),
    orNothing(fetchProjectActivityPage(creds, projectId, undefined, refreshToken), "team.projectActivity"),
    orNothing(fetchProjectMembers(creds, projectId, refreshToken), "team.projectMembers"),
    loadProjectResourcesAction("real", creds, projectId, refreshToken),
  ]);
  if (!isAccountOwnershipCurrent(owner)) return;
  if (progress) projectProgressById.update((m) => ({ ...m, [projectId]: progress }));
  if (members) projectMembersById.update((m) => ({ ...m, [projectId]: members }));
  if (!activity) return;
  // Older pages the user has opened stay, as long as the newest page still reaches them.
  const shown = projectActivityById()[projectId] ?? [];
  const newest = new Set(activity.entries.map((entry) => entry.id));
  const last = shown.reduce((at, entry, index) => (newest.has(entry.id) ? index : at), -1);
  const older = last >= 0 ? shown.slice(last + 1) : [];
  projectActivityById.update((m) => ({ ...m, [projectId]: [...activity.entries, ...older] }));
  if (older.length === 0) {
    projectActivityCursorById.update((m) => ({ ...m, [projectId]: activity.next_cursor }));
  }
}

export async function loadMoreProjectActivityAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  projectId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds) return;
  const cursor = projectActivityCursorById()[projectId];
  if (!cursor) return;
  const page = await fetchProjectActivityPage(creds, projectId, { before: cursor }, refreshToken);
  const existing = projectActivityById()[projectId] ?? [];
  const seen = new Set(existing.map((a) => a.id));
  const merged = [...existing, ...page.entries.filter((a) => !seen.has(a.id))];
  projectActivityById.update((m) => ({ ...m, [projectId]: merged }));
  projectActivityCursorById.update((m) => ({ ...m, [projectId]: page.next_cursor }));
}

export async function addProjectMemberAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  projectId: string;
  userId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const clean = params.userId.trim();
  if (!clean) return;
  if (params.mode === "real" && params.creds) {
    await addProjectMember(params.creds, params.projectId, clean, params.refreshToken);
  }
  projectMembersById.update((m) => {
    const cur = m[params.projectId] ?? [];
    return { ...m, [params.projectId]: cur.includes(clean) ? cur : [...cur, clean] };
  });
}

export async function removeProjectMemberAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  projectId: string;
  userId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await removeProjectMember(params.creds, params.projectId, params.userId, params.refreshToken);
  }
  projectMembersById.update((m) => ({
    ...m,
    [params.projectId]: (m[params.projectId] ?? []).filter((u) => u !== params.userId),
  }));
}
