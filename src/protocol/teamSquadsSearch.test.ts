/**
 * [INPUT]:  The team search, the lists of squads and skills and what is done with a squad, without an interface.
 * [OUTPUT]: What a search finds and in what order, what it offers before anything is typed, filters, and the calls to the server.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import "../utils/pinyinPreload";
import { expect, test } from "nsh/test";
import { stepIn } from "../components/ui/listKeys";
import { DEFAULT_SQUAD_LIST_VIEW, countValues, filterAndSortSkills, filterAndSortSquads, getSquadListView, skillProperties, squadViewBySpace, toggleFilter, DEFAULT_SKILL_LIST_VIEW } from "../features/team/orgPagesModel";
import { filterMembers, markParts, matchesRow, plainTitle, searchLocalIssues, searchLocalProjects, viewRank } from "../features/team/search/searchMatch";
import { teamSearchRows } from "../features/team/search/teamSearchRows";
import { squadFaces } from "../features/team/squads/SquadFace";
import { addToSquad, knownMembers, loadSquad, mayManageSquad, saveSquad } from "../features/team/squads/squadActions";
import { activeSpaceId, activeTeamNav, connectionMode, credentials } from "../state/appStore";
import { openNewEmployee, squadOfNewEmployee, closeEmployeePages } from "../state/employeePageStore";
import { setActivePersistenceOwner } from "../state/persistence";
import { openTeamThing } from "../state/teamPlaces";
import { recentTeamItems, rememberTeamItem, resetRecentTeamItems } from "../state/teamRecentStore";
import { selectedSquadId, spaceMembers } from "../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceProjects, spaceSquads } from "../state/teamStore";
import { createSpaceSquad, parseSquad } from "../transport/team/orgApi";
import type { AwbSessionCredentials, TeamEmployeeDetail, TeamIssueSummary, TeamProjectDetail, TeamSkillItem, TeamSpaceMember } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test",
  nodeUrl: "https://node.test",
  nodeId: "n-1",
  userId: "u-1",
  username: "me",
  displayName: "Me",
  nodeAccessToken: "t",
  nodeExpiresAt: Date.now() + 3_600_000,
};
type Call = { method: string; path: string; body: unknown };

async function withServer(answer: (method: string, path: string) => { status?: number; json: unknown }, run: () => Promise<void>): Promise<Call[]> {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(init.body) : undefined });
    const { status = 200, json } = answer(init?.method ?? "GET", path);
    return new Response(JSON.stringify(json), { status });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = real;
  }
  return calls;
}

const issue = (number: number, title: string, category = "unstarted", day = 1): TeamIssueSummary =>
  ({ id: `i-${number}`, space_id: "sp", identifier: `UX-${number}`, title, status_name: "", status_category: category, priority: "none", assignee_name: "", updated_at: `2026-12-0${day}T00:00:00Z` }) as TeamIssueSummary;
const RAW = {
  id: "sq-1", name: "Core", description: "All of it", instructions: "Be brief", collaboration_mode: "direct", avatar: "", leader_id: "e-1", leader_name: "Lead", creator_id: "u-1", creator_name: "Me",
  member_count: 4, member_preview: [{ member_type: "employee", member_id: "e-1", name: "Lead" }, { member_type: "member", member_id: "u-2", name: "Ann" }], archived_at: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
};

test("issues are found by number, title or all words, what is under way first and dropped ones last", () => {
  const issues = [issue(12, "Login page"), issue(3, "Fix login", "closed"), issue(4, "Fix the login of guests", "started"), issue(5, "login", "done"), issue(112, "Other")];
  expect(searchLocalIssues(issues, "login").map((found) => found.id)).toEqual(["i-5", "i-12", "i-4", "i-3"]);
  expect(searchLocalIssues(issues, "ux-12").map((found) => found.id)).toEqual(["i-12"]);
  expect(searchLocalIssues(issues, "12").map((found) => found.id)).toEqual(["i-12"]);
  expect(searchLocalIssues(issues, "guests fix").map((found) => found.id)).toEqual(["i-4"]);
  const project = (id: string, name: string, status: string) => ({ id, name, status }) as TeamProjectDetail;
  expect(searchLocalProjects([project("a", "Old site", "cancelled"), project("b", "New site", "in_progress")], "site").map((found) => found.id)).toEqual(["b", "a"]);
});

test("names match inside or by pinyin, other words from their start; titles show mentions as names", () => {
  expect(matchesRow("数字员工", ["agents"], "szyg")).toBe(true);
  expect(matchesRow("Squads", ["teams"], "eam")).toBe(false);
  expect(matchesRow("Squads", ["teams"], "tea")).toBe(true);
  expect([viewRank("All issues", "all issues", false), viewRank("All issues", "all", false), viewRank("All issues", "x", true), viewRank("All issues", "x", false)]).toEqual([4, 3, 1, 0]);
  expect(plainTitle("Ask [@Ann](mention://member/u-2) first")).toBe("Ask @Ann first");
  expect(markParts("Fix the Login", "login fix").map((part) => (part.hit ? `<${part.text}>` : part.text)).join("")).toBe("<Fix> the <Login>");
  const members = [{ user_id: "u-1", username: "ann", display_name: "Ann", role: "owner" }, { user_id: "u-2", username: "bot", display_name: "AI", role: "member", kind: "ai" }] as TeamSpaceMember[];
  expect(filterMembers(members, "成").map((member) => member.user_id)).toEqual(["u-1"]);
  expect(filterMembers(members, "own").map((member) => member.user_id)).toEqual(["u-1"]);
  expect([stepIn(-1, 1, 3), stepIn(-1, -1, 3), stepIn(2, 1, 3), stepIn(0, -1, 3), stepIn(0, 1, 0)]).toEqual([0, 2, 0, 2, -1]);
});

test("the search offers what was open last, then pages, commands, views and squads", async () => {
  connectionMode.set("demo");
  activeSpaceId.set("sp");
  // Nothing is kept without an account.
  setActivePersistenceOwner("cp.test::me");
  resetRecentTeamItems();
  spaceSquads.set([parseSquad(RAW)]);
  spaceProjects.set([{ id: "p-1", name: "New name", status: "in_progress" } as TeamProjectDetail]);
  await rememberTeamItem("sp", { type: "issue", id: "i-1", identifier: "UX-1", title: "One" });
  await rememberTeamItem("sp", { type: "project", id: "p-1", title: "Old name" });
  await rememberTeamItem("sp", { type: "project", id: "p-gone", title: "Gone" });
  await rememberTeamItem("sp", { type: "issue", id: "i-1", identifier: "UX-1", title: "One" });
  expect(recentTeamItems("sp").map((item) => item.id)).toEqual(["i-1", "p-gone", "p-1"]);
  expect(recentTeamItems("other")).toEqual([]);

  const answer = { query: "", result: { issues: [], projects: [] } };
  const start = teamSearchRows({ scope: null, query: "", answer } as never);
  expect(start.map((row) => row.key)).toEqual(["team-new-issue", "team-new-chat", "issue-i-1", "proj-p-1"]);
  expect(start.at(-1)!.label).toBe("New name");

  const commands = teamSearchRows({ scope: "commands", query: "", answer } as never);
  expect(commands.filter((row) => row.group === "pages").length).toBe(13);
  expect(commands.some((row) => row.key === "theme-dark")).toBe(true);
  // Words the server has not answered yet.
  const found = teamSearchRows({ scope: null, query: "core", answer } as never);
  expect(found.map((row) => row.key)).toEqual(["squad-sq-1"]);
  found[0]!.run();
  expect([selectedSquadId(), activeTeamNav()]).toEqual(["sq-1", "squads"]);
  expect(teamSearchRows({ scope: null, query: "views", answer } as never).filter((row) => row.group === "views").length).toBe(5);
  selectedSquadId.set(null);
  setActivePersistenceOwner(null);
});

test("squads are read, filtered and ordered; a view kept by an earlier version still works", () => {
  const core = parseSquad(RAW);
  expect([core.member_count, core.collaboration_mode, core.updated_at, core.member_ids.join()]).toEqual([4, "direct", "2026-12-02T00:00:00Z", "e-1,u-2"]);
  expect(squadFaces(core).map((face) => face.member_id)).toEqual(["e-1", "u-2"]);
  const other = parseSquad({ id: "sq-2", name: "Ops", leader_id: "e-2", creator_id: "u-1", member_count: 1 });
  const by = (filters: Record<string, string[]>) => filterAndSortSquads([other, core], "all", { ...DEFAULT_SQUAD_LIST_VIEW, filters }, "u-1").map((squad) => squad.id);
  expect(by({})).toEqual(["sq-1", "sq-2"]);
  expect(by({ leader: ["e-2"] })).toEqual(["sq-2"]);
  expect(by({ leader: ["e-2"], creator: ["u-9"] })).toEqual([]);
  expect(toggleFilter(toggleFilter({}, "leader", "e-1"), "leader", "e-1")).toEqual({ leader: [] });
  squadViewBySpace.set({ sp: { sort: "members", dir: "desc", hidden: [], leaderFilter: "e-1" } as never });
  expect([getSquadListView("sp").sort, getSquadListView("sp").filters]).toEqual(["members", { leader: ["e-1"] }]);
  squadViewBySpace.set({});
});

test("skills are filtered by who has them", () => {
  const skill = (id: string, more: Partial<TeamSkillItem> = {}) => ({ id, name: id, description: "", content: "", updated_at: "", ...more }) as TeamSkillItem;
  const skills = [skill("a", { employee_count: 1 }), skill("b", { origin: { type: "github" } })];
  const holders = new Map([["a", [{ id: "e-1" }]]]);
  const by = (filters: Record<string, string[]>) => filterAndSortSkills(skills, "", { ...DEFAULT_SKILL_LIST_VIEW, filters }, holders).map((found) => found.id);
  expect(by({ employee: ["e-1"] })).toEqual(["a"]);
  expect(by({ usage: ["unused"], origin: ["github", "solo"] })).toEqual(["b"]);
  expect([...countValues(skills, skillProperties(holders).origin)]).toEqual([["manual", 1], ["github", 1]]);
});

test("a squad is changed on the server and read anew; members that could not be added are named", async () => {
  connectionMode.set("real");
  credentials.set(CREDS);
  const squad = parseSquad(RAW);
  spaceSquads.set([squad]);
  spaceEmployees.set([{ id: "e-1", name: "lead", display_name: "Lead" } as TeamEmployeeDetail]);
  spaceMembers.set([{ user_id: "u-2", username: "ann", display_name: "Ann", role: "member" } as TeamSpaceMember]);
  expect(mayManageSquad(squad)).toBe(true);
  expect(mayManageSquad({ ...squad, creator_id: "u-9" })).toBe(false);
  expect(knownMembers(squad).map((member) => `${member.member_type}:${member.name}`)).toEqual(["employee:Lead", "member:Ann"]);

  const calls = await withServer(
    (method, path) => {
      if (path.endsWith("/squads/sq-gone")) return { status: 404, json: { detail: { code: "team_squad_not_found", error: "no" } } };
      if (path.endsWith("/squads")) return { json: { ...RAW, id: "sq-new" } };
      if (path.endsWith("sq-new/members")) return { status: 409, json: { detail: { code: "team_squad_member_exists", error: "there" } } };
      return method === "GET" ? { json: { ...RAW, member_count: 5 } } : { json: {} };
    },
    async () => {
      expect(await addToSquad(squad, { type: "member", id: "u-3", role: "QA" })).toBe(true);
      expect(spaceSquads()[0]!.member_count).toBe(5);
      expect(await saveSquad(squad, { name: "Kernel" })).toBe(true);
      expect(spaceSquads()[0]!.name).toBe("Kernel");
      expect(await loadSquad("sq-gone")).toBe("missing");
      const failed: string[] = [];
      const made = await createSpaceSquad(CREDS, "sp", { name: "Core", leader_id: "e-1", members: [{ member_type: "member", member_id: "u-7" }], onMemberFailed: (id) => failed.push(id) });
      expect([failed, made.member_ids.includes("u-7")]).toEqual([["u-7"], false]);
    },
  );
  expect(calls.slice(0, 3)).toEqual([
    { method: "POST", path: "/team/v1/squads/sq-1/members", body: { member_type: "member", member_id: "u-3", role: "QA" } },
    { method: "GET", path: "/team/v1/squads/sq-1", body: undefined },
    { method: "PATCH", path: "/team/v1/squads/sq-1", body: { name: "Kernel" } },
  ]);
  connectionMode.set("demo");
  credentials.set(null);
});

test("a new employee remembers the squad it is made for, until the page is left", () => {
  openNewEmployee(null, "sq-1");
  expect(squadOfNewEmployee()).toBe("sq-1");
  openNewEmployee();
  expect(squadOfNewEmployee()).toBeNull();
  openNewEmployee(null, "sq-1");
  closeEmployeePages();
  expect(squadOfNewEmployee()).toBeNull();
  openTeamThing("squad", "sq-1");
  expect(selectedSquadId()).toBe("sq-1");
  selectedSquadId.set(null);
});
