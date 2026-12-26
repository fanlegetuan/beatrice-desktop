import "../i18n/all";
import "../theme/allThemes";
import { expect, test } from "nsh/test";
import { attachSoloTeamTools } from "../agent/soloTeamTools";
import { catalogHealth, catalogSource } from "../features/settings/ModelCatalogPanel";
import { searchSettings } from "../features/settings/settingsSearchCatalog";
import { axisTicks, summarizeUsage, usageBars, usageByModel, usageStreak } from "../features/settings/usage/usageHistoryModel";
import { nodeMembers } from "../features/settings/usage/UsageTables";
import { mcpConfigOf, mcpFormOf, mcpFormShows, mcpNameProblem, parseMcpJson } from "../features/team/mcpServerForm";
import { shareLinkCode } from "../features/team/JoinSpaceDialog";
import { WORKFLOW_TEMPLATES } from "../features/team/spaceSettingsModel";
import { draftOf, draftOfTemplate, moved, stepAfter, columnsOf, stepsBody } from "../features/team/workflowDraft";
import { setAppLocale, trCount } from "../i18n";
import { customMcpServers, removeCustomMcpServer, saveCustomMcpServer, shortcutFromKey, toggleCustomMcpServer } from "../state/settingsP1Store";
import { moveSpaceStatusAction, spaceStatuses } from "../state/teamSpaceSettingsStore";
import { copyOfTheme, readThemeFile } from "../theme/localThemeFile";
import { DEFAULT_FAMILY, onlyVariant, parseLocalThemes, themeFamilies, variantOf } from "../theme/themeFamilies";
import type { UsageHistoryRow } from "../transport/nodeP2Client";
import type { AwbSessionCredentials } from "../transport/types";

test("a counted text is found when a language has only one form", () => {
  setAppLocale("zh-CN");
  expect(trCount("teamWorkflows.settings.usedBy", 1, { names: "甲" })).toBe("用于 1 个项目：甲");
  setAppLocale("en-US");
  expect(trCount("teamTemplates.count.employee", 1)).not.toBe(trCount("teamTemplates.count.employee", 2).replace("2", "1"));
  expect(trCount("teamTemplates.count.employee", 1)).not.toContain("teamTemplates");
  setAppLocale("zh-CN");
});

test("every entry of the settings search has a text", () => {
  for (const locale of ["zh-CN", "en-US"] as const) {
    setAppLocale(locale);
    for (const word of ["e", "a", "设", "的"]) {
      for (const { title, where } of searchSettings(word)) expect(`${title} ${where}`).not.toMatch(/settings\.[a-z]/i);
    }
  }
  setAppLocale("zh-CN");
});

test("a theme family shows the variant it has, and a copied theme can be read again", () => {
  const families = themeFamilies([]);
  const own = families.find((family) => family.id === DEFAULT_FAMILY)!;
  expect(onlyVariant(own)).toBe(null);
  expect(variantOf(own, "dark").type).toBe("dark");
  const eclipse = families.find((family) => family.id === "eclipse")!;
  expect(onlyVariant(eclipse)).toBe("dark");
  expect(variantOf(eclipse, "light").type).toBe("dark");

  const { fileName, text } = copyOfTheme(variantOf(own, "light"));
  const read = readThemeFile(fileName, text);
  expect(read.ok).toBe(true);
  if (!read.ok) return;
  expect(read.themes[0]!.type).toBe("light");
  expect(parseLocalThemes(JSON.stringify(read.themes))).toEqual(read.themes);
  expect(themeFamilies(read.themes).some((family) => family.local && family.light && !family.dark)).toBe(true);
  expect(readThemeFile("theme.exe", "{}")).toEqual({ ok: false, problem: "importUnsupported" });
});

test("usage is summed by day and model, with the days in a row", () => {
  const row = (day: string, model: string, input: number): UsageHistoryRow =>
    ({ day, engine: "claude-code", model, input_tokens: input, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0 }) as unknown as UsageHistoryRow;
  const rows = [row("2026-12-22", "big", 100), row("2026-12-21", "big", 50), row("2026-12-21", "small", 10), row("2026-12-10", "small", 5)];
  const summary = summarizeUsage(rows, "2026-12-22");
  expect([summary.todayTokens, summary.tokens, summary.modelCount]).toEqual([100, 165, 2]);
  expect(summary.streak).toEqual({ current: 2, longest: 2 });
  expect(usageStreak(new Set(["2026-12-20", "2026-12-21"]), "2026-12-22").current).toBe(2);
  const order = usageByModel(rows).map((model) => `claude-code ${model.model}`);
  const bars = usageBars(rows, order, "2026-12-22");
  expect(bars.length).toBe(30);
  expect(bars[28]!.parts.map((part) => part.tokens)).toEqual([50, 10]);
  expect(axisTicks(100)).toEqual([25, 50, 75]);
  expect(axisTicks(0)).toEqual([]);
  expect(nodeMembers(null, null, "all", "2026-12-22")).toEqual([]);
});

test("a model list says where it comes from and whether it is an old one", () => {
  const models = [{ id: "m" }] as never;
  expect(catalogHealth(null, true)).toBe("loading");
  expect(catalogHealth(null, false)).toBe("unavailable");
  expect(catalogHealth({ availableModels: models, catalogSource: "anthropic-stale" } as never, false)).toBe("stale");
  expect(catalogHealth({ availableModels: models, catalogSource: "anthropic" } as never, false)).toBe("ok");
  expect(catalogSource({ authMode: "gateway" } as never, "official", "app")).toBe("app");
});

test("keys are recorded as they are named on the keyboard", () => {
  const held = { control: false, alt: false, shift: false, platform: false };
  expect(shortcutFromKey("Control", { ...held, control: true })).toBe(null);
  expect(shortcutFromKey("k", { ...held, control: true })).toBe(shortcutFromKey("K", { ...held, control: true }));
  expect(shortcutFromKey("?", { ...held, control: true, shift: true })).toContain("/");
});

test("changing an MCP server keeps it, and two of the same name are two", () => {
  customMcpServers.set([]);
  const first = saveCustomMcpServer({ name: "Docs", transport: "http", url: "https://a.example" });
  const second = saveCustomMcpServer({ name: "Docs", transport: "http", url: "https://b.example" });
  if (!first.ok || !second.ok) throw new Error("not saved");
  expect(first.item.id).not.toBe(second.item.id);
  toggleCustomMcpServer(first.item.id, false);
  saveCustomMcpServer({ name: "Docs 2", transport: "http", url: "https://c.example" }, first.item.id);
  const kept = customMcpServers().find((server) => server.id === first.item.id)!;
  expect([kept.name, kept.url, kept.enabled]).toEqual(["Docs 2", "https://c.example", false]);
  for (const server of customMcpServers()) removeCustomMcpServer(server.id);
});

test("an MCP entry survives the form, and the form does not take what it cannot show", () => {
  const config = { command: "npx", args: ["-y", "x"], env: { A: "1" }, timeout: 5 };
  expect(mcpConfigOf(mcpFormOf(config))).toEqual(config);
  expect(mcpConfigOf(mcpFormOf({ url: "https://m.example", headers: { X: "1" } }))).toEqual({ type: "http", url: "https://m.example", headers: { X: "1" } });
  expect(mcpFormShows({ type: "sse", url: "https://m.example" })).toBe(false);
  expect([parseMcpJson("{"), parseMcpJson("[]"), parseMcpJson("{}")]).toEqual([{ error: "syntax" }, { error: "object" }, { error: "target" }]);
  expect(mcpNameProblem("a b", [])).toBe("nameInvalid");
  expect(mcpNameProblem("docs", ["docs"])).toBe("nameDuplicate");
  expect(mcpNameProblem("docs", ["docs"], "docs")).toBe(null);
});

test("a share link gives its code with or without the address around it", () => {
  expect(shareLinkCode(" https://b.example/team/join/abc123/?x=1 ")).toBe("abc123");
  expect(shareLinkCode("abc123")).toBe("abc123");
});

test("a workflow keeps its handoffs, and only agents get instructions and a next step", () => {
  const draft = draftOf({
    name: "Flow",
    description: "",
    steps: [
      { status_key: "todo", handler: { type: "employee", id: "e1" }, instructions: "Do it", next_status_key: "qa" },
      { status_key: "in_progress", handler: { type: "member", id: "u1" }, instructions: "left over", next_status_key: "done" },
      { status_key: "done" },
      { status_key: "cancelled" },
    ],
  });
  expect([draft.backlog, draft.blocked, draft.middle.length]).toEqual([false, false, 1]);
  const steps = stepsBody(draft);
  // "qa" is no step of this workflow, so nothing points there.
  expect(steps[0]).toEqual({ status_key: "todo", handler: { type: "employee", id: "e1" }, instructions: "Do it" });
  expect(steps[1]).toEqual({ status_key: "in_progress", handler: { type: "member", id: "u1" }, instructions: "" });
  expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
});

test("a template brings its statuses, or uses those of the same name", () => {
  const template = WORKFLOW_TEMPLATES.find((other) => other.id === "delivery")!;
  const text = { name: "研发交付", description: "", nameOf: () => "QA" };
  const fresh = draftOfTemplate(template, text, []);
  expect(stepsBody(fresh)[4]).toEqual({ new_status: { name: "QA", category: "started" } });
  const known = draftOfTemplate(template, text, [{ id: "1", key: "qa_check", name: "qa" }]);
  expect(stepsBody(known)[4]).toEqual({ status_key: "qa_check" });
  // "blocked" lies beside the way.
  expect(stepAfter(columnsOf(known), "qa_check")).toEqual({ id: "done", status_key: "done" });
});

test("a status moves within its category, and goes back when the server refuses", async () => {
  const of = (id: string, category: string) => ({ id, key: id, name: id, category });
  const list = [of("a", "started"), of("x", "done"), of("b", "started"), of("c", "started")];
  const ids = () => spaceStatuses().map((status) => status.id);
  const creds = { userId: "u", controlPlaneUrl: "https://cp.example", nodeAccessToken: "t", nodeUrl: "https://n.example" } as AwbSessionCredentials;
  const refreshToken = async () => creds;
  spaceStatuses.set(list);
  await moveSpaceStatusAction({ mode: "demo", creds: null, spaceId: "s", statusId: "a", to: 2, refreshToken });
  expect(ids()).toEqual(["b", "x", "c", "a"]);

  const real = globalThis.fetch;
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ detail: { code: "team_admin_required", message: "no" } }), { status: 403 });
  }) as typeof fetch;
  spaceStatuses.set(list);
  try {
    let refused = false;
    await moveSpaceStatusAction({ mode: "real", creds, spaceId: "s", statusId: "c", to: 0, refreshToken }).catch(() => (refused = true));
    expect(refused).toBe(true);
    expect(bodies[0]).toEqual({ category: "started", ids: ["c", "a", "b"], include_system: true });
  } finally {
    globalThis.fetch = real;
    spaceStatuses.set([]);
  }
});

test("the team tools of a Solo session get a token, and are left out without one", async () => {
  const creds = { userId: "u", controlPlaneUrl: "https://cp.example", nodeAccessToken: "t", nodeUrl: "https://n.example" } as AwbSessionCredentials;
  const real = globalThis.fetch;
  let token: string | null = "solo-1";
  const seen: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { session_id?: string; method?: string; params?: { session_id?: string; token?: string } };
    if (String(url).includes("/me/solo-token")) {
      seen.push(`token ${body.session_id}`);
      return new Response(JSON.stringify({ token }), { status: 200 });
    }
    seen.push(`${body.method} ${body.params?.session_id} ${body.params?.token ?? ""}`.trim());
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 });
  }) as typeof fetch;
  try {
    expect(await attachSoloTeamTools(creds, "s1")).toBe(true);
    token = null;
    expect(await attachSoloTeamTools(creds, "s1")).toBe(false);
    expect(seen).toEqual(["token s1", "team_solo_attach s1 solo-1", "token s1", "team_solo_detach s1"]);
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    expect(await attachSoloTeamTools(creds, "s1")).toBe(false);
  } finally {
    globalThis.fetch = real;
  }
});
