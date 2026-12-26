/**
 * [INPUT]:  Sub-issues of one issue, or a batch selection.
 * [OUTPUT]: Stage rules: `groupSubIssues` (as `GET /issues/{id}/children` groups them), `isIssueClosed`,
 *           `lastStageOf` (where a new sub-issue goes), `parseStage`, and `stageChoices` for the batch bar.
 * [POS]:    Pure model of sub-issue stages (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { TeamIssueSummary } from "../../transport/types";

const MAX_STAGE_CHOICES = 20;

export function isIssueClosed(issue: Pick<TeamIssueSummary, "status_category" | "status_key">): boolean {
  if (issue.status_category) return issue.status_category === "done" || issue.status_category === "closed";
  return issue.status_key === "done" || issue.status_key === "cancelled";
}

export interface SubIssueGroup {
  /** `null` for sub-issues without a stage; they come last. */
  stage: number | null;
  issues: TeamIssueSummary[];
  closed: number;
}

export function groupSubIssues(issues: readonly TeamIssueSummary[]): SubIssueGroup[] {
  const groups = new Map<number | null, SubIssueGroup>();
  const ordered = [...issues].sort(
    (a, b) =>
      (a.position ?? 0) - (b.position ?? 0) || (a.created_at ?? "").localeCompare(b.created_at ?? ""),
  );
  for (const issue of ordered) {
    const stage = issue.stage ?? null;
    const group = groups.get(stage) ?? { stage, issues: [], closed: 0 };
    group.issues.push(issue);
    if (isIssueClosed(issue)) group.closed += 1;
    groups.set(stage, group);
  }
  return [...groups.values()].sort((a, b) => (a.stage ?? Infinity) - (b.stage ?? Infinity));
}

export function lastStageOf(issues: ReadonlyArray<Pick<TeamIssueSummary, "stage">>): number | null {
  const stages = issues.flatMap((it) => (it.stage ? [it.stage] : []));
  return stages.length > 0 ? Math.max(...stages) : null;
}

/** Whole numbers from 1 up; anything else means no stage. */
export function parseStage(text: string): number | null {
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/** The stages in use, everything up to one past them, and never fewer than three. */
export function stageChoices(issues: ReadonlyArray<Pick<TeamIssueSummary, "stage">>): number[] {
  const last = Math.max(2, lastStageOf(issues) ?? 0);
  const used = issues.flatMap((it) => (it.stage ? [it.stage] : []));
  const upTo = Array.from({ length: Math.min(last + 1, MAX_STAGE_CHOICES) }, (_, i) => i + 1);
  return [...new Set([...upTo, ...used, last + 1])].sort((a, b) => a - b);
}
