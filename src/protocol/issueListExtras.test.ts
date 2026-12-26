/** Lists of issues: going through them in a preview, what cards show beside their fields, the filter by date and by custom property. */
import { expect, test } from "nsh/test";
import { sourceCommentEditor } from "../features/team/commentEditors";
import { groupDefaults } from "../features/team/IssueBoard";
import { resolveDrop } from "../features/team/issueDrop";
import { NO_PROPERTY_VALUE, type PropertyFilters } from "../features/team/issuePropertyViews";
import { DEFAULT_ISSUE_VIEW_CONFIG, buildIssueGroups, countActiveIssueFilters, filterIssuesForView, groupingProperty, normalizeIssueViewConfig, toWireSavedViewConfig, type BoardGrouping, type IssueSortField } from "../features/team/issueViewsModel";
import { dayOf } from "../features/team/runHistoryModel";
import { lastDays } from "../features/team/IssueDateFilterMenu";
import { awaitsReplyFrom, describeTrigger, waitingText, type ConditionNames } from "../features/team/wakeupText";
import { setAppLocale } from "../i18n";
import { placeIn } from "../state/issuePeekStore";
import { myIssuesActiveScope } from "../state/myIssuesScope";
import { openTeamPage } from "../state/teamPlaces";
import { fetchSpaceIssues } from "../transport/team/issuesApi";
import { fetchWakeupCues, type WakeupPreview } from "../transport/team/wakeupCuesApi";
import type { SpaceCustomProperty } from "../transport/teamP1Client";
import type { AwbSessionCredentials, TeamIssueSummary } from "../transport/types";

const issue = (id: string, more: Partial<TeamIssueSummary> = {}): TeamIssueSummary => ({ id, space_id: "s", identifier: id.toUpperCase(), title: id, status_name: "Todo", status_key: "todo", priority: "none", assignee_name: "", updated_at: "2026-12-20T10:00:00Z", ...more });
const CREDS = { controlPlaneUrl: "https://cp.test", accessToken: "t", refreshToken: "r", userId: "u1", displayName: "Me" } as unknown as AwbSessionCredentials;

async function answered<T>(answers: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url: string }) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const found = Object.entries(answers).find(([path]) => url.split("?")[0]!.endsWith(path));
    return new Response(JSON.stringify({ result: found?.[1] ?? null }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    return await work();
  } finally {
    globalThis.fetch = before;
  }
}

test("a preview goes up and down in its column, and to the same row of the next one that has issues", () => {
  const columns = [["a", "b", "c"], [], ["d"], ["e", "f"]];
  expect(placeIn(columns, "b")).toEqual({ at: 2, of: 3, previous: "a", next: "c", left: null, right: "d" });
  expect(placeIn(columns, "d")).toEqual({ at: 1, of: 1, previous: null, next: null, left: "a", right: "e" });
  expect(placeIn(columns, "f")?.left).toBe("d");
  expect(placeIn(columns, "gone")).toBe(null);
});

test("issues are found by the days they were created or changed on, both ends included", () => {
  const issues = [issue("old", { created_at: "2026-12-01T12:00:00Z" }), issue("mid", { created_at: "2026-12-10T12:00:00Z" }), issue("new", { created_at: "2026-12-20T12:00:00Z", updated_at: "2026-12-01T12:00:00Z" })];
  const ids = (date: { field: "created" | "updated"; from?: string; to?: string }) => filterIssuesForView(issues, { ...DEFAULT_ISSUE_VIEW_CONFIG, sort: "title", filters: { date } }).visible.map((one) => one.id);
  const day = dayOf(Date.parse("2026-12-10T12:00:00Z"));
  expect(ids({ field: "created", from: day, to: day })).toEqual(["mid"]);
  expect(ids({ field: "created", from: day })).toEqual(["mid", "new"]);
  expect(ids({ field: "updated", to: day })).toEqual(["new"]);
  // Which of the two is asked for says nothing yet.
  expect(ids({ field: "updated" }).length).toBe(3);
  expect(countActiveIssueFilters({ date: { field: "updated" } })).toBe(0);
  const now = new Date(2026, 11, 24, 9).getTime();
  expect(lastDays(1, now)).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  expect(lastDays(7, now).from).toBe("2026-12-18");
});

const property = (id: string, type: SpaceCustomProperty["type"], ...options: string[]): SpaceCustomProperty => ({ id, name: id, type, config: { options: options.map((option) => ({ id: option, name: option.toUpperCase() })) } });
const having = (id: string, properties: Record<string, unknown>): TeamIssueSummary => issue(id, { properties });

test("custom properties are compared as the server does; several values of one are any of them, several properties are all of them", () => {
  const issues = [having("a", { size: "s", area: ["x", "y"], n: 5, day: "2026-12-10", note: "Fix the Login", ok: true }), having("b", { size: "m", n: 12 }), having("c", {})];
  const ids = (filter: PropertyFilters) => filterIssuesForView(issues, { ...DEFAULT_ISSUE_VIEW_CONFIG, sort: "title", filters: { property: filter } }).visible.map((one) => one.id);
  expect(ids({ size: ["s", "m"] })).toEqual(["a", "b"]);
  expect(ids({ size: ["s"], area: ["y"] })).toEqual(["a"]);
  expect(ids({ size: ["m"], area: ["y"] })).toEqual([]);
  expect(ids({ size: [NO_PROPERTY_VALUE] })).toEqual(["c"]);
  expect(ids({ n: [{ op: "gt", value: "5" }] })).toEqual(["b"]);
  expect(ids({ n: [{ op: "lte", value: "12" }, NO_PROPERTY_VALUE] })).toEqual(["a", "b", "c"]);
  expect(ids({ n: ["5.0"] })).toEqual(["a"]);
  expect(ids({ note: [{ op: "contains", value: "login" }] })).toEqual(["a"]);
  expect([ids({ day: [{ op: "before", value: "2026-12-10" }] }), ids({ day: [{ op: "after", value: "2026-12-09" }] })]).toEqual([[], ["a"]]);
  expect(ids({ ok: ["true"] })).toEqual(["a"]);
});

test("issues are sorted by a custom property, those without a value last either way", () => {
  const issues = [having("a", {}), having("b", { n: 10, size: "l" }), having("c", { n: 9, size: "s" })];
  const customProperties = [property("n", "number"), property("size", "select", "s", "m", "l")];
  const ids = (sort: IssueSortField, direction: "asc" | "desc") => filterIssuesForView(issues, { ...DEFAULT_ISSUE_VIEW_CONFIG, sort, direction }, { customProperties }).visible.map((one) => one.id);
  expect([ids("property:n", "asc"), ids("property:n", "desc"), ids("property:size", "asc")]).toEqual([["c", "b", "a"], ["b", "c", "a"], ["c", "b", "a"]]);
  const dated = [issue("x"), issue("y", { due_date: "2026-12-02" }), issue("z", { due_date: "2026-12-01" })];
  expect(filterIssuesForView(dated, { ...DEFAULT_ISSUE_VIEW_CONFIG, sort: "due_date", direction: "desc" }).visible.map((one) => one.id)).toEqual(["y", "z", "x"]);
});

test("a property with choices makes groups, empty ones too; letting an issue go over one gives it that choice", () => {
  const size = property("size", "select", "s", "m");
  const issues = [having("a", { size: "m" }), having("b", { size: "gone" })];
  const groups = (grouping: BoardGrouping, by?: SpaceCustomProperty) => buildIssueGroups(issues, grouping, { statuses: [], property: by, noValue: "none of it", projectTitle: String, actorName: () => "", labels: { noAssignee: "", noProject: "" } });
  expect(groups("property:size", size).map((group) => [group.key, group.label, group.issues.map((one) => one.id)])).toEqual([["s", "S", []], ["m", "M", ["a"]], ["none", "none of it", ["b"]]]);
  // One that is gone or cannot make groups: by status.
  expect(groups("property:size").some((group) => group.statusKey === "todo")).toBe(true);
  expect([groupingProperty("property:size", [size])?.id, groupingProperty("property:size", [{ ...size, archived: true }]), groupingProperty("property:ok", [property("ok", "checkbox")]), groupingProperty("property:ok", [property("ok", "checkbox")], true)?.id]).toEqual(["size", undefined, undefined, "ok"]);
  const [small, , nothing] = groups("property:size", size);
  const how = { grouping: "property:size" as const, byHand: false };
  expect(resolveDrop(issues[0]!, small!, null, how)).toEqual({ kind: "change", patch: { properties: { size: "s" } } });
  expect(resolveDrop(issues[0]!, nothing!, null, how)).toEqual({ kind: "change", patch: { properties: { size: null } } });
  expect(resolveDrop(issues[1]!, nothing!, null, how)).toEqual({ kind: "nothing" });
  expect(groupDefaults(small!, "property:size")).toEqual({ properties: { size: "s" } });
});

test("views saved on the server keep all they say about custom properties", () => {
  const saved = {
    filters: { property: { size: ["opt-1", NO_PROPERTY_VALUE], n: [{ op: "gte", value: "3" }] }, date: { field: "updated", from: "2026-12-01" } },
    card: { pullRequests: true },
    card_property_ids: ["size"],
    columns: ["title", "property:size", "creator", "pull_requests"],
    grouping: "property:size",
    table_grouping: "property:ok",
    sort: "property:n",
  };
  const config = normalizeIssueViewConfig(saved);
  expect(config.card.pullRequests).toBe(true);
  const { filters, columns, grouping, table_grouping, sort, card_property_ids } = toWireSavedViewConfig(config);
  expect({ filters, columns, grouping, table_grouping, sort, card_property_ids }).toEqual({ filters: saved.filters, columns: saved.columns, grouping: saved.grouping, table_grouping: saved.table_grouping, sort: saved.sort, card_property_ids: saved.card_property_ids });
  expect(countActiveIssueFilters(config.filters)).toBe(3);
  // As earlier versions of this client kept them.
  expect(normalizeIssueViewConfig({ filters: { date: "overdue", property: ["size:opt-1", "tier"] } }).filters).toEqual({ property: { size: ["opt-1"] } });
});

test("lists carry custom properties and merge requests", async () => {
  const request = { id: "p1", number: 7, state: "merged", title: "Fix", html_url: "https://git.test/a/b/-/merge_requests/7", repo: "a/b" };
  const rows = await answered({ "/spaces/s/issues": { issues: [{ id: "i1", status: "todo", properties: { size: "opt-1" }, merge_requests: [request], merge_request_count: 4, merge_requests_span_repos: true }, { id: "i2", status: "todo", merge_requests: [], merge_request_count: 0 }], total: 2 } }, () => fetchSpaceIssues(CREDS, "s"));
  expect(rows[0]!.properties).toEqual({ size: "opt-1" });
  expect(rows[0]!.merge_requests).toEqual([request as never]);
  expect([rows[0]!.merge_request_count, rows[0]!.merge_requests_span_repos]).toEqual([4, true]);
  expect(rows[1]!.merge_requests).toBe(undefined);
});

const NAMES: ConditionNames = { actor: (_type, id) => (id === "u2" ? "Bob" : undefined), status: (key) => (key === "done" ? "已完成" : undefined), label: () => undefined, property: () => undefined };
const rule = (more: Partial<WakeupPreview>): WakeupPreview => ({ id: "w", employee_name: "Eve", kind: "event", ...more });

test("a card says what its issue waits for", async () => {
  setAppLocale("zh-CN");
  expect(waitingText(rule({ condition: { type: "issue_field", field: "status", value: "done" } }), NAMES)).toBe("等状态变为已完成");
  expect(waitingText(rule({ condition: { type: "children_done", stage: 2 } }), NAMES)).toBe("等第 2 阶段完成");
  expect(waitingText(rule({ event_types: ["comment.created"], filter_actor_type: "member", filter_actor_id: "u2" }), NAMES)).toBe("等 Bob 回复");
  expect(waitingText(rule({ event_types: ["task.completed", "task.failed"] }), NAMES)).toBe("等运行结束");
  expect(describeTrigger(rule({ kind: "every", interval_seconds: 7200 }), NAMES)).toBe("每 2 小时唤醒");
  expect(describeTrigger(rule({ event_types: ["comment.created", "reaction.added"] }), NAMES)).toBe("当此任务有新评论时 （另有 1 种）");
  const reply = rule({ event_types: ["comment.created"], filter_actor_type: "member", filter_actor_id: "u1" });
  expect([awaitsReplyFrom(reply, "u1"), awaitsReplyFrom(reply, "u2"), awaitsReplyFrom(rule({ event_types: ["comment.created"] }), "u1")]).toEqual([true, false, false]);

  const cues = await answered({ "/wakeup-summaries": { i1: { active_count: 5, event_count: 1, previews: [reply] }, i2: { active_count: 0, previews: [] } }, "/wakeups/paused": [{ issue_id: "i3", id: "w3" }] }, () => fetchWakeupCues(CREDS, "s"));
  expect(Object.keys(cues.waiting)).toEqual(["i1"]);
  expect(cues.waiting.i1!.count).toBe(5);
  expect(cues.paused.has("i3")).toBe(true);
});

test("a text edited as it is written stays as it is around what is put in at the caret", () => {
  const editor = sourceCommentEditor();
  let changes = 0;
  editor.onChange(() => (changes += 1));
  editor.setContent("<b>x</b>\nask \nend");
  editor.input.select(13, 13);
  expect(editor.before()).toBe("ask ");
  editor.input.type("<b>x</b>\nask @ev\nend");
  expect(editor.before()).toBe("ask @ev");
  editor.replaceBefore(3, "[@Eve](mention://employee/e1) ");
  expect(editor.getMarkdown()).toBe("<b>x</b>\nask [@Eve](mention://employee/e1) \nend");
  expect(editor.before()).toBe("ask [@Eve](mention://employee/e1) ");
  editor.input.select(0, 3);
  expect(editor.before()).toBe(null);
  editor.insert("<i>");
  expect(editor.getMarkdown().startsWith("<i>x</b>")).toBe(true);
  expect(changes).toBe(4);
});

test("My issues begins with those assigned to me whenever it is gone to", () => {
  myIssuesActiveScope.set("created");
  openTeamPage("issues");
  expect(myIssuesActiveScope()).toBe("created");
  openTeamPage("my-issues");
  expect(myIssuesActiveScope()).toBe("assigned");
});
