/**
 * [INPUT]:  Team issue creation/patching, pin toggling, and run inspection/cancel/retry intents.
 * [OUTPUT]: `togglePinTeamItem`, `loadIssueRunsAction`, `cancelIssueRunAction`, `retryIssueRunAction`, `createIssueAction`, `patchIssueAction`.
 * [POS]:    `src/state/team/`, re-exported by `src/state/teamStore.ts`.
 */
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { reportSilentError } from "../diagnosticsStore";
import { orNothing } from "../orNothing";
import {
  cancelIssueRun,
  createSpaceIssue,
  fetchIssueRuns,
  patchTeamIssue,
  pinSpaceItem,
  resolveIssueStatusFields,
  retryIssueRun,
  statusNameToWireKey,
  unpinSpaceItem,
} from "../../transport/teamClient";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  TeamInboxEntry,
  TeamIssueDetail,
  TeamIssueRunItem,
  TeamIssueSummary,
  TeamPinRecord,
  TeamStatusEntry,
} from "../../transport/types";
import { spaceStatuses } from "../teamSpaceSettingsStore";
import {
  captureTeamWriteScope,
  changeIssueRows,
  isTeamWriteScopeCurrent,
  myIssues,
  pinnedTeamItems,
  runsByIssue,
  spaceEmployees,
  spaceIssues,
} from "./teamDomainSignals";

export async function togglePinTeamItem(
  item: { id: string; identifier: string; title: string; item_type?: "issue" | "project" | "view" },
  opts?: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    spaceId: string;
    refreshToken?: RefreshTokenFn;
  },
): Promise<void> {
  const scope = captureTeamWriteScope(opts?.spaceId);
  const existing = pinnedTeamItems().find((p) => p.id === item.id);
  if (existing) {
    const prevPins = pinnedTeamItems();
    pinnedTeamItems.set(prevPins.filter((p) => p.id !== item.id));
    if (opts?.mode === "real" && opts.creds && existing.pin_id) {
      try {
        await unpinSpaceItem(opts.creds, existing.pin_id, opts.refreshToken);
      } catch (err) {
        if (isTeamWriteScopeCurrent(scope)) {
          pinnedTeamItems.set(prevPins);
        }
        reportSilentError("state.teamStore", err);
      }
    }
    return;
  }
  let pinId: string | undefined;
  if (opts?.mode === "real" && opts.creds && opts.spaceId) {
    try {
      const res = await pinSpaceItem(
        opts.creds,
        opts.spaceId,
        { item_type: item.item_type ?? "issue", item_id: item.id },
        opts.refreshToken,
      );
      if (!isTeamWriteScopeCurrent(scope)) return;
      pinId = res?.pin_id;
    } catch (err) {
      reportSilentError("state.teamStore.pin", err);
      return;
    }
  }
  pinnedTeamItems.set([
    {
      id: item.id,
      pin_id: pinId,
      item_type: item.item_type ?? "issue",
      identifier: item.identifier,
      title: item.title,
    },
    ...pinnedTeamItems(),
  ]);
}

export async function loadIssueRunsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds) return;
  const scope = captureTeamWriteScope();
  const runs = await orNothing(fetchIssueRuns(creds, issueId, refreshToken), "team.issueRuns");
  if (!isTeamWriteScopeCurrent(scope)) return;
  runsByIssue.update((m) => ({ ...m, [issueId]: runs ?? m[issueId] ?? [] }));
}

export async function cancelIssueRunAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  runId: string;
  refreshToken?: RefreshTokenFn;
}): Promise<void> {
  const scope = captureTeamWriteScope();
  if (params.mode === "real" && params.creds) {
    await cancelIssueRun(params.creds, params.runId, params.refreshToken);
    if (!isTeamWriteScopeCurrent(scope)) return;
  }
  runsByIssue.update((m) => ({
    ...m,
    [params.issueId]: (m[params.issueId] ?? []).map((r) =>
      r.id === params.runId ? { ...r, status: "cancelled" } : r,
    ),
  }));
}

export async function retryIssueRunAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  issueId: string;
  runId: string;
  fresh?: boolean;
  refreshToken?: RefreshTokenFn;
}): Promise<void> {
  const scope = captureTeamWriteScope();
  if (params.mode === "real" && params.creds) {
    await retryIssueRun(params.creds, params.runId, Boolean(params.fresh), params.refreshToken);
    if (!isTeamWriteScopeCurrent(scope)) return;
    await loadIssueRunsAction("real", params.creds, params.issueId, params.refreshToken);
    return;
  }
  const existing = (runsByIssue()[params.issueId] ?? []).find((r) => r.id === params.runId);
  const retried: TeamIssueRunItem = {
    id: `run-${Date.now().toString(36)}`,
    issue_id: params.issueId,
    employee_name: existing?.employee_name ?? "Amadeus (数字员工)",
    status: "running",
    started_at: "刚刚",
    summary: params.fresh ? "全新上下文重试中…" : "延续上下文重试中…",
  };
  runsByIssue.update((m) => ({
    ...m,
    [params.issueId]: [retried, ...(m[params.issueId] ?? [])],
  }));
}


export async function createIssueAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  title: string;
  description?: string;
  priority?: TeamIssueSummary["priority"];
  statusKey?: string;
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
  refreshToken: RefreshTokenFn;
  onSaved?: (raw: Record<string, unknown>) => void;
  onDetailCreated: (detail: TeamIssueDetail) => void;
}): Promise<TeamIssueSummary | null> {
  const cleanTitle = params.title.trim();
  if (!cleanTitle) return null;
  const scope = captureTeamWriteScope(params.spaceId);
  const cleanDesc = params.description?.trim() || "";
  const priority = params.priority ?? "medium";

  const targetKey = params.statusKey ?? "todo";
  const matchedStatus = spaceStatuses().find((s) => (s.key ?? statusNameToWireKey(s.name)) === targetKey);
  const resolvedEmp =
    params.assigneeType === "employee" && params.assigneeId
      ? spaceEmployees().find((e) => e.id === params.assigneeId)
      : undefined;
  let summary: TeamIssueSummary;
  if (params.mode === "demo" || !params.creds) {
    const nextNum = 100 + spaceIssues().length + 1;
    const statusCategory =
      matchedStatus?.category ??
      (targetKey === "done"
        ? "done"
        : targetKey === "cancelled"
          ? "closed"
          : targetKey === "in_progress" || targetKey === "in_review"
            ? "started"
            : "unstarted");
    summary = {
      id: `iss-${Date.now()}-${nextNum}`,
      space_id: params.spaceId,
      identifier: `BEA-${nextNum}`,
      title: cleanTitle,
      status_key: targetKey,
      status_id: matchedStatus?.id,
      status_name: matchedStatus?.name ?? (targetKey === "backlog" ? "待规划" : "Open"),
      status_category: statusCategory,
      priority,
      project_id: params.projectId ?? undefined,
      parent_issue_id: params.parentId ?? null,
      stage: params.parentId ? (params.stage ?? null) : null,
      start_date: params.startDate ?? null,
      due_date: params.dueDate ?? null,
      label_ids: params.labelIds && params.labelIds.length > 0 ? params.labelIds : undefined,
      goal_id: params.goalId ?? null,
      assignee_id: params.assigneeId ?? (params.assigneeType === null ? undefined : params.creds?.userId ?? "usr-demo-1"),
      assignee_type: params.assigneeType ?? (params.assigneeType === null ? undefined : "member"),
      assignee_name:
        params.assigneeName ??
        resolvedEmp?.name ??
        (params.assigneeType === null ? "Unassigned" : params.creds?.displayName ?? "Allen"),
      creator_id: params.creds?.userId ?? "usr-demo-1",
      creator_type: "member",
      updated_at: "刚刚",
    };
    // D-215 Demo parity: assigning an employee in an active status immediately queues a run;
    // parked (`backlog` / `done` / `closed`) issues do NOT trigger an execution run.
    const isParked = targetKey === "backlog" || statusCategory === "done" || statusCategory === "closed";
    if (params.assigneeType === "employee" && params.assigneeId && !isParked) {
      const runEntry: TeamIssueRunItem = {
        id: `run-${Date.now()}-${nextNum}`,
        issue_id: summary.id,
        employee_id: params.assigneeId,
        employee_name: resolvedEmp?.name ?? params.assigneeName ?? params.assigneeId,
        status: "queued",
        started_at: new Date().toISOString(),
        summary: "Queued on assign",
      };
      runsByIssue.set({
        ...runsByIssue(),
        [summary.id]: [runEntry, ...(runsByIssue()[summary.id] ?? [])],
      });
    }
  } else {
    summary = await createSpaceIssue(
      params.creds,
      params.spaceId,
      {
        title: cleanTitle,
        ...(cleanDesc ? { description: cleanDesc } : {}),
        priority,
        ...(params.statusKey ? { status: params.statusKey } : {}),
        ...(matchedStatus?.id ? { status_id: matchedStatus.id } : {}),
        ...(params.projectId ? { project_id: params.projectId } : {}),
        ...(params.parentId ? { parent_id: params.parentId, stage: params.stage } : {}),
        ...(params.startDate ? { start_date: params.startDate } : {}),
        ...(params.dueDate ? { due_date: params.dueDate } : {}),
        ...(params.labelIds && params.labelIds.length > 0 ? { label_ids: params.labelIds } : {}),
        ...(params.attachmentIds && params.attachmentIds.length > 0 ? { attachment_ids: params.attachmentIds } : {}),
        ...(params.inlineAttachmentIds && params.inlineAttachmentIds.length > 0 ? { inline_attachment_ids: params.inlineAttachmentIds } : {}),
        ...(params.assigneeType ? { assignee_type: params.assigneeType } : {}),
        ...(params.assigneeId ? { assignee_id: params.assigneeId } : {}),
        ...(params.goalId ? { goal_id: params.goalId } : {}),
        ...(params.properties ? { properties: params.properties } : {}),
        ...(params.allowDuplicate ? { allow_duplicate: true } : {}),
      },
      params.refreshToken,
      params.onSaved,
    );
    if (!isTeamWriteScopeCurrent(scope)) return summary;
    if (!summary.assignee_name || summary.assignee_name === "Unassigned") {
      if (params.assigneeName || resolvedEmp?.name) {
        summary = {
          ...summary,
          assignee_type: summary.assignee_type ?? params.assigneeType ?? undefined,
          assignee_id: summary.assignee_id ?? params.assigneeId ?? undefined,
          assignee_name: params.assigneeName ?? resolvedEmp?.name ?? summary.assignee_name,
        };
      }
    }
  }

  spaceIssues.set([summary, ...spaceIssues()]);
  myIssues.set([summary, ...myIssues()]);
  params.onDetailCreated({
    id: summary.id,
    space_id: summary.space_id,
    identifier: summary.identifier,
    title: summary.title,
    description: cleanDesc || "新建任务说明",
    status_key: summary.status_key,
    status_name: summary.status_name,
    status_category: summary.status_category,
    priority: summary.priority,
    project_id: summary.project_id ?? params.projectId ?? null,
    goal_id: summary.goal_id ?? params.goalId ?? null,
    assignee_id: summary.assignee_id,
    assignee_type: summary.assignee_type,
    assignee_name: summary.assignee_name,
    updated_at: summary.updated_at,
    comments: [],
  });
  return summary;
}

export async function patchIssueAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  issueId: string;
  patch: {
    status?: string;
    status_name?: string;
    priority?: TeamIssueSummary["priority"];
    title?: string;
    suppress_run?: boolean;
    stop_previous_assignee_runs?: boolean;
  };
  statuses?: TeamStatusEntry[];
  refreshToken: RefreshTokenFn;
  syncInboxAndDetail: (updater: (inbox: TeamInboxEntry[]) => TeamInboxEntry[]) => void;
}): Promise<Record<string, unknown> | null> {
  const scope = captureTeamWriteScope();
  let saved: Record<string, unknown> | null = null;
  if (params.mode === "real" && params.creds) {
    saved = await patchTeamIssue(params.creds, params.issueId, params.patch, params.refreshToken, params.statuses);
    if (!isTeamWriteScopeCurrent(scope)) return saved;
  }
  const statusInput = params.patch.status ?? params.patch.status_name;
  const statusPatch = statusInput ? resolveIssueStatusFields(statusInput, params.statuses) : null;
  const applyLocal = (it: TeamIssueSummary): TeamIssueSummary =>
    it.id === params.issueId
      ? {
          ...it,
          ...(statusPatch ?? {}),
          ...(params.patch.priority ? { priority: params.patch.priority } : {}),
          ...(params.patch.title ? { title: params.patch.title } : {}),
        }
      : it;
  changeIssueRows(applyLocal);
  params.syncInboxAndDetail((list) =>
    list.map((entry) =>
      entry.issue_id === params.issueId
        ? {
            ...entry,
            ...(statusPatch ? { status_name: statusPatch.status_name } : {}),
            ...(params.patch.priority ? { priority: params.patch.priority } : {}),
            ...(params.patch.title ? { title: params.patch.title } : {}),
          }
        : entry,
    ),
  );
  return saved;
}
