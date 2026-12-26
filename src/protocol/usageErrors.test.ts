/** What the errors tab of the usage page counts, and the colours of the reasons. */
import { expect, test } from "nsh/test";
import { failureSummary, hiddenOf, rateText, runsOf } from "../features/team/usageErrors";
import { blendInto } from "../theme/oklch";

const row = (employee_id: string, status: string, failure_reason: string, run_count: number) => ({ employee_id, name: employee_id === "gone" ? "" : employee_id, status, failure_reason, run_count });

test("failed runs are counted against all finished ones", () => {
  const summary = failureSummary({
    failures_daily: [
      { date: "2026-12-13", status: "completed", failure_reason: "", run_count: 70 },
      { date: "2026-12-14", status: "cancelled", failure_reason: "cancelled", run_count: 5 },
      { date: "2026-12-14", status: "failed", failure_reason: "timeout", run_count: 1 },
      { date: "2026-12-14", status: "failed", failure_reason: "resume", run_count: 3 },
    ],
    failures_by_employee: [row("codex", "completed", "", 26), row("codex", "failed", "resume", 1), row("codex", "failed", "timeout", 1), row("gone", "failed", "resume", 2), row("fine", "completed", "", 9)],
  });
  expect([summary.failed, summary.total]).toEqual([4, 79]);
  expect(summary.byDate.get("2026-12-14")).toBe(4);
  expect(summary.byDate.has("2026-12-13")).toBe(false);
  expect(summary.byReason).toEqual([{ reason: "resume", count: 3 }, { reason: "timeout", count: 1 }]);
  expect(summary.byEmployee.map(({ id, failed, total }) => [id, failed, total])).toEqual([["codex", 2, 28], ["gone", 2, 2]]);
  expect([rateText(2, 77, 1), rateText(2, 28, 0), rateText(0, 0, 1)]).toEqual(["2.6%", "7%", "—"]);
});

test("a group has its own runs, and those that cannot be listed by why", () => {
  const run = (id: string, employee_id: string, reason: string) => ({ id, employee_id, reason, status: "failed", issue_identifier: null, issue_title: null });
  const runs = {
    runs: [run("1", "codex", "resume"), run("2", "claude", "resume"), run("3", "codex", "timeout")],
    hidden: [
      { employee_id: "codex", reason: "resume", cause: "limit", run_count: 2 },
      { employee_id: "codex", reason: "timeout", cause: "private_chat", run_count: 1 },
      { employee_id: "claude", reason: "resume", cause: "limit", run_count: 4 },
    ],
  };
  expect(runsOf(runs, { kind: "reason", key: "resume" }).map(({ id }) => id)).toEqual(["1", "2"]);
  expect(runsOf(runs, { kind: "employee", key: "codex", name: "codex" }).map(({ id }) => id)).toEqual(["1", "3"]);
  expect(hiddenOf(runs, { kind: "reason", key: "resume" })).toEqual([{ cause: "limit", count: 6 }]);
  expect(hiddenOf(runs, { kind: "employee", key: "codex", name: "codex" })).toEqual([{ cause: "private_chat", count: 1 }, { cause: "limit", count: 2 }]);
});

test("the colour of the first reason is the one Chromium mixes", () => {
  expect(blendInto("#dc2626", "#fdfdf8", 0.48)).toBe("#f9a196");
  expect(blendInto("#dc2626", "#fdfdf8", 1)).toBe("#dc2626");
});
