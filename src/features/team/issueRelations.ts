/**
 * [INPUT]:  An issue, and another one the user finds in a dialog.
 * [OUTPUT]: `addDependency`: the first waits for the other; `chooseParent`, `addSubIssue`; `markDuplicate`. What fails is said.
 * [POS]:    `src/features/team/`, for the menu of an issue and the panel beside it. Upstream: `issues/IssueActionsMenu.tsx`
 *           (`IssueRelationItems`), `detail/BlockedOn.tsx`, `detail/DuplicatesSection.tsx`.
 */
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, loadIssueDetail, refreshCurrentCredentials } from "../../state/appStore";
import { pickIssue } from "../../state/issueWriteGuard";
import { markIssueDuplicateAction, setIssueBlockedOnAction } from "../../state/teamP1Store";
import type { TeamIssueDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { changeIssue } from "./issueChangeActions";

/** Read again from the server, which may have changed more than was asked for. */
async function written(issue: TeamIssueDetail, work: Promise<void>, done: string): Promise<void> {
  try {
    await work;
    if (connectionMode() === "real") await loadIssueDetail(issue.id);
    showToast({ title: done, tone: "success" });
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
  }
}

export async function addDependency(issue: TeamIssueDetail): Promise<void> {
  const before = (issue.unblock?.issues ?? []).map((other) => other.issue_id);
  const other = await pickIssue({ title: tr("teamIssues.blocked.addDependency"), excludeIds: [issue.id, ...before], unfinished: true });
  if (!other) return;
  const change = { mode: "issues" as const, issueIds: [...before, other.id], expectedRevision: issue.revision ?? 1 };
  await written(issue, setIssueBlockedOnAction(connectionMode(), credentials(), issue.id, change, refreshCurrentCredentials), tr("team.p1.blockerSaved"));
}

export async function markDuplicate(issue: TeamIssueDetail): Promise<void> {
  const original = await pickIssue({ title: tr("teamIssues.relations.markDuplicate"), excludeIds: [issue.id] });
  if (!original) return;
  await written(issue, markIssueDuplicateAction(connectionMode(), credentials(), issue.id, original.id, issue.revision ?? 1, refreshCurrentCredentials), trVars("teamIssues.relations.markDuplicateSaved", { identifier: original.identifier }));
}

export async function chooseParent(issue: TeamIssueDetail): Promise<void> {
  const parent = await pickIssue({ title: tr("teamIssues.menu.setParent"), excludeIds: [issue.id] });
  if (parent) await changeIssue(issue.id, { parent_id: parent.id });
}

export async function addSubIssue(issue: TeamIssueDetail): Promise<void> {
  const child = await pickIssue({ title: tr("teamIssues.menu.addSubIssue"), excludeIds: [issue.id] });
  if (child) await changeIssue(child.id, { parent_id: issue.id });
}
