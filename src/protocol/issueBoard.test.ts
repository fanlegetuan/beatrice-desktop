/** The board of issues: its columns, where a dragged card goes, and whose runs show on it. */
import { expect, test } from "nsh/test";
import { groupDefaults } from "../features/team/IssueBoard";
import { positionAt, resolveDrop } from "../features/team/issueDrop";
import { boardStatuses, changeListedIssue, workflowWithout } from "../features/team/issueListActions";
import { assigneePatch } from "../features/team/issuePeople";
import { buildIssueGroups } from "../features/team/issueViewsModel";
import { activeSpaceId, connectionMode, credentials } from "../state/appStore";
import { indexRuns } from "../state/spaceRuns";
import { spaceStatuses, spaceWorkflows } from "../state/teamSpaceSettingsStore";
import { myIssues, resetTeamDomainState, spaceIssues, spaceProjects } from "../state/teamStore";
import { resolveActorName } from "../team/spaceCatalog";
import type { TeamIssueRunItem, TeamIssueSummary, TeamStatusEntry, TeamWorkflowItem } from "../transport/types";

const issue = (id: string, more: Partial<TeamIssueSummary> = {}): TeamIssueSummary => ({ id, space_id: "sp-1", identifier: id.toUpperCase(), title: id, status_key: "todo", status_name: "待办", status_category: "unstarted", priority: "medium", assignee_name: "Unassigned", updated_at: "2026-12-24T00:00:00Z", position: 0, ...more });
const status = (key: string, name: string, category: string): TeamStatusEntry => ({ id: `st-${key}`, key, name, category, is_system: true }) as TeamStatusEntry;
const STATUSES = [status("backlog", "Backlog", "unstarted"), status("todo", "Todo", "unstarted"), status("in_progress", "In Progress", "started"), { ...status("qa", "qa", "started"), is_system: false }, status("done", "Done", "done")];
const flow = (id: string, keys: string[], more: Partial<TeamWorkflowItem> = {}): TeamWorkflowItem => ({ id, space_id: "sp-1", name: id, description: "", steps: keys.map((status_key) => ({ status_key })), ...more });

test("the columns are those of the default workflow; another status has one only while an issue is in it", () => {
  spaceStatuses.set(STATUSES);
  spaceWorkflows.set([flow("研发", ["todo", "qa", "done"]), flow("default", ["backlog", "todo", "in_progress", "done"], { is_default: true })]);
  const groups = (issues: TeamIssueSummary[], onlyFilled = false) =>
    buildIssueGroups(issues, "status", { statuses: spaceStatuses(), columns: boardStatuses(), onlyFilled, projectTitle: String, actorName: () => "", labels: { noAssignee: "", noProject: "" } }).map((group) => [group.key, group.issues.length]);
  expect(groups([issue("a")])).toEqual([["backlog", 0], ["todo", 1], ["in_progress", 0], ["done", 0]]);
  expect(groups([issue("a", { status_key: "qa", status_name: "qa" })])).toEqual([["backlog", 0], ["todo", 0], ["in_progress", 0], ["done", 0], ["qa", 1]]);
  expect(groups([issue("a")], true)).toEqual([["todo", 1]]);
  spaceWorkflows.set([]);
  expect(boardStatuses().map((one) => one.key)).toEqual(["backlog", "todo", "in_progress", "qa", "done"]);
});

test("a card goes between the two it is let go at; sorted otherwise it only changes its column", () => {
  const cards = [issue("a", { position: 1 }), issue("b", { position: 2 }), issue("c", { position: 3 })];
  expect([positionAt(cards, 0), positionAt(cards, 1), positionAt(cards, 3), positionAt([], 0)]).toEqual([0, 1.5, 4, 0]);
  const todo = { key: "todo", statusKey: "todo", issues: cards };
  const hand = { grouping: "status" as const, byHand: true };
  expect(resolveDrop(cards[0]!, todo, 2, hand)).toEqual({ kind: "change", patch: { position: 2.5 } });
  expect(resolveDrop(cards[0]!, todo, 1, hand)).toEqual({ kind: "nothing" });
  expect(resolveDrop(cards[2]!, todo, 0, hand)).toEqual({ kind: "change", patch: { position: 0 } });
  const other = issue("x", { status_key: "in_progress" });
  expect(resolveDrop(other, todo, null, hand)).toEqual({ kind: "change", patch: { status: "todo", position: 4 } });
  const sorted = { grouping: "status" as const, byHand: false };
  expect(resolveDrop(other, todo, 2, sorted)).toEqual({ kind: "change", patch: { status: "todo", position: 0 } });
  expect(resolveDrop(cards[0]!, todo, 3, sorted)).toEqual({ kind: "sorted" });
  expect(resolveDrop(other, todo, 0, { ...hand, refusedBy: () => "研发" })).toEqual({ kind: "refused", workflow: "研发" });
});

test("in groups of people or projects a card takes over whose it is", () => {
  const people = { key: "employee:e-1", issues: [] };
  expect(resolveDrop(issue("a"), people, null, { grouping: "assignee", byHand: false })).toEqual({ kind: "change", patch: { assignee_type: "employee", assignee_id: "e-1" } });
  expect(resolveDrop(issue("a", { assignee_type: "employee", assignee_id: "e-1" }), people, null, { grouping: "assignee", byHand: false })).toEqual({ kind: "nothing" });
  expect(resolveDrop(issue("a", { project_id: "p-1" }), { key: "none", issues: [] }, null, { grouping: "project", byHand: false })).toEqual({ kind: "change", patch: { project_id: null } });
  expect([assigneePatch("none"), assigneePatch("squad:s-1")]).toEqual([{ assignee_type: null, assignee_id: null }, { assignee_type: "squad", assignee_id: "s-1" }]);
  expect([groupDefaults({ key: "todo", statusKey: "todo" }, "status"), groupDefaults({ key: "member:u-1" }, "assignee"), groupDefaults({ key: "none" }, "project")]).toEqual([{ status: "todo" }, { assignee: { type: "member", id: "u-1" } }, { projectId: null }]);
});

test("an issue shows who works on it, or the run it failed with last", () => {
  const run = (id: string, issue_id: string, state: string, started_at: string): TeamIssueRunItem => ({ id, issue_id, employee_id: "e-1", employee_name: "乙", status: state, started_at });
  const index = indexRuns([run("1", "a", "running", "2026-12-24T03:00:00Z"), run("2", "a", "failed", "2026-12-24T02:00:00Z"), run("3", "b", "failed", "2026-12-24T02:00:00Z"), run("4", "b", "completed", "2026-12-24T01:00:00Z"), run("5", "c", "completed", "2026-12-24T03:00:00Z"), run("6", "c", "failed", "2026-12-24T01:00:00Z")]);
  expect([index.get("a")!.working.length, index.get("a")!.failed, index.get("b")!.failed?.id, index.has("c")]).toEqual([1, null, "3", false]);
});

test("someone who is not known is not called unassigned", () => {
  expect([resolveActorName("sp-none", "employee", "e-9", "Unassigned"), resolveActorName("sp-none", "member", null, "Unassigned")]).toEqual(["e-9", "Unassigned"]);
});

test("a card let go in another column is saved with its place, and goes back if that fails", async () => {
  resetTeamDomainState();
  spaceStatuses.set(STATUSES);
  spaceProjects.set([]);
  activeSpaceId.set("sp-1");
  connectionMode.set("real");
  credentials.set({ controlPlaneUrl: "https://cp.test.local", userId: "u-1" } as never);
  const row = issue("a");
  spaceIssues.set([row]);
  myIssues.set([row]);
  const sent: unknown[] = [];
  let fails = false;
  const before = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return fails
      ? new Response(JSON.stringify({ detail: { message: "no" } }), { status: 500, headers: { "Content-Type": "application/json" } })
      : new Response(JSON.stringify({ id: "a", space_id: "sp-1", identifier: "A", title: "a", status: "done", status_name: "Done", position: 7, updated_at: "2026-12-24T01:00:00Z" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    expect(await changeListedIssue(row, { status: "done", position: 4 })).toBe(true);
    expect(sent).toEqual([{ status: "done", position: 4 }]);
    expect([spaceIssues()[0]!.status_key, myIssues()[0]!.status_key, spaceIssues()[0]!.position]).toEqual(["done", "done", 7]);
    fails = true;
    expect(await changeListedIssue(spaceIssues()[0]!, { priority: "urgent" })).toBe(false);
    expect(spaceIssues()[0]!.priority).not.toBe("urgent");
  } finally {
    globalThis.fetch = before;
    connectionMode.set("demo");
    credentials.set(null);
    resetTeamDomainState();
  }
});

test("a workflow of a project's own refuses statuses it does not have", () => {
  spaceStatuses.set(STATUSES);
  spaceWorkflows.set([flow("研发", ["todo", "qa", "done"]), flow("default", ["todo", "done"], { is_default: true })]);
  spaceProjects.set([{ id: "p-1", workflow_id: "研发" } as never]);
  expect([workflowWithout({ project_id: "p-1" }, "in_progress"), workflowWithout({ project_id: "p-1" }, "qa"), workflowWithout({}, "in_progress")]).toEqual(["研发", null, null]);
});
