/**
 * [INPUT]:  `TeamGoalLedgerEntry[]`, `TeamGoalIteration`, and `TeamGoalRun[]`.
 * [OUTPUT]: Pure helpers for Goal detail Work Record milestone tree and expandable Round run grouping.
 * [POS]:    `src/features/team/goalWorkModel.ts`. Upstream: `goals/model.ts` & `goals/RoundItem.tsx`.
 */
import type { TeamGoalIteration, TeamGoalLedgerEntry, TeamGoalRun } from "../../transport/types";

export interface MilestoneTreeNode {
  entry: TeamGoalLedgerEntry;
  children: MilestoneTreeNode[];
}

export type RoundRunRole = "leader" | "task" | "evaluation";

const LIVE_ROUND_PHASES = new Set(["running", "work", "evaluating"]);

export function isIterationLive(it: TeamGoalIteration, goalStatus: string): boolean {
  return goalStatus === "running" && LIVE_ROUND_PHASES.has(it.phase);
}

/** Recursively orders Goal ledger milestones by parent_id and position (matching upstream `milestoneTree`). */
export function buildMilestoneTree(entries: readonly TeamGoalLedgerEntry[]): MilestoneTreeNode[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const childrenByParent = new Map<string | null, TeamGoalLedgerEntry[]>();
  for (const entry of entries) {
    const parentKey = entry.parent_id && byId.has(entry.parent_id) && entry.parent_id !== entry.id ? entry.parent_id : null;
    const bucket = childrenByParent.get(parentKey) ?? [];
    bucket.push(entry);
    childrenByParent.set(parentKey, bucket);
  }
  const sortEntries = (list: TeamGoalLedgerEntry[]): TeamGoalLedgerEntry[] =>
    [...list].sort((a, b) => a.position - b.position || (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  const visited = new Set<string>();
  const walk = (parentKey: string | null): MilestoneTreeNode[] => {
    const out: MilestoneTreeNode[] = [];
    for (const entry of sortEntries(childrenByParent.get(parentKey) ?? [])) {
      if (visited.has(entry.id)) continue;
      visited.add(entry.id);
      out.push({ entry, children: walk(entry.id) });
    }
    return out;
  };
  return walk(null);
}

export function isInRound(it: TeamGoalIteration, iso: string | undefined): boolean {
  if (!it.started_at || !iso) return false;
  const at = Date.parse(iso);
  const start = Date.parse(it.started_at);
  if (!Number.isFinite(at) || !Number.isFinite(start)) return false;
  if (at < start) return false;
  if (!it.finished_at) return true;
  const end = Date.parse(it.finished_at);
  return !Number.isFinite(end) || at <= end;
}

/** Groups a round's runs in upstream order: leader -> issue task runs (by created_at) -> evaluation. */
export function roundRuns(
  it: TeamGoalIteration,
  runs: readonly TeamGoalRun[],
): Array<{ run: TeamGoalRun; role: RoundRunRole }> {
  const byId = (id: string | null | undefined): TeamGoalRun | undefined =>
    id ? runs.find((r) => r.id === id) : undefined;
  const leader = byId(it.run_id);
  const evaluation = byId(it.evaluation_run_id);
  const tasks = runs
    .filter((r) => Boolean(r.issue_id) && r !== leader && r !== evaluation && isInRound(it, r.created_at || r.started_at))
    .sort((a, b) => (a.created_at || a.started_at).localeCompare(b.created_at || b.started_at));
  return [
    ...(leader ? [{ run: leader, role: "leader" as const }] : []),
    ...tasks.map((run) => ({ run, role: "task" as const })),
    ...(evaluation ? [{ run: evaluation, role: "evaluation" as const }] : []),
  ];
}
