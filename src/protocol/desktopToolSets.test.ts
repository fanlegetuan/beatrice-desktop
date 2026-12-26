/** The tools an agent on the server has for this client: schedules, earlier tasks, feedback, the user's MCP servers. */
import { expect, test } from "nsh/test";
import { approvesItself, approvesItselfForClaude } from "../agent/desktop/approval";
import { readInput } from "../agent/desktop/toolServer";
import { registerDesktopTools } from "../desktop-tools";
import { ensureDesktopToolsHostRegistered } from "../state/desktopToolsHost";
ensureDesktopToolsHostRegistered();
import { nextCronAt } from "../protocol/cronSchedule";
import { messagesBySession, sendSoloMessage, sessions } from "../state/appStore";
import { feedbackDraft } from "../state/feedbackDraftStore";
import { soloAutomations } from "../state/m3Store";
import { attentionOfRun, runSchedulerTickAt } from "../state/schedulerHostStore";
import { customMcpServers } from "../state/settingsP1Store";
import { redactSensitive } from "../utils/redactSensitive";
import { wait, withClaudeNode, type FakeAgent } from "./fixtures/claudeNode";
import { spokenText } from "../state/app/agentText";

async function agentOf(agents: FakeAgent[]): Promise<FakeAgent> {
  registerDesktopTools();
  await sendSoloMessage("hello");
  return agents[0]!;
}
const minute = (at: number | null) => (at === null ? null : new Date(at).toString().slice(4, 21));

test("arguments are read as their schema says", () => {
  const schema = { type: "object", properties: { a: { type: ["string", "null"] }, n: { type: "integer", default: 3, maximum: 5 }, list: { type: "array", minItems: 1, items: { type: "string" } } }, required: ["a"] };
  expect(readInput(schema, { a: null, extra: 1 })).toEqual({ ok: true, value: { a: null, n: 3 } });
  expect(readInput(schema, { a: "x", list: null })).toEqual({ ok: true, value: { a: "x", n: 3 } });
  expect(readInput(schema, { a: "x", n: 9 }).ok).toBe(false);
  expect(readInput(schema, { a: "x", list: [1] }).ok).toBe(false);
  expect(readInput(schema, {}).ok).toBe(false);
});

test("only what upstream trusts runs without a question", () => {
  expect(approvesItself("beatrice_scheduler", "schedule_list", {})).toBe(true);
  expect(approvesItself("beatrice_scheduler", "schedule_create", {})).toBe(false);
  expect(approvesItself("beatrice_host", "host_exec", {})).toBe(false);
  expect(approvesItself("beatrice_mcp", "add_custom_mcp", {})).toBe(false);
  expect(approvesItself("beatrice_orca", "", {})).toBe(true);
  expect(approvesItselfForClaude("mcp__orca_worker_bridge__send_to_lead", {})).toBe(true);
  expect(approvesItselfForClaude("mcp__beatrice_browser__call_tool", { name: "browser", args: '{"action":"recipe"}' })).toBe(false);
  expect(approvesItselfForClaude("mcp__beatrice_browser__call_tool", { name: "browser", args: { action: "open" } })).toBe(true);
  expect(approvesItselfForClaude("Bash", {})).toBe(false);
});

test("the next time a schedule comes up", () => {
  const from = new Date(2026, 11, 23, 0, 30, 20);
  expect(minute(nextCronAt("0 9 * * *", from))).toBe("Dec 23 2026 09:00");
  expect(minute(nextCronAt("*/15 * * * *", from))).toBe("Dec 23 2026 00:45");
  expect(minute(nextCronAt("30 0 * * *", from))).toBe("Dec 24 2026 00:30");
  expect(minute(nextCronAt("0 0 29 2 *", from))).toBe("Feb 29 2028 00:00");
  expect(nextCronAt("0 0 30 2 *", from)).toBe(null);
});

test("secrets and addresses are taken out of what goes to others", () => {
  const { text, hits } = redactSensitive('see /home/ann/x and token: "abcdefgh1234" at a@b.com or 10.0.0.5; token = getToken()');
  expect(text).toBe('see ~/x and token: "[REDACTED:generic-secret]" at [REDACTED:email] or [REDACTED:internal-address]; token = getToken()');
  expect(hits).toBe(4);
});

test("an agent keeps schedules for the user", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    const agent = await agentOf(agents);
    const call = (tool: string, input = {}) => agent.call("beatrice_scheduler", tool, input);
    expect((await agent.tools("beatrice_scheduler")).length).toBe(12);
    const base = { name: "Daily", prompt: "report", cronExpr: "0 9 * * *", recurring: true };
    expect((await call("schedule_create", { ...base, cronExpr: "nonsense" })).errorCode).toBe("INVALID_PARAMS");
    expect((await call("schedule_create", { ...base, timezone: "Antarctica/Nowhere" })).errorCode).toBe("INVALID_PARAMS");
    expect((await call("schedule_create", { ...base, model: "nope" })).errorCode).toBe("INVALID_PARAMS");
    const made = (await call("schedule_create", base)).data as { id: string; status: string; workingDir: string; nextFireAt: number };
    expect([made.status, made.workingDir, new Date(made.nextFireAt).getHours()]).toEqual(["active", "awb://proj", 9]);
    const bound = (await call("schedule_update", { id: made.id, bindToCurrentSession: true, recurring: false })).data as { targetSessionId: string; recurring: boolean };
    expect([bound.targetSessionId, bound.recurring]).toEqual([lead.id, false]);
    expect(((await call("schedule_pause", { id: made.id })).data as { status: string }).status).toBe("paused");
    expect(((await call("schedule_list", { status: "active" })).data as unknown[]).length).toBe(0);
    expect((await call("schedule_update", { id: made.id, expireAt: Date.now() - 1 })).ok).toBe(true);
    expect((await call("schedule_resume", { id: made.id })).errorCode).toBe("INVALID_PARAMS");
    expect((await call("schedule_silence_current_run")).errorCode).toBe("NOT_FOUND");

    // One that has expired does not start, whatever its times say.
    const due = { ...soloAutomations()[0]!, enabled: true, cron: "* * * * *" };
    expect((await runSchedulerTickAt(new Date(), [due], { mode: "real", creds: null })).length).toBe(0);
    expect((await call("schedule_delete", { id: made.id })).ok).toBe(true);
    expect(soloAutomations().length).toBe(0);
    expect(((await call("schedule_get", { id: made.id })).data as null) === null).toBe(true);
    expect(attentionOfRun(undefined)).toBe(undefined);
  });
});

test("an agent finds earlier tasks and writes to them", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    const other = { ...lead, id: "old-1", title: "Old", updatedAt: Date.now() - 1000 };
    const at = Date.now() - 5000;
    sessions.set([...sessions(), other]);
    messagesBySession.set({
      ...messagesBySession(),
      [other.id]: [
        { id: "m1", sessionId: other.id, role: "user", content: "why does the login time out", createdAt: at },
        { id: "m2", sessionId: other.id, role: "assistant", content: "The login token was too old.", createdAt: at + 1 },
      ],
    });
    const agent = await agentOf(agents);
    const call = async (name: string, args: unknown = {}) => agent.call("beatrice_helper", "call_tool", { name, args });
    const categories = (await agent.call("beatrice_helper", "list_tools")).categories as Array<{ name: string }>;
    expect(categories.map((entry) => entry.name).sort()).toEqual(["beatrice", "control", "handoff", "history"]);
    expect((await call("nope")).errorCode).toBe("UNKNOWN_TOOL");
    expect((await call("get_chat_history", {})).errorCode).toBe("INVALID_FILTER");
    expect((await call("get_chat_history", { limit: 0 })).errorCode).toBe("INVALID_ARGS");
    const hits = (await call("search_chat_history", '{"query":"LOGIN token"}')).hits as Array<{ messageId: string; context: unknown[] }>;
    expect([hits.length, hits[0]!.messageId, hits[0]!.context.length]).toEqual([1, "m2", 2]);
    expect(((await agent.call("beatrice_memory", "session_search", { query: "login", limit: 1 })).data as { count: number }).count).toBe(1);
    const first = await call("list_sessions", { limit: 1 });
    expect([(first.sessions as Array<{ id: string }>)[0]!.id, first.hasMore]).toEqual([lead.id, true]);
    expect(((await call("list_sessions", { limit: 1, cursor: first.nextCursor })).sessions as Array<{ id: string }>)[0]!.id).toBe(other.id);

    const plan = { changes: [{ session_id: other.id, title: " Login  timeout " }] };
    const preview = await call("rename_sessions", plan);
    expect((await call("rename_sessions", { ...plan, dry_run: false })).errorCode).toBe("CONFIRMATION_REQUIRED");
    expect(sessions().find((session) => session.id === other.id)!.title).toBe("Old");
    expect((await call("rename_sessions", { ...plan, dry_run: false, confirmation_token: preview.confirmation_token })).ok).toBe(true);
    expect(sessions().find((session) => session.id === other.id)!.title).toBe("Login timeout");

    expect((await call("send_to_session", { target_session_id: lead.id, message: "x" })).errorCode).toBe("INVALID_ARGS");
    expect((await call("send_to_session", { target_session_id: other.id, message: "go on" })).wake_kind).toBe("resumed");
    const fresh = await call("send_to_session", { message: "look at this", title: "Fresh" });
    await wait(60);
    expect(agents.slice(1).map((entry) => spokenText(entry.heard[0]!)).sort()).toEqual(["go on", "look at this"]);
    expect(sessions().find((session) => session.id === fresh.target_session_id)!.title).toBe("Fresh");
    expect((await call("archive_sessions", { session_ids: [lead.id] })).errorCode).toBe("INVALID_ARGS");
    const tag = ((await call("create_task_tag", { name: "bug", color: "red" })).tag as { id: string }).id;
    await call("add_task_tags", { tag_ids: [tag], session_ids: [other.id] });
    expect((await call("find_tasks_by_tag", { tag_id: tag })).total).toBe(1);
  });
});

test("feedback goes out as the user leaves it, or not at all", async () => {
  await withClaudeNode(async ({ agents, rpc }) => {
    const agent = await agentOf(agents);
    expect(((agent.start.mcpServers as Record<string, { args: string[] }>).beatrice_issue ?? { args: [] }).args).toEqual(["/opt/awb/cc-mgr/beatrice-helper.cjs"]);
    const cancelled = agent.submitFeedback({ title: "It breaks often", body: "mail me at a@b.com please, it breaks", type: "bug" });
    await wait();
    expect(feedbackDraft()!.draft.body).toContain("[REDACTED:email]");
    feedbackDraft()!.answer({ confirmed: false, reason: "cancelled" });
    expect((await cancelled).errorCode).toBe("USER_CANCELLED");
    expect(rpc.some((call) => call.method === "issue_create")).toBe(false);

    const sent = agent.submitFeedback({ title: "It breaks often", body: "It breaks when I open it.", type: "bug" });
    await wait();
    const asked = feedbackDraft()!;
    asked.answer({ confirmed: true, draft: { ...asked.draft, title: "It breaks", publicName: "someone" } });
    expect(await sent).toEqual({ ok: true, issueNumber: 7, issueUrl: "https://git/7", finalTitle: "It breaks", editedByUser: true, privacyRedacted: false });
    const created = rpc.find((call) => call.method === "issue_create")!.params;
    expect([created.title, created.public_name, created.type]).toEqual(["It breaks", "someone", "bug"]);
    expect(String(created.body)).toContain("**Model ID**: `claude-a`");
  });
});

test("an agent manages the user's MCP servers, without reading their tokens", async () => {
  await withClaudeNode(async ({ agents }) => {
    const agent = await agentOf(agents);
    const call = (tool: string, input = {}) => agent.call("beatrice_mcp", tool, input);
    const added = await call("add_custom_mcp", { id: "docs", name: "Docs", transport: "http", url: "https://docs.test/mcp" });
    expect(added.id).toBe("custom_docs");
    expect((await call("add_custom_mcp", { id: "docs", name: "Docs", transport: "http", url: "https://x" })).errorCode).toBe("ALREADY_EXISTS");
    expect((await call("add_custom_mcp", { id: "x", name: "x", transport: "http", url: "file:///x" })).errorCode).toBe("INVALID_PARAMS");
    customMcpServers.set(customMcpServers().map((server) => ({ ...server, bearerToken: "secret-token" })));
    await call("update_custom_mcp", { id: "docs", name: "Docs 2", transport: "http", url: "https://docs.test/2" });
    expect([customMcpServers()[0]!.name, customMcpServers()[0]!.bearerToken]).toEqual(["Docs 2", "secret-token"]);
    expect(JSON.stringify(await call("list_custom_mcp"))).not.toContain("secret-token");
    await call("remove_custom_mcp", { id: "docs" });
    expect(customMcpServers().length).toBe(0);
  });
});
