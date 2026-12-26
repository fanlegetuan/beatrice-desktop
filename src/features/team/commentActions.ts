/**
 * [INPUT]:  What the user does with a comment of an issue.
 * [OUTPUT]: An emoji given or taken back, a discussion settled or opened again, a comment deleted. The first two show at once and go back if the
 *           server refuses.
 * [POS]:    `src/features/team/`, for `IssueCommentCard.tsx`. Upstream: `CommentCard` in `issues/detail/Timeline.tsx`.
 */
import { requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, issuesById, loadIssueDetail, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { resolveOrReactTimelineComment } from "../../state/teamP1Store";
import { mutateCommentP2Action } from "../../state/teamP2Store";
import type { TeamCommentEntry } from "../../transport/types";
import { messageOf } from "../../utils/errors";

/** Changes a comment here, then does `send`; if that fails the comment is what it was. */
async function change(issueId: string, commentId: string, next: (comment: TeamCommentEntry) => TeamCommentEntry, send: () => Promise<unknown>, what: string): Promise<void> {
  const put = (edit: (comment: TeamCommentEntry) => TeamCommentEntry): void => {
    const issue = issuesById()[issueId];
    if (issue) issuesById.set({ ...issuesById(), [issueId]: { ...issue, comments: issue.comments.map((comment) => (comment.id === commentId ? edit(comment) : comment)) } });
  };
  const before = issuesById()[issueId]?.comments.find((comment) => comment.id === commentId);
  put(next);
  try {
    await send();
  } catch (err) {
    if (before) put(() => before);
    reportSilentError(what, err);
    showToast({ title: messageOf(err), tone: "error" });
  }
}

export function toggleReaction(comment: TeamCommentEntry, emoji: string): Promise<void> {
  const mine = comment.reacted_emojis ?? [];
  const remove = mine.includes(emoji);
  return change(
    comment.issue_id,
    comment.id,
    (entry) => {
      const { [emoji]: count = 0, ...others } = entry.reactions ?? {};
      const left = count + (remove ? -1 : 1);
      return { ...entry, reactions: left > 0 ? { ...entry.reactions, [emoji]: left } : others, reacted_emojis: remove ? mine.filter((other) => other !== emoji) : [...new Set([...mine, emoji])] };
    },
    () => resolveOrReactTimelineComment(connectionMode(), credentials(), comment.issue_id, comment.id, { kind: "react", emoji, remove }, refreshCurrentCredentials),
    "team.comment.react",
  );
}

/** `conclusion`: the reply the discussion came to; `reopen`: it goes on. */
export function settleThread(root: TeamCommentEntry, { conclusion, reopen = false }: { conclusion?: string; reopen?: boolean } = {}): Promise<void> {
  return change(
    root.issue_id,
    root.id,
    (entry) => ({
      ...entry,
      resolved_at: reopen ? null : new Date().toISOString(),
      resolved_by_type: reopen ? null : "member",
      resolved_by_id: reopen ? null : (credentials()?.userId ?? null),
      conclusion_comment_id: reopen ? null : (conclusion ?? null),
    }),
    () => resolveOrReactTimelineComment(connectionMode(), credentials(), root.issue_id, conclusion ?? root.id, { kind: "resolve", reopen }, refreshCurrentCredentials),
    "team.comment.resolve",
  );
}

export async function deleteComment(comment: TeamCommentEntry, hasReplies: boolean): Promise<void> {
  const confirmed = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("teamIssues.comment.deleteTitle"),
    description: tr(hasReplies ? "teamIssues.comment.deleteDescription" : "teamIssues.comment.deleteDescriptionNoReplies"),
    confirmLabel: tr("teamIssues.action.delete"),
    destructive: true,
  });
  if (!confirmed) return;
  try {
    await mutateCommentP2Action(connectionMode(), credentials(), { kind: "delete", commentId: comment.id }, refreshCurrentCredentials);
    await loadIssueDetail(comment.issue_id);
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
  }
}
