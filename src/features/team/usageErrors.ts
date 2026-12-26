/**
 * [INPUT]:  The usage overview of a space, as the server counts it.
 * [OUTPUT]: `failureSummary`: failed runs by day, reason and digital employee; `runsOf`, `hiddenOf`: the runs of one of them.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `pages/UsagePage.tsx` (`ErrorsTab`).
 */
import type { SpaceUsageOverviewPayload } from "../../transport/teamP1Client";
import { USAGE_HIDDEN_CAUSES } from "./orgPagesModel";

/** The group whose runs are listed. */
export type FailureGroup = { kind: "reason"; key: string } | { kind: "employee"; key: string; name: string };

export interface FailingEmployee {
  id: string;
  /** Empty for one that was deleted. */
  name: string;
  failed: number;
  /** All its finished runs, not only the failed ones. */
  total: number;
  topReason: string;
}

export interface FailureSummary {
  /** All finished runs. */
  total: number;
  failed: number;
  byDate: ReadonlyMap<string, number>;
  /** The most frequent first. */
  byReason: ReadonlyArray<{ reason: string; count: number }>;
  byEmployee: readonly FailingEmployee[];
}

type FailureTables = Pick<SpaceUsageOverviewPayload, "failures_daily" | "failures_by_employee">;
type FailedRuns = SpaceUsageOverviewPayload["failed_runs"];

const add = (counts: Map<string, number>, key: string, count: number): void => void counts.set(key, (counts.get(key) ?? 0) + count);
const byCount = (counts: ReadonlyMap<string, number>) => [...counts].sort((a, b) => b[1] - a[1]);

export function failureSummary(tables: FailureTables): FailureSummary {
  const byDate = new Map<string, number>();
  const reasons = new Map<string, number>();
  let [total, failed] = [0, 0];
  for (const row of tables.failures_daily) {
    total += row.run_count;
    if (row.status !== "failed") continue;
    failed += row.run_count;
    add(byDate, row.date, row.run_count);
    add(reasons, row.failure_reason, row.run_count);
  }
  const employees = new Map<string, { name: string; failed: number; total: number; reasons: Map<string, number> }>();
  for (const row of tables.failures_by_employee) {
    const one = employees.get(row.employee_id) ?? { name: row.name, failed: 0, total: 0, reasons: new Map<string, number>() };
    employees.set(row.employee_id, one);
    one.total += row.run_count;
    if (row.status !== "failed") continue;
    one.failed += row.run_count;
    add(one.reasons, row.failure_reason, row.run_count);
  }
  return {
    total,
    failed,
    byDate,
    byReason: byCount(reasons).map(([reason, count]) => ({ reason, count })),
    byEmployee: [...employees]
      .filter(([, one]) => one.failed > 0)
      .map(([id, one]) => ({ id, name: one.name, failed: one.failed, total: one.total, topReason: byCount(one.reasons)[0]?.[0] ?? "" }))
      .sort((a, b) => b.failed - a.failed),
  };
}

/** "2.6%"; a dash when nothing has run. */
export const rateText = (failed: number, total: number, digits: 0 | 1): string => (total > 0 ? `${((failed / total) * 100).toFixed(digits)}%` : "—");

const isIn = (group: FailureGroup) => (row: { reason: string; employee_id?: string }) => (group.kind === "reason" ? row.reason : row.employee_id) === group.key;

export const runsOf = (runs: FailedRuns, group: FailureGroup): FailedRuns["runs"] => runs.runs.filter(isIn(group));

/** How many runs of the group cannot be listed, by why. */
export function hiddenOf(runs: FailedRuns, group: FailureGroup): Array<{ cause: (typeof USAGE_HIDDEN_CAUSES)[number]; count: number }> {
  const hidden = runs.hidden.filter(isIn(group));
  return USAGE_HIDDEN_CAUSES.map((cause) => ({ cause, count: hidden.reduce((sum, row) => sum + (row.cause === cause ? row.run_count : 0), 0) })).filter(({ count }) => count > 0);
}
