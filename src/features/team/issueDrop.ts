/**
 * [INPUT]:  A card of the board and the place it is let go over.
 * [OUTPUT]: `resolveDrop`: what that changes, or why it cannot be; `positionAt`: the number that puts it between two others.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `resolveDrop`, `positionAt` in `issues/issueDnd.tsx`.
 */
import type { IssuePatchInput } from "../../transport/team/issuesApi";
import type { TeamIssueSummary } from "../../transport/types";
import { propertyIdOf } from "./issuePropertyViews";
import type { BoardGrouping, IssueGroupBucket } from "./issueViewsModel";

export type IssueDrop =
  | { kind: "nothing" }
  /** Within a column only the order made by hand can be changed. */
  | { kind: "sorted" }
  | { kind: "refused"; workflow: string }
  | { kind: "change"; patch: IssuePatchInput };

export const draggedIssueId = (value: unknown): string | null => {
  const id = (value as { teamIssue?: unknown } | null)?.teamIssue;
  return typeof id === "string" ? id : null;
};

const placeOf = (issue: TeamIssueSummary): number => issue.position ?? 0;

/** Before the one at `at`. */
export function positionAt(column: readonly TeamIssueSummary[], at: number): number {
  const before = column[at - 1];
  const after = column[at];
  if (before && after) return (placeOf(before) + placeOf(after)) / 2;
  if (after) return placeOf(after) - 1;
  return before ? placeOf(before) + 1 : 0;
}

/** `at`: before which card of the column, `null` below them all. `refusedBy`: the workflow of its project that does not have a status. */
export function resolveDrop(
  issue: TeamIssueSummary,
  column: Pick<IssueGroupBucket, "key" | "statusKey" | "issues">,
  at: number | null,
  { grouping, byHand, refusedBy }: { grouping: BoardGrouping; byHand: boolean; refusedBy?: (issue: TeamIssueSummary, status: string) => string | null },
): IssueDrop {
  if (grouping === "assignee") {
    const [type, id] = column.key === "none" ? [null, null] : (column.key.split(":", 2) as [string, string]);
    return (issue.assignee_id ?? null) === id && (id === null || issue.assignee_type === type) ? { kind: "nothing" } : { kind: "change", patch: { assignee_type: type, assignee_id: id } };
  }
  if (grouping === "project") {
    const id = column.key === "none" ? null : column.key;
    return (issue.project_id ?? null) === id ? { kind: "nothing" } : { kind: "change", patch: { project_id: id } };
  }
  const property = propertyIdOf(grouping);
  if (property !== null && !column.statusKey) {
    const value = column.key === "none" ? null : column.key;
    return column.issues.some((other) => other.id === issue.id) ? { kind: "nothing" } : { kind: "change", patch: { properties: { [property]: value } } };
  }
  const status = column.statusKey;
  if (!status) return { kind: "nothing" };
  const own = column.issues.findIndex((other) => other.id === issue.id);
  const same = own >= 0;
  const workflow = same ? null : refusedBy?.(issue, status);
  if (workflow) return { kind: "refused", workflow };
  const rest = column.issues.filter((other) => other.id !== issue.id);
  if (!byHand) {
    if (same) return at === null || at === own || at === own + 1 ? { kind: "nothing" } : { kind: "sorted" };
    // On top of the order made by hand, for whoever turns to it.
    return { kind: "change", patch: { status, position: positionAt([...rest].sort((a, b) => placeOf(a) - placeOf(b)), 0) } };
  }
  const target = at ?? column.issues.length;
  if (same && (target === own || target === own + 1)) return { kind: "nothing" };
  const place = positionAt(rest, same && target > own ? target - 1 : target);
  return { kind: "change", patch: { ...(same ? {} : { status }), position: place } };
}
