/** Filters of issue lists that only the server can answer: archived ones, those followed, those not read yet. */
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { DEFAULT_ISSUE_VIEW_CONFIG, filterIssuesForView, fitsSearch, type IssueFilterFacts, type IssueViewFilters } from "../features/team/issueViewsModel";
import { activeSpaceId, connectionMode, credentials } from "../state/appStore";
import { keepAskedIssues, subscribedIssueIds, unreadIssueIds } from "../state/askedIssues";
import type { MyIssuesScope } from "../state/myIssuesScope";
import { archivedIssues, changeIssueRows, issueListTurn, removeIssueRows, spaceIssues, subscriptionTurn, withArchived } from "../state/teamStore";
import { fetchArchivedIssues } from "../transport/team/issuesApi";
import type { AwbSessionCredentials, TeamIssueSummary } from "../transport/types";

const issue = (id: string, more: Partial<TeamIssueSummary> = {}): TeamIssueSummary => ({ id, space_id: "s", identifier: id.toUpperCase(), title: id, status_name: "Todo", status_key: "todo", priority: "none", assignee_name: "", updated_at: "2026-12-20T10:00:00Z", ...more });
const CREDS = { controlPlaneUrl: "https://cp.test", accessToken: "t", refreshToken: "r", userId: "u1", displayName: "Me" } as unknown as AwbSessionCredentials;

async function until(what: () => boolean): Promise<void> {
  for (let turn = 0; turn < 200 && !what(); turn += 1) await new Promise((done) => setTimeout(done, 5));
  expect(what()).toBe(true);
}

test("the server is asked while the filters are on, and again after each change", async () => {
  const asked: string[] = [];
  let broken = false;
  let followed = ["a", "z"];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url: string }) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.slice(url.indexOf("/team/v1"));
    asked.push(path);
    if (broken) return new Response(JSON.stringify({ error: { message: "down" } }), { status: 500, headers: { "Content-Type": "application/json" } });
    const ids = path.includes("archived=only") ? ["z"] : path.includes("subscribed=true") ? followed : ["b"];
    const issues = ids.map((id) => ({ id, identifier: `S-${id}`, title: id, status: "done", archived_at: id === "z" ? "2026-12-01T00:00:00Z" : null }));
    return new Response(JSON.stringify({ result: { issues, total: issues.length } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const ask = signal<{ filters: IssueViewFilters; scope?: MyIssuesScope }>({ filters: {} });
  const [mode, space, creds] = [connectionMode(), activeSpaceId(), credentials()];
  try {
    connectionMode.set("real");
    credentials.set(CREDS);
    activeSpaceId.set("s");
    const kept = keepAskedIssues(ask);
    await until(() => kept.state() === "ready");
    expect(asked).toEqual([]);

    ask.set({ filters: { archived: true, subscribed: true, read_state: ["unread"] } });
    await until(() => archivedIssues().length === 1 && subscribedIssueIds() !== undefined && unreadIssueIds() !== undefined);
    expect([...asked].sort()).toEqual([
      "/team/v1/spaces/s/issues?archived=only&sort=updated_at&direction=desc&limit=500",
      "/team/v1/spaces/s/issues?read_state=unread&archived=include&limit=500",
      "/team/v1/spaces/s/issues?subscribed=true&archived=include&limit=500",
    ]);
    expect(archivedIssues()[0]!.archived_at).toBe("2026-12-01T00:00:00Z");
    expect([...unreadIssueIds()!]).toEqual(["b"]);

    // Following an issue asks only for those followed.
    asked.length = 0;
    followed = ["a"];
    subscriptionTurn.update((turn) => turn + 1);
    await until(() => subscribedIssueIds()?.size === 1);
    expect(asked.length).toBe(1);

    // My issues has archived ones of its own.
    asked.length = 0;
    ask.set({ filters: { archived: true }, scope: "assigned" });
    await until(() => asked.length === 1 && archivedIssues().length === 1);
    expect(asked[0]).toBe("/team/v1/spaces/s/my-issues?scope=assigned&archived=only&sort=updated_at&direction=desc&limit=500");
    expect(subscribedIssueIds()).toBe(undefined);

    // What is known stays when asking again fails; what is not known is said.
    broken = true;
    issueListTurn.update((turn) => turn + 1);
    await until(() => asked.length === 2);
    await new Promise((done) => setTimeout(done, 20));
    expect(archivedIssues().length).toBe(1);
    expect(kept.state()).toBe("ready");
    ask.set({ filters: { subscribed: true } });
    await until(() => kept.state() === "failed");
    broken = false;
    kept.retry();
    await until(() => kept.state() === "ready" && subscribedIssueIds() !== undefined);
  } finally {
    ask.set({ filters: {} });
    globalThis.fetch = before;
    connectionMode.set(mode);
    credentials.set(creds);
    activeSpaceId.set(space);
  }
});

test("of archived issues only the changes are read again, and all when some are gone", async () => {
  const at = (n: number): string => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
  let rows = Array.from({ length: 1200 }, (_, n) => ({ id: `i${n}`, title: `t${n}`, updated_at: at(n) })).reverse();
  const asked: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url: string }) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    asked.push(`${url.searchParams.get("scope") ?? ""}${offset}`);
    return new Response(JSON.stringify({ result: { issues: rows.slice(offset, offset + 500), total: rows.length } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const first = await fetchArchivedIssues(CREDS, "s", undefined, []);
    expect([first.length, asked]).toEqual([1200, ["0", "500", "1000"]]);

    asked.length = 0;
    rows = [{ id: "new", title: "new", updated_at: at(5000) }, { ...rows[900]!, title: "changed", updated_at: at(4000) }, ...rows.filter((_, n) => n !== 900)];
    const second = await fetchArchivedIssues(CREDS, "s", undefined, first);
    expect([second.length, asked]).toEqual([1201, ["0"]]);
    expect(second.slice(0, 2).map((row) => row.title)).toEqual(["new", "changed"]);
    expect(new Set(second.map((row) => row.id)).size).toBe(1201);

    asked.length = 0;
    rows = rows.slice(0, -1);
    expect((await fetchArchivedIssues(CREDS, "s", "assigned", second)).length).toBe(1200);
    expect(asked).toEqual(["assigned0", "assigned500", "assigned1000"]);
  } finally {
    globalThis.fetch = before;
  }
});

test("an issue that is archived stays known, one that is deleted does not", () => {
  spaceIssues.set([issue("a"), issue("b")]);
  archivedIssues.set([issue("z", { archived_at: "2026-12-01" })]);
  changeIssueRows((row) => (row.id === "a" ? { ...row, archived_at: "2026-12-24" } : row));
  changeIssueRows((row) => (row.id === "z" ? { ...row, title: "Z" } : row));
  expect(archivedIssues().map((row) => [row.id, row.title])).toEqual([["z", "Z"], ["a", "a"]]);
  expect(withArchived(spaceIssues()).map((row) => row.id)).toEqual(["a", "b", "z"]);
  // The list is read again and has it no more.
  spaceIssues.set([issue("b")]);
  expect(withArchived(spaceIssues()).map((row) => row.id)).toEqual(["b", "z", "a"]);
  removeIssueRows(new Set(["a", "b"]));
  expect(withArchived(spaceIssues()).map((row) => row.id)).toEqual(["z"]);
  spaceIssues.set([]);
  archivedIssues.set([]);
});

test("issues are filtered by what the server said, and by nothing until it did", () => {
  const issues = [issue("a"), issue("b"), issue("c", { creator_type: "employee", creator_id: "e1", requester_id: "u1" }), issue("d", { creator_type: "member", creator_id: "u2" })];
  const ids = (filters: IssueViewFilters, facts: IssueFilterFacts = {}) => filterIssuesForView(issues, { ...DEFAULT_ISSUE_VIEW_CONFIG, sort: "title", filters }, facts).visible.map((one) => one.id);
  expect(ids({ subscribed: true })).toEqual(["a", "b", "c", "d"]);
  expect(ids({ subscribed: true }, { subscribedIssueIds: new Set(["b"]) })).toEqual(["b"]);
  expect(ids({ read_state: ["unread"] }, { unreadIssueIds: new Set(["a"]) })).toEqual(["a"]);
  expect(ids({ read_state: ["read"] }, { unreadIssueIds: new Set(["a"]) })).toEqual(["b", "c", "d"]);
  expect(ids({ read_state: ["read", "unread"] }, { unreadIssueIds: new Set(["a"]) }).length).toBe(4);
  // Whoever waits to begin is not idle, nor at work.
  const runs = { activeRunIssueIds: new Set(["a"]), busyIssueIds: new Set(["a", "b"]) };
  expect(ids({ idle: true }, runs)).toEqual(["c", "d"]);
  expect(ids({ working: true }, runs)).toEqual(["a"]);
  // One that a digital employee created for me is mine.
  expect(ids({}, { myScope: "created", viewerUserId: "u1" })).toEqual(["a", "b", "c"]);
});

test("the search finds every word in any order, and a number as a whole", () => {
  const one = { title: "Fix the login page", identifier: "BEA-112" };
  expect(fitsSearch(one, "page FIX")).toBe(true);
  expect(fitsSearch(one, "page gone")).toBe(false);
  for (const number of ["112", "#112", "bea-112"]) expect(fitsSearch(one, number)).toBe(true);
  expect(fitsSearch(one, "12")).toBe(false);
});
