/** The wakeup rules of an issue beside its page: how they stand, what can be done with each, and what goes to the server. */
import { expect, test } from "nsh/test";
import { withPart } from "../features/team/dateTimeValue";
import { controlOf, isCurrentWakeup, remaining, ruleSummary, wakeupState } from "../features/team/wakeupRules";
import { setAppLocale } from "../i18n";
import { connectionMode, credentials } from "../state/appStore";
import { changeChildDone, changeWakeup } from "../state/issueWakeups";
import { issueChildDoneByIssue } from "../state/teamP2Store";
import { linkIssuePrAction, prAutoCompleteByIssue, prsByIssue, unlinkIssuePrAction, wakeupsByIssue } from "../state/teamWaveCStore";
import type { AwbSessionCredentials, TeamIssueWakeup } from "../transport/types";

const now = Date.parse("2026-12-24T08:00:00Z");
const rule = (more: Partial<TeamIssueWakeup> = {}): TeamIssueWakeup => ({ id: "w", issue_id: "i", schedule: "", instruction: "看看", enabled: true, kind: "event", mode: "once", employee_name: "Eve", ...more });

test("a rule that is off says why", () => {
  const off = { enabled: false };
  expect([rule(), rule({ kind: "cron" }), rule({ ...off, paused_reason: "loop" }), rule({ ...off, timed_out_at: "x" }), rule({ ...off, disabled_at: "x" }), rule({ ...off, last_run_id: "r" }), rule({ ...off, kind: "at", next_fire_at: "2026-12-24T07:00:00Z" }), rule(off)].map((one) => wakeupState(one, false, now))).toEqual([
    "waiting", "scheduled", "paused", "timed_out", "disabled", "triggered", "expired", "inactive",
  ]);
  expect(wakeupState(rule(), true, now)).toBe("issue_closed");
  expect([rule(), rule({ enabled: false, last_run_status: "running" }), rule({ enabled: false, last_run_status: "completed" })].map(isCurrentWakeup)).toEqual([true, true, false]);
});

test("a time is chosen in parts", () => {
  const today = new Date(2026, 11, 24, 18);
  expect(withPart("", { day: "2030-03-01" }, today)).toBe("2030-03-01T09:00");
  expect(withPart("", { minute: "30" }, today)).toBe("2026-12-24T09:30");
  expect(withPart("2030-03-01T14:30", { hour: "08" }, today)).toBe("2030-03-01T08:30");
  expect(withPart("2030-03-01T14:30", { day: "2030-04-02" }, today)).toBe("2030-04-02T14:30");
  expect(withPart("2030-03-01T14:30", { day: null }, today)).toBe("");
});

test("one that had its turn is not simply turned on", () => {
  const control = (more: Partial<TeamIssueWakeup>, closed = false) => controlOf(rule({ enabled: false, ...more }), closed, now);
  expect(controlOf(rule(), false, now)).toBe("switch");
  expect(control({ last_run_id: "r", last_run_status: "queued" })).toBe("withdraw");
  expect(control({ last_run_id: "r", last_run_status: "completed" })).toBe("resubscribe");
  expect(control({ kind: "at", next_fire_at: "2026-12-24T07:00:00Z", disabled_at: "x" })).toBe("reschedule");
  expect(control({ mode: "continuous", disabled_at: "x" })).toBe("switch");
  expect(control({ last_run_id: "r" }, true)).toBe("switch");
});

test("the line below a rule names whom it wakes, how often, and how long it lasts", () => {
  setAppLocale("zh-CN");
  expect(ruleSummary(rule({ expires_at: "2026-12-26T11:00:00Z" }), false, now).startsWith("唤醒 Eve · 仅触发一次 · ")).toBe(true);
  expect(ruleSummary(rule({ enabled: false, disabled_at: "x" }), false, now)).toBe("唤醒 Eve · 仅触发一次 · 已关闭");
  expect(remaining("2026-12-24T07:59:00Z", now)).toBe(null);
  expect([remaining("2026-12-24T08:10:00Z", now), remaining("2026-12-24T11:30:00Z", now)].map((text) => text!.match(/\d+/)![0])).toEqual(["10", "3"]);
});

async function withServer(answer: (method: string, path: string) => unknown, run: (calls: [string, string, unknown][]) => Promise<void>): Promise<void> {
  const before = [connectionMode(), credentials(), globalThis.fetch] as const;
  const calls: [string, string, unknown][] = [];
  globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    calls.push([method, path, init?.body ? JSON.parse(init.body) : undefined]);
    return new Response(JSON.stringify({ result: answer(method, path) }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  credentials.set({ controlPlaneUrl: "https://cp.example.test", nodeAccessToken: "t", userId: "u" } as AwbSessionCredentials);
  connectionMode.set("real");
  try {
    await run(calls);
  } finally {
    connectionMode.set(before[0]);
    credentials.set(before[1]);
    globalThis.fetch = before[2];
  }
}

test("a rule is changed where the server takes it, and read again", async () => {
  await withServer(
    (method, path) => (path.endsWith("/child_done") ? { enabled: method !== "PUT", observed: { total: 2, closed: 1 } } : method === "GET" ? [{ id: "w", kind: "event", enabled: false, last_run_status: "queued", instruction: "x" }] : {}),
    async (calls) => {
      await changeWakeup(rule({ revision: 3 }), { kind: "on", rearm: true });
      await changeWakeup(rule({ revision: 3 }), { kind: "instruction", text: "新", before: { instruction: "看看", revision: 3 } });
      expect(calls.filter(([method]) => method !== "GET")).toEqual([
        ["POST", "/team/v1/issues/i/wakeups/w/enable", { revision: 3, rearm: true }],
        ["PATCH", "/team/v1/issues/i/wakeups/w/instruction", { instruction: "新", expected_instruction: "看看", revision: 3 }],
      ]);
      expect(wakeupsByIssue().i![0]).toMatchObject({ enabled: false, last_run_status: "queued" });
      await changeChildDone("i", { enabled: false });
      expect(calls.at(-1)).toEqual(["PUT", "/team/v1/issues/i/system-wakeups/child_done", { enabled: false }]);
      expect(issueChildDoneByIssue().i!.enabled).toBe(false);
    },
  );
});

test("a merge request keeps what GitLab says of it; one that was taken away comes back by its id", async () => {
  const request = { id: "p", number: 7, title: "修", html_url: "https://git.example.test/a/b/-/merge_requests/7", state: "open", repo: "a/b", repo_name: "b", ci_state: "", merge_status: "conflict", line_stats: { additions: 3, deletions: 1 } };
  await withServer(
    (method) => ({ pull_requests: method === "DELETE" ? [] : [request], auto_complete: { state: method === "DELETE" ? "none" : "waiting", workspace_enabled: true } }),
    async (calls) => {
      const session = { mode: "real" as const, creds: credentials(), issueId: "i", refreshToken: async () => credentials()! };
      await linkIssuePrAction({ ...session, which: { url: ` ${request.html_url} ` } });
      const [kept] = prsByIssue().i!;
      expect(kept).toEqual({ id: "p", title: "修", url: request.html_url, state: "open", number: 7, repo: "a/b", repo_name: "b", merge_status: "conflict", line_stats: { additions: 3, deletions: 1 } });
      expect(prAutoCompleteByIssue().i!.state).toBe("waiting");
      await unlinkIssuePrAction({ ...session, prId: "p" });
      expect([prsByIssue().i, prAutoCompleteByIssue().i!.state]).toEqual([[], "none"]);
      await linkIssuePrAction({ ...session, which: { again: kept! } });
      expect(calls.map(([method, , body]) => [method, body])).toEqual([["POST", { url: request.html_url }], ["DELETE", undefined], ["POST", { pull_request_id: "p" }]]);
    },
  );
});
