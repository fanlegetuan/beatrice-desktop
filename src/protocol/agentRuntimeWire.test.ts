/**
 * Claude and Codex runtimes against daemons that behave like the real ones
 * (`maker-cc-manager` session registry, Codex app-server): the resume id arrives late, sessions outlive
 * the app, dropped connections replay, and subagent output shares the stream.
 */
import { describe, expect, test } from "nsh/test";
import { buildSoloRuntimeLaunchConfig } from "../agent/agentManager";
import { createClaudeStreamTranslator, setClaudeReconnectBackoffForTesting, startClaudeRuntime } from "../agent/claudeRuntime";
import { startCodexRuntime } from "../agent/codexRuntime";
import type { AgentEvent } from "../agent/types";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";

type Frame = Record<string, unknown> & { id?: number; method?: string; params?: Record<string, unknown> };
type Socket = { emit(frame: unknown): void; drop(): void; sent: Frame[] };

const settle = (ms = 10) => new Promise((r) => setTimeout(r, ms));

function fakeDaemon(onRequest: (frame: Frame, socket: Socket) => void) {
  const sockets: Socket[] = [];
  const connectSocket = async (args: {
    onText: (chunk: string) => void;
    onClose: (code: number, reason: string) => void;
  }) => {
    let open = true;
    const socket: Socket = {
      sent: [],
      emit: (frame) => {
        if (open) args.onText(`${JSON.stringify(frame)}\n`);
      },
      drop: () => {
        open = false;
        args.onClose(1006, "network drop");
      },
    };
    sockets.push(socket);
    return {
      async sendText(text: string) {
        if (!open) throw new Error("socket closed");
        const frame = JSON.parse(text) as Frame;
        socket.sent.push(frame);
        if (frame.method) queueMicrotask(() => onRequest(frame, socket));
      },
      async close() {
        open = false;
      },
    };
  };
  const all = () => sockets.flatMap((s) => s.sent);
  return { sockets, connectSocket: connectSocket as never, methods: () => all().map((f) => f.method).filter(Boolean), all };
}

const textOf = (events: AgentEvent[]) => events.map((e) => (e.type === "text_delta" ? e.text : "")).join("");

describe("Claude sessions", () => {
  const start = (connectSocket: never, events: AgentEvent[], extra: Record<string, unknown> = {}) =>
    startClaudeRuntime({
      creds: DEMO_CREDENTIALS,
      awbSessionId: "srv-1",
      cwd: "/ws",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      connectSocket,
      onEvent: (e) => events.push(e),
      ...extra,
    });
  const ok = (frame: Frame, socket: Socket, result: unknown = { ok: true }) =>
    socket.emit({ type: "response", id: frame.id, result });
  const event = (socket: Socket, seq: number, message: unknown) =>
    socket.emit({ type: "notification", method: "query/event", params: { sessionId: "srv-1", seq, message } });
  const resumeIds = (events: AgentEvent[]) =>
    events.flatMap((e) => (e.type === "session_ready" && e.resumeId ? [e.resumeId] : []));

  test("a new session learns its resume id from system/init", async () => {
    const events: AgentEvent[] = [];
    const daemon = fakeDaemon((f, s) => ok(f, s, f.method === "query/start" ? { sessionId: "srv-1" } : undefined));
    const handle = await start(daemon.connectSocket, events);
    expect(resumeIds(events)).toEqual([]);
    await handle.send("hi");
    event(daemon.sockets[0], 1, { type: "system", subtype: "init", session_id: "sdk-new" });
    expect(resumeIds(events)).toEqual(["sdk-new"]);
    await handle.close();
  });

  test("a fork never reports the source conversation as its own", async () => {
    const events: AgentEvent[] = [];
    const daemon = fakeDaemon((f, s) => ok(f, s, f.method === "query/start" ? { sessionId: "srv-1" } : undefined));
    const handle = await start(daemon.connectSocket, events, { resumeId: "sdk-source", forkSession: true });
    expect(resumeIds(events)).toEqual([]);
    event(daemon.sockets[0], 1, { type: "system", subtype: "init", session_id: "sdk-fork" });
    expect(resumeIds(events)).toEqual(["sdk-fork"]);
    await handle.close();
  });

  const survivor = (entry: Record<string, unknown>) => {
    let alive = true;
    return fakeDaemon((f, s) => {
      if (f.method === "query/start" && alive) {
        s.emit({ type: "response", id: f.id, error: { code: "SESSION_ALREADY_EXISTS", message: "exists" } });
      } else if (f.method === "session/list") {
        ok(f, s, { sessions: [{ sessionId: "srv-1", alive: true, lastSeq: 40, sdkSessionId: "sdk-old", ...entry }] });
      } else if (f.method === "session/attach") {
        ok(f, s, { alive: true, currentSeq: 40 });
      } else {
        if (f.method === "session/kill") alive = false;
        ok(f, s);
      }
    });
  };

  test("an idle session left by a previous run is taken over", async () => {
    const events: AgentEvent[] = [];
    const daemon = survivor({ model: "claude-sonnet-4-6" });
    const handle = await start(daemon.connectSocket, events);
    expect(daemon.methods()).toEqual(["protocol/hello", "query/start", "session/list", "session/attach", "query/setPermissionMode"]);
    expect(resumeIds(events)).toEqual(["sdk-old"]);
    await handle.close();
  });

  test("one on another model is ended and its transcript resumed", async () => {
    const daemon = survivor({ model: "claude-opus-4-6" });
    const handle = await start(daemon.connectSocket, []);
    const starts = daemon.all().filter((f) => f.method === "query/start");
    expect(daemon.methods().includes("session/kill")).toBe(true);
    expect(starts.length).toBe(2);
    expect(starts[1].params?.resumeSdkSessionId).toBe("sdk-old");
    await handle.close();
  });

  test("a dropped connection resumes the running turn without losing or repeating output", async () => {
    setClaudeReconnectBackoffForTesting([1, 1]);
    try {
      const events: AgentEvent[] = [];
      const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
      const daemon = fakeDaemon((f, s) => {
        if (f.method === "session/attach") {
          event(s, 2, delta("two "));
          event(s, 3, delta("three"));
          event(s, 4, { type: "result", subtype: "success", usage: {} });
          ok(f, s, { alive: true, currentSeq: 4 });
        } else ok(f, s);
      });
      const handle = await start(daemon.connectSocket, events, { resumeId: "sdk-1" });
      await handle.send("count");
      event(daemon.sockets[0], 1, delta("one "));
      event(daemon.sockets[0], 2, delta("two "));
      daemon.sockets[0].drop();
      await settle(50);
      const attach = daemon.sockets[1].sent.find((f) => f.method === "session/attach");
      expect(attach?.params).toEqual({ sessionId: "srv-1", sinceSeq: 2 });
      expect(textOf(events)).toBe("one two three");
      expect(events.filter((e) => e.type === "error").length).toBe(0);
      expect(events.filter((e) => e.type === "turn_complete").length).toBe(1);
      await handle.close();
    } finally {
      setClaudeReconnectBackoffForTesting();
    }
  });

  test("a prompt whose receipt was lost is not sent twice", async () => {
    setClaudeReconnectBackoffForTesting([1]);
    try {
      let accepted = "";
      const daemon = fakeDaemon((f, s) => {
        if (f.method === "query/send") {
          accepted = String((f.params?.message as { uuid?: string }).uuid);
          s.drop();
        } else if (f.method === "session/attach") ok(f, s, { alive: true, currentSeq: 0, lastAcceptedInputUuid: accepted });
        else ok(f, s);
      });
      const handle = await start(daemon.connectSocket, []);
      await handle.send("once");
      expect(daemon.methods().filter((m) => m === "query/send").length).toBe(1);
      expect(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(accepted)).toBe(true);
      await handle.close();
    } finally {
      setClaudeReconnectBackoffForTesting();
    }
  });

  test("reverse requests are answered, and session approvals carry the rule to remember", async () => {
    const events: AgentEvent[] = [];
    const daemon = fakeDaemon((f, s) => ok(f, s));
    const handle = await start(daemon.connectSocket, events);
    const reply = (id: number) => daemon.sockets[0].sent.find((f) => f.type === "response" && f.id === id);
    daemon.sockets[0].emit({ type: "request", id: 901, method: "subagent/model-access", params: {} });
    daemon.sockets[0].emit({ type: "request", id: 902, method: "mcpProxy/call", params: {} });
    expect(reply(901)?.result).toEqual({ status: "unknown" });
    expect((reply(902)?.error as { code: string }).code).toBe("UNKNOWN_METHOD");

    const rule = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls:*" }], behavior: "allow", destination: "localSettings" };
    daemon.sockets[0].emit({
      type: "request",
      id: 903,
      method: "approval/request",
      params: { requestId: "t1", kind: "permission", toolName: "Bash", input: { command: "ls" }, suggestions: [rule] },
    });
    await handle.resolveApproval("t1", { behavior: "allow_session" });
    expect(reply(903)?.result).toEqual({ kind: "permission", behavior: "allow", permissionUpdates: [{ ...rule, destination: "session" }] });
    await handle.close();
  });
});

describe("Claude stream translation", () => {
  const block = (type: string) => ({ type: "stream_event", event: { type: "content_block_start", content_block: { type } } });
  const delta = (text: string, parent?: string) => ({
    type: "stream_event",
    ...(parent ? { parent_tool_use_id: parent } : {}),
    event: { type: "content_block_delta", delta: { type: "text_delta", text } },
  });
  const assistant = (content: unknown[], extra: Record<string, unknown> = {}) => ({ type: "assistant", message: { content }, ...extra });
  const run = (...messages: unknown[]) => {
    const t = createClaudeStreamTranslator();
    t.startTurn();
    return messages.flatMap((m) => t.translate(m));
  };

  test("separates text around tool calls and never repeats streamed text", () => {
    const events = run(
      block("text"), delta("Looking."), assistant([{ type: "text", text: "Looking." }]),
      assistant([{ type: "tool_use", id: "t1", name: "Read", input: {} }]),
      block("text"), delta("Done."), assistant([{ type: "text", text: "Done." }]),
      { type: "result", subtype: "success", result: "Done.", usage: {} },
    );
    expect(textOf(events)).toBe("Looking.\n\nDone.");
  });

  test("shows text that never streamed", () => {
    expect(textOf(run(assistant([{ type: "text", text: "Context: 12%" }])))).toBe("Context: 12%");
    expect(textOf(run({ type: "result", subtype: "success", result: "Unknown command: /x", usage: {} }))).toBe("Unknown command: /x");
  });

  test("keeps subagent output and tool-result ids out of the main reply", () => {
    const events = run(
      delta("child text", "agent-1"),
      assistant([{ type: "tool_use", id: "c1", name: "Bash", input: {} }], { parent_tool_use_id: "agent-1", uuid: "child" }),
      { type: "user", uuid: "result-uuid", message: { content: [{ type: "tool_result", tool_use_id: "agent-1", content: "ok" }] } },
    );
    expect(events).toEqual([{ type: "tool_result", id: "agent-1", output: "ok" }]);
  });

  test("tracks a task list by the ids in TaskCreate results", () => {
    const use = (id: string, name: string, input: unknown) => assistant([{ type: "tool_use", id, name, input }]);
    const result = (id: string, content: string) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
    const plans = run(
      use("a", "TaskCreate", { subject: "Read code" }), result("a", "Task #1 created successfully: Read code"),
      use("b", "TaskCreate", { subject: "Fix bug" }), result("b", "Task #2 created successfully: Fix bug"),
      use("c", "TaskUpdate", { taskId: "1", status: "completed" }),
      use("d", "TaskUpdate", { taskId: "2", status: "in_progress" }),
      use("e", "TaskUpdate", { taskId: "1", status: "deleted" }),
    ).flatMap((e) => (e.type === "todo_update" ? [e.items.map((i) => `${i.id}:${i.content}:${i.status}`)] : []));
    expect(plans.at(-2)).toEqual(["1:Read code:completed", "2:Fix bug:in_progress"]);
    expect(plans.at(-1)).toEqual(["2:Fix bug:in_progress"]);
  });
});

describe("Codex sessions", () => {
  const open = async (events: AgentEvent[], permissionMode: "default" | "auto" | "bypassPermissions" = "default") => {
    const daemon = fakeDaemon((f, s) => {
      if (f.id === undefined) return;
      s.emit({ id: f.id, result: f.method === "thread/start" ? { thread: { id: "th" } } : f.method === "turn/start" ? { turn: { id: "tu" } } : {} });
    });
    const handle = await startCodexRuntime({
      creds: DEMO_CREDENTIALS,
      awbSessionId: "srv-1",
      cwd: "/ws",
      model: "gpt-5.4",
      permissionMode,
      connectSocket: daemon.connectSocket,
      onEvent: (e) => events.push(e),
    });
    await handle.send("go");
    const notify = (method: string, params: Record<string, unknown>) =>
      daemon.sockets[0].emit({ method, params: { threadId: "th", turnId: "tu", ...params } });
    const sent = (method: string) => daemon.all().find((f) => f.method === method)?.params ?? {};
    return { daemon, handle, notify, sent };
  };

  test("sends the sandbox that belongs to each permission mode", async () => {
    for (const [mode, policy, sandbox, turnSandbox] of [
      ["default", "on-request", "workspace-write", "workspaceWrite"],
      ["auto", "on-request", "workspace-write", "workspaceWrite"],
      ["bypassPermissions", "never", "danger-full-access", "dangerFullAccess"],
    ] as const) {
      const { handle, sent } = await open([], mode);
      expect([sent("thread/start").approvalPolicy, sent("thread/start").sandbox]).toEqual([policy, sandbox]);
      expect(sent("turn/start").sandboxPolicy).toEqual({ type: turnSandbox });
      await handle.close();
    }
  });

  test("separates messages, reads MCP results and reports usage once", async () => {
    const events: AgentEvent[] = [];
    const { handle, notify } = await open(events);
    notify("item/agentMessage/delta", { itemId: "m1", delta: "Checking." });
    notify("item/completed", { item: { type: "agentMessage", id: "m1", text: "Checking." } });
    notify("item/completed", { item: { type: "mcpToolCall", id: "x", server: "s", tool: "t", result: { content: [{ type: "text", text: "42 rows" }] } } });
    notify("item/completed", { item: { type: "fileChange", id: "f", status: "completed", changes: [{ path: "a.ts", kind: { type: "add" } }] } });
    notify("item/completed", { item: { type: "agentMessage", id: "m2", text: "Done." } });
    const usage = { last: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 7 }, total: { totalTokens: 107 } };
    notify("thread/tokenUsage/updated", { tokenUsage: usage });
    notify("thread/tokenUsage/updated", { tokenUsage: usage });
    notify("turn/completed", { turn: { id: "tu", status: "completed" } });
    expect(textOf(events)).toBe("Checking.\n\nDone.");
    expect(events.flatMap((e) => (e.type === "tool_result" ? [e.output] : []))).toEqual(["42 rows", "add a.ts"]);
    const done = events.at(-1);
    expect(done?.type === "turn_complete" && [done.turnId, done.usage?.inputTokens, done.usage?.cacheReadTokens, done.usage?.outputTokens]).toEqual(["tu", 40, 60, 7]);
    await handle.close();
  });

  test("asks before an MCP tool runs and refuses requests it cannot serve", async () => {
    const events: AgentEvent[] = [];
    const { daemon, handle } = await open(events);
    const socket = daemon.sockets[0];
    const reply = (id: number) => socket.sent.find((f) => !f.method && f.id === id);
    socket.emit({ id: 71, method: "mcpServer/elicitation/request", params: { threadId: "th", serverName: "beatrice_ssh", message: "Run?", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "ssh_exec", tool_params: { cmd: "ls" } } } });
    const ask = events.find((e) => e.type === "approval_request");
    expect(ask?.type === "approval_request" && [ask.toolName, ask.commandOrPath]).toEqual(["beatrice_ssh:ssh_exec", '{"cmd":"ls"}']);
    if (ask?.type === "approval_request") await handle.resolveApproval(ask.requestId, { behavior: "allow_session" });
    expect(reply(71)?.result).toEqual({ action: "accept", content: null, _meta: { persist: "session" } });
    socket.emit({ id: 72, method: "currentTime/read", params: { threadId: "th" } });
    expect((reply(72)?.error as { code: number }).code).toBe(-32601);
    // Its own way to ask the user works only in plan mode, so it is given another.
    const started = socket.sent.find((f) => f.method === "thread/start")?.params as { dynamicTools?: Array<{ name: string }> };
    expect(started.dynamicTools?.map((tool) => tool.name)).toEqual(["cindy__ask_user_question"]);
    socket.emit({ id: 73, method: "item/tool/call", params: { threadId: "th", callId: "c1", namespace: null, tool: "cindy__ask_user_question", arguments: { questions: [{ question: "Which?", options: [{ label: "A" }] }] } } });
    const question = events.findLast((e) => e.type === "approval_request");
    expect(question?.type === "approval_request" && [question.kind, question.questions?.[0]?.id]).toEqual(["ask_user_question", "question-1"]);
    await handle.resolveApproval("c1", { behavior: "allow", answers: { "question-1": "A" } });
    expect(reply(73)?.result).toEqual({ contentItems: [{ type: "inputText", text: '{"question-1":{"answers":["A"]}}' }], success: true });
    socket.emit({ id: 74, method: "item/tool/call", params: { threadId: "child", callId: "c2", tool: "cindy__ask_user_question", arguments: { questions: [{ question: "Which?" }] } } });
    expect((reply(74)?.result as { success: boolean }).success).toBe(false);
    await handle.close();
  });

  test("a thread stopped before its first turn was stored is replaced; other resume failures are not", async () => {
    const resume = async (message: string) => {
      const events: AgentEvent[] = [];
      const daemon = fakeDaemon((f, s) => {
        if (f.id === undefined) return;
        if (f.method === "thread/resume") s.emit({ id: f.id, error: { code: -32600, message } });
        else s.emit({ id: f.id, result: f.method === "thread/start" ? { thread: { id: "th-new" } } : f.method === "turn/start" ? { turn: { id: "tu" } } : {} });
      });
      const handle = await startCodexRuntime({
        creds: DEMO_CREDENTIALS,
        awbSessionId: "srv-1",
        cwd: "/ws",
        model: "gpt-5.4",
        permissionMode: "default",
        resumeId: "th-old",
        connectSocket: daemon.connectSocket,
        onEvent: (e) => events.push(e),
      });
      await handle.send("go");
      await handle.close();
      const ready = events.find((e) => e.type === "session_ready");
      return [ready?.type === "session_ready" && ready.resumeId, daemon.all().find((f) => f.method === "turn/start")?.params?.threadId];
    };
    expect(await resume("no rollout found for thread id th-old")).toEqual(["th-new", "th-new"]);
    const failure = await resume("thread-store internal error").then(() => null, (err: Error) => err.message);
    expect(failure).toBe("thread-store internal error");
  });
});

test("an SSH project tells the agent where its files are", () => {
  const prompt = (uri: string) => buildSoloRuntimeLaunchConfig({ serverSessionId: "srv-1", workspaceRootUri: uri, userSystemPrompt: "用中文" }).effectiveSystemPrompt ?? "";
  expect(prompt("ssh://dev/srv/app").startsWith("用中文\n\n本项目的文件在远程主机 dev 的 /srv/app 目录下")).toBe(true);
  expect(prompt("awb://proj")).toBe("用中文");
});
