/**
 * Solo turns end to end through the store, against a simulated node: output after a turn's result,
 * retrying a fork whose first send failed, steering a session that is not on screen, rewinding, and automations.
 */
import { BeatriceStore } from "beatrice-native";
import { describe, expect, test } from "nsh/test";
import { closeAllLiveAgents, setAgentConnectSocketForTesting } from "../agent/agentManager";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../state/app/coreSignals";
import {
  activeSessionId,
  activeWorkspaceId,
  commitRewindAction,
  composerDraft,
  connectionMode,
  credentials,
  editLastUserMessageAndResend,
  forkSessionAtMessage,
  messagesBySession,
  openRewindPreview,
  resetAccountScopedStores,
  selectSoloSession,
  sendSoloMessage,
  sessions,
  steerActiveTurn,
  stopStreaming,
  switchWorkspaceGitBranch,
  workspaces,
} from "../state/appStore";
import { isCronDueAt, isValidCron } from "./cronSchedule";
import { hydrateRemoteSoloSessionMessages } from "../state/app/soloSessionHistory";
import { finishTurnSavepoint, planFileRestore, startTurnSavepoint } from "../state/app/turnSavepoints";
import { runAutomationInSolo, runDueAutomations } from "../state/app/automationActions";
import { soloAutomations, soloView } from "../state/m3Store";
import { resetSchedulerHostState, schedulerRuns, stopSchedulerHostLoop } from "../state/schedulerHostStore";
import { queuedMessagesBySession, removeQueuedMessage, rewindPreviewModal } from "../state/soloInteractionStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";
import type { SavepointEntry, SoloAutomationItem, SoloMessage, SoloSessionItem } from "../transport/types";

type Frame = { id?: number; method?: string; params?: Record<string, unknown> };

async function withNode(
  onStart: (attempt: number, params: Record<string, unknown>) => unknown,
  run: (node: { frames: Frame[]; rpcs: Frame[]; emit: (serverSession: string, message: unknown) => void; settle: () => Promise<void> }) => Promise<void>,
  onRpc: (method: string, params: Record<string, unknown>) => unknown = () => undefined,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const frames: Frame[] = [];
  const rpcs: Frame[] = [];
  const emitters = new Map<string, (text: string) => void>();
  let created = 0;
  let starts = 0;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    const body = String((input as { url?: string }).url ?? input).endsWith("/rpc") ? JSON.parse(String(init?.body)) : {};
    const params = body.params ?? {};
    if (body.method) rpcs.push({ method: body.method, params });
    const answer = await onRpc(body.method, params);
    if (answer instanceof Error) {
      return new Response(JSON.stringify({ error: answer.message, code: answer.message }), { status: 400 });
    }
    const result =
      answer ??
      (body.method === "session_create"
        ? { id: `srv-${++created}`, workspace_name: params.workspace, engine: "claude-code", resume_id: null }
        : body.method === "session_get"
          ? { id: params.session_id, workspace_name: "proj", engine: "claude-code", resume_id: null }
          : body.method === "workspace_get"
            ? { name: "proj", path: "/srv/proj" }
            : {});
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  setAgentConnectSocketForTesting((async (args: { path: string; onText: (t: string) => void }) => {
    const serverSession = new URL(args.path, "http://x").searchParams.get("session_id") ?? "";
    const write = (frame: unknown) => args.onText(`${JSON.stringify(frame)}\n`);
    emitters.set(serverSession, (text) => args.onText(text));
    return {
      async sendText(text: string) {
        const frame = JSON.parse(text) as Frame;
        frames.push(frame);
        if (!frame.method) return;
        const result = frame.method === "query/start" ? onStart(++starts, frame.params ?? {}) : { ok: true };
        queueMicrotask(() =>
          write({ type: "response", id: frame.id, ...(result instanceof Error ? { error: { code: "SDK_ERROR", message: result.message } } : { result }) }),
        );
      },
      async close() {},
    };
  }) as never);
  setNativeStoreForTesting(BeatriceStore.openPath(":memory:"));
  await closeAllLiveAgents();
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set({ ...DEMO_CREDENTIALS, nodeExpiresAt: Date.now() + 3_600_000 });
  workspaces.set([{ id: "ws", name: "proj", rootUri: "awb://proj", kind: "awb", updatedAt: 1 }]);
  activeWorkspaceId.set("ws");
  try {
    await run({
      frames,
      rpcs,
      emit: (serverSession, message) =>
        emitters.get(serverSession)?.(`${JSON.stringify({ type: "notification", method: "query/event", params: { message } })}\n`),
      settle: () => new Promise((r) => setTimeout(r, 20)),
    });
  } finally {
    globalThis.fetch = originalFetch;
    setAgentConnectSocketForTesting(undefined);
    await closeAllLiveAgents();
    resetAccountScopedStores();
    setNativeStoreForTesting(null);
  }
}

const session = (id: string): SoloSessionItem => ({
  id,
  workspaceId: "ws",
  title: id,
  engine: "claude-code",
  model: "claude-sonnet-4-6",
  permissionMode: "default",
  updatedAt: 1,
});
const say = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const done = { type: "result", subtype: "success", usage: {} };
const replies = (id: string) => (messagesBySession()[id] ?? []).filter((m) => m.role === "assistant").map((m) => [m.content, Boolean(m.streaming)]);

test("output after the turn's result opens a follow-up reply until the next prompt", async () => {
  await withNode(() => ({}), async ({ emit, settle }) => {
    sessions.set([session("a")]);
    messagesBySession.set({ a: [] });
    activeSessionId.set("a");
    await sendSoloMessage("run it in the background", { sessionId: "a" });
    emit("srv-1", say("Started."));
    emit("srv-1", done);
    expect(replies("a")).toEqual([["Started.", false]]);
    emit("srv-1", say("The build finished."));
    expect(replies("a")).toEqual([["Started.", false], ["The build finished.", true]]);
    emit("srv-1", done);
    expect(replies("a").at(-1)).toEqual(["The build finished.", false]);

    await sendSoloMessage("thanks", { sessionId: "a" });
    emit("srv-1", say("Welcome."));
    emit("srv-1", done);
    await settle();
    expect(replies("a").at(-1)).toEqual(["Welcome.", false]);
  });
});

test("a fork whose first send failed forks again and never adopts the source conversation", async () => {
  await withNode((attempt) => (attempt === 1 ? new Error("node busy") : {}), async ({ frames, emit }) => {
    sessions.set([{ ...session("fork"), resumeId: null, pendingBranch: { resumeId: "sdk-source", atTurnId: null } }]);
    messagesBySession.set({ fork: [] });
    activeSessionId.set("fork");
    const current = () => sessions().find((s) => s.id === "fork");
    await sendSoloMessage("first", { sessionId: "fork" });
    expect(current()?.resumeId ?? null).toBe(null);
    await sendSoloMessage("again", { sessionId: "fork" });
    const starts = frames.filter((f) => f.method === "query/start").map((f) => [f.params?.resumeSdkSessionId, f.params?.forkSession]);
    expect(starts).toEqual([["sdk-source", true], ["sdk-source", true]]);
    expect(current()?.resumeId ?? null).toBe(null);
    emit("srv-1", { type: "system", subtype: "init", session_id: "sdk-fork" });
    expect(current()?.resumeId).toBe("sdk-fork");
    expect(current()?.pendingBranch ?? null).toBe(null);
  });
});

test("steering reaches the session it was aimed at, not the one on screen", async () => {
  await withNode(() => ({}), async ({ frames }) => {
    sessions.set([session("a"), session("b")]);
    messagesBySession.set({ a: [], b: [] });
    activeSessionId.set("a");
    await sendSoloMessage("work", { sessionId: "a" });
    activeSessionId.set("b");
    expect(await steerActiveTurn("also this", [], "a")).toBe(true);
    const sent = frames.filter((f) => f.method === "query/send").map((f) => f.params?.sessionId);
    expect(sent).toEqual(["srv-1", "srv-1"]);
    expect((messagesBySession().b ?? []).length).toBe(0);
  });
});

describe("going back to an earlier message", () => {
  const talk = (id: string): SoloMessage[] => [
    { id: "u1", sessionId: id, role: "user", content: "one", createdAt: 1 },
    { id: "a1", sessionId: id, role: "assistant", content: "first", remoteUuid: "end-of-1", createdAt: 2 },
    { id: "u2", sessionId: id, role: "user", content: "two", remoteUuid: "in-turn-2", createdAt: 3 },
    { id: "a2", sessionId: id, role: "assistant", content: "second", remoteUuid: "end-of-2", createdAt: 4 },
  ];
  const open = (over: Partial<SoloSessionItem> = {}) => {
    sessions.set([{ ...session("a"), serverSessionId: "srv-1", resumeId: "sdk-old", ...over }]);
    messagesBySession.set({ a: talk("a") });
    activeSessionId.set("a");
  };
  const current = () => sessions().find((s) => s.id === "a");
  const ids = () => (messagesBySession().a ?? []).map((m) => m.id);

  test("the agent's own conversation is cut there too", async () => {
    await withNode(() => ({}), async ({ frames, emit }) => {
      open();
      await editLastUserMessageAndResend("a", "u2", "two, reworded", false);
      const start = frames.find((f) => f.method === "query/start")?.params;
      expect([start?.resumeSdkSessionId, start?.resumeSessionAt, start?.forkSession]).toEqual(["sdk-old", "end-of-1", true]);
      emit("srv-1", { type: "system", subtype: "init", session_id: "sdk-new" });
      expect([current()?.resumeId, current()?.pendingBranch ?? null]).toEqual(["sdk-new", null]);
      expect(ids().slice(0, 2)).toEqual(["u1", "a1"]);
    });
  });

  test("before the first message the agent starts over", async () => {
    await withNode(() => ({}), async () => {
      open();
      await openRewindPreview("a", "u1");
      await commitRewindAction();
      expect(ids()).toEqual([]);
      expect([current()?.serverSessionId, current()?.resumeId, current()?.pendingBranch]).toEqual([null, null, null]);
    });
  });

  test("nothing is removed when the agent cannot follow", async () => {
    await withNode(() => ({}), async () => {
      open();
      messagesBySession.set({ a: talk("a").map((m) => ({ ...m, remoteUuid: undefined })) });
      await openRewindPreview("a", "u2");
      await commitRewindAction();
      expect(ids()).toEqual(["u1", "a1", "u2", "a2"]);
      expect(current()?.resumeId).toBe("sdk-old");
    });
  });

  test("what was taken back is not restored from the node", async () => {
    await withNode(() => ({}), async ({ rpcs }) => {
      open();
      await openRewindPreview("a", "u2");
      await commitRewindAction();
      expect(current()?.pendingBranch).toEqual({ resumeId: "sdk-old", atTurnId: "end-of-1" });
      rpcs.length = 0;
      expect(await hydrateRemoteSoloSessionMessages(current()!, { force: true })).toBe(false);
      expect(rpcs).toEqual([]);
    });
  });

  test("forking at a Codex message leaves its turn out, and at the first one starts empty", async () => {
    await withNode(() => ({}), async () => {
      open({ engine: "codex", resumeId: "thread-1" });
      expect(forkSessionAtMessage("a", "u2")?.pendingBranch).toEqual({ resumeId: "thread-1", atTurnId: "end-of-1" });
      expect(forkSessionAtMessage("a", "u1")?.pendingBranch ?? null).toBe(null);
    });
  });

  const entry = (commit: string, kind: string, anchor: string, baselineCommit?: string): SavepointEntry => ({
    commit,
    kind,
    label: "",
    anchor,
    baselineCommit,
  });

  test("Codex files return to before the message, never simply to the newest snapshot", async () => {
    const chain = [
      entry("after-3", "after-edit", "u3", "start-3"),
      entry("start-3", "turn-start", "u3"),
      entry("after-2", "after-edit", "u2", "start-2"),
      entry("start-2", "turn-start", "u2"),
      entry("after-1", "after-edit", "u1", "start-1"),
    ];
    const talked = ["u1", "u2", "u3"];
    expect(planFileRestore(talked, "u2", chain)).toEqual({ baselineCommit: "start-2", undone: ["after-3", "after-2"] });
    expect(planFileRestore(talked, "u2", [entry("gap", "rewind-blocked", "u3"), ...chain])).toBe(null);
    expect(planFileRestore([...talked, "u4"], "u4", chain)).toBe(null);

    const node = (method: string) =>
      method === "savepoint_list"
        ? { entries: chain.filter((e) => e.anchor !== "u3") }
        : method === "savepoint_changed_paths"
          ? { paths: ["a.ts"], insertions: 1, deletions: 2 }
          : method === "savepoint_capture"
            ? { commit: "saved-now" }
            : undefined;
    await withNode(
      () => ({}),
      async ({ rpcs }) => {
        open({ engine: "codex", resumeId: "thread-1" });
        await openRewindPreview("a", "u2");
        expect(rewindPreviewModal()?.files).toEqual(["a.ts"]);
        await commitRewindAction();
        const steps = rpcs.filter((r) => /^savepoint_(capture|restore|marker)/.test(r.method ?? ""));
        expect(steps.map((r) => [r.method, r.params?.kind ?? r.params?.target_commit])).toEqual([
          ["savepoint_capture", "pre-rollback"],
          ["savepoint_restore", "start-2"],
          ["savepoint_marker", "rollback"],
        ]);
        expect(ids()).toEqual(["u1", "a1"]);
      },
      node,
    );
  });

  test("each Codex turn is recorded, and one that could not be is marked", async () => {
    let failing = false;
    await withNode(
      () => ({}),
      async ({ rpcs }) => {
        const codex = { id: "a", engine: "codex" as const };
        startTurnSavepoint(codex, "awb://proj/.beatrice-worktrees/fix", "u1");
        await finishTurnSavepoint("a");
        failing = true;
        startTurnSavepoint(codex, "awb://proj", "u2");
        await finishTurnSavepoint("a");
        startTurnSavepoint({ id: "b", engine: "claude-code" }, "awb://proj", "u3");
        startTurnSavepoint({ ...codex, id: "c" }, "ssh://host/srv/app", "u4");
        await finishTurnSavepoint("b");
        await finishTurnSavepoint("c");
        expect(rpcs.map((r) => [r.params?.kind, r.params?.anchor, r.params?.cwd ?? "", r.params?.baseline_commit ?? ""])).toEqual([
          ["turn-start", "u1", ".beatrice-worktrees/fix", ""],
          ["after-edit", "u1", ".beatrice-worktrees/fix", "c1"],
          ["turn-start", "u2", "", ""],
          ["rewind-blocked", "u2", "", ""],
        ]);
      },
      (method) => (method === "savepoint_capture" ? (failing ? new Error("git_error") : { commit: "c1" }) : undefined),
    );
  });
});

describe("automations", () => {
  const auto = (over: Partial<SoloAutomationItem> = {}): SoloAutomationItem => ({
    id: "auto-1",
    name: "Nightly",
    workspaceUri: "awb://proj",
    engine: "claude-code",
    mode: "agent",
    cron: "0 9 * * *",
    prompt: "check the build",
    enabled: true,
    ...over,
  });
  const at = (hour: number, minute = 0, day = 21) => new Date(2026, 11, day, hour, minute);
  const setup = (...items: SoloAutomationItem[]) => {
    resetSchedulerHostState();
    soloAutomations.set(items);
    sessions.set([session("a")]);
    messagesBySession.set({ a: [] });
    activeSessionId.set("a");
    soloView.set("plugins");
  };
  const statuses = () => schedulerRuns().map((r) => r.status);

  test("a run leaves the screen alone and ends with its own turn", async () => {
    await withNode(() => ({}), async ({ frames, emit }) => {
      setup(auto());
      composerDraft.set("half a sentence");
      expect(await runDueAutomations(at(8, 59))).toEqual([]);
      const [run] = await runDueAutomations(at(9));
      expect([activeSessionId(), soloView(), composerDraft()]).toEqual(["a", "plugins", "half a sentence"]);
      expect(sessions().find((s) => s.id === run!.sessionId)?.title).toBe("Nightly");
      expect(frames.filter((f) => f.method === "query/start").length).toBe(1);
      expect(statuses()).toEqual(["running"]);
      emit("srv-1", say("all good"));
      emit("srv-1", done);
      expect(schedulerRuns().map((r) => [r.status, r.output])).toEqual([["success", "all good"]]);
      composerDraft.set("");
    });
  });

  test("a run that cannot start is a failure, not forever queued", async () => {
    await withNode(() => new Error("no quota"), async () => {
      setup(auto(), auto({ id: "auto-2", workspaceUri: "awb://gone" }));
      await runDueAutomations(at(9));
      expect(statuses()).toEqual(["failed", "failed"]);
      expect(sessions().length).toBe(2);
    });
  });

  test("a busy session keeps the prompt until its turn; stopping or removing it ends the run", async () => {
    await withNode(() => ({}), async ({ emit, settle }) => {
      setup(auto({ runSessionMode: "bound", boundSessionId: "a" }));
      await sendSoloMessage("mine", { sessionId: "a" });
      await runDueAutomations(at(9));
      expect(statuses()).toEqual(["queued"]);
      emit("srv-1", say("reply to mine"));
      emit("srv-1", done);
      await settle();
      expect(statuses()).toEqual(["running"]);
      stopStreaming("a");
      expect(statuses()).toEqual(["aborted"]);

      await sendSoloMessage("mine again", { sessionId: "a" });
      await runDueAutomations(at(9, 0, 22));
      expect(statuses()[0]).toBe("queued");
      for (const q of queuedMessagesBySession().a ?? []) removeQueuedMessage("a", q.id);
      await runDueAutomations(at(9, 1, 22));
      expect(statuses()[0]).toBe("aborted");
    });
  });

  test("never two runs of one schedule at once; missed times run once, but not from before it was watched", async () => {
    let finish: (() => void) | null = null;
    const slow = (method: string) =>
      method === "workspace_exec"
        ? new Promise((resolve) => (finish = () => resolve({ exitCode: 2, stdout: "nothing to do", stderr: "" })))
        : undefined;
    await withNode(
      () => ({}),
      async ({ settle }) => {
        const script = auto({ mode: "script", prompt: "./sync.sh", cron: "* * * * *" });
        setup(script, auto({ id: "auto-2", mode: "script", cron: "30 9 * * *" }));
        const first = runDueAutomations(at(10));
        await settle();
        expect(statuses()).toEqual(["running"]);
        await runDueAutomations(at(10, 1));
        expect(statuses()).toEqual(["running"]);
        finish!();
        await first;
        expect(statuses()).toEqual(["success"]);

        soloAutomations.set([auto({ id: "auto-2", mode: "script", cron: "30 9 * * *" })]);
        const late = runDueAutomations(at(13, 10, 22));
        await settle();
        finish!();
        expect((await late).map((r) => r.scheduleId)).toEqual(["auto-2"]);
        expect(await runDueAutomations(at(13, 11, 22))).toEqual([]);
        stopSchedulerHostLoop();
        expect(await runDueAutomations(at(13, 0, 23))).toEqual([]);
      },
      slow,
    );
  });

  test("times the scheduler would never reach are refused", () => {
    const good = ["0 9 * * 1-5", "*/15 * * * *", "0 9,18 1 * 7", "0-30/10 * * * *"];
    const bad = ["", "0 9 * *", "60 9 * * *", "0 9 * * MON", "*/0 * * * *", "0 18-9 * * *", "every day"];
    expect(good.filter((c) => !isValidCron(c))).toEqual([]);
    expect(bad.filter(isValidCron)).toEqual([]);
    const days = Array.from({ length: 7 }, (_, i) => i + 1).filter((d) => isCronDueAt("0 9 */2 * *", at(9, 0, d)));
    expect(days).toEqual([1, 3, 5, 7]);
    expect([5, 20, 35, 50, 51].map((m) => isCronDueAt("5/15 * * * *", at(9, m)))).toEqual([true, true, true, true, false]);
  });

  test("a run-once schedule is used up by its scheduled run, script or agent", async () => {
    await withNode(
      () => ({}),
      async () => {
        setup(auto({ runOnce: true }), auto({ id: "auto-2", mode: "script", runOnce: true }));
        await runAutomationInSolo(soloAutomations()[0]!, { navigate: false, dispatchOnly: true });
        expect(soloAutomations().map((a) => a.enabled)).toEqual([true, true]);
        await runDueAutomations(at(9));
        expect(soloAutomations().map((a) => a.enabled)).toEqual([false, false]);
      },
      (method) => (method === "workspace_exec" ? { exitCode: 0, stdout: "", stderr: "" } : undefined),
    );
    resetSchedulerHostState();
    soloAutomations.set([]);
    soloView.set("chat");
  });
});

test("files and Git follow the session on screen into its worktree", async () => {
  await withNode(
    () => ({}),
    async ({ rpcs, settle }) => {
      const tree = ".beatrice-worktrees/fix";
      sessions.set([session("main"), { ...session("tree"), worktreePath: tree, worktreeBranch: "beatrice/fix" }]);
      messagesBySession.set({ main: [], tree: [] });
      activeSessionId.set("main");
      const asked = async (act: () => void) => {
        rpcs.length = 0;
        act();
        await settle();
        const of = (method: string) => rpcs.filter((r) => r.method === method).map((r) => r.params?.path ?? r.params?.cwd ?? "");
        return [of("fs_list"), of("review_evidence")];
      };
      expect(await asked(() => selectSoloSession("tree"))).toEqual([[tree], [tree]]);
      expect(await asked(() => void switchWorkspaceGitBranch("dev"))).toEqual([[tree], [tree]]);
      expect(rpcs.find((r) => r.method === "git_exec")?.params?.cwd).toBe(tree);
      expect(await asked(() => selectSoloSession("tree"))).toEqual([[], []]);
      const [files, review] = await asked(() => selectSoloSession("main"));
      expect([files?.length, review?.length, files?.[0], review?.[0]]).toEqual([1, 1, "", ""]);
    },
    (method) => (method === "git_exec" ? { exitCode: 0, stdoutBase64: "", stderr: "" } : undefined),
  );
});

test("a session in a worktree is told where the uploaded files are from there", async () => {
  await withNode(() => ({}), async ({ frames }) => {
    sessions.set([{ ...session("tree"), worktreePath: ".beatrice-worktrees/fix", worktreeBranch: "beatrice/fix" }]);
    messagesBySession.set({ tree: [] });
    activeSessionId.set("tree");
    const attachments = [{ id: "f", name: "a.txt", remotePath: "uploads/a.txt", size: 3, mimeType: "text/plain" }];
    await sendSoloMessage("read it", { sessionId: "tree", attachments });
    expect(JSON.stringify(frames.filter((f) => f.method === "query/send"))).toContain("[附件: ../../uploads/a.txt (3 B)]");
  });
});

test("a conversation the node has lost is started anew once, not failed forever", async () => {
  await withNode(() => ({}), async ({ frames, emit, settle }) => {
    sessions.set([{ ...session("a"), serverSessionId: "srv-old", resumeId: "sdk-gone" }]);
    messagesBySession.set({ a: [] });
    activeSessionId.set("a");
    await sendSoloMessage("hello", { sessionId: "a" });
    const lost = { type: "result", subtype: "error_during_execution", is_error: true, errors: ["No conversation found with session ID: sdk-gone"] };
    emit("srv-old", lost);
    await settle();
    const starts = () => frames.filter((f) => f.method === "query/start").map((f) => f.params?.resumeSdkSessionId ?? null);
    expect(starts()).toEqual(["sdk-gone", null]);
    expect((messagesBySession().a ?? []).map((m) => [m.role, m.content])).toEqual([["user", "hello"], ["assistant", ""]]);
    sessions.set(sessions().map((s) => ({ ...s, resumeId: "sdk-gone" })));
    emit("srv-1", lost);
    await settle();
    expect(starts().length).toBe(2);
    expect(Boolean(messagesBySession().a?.at(-1)?.errorRecord)).toBe(true);
  });
});

test("what answers a steered message appears below it, without splitting a sentence", async () => {
  await withNode(() => ({}), async ({ emit }) => {
    sessions.set([session("a")]);
    messagesBySession.set({ a: [] });
    activeSessionId.set("a");
    const shown = () => (messagesBySession().a ?? []).map((m) => [m.role, m.content, Boolean(m.streaming)]);
    await sendSoloMessage("list fish", { sessionId: "a" });
    emit("srv-1", say("Tuna, sal"));
    await steerActiveTurn("stop, say OK", [], "a");
    emit("srv-1", say("mon."));
    emit("srv-1", say("\n\nOK"));
    expect(shown()).toEqual([
      ["user", "list fish", false],
      ["assistant", "Tuna, salmon.", false],
      ["user", "[Steer] stop, say OK", false],
      ["assistant", "OK", true],
    ]);
    emit("srv-1", done);
    expect(shown().at(-1)).toEqual(["assistant", "OK", false]);

    await sendSoloMessage("again", { sessionId: "a" });
    await steerActiveTurn("rather this", [], "a");
    emit("srv-1", say("This."));
    emit("srv-1", done);
    expect(shown().slice(4)).toEqual([
      ["user", "again", false],
      ["user", "[Steer] rather this", false],
      ["assistant", "This.", false],
    ]);
  });
});
