/** What upstream asks the server for and this client did not: `docs/PHASE0-1-ACCEPTANCE-HANDOFF.md` §61. */
import { expect, test } from "nsh/test";
import { claudeModelWindow } from "../agent/claudeModelWindow";
import { buildClaudeQueryStartParams } from "../agent/claudeRuntime";
import { searchIssues } from "../features/team/IssueSearchList";
import { countIssueFacet, filterIssuesForView, normalizeIssueViewConfig } from "../features/team/issueViewsModel";
import { DEFAULT_PROJECT_LIST_VIEW, filterAndSortProjects, getProjectListView, projectViewBySpace } from "../features/team/orgPagesModel";
import { readSshFile, zipSshFolder } from "../features/team/sshProjectFiles";
import { connectionMode, credentials } from "../state/appStore";
import { findIssueIdentifiers, isTeamMention, linkIssueIdentifiers, teamTextLinks } from "../state/issueRefs";
import { changeProjectListView, loadProjectPreferences, readProjectPreferences } from "../state/projectPreferences";
import { serverModelWindows, setModelCatalog } from "../state/modelCatalogStore";
import { spaceIssues, teamChats } from "../state/teamStore";
import { noteChatsRead } from "../state/teamWaveCStore";
import { fetchGoalDetail } from "../transport/team/orgApi";
import type { AwbSessionCredentials, TeamIssueSummary, TeamProjectDetail } from "../transport/types";
import { bytesToBase64 } from "../utils/base64";

const CREDS = { controlPlaneUrl: "https://cp.test", nodeUrl: "https://node.test", nodeAccessToken: "t", refreshToken: "r", userId: "u1" } as unknown as AwbSessionCredentials;

/** Answers in place of the server; `null` is not found. */
async function answering(answer: (method: string, path: string, body: unknown) => unknown, run: (asked: string[]) => Promise<void>): Promise<void> {
  const [fetchBefore, credsBefore, modeBefore] = [globalThis.fetch, credentials(), connectionMode()];
  const asked: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = url.slice(url.indexOf("/team/"));
    asked.push(`${init?.method ?? "GET"} ${path}`);
    const result = answer(init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(JSON.stringify(result === undefined ? { error: { code: "x", message: "no" } } : { ok: true, result, data: result }), { status: result === undefined ? 404 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  credentials.set(CREDS);
  connectionMode.set("real");
  try {
    await run(asked);
  } finally {
    globalThis.fetch = fetchBefore;
    credentials.set(credsBefore);
    connectionMode.set(modeBefore);
  }
}

test("Claude is told how much a model holds: a million by its name, less by a number, nothing when it is not known", () => {
  expect(claudeModelWindow("grok", 256_000)).toEqual({ model: "grok", env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "256000" } });
  expect(claudeModelWindow("opus", 1_000_000)).toEqual({ model: "opus[1m]", env: {} });
  expect(claudeModelWindow("opus[1m]", 1_000_000).model).toBe("opus[1m]");
  expect(claudeModelWindow("opus[1m]", 200_000).model).toBe("opus");
  expect(claudeModelWindow("opus", undefined)).toEqual({ model: "opus", env: {} });
  const start = buildClaudeQueryStartParams({ awbSessionId: "s", cwd: "/", model: "opus", contextWindow: 1_000_000, permissionMode: "default", env: { A: "1" } });
  expect([start.model, start.env]).toEqual(["opus[1m]", { A: "1" }]);
  setModelCatalog("claude-code", { availableModels: [{ id: "a", label: "a", engine: "claude-code", contextWindow: 5 }, { id: "b", label: "b", engine: "claude-code" }], defaultModel: "a" } as never);
  expect(serverModelWindows("claude-code")).toEqual({ a: 5 });
});

const issue = (id: string, more: Partial<TeamIssueSummary> = {}): TeamIssueSummary =>
  ({ id, identifier: `AB-${id}`, title: `Issue ${id}`, status_key: "todo", status_name: "Todo", status_category: "unstarted", priority: "none", assignee_name: "", updated_at: `2026-12-0${id}T00:00:00Z`, ...more }) as TeamIssueSummary;

test("a filter counts what each option would show with all others as they are", () => {
  const issues = [issue("1"), issue("2", { priority: "high", label_ids: ["x", "y"] }), issue("3", { priority: "high", status_key: "done", assignee_type: "member", assignee_id: "m" })];
  const config = normalizeIssueViewConfig({ filters: { priority: ["high"], status: ["todo"] }, hidden_statuses: ["done"] });
  const counts = (facet: Parameters<typeof countIssueFacet>[2]) => Object.fromEntries(countIssueFacet(issues, config, facet));
  expect(counts("status")).toEqual({ todo: 1, done: 1 });
  expect(counts("priority")).toEqual({ none: 1, high: 1 });
  expect(counts("label")).toEqual({ x: 1, y: 1 });
  expect(counts("assignee")).toEqual({ none: 1 });
  expect(filterIssuesForView(issues, config).visible.map((one) => one.id)).toEqual(["2"]);
});

test("an issue is found by its number or title, the last changed first", () => {
  const issues = [issue("1"), issue("2", { title: "Login fails" }), issue("3", { status_category: "done" })];
  const found = (query: string, options = {}) => searchIssues(query, { excludeIds: [], ...options }, issues).map((one) => one.id);
  expect(found("")).toEqual(["3", "2", "1"]);
  expect(found("login")).toEqual(["2"]);
  expect(found("ab-1")).toEqual(["1"]);
  expect(found("", { excludeIds: ["1"], unfinished: true })).toEqual(["2"]);
});

test("numbers of issues become links, but not in code, links, addresses and paths", () => {
  const found = (text: string) => findIssueIdentifiers(text).map((one) => one.identifier);
  expect(found("see AB-1, AB-2. (AB-3)")).toEqual(["AB-1", "AB-2", "AB-3"]);
  expect(found("`AB-1` [AB-2](https://a) https://a/AB-3 AB-4.ts src/AB-5 xAB-6 AB-7/b\n```\nAB-8\n```")).toEqual([]);
  expect(linkIssueIdentifiers("AB-1 and AB-9", (one) => (one === "AB-1" ? "i1" : null))).toBe("[AB-1](mention://issue/i1) and AB-9");
  const before = spaceIssues();
  spaceIssues.set([issue("1")]);
  expect(teamTextLinks("AB-1 [@Ann](mention://member/m) [@all](mention://all/all) [/fix](slash://skill/s)")).toBe("[AB-1](mention://issue/1) [@Ann](mention://member/m) **@all** `/fix`");
  spaceIssues.set(before);
  expect([isTeamMention("mention://member/m"), isTeamMention("mention://all/all"), isTeamMention("https://a")]).toEqual([true, false, false]);
});

test("the view of the projects follows the user; nothing is written before the server has told what it keeps", async () => {
  const kept = { sort: "created", dir: "asc", hidden: ["created"], mode: "cards", group: "folder", filters: { lead: ["member:m"] } };
  const sent: unknown[] = [];
  expect(readProjectPreferences(kept)).toEqual({ sort: "created_at", dir: "asc", hidden: ["created_at"], mode: "board", group: "none", filters: { lead: ["member:m"] } });
  projectViewBySpace.set({});
  await answering(
    (method, _path, body) => (method === "PUT" ? sent.push(body) && body : kept),
    async () => {
      changeProjectListView("sp", { mode: "board" });
      expect(sent).toEqual([]);
      await loadProjectPreferences("sp");
      expect(getProjectListView("sp").filters).toEqual({ lead: ["member:m"] });
      changeProjectListView("sp", { dir: "desc" });
      changeProjectListView("sp", { group: "lead" });
      for (let i = 0; i < 50 && sent.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      expect(sent.map((view) => [(view as { dir: string }).dir, (view as { group: string }).group])).toEqual([["desc", "none"], ["desc", "lead"]]);
    },
  );
  // A view kept by an earlier version.
  projectViewBySpace.set({ sp: { ...DEFAULT_PROJECT_LIST_VIEW, filters: undefined, statusFilter: "paused", priorityFilter: "" } as never });
  expect(getProjectListView("sp").filters).toEqual({ status: ["paused"] });
  const projects = [{ id: "a", name: "a", summary: "", status: "active", priority: "high", lead_id: "m", lead_type: "member" }, { id: "b", name: "b", summary: "", status: "paused" }] as TeamProjectDetail[];
  const shown = (filters: Record<string, string[]>) => filterAndSortProjects(projects, "", { ...DEFAULT_PROJECT_LIST_VIEW, filters }, false).map((one) => one.id);
  expect([shown({ status: ["in_progress"] }), shown({ lead: ["member:m"] }), shown({ priority: ["none"] }), shown({ status: ["in_progress", "paused"] })]).toEqual([["a"], ["a"], ["b"], ["a", "b"]]);
  projectViewBySpace.set({});
});

test("a file reached over SSH comes in pieces, one that changes meanwhile is refused, a folder becomes a ZIP", async () => {
  const text = new TextEncoder().encode("hello world");
  let mtime = 1;
  const piece = (path: string) => {
    const offset = Number(/offset=(\d+)/.exec(path)?.[1]);
    const data = text.slice(offset, offset + 6);
    return { size: text.length, mtime, data_b64: bytesToBase64(data), eof: offset + data.length === text.length };
  };
  await answering(
    (_method, path) => {
      if (path.includes("/ssh/chunk")) return piece(path);
      if (path.includes("path=docs%2Fsub")) return { entries: [{ name: "b.txt", path: "docs/sub/b.txt", kind: "file", size_bytes: 11 }] };
      return { entries: [{ name: "sub", path: "docs/sub", kind: "dir" }, { name: "a.txt", path: "docs/a.txt", kind: "file", size_bytes: 11 }] };
    },
    async () => {
      expect(new TextDecoder().decode((await readSshFile(CREDS, "r", "docs/a.txt")).bytes)).toBe("hello world");
      const zip = new TextDecoder("latin1").decode((await zipSshFolder(CREDS, "r", "docs")).bytes);
      expect([zip.startsWith("PK"), zip.includes("docs/a.txt"), zip.includes("docs/sub/b.txt")]).toEqual([true, true, true]);
    },
  );
  await answering(
    (_method, path) => {
      const now = piece(path);
      mtime += 1;
      return now;
    },
    async () => {
      const refused = await readSshFile(CREDS, "r", "a").then(() => false, () => true);
      expect(refused).toBe(true);
    },
  );
});

test("a goal brings its merge requests; chats that were read have nothing new", async () => {
  await answering(
    () => ({ id: "g", merge_requests: [{ id: "m", title: "Fix", state: "rejected", reason: "no tests", mr_url: null }] }),
    async () => {
      const { mergeRequests } = await fetchGoalDetail(CREDS, "g");
      expect([mergeRequests[0]?.title, mergeRequests[0]?.reason, mergeRequests[0]?.mr_url]).toEqual(["Fix", "no tests", ""]);
    },
  );
  const before = teamChats();
  teamChats.set([{ id: "a", unread_count: 2, has_unread: true }, { id: "b", unread_count: 1, has_unread: true }] as never);
  noteChatsRead(["a"]);
  expect(teamChats().map((chat) => chat.unread_count)).toEqual([0, 1]);
  teamChats.set(before);
});
