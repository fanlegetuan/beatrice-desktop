/**
 * What an effect loads on its own must not start that effect again: the framework only stops such a loop after a
 * million runs, each with a request, and the window hangs until then.
 */
import { effect, signal } from "nsh";
import { expect, test } from "nsh/test";
import { loadTeamProfileState, resetTeamProfileState } from "../features/settings/TeamProfileFieldsSection";
import { connectionMode, credentials } from "../state/app/coreSignals";
import { loadEmployeeChannelsAction } from "../state/teamChannelsStore";
import { chooseUsageScope, loadNodeHistory, loadUsageHistory, loadUsageRanking, usageRanking } from "../state/usageHistoryStore";
import type { AwbSessionCredentials } from "../transport/types";

const creds = { userId: "u", controlPlaneUrl: "https://cp.example", nodeAccessToken: "t", nodeUrl: "https://n.example" } as AwbSessionCredentials;
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/** How often `load`, called by an effect, asks the server. Stops counting when it clearly does not end. */
async function requestsOf(status: number, answer: unknown, load: () => void): Promise<number> {
  const real = globalThis.fetch;
  const before = { mode: connectionMode(), creds: credentials() };
  let requests = 0;
  let runs = 0;
  const active = signal(true);
  globalThis.fetch = (async () => {
    requests += 1;
    return new Response(JSON.stringify(answer), { status });
  }) as typeof fetch;
  connectionMode.set("real");
  credentials.set(creds);
  try {
    effect(() => {
      if (!active()) return;
      runs += 1;
      if (runs <= 20) load();
    });
    await settle();
    return requests;
  } finally {
    runs = 1_000;
    active.set(false);
    globalThis.fetch = real;
    credentials.set(before.creds);
    connectionMode.set(before.mode);
  }
}

test("the usage page reads each part once", async () => {
  expect(await requestsOf(200, { result: { tasks: [], errors: [] } }, () => void loadUsageRanking("2026-12-01", "2026-12-22"))).toBe(1);
  expect(usageRanking().loading).toBe(false);
  expect(await requestsOf(200, { result: { daily_by_engine_model: [], errors: [] } }, () => void loadUsageHistory())).toBe(1);
  expect(await requestsOf(200, { result: { members: [], avatars: {} } }, () => void loadNodeHistory())).toBe(1);
  chooseUsageScope("personal");
});

test("the usage page does not repeat what failed", async () => {
  expect(await requestsOf(500, { detail: "no" }, () => void loadUsageRanking("2026-12-01", "2026-12-22"))).toBe(1);
  expect(usageRanking().failed).toBe(true);
});

test("the integrations of a digital employee are read once", async () => {
  expect(await requestsOf(200, { installations: [] }, () => void loadEmployeeChannelsAction("real", creds, "s", "e"))).toBe(1);
});

test("a profile that cannot be read is not asked for again and again", async () => {
  resetTeamProfileState();
  expect(await requestsOf(500, { detail: "no" }, () => void loadTeamProfileState("real", creds))).toBe(1);
  resetTeamProfileState();
});
