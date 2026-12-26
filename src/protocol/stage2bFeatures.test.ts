/**
 * Stage 2B contract & unit tests:
 *  - Goal detail work log (`ledger`) & expandable rounds (`buildMilestoneTree`, `roundRuns`, `fetchGoalDetail`)
 *  - Autopilot schedule model (`fromCron`/`toCron`, `describeSchedule`) & delivery/attempt parsing (`fetchAutopilotRuns`)
 *  - Solo sidebar inbox mode (`taskInboxSection`, `taskSnoozeUntil`, `soloInboxStore` owner isolation)
 */
import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { describeSchedule, fromCron, toCron } from "../features/team/autopilotScheduleModel";
import { canReplayDelivery } from "../features/team/AutopilotDeliveryDialog";
import { buildMilestoneTree, isIterationLive, roundRuns } from "../features/team/goalWorkModel";
import {
  INDEFINITE_SNOOZE_UNTIL,
  computeSnoozeUntil,
  taskInboxSection,
  taskSnoozeUntil,
} from "../features/solo/soloInboxModel";
import {
  getSoloInboxSessionSnoozeState,
  hydrateSoloInboxForOwner,
  resetSoloInboxState,
  setSoloInboxMode,
  snoozeSoloSession,
  soloInboxMode,
} from "../state/soloInboxStore";
import { fetchAutopilotRuns, fetchGoalDetail } from "../transport/team/orgApi";
import type { AwbSessionCredentials, TeamGoalIteration, TeamGoalRun } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example",
  userId: "u-1",
  username: "tester",
  displayName: "Tester",
  nodeId: "n-1",
  nodeUrl: "https://node.example",
  nodeAccessToken: "tok",
  nodeExpiresAt: Date.now() + 3_600_000,
};

function withMockFetch(
  handler: (url: string) => unknown,
  fn: () => Promise<void>,
): Promise<void> {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url: string }) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const payload = handler(url);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

test("Stage 2B Goal: fetchGoalDetail parses ledger groups and iteration run links", async () => {
  await withMockFetch(
    () => ({
      id: "g-1",
      title: "Ship parity",
      status: "running",
      iterations: [
        {
          id: "it-1",
          seq: 1,
          role: "work",
          run_id: "r-leader",
          evaluation_run_id: "r-eval",
          reasons: ["manual"],
          phase: "done",
          submission: "Audit complete",
          passed: 2,
          total: 3,
          next: { action: "wait", issues: ["iss-1"], reason: "waiting CI" },
          tokens: 1200,
          started_at: "2026-12-20T09:00:00Z",
          finished_at: "2026-12-20T10:00:00Z",
        },
      ],
      ledger: {
        milestones: [
          { id: "m-2", goal_id: "g-1", kind: "milestone", title: "Child", detail: "", status: "done", parent_id: "m-1", position: 1, iteration_id: "it-1" },
          { id: "m-1", goal_id: "g-1", kind: "milestone", title: "Root", detail: "top", status: "in_progress", parent_id: null, position: 0, iteration_id: "it-1" },
        ],
        attempts: [
          { id: "a-1", goal_id: "g-1", kind: "attempt", title: "Retry WS", detail: "worked after backoff", status: "worked", parent_id: null, position: 0, iteration_id: "it-1" },
        ],
        facts: [
          { id: "f-1", goal_id: "g-1", kind: "fact", title: "Windows proxy", detail: "127.0.0.1:7897", status: "", parent_id: null, position: 0, iteration_id: null },
        ],
      },
    }),
    async () => {
      const res = await fetchGoalDetail(CREDS, "g-1");
      expect(res.goal.ledger?.milestones.length).toBe(2);
      expect(res.goal.ledger?.attempts[0]?.detail).toBe("worked after backoff");
      expect(res.goal.ledger?.facts[0]?.title).toBe("Windows proxy");
      expect(res.goal.iterations?.[0]?.run_id).toBe("r-leader");
      expect(res.goal.iterations?.[0]?.evaluation_run_id).toBe("r-eval");
      expect(res.goal.iterations?.[0]?.next?.action).toBe("wait");

      const tree = buildMilestoneTree(res.goal.ledger?.milestones ?? []);
      expect(tree.length).toBe(1);
      expect(tree[0]?.entry.id).toBe("m-1");
      expect(tree[0]?.children[0]?.entry.id).toBe("m-2");
    },
  );
});

test("Stage 2B Goal: roundRuns orders leader -> task runs in window -> evaluation", () => {
  const it: TeamGoalIteration = {
    id: "it-1",
    seq: 1,
    role: "work",
    run_id: "r-leader",
    evaluation_run_id: "r-eval",
    phase: "done",
    started_at: "2026-12-20T09:00:00Z",
    finished_at: "2026-12-20T10:00:00Z",
  };
  const baseRun = {
    employee_name: "Emp",
    status: "completed",
    started_at: "2026-12-20T09:10:00Z",
  };
  const runs: TeamGoalRun[] = [
    { ...baseRun, id: "r-eval", issue_id: "", created_at: "2026-12-20T09:50:00Z" },
    { ...baseRun, id: "r-task-2", issue_id: "iss-2", created_at: "2026-12-20T09:30:00Z" },
    { ...baseRun, id: "r-task-old", issue_id: "iss-old", created_at: "2026-12-20T08:00:00Z" },
    { ...baseRun, id: "r-leader", issue_id: "", created_at: "2026-12-20T09:00:00Z" },
    { ...baseRun, id: "r-task-1", issue_id: "iss-1", created_at: "2026-12-20T09:10:00Z" },
  ];
  const ordered = roundRuns(it, runs);
  expect(ordered.map((x) => `${x.role}:${x.run.id}`)).toEqual([
    "leader:r-leader",
    "task:r-task-1",
    "task:r-task-2",
    "evaluation:r-eval",
  ]);
  expect(isIterationLive({ ...it, phase: "evaluating" }, "running")).toBe(true);
  expect(isIterationLive({ ...it, phase: "evaluating" }, "achieved")).toBe(false);
});

test("Stage 2B Autopilot: schedule fromCron/toCron round-trips and describeSchedule formats presets", () => {
  const cases = [
    "0 9 * * *",
    "30 14 * * 1-5",
    "0 10 * * 1,3,5",
    "15 8 1 * *",
    "0 9 1 6 *",
    "0 9-18/2 * * *",
    "*/15 * * * *",
  ];
  for (const cron of cases) {
    const parsed = fromCron(cron);
    expect(parsed.repeat).not.toBe("custom");
    expect(toCron(parsed)).toBe(cron);
    expect(Boolean(describeSchedule(cron))).toBe(true);
  }
  expect(fromCron("0 9 * 1-6/2 1").repeat).toBe("custom");
});

test("Stage 2B Autopilot: fetchAutopilotRuns maps attempts, failure_code, and webhook metadata", async () => {
  await withMockFetch(
    () => ({
      runs: [
        {
          id: "ar-1",
          source: "webhook",
          status: "failed",
          run_id: "run-2",
          run_status: "failed",
          failure_code: "environment_prepare_failed",
          failure_reason: "clone failed",
          event: "merge_request",
          dedupe_key: "dk-1",
          signature_status: "valid",
          response_status: 200,
          attempt_count: 2,
          triggered_at: "2026-12-20T09:00:00Z",
          attempts: [
            { run_id: "run-1", status: "failed", at: "2026-12-20T09:00:00Z", completed_at: "2026-12-20T09:01:00Z", failure_code: "timeout", failure_reason: "timed out" },
            { run_id: "run-2", status: "failed", at: "2026-12-20T09:05:00Z", completed_at: "2026-12-20T09:06:00Z", failure_code: "environment_prepare_failed", failure_reason: "clone failed" },
          ],
          trigger_payload: { event: "merge_request", eventPayload: { iid: 42 } },
        },
      ],
    }),
    async () => {
      const runs = await fetchAutopilotRuns(CREDS, "ap-1");
      expect(runs.length).toBe(1);
      const r = runs[0]!;
      expect(r.failure_code).toBe("environment_prepare_failed");
      expect(r.signature_status).toBe("valid");
      expect(r.attempt_count).toBe(2);
      expect(r.attempts?.length).toBe(2);
      expect(r.attempts?.[0]?.run_id).toBe("run-1");
      expect(canReplayDelivery(r)).toBe(true);
      expect(canReplayDelivery({ ...r, status: "rejected" })).toBe(false);
      expect(canReplayDelivery({ ...r, run_status: "queued" })).toBe(false);
    },
  );
});

test("Stage 2B Solo Inbox: taskInboxSection, snooze expiry, and owner-scoped persistence", async () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  expect(taskInboxSection({ status: "archived" }, { waiting: true, running: false }, now)).toBe("archived");
  expect(
    taskInboxSection(
      { status: "active", snoozedAt: "2026-12-24T10:00:00Z", snoozedUntil: INDEFINITE_SNOOZE_UNTIL },
      { waiting: false, running: false },
      now,
    ),
  ).toBe("snoozed");
  expect(
    taskSnoozeUntil({
      snoozedAt: "2026-12-24T10:00:00Z",
      snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
      userSendAt: "2026-12-24T11:00:00Z",
    }),
  ).toBe(0);
  expect(taskInboxSection({ status: "active" }, { waiting: false, running: true }, now)).toBe("working");
  expect(taskInboxSection({ status: "active" }, { waiting: false, running: false, following: true, unread: false }, now)).toBe("working");
  expect(taskInboxSection({ status: "active" }, { waiting: false, running: false, following: true, unread: true }, now)).toBe("inbox");
  expect(computeSnoozeUntil("indefinite", now)).toBe(INDEFINITE_SNOOZE_UNTIL);

  await Storage.removeItem("beatrice.solo-inbox.view:owner-a");
  await Storage.removeItem("beatrice.solo-inbox.view:owner-b");
  await hydrateSoloInboxForOwner("owner-a");
  expect(soloInboxMode()).toBe(false);
  setSoloInboxMode(true);
  snoozeSoloSession("sess-1", INDEFINITE_SNOOZE_UNTIL, now);
  expect(getSoloInboxSessionSnoozeState("sess-1").snoozedUntil).toBe(INDEFINITE_SNOOZE_UNTIL);

  // Switching owner isolates mode & snoozes cleanly.
  await hydrateSoloInboxForOwner("owner-b");
  expect(soloInboxMode()).toBe(false);
  expect(getSoloInboxSessionSnoozeState("sess-1").snoozedUntil).toBe(null);

  // Switching back restores owner-a state from Storage.
  await hydrateSoloInboxForOwner("owner-a");
  expect(soloInboxMode()).toBe(true);
  expect(getSoloInboxSessionSnoozeState("sess-1").snoozedUntil).toBe(INDEFINITE_SNOOZE_UNTIL);
  resetSoloInboxState();
});
