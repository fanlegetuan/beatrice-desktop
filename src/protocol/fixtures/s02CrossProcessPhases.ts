/**
 * [INPUT]: Production sendSoloMessage, stopStreaming, hydrateRealAccountState, hydrateRemoteSoloSessionMessages, and isolated disk BeatriceStore
 * [OUTPUT]: Two independent OS-process phases for Batch 9 Supplemental Task C (§2.C.3 S02 cross-process SQLite & remote transcript reconciliation check)
 * [POS]: Protocol test fixture under src/protocol/fixtures/, executed across 2 separate OS processes by scripts/verify-s02-cross-process-history.test.mjs
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect } from "nsh/test";
import type { BeatriceStore } from "beatrice-native";
import {
  closeAllLiveAgents,
  setAgentConnectSocketForTesting,
} from "../../agent/agentManager";
import type { connectNodeSocketWithRefresh } from "../../agent/types";
import type { BeatriceSocketHandle } from "../../transport/wsAdapter";
import {
  activeSessionId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  messagesBySession,
  resetAccountScopedStores,
  sendSoloMessage,
  sessions,
  stopStreaming,
  workspaces,
} from "../../state/appStore";
import {
  bumpAuthEpoch,
  realPersister,
  setNativeStoreForTesting,
} from "../../state/app/coreSignals";
import {
  hydrateRemoteSoloSessionMessages,
  resetRemoteHistoryHydrationCache,
} from "../../state/app/soloSessionHistory";
import {
  accountNamespace,
  hydrateRealAccountState,
  setActivePersistenceOwner,
} from "../../state/persistence";
import { resetSoloInteractionState } from "../../state/soloInteractionStore";
import type { AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.s02xproc.test",
  nodeId: "node-s02-xproc",
  nodeUrl: "https://node.s02xproc.test",
  nodeAccessToken: "tok-s02-xproc",
  nodeExpiresAt: Date.now() + 3600_000,
  userId: "uid-s02-xproc",
  username: "s02-xproc-user",
  displayName: "S02 XProc User",
};

const WORKSPACE: SoloWorkspaceItem = {
  id: "ws-s02-xproc",
  name: "proj-s02-xproc",
  rootUri: "/workspace/proj-s02-xproc",
  kind: "awb",
  updatedAt: 1_700_000_000_000,
};

const SESSION_ID = "sess-s02-xproc-1";
const SERVER_SESSION_ID = "srv-s02-xproc-1";
const RESUME_ID = "res-s02-xproc-1";
const TRANSCRIPT_PATH = `/home/op/claude-home/projects/-ws/${RESUME_ID}.jsonl`;

function rpcOk(result: unknown): Response {
  return new Response(JSON.stringify({ result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function waitFor<T>(read: () => T, predicate: (v: T) => boolean, timeoutMs = 4000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = read();
    if (predicate(val)) return val;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`waitFor timed out; last value=${JSON.stringify(read())}`);
}

export async function runS02Process1Write(store: BeatriceStore): Promise<void> {
  const origFetch = globalThis.fetch;
  let sendCount = 0;
  const connectSocket: typeof connectNodeSocketWithRefresh = async (args) => {
    let closed = false;
    const emit = (frame: unknown) => {
      if (closed) return;
      args.onText?.(`${JSON.stringify(frame)}\n`);
    };
    const handle: BeatriceSocketHandle = {
      async sendText(raw: string) {
        if (closed) throw new Error("socket closed");
        const frame = JSON.parse(raw.trim()) as Record<string, unknown>;
        const id = frame.id as number;
        const method = String(frame.method ?? "");
        if (method === "protocol/hello") {
          emit({ type: "response", id, result: { ok: true, protocolVersion: 6 } });
          return;
        }
        if (method === "query/start") {
          emit({
            type: "response",
            id,
            result: { sessionId: SERVER_SESSION_ID, sdkSessionId: RESUME_ID },
          });
          return;
        }
        if (method === "query/interrupt") {
          emit({ type: "response", id, result: { ok: true } });
          queueMicrotask(() => {
            emit({
              type: "notification",
              method: "query/event",
              params: { message: { type: "result", is_error: true, result: "interrupted" } },
            });
          });
          return;
        }
        if (method === "query/send") {
          sendCount += 1;
          const turnNo = sendCount;
          emit({ type: "response", id, result: { ok: true } });
          queueMicrotask(() => {
            if (turnNo === 1) {
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "user",
                    uuid: "srv-u-turn1",
                    message: { role: "user", content: [] },
                  },
                },
              });
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "stream_event",
                    event: { type: "content_block_delta", delta: { type: "text_delta", text: "第一轮已执行" } },
                  },
                },
              });
              emit({
                type: "notification",
                method: "query/event",
                params: { message: { type: "result", is_error: false, result: "done" } },
              });
            } else if (turnNo === 2) {
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "stream_event",
                    event: { type: "content_block_delta", delta: { type: "text_delta", text: "半截回复" } },
                  },
                },
              });
            } else if (turnNo === 3) {
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "stream_event",
                    event: { type: "content_block_delta", delta: { type: "text_delta", text: "第三轮换行执行" } },
                  },
                },
              });
              emit({
                type: "notification",
                method: "query/event",
                params: { message: { type: "result", is_error: false, result: "done" } },
              });
            } else if (turnNo === 4) {
              // R3: Completed tool-only turn (empty assistant text + tool_use + tool_result + turn_complete)
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "assistant",
                    message: {
                      role: "assistant",
                      content: [
                        {
                          type: "tool_use",
                          id: "tc-xproc-read-1",
                          name: "Read",
                          input: { file_path: "a.ts" },
                        },
                      ],
                    },
                  },
                },
              });
              emit({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "user",
                    message: {
                      role: "user",
                      content: [
                        {
                          type: "tool_result",
                          tool_use_id: "tc-xproc-read-1",
                          content: "old-result-xproc",
                        },
                      ],
                    },
                  },
                },
              });
              emit({
                type: "notification",
                method: "query/event",
                params: { message: { type: "result", is_error: false, result: "" } },
              });
            }
          });
        }
      },
      async close() {
        if (closed) return;
        closed = true;
        args.onClose?.(1000, "closed");
      },
    };
    return handle;
  };

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
    switch (body.method) {
      case "workspace_get":
        return rpcOk({ workspace: { name: WORKSPACE.name, path: WORKSPACE.rootUri } });
      case "session_create":
        return rpcOk({ id: SERVER_SESSION_ID, workspace_name: WORKSPACE.name, engine: "claude" });
      case "session_set_resume":
        return rpcOk({ ok: true });
      case "fs_list":
        return rpcOk({ entries: [] });
      default:
        return rpcOk({});
    }
  }) as typeof fetch;

  try {
    setAgentConnectSocketForTesting(connectSocket);
    setNativeStoreForTesting(store);
    await closeAllLiveAgents();
    resetAccountScopedStores();
    resetSoloInteractionState();
    resetRemoteHistoryHydrationCache();
    bumpAuthEpoch();

    connectionMode.set("real");
    credentials.set(CREDS);
    setActivePersistenceOwner(accountNamespace(CREDS));
    workspaces.set([WORKSPACE]);
    activeWorkspaceId.set(WORKSPACE.id);
    const sess: SoloSessionItem = {
      id: SESSION_ID,
      workspaceId: WORKSPACE.id,
      title: "S02 Cross-Process Session",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: Date.now(),
    };
    sessions.set([sess]);
    messagesBySession.set({ [SESSION_ID]: [] });
    activeSessionId.set(SESSION_ID);

    // Turn 1: double-space code string + server-confirmed user_uuid
    await sendSoloMessage("print('a  b')");
    await waitFor(
      () => (messagesBySession()[SESSION_ID] ?? []).at(-1),
      (m) => Boolean(m && m.role === "assistant" && m.content === "第一轮已执行" && m.streaming === false),
    );

    // Turn 2: mid-stream stop
    await sendSoloMessage("第二轮中断测试");
    await waitFor(
      () => (messagesBySession()[SESSION_ID] ?? []).at(-1)?.content ?? "",
      (c) => c === "半截回复",
    );
    stopStreaming();

    // Turn 3: multiline code string follow-up
    await sendSoloMessage("print('''a\nb''')");
    await waitFor(
      () => (messagesBySession()[SESSION_ID] ?? []).at(-1),
      (m) => Boolean(m && m.role === "assistant" && m.content === "第三轮换行执行" && m.streaming === false),
    );

    // Turn 4 (R3): completed tool-only reply (empty text + tool_use + tool_result)
    await sendSoloMessage("继续分析");
    await waitFor(
      () => (messagesBySession()[SESSION_ID] ?? []).at(-1),
      (m) =>
        Boolean(
          m &&
            m.role === "assistant" &&
            m.content === "" &&
            m.streaming === false &&
            m.toolCalls?.[0]?.id === "tc-xproc-read-1" &&
            m.toolCalls?.[0]?.output === "old-result-xproc",
        ),
    );

    realPersister.flush();

    const bound = sessions().find((s) => s.id === SESSION_ID);
    expect(bound?.serverSessionId).toBe(SERVER_SESSION_ID);
    expect(bound?.resumeId).toBe(RESUME_ID);
    const msgs = messagesBySession()[SESSION_ID] ?? [];
    expect(msgs.map((m) => [m.role, m.content])).toEqual([
      ["user", "print('a  b')"],
      ["assistant", "第一轮已执行"],
      ["user", "第二轮中断测试"],
      ["assistant", "半截回复"],
      ["user", "print('''a\nb''')"],
      ["assistant", "第三轮换行执行"],
      ["user", "继续分析"],
      ["assistant", ""],
    ]);
    expect(msgs[0].remoteUuid).toBe("srv-u-turn1");
    expect(msgs[7].toolCalls).toEqual([
      {
        id: "tc-xproc-read-1",
        name: "Read",
        summary: "a.ts",
        output: "old-result-xproc",
      },
    ]);

    console.log(
      "S02_XPROC_P1=" +
        JSON.stringify({
          sessionId: SESSION_ID,
          serverSessionId: bound?.serverSessionId,
          resumeId: bound?.resumeId,
          messageCount: msgs.length,
          turn1RemoteUuid: msgs[0].remoteUuid ?? null,
          toolOnlyTurn: {
            content: msgs[7].content,
            streaming: msgs[7].streaming,
            toolCalls: msgs[7].toolCalls?.map((tc) => ({ id: tc.id, name: tc.name, output: tc.output })),
          },
        }),
    );
  } finally {
    globalThis.fetch = origFetch;
    setAgentConnectSocketForTesting(undefined);
    await closeAllLiveAgents();
  }
}

export async function runS02Process2HydrateAndReconcile(store: BeatriceStore): Promise<void> {
  const origFetch = globalThis.fetch;

  // Simulated remote JSONL with 24h clock skew + exact Turns 1..4 (incl. completed tool-only Turn 4)
  // + repeated prompt Turn 5 ("继续分析") + distinct Turn 6 ("print('a b')" single space!)
  const remoteBaseTs = 1_700_000_000_000;
  const remoteJsonl = [
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn1",
      timestamp: new Date(remoteBaseTs).toISOString(),
      message: { role: "user", content: "print('a  b')" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn1",
      timestamp: new Date(remoteBaseTs + 1000).toISOString(),
      message: { role: "assistant", content: [{ type: "text", text: "第一轮已执行" }] },
    }),
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn2",
      timestamp: new Date(remoteBaseTs + 2000).toISOString(),
      message: { role: "user", content: "第二轮中断测试" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn2",
      timestamp: new Date(remoteBaseTs + 3000).toISOString(),
      message: { role: "assistant", content: [{ type: "text", text: "半截回复" }] },
    }),
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn3",
      timestamp: new Date(remoteBaseTs + 4000).toISOString(),
      message: { role: "user", content: "print('''a\nb''')" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn3",
      timestamp: new Date(remoteBaseTs + 5000).toISOString(),
      message: { role: "assistant", content: [{ type: "text", text: "第三轮换行执行" }] },
    }),
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn4",
      timestamp: new Date(remoteBaseTs + 6000).toISOString(),
      message: { role: "user", content: "继续分析" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn4",
      timestamp: new Date(remoteBaseTs + 7000).toISOString(),
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "tc-xproc-read-1", name: "Read", input: { file_path: "a.ts" } },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      timestamp: new Date(remoteBaseTs + 7500).toISOString(),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tc-xproc-read-1", content: "old-result-xproc" }],
      },
    }),
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn5",
      timestamp: new Date(remoteBaseTs + 20_000).toISOString(),
      message: { role: "user", content: "继续分析" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn5",
      timestamp: new Date(remoteBaseTs + 21_000).toISOString(),
      message: { role: "assistant", content: [{ type: "text", text: "第五轮重复提问新答复" }] },
    }),
    JSON.stringify({
      type: "user",
      uuid: "srv-u-turn6",
      timestamp: new Date(remoteBaseTs + 22_000).toISOString(),
      message: { role: "user", content: "print('a b')" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "srv-a-turn6",
      timestamp: new Date(remoteBaseTs + 23_000).toISOString(),
      message: { role: "assistant", content: [{ type: "text", text: "第六轮单空格" }] },
    }),
  ].join("\n") + "\n";
  const remoteBytes = new TextEncoder().encode(remoteJsonl).byteLength;

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
    if (body.method === "transcript_list") {
      return rpcOk({
        files: [{ path: TRANSCRIPT_PATH, size: remoteBytes, mtimeMs: remoteBaseTs + 8000 }],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      return rpcOk({
        transcript: {
          path: TRANSCRIPT_PATH,
          size: remoteBytes,
          mtimeMs: remoteBaseTs + 8000,
          offset: 0,
          nextOffset: remoteBytes,
          eof: true,
          reset: false,
          content: remoteJsonl,
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    setNativeStoreForTesting(store);
    resetAccountScopedStores();
    resetSoloInteractionState();
    resetRemoteHistoryHydrationCache();
    bumpAuthEpoch();

    connectionMode.set("real");
    credentials.set(CREDS);
    setActivePersistenceOwner(accountNamespace(CREDS));

    // 1. Cold-hydrate local SQLite written by OS Process 1
    const hydrated = await hydrateRealAccountState(accountNamespace(CREDS), store, [WORKSPACE]);
    expect(hydrated).not.toBeNull();
    const sess = hydrated!.sessions.find((s) => s.id === SESSION_ID);
    expect(sess).toBeTruthy();
    expect(sess?.engine).toBe("claude-code");
    expect(sess?.serverSessionId).toBe(SERVER_SESSION_ID);
    expect(sess?.resumeId).toBe(RESUME_ID);
    const localMsgs = hydrated!.messagesBySession[SESSION_ID] ?? [];
    expect(localMsgs.map((m) => [m.role, m.content])).toEqual([
      ["user", "print('a  b')"],
      ["assistant", "第一轮已执行"],
      ["user", "第二轮中断测试"],
      ["assistant", "半截回复"],
      ["user", "print('''a\nb''')"],
      ["assistant", "第三轮换行执行"],
      ["user", "继续分析"],
      ["assistant", ""],
    ]);
    expect(localMsgs[0].remoteUuid).toBe("srv-u-turn1");
    expect(localMsgs[7].streaming).toBe(false);
    expect(localMsgs[7].toolCalls?.map((tc) => ({ id: tc.id, name: tc.name, output: tc.output }))).toEqual([
      { id: "tc-xproc-read-1", name: "Read", output: "old-result-xproc" },
    ]);

    // 2. Mount hydrated state & reconcile against simulated remote transcript (Reload 1)
    workspaces.set([WORKSPACE]);
    sessions.set(hydrated!.sessions);
    messagesBySession.set(hydrated!.messagesBySession);
    activeWorkspaceId.set(WORKSPACE.id);
    activeSessionId.set(SESSION_ID);

    const expectedPairs: Array<[string, string]> = [
      ["user", "print('a  b')"],
      ["assistant", "第一轮已执行"],
      ["user", "第二轮中断测试"],
      ["assistant", "半截回复"],
      ["user", "print('''a\nb''')"],
      ["assistant", "第三轮换行执行"],
      ["user", "继续分析"],
      ["assistant", ""],
      ["user", "继续分析"],
      ["assistant", "第五轮重复提问新答复"],
      ["user", "print('a b')"],
      ["assistant", "第六轮单空格"],
    ];

    expect(await hydrateRemoteSoloSessionMessages(sess!, { force: true })).toBe(true);
    const afterReload1 = messagesBySession()[SESSION_ID] ?? [];
    expect(afterReload1.map((m) => [m.role, m.content])).toEqual(expectedPairs);
    expect(afterReload1[7].streaming).toBe(false);
    expect(afterReload1[7].toolCalls?.map((tc) => ({ id: tc.id, name: tc.name, output: tc.output }))).toEqual([
      { id: "tc-xproc-read-1", name: "Read", output: "old-result-xproc" },
    ]);

    // 3. Reload a SECOND time -> must be 100% stable (exact ids, order, toolCalls & outputs!)
    expect(await hydrateRemoteSoloSessionMessages(sessions().find((s) => s.id === SESSION_ID)!, { force: true })).toBe(true);
    const afterReload2 = messagesBySession()[SESSION_ID] ?? [];
    expect(afterReload2.map((m) => [m.role, m.content])).toEqual(expectedPairs);
    expect(afterReload2.map((m) => m.id)).toEqual(afterReload1.map((m) => m.id));
    expect(afterReload2[7].streaming).toBe(false);
    expect(afterReload2[7].toolCalls?.map((tc) => ({ id: tc.id, name: tc.name, output: tc.output }))).toEqual([
      { id: "tc-xproc-read-1", name: "Read", output: "old-result-xproc" },
    ]);
    expect(afterReload2.map((m) => Boolean(m.streaming))).toEqual(Array(expectedPairs.length).fill(false));

    const finalSess = sessions().find((s) => s.id === SESSION_ID);
    expect(finalSess?.serverSessionId).toBe(SERVER_SESSION_ID);
    expect(finalSess?.resumeId).toBe(RESUME_ID);

    console.log(
      "S02_XPROC_P2=" +
        JSON.stringify({
          sessionId: SESSION_ID,
          serverSessionId: finalSess?.serverSessionId,
          resumeId: finalSess?.resumeId,
          reload1Count: afterReload1.length,
          reload2Count: afterReload2.length,
          stableIds: afterReload2.map((m) => m.id).join(",") === afterReload1.map((m) => m.id).join(","),
          toolOnlyIndex: 7,
          toolOnlyCalls: afterReload2[7].toolCalls?.map((tc) => ({
            id: tc.id,
            name: tc.name,
            output: tc.output,
          })),
          rolesAndContents: afterReload2.map((m) => [m.role, m.content]),
        }),
    );
  } finally {
    globalThis.fetch = origFetch;
    resetAccountScopedStores();
    resetSoloInteractionState();
    resetRemoteHistoryHydrationCache();
  }
}
