/**
 * INPUT:  Production `sendSoloMessage`, `stopStreaming`, `resumeQueuedDrain`, `selectSoloSession`,
 *         `retryLastFailedTurn`, `dispatchRealAgentTurn`, and `agentManager` startup/reuse ownership.
 * OUTPUT: Phase 2 Batch 9 Supplemental §2.A edge suite covering:
 *         1. Consecutive sends on a reused live connection (Turn 2 reads Turn 2 ownership, never Turn 1)
 *         2. Pre-start stop + delayed WS handshake (closes ONLY old socket, preserves B binding/resumeId/socket)
 *         3. Pre-start stop + account switch (delayed A cannot touch new account)
 *         4. Pre-start stop + session switch (delayed A cannot mutate A binding or active other session)
 *         5. Pre-start stop with queued item -> queue stays paused/preserved -> explicit resume sends once
 *         6. Startup failure + retryLastFailedTurn succeeds with 0 duplicate user turns
 * POS:    Permanent Batch 9 Supplemental §2.A edge regression suite (`src/protocol/`).
 */
import { describe, expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import { closeAllLiveAgents, setAgentConnectSocketForTesting } from "../agent/agentManager";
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
  resumeQueuedDrain,
  retryLastFailedTurn,
  selectSoloSession,
  sendSoloMessage,
  sessions,
  stopStreaming,
  workspaces,
} from "../state/appStore";
import {
  followUpBehavior,
  queuePausedBySession,
  queuedMessagesBySession,
  resetSoloInteractionState,
} from "../state/soloInteractionStore";
import { resetRemoteHistoryHydrationCache } from "../state/app/soloSessionHistory";
import type { AgentEngine, AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(fn: () => T, pred: (v: T) => boolean, timeoutMs = 4000): Promise<T> {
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
    controlPlaneUrl: "https://cp.b9-supp.test",
    nodeId: `node-${tag}`,
    nodeUrl: "https://node.b9-supp.test",
    nodeAccessToken: `tok-${tag}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `usr-${tag}`,
    username: `user-${tag}`,
    displayName: `User ${tag}`,
  };
}

interface ControlledSocket {
  id: number;
  path: string;
  sentFrames: Record<string, unknown>[];
  emitFrame: (frame: unknown) => void;
  closed: boolean;
}

function createControlledHarness(opts: {
  engine: AgentEngine;
  kind?: "awb" | "ssh";
  tag: string;
  onSessionCreate?: (callIdx: number) => Promise<{ id: string } | { fail: string }>;
  onQueryOrThreadStart?: (socketIdx: number, frame: Record<string, unknown>) => Promise<string>;
}) {
  const sockets: ControlledSocket[] = [];
  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let sessionCreateCount = 0;
  let turnSeq = 0;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/rpc")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
      };
      const method = String(body.method ?? "");
      const params = (body.params ?? {}) as Record<string, unknown>;
      rpcCalls.push({ method, params });

      let result: unknown = {};
      if (method === "workspace_get") {
        result = { name: String(params.name ?? "ws"), path: `/srv/workspaces/${String(params.name ?? "ws")}` };
      } else if (method === "workspace_create" || method === "session_set_resume" || method === "ssh_target_set") {
        result = { ok: true };
      } else if (method === "image_tool_probe") {
        result = { available: false };
      } else if (method === "session_create") {
        const idx = ++sessionCreateCount;
        if (opts.onSessionCreate) {
          const outcome = await opts.onSessionCreate(idx);
          if ("fail" in outcome) {
            return new Response(
              JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, error: { code: -32000, message: outcome.fail } }),
              { status: 500, headers: { "content-type": "application/json" } },
            );
          }
          result = { id: outcome.id, workspace_name: String(params.workspace ?? "ws"), engine: opts.engine, resume_id: null };
        } else {
          result = {
            id: `srv-${opts.tag}-${idx}`,
            workspace_name: String(params.workspace ?? "ws"),
            engine: opts.engine,
            resume_id: null,
          };
        }
      } else if (method === "session_get") {
        result = { id: String(params.id ?? `srv-${opts.tag}`), workspace_name: "proj-b9", engine: opts.engine, resume_id: null };
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const connectSocket: typeof connectNodeSocketWithRefresh = async (args) => {
    const idx = sockets.length + 1;
    const sentFrames: Record<string, unknown>[] = [];
    const ctrl: ControlledSocket = {
      id: idx,
      path: args.path,
      sentFrames,
      closed: false,
      emitFrame(frame: unknown) {
        if (ctrl.closed) return;
        args.onText?.(`${JSON.stringify(frame)}\n`);
      },
    };
    sockets.push(ctrl);

    const handle: BeatriceSocketHandle = {
      async sendText(raw: string) {
        if (ctrl.closed) throw new Error("socket closed");
        const frame = JSON.parse(raw.trim()) as Record<string, unknown>;
        sentFrames.push(frame);
        const method = String(frame.method ?? "");
        const id = frame.id as number;

        if (opts.engine === "claude-code") {
          if (method === "protocol/hello") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true, protocolVersion: 6 } });
          } else if (method === "query/start") {
            const resId = opts.onQueryOrThreadStart
              ? await opts.onQueryOrThreadStart(idx, frame)
              : `sdk-res-${opts.tag}-${idx}`;
            ctrl.emitFrame({
              type: "response",
              id,
              result: { sessionId: String((frame.params as Record<string, unknown>)?.sessionId ?? ""), sdkSessionId: resId },
            });
          } else if (method === "query/send" || method === "query/interrupt" || method === "query/close") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true } });
          }
        } else {
          if (method === "initialize") {
            ctrl.emitFrame({ id, result: { serverInfo: { name: "codex-sim" } } });
          } else if (method === "thread/start" || method === "thread/resume") {
            const resId = opts.onQueryOrThreadStart
              ? await opts.onQueryOrThreadStart(idx, frame)
              : `thr-res-${opts.tag}-${idx}`;
            ctrl.emitFrame({ id, result: { thread: { id: resId } } });
          } else if (method === "turn/start") {
            const tid = `cx-turn-${++turnSeq}`;
            ctrl.emitFrame({ id, result: { turn: { id: tid } } });
            ctrl.emitFrame({ method: "turn/started", params: { threadId: `thr-res-${opts.tag}-${idx}`, turnId: tid } });
          } else if (method === "turn/interrupt" || method === "turn/steer") {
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

  return { sockets, rpcCalls, mockFetch, connectSocket };
}

function setupSessionState(tag: string, engine: AgentEngine, kind: "awb" | "ssh" = "awb") {
  const creds = makeCreds(tag);
  connectionMode.set("real");
  credentials.set(creds);
  const ws: SoloWorkspaceItem = {
    id: `ws-${tag}`,
    name: "proj-b9",
    rootUri: kind === "ssh" ? "ssh://dev-host/srv/proj-b9" : "/workspace/proj-b9",
    kind,
    updatedAt: Date.now(),
  };
  const sessMain: SoloSessionItem = {
    id: `sess-main-${tag}`,
    workspaceId: ws.id,
    title: "New Session",
    engine,
    model: engine === "claude-code" ? "claude-sonnet-4-6" : "gpt-5.4",
    permissionMode: "default",
    ephemeralDraft: true,
    updatedAt: Date.now(),
  };
  const sessOther: SoloSessionItem = {
    id: `sess-other-${tag}`,
    workspaceId: ws.id,
    title: "Other Session",
    engine,
    model: sessMain.model,
    permissionMode: "default",
    ephemeralDraft: false,
    updatedAt: Date.now() - 1000,
  };
  workspaces.set([ws]);
  activeWorkspaceId.set(ws.id);
  sessions.set([sessMain, sessOther]);
  messagesBySession.set({ [sessMain.id]: [], [sessOther.id]: [] });
  activeSessionId.set(sessMain.id);
  return { creds, ws, sessMain, sessOther };
}

describe("Batch 9 Supplemental §2.A — Pre-Start Cancellation, Reused Runtime Ownership & Edge Cases", () => {
  test("1. Reused live connection consecutive sends bind Turn 2 callback ownership cleanly (never reusing Turn 1)", async () => {
    const origFetch = globalThis.fetch;
    const tag = "reuse-cc";
    const sim = createControlledHarness({ engine: "claude-code", tag });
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
      const { sessMain } = setupSessionState(tag, "claude-code");

      // Turn 1 opens socket #1
      await sendSoloMessage("TURN_ONE");
      await waitFor(() => sim.sockets.length, (n) => n === 1);
      const sock = sim.sockets[0];
      await waitFor(() => sock.sentFrames.some((f) => f.method === "query/send"), Boolean);
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: {
          message: {
            type: "stream_event",
            event: { type: "content_block_delta", delta: { type: "text_delta", text: "REPLY_ONE" } },
          },
        },
      });
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: false } },
      });
      await waitFor(() => isStreaming(), (v) => v === false);

      // Turn 2 reuses the EXACT SAME socket #1 (Turn 1's `isOwned()` is now false because turnSeq advanced!)
      await sendSoloMessage("TURN_TWO");
      expect(sim.sockets.length).toBe(1);
      await waitFor(() => sock.sentFrames.filter((f) => f.method === "query/send").length, (n) => n === 2);

      // Emit streaming text & completion on Turn 2 — MUST pass through Turn 2's rebound `sink.isOwned()` & `sink.onEvent`
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: {
          message: {
            type: "stream_event",
            event: { type: "content_block_delta", delta: { type: "text_delta", text: "REPLY_TWO" } },
          },
        },
      });
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: false } },
      });
      await waitFor(() => isStreaming(), (v) => v === false);

      const msgs = messagesBySession()[sessMain.id] ?? [];
      expect(msgs.map((m) => [m.role, m.content])).toEqual([
        ["user", "TURN_ONE"],
        ["assistant", "REPLY_ONE"],
        ["user", "TURN_TWO"],
        ["assistant", "REPLY_TWO"],
      ]);
      expect(sessions().find((s) => s.id === sessMain.id)?.resumeId).toBe("sdk-res-reuse-cc-1");
      expect(sim.sockets.length).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 15_000);

  test("2. Delayed WS handshake (query/start): Stop + Follow-up B -> releasing old handshake closes ONLY old socket & preserves B binding/resumeId", async () => {
    const origFetch = globalThis.fetch;
    const tag = "delayed-hs";
    let releaseHandshakeA!: () => void;
    const handshakeAGate = new Promise<void>((r) => {
      releaseHandshakeA = r;
    });
    let handshakeAHeld = false;

    const sim = createControlledHarness({
      engine: "claude-code",
      tag,
      onSessionCreate: async (idx) => ({ id: idx === 1 ? "srv-A-hs" : "srv-B-hs" }),
      onQueryOrThreadStart: async (sockIdx) => {
        if (sockIdx === 1) {
          handshakeAHeld = true;
          await handshakeAGate;
          return "sdk-res-A-stale";
        }
        return "sdk-res-B-live";
      },
    });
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
      const { sessMain } = setupSessionState(tag, "claude-code");

      const first = sendSoloMessage("OLD_HS_REQ");
      await waitFor(() => handshakeAHeld, Boolean);
      expect(sim.sockets.length).toBe(1);

      // Stop A while its query/start handshake is still pending, then immediately send B!
      stopStreaming();
      expect(isStreaming()).toBe(false);
      await sendSoloMessage("NEW_HS_REQ");
      await waitFor(() => sim.sockets.length, (n) => n === 2);
      const sockA = sim.sockets[0];
      const sockB = sim.sockets[1];
      await waitFor(() => sockB.sentFrames.some((f) => f.method === "query/send"), Boolean);
      const boundBefore = sessions().find((s) => s.id === sessMain.id);
      expect(boundBefore?.serverSessionId).toBe("srv-B-hs");
      expect(boundBefore?.resumeId).toBe("sdk-res-B-live");

      // Release delayed handshake A -> MUST close ONLY sockA, leave sockB alive, zero query/send on sockA, zero stale resumeId!
      releaseHandshakeA();
      await first;
      await sleep(30);

      expect(sockA.closed).toBe(true);
      expect(sockB.closed).toBe(false);
      expect(sockA.sentFrames.filter((f) => f.method === "query/send").length).toBe(0);
      expect(sockB.sentFrames.filter((f) => f.method === "query/send").length).toBe(1);
      const boundAfter = sessions().find((s) => s.id === sessMain.id);
      expect(boundAfter?.serverSessionId).toBe("srv-B-hs");
      expect(boundAfter?.resumeId).toBe("sdk-res-B-live");
      expect(isStreaming()).toBe(true);
      const staleResumeRpc = sim.rpcCalls.filter(
        (c) => c.method === "session_set_resume" && c.params.resume_id === "sdk-res-A-stale",
      );
      expect(staleResumeRpc.length).toBe(0);
    } finally {
      releaseHandshakeA();
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 15_000);

  test("3. Pre-start stop + account switch & session switch: delayed A mutates ZERO state, bindings, or connection status", async () => {
    const origFetch = globalThis.fetch;
    const tag = "acct-sess-sw";
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((r) => {
      releaseCreate = r;
    });
    let held = false;

    const sim = createControlledHarness({
      engine: "codex",
      kind: "ssh",
      tag,
      onSessionCreate: async () => {
        held = true;
        await createGate;
        return { id: "srv-stale-acct" };
      },
    });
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
      const { sessMain, sessOther } = setupSessionState(tag, "codex", "ssh");

      const first = sendSoloMessage("STALE_SSH_REQ");
      await waitFor(() => held, Boolean);
      stopStreaming();
      selectSoloSession(sessOther.id);
      expect(activeSessionId()).toBe(sessOther.id);
      expect(isStreaming()).toBe(false);

      // Switch account completely (Account A -> Account B) reusing the exact same session ID!
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      bumpAuthEpoch();
      setupSessionState(tag, "codex", "ssh");
      nodeConnectionState.set("connected");

      releaseCreate();
      await first;
      await sleep(30);

      expect(sim.sockets.length).toBe(0);
      expect(sim.rpcCalls.filter((c) => c.method === "ssh_target_set").length).toBe(0);
      expect(sessions().find((s) => s.id === sessMain.id)?.serverSessionId).toBeUndefined();
      expect(isStreaming()).toBe(false);
      expect(nodeConnectionState()).toBe("connected");
    } finally {
      releaseCreate();
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 15_000);

  test("4. Pre-start stop with queued follow-up preserves & pauses queue; explicit resume sends queued item once; startup failure retry sends 0 duplicate user turns", async () => {
    const origFetch = globalThis.fetch;
    const tag = "queue-retry";
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let firstHeld = false;

    const sim = createControlledHarness({
      engine: "claude-code",
      tag,
      onSessionCreate: async (idx) => {
        if (idx === 1) {
          firstHeld = true;
          await firstGate;
          return { id: "srv-cancelled-1" };
        }
        if (idx === 2) {
          return { fail: "transient create 500" };
        }
        return { id: `srv-ok-${idx}` };
      },
    });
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
      followUpBehavior.set("queue");
      const { sessMain } = setupSessionState(tag, "claude-code");

      // Send A (stuck in session_create), enqueue Q1 while A is starting, then Stop
      const first = sendSoloMessage("PRE_START_A");
      await waitFor(() => firstHeld, Boolean);
      await sendSoloMessage("QUEUED_Q1");
      expect((queuedMessagesBySession()[sessMain.id] ?? []).map((q) => q.text)).toEqual(["QUEUED_Q1"]);

      stopStreaming();
      expect(isStreaming()).toBe(false);
      expect(queuePausedBySession()[sessMain.id]).toBe(true);
      expect((queuedMessagesBySession()[sessMain.id] ?? []).map((q) => q.text)).toEqual(["QUEUED_Q1"]);

      releaseFirst();
      await first;
      await sleep(30);
      expect(sim.sockets.length).toBe(0);
      expect(sessions().find((s) => s.id === sessMain.id)?.serverSessionId).toBeUndefined();

      // Resume queue -> idx=2 fails session_create (500) -> exposes retryable error -> retryLastFailedTurn succeeds (idx=3) with 0 duplicate user turns!
      resumeQueuedDrain(sessMain.id);
      await waitFor(() => isStreaming(), (v) => v === false);
      const userMsgsAfterFail = (messagesBySession()[sessMain.id] ?? []).filter((m) => m.role === "user");
      expect(userMsgsAfterFail.map((m) => m.content)).toEqual(["PRE_START_A", "QUEUED_Q1"]);

      await retryLastFailedTurn(sessMain.id);
      await waitFor(() => sim.sockets.length, (n) => n === 1);
      await waitFor(() => sim.sockets[0].sentFrames.some((f) => f.method === "query/send"), Boolean);
      const sentTexts = sim.sockets[0].sentFrames
        .filter((f) => f.method === "query/send")
        .map((f) => JSON.stringify(f));
      expect(sentTexts.length).toBe(1);
      expect(sentTexts[0]).toContain("QUEUED_Q1");
      expect(sentTexts[0]).not.toContain("PRE_START_A");
      const userMsgsAfterRetry = (messagesBySession()[sessMain.id] ?? []).filter((m) => m.role === "user");
      expect(userMsgsAfterRetry.map((m) => m.content)).toEqual(["PRE_START_A", "QUEUED_Q1"]);
      expect(sessions().find((s) => s.id === sessMain.id)?.serverSessionId).toBe("srv-ok-3");
    } finally {
      releaseFirst();
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 15_000);
});
