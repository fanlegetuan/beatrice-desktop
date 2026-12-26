/**
 * INPUT:  An open `BeatriceStore` instance (either an isolated on-disk SQLite file path across
 *         separate OS processes, or `:memory:` for standalone in-process execution).
 * OUTPUT: Deterministic 3-phase persistence & A->B->A isolation verification functions using
 *         strictly synthetic test accounts (`*.local.invalid`).
 * POS:    Shared persistence harness (`src/protocol/fixtures/`) imported by
 *         `src/protocol/diskPersistenceRestart.test.ts` and driven across 3 OS processes by
 *         `scripts/verify-disk-persistence-restart.test.mjs`.
 */
import { expect } from "nsh/test";
import type { BeatriceStore } from "beatrice-native";
import {
  connectionMode,
  credentials,
  deleteSoloSession,
  hydrationStateBySession,
  messagesBySession,
  resetAccountScopedStores,
  sessions,
  workspaces,
} from "../../state/appStore";
import {
  bumpAuthEpoch,
  realPersister,
  setNativeStoreForTesting,
} from "../../state/app/coreSignals";
import { hydrateRemoteSoloSessionMessages } from "../../state/app/soloSessionHistory";
import { appendMessage } from "../../state/app/soloTurnActions";
import {
  accountNamespace,
  hydrateRealAccountState,
  persistWorkspaceRow,
  setActivePersistenceOwner,
} from "../../state/persistence";
import type {
  AwbSessionCredentials,
  SoloMessage,
  SoloSessionItem,
  SoloWorkspaceItem,
} from "../../transport/types";

const SYNTHETIC_CP_URL = "https://cp.local.invalid";
const SYNTHETIC_NODE_URL = "https://node.local.invalid";

function makeSyntheticCreds(username: string): AwbSessionCredentials {
  return {
    controlPlaneUrl: SYNTHETIC_CP_URL,
    nodeId: "node-disk-test",
    nodeUrl: SYNTHETIC_NODE_URL,
    nodeAccessToken: `synthetic-tok-${username}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `uid-${username}`,
    username,
    displayName: username,
  };
}

function makeWorkspace(id = "ws-shared"): SoloWorkspaceItem {
  return {
    id,
    name: id,
    kind: "awb",
    rootUri: `awb://${id}`,
    updatedAt: 1000,
  };
}

function makeSession(overrides?: Partial<SoloSessionItem>): SoloSessionItem {
  return {
    id: "sess-shared",
    workspaceId: "ws-shared",
    title: "Alice 磁盘持久化会话",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    serverSessionId: "srv-alice-disk",
    resumeId: "res-alice-zh",
    updatedAt: 1000,
    ...overrides,
  };
}

function rpcOk(result: unknown): Response {
  return new Response(JSON.stringify({ result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function activateAccount(
  creds: AwbSessionCredentials,
  wsList: SoloWorkspaceItem[],
  sessList: SoloSessionItem[],
  msgMap: Record<string, SoloMessage[]>,
): void {
  realPersister.flush();
  bumpAuthEpoch();
  resetAccountScopedStores();
  connectionMode.set("real");
  credentials.set(creds);
  setActivePersistenceOwner(accountNamespace(creds));
  workspaces.set(wsList);
  sessions.set(sessList);
  messagesBySession.set(msgMap);
}

const CREDS_A = makeSyntheticCreds("alice-disk");
const CREDS_B = makeSyntheticCreds("bob-disk");
const OWNER_A = accountNamespace(CREDS_A);
const OWNER_B = accountNamespace(CREDS_B);
const WS_SHARED = makeWorkspace("ws-shared");

const ALICE_REMOTE_LINES = [
  JSON.stringify({
    type: "user",
    uuid: "u-disk-1",
    timestamp: "2026-12-13T10:00:00Z",
    message: { role: "user", content: "Alice 中文多页历史第一轮🚀" },
  }) + "\n",
  JSON.stringify({
    type: "assistant",
    uuid: "a-disk-1",
    timestamp: "2026-12-13T10:00:05Z",
    message: {
      id: "msg-disk-1",
      role: "assistant",
      usage: { input_tokens: 512, output_tokens: 128, cost_usd: 0.02 },
      content: [
        { type: "thinking", thinking: "分析磁盘持久化路径" },
        { type: "tool_use", id: "tu-disk-1", name: "Read", input: { path: "store.rs" } },
      ],
    },
  }) + "\n",
  JSON.stringify({
    type: "user",
    uuid: "u-disk-toolres",
    timestamp: "2026-12-13T10:00:06Z",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tu-disk-1", content: "store.rs ok" }],
    },
  }) + "\n",
  JSON.stringify({
    type: "assistant",
    uuid: "a-disk-1b",
    timestamp: "2026-12-13T10:00:08Z",
    message: {
      id: "msg-disk-1",
      role: "assistant",
      usage: { input_tokens: 512, output_tokens: 128, cost_usd: 0.02 },
      content: [{ type: "text", text: "Alice 中文回复第一轮✅" }],
    },
  }) + "\n",
  JSON.stringify({
    type: "user",
    uuid: "u-disk-2",
    timestamp: "2026-12-13T10:01:00Z",
    message: { role: "user", content: "Alice 中文第二轮确认" },
  }) + "\n",
  JSON.stringify({
    type: "assistant",
    uuid: "a-disk-2",
    timestamp: "2026-12-13T10:01:05Z",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Alice 中文第二轮完整回复" }],
    },
  }) + "\n",
];

/** OS Process 1: Account A multi-page Chinese hydrate + incomplete reject -> switch A->B -> switch B->A + live turn. */
export async function runDiskPersistencePhase1(store: BeatriceStore): Promise<void> {
  const prevFetch = globalThis.fetch;
  setNativeStoreForTesting(store);

  const encoder = new TextEncoder();
  const fullText = ALICE_REMOTE_LINES.join("");
  const fullBytes = encoder.encode(fullText);
  const pageCap = encoder.encode(ALICE_REMOTE_LINES[0] + ALICE_REMOTE_LINES[1]).byteLength + 9;

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method: string;
      params: Record<string, unknown>;
    };
    if (body.method === "transcript_list") {
      return rpcOk({
        files: [
          { path: "/home/op/claude-home/projects/-ws/res-alice-zh.jsonl", size: fullBytes.byteLength, mtimeMs: 1000 },
          { path: "/home/op/claude-home/projects/-ws/res-incomplete.jsonl", size: 99_999_999, mtimeMs: 1000 },
        ],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      const p = String(body.params.path ?? "");
      const reqOffset = Number(body.params.offset ?? 0);
      if (p.includes("res-incomplete")) {
        const line = ALICE_REMOTE_LINES[0];
        const b = encoder.encode(line).byteLength;
        return rpcOk({
          transcript: {
            path: p,
            size: b * 100,
            mtimeMs: 1000,
            offset: reqOffset,
            nextOffset: reqOffset + b,
            eof: false,
            reset: false,
            content: line,
          },
        });
      }
      const sliceEnd = Math.min(fullBytes.byteLength, reqOffset + pageCap);
      let chunk = fullBytes.slice(reqOffset, sliceEnd);
      if (sliceEnd < fullBytes.byteLength) {
        let lastNl = -1;
        for (let i = chunk.length - 1; i >= 0; i -= 1) {
          if (chunk[i] === 0x0a) {
            lastNl = i;
            break;
          }
        }
        chunk = lastNl >= 0 ? chunk.slice(0, lastNl + 1) : new Uint8Array(0);
      }
      const nextOffset = reqOffset + chunk.byteLength;
      return rpcOk({
        transcript: {
          path: p,
          size: fullBytes.byteLength,
          mtimeMs: 1000,
          offset: reqOffset,
          nextOffset,
          eof: nextOffset >= fullBytes.byteLength,
          reset: false,
          content: new TextDecoder("utf-8").decode(chunk),
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    // 1. Account A: hydrate complete multi-page Chinese history + reject incomplete transcript
    const sessA = makeSession({
      id: "sess-shared",
      title: "Alice 磁盘持久化会话",
      serverSessionId: "srv-alice-disk",
      resumeId: "res-alice-zh",
    });
    const sessIncomplete = makeSession({
      id: "sess-incomplete",
      title: "Incomplete Oversized Session",
      serverSessionId: "srv-inc",
      resumeId: "res-incomplete",
    });
    activateAccount(CREDS_A, [WS_SHARED], [sessA, sessIncomplete], {
      "sess-shared": [],
      "sess-incomplete": [],
    });
    persistWorkspaceRow(store, WS_SHARED, OWNER_A);

    expect(await hydrateRemoteSoloSessionMessages(sessA)).toBe(true);
    expect(hydrationStateBySession()["sess-shared"]?.status).toBe("ready");
    expect(messagesBySession()["sess-shared"]?.length).toBe(4);

    // Incomplete transcript hits maxChunks before EOF -> MUST NOT become ready or persist messages
    expect(await hydrateRemoteSoloSessionMessages(sessIncomplete, { maxChunks: 2 })).toBe(false);
    expect(hydrationStateBySession()["sess-incomplete"]?.status).toBe("error");
    expect(messagesBySession()["sess-incomplete"]?.length).toBe(0);

    // 2. Switch A -> B: colliding session ID `sess-shared` under Account B
    const sessB = makeSession({
      id: "sess-shared",
      title: "Bob 隔离会话",
      engine: "codex",
      model: "gpt-5.4",
      serverSessionId: "srv-bob-disk",
      resumeId: "res-bob-1",
    });
    activateAccount(CREDS_B, [WS_SHARED], [sessB], { "sess-shared": [] });
    persistWorkspaceRow(store, WS_SHARED, OWNER_B);
    appendMessage("sess-shared", {
      id: "msg-bob-private-1",
      sessionId: "sess-shared",
      role: "user",
      content: "Bob 专属私密内容-独立隔离测试",
      createdAt: Date.parse("2026-12-13T10:02:00Z"),
    });
    realPersister.flush();

    // 3. Switch B -> A: restore Alice from disk SQLite, append live turn, flush to disk
    const rehydratedA = await hydrateRealAccountState(OWNER_A, store, [WS_SHARED]);
    expect(rehydratedA).not.toBe(null);
    activateAccount(
      CREDS_A,
      [WS_SHARED],
      rehydratedA!.sessions,
      rehydratedA!.messagesBySession,
    );
    appendMessage("sess-shared", {
      id: "msg-alice-live-final",
      sessionId: "sess-shared",
      role: "user",
      content: "Alice 重启前最后一条消息🚀",
      createdAt: Date.parse("2026-12-13T10:03:00Z"),
    });
    realPersister.flush();
    expect(messagesBySession()["sess-shared"]?.length).toBe(5);
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
}

/** OS Process 2: Fresh process cold-hydrates A & B from disk SQLite, verifies zero leakage, deletes B's colliding session. */
export async function runDiskPersistencePhase2(store: BeatriceStore): Promise<void> {
  setNativeStoreForTesting(store);
  try {
    const coldA = await hydrateRealAccountState(OWNER_A, store, [WS_SHARED]);
    expect(coldA).not.toBe(null);
    const aliceSess = coldA!.sessions.find((s) => s.id === "sess-shared");
    expect(aliceSess?.title).toBe("Alice 磁盘持久化会话");
    expect(aliceSess?.resumeId).toBe("res-alice-zh");
    const aliceMsgs = coldA!.messagesBySession["sess-shared"] ?? [];
    expect(aliceMsgs.map((m) => m.content)).toEqual([
      "Alice 中文多页历史第一轮🚀",
      "Alice 中文回复第一轮✅",
      "Alice 中文第二轮确认",
      "Alice 中文第二轮完整回复",
      "Alice 重启前最后一条消息🚀",
    ]);
    expect(aliceMsgs[1]?.toolCalls?.[0]?.output).toBe("store.rs ok");
    expect(aliceMsgs[1]?.usage).toEqual({ inputTokens: 512, outputTokens: 128, costUsd: 0.02 });
    expect(aliceMsgs.some((m) => m.content.includes("Bob"))).toBe(false);
    expect(coldA!.messagesBySession["sess-incomplete"]?.length ?? 0).toBe(0);

    const coldB = await hydrateRealAccountState(OWNER_B, store, [WS_SHARED]);
    expect(coldB).not.toBe(null);
    expect(coldB!.sessions.length).toBe(1);
    expect(coldB!.sessions[0]?.title).toBe("Bob 隔离会话");
    expect(coldB!.sessions[0]?.engine).toBe("codex");
    const bobMsgs = coldB!.messagesBySession["sess-shared"] ?? [];
    expect(bobMsgs.map((m) => m.content)).toEqual(["Bob 专属私密内容-独立隔离测试"]);
    expect(bobMsgs.some((m) => m.content.includes("Alice"))).toBe(false);

    // Delete Bob's colliding `sess-shared` and flush to disk SQLite before Process 2 exits
    activateAccount(CREDS_B, [WS_SHARED], coldB!.sessions, coldB!.messagesBySession);
    deleteSoloSession("sess-shared");
    realPersister.flush();
  } finally {
    bumpAuthEpoch();
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
}

/** OS Process 3: Fresh process verifies Bob's deletion persisted and Alice's colliding session survived intact. */
export async function runDiskPersistencePhase3(store: BeatriceStore): Promise<void> {
  setNativeStoreForTesting(store);
  try {
    const coldB = await hydrateRealAccountState(OWNER_B, store, [WS_SHARED]);
    expect(coldB).toBe(null);

    const coldA = await hydrateRealAccountState(OWNER_A, store, [WS_SHARED]);
    expect(coldA).not.toBe(null);
    const aliceMsgs = coldA!.messagesBySession["sess-shared"] ?? [];
    expect(aliceMsgs.map((m) => m.content)).toEqual([
      "Alice 中文多页历史第一轮🚀",
      "Alice 中文回复第一轮✅",
      "Alice 中文第二轮确认",
      "Alice 中文第二轮完整回复",
      "Alice 重启前最后一条消息🚀",
    ]);
    expect(aliceMsgs[1]?.toolCalls?.[0]?.output).toBe("store.rs ok");
  } finally {
    bumpAuthEpoch();
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
}
