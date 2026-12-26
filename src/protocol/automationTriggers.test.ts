import { expect, test } from "nsh/test";
import { validateAutomationConfig } from "./capabilityGates";
import { isCronDueAt, nextCronAt } from "./cronSchedule";
import { webhookForServer, withWebhook } from "./soloWebhook";
import { clockAt, isTimeZone, momentOf } from "./timeZones";
import { schedulerTools } from "../desktop-tools/schedulerTools";
import { ensureDesktopToolsHostRegistered } from "../state/desktopToolsHost";
ensureDesktopToolsHostRegistered();
import { describeTiming } from "../features/solo/AutomationTiming";
import { patchAutomation } from "../state/app/automationActions";
import { connectionMode, credentials } from "../state/appStore";
import { enterDemoMode } from "../state/app/demoMode";
import { createAutomationAction, soloAutomations, soloAutomationsLoaded } from "../state/m3Store";
import { completeSchedulerRun, resetSchedulerHostState, runSchedulerTickAt, schedulerRuns } from "../state/schedulerHostStore";
import { connectWebhookOf, disconnectWebhookOf, readWebhookStatus, startWebhookWorker } from "../state/soloWebhookStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";
import type { SoloAutomationItem } from "../transport/types";

const MINUTE = 60_000;
const at = (iso: string) => new Date(iso);
const item = (more: Partial<SoloAutomationItem>): SoloAutomationItem => ({ id: "a1", name: "A", workspaceUri: "awb://w", engine: "claude-code", mode: "agent", cron: "0 9 * * *", prompt: "go", enabled: true, triggerMode: "automatic", ...more });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("nine o'clock is nine o'clock where the zone is, also when the clocks change", () => {
  expect(isCronDueAt("0 9 * * *", at("2026-01-15T14:00:00Z"), "America/New_York")).toBe(true);
  expect(isCronDueAt("0 9 * * *", at("2026-07-15T13:00:00Z"), "America/New_York")).toBe(true);
  expect(isCronDueAt("0 9 * * *", at("2026-07-15T14:00:00Z"), "America/New_York")).toBe(false);
  const next = (cron: string, after: string, zone: string) => new Date(nextCronAt(cron, at(after), zone)!).toISOString();
  expect(next("0 9 * * *", "2026-01-15T14:00:00Z", "America/New_York")).toBe("2026-01-16T14:00:00.000Z");
  // Monday in Shanghai begins on Sunday in London.
  expect(next("30 0 * * 1", "2026-12-20T00:00:00Z", "Asia/Shanghai")).toBe("2026-12-20T16:30:00.000Z");
  expect(next("15 6 * * *", "2026-12-20T00:00:00Z", "Asia/Kathmandu")).toBe("2026-12-20T00:30:00.000Z");
  // 02:30 does not exist on 8 March 2026 in New York.
  expect(next("30 2 * * *", "2026-03-08T00:00:00Z", "America/New_York")).toBe("2026-03-09T06:30:00.000Z");
  expect(momentOf({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, "America/New_York")).toBe(null);
  expect(clockAt(Date.UTC(2026, 11, 31, 20, 0), "Asia/Tokyo").year).toBe(2027);
  expect(isTimeZone("Asia/Shanghai")).toBe(true);
  expect(isTimeZone("Mars/Base")).toBe(false);
  expect(isTimeZone("")).toBe(false);
});

test("without a zone the computer's own clocks are asked, as before", () => {
  const now = new Date(2026, 11, 23, 9, 0);
  expect(isCronDueAt("0 9 * * *", now)).toBe(true);
  expect(nextCronAt("0 9 * * *", now)).toBe(new Date(2026, 11, 24, 9, 0).getTime());
});

test("an interval counts from the end of the last run and is not made up for", async () => {
  resetSchedulerHostState();
  const start = Date.UTC(2026, 11, 23, 8, 0);
  const every = item({ intervalMs: 10 * MINUTE, intervalFrom: start });
  const tick = (minutes: number, over: Partial<SoloAutomationItem> = {}) => runSchedulerTickAt(new Date(start + minutes * MINUTE), [{ ...every, ...over }], { mode: "real", creds: null, enqueueAgentPrompt: () => ({ status: "running" }) });
  try {
    expect((await tick(1)).length).toBe(0);
    const [run] = await tick(10);
    expect(run!.scheduleId).toBe("a1");
    // Still running: it is not started again, however long it takes.
    expect((await tick(40)).length).toBe(0);
    completeSchedulerRun(run!.id, "success");
    schedulerRuns.update((runs) => runs.map((entry) => ({ ...entry, finishedAt: start + 41 * MINUTE })));
    expect((await tick(50)).length).toBe(0);
    expect((await tick(51)).length).toBe(1);

    resetSchedulerHostState();
    // The app was closed for a day: a new interval begins now.
    expect((await tick(1_440)).length).toBe(0);
    expect((await tick(1_449)).length).toBe(0);
    expect((await tick(1_450)).length).toBe(1);

    resetSchedulerHostState();
    expect((await tick(5, { enabled: false })).length).toBe(0);
    expect((await tick(10)).length).toBe(0);
    expect((await tick(15)).length).toBe(1);
  } finally {
    resetSchedulerHostState();
  }
});

test("what the form refuses", () => {
  const check = (more: Record<string, unknown>) => validateAutomationConfig({ name: "A", workspaceUri: "awb://w", engine: "claude-code", mode: "agent", cron: "0 9 * * *", prompt: "go", ...more }).ok;
  expect(check({})).toBe(true);
  expect(check({ cron: "", intervalMs: 5 * MINUTE })).toBe(true);
  expect(check({ intervalMs: 1_000 })).toBe(false);
  expect(check({ timezone: "Nowhere" })).toBe(false);
  expect(check({ triggerMode: "webhook", cron: "", webhook: { source: "github", events: ["pull_request.closed"] } })).toBe(true);
  expect(check({ triggerMode: "webhook", webhook: { source: "github", events: ["not ok!"] } })).toBe(false);
  expect(describeTiming("0 9 * * *", { timezone: "Pacific/Kiritimati" })).toContain("Pacific/Kiritimati");
});

test("the server is told of every change by a higher revision, and of another sender by another connection", () => {
  const first = withWebhook(undefined, item({ triggerMode: "webhook" }));
  expect(first.webhook!.revision).toBe(1);
  expect(/^[0-9a-f-]{36}$/.test(first.webhook!.id)).toBe(true);
  const same = withWebhook(first, { ...first, name: "B" });
  expect(same.webhook!.revision).toBe(1);
  const paused = withWebhook(first, { ...first, enabled: false });
  expect(paused.webhook!.revision).toBe(2);
  expect(webhookForServer(paused)!.enabled).toBe(false);
  const events = withWebhook(paused, { ...paused, webhook: { source: "github", events: [" Push", "push", "issues.opened"] } });
  expect(events.webhook!.events.join()).toBe("issues.opened,push");
  expect(events.webhook!.revision).toBe(3);
  const other = withWebhook(events, { ...events, webhook: { source: "generic", events: [] } });
  expect(other.webhook!.connectionId === events.webhook!.connectionId).toBe(false);
  expect(other.webhook!.id).toBe(first.webhook!.id);
  expect(withWebhook(other, { ...other, triggerMode: "manually" }).webhook).toBe(undefined);
  expect(webhookForServer(item({}))).toBe(null);
});

/** Says what `awb_cp/solo_webhooks.py` says. */
function server() {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const state = { ready: [] as unknown[], running: [] as unknown[], claimed: true, down: false };
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = String(typeof input === "string" ? input : (input as { url: string }).url).replace(/^https?:\/\/[^/]+\/me\/solo-webhooks\//, "");
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method: init?.method ?? "GET", path, body });
    if (state.down) throw new Error("offline");
    const view = { path: "/hooks/solo-automations/abc", connection_id: body.connection_id, enabled: true, source: body.source, deliveries: [] };
    const result = path.endsWith("/connect")
      ? { ...view, secret: "s3cret" }
      : path.endsWith("/poll")
        ? { ready: state.ready.splice(0), running: [...state.running] }
        : path.endsWith("/claim")
          ? { claimed: state.claimed }
          : path.endsWith("/finish")
            ? { ok: true }
            : { ...view, connection_id: soloAutomations()[0]?.webhook?.connectionId };
    return new Response(JSON.stringify({ result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, state, end: () => void (globalThis.fetch = before) };
}

async function signedIn(run: (from: ReturnType<typeof server>) => Promise<void>): Promise<void> {
  enterDemoMode();
  resetSchedulerHostState();
  soloAutomations.set([]);
  connectionMode.set("real");
  credentials.set({ ...DEMO_CREDENTIALS, controlPlaneUrl: "http://cp.test/", nodeUrl: "http://node.test" });
  const from = server();
  try {
    await run(from);
  } finally {
    from.end();
    soloAutomations.set([]);
    soloAutomationsLoaded.set(false);
    resetSchedulerHostState();
    enterDemoMode();
  }
}

const make = (more: Record<string, unknown> = {}) => createAutomationAction({ name: "On push", workspaceUri: "awb://w", engine: "claude-code", mode: "script", triggerMode: "webhook", cron: "", prompt: "true", webhook: { source: "github", events: ["push"] }, ...more });

test("an address is made, shown and ended for this computer", async () => {
  await signedIn(async ({ calls }) => {
    expect(make().ok).toBe(true);
    const made = soloAutomations()[0]!;
    const connected = await connectWebhookOf(made.id, false);
    expect(connected.url).toBe("http://cp.test/hooks/solo-automations/abc");
    expect(connected.secret).toBe("s3cret");
    const sent = calls[0]!;
    expect(/^[a-f0-9]{64}\/connect$/.test(sent.path)).toBe(true);
    expect(Object.keys(sent.body).sort().join()).toBe("connection_id,enabled,events,id,revision,rotate,source");
    expect((await readWebhookStatus(made))!.url).toBe(connected.url);
    await disconnectWebhookOf(made);
    expect(calls.at(-1)!.method).toBe("DELETE");
    expect(calls.at(-1)!.path.endsWith(`/schedules/${made.webhook!.id}`)).toBe(true);
    // The same computer every time.
    expect(new Set(calls.map((call) => call.path.split("/")[0])).size).toBe(1);
  });
});

test("an event is claimed, run once and reported; before the automations are read nothing is said", async () => {
  await signedIn(async ({ calls, state }) => {
    make();
    const { webhook } = soloAutomations()[0]!;
    const stop = startWebhookWorker(20);
    await pause(60);
    // Said too early, the server would forget every connection.
    expect(calls.length).toBe(0);
    state.ready.push({ schedule_id: webhook!.id, connection_id: webhook!.connectionId, revision: 1 });
    soloAutomationsLoaded.set(true);
    await pause(150);
    stop();
    const claims = calls.filter((call) => call.path.endsWith("/claim"));
    expect(claims.length).toBe(1);
    const runId = String(claims[0]!.body.run_id);
    expect(schedulerRuns()[0]!.id).toBe(runId);
    expect(schedulerRuns()[0]!.clockSource).toBe("webhook");
    const finished = calls.filter((call) => call.path.endsWith("/finish"));
    expect(finished.length).toBe(1);
    expect(finished[0]!.body.run_id).toBe(runId);
    expect(finished[0]!.body.state).toBe(schedulerRuns()[0]!.status);
  });
});

test("a run nobody here knows of is reported as interrupted, and one refused is not run", async () => {
  await signedIn(async ({ calls, state }) => {
    make();
    const { webhook } = soloAutomations()[0]!;
    const offer = { schedule_id: webhook!.id, connection_id: webhook!.connectionId, revision: 1 };
    state.claimed = false;
    state.ready.push(offer);
    state.running.push({ ...offer, run_id: "11111111-1111-4111-8111-111111111111" });
    soloAutomationsLoaded.set(true);
    const stop = startWebhookWorker(10_000);
    await pause(60);
    stop();
    expect(schedulerRuns().length).toBe(0);
    expect(calls.filter((call) => call.path.endsWith("/finish")).map((call) => call.body.state).join()).toBe("interrupted");
  });
});

test("an agent sets a zone, an interval or a webhook, and takes them back", async () => {
  await signedIn(async () => {
    const tools = schedulerTools.open({ sessionId: "s1", engine: "claude-code" } as never);
    const ask = async (name: string, input: Record<string, unknown>) => JSON.parse(((await tools.call(name, input)) as { content: Array<{ text: string }> }).content[0]!.text) as { data?: Record<string, unknown>; ok?: boolean };
    const made = (await ask("schedule_create", { name: "A", prompt: "go", cronExpr: "0 9 * * *", recurring: true, timezone: "America/New_York" })).data!;
    expect(made.timezone).toBe("America/New_York");
    const nyClock = clockAt(Number(made.nextFireAt), "America/New_York");
    expect([nyClock.hour, nyClock.minute]).toEqual([9, 0]);
    expect(JSON.stringify(await ask("schedule_update", { id: made.id, timezone: "Nowhere" }))).toContain("INVALID_PARAMS");
    const spaced = (await ask("schedule_update", { id: made.id, intervalMs: 600_000 })).data!;
    expect(spaced.intervalMs).toBe(600_000);
    expect(Math.abs(Number(spaced.nextFireAt) - Date.now() - 600_000) < 5_000).toBe(true);
    expect((await ask("schedule_update", { id: made.id, intervalMs: null })).data!.intervalMs).toBe(null);
    const hooked = (await ask("schedule_update", { id: made.id, webhookTrigger: { source: "generic", events: [] } })).data!;
    expect(hooked.manual).toBe(true);
    expect(hooked.nextFireAt).toBe(null);
    expect(JSON.stringify(hooked.webhookTrigger)).toBe('{"source":"generic","events":[]}');
    // Another change leaves it alone.
    expect((await ask("schedule_update", { id: made.id, name: "B", manual: true })).data!.webhookTrigger === null).toBe(false);
    expect((await ask("schedule_update", { id: made.id, webhookTrigger: null, manual: false })).data!.manual).toBe(false);
    expect(JSON.stringify(await ask("schedule_create", { name: "C", prompt: "go", recurring: true }))).toContain("INVALID_PARAMS");
    patchAutomation(String(made.id), { enabled: false });
  });
});
