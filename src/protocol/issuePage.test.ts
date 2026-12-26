/** The page of an issue: times, who is at work, what a run did, what happened in a row. */
import { expect, test } from "nsh/test";
import { setAppLocale } from "../i18n";
import { peopleAtWork } from "../features/team/IssueWorkingChip";
import { coalesceActivities } from "../features/team/issueActivityFormat";
import { runSteps, stepLine } from "../features/team/runSteps";
import { runElapsed, shortDuration, timeLabel } from "../features/team/teamTime";
import { blend, fade } from "../theme/blend";
import type { TeamRunMessageEntry } from "../transport/teamP2/issuesInboxApi";
import type { TeamIssueRunItem } from "../transport/types";

const run = (id: string, more: Partial<TeamIssueRunItem> = {}): TeamIssueRunItem => ({ id, issue_id: "i-1", employee_id: "e-1", employee_name: "前端开发", status: "running", started_at: "2026-12-24T02:00:00Z", ...more });

test("a time is told by how long ago it was today, by the day before that", () => {
  setAppLocale("zh-CN");
  const now = new Date(2026, 11, 24, 15, 0, 0).getTime();
  const ago = (ms: number) => timeLabel(new Date(now - ms).toISOString(), now);
  expect([ago(5_000), ago(27 * 60_000), ago(3 * 3_600_000)]).toEqual(["刚刚", "27 分钟前", "3 小时前"]);
  expect(ago(20 * 3_600_000)).toBe("12月23日 19:00");
  expect([shortDuration(8_400), shortDuration(79_000), shortDuration(3_720_000)]).toEqual(["8s", "1m 19s", "1h 2m"]);
  expect(runElapsed(run("r"), Date.parse("2026-12-24T02:00:08Z"))).toBe(8_000);
  expect(runElapsed(run("r", { completed_at: "2026-12-24T02:01:00Z" }), Date.parse("2026-12-24T09:00:00Z"))).toBe(60_000);
});

test("who has several runs is there once, those who work before those who wait", () => {
  const people = peopleAtWork([
    run("a", { status: "queued", employee_id: "e-2", employee_name: "乙" }),
    run("b", { status: "queued" }),
    run("c"),
    run("d", { status: "completed", employee_id: "e-3" }),
    run("e", { status: "deferred", employee_id: "e-4" }),
  ]);
  expect(people.map((person) => [person.name, person.working, person.run.id])).toEqual([["前端开发", true, "c"], ["乙", false, "a"]]);
});

test("a call and its result are one step; the team's own tools go by the name of what was called", () => {
  const message = (seq: number, type: string, more: Partial<TeamRunMessageEntry> = {}): TeamRunMessageEntry => ({ run_id: "r", seq, type, tool: null, call_id: null, content: null, input: null, output: null, ...more });
  const steps = runSteps([
    message(3, "tool_result", { call_id: "c1", output: "ok" }),
    message(1, "thinking", { content: "先看看\n再说" }),
    message(2, "tool_use", { call_id: "c1", tool: "mcp__beatrice_team__call_tool", input: { name: "issue_get", args: {} } }),
    message(4, "text", { content: "  " }),
    message(5, "text", { content: "改好了" }),
  ]);
  expect(steps.map((step) => [step.seq, step.kind, step.call?.output])).toEqual([[1, "thinking", undefined], [2, "tool", "ok"], [5, "text", undefined]]);
  expect(steps.map(stepLine)).toEqual(["先看看", "issue get", "改好了"]);
});

test("changes of the same thing by the same person within minutes are one, from the first to the last", () => {
  const changed = (id: string, minute: number, from: string, to: string, actor_id = "u") => ({ type: "activity" as const, id, action: "status_changed", actor_type: "member", actor_id, details: { from, to }, created_at: `2026-12-24T02:0${minute}:00Z` });
  const rows = coalesceActivities([changed("1", 0, "todo", "doing"), changed("2", 2, "doing", "review"), changed("3", 3, "review", "done", "v"), changed("4", 9, "review", "done")]);
  expect(rows.map(({ entry, count }) => [entry.id, count, entry.details?.from, entry.details?.to])).toEqual([["2", 2, "todo", "review"], ["3", 1, "review", "done"], ["4", 1, "review", "done"]]);
});

test("colours are mixed as the style sheets do", () => {
  expect([blend("#ff0000", "#0000ff", 0.75), blend("red", "#0000ff", 0.5), fade("#ff8800", 0.14), fade("#ff8800cc", 0.5)]).toEqual(["#bf0040", "red", "#ff880024", "#ff880080"]);
});
