/**
 * [INPUT]:  The parts of the employee pages without an interface, and their calls to the server.
 * [OUTPUT]: What the form sends and keeps, saving by itself, the runs in words, an employee's own MCP servers, and which page is open.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import { expect, test } from "nsh/test";
import { waitUntil } from "./fixtures/waitUntil";
import { AutoSave } from "../features/team/employees/autoSave";
import { EMPTY_DRAFT, copyOf, draftOf, mergedDraft, missingFrom, nameTaken, readDraft, settingsPatch, withoutLostSkills } from "../features/team/employees/employeeDraft";
import { readRun, runDuration, runTitle, runsFor, splitRuns } from "../features/team/employees/runModel";
import { EMPLOYEE_AVATAR_PRESETS } from "../features/team/employeeAvatars";
import { ownMcpServers, withMcpServer, withoutMcpServer } from "../features/team/mcpServerForm";
import { closeEmployeePages, deleteEmployee, employeeCreatePageOpen, employeePageOpen, loadEmployee, openEmployee, openNewEmployee, requestedEmployeeTab, transferEmployee } from "../state/employeePageStore";
import { selectedEmployeeId } from "../state/teamSpaceSettingsStore";
import { spaceEmployees } from "../state/teamStore";
import { createSpaceEmployee, patchTeamEmployee } from "../transport/team/employeesChatsApi";
import type { AwbSessionCredentials, TeamEmployeeDetail } from "../transport/types";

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
const session = { mode: "real" as const, creds: CREDS };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const EMPLOYEE: TeamEmployeeDetail = {
  id: "e-1",
  name: "Reviewer",
  display_name: "Reviewer",
  avatar: "preset:ai-models/Claude",
  engine: "codex",
  model: "gpt-5.4",
  role: "",
  status: "online",
  description: "Reads patches",
  instructions: "Be strict.",
  effort: "high",
  access: "members",
  access_members: ["u-2"],
  max_concurrent: 3,
  memory_enabled: true,
  ssh_enabled: false,
  docs_enabled: true,
  host_enabled: false,
  allow_manage_employees: true,
  starters: [{ label: "Go", prompt: "Review it" }],
  skills: [{ id: "s-1", name: "one", enabled: true }],
};

async function withServer(answer: (method: string, path: string, body: unknown) => { status?: number; json: unknown }, run: () => Promise<void>): Promise<Array<{ method: string; path: string; body: unknown }>> {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "");
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method ?? "GET", path, body });
    const { status = 200, json } = answer(init?.method ?? "GET", path, body);
    return new Response(JSON.stringify(json), { status });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = real;
  }
  return calls;
}

test("a new employee needs a name of its own, limits, a chosen avatar and a model, in this order", () => {
  expect(missingFrom(EMPTY_DRAFT, false)).toBe("needName");
  const named = { ...EMPTY_DRAFT, name: "A" };
  expect(missingFrom(named, true)).toBe("nameTaken");
  expect(missingFrom({ ...named, max_concurrent: Number.NaN }, false)).toBe("fixLimits");
  expect(missingFrom({ ...named, description: "x".repeat(256) }, false)).toBe("fixLimits");
  expect(missingFrom(named, false)).toBe("needAvatar");
  const faced = { ...named, avatar: `preset:${EMPLOYEE_AVATAR_PRESETS.at(-1)!.key}` };
  expect(missingFrom(faced, false)).toBe("needModel");
  expect(missingFrom({ ...faced, model: "m" }, false)).toBeNull();
  expect(nameTaken([EMPLOYEE], " reviewer ")).toBe(true);
  expect(nameTaken([EMPLOYEE], "Reviewer", "e-1")).toBe(false);
  expect(nameTaken([EMPLOYEE], " ")).toBe(false);
});

test("a copy keeps instructions, skills and access, but neither the avatar nor the right to manage others", () => {
  const copy = copyOf(EMPLOYEE, " (copy)");
  expect(copy.name).toBe("Reviewer (copy)");
  expect(copy.avatar).toBe("");
  expect(copy.allow_manage_employees).toBe(false);
  expect(copy.engine).toBe("codex");
  expect(copy.instructions).toBe("Be strict.");
  expect(copy.skill_ids).toEqual(["s-1"]);
  expect(copy.access_members).toEqual(["u-2"]);
  expect(copy.ssh_enabled).toBe(false);
});

test("what the AI or an older version left is only taken where it fits", () => {
  expect(readDraft(null)).toEqual({});
  expect(readDraft({ name: 1, engine: "gemini", access: "all", starters: "x", skill_ids: ["a", 2], memory_enabled: "yes", max_concurrent: 4 })).toEqual({
    skill_ids: ["a"],
    max_concurrent: 4,
  });
  expect(readDraft({ starters: [{ label: "L" }, null, { label: "a", prompt: "b" }, { label: "c", prompt: "d" }, { label: "e", prompt: "f" }] }).starters).toEqual([
    { label: "L", prompt: "" },
    { label: "a", prompt: "b" },
    { label: "c", prompt: "d" },
  ]);
  expect(withoutLostSkills({ ...EMPTY_DRAFT, skill_ids: ["a", "b"] }, ["b"]).skill_ids).toEqual(["b"]);
  const same = { ...EMPTY_DRAFT, skill_ids: ["b"] };
  expect(withoutLostSkills(same, ["b"])).toBe(same);
});

test("a page of the settings sends its own fields only", () => {
  const draft = { ...draftOf(EMPLOYEE), name: " New ", starters: [{ label: " a ", prompt: " b " }, { label: "", prompt: "c" }] };
  expect(Object.keys(settingsPatch(draft, "general", true)).sort()).toEqual(["avatar", "description", "effort", "engine", "max_concurrent", "model", "name", "starters"]);
  expect(settingsPatch(draft, "general", true).name).toBe("New");
  expect(settingsPatch(draft, "general", true).starters).toEqual([{ label: "a", prompt: "b" }]);
  expect(settingsPatch({ ...draft, access: "space" }, "access", true)).toEqual({ access: "space", access_members: [] });
  expect("allow_manage_employees" in settingsPatch(draft, "tools", false)).toBe(false);
  expect(settingsPatch(draft, "tools", true).allow_manage_employees).toBe(true);
});

test("changes from elsewhere come in without covering what was changed here", () => {
  const before = draftOf(EMPLOYEE);
  const after = { ...before, name: "Other", description: "Elsewhere", model: "m-2" };
  const merged = mergedDraft({ ...before, name: "Mine" }, before, after, new Set(["model"]));
  expect(merged.name).toBe("Mine");
  expect(merged.description).toBe("Elsewhere");
  expect(merged.model).toBe("gpt-5.4");
});

test("saving waits for a pause, sends the latest only, and never while the form is wrong", async () => {
  const sent: string[] = [];
  let hold: (() => void) | null = null;
  const saver = new AutoSave("0", (text) => {
    sent.push(text);
    return new Promise<void>((resolve) => {
      hold = resolve;
    });
  }, 10);
  saver.change("1", true);
  saver.change("2", true);
  expect(saver.status()).toBe("saving");
  await waitUntil(() => sent.length === 1, { label: "first autosave dispatched" });
  expect(sent).toEqual(["2"]);
  saver.change("3", true);
  saver.change("4", true);
  await wait(30);
  expect(sent).toEqual(["2"]);
  hold!();
  await waitUntil(() => sent.length === 2, { label: "coalesced second autosave dispatched" });
  expect(sent).toEqual(["2", "4"]);
  hold!();
  await waitUntil(() => saver.status() === "saved", { label: "autosave settled to saved" });
  expect(saver.status()).toBe("saved");
  saver.change("", false);
  await wait(30);
  saver.flush();
  expect(sent).toEqual(["2", "4"]);
  expect(saver.status()).toBe("idle");
  saver.change("4", true);
  await wait(30);
  expect(sent).toEqual(["2", "4"]);
  saver.change("5", true);
  saver.close();
  expect(sent).toEqual(["2", "4", "5"]);
});

test("a save that failed says so and is tried with the next change", async () => {
  let fails = true;
  const sent: string[] = [];
  const saver = new AutoSave("a", async (text) => {
    sent.push(text);
    if (fails) throw new Error("no");
  }, 5);
  saver.change("b", true);
  await waitUntil(() => saver.status() === "error", { label: "failed autosave enters error state" });
  expect(saver.status()).toBe("error");
  fails = false;
  saver.change("bc", true);
  await waitUntil(() => saver.status() === "saved", { label: "retry autosave succeeds" });
  expect(sent).toEqual(["b", "bc"]);
  expect(saver.status()).toBe("saved");
});

test("runs: under way first, the latest that ended first, with names and times", () => {
  const run = (over: Record<string, unknown>) => readRun({ id: "r", employee_id: "e-1", status: "completed", created_at: "2026-12-22T00:00:00Z", ...over });
  const runs = [
    run({ id: "old", completed_at: "2026-12-20T00:00:00Z" }),
    run({ id: "queued", status: "queued" }),
    run({ id: "failed", status: "failed", completed_at: "2026-12-22T09:00:00Z" }),
    run({ id: "running", status: "running", created_at: "2026-12-23T00:00:00Z" }),
  ];
  expect(splitRuns(runs).active.map((one) => one.id)).toEqual(["running", "queued"]);
  expect(splitRuns(runs).done.map((one) => one.id)).toEqual(["failed", "old"]);
  expect(runsFor(runs, "active").length).toBe(2);
  expect(runsFor(runs, "failed").map((one) => one.id)).toEqual(["failed"]);
  expect(runTitle(run({ issue_title: "Fix it" }))).toBe("Fix it");
  expect(runTitle(run({ trigger_summary: "ask [@Ann](mention://member/u-2)\n now" }))).toBe("ask @Ann now");
  expect(runTitle(run({ issue_title: "Secret", restricted: true }))).not.toContain("Secret");
  expect(run({ usage: { input_tokens: 5, output_tokens: 2, cache_read_tokens: 3 } }).tokens).toBe(10);
  expect(runDuration({ started_at: null, completed_at: null }, 0)).toBe("—");
  expect(runDuration({ started_at: "2026-12-22T00:00:00Z", completed_at: "2026-12-22T00:01:05Z" }, 0)).toBe("1m 5s");
});

test("an employee's own MCP servers are read in both ways of writing and stay where they stood", () => {
  const doc = { a: { command: "x" }, mcpServers: { b: { url: "https://b" }, a: { type: "sse", url: "https://a", disabled: true } } };
  const own = ownMcpServers(doc);
  expect(own.map((server) => [server.name, server.transport, server.enabled, server.nested])).toEqual([
    ["a", "sse", false, true],
    ["b", "http", true, true],
  ]);
  expect(withMcpServer(doc, own[1]!, "c", { url: "https://c" })).toEqual({ a: doc.a, mcpServers: { a: doc.mcpServers.a, c: { url: "https://c" } } });
  expect(withMcpServer({ x: { command: "x" } }, null, "y", { command: "y" })).toEqual({ x: { command: "x" }, y: { command: "y" } });
  expect(withoutMcpServer({ x: { command: "x" } }, ownMcpServers({ x: { command: "x" } })[0]!)).toEqual({});
  expect(ownMcpServers(null)).toEqual([]);
});

test("the tools and the avatar go to the server with a new employee, and an MCP configuration with a change", async () => {
  const calls = await withServer(() => ({ json: { result: { id: "e-9", name: "N", engine: "claude", avatar: "preset:umineko/ange", skills: [{ id: "s", name: "S", enabled: false }], mcp_config: { x: {} } } } }), async () => {
    const made = await createSpaceEmployee(CREDS, "sp", { name: "N", engine: "claude-code", model: "m", avatar: "preset:umineko/ange", memory_enabled: false, ssh_enabled: true, docs_enabled: true, host_enabled: false });
    expect(made.skills).toEqual([{ id: "s", name: "S", enabled: false }]);
    expect(made.mcp_config).toEqual({ x: {} });
    await patchTeamEmployee(CREDS, "e-9", { mcp_config: { y: { command: "y" } } });
  });
  const body = calls[0]!.body as Record<string, unknown>;
  expect([body.memory_enabled, body.ssh_enabled, body.docs_enabled, body.host_enabled, body.avatar]).toEqual([false, true, true, false, "preset:umineko/ange"]);
  expect(calls[1]).toEqual({ method: "PATCH", path: "/team/v1/employees/e-9", body: { mcp_config: { y: { command: "y" } } } });
});

test("opening, copying, giving away and deleting an employee", async () => {
  spaceEmployees.set([EMPLOYEE]);
  openEmployee("e-1", "general");
  expect(employeePageOpen()).toBe(true);
  expect(requestedEmployeeTab()).toBe("general");
  openNewEmployee("e-1");
  expect(employeeCreatePageOpen()).toBe(true);
  openEmployee("e-1");
  expect(employeeCreatePageOpen()).toBe(false);

  const calls = await withServer(
    (method, path) =>
      path.endsWith("/transfer")
        ? { json: { result: { id: "e-1", name: "Reviewer", engine: "codex", owner_id: "u-2", owner_name: "Ann", is_owner: false } } }
        : method === "GET"
          ? { status: 403, json: { detail: { code: "team_employee_access_forbidden", error: "no" } } }
          : { json: { result: { id: "e-1", deleted: true } } },
    async () => {
      await transferEmployee(session, "e-1", "u-2", "Ann");
      expect(spaceEmployees()[0]!.owner_name).toBe("Ann");
      expect(await loadEmployee(session, "e-1")).toBe("forbidden");
      await deleteEmployee(session, "e-1");
    },
  );
  expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /team/v1/employees/e-1/transfer", "GET /team/v1/employees/e-1", "DELETE /team/v1/employees/e-1"]);
  expect(calls[0]!.body).toEqual({ owner_id: "u-2" });
  expect(spaceEmployees()).toEqual([]);
  expect(selectedEmployeeId()).toBeNull();
  closeEmployeePages();
  expect(employeePageOpen()).toBe(false);
});
