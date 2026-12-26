import { expect, test } from "nsh/test";
import { waitUntil } from "./fixtures/waitUntil";
import { activeSpaceId, connectionMode, credentials } from "../state/appStore";
import { enterDemoMode } from "../state/app/demoMode";
import { oneAtATime } from "../state/oneAtATime";
import { chatDraftRestoresOf, chatInteractionsOf, chatPendingOf, chatWakeupsOf, loadChatP2StateAction, manageChatQueueAction, resetTeamP2State } from "../state/teamP2Store";
import { isAwaited, loadRealTeamDomain, refreshSpaceAutopilotsAction, resetTeamDomainState, spaceAutopilots, spaceEmployees, spaceGoals, spaceIssues, teamChats, teamEmployeesError, teamIssuesLoading } from "../state/teamStore";
import { goalRunsById, openGoalDetailAction, projectActivityById, projectProgressById, openProjectDetailAction, refreshOpenTeamDetails, selectedGoalDetailId, selectedProjectDetailId } from "../state/teamWaveCStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";

const CREDS = { ...DEMO_CREDENTIALS, nodeUrl: "http://node.test", controlPlaneUrl: "http://cp.test" };
const same = async () => CREDS;

type Answers = Record<string, unknown>;

/** Answers by the end of the address; what is not listed answers with an empty list, an `Error` fails. */
async function withServer(answers: () => Answers, run: () => Promise<void>): Promise<void> {
  const before = globalThis.fetch;
  enterDemoMode();
  connectionMode.set("real");
  credentials.set(CREDS);
  resetTeamDomainState();
  resetTeamP2State();
  globalThis.fetch = (async (input: unknown) => {
    const path = String(typeof input === "string" ? input : (input as { url: string }).url).replace(/^https?:\/\/[^/]+/, "").split("?")[0]!;
    const key = Object.keys(answers()).find((end) => path.endsWith(end));
    const answer = key ? answers()[key] : [];
    const value = typeof answer === "function" ? await (answer as () => Promise<unknown>)() : answer;
    if (value instanceof Error) throw value;
    return new Response(JSON.stringify({ result: value }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = before;
    resetTeamDomainState();
    resetTeamP2State();
    enterDemoMode();
  }
}

test("a refresh that fails leaves the employees and chats as they were, but never those of another space", async () => {
  let down = false;
  const answers = () => ({
    "/employees": down ? new Error("offline") : [{ id: "emp-1", name: "Ada", engine: "claude", model: "m" }],
    "/chats": down ? new Error("offline") : [{ id: "chat-1", title: "Hello", employee_id: "emp-1", status: "active" }],
  });
  await withServer(answers, async () => {
    activeSpaceId.set("sp-1");
    await loadRealTeamDomain(CREDS, "sp-1", same);
    expect(spaceEmployees().map((e) => e.id).join()).toBe("emp-1");
    expect(teamChats().map((c) => c.id).join()).toBe("chat-1");
    down = true;
    await loadRealTeamDomain(CREDS, "sp-1", same);
    expect(spaceEmployees().map((e) => e.id).join()).toBe("emp-1");
    expect(teamChats().map((c) => c.id).join()).toBe("chat-1");
    activeSpaceId.set("sp-2");
    await loadRealTeamDomain(CREDS, "sp-2", same);
    expect(spaceEmployees().length).toBe(0);
    expect(teamChats().length).toBe(0);
  });
});

test("each list shows as it arrives, and what is not there yet is loading rather than empty", async () => {
  let letGoalsGo: () => void = () => {};
  let goals = new Promise<void>((resolve) => {
    letGoalsGo = resolve;
  });
  let employees: unknown = [{ id: "emp-1", name: "Ada", engine: "claude", model: "m" }];
  const answers = () => ({
    "/goals": async () => (await goals, [{ id: "goal-1", title: "Ship", status: "running" }]),
    "/issues": [{ id: "iss-1", identifier: "A-1", title: "One" }],
    "/employees": employees,
  });
  await withServer(answers, async () => {
    activeSpaceId.set("sp-1");
    const first = loadRealTeamDomain(CREDS, "sp-1", same);
    expect(isAwaited("employees")).toBe(true);
    await waitUntil(() => spaceEmployees().length === 1 && spaceIssues().length === 1 && !teamIssuesLoading() && !isAwaited("employees"), {
      label: "employees and issues arrived before goals",
    });
    expect(spaceEmployees().length).toBe(1);
    expect(spaceIssues().length).toBe(1);
    expect(teamIssuesLoading()).toBe(false);
    expect(isAwaited("employees")).toBe(false);
    expect(isAwaited("goals")).toBe(true);
    letGoalsGo();
    await first;
    expect(spaceGoals().length).toBe(1);
    expect(isAwaited("goals")).toBe(false);

    // Read again, nothing is awaited: what is shown stays until the answer is there.
    goals = new Promise<void>((resolve) => {
      letGoalsGo = resolve;
    });
    employees = new Error("offline");
    const again = loadRealTeamDomain(CREDS, "sp-1", same);
    expect(isAwaited("goals")).toBe(false);
    await waitUntil(() => Boolean(teamEmployeesError()?.includes("offline")), {
      label: "offline employee error surfaced",
    });
    expect(spaceGoals().length).toBe(1);
    expect(teamEmployeesError()).toContain("offline");

    // Another space: at once nothing of the first one, and its late answer does not come through.
    activeSpaceId.set("sp-2");
    employees = [];
    const other = loadRealTeamDomain(CREDS, "sp-2", same);
    expect([spaceGoals().length, spaceEmployees().length, spaceIssues().length].join()).toBe("0,0,0");
    expect(teamEmployeesError()).toBe(null);
    expect(isAwaited("goals")).toBe(true);
    letGoalsGo();
    await Promise.all([again, other]);
    expect(isAwaited("goals")).toBe(false);
    expect(spaceEmployees().length).toBe(0);
  });
});

test("an open goal keeps its rounds when the lists are read again, and is read again itself", async () => {
  let round = 1;
  const goal = { id: "goal-1", title: "Ship", status: "running", done_when: "done" };
  const answers = () => ({
    "/goals/goal-1/runs": [{ id: `run-${round}`, status: "completed" }],
    "/goals/goal-1": { ...goal, iterations: Array.from({ length: round }, (_, i) => ({ id: `it-${i + 1}`, seq: i + 1 })), evaluation: { verdict: "not_met", items: [] } },
    "/goals": [goal],
  });
  await withServer(answers, async () => {
    activeSpaceId.set("sp-1");
    await loadRealTeamDomain(CREDS, "sp-1", same);
    await openGoalDetailAction("real", CREDS, "goal-1", same, { forceOpen: true });
    expect(spaceGoals()[0]?.iterations?.length).toBe(1);
    await loadRealTeamDomain(CREDS, "sp-1", same);
    expect(spaceGoals()[0]?.iterations?.length).toBe(1);
    expect(spaceGoals()[0]?.evaluation?.verdict).toBe("not_met");
    round = 2;
    await refreshOpenTeamDetails(CREDS, same);
    expect(spaceGoals()[0]?.iterations?.length).toBe(2);
    expect(goalRunsById()["goal-1"]?.[0]?.id).toBe("run-2");
    selectedGoalDetailId.set(null);
  });
});

test("an open project follows the server; older activity that was opened stays, and a failure is not 0 %", async () => {
  let down = false;
  let newest = 3;
  const entry = (n: number) => ({ id: `act-${n}`, action: "commented", created_at: "2026-12-23T00:00:00Z" });
  const answers = () => ({
    "/projects/proj-1/progress": down ? new Error("offline") : { scope: 4, completed: 2, started: 1 },
    "/projects/proj-1/activity": down ? new Error("offline") : { entries: [entry(newest), entry(newest - 1)], next_cursor: "more" },
  });
  await withServer(answers, async () => {
    await openProjectDetailAction("real", CREDS, "proj-1", same, { forceOpen: true });
    projectActivityById.update((m) => ({ ...m, "proj-1": [...(m["proj-1"] ?? []), { ...m["proj-1"]![0]!, id: "act-1" }] }));
    newest = 4;
    await refreshOpenTeamDetails(CREDS, same);
    expect(projectActivityById()["proj-1"]?.map((a) => a.id).join()).toBe("act-4,act-3,act-2,act-1");
    down = true;
    await refreshOpenTeamDetails(CREDS, same);
    expect(projectProgressById()["proj-1"]?.completed).toBe(2);
    expect(projectActivityById()["proj-1"]?.length).toBe(4);
    selectedProjectDetailId.set(null);
  });
});

test("the versions of an automation's rules survive the refresh of the list", async () => {
  const answers = () => ({ "/autopilots": [{ id: "ap-1", title: "Nightly", status: "active" }] });
  await withServer(answers, async () => {
    activeSpaceId.set("sp-1");
    await loadRealTeamDomain(CREDS, "sp-1", same);
    spaceAutopilots.update((list) => list.map((ap) => ({ ...ap, rule_versions: [{ version: 1 }] as never })));
    await refreshSpaceAutopilotsAction(CREDS, "sp-1", same);
    expect(spaceAutopilots()[0]?.rule_versions?.length).toBe(1);
  });
});

test("what waits in one chat never shows in another, however late its answer comes", async () => {
  let answerA: () => void = () => {};
  const slow = new Promise<void>((resolve) => {
    answerA = resolve;
  });
  const question = (id: string) => ({ interactions: [{ id, kind: "tool_permission", status: "pending", request: {} }], generation: "g", revision: 1 });
  const answers = () => ({
    "/chats/a/pending": async () => (await slow, { run_id: "run-a", status: "running", queued: [{ run_id: "q-a", content: "x" }] }),
    "/chats/a/interactions": async () => (await slow, question("ask-a")),
    "/chats/b/pending": { run_id: "run-b", status: "running", queued: [{ run_id: "q-b", content: "y" }] },
    "/chats/b/interactions": question("ask-b"),
  });
  await withServer(answers, async () => {
    const first = loadChatP2StateAction("real", CREDS, "sp-1", "a", same);
    await loadChatP2StateAction("real", CREDS, "sp-1", "b", same);
    answerA();
    await first;
    expect(chatPendingOf("b")?.run_id).toBe("run-b");
    expect(chatPendingOf("a")?.run_id).toBe("run-a");
    expect(chatInteractionsOf("b").interactions.map((it) => it.id).join()).toBe("ask-b");
    await manageChatQueueAction("real", CREDS, "a", { kind: "cancel" }, same);
    expect(chatPendingOf("a")?.queued.length).toBe(0);
    expect(chatPendingOf("b")?.queued.length).toBe(1);
    // A chat nobody has read yet has nothing.
    expect(chatPendingOf("c")?.run_id ?? null).toBe(null);
    expect(chatWakeupsOf("c").length + chatDraftRestoresOf("c").length).toBe(0);
  });
});

test("events faster than answers still get an answer, and one last time after the last event", async () => {
  const errors: unknown[] = [];
  const refresh = oneAtATime((err) => errors.push(err), 200);
  let running = 0;
  let most = 0;
  let done = 0;
  const work = async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    running -= 1;
    done += 1;
  };
  for (let i = 0; i < 10; i += 1) {
    refresh(work);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const before = done;
  await waitUntil(() => done > before && running === 0, { label: "trailing coalesced refresh completed" });
  expect(before > 0).toBe(true);
  expect(most).toBe(1);
  expect(done < 10 && done > before).toBe(true);

  refresh(async () => {
    throw new Error("no");
  });
  refresh(() => new Promise<void>(() => {}));
  await waitUntil(() => errors.length === 1, { label: "failing refresh error reported" });
  const last = done;
  refresh(work);
  await waitUntil(() => done === last + 1, { label: "post-timeout refresh completed" });
  expect(errors.length).toBe(1);
  expect((errors[0] as Error).message).toBe("no");
  expect(done).toBe(last + 1);
});
