/**
 * INPUT:  Production `sendSoloMessage` -> `dispatchRealAgentTurn` -> `startClaudeRuntime` /
 *         `startCodexRuntime`, `stopStreaming`, `resumeQueuedDrain`, `hydrateRealAccountState`,
 *         and `hydrateRemoteSoloSessionMessages` wired to simulated HTTP RPC + WebSocket + isolated SQLite.
 * OUTPUT: Phase 2 Batch 9 §3 (Matrix Rows 12–16) simulated real-protocol turn lifecycle suite
 *         covering all 4 `(Claude Code | Codex) × (AWB | SSH)` combos, late event suppression,
 *         queue pause/resume, steer vs queue contrast, disconnect reconnect + retry, and cold-restart
 *         remote history alignment (distinct from real authorized server / paid engine `待验`).
 * POS:    Permanent Batch 9 S02 turn lifecycle & persistence test suite (`src/protocol/`).
 */
import { describe, expect, test } from "nsh/test";
import { unlink } from "fs/promises";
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
  selectSoloSession,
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
import {
  hydrateRemoteSoloSessionMessages,
  resetRemoteHistoryHydrationCache,
} from "../state/app/soloSessionHistory";
import { accountNamespace, hydrateRealAccountState } from "../state/persistence";
import type { AgentEngine, AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import { spokenText } from "../state/app/agentText";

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
    controlPlaneUrl: "https://cp.b9-sim.test",
    nodeId: `node-${tag}`,
    nodeUrl: "https://node.b9-sim.test",
    nodeAccessToken: `tok-${tag}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `usr-${tag}`,
    username: `user-${tag}`,
    displayName: `User ${tag}`,
  };
}

interface FakeSocketController {
  path: string;
  sentFrames: Record<string, unknown>[];
  emitFrame: (frame: unknown) => void;
  dropUnexpected: (reason?: string) => void;
  closed: boolean;
}

function createSimHarness(opts: {
  engine: AgentEngine;
  kind: "awb" | "ssh";
  tag: string;
  transcriptJsonl: () => string;
}) {
  const sockets: FakeSocketController[] = [];
  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const serverSessionId = `srv-sess-${opts.tag}`;
  const resumeId = opts.engine === "claude-code" ? `sdk-res-${opts.tag}` : `thr-res-${opts.tag}`;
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
      } else if (method === "workspace_create") {
        result = { ok: true };
      } else if (method === "session_create") {
        result = { id: serverSessionId, workspace_name: String(params.workspace ?? "ws"), engine: opts.engine, resume_id: null };
      } else if (method === "session_get") {
        result = { id: serverSessionId, workspace_name: "proj-b9", engine: opts.engine, resume_id: resumeId };
      } else if (method === "session_set_resume" || method === "ssh_target_set") {
        result = { ok: true };
      } else if (method === "image_tool_probe") {
        result = { available: false };
      } else if (method === "transcript_list") {
        const path =
          opts.engine === "claude-code"
            ? `/home/awb/.claude/projects/proj/${resumeId}.jsonl`
            : `/home/awb/.codex/sessions/2026/12/18/rollout-${resumeId}.jsonl`;
        result = { files: [{ path, size: 1024, mtimeMs: Date.now() }] };
      } else if (method === "transcript_read") {
        const content = opts.transcriptJsonl();
        const bytes = new TextEncoder().encode(content).byteLength;
        const reqPath = String(params.path ?? "");
        result = {
          transcript: {
            path: reqPath,
            size: bytes,
            mtimeMs: Date.now(),
            offset: 0,
            nextOffset: bytes,
            eof: true,
            reset: false,
            content,
          },
        };
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const connectSocket: typeof connectNodeSocketWithRefresh = async (args) => {
    const sentFrames: Record<string, unknown>[] = [];
    const ctrl: FakeSocketController = {
      path: args.path,
      sentFrames,
      closed: false,
      emitFrame(frame: unknown) {
        if (ctrl.closed) return;
        args.onText?.(`${JSON.stringify(frame)}\n`);
      },
      dropUnexpected(reason = "network drop") {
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
        sentFrames.push(frame);

        if (opts.engine === "claude-code") {
          const method = String(frame.method ?? "");
          const id = frame.id as number;
          if (method === "protocol/hello") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true, protocolVersion: 6 } });
          } else if (method === "query/start") {
            ctrl.emitFrame({
              type: "response",
              id,
              result: { sessionId: serverSessionId, sdkSessionId: resumeId },
            });
          } else if (method === "query/send" || method === "query/interrupt" || method === "query/close") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true } });
          }
        } else {
          const method = String(frame.method ?? "");
          const id = frame.id as number;
          if (method === "initialize") {
            ctrl.emitFrame({ id, result: { serverInfo: { name: "codex-sim" } } });
          } else if (method === "thread/start" || method === "thread/resume") {
            ctrl.emitFrame({ id, result: { thread: { id: resumeId } } });
          } else if (method === "turn/start") {
            const tid = `cx-turn-${++turnSeq}`;
            ctrl.emitFrame({ id, result: { turn: { id: tid } } });
            ctrl.emitFrame({ method: "turn/started", params: { threadId: resumeId, turnId: tid } });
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

  return { sockets, rpcCalls, mockFetch, connectSocket, serverSessionId, resumeId };
}

function buildRemoteTranscriptJsonl(
  engine: AgentEngine,
  pairs: Array<{ user: string; assistant: string }>,
): string {
  const lines: string[] = [];
  let ts = Date.parse("2026-12-18T09:00:00.000Z");
  for (let i = 0; i < pairs.length; i += 1) {
    const p = pairs[i];
    if (engine === "claude-code") {
      lines.push(
        JSON.stringify({
          type: "user",
          uuid: `u-hist-${i}`,
          timestamp: new Date(ts).toISOString(),
          message: { role: "user", content: p.user },
        }),
      );
      ts += 1000;
      lines.push(
        JSON.stringify({
          type: "assistant",
          uuid: `a-hist-${i}`,
          timestamp: new Date(ts).toISOString(),
          message: { id: `msg-hist-${i}`, role: "assistant", content: [{ type: "text", text: p.assistant }] },
        }),
      );
      ts += 1000;
    } else {
      lines.push(
        JSON.stringify({
          type: "response_item",
          timestamp: new Date(ts).toISOString(),
          payload: { type: "message", role: "user", content: [{ type: "input_text", text: p.user }] },
        }),
      );
      ts += 1000;
      lines.push(
        JSON.stringify({
          type: "response_item",
          timestamp: new Date(ts).toISOString(),
          payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: p.assistant }] },
        }),
      );
      ts += 1000;
    }
  }
  return lines.join("\n");
}

const MATRIX: Array<{ row: number; engine: AgentEngine; kind: "awb" | "ssh" }> = [
  { row: 12, engine: "claude-code", kind: "awb" },
  { row: 13, engine: "claude-code", kind: "ssh" },
  { row: 14, engine: "codex", kind: "awb" },
  { row: 15, engine: "codex", kind: "ssh" },
];

describe("Batch 9 §3 — S02 Four-Combo Real-Protocol Turn Lifecycle (Rows 12–15)", () => {
  for (const combo of MATRIX) {
    test(`Row ${combo.row}: ${combo.engine} / ${combo.kind.toUpperCase()} — single send, mid-reply stop + late poison injection, follow-up, session switch & cold-restart history alignment`, async () => {
      const origFetch = globalThis.fetch;
      const tag = `${combo.engine}-${combo.kind}-${Date.now().toString(36)}`;
      const tmpBase =
        (typeof process !== "undefined" &&
          (process.env?.TMPDIR || process.env?.TEMP || process.env?.TMP)) ||
        "/tmp";
      const dbPath = `${tmpBase.replace(/[\\/]+$/, "")}/beatrice-b9-${tag}.sqlite`;
      const store1 = BeatriceStore.openPath(dbPath);
      let transcriptPairs: Array<{ user: string; assistant: string }> = [];
      const sim = createSimHarness({
        engine: combo.engine,
        kind: combo.kind,
        tag,
        transcriptJsonl: () => buildRemoteTranscriptJsonl(combo.engine, transcriptPairs),
      });

      try {
        globalThis.fetch = sim.mockFetch;
        setAgentConnectSocketForTesting(sim.connectSocket);
        setNativeStoreForTesting(store1);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        bumpAuthEpoch();

        const creds = makeCreds(tag);
        connectionMode.set("real");
        credentials.set(creds);

        const ws: SoloWorkspaceItem = {
          id: `ws-${tag}`,
          name: "proj-b9",
          rootUri: combo.kind === "ssh" ? "ssh://dev-host/srv/proj-b9" : "/workspace/proj-b9",
          kind: combo.kind,
          updatedAt: Date.now(),
        };
        const sessMain: SoloSessionItem = {
          id: `sess-main-${tag}`,
          workspaceId: ws.id,
          title: "New Session",
          engine: combo.engine,
          model: combo.engine === "claude-code" ? "claude-sonnet-4-6" : "gpt-5.4",
          permissionMode: "default",
          ephemeralDraft: true,
          updatedAt: Date.now(),
        };
        const sessOther: SoloSessionItem = {
          id: `sess-other-${tag}`,
          workspaceId: ws.id,
          title: "Other Session",
          engine: combo.engine,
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

        // --- 1) Normal Turn 1: exactly 1 outgoing request & 1 completed reply ---
        await sendSoloMessage("第一轮正常提问");
        await waitFor(() => sim.sockets.length, (n) => n === 1);
        const sock = sim.sockets[0];
        const sendMethod = combo.engine === "claude-code" ? "query/send" : "turn/start";
        expect(sock.sentFrames.filter((f) => f.method === sendMethod)).toHaveLength(1);
        // Verify SSH calls ssh_target_set while AWB does not
        const sshRpcCount = sim.rpcCalls.filter((c) => c.method === "ssh_target_set").length;
        expect(sshRpcCount).toBe(combo.kind === "ssh" ? 1 : 0);

        if (combo.engine === "claude-code") {
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "stream_event",
                event: { type: "content_block_delta", delta: { type: "text_delta", text: "第一轮回复完成" } },
              },
            },
          });
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: { message: { type: "result", is_error: false, usage: { input_tokens: 10, output_tokens: 12 } } },
          });
        } else {
          sock.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-1", delta: "第一轮回复完成" } });
          sock.emitFrame({ method: "turn/completed", params: { turn: { id: "cx-turn-1", status: "completed" } } });
        }
        await waitFor(() => isStreaming(), (s) => s === false);
        const afterT1 = messagesBySession()[sessMain.id] ?? [];
        expect(afterT1.map((m) => [m.role, m.content])).toEqual([
          ["user", "第一轮正常提问"],
          ["assistant", "第一轮回复完成"],
        ]);

        // Log anonymized verification record (session/project/engine/turn IDs)
        console.log(
          "B9_S02_COMBO=" +
            JSON.stringify({
              row: combo.row,
              engine: combo.engine,
              kind: combo.kind,
              sessionId: `anon-sess-${combo.row}`,
              projectId: `anon-proj-${combo.kind}`,
              serverSessionBound: Boolean(sessions().find((s) => s.id === sessMain.id)?.serverSessionId),
              resumeBound: Boolean(sessions().find((s) => s.id === sessMain.id)?.resumeId),
              turn1Id: combo.engine === "claude-code" ? "cc-turn-1" : "cx-turn-1",
            }),
        );

        // --- 2) Long Reply Turn 2 -> Stop -> Immediate Turn 3 -> Inject Late Turn 2 Poison -> Switch Session ---
        await sendSoloMessage("第二轮长回复将被停止");
        expect(sock.sentFrames.filter((f) => f.method === sendMethod)).toHaveLength(2);
        if (combo.engine === "claude-code") {
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "stream_event",
                event: { type: "content_block_delta", delta: { type: "text_delta", text: "长回复前半段" } },
              },
            },
          });
        } else {
          sock.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-2", delta: "长回复前半段" } });
        }
        await waitFor(
          () => (messagesBySession()[sessMain.id] ?? []).at(-1)?.content ?? "",
          (c) => c === "长回复前半段",
        );

        // Stop Turn 2 mid-stream
        stopStreaming();
        expect(isStreaming()).toBe(false);
        const interruptMethod = combo.engine === "claude-code" ? "query/interrupt" : "turn/interrupt";
        await waitFor(() => sock.sentFrames.filter((f) => f.method === interruptMethod).length, (n) => n === 1);

        // Immediately send Turn 3 BEFORE Turn 2's late frames arrive!
        await sendSoloMessage("第三轮续发问题");
        expect(sock.sentFrames.filter((f) => f.method === sendMethod)).toHaveLength(3);
        expect(isStreaming()).toBe(true);

        // Actively inject Turn 2's late text, tool_start, tool_result, and turn_complete!
        if (combo.engine === "claude-code") {
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "stream_event",
                event: { type: "content_block_delta", delta: { type: "text_delta", text: "LATE_TURN2_POISON" } },
              },
            },
          });
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "stream_event",
                event: {
                  type: "content_block_start",
                  content_block: { type: "tool_use", id: "late-tool-1", name: "Bash", input: { command: "echo poison" } },
                },
              },
            },
          });
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "user",
                message: {
                  role: "user",
                  content: [{ type: "tool_result", tool_use_id: "late-tool-1", content: "poison-output" }],
                },
              },
            },
          });
          // Turn 2's late result MUST be consumed & dropped without ending Turn 3!
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: { message: { type: "result", is_error: true, result: "interrupted" } },
          });
        } else {
          sock.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-2", delta: "LATE_TURN2_POISON" } });
          sock.emitFrame({
            method: "item/started",
            params: { turnId: "cx-turn-2", item: { id: "late-cx-tool", type: "commandExecution", command: "echo poison" } },
          });
          sock.emitFrame({
            method: "item/completed",
            params: { turnId: "cx-turn-2", item: { id: "late-cx-tool", type: "commandExecution", output: "poison-output" } },
          });
          sock.emitFrame({ method: "turn/completed", params: { turn: { id: "cx-turn-2", status: "interrupted" } } });
        }

        await sleep(30);
        // Verify ZERO poison on Turn 2 or Turn 3, and Turn 3 is STILL streaming!
        const duringT3 = messagesBySession()[sessMain.id] ?? [];
        expect(duringT3[3]?.content).toBe("长回复前半段");
        expect(duringT3[3]?.toolCalls ?? []).toEqual([]);
        expect(duringT3[5]?.content).toBe("");
        expect(duringT3[5]?.toolCalls ?? []).toEqual([]);
        expect(duringT3[5]?.streaming).toBe(true);
        expect(isStreaming()).toBe(true);

        // Switch to Session B while Turn 3 is still running -> Session B is idle & untouched!
        selectSoloSession(sessOther.id);
        expect(activeSessionId()).toBe(sessOther.id);
        expect(isStreaming()).toBe(false);

        // Emit Turn 3's legitimate reply & completion while user is viewing Session B
        if (combo.engine === "claude-code") {
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: {
              message: {
                type: "stream_event",
                event: { type: "content_block_delta", delta: { type: "text_delta", text: "第三轮正常回复" } },
              },
            },
          });
          sock.emitFrame({
            type: "notification",
            method: "query/event",
            params: { message: { type: "result", is_error: false, usage: { input_tokens: 15, output_tokens: 20 } } },
          });
        } else {
          sock.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-3", delta: "第三轮正常回复" } });
          sock.emitFrame({ method: "turn/completed", params: { turn: { id: "cx-turn-3", status: "completed" } } });
        }
        await waitFor(
          () => (messagesBySession()[sessMain.id] ?? []).at(-1)?.streaming,
          (st) => st === false,
        );

        // Session B remained 100% clean
        expect(messagesBySession()[sessOther.id]).toEqual([]);
        expect(isStreaming()).toBe(false);

        // Switch back to Session Main -> verify exact 3-turn transcript without any poison
        selectSoloSession(sessMain.id);
        const beforeRestart = messagesBySession()[sessMain.id] ?? [];
        expect(beforeRestart.map((m) => [m.role, m.content])).toEqual([
          ["user", "第一轮正常提问"],
          ["assistant", "第一轮回复完成"],
          ["user", "第二轮长回复将被停止"],
          ["assistant", "长回复前半段"],
          ["user", "第三轮续发问题"],
          ["assistant", "第三轮正常回复"],
        ]);

        // --- 3) Cold Restart from isolated SQLite disk file + Remote Transcript Alignment ---
        transcriptPairs = [
          { user: "第一轮正常提问", assistant: "第一轮回复完成" },
          { user: "第二轮长回复将被停止", assistant: "长回复前半段" },
          { user: "第三轮续发问题", assistant: "第三轮正常回复" },
        ];
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        bumpAuthEpoch();

        const store2 = BeatriceStore.openPath(dbPath);
        setNativeStoreForTesting(store2);
        connectionMode.set("real");
        credentials.set(creds);

        const loaded = await hydrateRealAccountState(accountNamespace(creds), store2, [ws]);
        expect(loaded).not.toBeNull();
        const recoveredSess = loaded!.sessions.find((s) => s.id === sessMain.id);
        expect(recoveredSess).toBeTruthy();
        expect(recoveredSess?.engine).toBe(combo.engine);
        expect(recoveredSess?.serverSessionId).toBe(sim.serverSessionId);
        expect(recoveredSess?.resumeId).toBe(sim.resumeId);
        const localMsgs = loaded!.messagesBySession[sessMain.id] ?? [];
        expect(localMsgs.map((m) => [m.role, m.content])).toEqual([
          ["user", "第一轮正常提问"],
          ["assistant", "第一轮回复完成"],
          ["user", "第二轮长回复将被停止"],
          ["assistant", "长回复前半段"],
          ["user", "第三轮续发问题"],
          ["assistant", "第三轮正常回复"],
        ]);

        // Also hydrate from remote server transcript -> must match 1:1 with zero duplicates!
        workspaces.set([ws]);
        sessions.set(loaded!.sessions);
        messagesBySession.set(loaded!.messagesBySession);
        activeWorkspaceId.set(ws.id);
        activeSessionId.set(sessMain.id);
        const hydrated = await hydrateRemoteSoloSessionMessages(recoveredSess!, { force: true });
        expect(hydrated).toBe(true);
        const alignedMsgs = messagesBySession()[sessMain.id] ?? [];
        expect(alignedMsgs.map((m) => [m.role, m.content])).toEqual([
          ["user", "第一轮正常提问"],
          ["assistant", "第一轮回复完成"],
          ["user", "第二轮长回复将被停止"],
          ["assistant", "长回复前半段"],
          ["user", "第三轮续发问题"],
          ["assistant", "第三轮正常回复"],
        ]);
      } finally {
        globalThis.fetch = origFetch;
        setAgentConnectSocketForTesting(undefined);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        setNativeStoreForTesting(null);
        await Promise.all([
          unlink(dbPath).catch(() => {}),
          unlink(`${dbPath}-wal`).catch(() => {}),
          unlink(`${dbPath}-shm`).catch(() => {}),
        ]);
      }
    }, 30_000);
  }
});

describe("Batch 9 §3 — S02 Queue Pause/Resume, Steer vs Queue, and Disconnect Retry (Row 16)", () => {
  test("Row 16a: Stop with queued items pauses & preserves queue; explicit resume sends each item sequentially once", async () => {
    const origFetch = globalThis.fetch;
    const tag = `qpause-${Date.now().toString(36)}`;
    const sim = createSimHarness({
      engine: "claude-code",
      kind: "awb",
      tag,
      transcriptJsonl: () => "",
    });
    const memStore = BeatriceStore.openPath(":memory:");

    try {
      globalThis.fetch = sim.mockFetch;
      setAgentConnectSocketForTesting(sim.connectSocket);
      setNativeStoreForTesting(memStore);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      bumpAuthEpoch();

      connectionMode.set("real");
      credentials.set(makeCreds(tag));
      followUpBehavior.set("queue");
      workspaces.set([{ id: "ws-q", name: "proj-b9", rootUri: "/workspace/proj-b9", kind: "awb", updatedAt: Date.now() }]);
      activeWorkspaceId.set("ws-q");
      sessions.set([
        {
          id: "sess-q",
          workspaceId: "ws-q",
          title: "Queue Test",
          engine: "claude-code",
          model: "claude-sonnet-4-6",
          permissionMode: "default",
          updatedAt: Date.now(),
        },
      ]);
      messagesBySession.set({ "sess-q": [] });
      activeSessionId.set("sess-q");

      // Start Turn 1, enqueue Q1 and Q2 while streaming
      await sendSoloMessage("主任务一");
      const sock = sim.sockets[0];
      expect(isStreaming()).toBe(true);

      await sendSoloMessage("排队任务一");
      await sendSoloMessage("排队任务二");
      expect(queuedMessagesBySession()["sess-q"]?.map((q) => q.text)).toEqual(["排队任务一", "排队任务二"]);
      expect(sock.sentFrames.filter((f) => f.method === "query/send")).toHaveLength(1);

      // Stop -> queue MUST be preserved and paused (0 auto-sends)
      stopStreaming();
      expect(queuePausedBySession()["sess-q"]).toBe(true);
      expect(queuedMessagesBySession()["sess-q"]?.map((q) => q.text)).toEqual(["排队任务一", "排队任务二"]);
      // Emit Turn 1's interrupted result so runtime finishes draining Turn 1
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: true, result: "interrupted" } },
      });
      await sleep(50);
      // Still paused — Q1 MUST NOT have auto-dispatched!
      expect(sock.sentFrames.filter((f) => f.method === "query/send")).toHaveLength(1);
      expect(queuedMessagesBySession()["sess-q"]?.map((q) => q.text)).toEqual(["排队任务一", "排队任务二"]);

      // Explicitly resume -> sends Q1 once, then after Q1 completes, sends Q2 once!
      resumeQueuedDrain("sess-q");
      await waitFor(() => sock.sentFrames.filter((f) => f.method === "query/send").length, (n) => n === 2);
      expect(queuePausedBySession()["sess-q"]).toBe(false);
      expect(queuedMessagesBySession()["sess-q"]?.map((q) => q.text)).toEqual(["排队任务二"]);

      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: {
          message: { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Q1完成" } } },
        },
      });
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: false } },
      });

      // Q2 auto-drains right after Q1 completes
      await waitFor(() => sock.sentFrames.filter((f) => f.method === "query/send").length, (n) => n === 3);
      expect(queuedMessagesBySession()["sess-q"] ?? []).toEqual([]);

      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: {
          message: { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Q2完成" } } },
        },
      });
      sock.emitFrame({
        type: "notification",
        method: "query/event",
        params: { message: { type: "result", is_error: false } },
      });
      await waitFor(() => isStreaming(), (s) => s === false);

      const sentTexts = sock.sentFrames
        .filter((f) => f.method === "query/send")
        .map((f) => ((f.params as Record<string, unknown>).message as { message: { content: string } }).message.content);
      expect(sentTexts.map(spokenText)).toEqual(["主任务一", "排队任务一", "排队任务二"]);
    } finally {
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 20_000);

  test("Row 16b: Steer vs Queue wire contrast on Codex (turn/steer with expectedTurnId vs queuedMessagesBySession) & mid-turn disconnect reconnect + retry", async () => {
    const origFetch = globalThis.fetch;
    const tag = `steer-disc-${Date.now().toString(36)}`;
    const sim = createSimHarness({
      engine: "codex",
      kind: "awb",
      tag,
      transcriptJsonl: () => "",
    });
    const memStore = BeatriceStore.openPath(":memory:");

    try {
      globalThis.fetch = sim.mockFetch;
      setAgentConnectSocketForTesting(sim.connectSocket);
      setNativeStoreForTesting(memStore);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      bumpAuthEpoch();

      connectionMode.set("real");
      credentials.set(makeCreds(tag));
      workspaces.set([{ id: "ws-sd", name: "proj-b9", rootUri: "/workspace/proj-b9", kind: "awb", updatedAt: Date.now() }]);
      activeWorkspaceId.set("ws-sd");
      sessions.set([
        {
          id: "sess-sd",
          workspaceId: "ws-sd",
          title: "Steer & Disconnect",
          engine: "codex",
          model: "gpt-5.4",
          permissionMode: "default",
          updatedAt: Date.now(),
        },
      ]);
      messagesBySession.set({ "sess-sd": [] });
      activeSessionId.set("sess-sd");

      // 1) Start Turn 1 on Codex -> verify Steer emits `turn/steer` with expectedTurnId="cx-turn-1" while Queue enqueues
      await sendSoloMessage("初始分析任务");
      const sock1 = sim.sockets[0];
      expect(isStreaming()).toBe(true);

      await sendSoloMessage("插话纠偏指令", { delivery: "steer" });
      const steerFrames = sock1.sentFrames.filter((f) => f.method === "turn/steer");
      expect(steerFrames).toHaveLength(1);
      expect((steerFrames[0].params as Record<string, unknown>).expectedTurnId).toBe("cx-turn-1");
      expect(queuedMessagesBySession()["sess-sd"] ?? []).toEqual([]);

      await sendSoloMessage("排队后续任务", { delivery: "queue" });
      expect(sock1.sentFrames.filter((f) => f.method === "turn/steer")).toHaveLength(1);
      expect(queuedMessagesBySession()["sess-sd"]?.map((q) => q.text)).toEqual(["排队后续任务"]);
      // Clear queued item before disconnect retry sub-test
      resetSoloInteractionState();

      // 2) Mid-turn unexpected disconnect -> partial reply preserved -> auto-reconnect -> retry reuses user turn
      sock1.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-1", delta: "断线前局部输出" } });
      await waitFor(
        () => (messagesBySession()["sess-sd"] ?? []).some((m) => m.content === "断线前局部输出"),
        Boolean,
      );

      // Trigger unexpected socket drop mid-turn
      sock1.dropUnexpected("transport reset");
      // It reconnects by itself: no word of the server being out of reach.
      expect(nodeConnectionState()).toBe("connected");

      // Wait for bounded auto-reconnect (attempt 1 = 600ms) -> reconnected & old turn surfaces retryable error
      await waitFor(() => sim.sockets.length, (n) => n === 2, 3000);
      await waitFor(() => isStreaming(), (s) => s === false, 3000);

      expect(errorRetryTextBySession()["sess-sd"]).toBe("初始分析任务");
      expect(liveErrorBySession()["sess-sd"]?.message).toContain("reconnected");

      // Retry on the reconnected runtime using `reuseTrailingUserTurn: true`
      const sock2 = sim.sockets[1];
      await sendSoloMessage("初始分析任务", { reuseTrailingUserTurn: true });
      await waitFor(() => sock2.sentFrames.filter((f) => f.method === "turn/start").length, (n) => n === 1);
      sock2.emitFrame({ method: "item/agentMessage/delta", params: { turnId: "cx-turn-2", delta: "重连后重试成功" } });
      sock2.emitFrame({ method: "turn/completed", params: { turn: { id: "cx-turn-2", status: "completed" } } });
      await waitFor(() => isStreaming(), (s) => s === false);

      const finalContents = (messagesBySession()["sess-sd"] ?? []).map((m) => m.content);
      expect(finalContents).toContain("断线前局部输出");
      expect(finalContents).toContain("重连后重试成功");
      expect(errorRetryTextBySession()["sess-sd"]).toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
      setAgentConnectSocketForTesting(undefined);
      await closeAllLiveAgents();
      resetAccountScopedStores();
      resetSoloInteractionState();
      setNativeStoreForTesting(null);
    }
  }, 20_000);
});
