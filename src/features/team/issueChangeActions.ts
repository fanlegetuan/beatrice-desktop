/**
 * [INPUT]:  Field changes picked in the issue detail (properties, header strip, menus).
 * [OUTPUT]: `changeIssue` / `changeIssueAssignee` — the store writes with failures shown to the user;
 *           a revision conflict also reloads the issue, so the next try starts from its latest version.
 * [POS]:    UI-side wrapper over `patchIssue` / `assignIssue` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { assignIssue, loadIssueDetail, patchIssue } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { messageOf } from "../../utils/errors";

function reportFailure(issueId: string, err: unknown): false {
  reportSilentError("team.issue.change", err);
  if ((err as { code?: unknown } | null)?.code === "team_issue_revision_conflict") {
    showToast({ title: tr("team.detail.changedElsewhere"), tone: "error" });
    void loadIssueDetail(issueId);
    return false;
  }
  const message = messageOf(err);
  showToast({ title: `${tr("team.detail.saveFailed")}: ${message}`, tone: "error" });
  return false;
}

/** Resolves `false` when the change was cancelled or could not be saved. */
export async function changeIssue(issueId: string, patch: Parameters<typeof patchIssue>[1]): Promise<boolean> {
  try {
    return (await patchIssue(issueId, patch)) !== null;
  } catch (err) {
    return reportFailure(issueId, err);
  }
}

export async function changeIssueAssignee(
  issueId: string,
  id: string,
  type: "member" | "employee" | "squad",
  name: string,
): Promise<boolean> {
  try {
    return await assignIssue(issueId, id, type, name);
  } catch (err) {
    return reportFailure(issueId, err);
  }
}
