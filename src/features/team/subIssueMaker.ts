/**
 * [INPUT]:  An issue, and words that were selected in its description or a comment.
 * [OUTPUT]: `subIssueMaker`: makes a sub-issue of that name, in the project of the issue.
 * [POS]:    `src/features/team/`, for the tools over a selection (`SelectionMenu.tsx`). Upstream: `createSubIssue` in
 *           `issues/detail/CommentComposer.tsx`.
 */
import { tr } from "../../i18n";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { createSubIssueAction } from "../../state/teamWaveCStore";
import type { TeamIssueDetail } from "../../transport/types";

export const subIssueMaker =
  (issue: () => Pick<TeamIssueDetail, "id" | "space_id" | "project_id">) =>
  async (title: string): Promise<{ id: string; identifier: string }> => {
    const { id, space_id, project_id } = issue();
    const made = await createSubIssueAction({ mode: connectionMode(), creds: credentials(), spaceId: space_id || activeSpaceId(), parentIssueId: id, projectId: project_id, title, refreshToken: refreshCurrentCredentials });
    if (!made) throw new Error(tr("teamIssues.editor.subIssueFailed"));
    return made;
  };
