/** `issueEvents.ts`: a change of one issue goes into the lists as reading them again would have it, without that. */
import { expect, test } from "nsh/test";
import { applyIssueEvents, keepSame } from "../state/team/issueEvents";
import { myIssues, spaceIssues } from "../state/team/teamDomainSignals";
import { issueOfRow } from "../transport/team/issuesApi";

const row = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, title: id, status: "todo", status_name: "Todo", status_category: "unstarted", assignee_type: "member", assignee_id: "u1", assignee_name: "Ann", position: 1, revision: 1, created_at: `2026-01-0${id.length}T00:00:00Z`, archived_at: null, ...more });
const seed = (...rows: Array<Record<string, unknown>>): void => {
  const list = rows.map((one) => ({ ...issueOfRow(one, "sp"), child_progress: { total: 0, done: 0 } }));
  spaceIssues.set(list);
  myIssues.set(list);
};
const apply = (type: string, payload: Record<string, unknown>, loading = false) => applyIssueEvents("sp", [{ type, payload }], { scope: "assigned", loading });
const shown = () => spaceIssues().map((issue) => issue.title);

test("a change is put in place, once, and leaves the other rows as they are", () => {
  seed(row("a"), row("bb", { position: 2 }), row("ccc", { position: 3 }));
  const [first] = spaceIssues();
  expect(apply("issue:updated", { issue: row("bb", { position: 2, title: "new", revision: 2 }), changes: ["title"] })).toBe("none");
  expect(shown()).toEqual(["a", "new", "ccc"]);
  expect(spaceIssues()[0]).toBe(first);
  const before = spaceIssues();
  // The same again, or one that comes late.
  apply("issue:updated", { issue: row("bb", { position: 2, title: "old", revision: 2 }), changes: ["title"] });
  expect(spaceIssues()).toBe(before);
  apply("issue:updated", { issue: row("ccc", { position: 0, revision: 2 }), changes: ["position"] });
  expect(shown()).toEqual(["ccc", "a", "new"]);
  expect(myIssues().map((issue) => issue.id)).toEqual(["ccc", "a", "bb"]);
});

test("new, archived and deleted ones, and how many sub-issues are done", () => {
  seed(row("a"));
  expect(apply("issue:created", { issue: row("bb", { parent_id: "a", position: 2 }) })).toBe("mine");
  expect(spaceIssues()[0]!.child_progress).toEqual({ total: 1, done: 0 });
  apply("issue:updated", { issue: row("bb", { parent_id: "a", position: 2, status: "done", status_category: "done", revision: 2 }), changes: ["status"] });
  expect(spaceIssues()[0]!.child_progress).toEqual({ total: 1, done: 1 });
  apply("issue:deleted", { issue_id: "bb" });
  expect(spaceIssues()[0]!.child_progress).toEqual({ total: 0, done: 0 });
  apply("issue:updated", { issue: row("a", { archived_at: "2026-02-01T00:00:00Z", revision: 2 }), changes: ["archived_at"] });
  expect(shown()).toEqual([]);
});

test("the lists are read again where the event does not tell", () => {
  seed(row("a"));
  expect(apply("issue:updated", { issue: row("a", { assignee_id: "u2", revision: 2 }), changes: ["assignee_id"] })).toBe("mine");
  expect(apply("issue:updated", { issue: row("unknown", { revision: 2 }), changes: ["title"] })).toBe("all");
  expect(apply("issue:updated", { issue: { id: "a" } })).toBe("all");
  expect(apply("issue:deleted", { issue_id: "unknown" })).toBe("all");
  expect(apply("issue:updated", { issue: row("a", { title: "x", revision: 9 }) }, true)).toBe("all");
});

test("a list that was read again keeps the rows that are the same", () => {
  const before = [{ id: "1", of: { some: [1, 2] } }, { id: "2", of: { some: [] } }];
  expect(keepSame(before, JSON.parse(JSON.stringify(before)) as typeof before)).toBe(before);
  const next = keepSame(before, [{ id: "2", of: { some: [3] } }, { id: "1", of: { some: [1, 2] } }]);
  expect(next[1]).toBe(before[0]);
  expect(next[0]!.of.some).toEqual([3]);
});
