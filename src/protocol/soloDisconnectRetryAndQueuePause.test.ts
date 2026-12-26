/**
 * [INPUT]: Production agentManager, soloTurnActions, soloInteractiveActions (retryLastFailedTurn), and simulated WS/RPC harness
 * [OUTPUT]: Exhaustive R1 verification: partial-text preservation before drop across all 4 combos (reconnect, 3x exhaust, Claude session/closed, old-handle late close), single-send retry without auto-replaying paused queue, synchronous re-send during close callback, and zero spurious retry banners on stop/logout
 * [POS]: Protocol test suite under src/protocol/ for Batch 9 Final R1
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import {
  closeAllLiveAgents,
  dispatchRealAgentTurn,
  setAgentConnectSocketForTesting,
} from "../agent/agentManager";
import { setClaudeReconnectBackoffForTesting } from "../agent/claudeRuntime";
import type { connectNodeSocketWithRefresh } from "../agent/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../state/app/coreSignals";
import {
  activeSessionId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  isStreaming,
  messagesBySession,
  nodeConnectionState,
  resetAccountScopedStores,
  retryLastFailedTurn,
  sendSoloMessage,
  sessions,
  stopStreaming,
  workspaces,
} from "../state/appStore";
import {
  errorRetryTextBySession,
  followUpBehavior,
  queuePausedBySession,
  queuedMessagesBySession,
  resetSoloInteractionState,
} from "../state/soloInteractionStore";
import { liveErrorBySession } from "../state/chatBannersStore";
import { resetRemoteHistoryHydrationCache } from "../state/app/soloSessionHistory";
import type { AgentEngine, AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import { spokenText } from "../state/app/agentText";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(fn: () => T, pred: (v: T) => boolean, timeoutMs = 6500): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let val = fn();
  while (!pred(val) && Date.now() < deadline) {
    await sleep(10);
    val = fn();
  }
  return val;
}

function makeCreds(tag: string): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.r1.test",
    nodeId: `node-${tag}`,
    nodeUrl: "https://node.r1.test",
    nodeAccessToken: `tok-${tag}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `usr-${tag}`,
    username: `user-${tag}`,
    displayName: `User ${tag}`,
  };
}

interface SimSock {
  idx: number;
  sentPrompts: string[];
  emitFrame: (frame: unknown) => void;
  drop: (reason?: string) => void;
  closed: boolean;
}

function createR1Sim(opts: {
  engine: AgentEngine;
  kind: "awb" | "ssh";
  tag: string;
  shouldFailConnect?: (attempt: number) => boolean;
}) {
  const sockets: SimSock[] = [];
  let attempts = 0;
  let turnSeq = 0;
  const serverSessionId = `srv-r1-${opts.tag}`;
  const resumeId = opts.engine === "claude-code" ? `sdk-r1-${opts.tag}` : `thr-r1-${opts.tag}`;

  const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string; params?: Record<string, unknown> };
    const method = String(body.method ?? "");
    const params = (body.params ?? {}) as Record<string, unknown>;
    let result: unknown = {};
    if (method === "workspace_get") result = { name: String(params.name ?? "ws"), path: "/srv/ws/proj" };
    else if (method === "session_create") result = { id: serverSessionId, workspace_name: "proj", engine: opts.engine, resume_id: null };
    else if (method === "session_get") result = { id: serverSessionId, workspace_name: "proj", engine: opts.engine, resume_id: resumeId };
    else if (method === "session_set_resume" || method === "ssh_target_set" || method === "workspace_create") result = { ok: true };
    else if (method === "image_tool_probe") result = { available: false };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const connectSocket: typeof connectNodeSocketWithRefresh = async (args) => {
    const attempt = ++attempts;
    if (opts.shouldFailConnect?.(attempt)) {
      throw new Error(`connect-refused-${attempt}`);
    }
    const sentPrompts: string[] = [];
    const ctrl: SimSock = {
      idx: attempt,
      sentPrompts,
      closed: false,
      emitFrame(frame: unknown) {
        if (ctrl.closed) return;
        args.onText?.(`${JSON.stringify(frame)}\n`);
      },
      drop(reason = "transport drop") {
        if (ctrl.closed) return;
        ctrl.closed = true;
        args.onClose?.(1006, reason);
      },
    };
    sockets.push(ctrl);

    const handle: BeatriceSocketHandle = {
      async sendText(raw: string) {
        if (ctrl.closed) throw new Error("socket closed");
        const frame = JSON.parse(raw.trim()) as Record<string, unknown>;
        const method = String(frame.method ?? "");
        const id = frame.id as number;
        const p = (frame.params ?? {}) as Record<string, unknown>;
        if (opts.engine === "claude-code") {
          if (method === "protocol/hello") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true, protocolVersion: 6 } });
          } else if (method === "query/start") {
            ctrl.emitFrame({ type: "response", id, result: { sessionId: serverSessionId, sdkSessionId: resumeId } });
          } else if (method === "session/attach") {
            // The daemon in these scenarios lost the session, so the client has to resume it.
            ctrl.emitFrame({ type: "response", id, error: { code: "SESSION_NOT_FOUND", message: "session not found" } });
          } else if (method === "query/send") {
            const outerMsg = p.message as Record<string, unknown> | undefined;
            const innerMsg = outerMsg?.message as Record<string, unknown> | undefined;
            const text =
              typeof innerMsg?.content === "string"
                ? innerMsg.content
                : typeof outerMsg?.content === "string"
                  ? outerMsg.content
                  : String(p.content ?? "");
            sentPrompts.push(text);
            ctrl.emitFrame({ type: "response", id, result: { ok: true } });
          } else {
            ctrl.emitFrame({ type: "response", id, result: { ok: true } });
          }
        } else {
          if (method === "initialize") {
            ctrl.emitFrame({ id, result: { serverInfo: { name: "codex-r1" } } });
          } else if (method === "thread/start" || method === "thread/resume") {
            ctrl.emitFrame({ id, result: { thread: { id: resumeId } } });
          } else if (method === "turn/start") {
            const input = Array.isArray(p.input) ? (p.input[0] as Record<string, unknown> | undefined) : undefined;
            sentPrompts.push(String(input?.text ?? ""));
            const tid = `cx-r1-${++turnSeq}`;
            ctrl.emitFrame({ id, result: { turn: { id: tid } } });
            ctrl.emitFrame({ method: "turn/started", params: { threadId: resumeId, turnId: tid } });
          } else {
            ctrl.emitFrame({ id, result: { ok: true } });
          }
        }
      },
      async close() {
        ctrl.closed = true;
      },
    };
    return handle;
  };

  function emitPartialText(sock: SimSock, text: string): void {
    if (opts.engine === "claude-code") {
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } } },
      });
    } else {
      sock.emitFrame({
        method: "item/agentMessage/delta",
        params: { turnId: `cx-r1-${turnSeq}`, delta: text },
      });
    }
  }

  function emitComplete(sock: SimSock, text?: string): void {
    if (text) emitPartialText(sock, text);
    if (opts.engine === "claude-code") {
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: false, result: "ok" } },
      });
    } else {
      sock.emitFrame({
        method: "turn/completed",
        params: { turn: { id: `cx-r1-${turnSeq}`, status: "completed" } },
      });
    }
  }

  return {
    sockets,
    getAttempts: () => attempts,
    mockFetch,
    connectSocket,
    emitPartialText,
    emitComplete,
  };
}

function setupSession(engine: AgentEngine, kind: "awb" | "ssh", tag: string): string {
  const creds = makeCreds(tag);
  connectionMode.set("real");
  credentials.set(creds);
  followUpBehavior.set("queue");
  const ws: SoloWorkspaceItem = {
    id: `ws-${tag}`,
    name: "proj",
    rootUri: kind === "ssh" ? "ssh://dev-host/srv/proj" : "/workspace/proj",
    kind,
    updatedAt: Date.now(),
  };
  const sess: SoloSessionItem = {
    id: `sess-${tag}`,
    workspaceId: ws.id,
    title: "R1 Session",
    engine,
    model: engine === "claude-code" ? "claude-sonnet-4-6" : "gpt-5.4",
    permissionMode: "default",
    updatedAt: Date.now(),
  };
  workspaces.set([ws]);
  activeWorkspaceId.set(ws.id);
  sessions.set([sess]);
  messagesBySession.set({ [sess.id]: [] });
  activeSessionId.set(sess.id);
  return sess.id;
}

for (const engine of ["claude-code", "codex"] as const) {
  for (const kind of ["awb", "ssh"] as const) {
    test(`R1 partial-text + exhaust + retry sends once without auto-draining paused queue (${engine}/${kind})`, async () => {
      const origFetch = globalThis.fetch;
      let allowConnect = true;
      const tag = `ex-${engine}-${kind}`;
      const sim = createR1Sim({
        engine,
        kind,
        tag,
        shouldFailConnect: (attempt) => !allowConnect && attempt > 1,
      });
      const store = BeatriceStore.openPath(":memory:");
      try {
        globalThis.fetch = sim.mockFetch;
        setClaudeReconnectBackoffForTesting([600, 1200, 1800]);
        setAgentConnectSocketForTesting(sim.connectSocket);
        setNativeStoreForTesting(store);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        bumpAuthEpoch();

        const sid = setupSession(engine, kind, tag);
        await sendSoloMessage("PARTIAL_Q");
        expect(isStreaming()).toBe(true);
        const sock1 = sim.sockets[0];
        sim.emitPartialText(sock1, "半截部分文本");
        await waitFor(() => messagesBySession()[sid]?.at(-1)?.content ?? "", (c) => c === "半截部分文本");

        // Enqueue a follow-up while streaming
        await sendSoloMessage("QUEUED_AFTER_DROP");
        expect(queuedMessagesBySession()[sid]?.map((q) => q.text)).toEqual(["QUEUED_AFTER_DROP"]);

        // Drop and exhaust all 3 reconnects
        allowConnect = false;
        sock1.drop("net down");
        await waitFor(() => isStreaming(), (v) => v === false, 6500);
        expect(nodeConnectionState()).toBe("connected");

        const msgsAfterDrop = messagesBySession()[sid] ?? [];
        expect(msgsAfterDrop.at(-1)?.content).toBe("半截部分文本");
        expect(msgsAfterDrop.at(-1)?.streaming).toBe(false);
        expect(errorRetryTextBySession()[sid]).toBe("PARTIAL_Q");
        expect(Boolean(liveErrorBySession()[sid]?.message)).toBe(true);
        // Queued item stays paused and preserved, NOT auto-sent!
        expect(queuePausedBySession()[sid]).toBe(true);
        expect(queuedMessagesBySession()[sid]?.map((q) => q.text)).toEqual(["QUEUED_AFTER_DROP"]);

        // Network recovers -> click Retry: sends ONLY "PARTIAL_Q" once; paused queue does NOT auto-replay!
        allowConnect = true;
        await retryLastFailedTurn(sid);
        const sockRetry = sim.sockets.at(-1)!;
        expect(sockRetry.sentPrompts.map(spokenText)).toEqual(["PARTIAL_Q"]);
        sim.emitComplete(sockRetry, "重试成功完整回复");
        await waitFor(() => isStreaming(), (v) => v === false, 2000);
        await sleep(60);

        // Partial text preserved, retry sent once, paused queue still untouched!
        const finalMsgs = messagesBySession()[sid] ?? [];
        expect(finalMsgs.some((m) => m.content === "半截部分文本")).toBe(true);
        expect(finalMsgs.at(-1)?.content).toBe("重试成功完整回复");
        expect(sockRetry.sentPrompts.map(spokenText)).toEqual(["PARTIAL_Q"]);
        expect(queuedMessagesBySession()[sid]?.map((q) => q.text)).toEqual(["QUEUED_AFTER_DROP"]);
      } finally {
        globalThis.fetch = origFetch;
        setAgentConnectSocketForTesting(undefined);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        setNativeStoreForTesting(null);
      }
    }, 20_000);

    if (engine === "claude-code") {
      test(`R1 Claude session/closed after partial text preserves partial text, sets retry & sends once (${kind})`, async () => {
        const origFetch = globalThis.fetch;
        const tag = `sclosed-${kind}`;
        const sim = createR1Sim({ engine: "claude-code", kind, tag });
        const store = BeatriceStore.openPath(":memory:");
        try {
          globalThis.fetch = sim.mockFetch;
          setAgentConnectSocketForTesting(sim.connectSocket);
          setNativeStoreForTesting(store);
          await closeAllLiveAgents();
          resetAccountScopedStores();
          resetSoloInteractionState();
          resetRemoteHistoryHydrationCache();
          bumpAuthEpoch();

          const sid = setupSession("claude-code", kind, tag);
          await sendSoloMessage("CLAUDE_CLOSED_Q");
          const sock1 = sim.sockets[0];
          sim.emitPartialText(sock1, "服务端关闭前的部分输出");
          await waitFor(() => messagesBySession()[sid]?.at(-1)?.content ?? "", (c) => c === "服务端关闭前的部分输出");

          await sendSoloMessage("QUEUED_ON_SERVER_CLOSE");
          sock1.emitFrame({ type: "notification", method: "session/closed", params: { reason: "server stop" } });
          await waitFor(() => isStreaming(), (v) => v === false, 2000);

          expect(messagesBySession()[sid]?.at(-1)?.content).toBe("服务端关闭前的部分输出");
          expect(messagesBySession()[sid]?.at(-1)?.streaming).toBe(false);
          expect(errorRetryTextBySession()[sid]).toBe("CLAUDE_CLOSED_Q");
          expect(liveErrorBySession()[sid]?.message).toBe("server stop");
          expect(queuePausedBySession()[sid]).toBe(true);

          await retryLastFailedTurn(sid);
          const sock2 = sim.sockets[1];
          expect(sock2.sentPrompts.map(spokenText)).toEqual(["CLAUDE_CLOSED_Q"]);
          sim.emitComplete(sock2, "服务端关闭后重试成功");
          await waitFor(() => isStreaming(), (v) => v === false, 2000);
          await sleep(50);
          expect(messagesBySession()[sid]?.some((m) => m.content === "服务端关闭前的部分输出")).toBe(true);
          expect(messagesBySession()[sid]?.at(-1)?.content).toBe("服务端关闭后重试成功");
          expect(queuedMessagesBySession()[sid]?.map((q) => q.text)).toEqual(["QUEUED_ON_SERVER_CLOSE"]);
        } finally {
          globalThis.fetch = origFetch;
          setAgentConnectSocketForTesting(undefined);
          await closeAllLiveAgents();
          resetAccountScopedStores();
          resetSoloInteractionState();
          resetRemoteHistoryHydrationCache();
          setNativeStoreForTesting(null);
        }
      }, 15_000);
    }
  }
}

test("R1 old handle late closed after replacement/stop/logout never terminates B, never deletes B handle, and produces zero spurious retry banners", async () => {
  const origFetch = globalThis.fetch;
  const tag = "late-close-r1";
  const sim = createR1Sim({ engine: "claude-code", kind: "awb", tag });
  const store = BeatriceStore.openPath(":memory:");
  try {
    globalThis.fetch = sim.mockFetch;
    setAgentConnectSocketForTesting(sim.connectSocket);
    setNativeStoreForTesting(store);
    await closeAllLiveAgents();
    resetAccountScopedStores();
    resetSoloInteractionState();
    resetRemoteHistoryHydrationCache();
    bumpAuthEpoch();

    const sid = setupSession("claude-code", "awb", tag);

    // 1. Send A, stream partial text, stop cleanly -> socket closes later: ZERO spurious retry banner!
    await sendSoloMessage("STOP_ME");
    const sockA = sim.sockets[0];
    sim.emitPartialText(sockA, "已停止前部分内容");
    await waitFor(() => messagesBySession()[sid]?.at(-1)?.content ?? "", (c) => c === "已停止前部分内容");
    stopStreaming();
    expect(isStreaming()).toBe(false);
    sockA.emitFrame({ type: "notification", method: "session/closed", params: { reason: "post-stop close" } });
    await sleep(50);
    expect(errorRetryTextBySession()[sid]).toBeUndefined();
    expect(liveErrorBySession()[sid]).toBeUndefined();

    // 2. Send B (opens fresh sockB since dead sockA was cleaned up from liveRuntimes!).
    //    Emit another late close from sockA (or old replaced handle) while B is streaming -> B MUST stay alive!
    await sendSoloMessage("TURN_B");
    expect(sim.sockets.length).toBe(2);
    const sockB = sim.sockets[1];
    expect(isStreaming()).toBe(true);
    sockA.emitFrame({ type: "notification", method: "session/closed", params: { reason: "zombie close" } });
    await sleep(40);
    expect(isStreaming()).toBe(true);
    expect(errorRetryTextBySession()[sid]).toBeUndefined();

    // B completes cleanly (proving B's handle was NOT deleted from liveRuntimes)
    sim.emitComplete(sockB, "B正常完成");
    await waitFor(() => isStreaming(), (v) => v === false, 2000);
    expect(messagesBySession()[sid]?.at(-1)?.content).toBe("B正常完成");

    // 3. Account logout / closeAllLiveAgents while streaming -> ZERO spurious retry banner!
    await sendSoloMessage("LOGOUT_TURN");
    expect(isStreaming()).toBe(true);
    const sockC = sim.sockets.at(-1)!;
    await closeAllLiveAgents();
    bumpAuthEpoch();
    resetAccountScopedStores();
    resetSoloInteractionState();
    sockC.emitFrame({ type: "notification", method: "session/closed", params: { reason: "logout close" } });
    await sleep(40);
    expect(errorRetryTextBySession()[sid]).toBeUndefined();
    expect(liveErrorBySession()[sid]).toBeUndefined();
  } finally {
    globalThis.fetch = origFetch;
    setAgentConnectSocketForTesting(undefined);
    await closeAllLiveAgents();
    resetAccountScopedStores();
    resetSoloInteractionState();
    resetRemoteHistoryHydrationCache();
    setNativeStoreForTesting(null);
  }
}, 20_000);

test("R1 synchronous follow-up inside closed callback preserves newly registered handle and receives closed exactly once", async () => {
  const origFetch = globalThis.fetch;
  const tag = "sync-followup-r1";
  const sim = createR1Sim({ engine: "claude-code", kind: "awb", tag });
  try {
    globalThis.fetch = sim.mockFetch;
    setAgentConnectSocketForTesting(sim.connectSocket);
    await closeAllLiveAgents();

    const creds = makeCreds(tag);
    const sess: SoloSessionItem = {
      id: "sess-sync-r1",
      workspaceId: "ws-sync",
      title: "Sync Followup",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: Date.now(),
    };
    let closedCount = 0;
    let followupStarted: Promise<boolean> | null = null;
    let followupEvents: string[] = [];

    await dispatchRealAgentTurn({
      creds,
      session: sess,
      workspaceRootUri: "/workspace/proj",
      catalogIds: ["claude-sonnet-4-6"],
      text: "FIRST",
      isOwned: () => true,
      onSessionBound: () => {},
      onEvent: (ev) => {
        if (ev.type === "closed") {
          closedCount += 1;
          // Synchronously kick off a new turn on the same session inside the closed callback!
          followupStarted = dispatchRealAgentTurn({
            creds,
            session: sess,
            workspaceRootUri: "/workspace/proj",
            catalogIds: ["claude-sonnet-4-6"],
            text: "SYNC_RETRY",
            isOwned: () => true,
            onSessionBound: () => {},
            onEvent: (ev2) => {
              if (ev2.type === "text_delta") followupEvents.push(ev2.text);
              if (ev2.type === "turn_complete") followupEvents.push("DONE");
            },
          });
        }
      },
    });

    const sock1 = sim.sockets[0];
    // Fire duplicate session/closed frames -> must deliver strictly ONCE!
    sock1.emitFrame({ type: "notification", method: "session/closed", params: { reason: "server stop 1" } });
    sock1.emitFrame({ type: "notification", method: "session/closed", params: { reason: "server stop 2" } });
    expect(closedCount).toBe(1);
    expect(followupStarted).not.toBeNull();
    await followupStarted;

    // Newly registered handle (sock2) MUST remain registered and receive events cleanly!
    expect(sim.sockets.length).toBe(2);
    const sock2 = sim.sockets[1];
    expect(sock2.sentPrompts).toEqual(["SYNC_RETRY"]);
    sim.emitComplete(sock2, "同步续发完成");
    await waitFor(() => followupEvents.includes("DONE"), (v) => v === true, 2000);
    expect(followupEvents).toEqual(["同步续发完成", "DONE"]);
  } finally {
    globalThis.fetch = origFetch;
    setAgentConnectSocketForTesting(undefined);
    await closeAllLiveAgents();
  }
}, 20_000);
