/**
 * [INPUT]:  Issues of the open space in a list: one of them, or those that are selected.
 * [OUTPUT]: Changing any field of one (`changeListedIssue`), pinning, deleting, for one or for all selected; and what a filter wants to know
 *           about issues besides their fields. Failures are told and taken back.
 * [POS]:    `src/features/team/`, no parts of the interface. The issue pages and the work of a digital employee use it.
 */
import { signal } from "nsh";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, activeSpaceId, commitServerIssue, connectionMode, credentials, deleteIssue as removeIssue, issuesById, refreshCurrentCredentials, teamInbox } from "../../state/appStore";
import { subscribedIssueIds, unreadIssueIds } from "../../state/askedIssues";
import { reportSilentError } from "../../state/diagnosticsStore";
import { announceIssueDispatch, guardBatchAssign, guardIssueWrite } from "../../state/issueWriteGuard";
import { runsAtIssues } from "../../state/spaceRuns";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { spaceMembers, spaceStatuses, spaceWorkflows } from "../../state/teamSpaceSettingsStore";
import { archivedIssues, changeIssueRows, myIssues, pinnedTeamItems, spaceActiveRuns, spaceEmployees, spaceIssues, spaceProjects, spaceSquads, togglePinTeamItem, withArchived } from "../../state/teamStore";
import { batchDeleteSelectedIssuesAction, batchUpdateSelectedIssuesAction, selectedIssueIds, type BatchIssuePatchFields } from "../../state/teamWaveCStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { patchTeamIssue, type IssuePatchInput } from "../../transport/team/issuesApi";
import { resolveIssueStatusFields } from "../../transport/teamClient";
import type { TeamIssueDetail, TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { projectWorkflow } from "./workflowDraft";

const spId = resolveActiveSpaceId;

/** While the selected issues are being changed. */
export const batchBusy = signal(false);

export const activeRunIssueIds = (): Set<string> => new Set([...runsAtIssues()].flatMap(([id, runs]) => (runs.working.length > 0 ? [id] : [])));
export const failedRunIssueIds = (): Set<string> => new Set([...runsAtIssues()].flatMap(([id, runs]) => (runs.failed ? [id] : [])));

const myEmployeeIds = () => new Set(spaceEmployees().map((e) => e.id));
const mySquadIds = () => new Set(spaceSquads().map((s) => s.id));

const projectsById = () => {
  const map: Record<string, { status?: string }> = {};
  for (const p of spaceProjects()) map[p.id] = { status: p.status };
  return map;
};
/** Not only those at work: also whoever waits to begin. */
const busyIssueIds = (): Set<string> => {
  if (connectionMode() !== "real") return new Set([...runsAtIssues()].flatMap(([id, runs]) => (runs.working.length + runs.queued.length > 0 ? [id] : [])));
  return new Set(spaceActiveRuns().flatMap((run) => (run.issue_id && run.status !== "deferred" ? [run.issue_id] : [])));
};
/** Without a server the inbox stands for what is followed. */
const marks = () => {
  if (connectionMode() === "real") return { subscribedIssueIds: subscribedIssueIds(), unreadIssueIds: unreadIssueIds() };
  const items = teamInbox().filter((item) => item.issue_id);
  return { subscribedIssueIds: new Set(items.map((item) => item.issue_id)), unreadIssueIds: new Set(items.filter((item) => item.unread).map((item) => item.issue_id)) };
};
/** What `filterIssuesForView` asks besides the issues. */
export const issueFilterFacts = () => ({
  statuses: spaceStatuses(),
  activeRunIssueIds: activeRunIssueIds(),
  busyIssueIds: busyIssueIds(),
  failedRunIssueIds: failedRunIssueIds(),
  viewerUserId: credentials()?.userId ?? (connectionMode() === "demo" ? "usr-demo-1" : null),
  myEmployeeIds: myEmployeeIds(),
  mySquadIds: mySquadIds(),
  projectsById: projectsById(),
  ...marks(),
  customProperties: spaceCustomProperties(),
});

/** The fields of a row that `patch` changes, as they will be. */
function rowFields(issue: TeamIssueSummary, patch: IssuePatchInput): Partial<TeamIssueSummary> {
  const wanted = patch.status ?? patch.status_name;
  const type = patch.assignee_type as TeamIssueSummary["assignee_type"] | null | undefined;
  return {
    ...(wanted ? resolveIssueStatusFields(wanted, spaceStatuses()) : {}),
    ...(patch.position !== undefined ? { position: patch.position } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority as TeamIssueSummary["priority"] } : {}),
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.label_ids !== undefined ? { label_ids: patch.label_ids } : {}),
    // Only those that are named change.
    ...(patch.properties !== undefined ? { properties: { ...issue.properties, ...patch.properties } } : {}),
    ...(patch.start_date !== undefined ? { start_date: patch.start_date } : {}),
    ...(patch.due_date !== undefined ? { due_date: patch.due_date } : {}),
    ...(patch.project_id !== undefined ? { project_id: patch.project_id ?? undefined } : {}),
    ...(patch.parent_id !== undefined ? { parent_issue_id: patch.parent_id } : {}),
    ...(patch.archived !== undefined ? { archived_at: patch.archived ? new Date().toISOString() : null } : {}),
    ...(patch.assignee_id !== undefined
      ? { assignee_type: patch.assignee_id ? (type ?? undefined) : undefined, assignee_id: patch.assignee_id ?? undefined, assignee_name: patch.assignee_id ? resolveActorName(issue.space_id || spId(), type ?? "member", patch.assignee_id) : "Unassigned" }
      : {}),
  };
}

function showInRows(issueId: string, fields: Partial<TeamIssueSummary>): void {
  changeIssueRows((row) => (row.id === issueId ? { ...row, ...fields } : row));
  const detail = issuesById()[issueId];
  if (detail) issuesById.set({ ...issuesById(), [issueId]: { ...detail, ...fields } as TeamIssueDetail });
}

/**
 * Changes an issue of a list, opened before or not: asks what the change needs, shows it at once, and settles on what the server made of it.
 * `false` if the user backed out or it could not be saved, which is told; the row is then what it was.
 */
export async function changeListedIssue(issue: TeamIssueSummary, patch: IssuePatchInput): Promise<boolean> {
  const creds = credentials();
  const isReal = connectionMode() === "real" && creds !== null;
  const space = activeSpaceId();
  const confirmed = isReal ? await guardIssueWrite(issue, patch) : patch;
  if (!confirmed || activeSpaceId() !== space) return false;
  const fields = rowFields(issue, confirmed);
  const row = [...spaceIssues(), ...myIssues(), ...archivedIssues()].find((other) => other.id === issue.id) ?? issue;
  const before = Object.fromEntries(Object.keys(fields).map((key) => [key, row[key as keyof TeamIssueSummary]])) as Partial<TeamIssueSummary>;
  showInRows(issue.id, fields);
  if (!isReal) return true;
  try {
    const saved = await patchTeamIssue(creds, issue.id, confirmed, refreshCurrentCredentials, spaceStatuses());
    if (activeSpaceId() !== space) return true;
    commitServerIssue(saved);
    // Workflows may put it elsewhere.
    if (typeof saved?.position === "number") showInRows(issue.id, { position: saved.position });
    announceIssueDispatch(saved, issue.identifier);
    return true;
  } catch (err) {
    if (activeSpaceId() === space) showInRows(issue.id, before);
    reportSilentError("team.changeListedIssue", err);
    showToast({ title: messageOf(err), tone: "error" });
    return false;
  }
}

export async function moveIssueToStatus(issue: TeamIssueSummary, targetStatusName: string): Promise<void> {
  if (!targetStatusName || issue.status_name === targetStatusName) return;
  await changeListedIssue(issue, { status: resolveIssueStatusFields(targetStatusName, spaceStatuses()).status_key });
}

export async function setIssuePriority(issue: TeamIssueSummary, priority: TeamIssueSummary["priority"]): Promise<void> {
  if (issue.priority !== priority) await changeListedIssue(issue, { priority });
}

/** The workflow of the issue's project, if it is one of its own that has no such status. */
export function workflowWithout(issue: Pick<TeamIssueSummary, "project_id">, status: string): string | null {
  const project = spaceProjects().find((other) => other.id === issue.project_id);
  const workflow = projectWorkflow(spaceWorkflows(), project);
  return workflow && !workflow.is_default && !workflow.steps.some((step) => step.status_key === status) ? workflow.name : null;
}

/** The statuses of the workflow of a project in their order, of the default one without a project; all there are until it is known. */
export function projectStatuses(projectId: string | null | undefined): TeamStatusEntry[] {
  const all = spaceStatuses().filter((status) => !status.archived_at);
  const steps = projectWorkflow(spaceWorkflows(), spaceProjects().find((project) => project.id === projectId))?.steps ?? [];
  const known = steps.flatMap((step) => all.find((status) => status.key === step.status_key) ?? []);
  return known.length > 0 ? known : all;
}
/** The columns of a board of all projects. */
export const boardStatuses = (): TeamStatusEntry[] => projectStatuses(null);

/** Admins, who created it, and whose digital employee did. */
export function mayDeleteIssue(issue: { creator_id?: string | null; creator_type?: string | null }): boolean {
  const role = activeSpace()?.role;
  if (role === "guest") return false;
  if (role === "owner" || role === "admin") return true;
  const me = credentials()?.userId ?? (connectionMode() === "demo" ? "usr-demo-1" : "");
  const member = spaceMembers().find((other) => other.user_id === me);
  if (member?.role === "owner" || member?.role === "admin") return true;
  if (!me) return connectionMode() === "demo";
  if (issue.creator_type === "member") return issue.creator_id === me;
  return issue.creator_type === "employee" && spaceEmployees().some((employee) => employee.id === issue.creator_id && employee.owner_id === me);
}

export async function togglePinIssue(issue: TeamIssueSummary): Promise<void> {
  const sp = issue.space_id || spId();
  if (!sp) return;
  const wasPinned = pinnedTeamItems().some((p) => p.id === issue.id);
  try {
    await togglePinTeamItem(
      {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        item_type: "issue",
      },
      {
        mode: connectionMode(),
        creds: credentials(),
        spaceId: sp,
        refreshToken: refreshCurrentCredentials,
      },
    );
    showToast({
      title: !wasPinned ? tr("team.issues.menu.pinned") : tr("team.issues.menu.unpinned"),
      description: issue.identifier,
      tone: "info",
    });
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
  }
}

export async function deleteIssue(issue: TeamIssueSummary): Promise<void> {
  const ok = await removeIssue(issue.id);
  if (ok) {
    showToast({ title: tr("team.issues.menu.deleted"), description: issue.identifier, tone: "info" });
  } else {
    showToast({ title: tr("team.issues.menu.deleteFailed"), tone: "error" });
  }
}

export const pinnedIssueIds = () =>
  new Set(
    pinnedTeamItems()
      .filter((p) => p.item_type === "issue" || !p.item_type)
      .map((p) => p.id),
  );

export async function patchSelectedIssues(fields: BatchIssuePatchFields): Promise<void> {
  const sp = spId();
  if (!sp || batchBusy()) return;
  batchBusy.set(true);
  try {
    let suppressRun = false;
    if (connectionMode() === "real") {
      const picked = selectedIssueIds();
      const rows = withArchived(spaceIssues()).filter((it) => picked.includes(it.id));
      const choice = await guardBatchAssign(sp, rows, picked.length, fields);
      const samePick = picked.join() === selectedIssueIds().join();
      if (!choice || !samePick || spId() !== sp) return;
      suppressRun = choice === "suppress";
    }
    const res = await batchUpdateSelectedIssuesAction({
      mode: connectionMode(),
      creds: credentials(),
      spaceId: sp,
      fields,
      suppressRun,
      refreshToken: refreshCurrentCredentials,
      updateDetailMap: (ids, patch) => {
        const nextMap = { ...issuesById() };
        for (const id of ids) {
          if (nextMap[id]) {
            nextMap[id] = {
              ...nextMap[id],
              ...(patch.status ? { status_name: patch.status } : {}),
              ...(patch.status_key ? { status_key: patch.status_key } : {}),
              ...(patch.status_category ? { status_category: patch.status_category } : {}),
              ...(patch.priority ? { priority: patch.priority } : {}),
              ...(patch.assignee_type !== undefined ? { assignee_type: patch.assignee_type ?? undefined } : {}),
              ...(patch.assignee_id !== undefined ? { assignee_id: patch.assignee_id ?? undefined } : {}),
              ...(patch.assignee_name !== undefined ? { assignee_name: patch.assignee_name } : {}),
            };
          }
        }
        issuesById.set(nextMap);
      },
    });
    if (res.skipped > 0) {
      showToast({
        title: trVars("team.issues.batch.outcomeSummary", {
          updated: res.updated,
          unchanged: res.unchanged,
          skipped: res.skipped,
        }),
        tone: "warning",
      });
    } else if (res.updated > 0) {
      showToast({ title: `${tr("team.batchUpdated")} (${res.updated})`, tone: "success" });
    }
  } catch (err) {
    reportSilentError("team.batchPatch", err);
    showToast({ title: err instanceof Error ? err.message : tr("team.inbox.toast.actionFailed"), tone: "error" });
  } finally {
    batchBusy.set(false);
  }
}

export async function deleteSelectedIssues(): Promise<void> {
  const sp = spId();
  const count = selectedIssueIds().length;
  if (!sp || !count || batchBusy()) return;
  const ok = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("team.batchDeleteTitle"),
    description: `${count} ${tr("team.batchDeleteDesc")}`,
    destructive: true,
  });
  if (!ok) return;
  batchBusy.set(true);
  try {
    await batchDeleteSelectedIssuesAction({
      mode: connectionMode(),
      creds: credentials(),
      spaceId: sp,
      refreshToken: refreshCurrentCredentials,
      onDeleted: (ids) => {
        const set = new Set(ids);
        teamInbox.update((list) => list.filter((it) => !set.has(it.issue_id)));
      },
    });
    showToast({ title: `${tr("team.batchDeleted")} (${count})`, tone: "warning" });
  } catch (err) {
    reportSilentError("team.batchDelete", err);
    showToast({ title: err instanceof Error ? err.message : tr("team.inbox.toast.actionFailed"), tone: "error" });
  } finally {
    batchBusy.set(false);
  }
}
