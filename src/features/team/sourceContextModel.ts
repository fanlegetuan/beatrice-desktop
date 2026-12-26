/**
 * [INPUT]:  Source-context previews / snapshots and Control Plane errors (`source_context.py`).
 * [OUTPUT]: Pure rules for creating a sub-issue from a comment: why a preview or submit failed, the merged
 *           thread with its change marks, author labels, and the change summary.
 * [POS]:    Model behind `SourceContextViews.tsx` and `CreateIssueDialog.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { tr, trVars } from "../../i18n";
import type { SourceContextComment, SourceContextPreview, TeamIssueSourceContext } from "../../transport/types";
import { codeOf } from "../../utils/errors";

const MAX_COMMENTS = 256;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_ATTACHMENTS = 100;
const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;


export function isSourceContextError(err: unknown): boolean {
  const code = codeOf(err);
  return code.startsWith("source_") || code === "anchor_comment_deleted";
}

export const sourceContextChanged = (err: unknown): boolean => codeOf(err) === "source_context_changed";

/** What to tell the user, and whether loading the preview again can help. */
export function describeSourceFailure(err: unknown): { message: string; retry: boolean } {
  switch (codeOf(err)) {
    case "anchor_comment_deleted":
      return { message: tr("team.sourceContext.previewAnchorDeleted"), retry: false };
    case "source_issue_deleted":
      return { message: tr("team.sourceContext.previewIssueDeleted"), retry: false };
    case "source_context_changed":
      return { message: tr("team.sourceContext.errorSourceChanged"), retry: true };
    case "source_context_too_large":
      return { message: tooLargeMessage(err), retry: false };
    default:
      return { message: tr("team.sourceContext.previewFailed"), retry: true };
  }
}

function tooLargeMessage(err: unknown): string {
  const data = (err as { data?: { limits?: Record<string, number> } }).data;
  const limits = data?.limits ?? {};
  const parts: string[] = [];
  if (limits.comment_count > MAX_COMMENTS) {
    parts.push(trVars("team.sourceContext.errorCommentLimit", { n: limits.comment_count }));
  }
  if (limits.text_bytes > MAX_TEXT_BYTES) {
    parts.push(trVars("team.sourceContext.errorTextLimit", { size: limits.text_bytes }));
  }
  if (limits.attachment_count > MAX_ATTACHMENTS) {
    parts.push(trVars("team.sourceContext.errorAttachmentCountLimit", { n: limits.attachment_count }));
  }
  if (limits.attachment_bytes > MAX_ATTACHMENT_BYTES) {
    parts.push(trVars("team.sourceContext.errorAttachmentSizeLimit", { size: limits.attachment_bytes }));
  }
  return parts.join(" ") || tr("team.sourceContext.errorTooLarge");
}

export type SourceCommentChange = "added" | "changed" | "deleted";

export interface SourceCommentRow {
  comment: SourceContextComment;
  change: SourceCommentChange | null;
  isAnchor: boolean;
}

/** The captured thread plus the comments added since, oldest first. */
export function sourceCommentRows(
  snapshot: Pick<SourceContextPreview, "comment_thread" | "anchor_comment_id">,
  changes?: TeamIssueSourceContext["change_details"],
): SourceCommentRow[] {
  const captured = new Set(snapshot.comment_thread.map((c) => c.id));
  const added = (changes?.added_comments ?? []).filter((c) => !captured.has(c.id));
  const addedIds = new Set(added.map((c) => c.id));
  return [...snapshot.comment_thread, ...added]
    .sort((a, b) =>
      a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    )
    .map((comment) => ({
      comment,
      isAnchor: comment.id === snapshot.anchor_comment_id,
      change: changes?.removed_comment_ids.includes(comment.id)
        ? "deleted"
        : addedIds.has(comment.id)
          ? "added"
          : changes?.changed_comment_ids.includes(comment.id)
            ? "changed"
            : null,
    }));
}

/** The author's name when captured, with what became of them since. */
export function sourceAuthorLabel(row: SourceCommentRow, context?: TeamIssueSourceContext): string {
  const { author } = row.comment;
  if (author.type === "system") return tr("team.detail.activity.system");
  if (!context || row.change === "added") return author.name;
  const now = context.source_author_state.find((s) => s.type === author.type && s.id === author.id);
  if (!now || now.state === "unavailable") return trVars("team.sourceContext.authorAtCapture", { name: author.name });
  const name =
    now.current_name && now.current_name !== author.name
      ? trVars("team.sourceContext.authorRenamed", { captured: author.name, current: now.current_name })
      : author.name;
  if (now.state === "archived") return `${name} · ${tr("team.sourceContext.authorArchived")}`;
  if (now.state === "deleted_agent") return `${author.name} · ${tr("team.sourceContext.authorDeletedAgent")}`;
  if (now.state === "no_longer_in_workspace") return `${author.name} · ${tr("team.sourceContext.authorLeft")}`;
  return name;
}

/** One short word on the issue's source line; empty while nothing changed. */
export function sourceStateLabel(context: TeamIssueSourceContext): string {
  if (context.source_issue_state === "deleted") return tr("team.sourceContext.issueDeleted");
  if (context.display_state === "unavailable") return tr("team.sourceContext.summaryUnavailable");
  return context.display_state === "unchanged" ? "" : tr("team.sourceContext.summaryChanged");
}

/** The notice at the top of the snapshot viewer, one string per line. */
export function sourceChangeLines(context: TeamIssueSourceContext): string[] {
  if (context.display_state === "unchanged") return [];
  if (context.source_issue_state === "deleted") return [tr("team.sourceContext.issueDeletedAfterCapture")];
  const unavailable = context.display_state === "unavailable";
  const files = context.change_details.description_attachment_changes;
  const subjects = context.change_reasons
    .filter((reason) => reason !== "issue_description_attachments" || files.length === 0)
    .map((reason) => tr(`team.sourceContext.changeSubject.${reason}`, reason));
  const names = (kind: "added" | "removed") =>
    files
      .filter((f) => f.kind === kind)
      .map((f) => f.filename)
      .join(", ");
  const head = tr(unavailable ? "team.sourceContext.sourceCheckFailed" : "team.sourceContext.sourceChanged");
  return [
    subjects.length > 0 ? `${head} ${tr("team.sourceContext.changed")}${subjects.join(" · ")}` : head,
    names("added") ? trVars("team.sourceContext.filesAdded", { names: names("added") }) : "",
    names("removed") ? trVars("team.sourceContext.filesRemoved", { names: names("removed") }) : "",
    unavailable ? tr("team.sourceContext.capturedStillAvailable") : "",
  ].filter(Boolean);
}
