/**
 * Phase 1 Acceptance & Contract Tests: H01, H02, H03, H04, and DIFF-001
 * (including all Maker-Checker regressions H-1..H-4, M-1..M-3, L-1).
 *
 * Uses REAL flat Execution Node `/rpc` wire envelopes (`{ result }` and `{ error, code }`),
 * controlled deferred network mocks, and real in-memory Rust SQLite
 * (`BeatriceStore.openPath(":memory:")`) cold-restart hydration.
 */
import { expect, open, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import {
  activeSessionId,
  applyUnifiedSessionModelSelection,
  connectionMode,
  credentials,
  deleteSoloMessage,
  deleteSoloSession,
  deleteWorkspaceAction,
  hydratingSessionIds,
  hydrationStateBySession,
  messagesBySession,
  resetAccountScopedStores,
  retryRemoteSoloSessionHistory,
  selectSoloSession,
  selectWorkspace,
  sendSoloMessage,
  sessions,
  setSessionEngine,
  workspaces,
} from "../state/appStore";
import {
  bumpAuthEpoch,
  realPersister,
  setNativeStoreForTesting,
} from "../state/app/coreSignals";
import { clientLogs } from "../state/diagnosticsStore";
import {
  hydrateRemoteSoloSessionMessages,
  matchTranscriptPathForSession,
  mergeHydratedHistoryWithLiveMessages,
  parseTranscriptJsonlToSoloMessages,
  shouldShowRemoteHistoryPanel,
} from "../state/app/soloSessionHistory";
import { appendMessage } from "../state/app/soloTurnActions";
import {
  accountNamespace,
  hydrateRealAccountState,
  setActivePersistenceOwner,
} from "../state/persistence";
import {
  readServerTranscript,
  readServerTranscriptDetailed,
  TranscriptIncompleteError,
} from "../transport/nodeM3/skillsPluginsApi";
import type { AwbSessionCredentials, SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

function makeCreds(username: string): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.test",
    nodeId: "node-1",
    nodeUrl: "https://node.test",
    nodeAccessToken: `tok-${username}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `uid-${username}`,
    username,
    displayName: username,
  };
}

function makeWorkspace(id = "ws-1"): SoloWorkspaceItem {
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
    id: "sess-hist-1",
    workspaceId: "ws-1",
    title: "beatrice-client-nsh项目改进建议",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    serverSessionId: "srv-hist-1",
    resumeId: "res-hist-1",
    updatedAt: 1000,
    ...overrides,
  };
}

/** Real Execution Node `/rpc` success envelope (`awb_node/app.py:1121`). */
function rpcOk(result: unknown): Response {
  return new Response(JSON.stringify({ result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** Real Execution Node `/rpc` error envelope (`awb_node/app.py:700`: flat `{ error, code }`). */
function rpcErr(error: string, code = "rpc_error", status = 500): Response {
  return new Response(JSON.stringify({ error, code }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeSampleClaudeJsonl(tag: string): string {
  return [
    JSON.stringify({ type: "summary", summary: `ignored-${tag}` }),
    JSON.stringify({
      type: "user",
      uuid: `u-${tag}-1`,
      timestamp: "2026-12-13T10:00:00Z",
      message: { role: "user", content: `Prompt ${tag}` },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: `a-${tag}-1a`,
      timestamp: "2026-12-13T10:00:02Z",
      message: {
        id: `msg-${tag}-1`,
        role: "assistant",
        content: [
          { type: "thinking", thinking: `Thinking ${tag}` },
          { type: "tool_use", id: `tu-${tag}-1`, name: "Read", input: { path: "App.tsx" } },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      uuid: `u-${tag}-toolres`,
      timestamp: "2026-12-13T10:00:03Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: `tu-${tag}-1`, content: `Read ok ${tag}` }],
      },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: `a-${tag}-1b`,
      timestamp: "2026-12-13T10:00:05Z",
      message: {
        id: `msg-${tag}-1`,
        role: "assistant",
        usage: { input_tokens: 1200, output_tokens: 340, cost_usd: 0.04 },
        content: [{ type: "text", text: `Answer ${tag}` }],
      },
    }),
  ].join("\n") + "\n";
}

function activateRealAccount(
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

test("DIFF-001 wire contract: readServerTranscript handles multibyte UTF-8 byte offsets, multi-chunk reset, null, and mid-chunk abort", async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  // Multibyte CJK + emoji so UTF-8 byte length differs sharply from JS UTF-16 `.length`
  const line1 =
    JSON.stringify({
      type: "user",
      uuid: "u-chunk-1",
      timestamp: "2026-12-13T10:00:00Z",
      message: { role: "user", content: "中文分块测试🚀第一段" },
    }) + "\n";
  const line2 =
    JSON.stringify({
      type: "assistant",
      uuid: "a-chunk-2",
      timestamp: "2026-12-13T10:00:05Z",
      message: { role: "assistant", content: [{ type: "text", text: "中文回复第二段✅" }] },
    }) + "\n";
  const bytes1 = new TextEncoder().encode(line1).byteLength;
  const bytes2 = new TextEncoder().encode(line2).byteLength;
  expect(bytes1).not.toBe(line1.length);

  let rotatedStep = 0;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method: string;
      params: Record<string, unknown>;
    };
    calls.push({ method: body.method, params: body.params });
    if (body.params.path === "/home/op/claude-home/projects/-ws/deleted.jsonl") {
      return rpcOk({ transcript: null });
    }
    if (body.params.path === "/home/op/claude-home/projects/-ws/rotated-multi.jsonl") {
      rotatedStep += 1;
      if (rotatedStep === 1) {
        return rpcOk({
          transcript: {
            path: body.params.path,
            size: 500,
            mtimeMs: 100,
            offset: 0,
            nextOffset: 50,
            eof: false,
            reset: false,
            content: '{"type":"user","message":{"content":"stale-before-rotation"}}\n',
          },
        });
      }
      if (rotatedStep === 2) {
        // Multi-chunk after reset: reset=true, eof=false -> must drop stale and continue to chunk 3!
        return rpcOk({
          transcript: {
            path: body.params.path,
            size: bytes1 + bytes2,
            mtimeMs: 200,
            offset: 0,
            nextOffset: bytes1,
            eof: false,
            reset: true,
            content: line1,
          },
        });
      }
      return rpcOk({
        transcript: {
          path: body.params.path,
          size: bytes1 + bytes2,
          mtimeMs: 200,
          offset: bytes1,
          nextOffset: bytes1 + bytes2,
          eof: true,
          reset: false,
          content: line2,
        },
      });
    }
    const offset = Number(body.params.offset ?? 0);
    if (offset === 0) {
      return rpcOk({
        transcript: {
          path: body.params.path,
          size: bytes1 + bytes2,
          mtimeMs: 1765620000000,
          offset: 0,
          nextOffset: bytes1,
          eof: false,
          reset: false,
          content: line1,
        },
      });
    }
    return rpcOk({
      transcript: {
        path: body.params.path,
        size: bytes1 + bytes2,
        mtimeMs: 1765620000000,
        offset: bytes1,
        nextOffset: bytes1 + bytes2,
        eof: true,
        reset: false,
        content: line2,
      },
    });
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice");
    const full = await readServerTranscript(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws/res-1.jsonl",
    );
    expect(calls.slice(0, 2)).toEqual([
      {
        method: "transcript_read",
        params: { agent: "claude-code", path: "/home/op/claude-home/projects/-ws/res-1.jsonl", offset: 0 },
      },
      {
        method: "transcript_read",
        params: {
          agent: "claude-code",
          path: "/home/op/claude-home/projects/-ws/res-1.jsonl",
          offset: bytes1,
        },
      },
    ]);
    const parsed = parseTranscriptJsonlToSoloMessages(full, "sess-1");
    expect(parsed.map((m) => [m.role, m.content])).toEqual([
      ["user", "中文分块测试🚀第一段"],
      ["assistant", "中文回复第二段✅"],
    ]);

    expect(
      await readServerTranscript(creds, "claude-code", "/home/op/claude-home/projects/-ws/deleted.jsonl"),
    ).toBe("");

    // Multi-chunk reset (reset=true, eof=false -> continues reading rotated chunk 2)
    const rotated = await readServerTranscript(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws/rotated-multi.jsonl",
    );
    expect(parseTranscriptJsonlToSoloMessages(rotated, "sess-1").map((m) => m.content)).toEqual([
      "中文分块测试🚀第一段",
      "中文回复第二段✅",
    ]);

    // Mid-chunk abort when ownership drops
    const beforeAbortCalls = calls.length;
    let alive = true;
    const aborted = await readServerTranscript(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws/res-1.jsonl",
      undefined,
      {
        shouldContinue: () => {
          if (!alive) return false;
          if (calls.length > beforeAbortCalls) {
            alive = false;
            return false;
          }
          return true;
        },
      },
    );
    expect(aborted).toBe("");
    expect(calls.length - beforeAbortCalls).toBe(1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("H01 & H-3: error recovery, real SQLite cold restart, and session-scoped UUID IDs prevent cross-session row theft", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  let listCalls = 0;
  let readCalls = 0;
  const jsonl = makeSampleClaudeJsonl("h01");
  const transcriptPath = "/home/op/claude-home/projects/-ws-1/res-hist-1.jsonl";

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
    if (body.method === "transcript_list") {
      listCalls += 1;
      if (listCalls === 1) {
        return rpcErr("upstream timeout", "timeout", 504);
      }
      return rpcOk({
        files: [{ path: transcriptPath, size: jsonl.length, mtimeMs: 1765620000000 }],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      readCalls += 1;
      return rpcOk({
        transcript: {
          path: transcriptPath,
          size: jsonl.length,
          mtimeMs: 1765620000000,
          offset: 0,
          nextOffset: jsonl.length,
          eof: true,
          reset: false,
          content: jsonl,
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice");
    const ws = makeWorkspace("ws-1");
    const sess1 = makeSession({ id: "sess-parent", resumeId: "res-hist-1" });
    const sess2 = makeSession({ id: "sess-fork", resumeId: "res-hist-1" });
    activateRealAccount(creds, [ws], [sess1, sess2], { "sess-parent": [], "sess-fork": [] });

    // 1. First open fails with flat server error
    expect(await hydrateRemoteSoloSessionMessages(sess1)).toBe(false);
    expect(listCalls).toBe(1);
    expect(readCalls).toBe(0);
    expect(hydrationStateBySession()["sess-parent"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-parent"]?.errorMessage).toContain("upstream timeout");
    expect(hydratingSessionIds()["sess-parent"]).toBe(undefined);

    // 2. Network recovers -> reopen hydrates once
    expect(await hydrateRemoteSoloSessionMessages(sess1)).toBe(true);
    expect(listCalls).toBe(2);
    expect(readCalls).toBe(1);
    const parentMsgs = messagesBySession()["sess-parent"] ?? [];
    expect(parentMsgs.length).toBe(2);
    expect(parentMsgs[0].id).toBe("hist-sess-parent-u-h01-1");
    expect(parentMsgs[1].toolCalls?.[0]?.output).toBe("Read ok h01");
    expect(parentMsgs[1].usage).toEqual({ inputTokens: 1200, outputTokens: 340, costUsd: 0.04 });

    // 3. Reopening again after hydrated does NOT issue redundant RPC
    expect(await hydrateRemoteSoloSessionMessages(sess1)).toBe(false);
    expect(listCalls).toBe(2);

    // 4. H-3 regression: sibling/forked session hydrating SAME JSONL UUIDs MUST NOT steal sess-parent SQLite rows!
    expect(await hydrateRemoteSoloSessionMessages(sess2)).toBe(true);
    expect(messagesBySession()["sess-fork"]?.[0]?.id).toBe("hist-sess-fork-u-h01-1");

    const restored = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(restored?.messagesBySession["sess-parent"]?.length).toBe(2);
    expect(restored?.messagesBySession["sess-fork"]?.length).toBe(2);
    expect(restored?.messagesBySession["sess-parent"]?.[1].content).toBe("Answer h01");
    expect(restored?.messagesBySession["sess-fork"]?.[1].content).toBe("Answer h01");
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});

test("H02 & M-3: empty list, empty content, metadata/synthetic-XML-only allow retry without poisoning, and force reload preserves chronological order", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  let phase: "list-empty" | "empty-content" | "metadata-only" | "ready" | "ready-with-turn2" | "fail-after-ready" =
    "list-empty";
  let listCalls = 0;
  const transcriptPath = "/home/op/claude-home/projects/-ws-1/res-hist-1.jsonl";
  const readyJsonl = makeSampleClaudeJsonl("h02");
  const readyTurn2Jsonl =
    readyJsonl +
    JSON.stringify({
      type: "user",
      uuid: "u-h02-2",
      timestamp: "2026-12-13T10:10:00Z",
      message: { role: "user", content: "Second turn prompt" },
    }) +
    "\n" +
    JSON.stringify({
      type: "assistant",
      uuid: "a-h02-2",
      timestamp: "2026-12-13T10:10:05Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Second turn answer:codex-file-citation{path=a.ts}" }],
      },
    }) +
    "\n";
  const metaAndSyntheticOnlyJsonl = [
    JSON.stringify({ type: "summary", summary: "Session title only" }),
    JSON.stringify({ type: "session_meta", payload: { id: "res-hist-1" } }),
    JSON.stringify({ type: "turn_context", payload: { cwd: "/srv/ws" } }),
    JSON.stringify({ type: "user", isMeta: true, message: { content: "internal meta" } }),
    JSON.stringify({ type: "user", message: { content: "   \n\t  " } }),
    JSON.stringify({
      type: "user",
      message: {
        content:
          "<local-command-caveat>caveat</local-command-caveat><command-name>/clear</command-name><ide_opened_file>App.tsx</ide_opened_file>",
      },
    }),
    JSON.stringify({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "sidechain" }] } }),
  ].join("\n") + "\n";

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
    if (body.method === "transcript_list") {
      listCalls += 1;
      if (phase === "fail-after-ready") return rpcErr("server busy", "busy", 503);
      if (phase === "list-empty") return rpcOk({ files: [], truncated: false });
      return rpcOk({
        files: [{ path: transcriptPath, size: 1024, mtimeMs: 1765620000000 }],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      const content =
        phase === "empty-content"
          ? ""
          : phase === "metadata-only"
            ? metaAndSyntheticOnlyJsonl
            : phase === "ready-with-turn2"
              ? readyTurn2Jsonl
              : readyJsonl;
      return rpcOk({
        transcript: {
          path: transcriptPath,
          size: content.length,
          mtimeMs: 200,
          offset: 0,
          nextOffset: content.length,
          eof: true,
          reset: false,
          content,
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice");
    const ws = makeWorkspace("ws-1");
    const sess = makeSession();
    activateRealAccount(creds, [ws], [sess], { [sess.id]: [] });

    // 1. Empty list
    expect(await hydrateRemoteSoloSessionMessages(sess)).toBe(false);
    expect(hydrationStateBySession()[sess.id]?.status).toBe("empty");
    expect(hydrationStateBySession()[sess.id]?.emptyReason).toBe("list-empty");

    // 2. Empty content
    phase = "empty-content";
    expect(await hydrateRemoteSoloSessionMessages(sess)).toBe(false);
    expect(hydrationStateBySession()[sess.id]?.emptyReason).toBe("empty-content");

    // 3. Metadata-only + whitespace-only + synthetic Claude XML wrappers (M-3)
    phase = "metadata-only";
    expect(await hydrateRemoteSoloSessionMessages(sess)).toBe(false);
    expect(hydrationStateBySession()[sess.id]?.emptyReason).toBe("metadata-only");

    // 4. Ready -> retry succeeds
    phase = "ready";
    expect(await retryRemoteSoloSessionHistory(sess.id)).toBe(true);
    expect(messagesBySession()[sess.id]?.map((m) => m.content)).toEqual(["Prompt h02", "Answer h02"]);

    // 5. M-1 regression: force reload with newer turns appends in chronological order (NOT reversed!)
    //    and strips Codex internal `:codex-file-citation{...}` syntax (M-3)
    phase = "ready-with-turn2";
    expect(await retryRemoteSoloSessionHistory(sess.id)).toBe(true);
    expect(messagesBySession()[sess.id]?.map((m) => m.content)).toEqual([
      "Prompt h02",
      "Answer h02",
      "Second turn prompt",
      "Second turn answer",
    ]);

    // 6. Force reload failure MUST NOT erase already-loaded messages
    phase = "fail-after-ready";
    expect(await retryRemoteSoloSessionHistory(sess.id)).toBe(false);
    expect(messagesBySession()[sess.id]?.length).toBe(4);
    expect(hydrationStateBySession()[sess.id]?.status).toBe("ready");
    expect(listCalls).toBe(6);
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});

test("H03 & L-1: A -> B isolation, A -> B -> A resolve-first/reject-first/reverse-order ownership, diagnostics isolation, and D-2279 SQLite isolation", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  const pendingLists: Array<{ resolve: (r: Response) => void; reject: (e: Error) => void }> = [];
  let nextTranscriptTag = "v1";

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method: string };
    if (body.method === "transcript_list") {
      return new Promise<Response>((resolve, reject) => {
        pendingLists.push({ resolve, reject });
      });
    }
    if (body.method === "transcript_read") {
      const jsonl = makeSampleClaudeJsonl(nextTranscriptTag);
      return rpcOk({
        transcript: {
          path: "/home/op/claude-home/projects/-ws-1/res-shared.jsonl",
          size: jsonl.length,
          mtimeMs: 1765620000000,
          offset: 0,
          nextOffset: jsonl.length,
          eof: true,
          reset: false,
          content: jsonl,
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    const credsA = makeCreds("alice");
    const credsB = makeCreds("bob");
    const ws = makeWorkspace("ws-1");
    const sharedSessA = makeSession({ id: "sess-shared", resumeId: "res-shared", serverSessionId: "srv-a" });
    const sharedSessB = makeSession({ id: "sess-shared", resumeId: "res-b", serverSessionId: "srv-b" });

    // Part 1: Dedup + A -> B blocks stale write, SQLite pollution, and diagnostics leakage (L-1)
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const dup1 = hydrateRemoteSoloSessionMessages(sharedSessA);
    const dup2 = hydrateRemoteSoloSessionMessages(sharedSessA);
    expect(pendingLists.length).toBe(1);

    activateRealAccount(credsB, [ws], [sharedSessB], { "sess-shared": [] });
    const logsBeforeStaleReject = clientLogs().length;

    pendingLists[0].reject(new Error("alice-only-stale-error"));
    expect(await dup1).toBe(false);
    expect(await dup2).toBe(false);
    expect(messagesBySession()["sess-shared"]?.length).toBe(0);
    expect(clientLogs().length).toBe(logsBeforeStaleReject); // Zero diagnostics cross-leak to Bob!
    expect(await hydrateRealAccountState(accountNamespace(credsB), db, [ws])).toBe(null);

    // Part 2: A -> B -> A, stale Req #1 resolves FIRST while Req #2 is in-flight
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqA1 = hydrateRemoteSoloSessionMessages(sharedSessA);
    activateRealAccount(credsB, [ws], [sharedSessB], { "sess-shared": [] });
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqA2 = hydrateRemoteSoloSessionMessages(sharedSessA);

    nextTranscriptTag = "stale-A1";
    pendingLists[1].resolve(
      rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-shared.jsonl", size: 500, mtimeMs: 100 }] }),
    );
    expect(await reqA1).toBe(false);
    expect(hydratingSessionIds()["sess-shared"]).toBe(true);
    expect(hydrationStateBySession()["sess-shared"]?.status).toBe("loading");
    expect(messagesBySession()["sess-shared"]?.length).toBe(0);

    nextTranscriptTag = "fresh-A2";
    pendingLists[2].resolve(
      rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-shared.jsonl", size: 500, mtimeMs: 200 }] }),
    );
    expect(await reqA2).toBe(true);
    expect(hydratingSessionIds()["sess-shared"]).toBe(undefined);
    expect(messagesBySession()["sess-shared"]?.[0]?.content).toBe("Prompt fresh-A2");

    // Part 3: A -> B -> A, stale Req rejects FIRST while new Req is in-flight
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqErr1 = hydrateRemoteSoloSessionMessages(sharedSessA);
    activateRealAccount(credsB, [ws], [sharedSessB], { "sess-shared": [] });
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqOk2 = hydrateRemoteSoloSessionMessages(sharedSessA);

    pendingLists[3].reject(new Error("old socket dropped"));
    expect(await reqErr1).toBe(false);
    expect(hydratingSessionIds()["sess-shared"]).toBe(true);
    expect(hydrationStateBySession()["sess-shared"]?.status).toBe("loading");

    // Part 4: Reverse order (new Req finishes FIRST, stale Req resolves LATE)
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqSlowOld = hydrateRemoteSoloSessionMessages(sharedSessA);
    activateRealAccount(credsB, [ws], [sharedSessB], { "sess-shared": [] });
    activateRealAccount(credsA, [ws], [sharedSessA], { "sess-shared": [] });
    const reqFastNew = hydrateRemoteSoloSessionMessages(sharedSessA);

    pendingLists[4].resolve(rpcOk({ files: [] }));
    await reqOk2;

    nextTranscriptTag = "fast-new";
    pendingLists[6].resolve(
      rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-shared.jsonl", size: 500, mtimeMs: 300 }] }),
    );
    expect(await reqFastNew).toBe(true);
    expect(messagesBySession()["sess-shared"]?.[0]?.content).toBe("Prompt fast-new");

    nextTranscriptTag = "late-stale";
    pendingLists[5].resolve(
      rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-shared.jsonl", size: 500, mtimeMs: 100 }] }),
    );
    expect(await reqSlowOld).toBe(false);
    expect(messagesBySession()["sess-shared"]?.[0]?.content).toBe("Prompt fast-new");
    expect(hydrationStateBySession()["sess-shared"]?.status).toBe("ready");

    // Part 5: D-2279 cold-restart isolation in shared SQLite store
    activateRealAccount(credsB, [ws], [sharedSessB], { "sess-shared": [] });
    appendMessage("sess-shared", {
      id: "msg-bob-only",
      sessionId: "sess-shared",
      role: "user",
      content: "Bob private turn",
      createdAt: 5000,
    });
    realPersister.flush();

    const coldA = await hydrateRealAccountState(accountNamespace(credsA), db, [ws]);
    const coldB = await hydrateRealAccountState(accountNamespace(credsB), db, [ws]);
    expect(coldA?.messagesBySession["sess-shared"]?.map((m) => m.content)).toEqual([
      "Prompt fast-new",
      "Answer fast-new",
    ]);
    expect(coldB?.messagesBySession["sess-shared"]?.map((m) => m.content)).toEqual([
      "Bob private turn",
    ]);

    // L-1: Non-existent session refuses to start hydration or leak loading state
    expect(await hydrateRemoteSoloSessionMessages(makeSession({ id: "sess-ghost" }))).toBe(false);
    expect(hydrationStateBySession()["sess-ghost"]).toBe(undefined);
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});

test("H04, H-1, H-2, H-4, M-1: delete/send/rebind races, session_get 404/5xx/engine-mismatch, subagent/path exclusion, /clear & deleteSoloMessage", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  let releasePendingRead: ((r: Response) => void) | null = null;
  let notifyReadEntered: (() => void) | null = null;
  let readEnteredPromise: Promise<void> = Promise.resolve();
  const armPendingRead = () => {
    releasePendingRead = null;
    readEnteredPromise = new Promise<void>((res) => {
      notifyReadEntered = res;
    });
  };
  let customHandler: ((method: string, params: Record<string, unknown>) => Response | Promise<Response>) | null = null;

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method: string;
      params: Record<string, unknown>;
    };
    if (customHandler) return customHandler(body.method, body.params);
    return rpcOk({});
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice");
    const ws = makeWorkspace("ws-1");

    // --- H04-1: Delete session while hydration in flight -> zero resurrection ---
    const sessDel = makeSession({ id: "sess-del", resumeId: "res-del", serverSessionId: "srv-del" });
    activateRealAccount(creds, [ws], [sessDel], { "sess-del": [] });
    armPendingRead();
    customHandler = (method) => {
      if (method === "transcript_list") {
        return rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-del.jsonl", size: 500, mtimeMs: 100 }] });
      }
      if (method === "transcript_read") {
        return new Promise<Response>((res) => {
          releasePendingRead = res;
          notifyReadEntered?.();
        });
      }
      return rpcOk({});
    };

    const pDel = hydrateRemoteSoloSessionMessages(sessDel);
    await readEnteredPromise;
    deleteSoloSession("sess-del");
    const delJsonl = makeSampleClaudeJsonl("deleted");
    releasePendingRead!(
      rpcOk({
        transcript: {
          path: "/home/op/claude-home/projects/-ws-1/res-del.jsonl",
          size: delJsonl.length,
          mtimeMs: 100,
          offset: 0,
          nextOffset: delJsonl.length,
          eof: true,
          reset: false,
          content: delJsonl,
        },
      }),
    );
    expect(await pDel).toBe(false);
    expect(sessions().some((s) => s.id === "sess-del")).toBe(false);
    expect(messagesBySession()["sess-del"]).toBe(undefined);
    const restoredAfterDel = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(restoredAfterDel?.sessions.some((s) => s.id === "sess-del") ?? false).toBe(false);

    // --- H04-2 & M-1: Concurrent send during load (including flushed user + partial tool-only assistant!) ---
    const sessSend = makeSession({ id: "sess-send", resumeId: "res-send", serverSessionId: "srv-send" });
    activateRealAccount(creds, [ws], [sessSend], { "sess-send": [] });
    armPendingRead();
    customHandler = (method) => {
      if (method === "transcript_list") {
        return rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-send.jsonl", size: 800, mtimeMs: 200 }] });
      }
      if (method === "transcript_read") {
        return new Promise<Response>((res) => {
          releasePendingRead = res;
          notifyReadEntered?.();
        });
      }
      return rpcOk({});
    };

    const pSend = hydrateRemoteSoloSessionMessages(sessSend);
    await readEnteredPromise;

    const liveTurnTs = Date.parse("2026-12-13T10:05:00Z");
    appendMessage("sess-send", {
      id: "msg-live-u1",
      sessionId: "sess-send",
      role: "user",
      content: "Brand new user question",
      createdAt: liveTurnTs - 500,
    });
    appendMessage("sess-send", {
      id: "msg-live-a1",
      sessionId: "sess-send",
      role: "assistant",
      content: "Streaming partial...",
      streaming: true,
      createdAt: liveTurnTs,
    });

    // Server already flushed the live user prompt AND an in-progress tool-only assistant chunk!
    const sendJsonl =
      makeSampleClaudeJsonl("old-hist") +
      JSON.stringify({
        type: "user",
        uuid: "u-already-flushed",
        timestamp: "2026-12-13T10:05:00Z",
        message: { role: "user", content: "Brand new user question" },
      }) +
      "\n" +
      JSON.stringify({
        type: "assistant",
        uuid: "a-already-flushed-tool-only",
        timestamp: "2026-12-13T10:05:01Z",
        message: { role: "assistant", content: [{ type: "tool_use", id: "t-live", name: "Bash", input: { cmd: "pwd" } }] },
      }) +
      "\n";
    releasePendingRead!(
      rpcOk({
        transcript: {
          path: "/home/op/claude-home/projects/-ws-1/res-send.jsonl",
          size: sendJsonl.length,
          mtimeMs: 300,
          offset: 0,
          nextOffset: sendJsonl.length,
          eof: true,
          reset: false,
          content: sendJsonl,
        },
      }),
    );
    expect(await pSend).toBe(true);

    const merged = messagesBySession()["sess-send"] ?? [];
    expect(merged.map((m) => [m.role, m.content])).toEqual([
      ["user", "Prompt old-hist"],
      ["assistant", "Answer old-hist"],
      ["user", "Brand new user question"],
      ["assistant", "Streaming partial..."],
    ]);
    expect(merged[3].id).toBe("msg-live-a1");
    expect(merged[3].streaming).toBe(true);

    // H-1: /clear and deleteSoloMessage(last) clear hydration state and never trap in loading panel
    await sendSoloMessage("/clear", { sessionId: "sess-send" });
    expect(messagesBySession()["sess-send"]?.length).toBe(0);
    expect(hydrationStateBySession()["sess-send"]).toBe(undefined);
    expect(
      shouldShowRemoteHistoryPanel({
        session: sessions().find((s) => s.id === "sess-send") ?? null,
        messagesCount: 0,
        hydrationState: hydrationStateBySession()["sess-send"],
        isHydrating: Boolean(hydratingSessionIds()["sess-send"]),
        mode: "real",
      }),
    ).toBe(false);

    appendMessage("sess-send", {
      id: "msg-temp-1",
      sessionId: "sess-send",
      role: "user",
      content: "temp",
      createdAt: 1000,
    });
    expect(deleteSoloMessage("sess-send", "msg-temp-1")).toBe(true);
    expect(hydrationStateBySession()["sess-send"]).toBe(undefined);

    // --- H04-3 & H-2: Engine switch via setSessionEngine & applyUnifiedSessionModelSelection discards stale
    //     AND session_get returning old engine MUST NOT adopt cross-engine resume_id! ---
    const sessBind = makeSession({ id: "sess-bind", engine: "claude-code", resumeId: "res-bind", serverSessionId: "srv-bind" });
    activateRealAccount(creds, [ws], [sessBind], { "sess-bind": [] });
    activeSessionId.set("sess-bind");
    armPendingRead();
    customHandler = (method) => {
      if (method === "transcript_list") {
        return rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/res-bind.jsonl", size: 500, mtimeMs: 100 }] });
      }
      if (method === "transcript_read") {
        return new Promise<Response>((res) => {
          releasePendingRead = res;
          notifyReadEntered?.();
        });
      }
      return rpcOk({ ok: true });
    };

    const pBind = hydrateRemoteSoloSessionMessages(sessBind);
    await readEnteredPromise;
    setSessionEngine("codex");
    const bindJsonl = makeSampleClaudeJsonl("wrong-engine");
    releasePendingRead!(
      rpcOk({
        transcript: {
          path: "/home/op/claude-home/projects/-ws-1/res-bind.jsonl",
          size: bindJsonl.length,
          mtimeMs: 100,
          offset: 0,
          nextOffset: bindJsonl.length,
          eof: true,
          reset: false,
          content: bindJsonl,
        },
      }),
    );
    expect(await pBind).toBe(false);
    expect(messagesBySession()["sess-bind"]?.length).toBe(0);

    // H-2 regression: now sess-bind is { engine: "codex", serverSessionId: "srv-bind", resumeId: undefined }.
    // Server session_get still reports stale { engine: "claude", resume_id: "claude-old-uuid" }!
    // Must NOT adopt "claude-old-uuid" onto the codex session and must NOT hydrate Claude transcript!
    customHandler = (method) => {
      if (method === "session_get") {
        return rpcOk({ id: "srv-bind", workspace_name: "ws-1", engine: "claude", resume_id: "claude-old-uuid" });
      }
      return rpcOk({ files: [{ path: "/home/op/claude-home/projects/-ws-1/claude-old-uuid.jsonl", size: 500 }] });
    };
    const codexSess = sessions().find((s) => s.id === "sess-bind")!;
    expect(await hydrateRemoteSoloSessionMessages(codexSess)).toBe(false);
    expect(sessions().find((s) => s.id === "sess-bind")?.resumeId).toBe(undefined);
    expect(messagesBySession()["sess-bind"]?.length).toBe(0);

    // Also test applyUnifiedSessionModelSelection engine switch invalidates hydration cleanly
    applyUnifiedSessionModelSelection({ engine: "claude-code", model: "claude-sonnet-4-6" });
    expect(hydrationStateBySession()["sess-bind"]).toBe(undefined);

    // --- H04-4: session_get 404 fallback vs 5xx retryable error + Codex backfill ---
    const sess404 = makeSession({ id: "sess-404", engine: "codex", serverSessionId: "srv-404", resumeId: null });
    activateRealAccount(creds, [ws], [sess404], { "sess-404": [] });
    customHandler = (method) => {
      if (method === "session_get") return rpcErr("session not found", "not_found", 404);
      if (method === "transcript_list") return rpcOk({ files: [], truncated: false });
      return rpcOk({});
    };
    expect(await hydrateRemoteSoloSessionMessages(sess404)).toBe(false);
    expect(hydrationStateBySession()["sess-404"]?.status).toBe("empty"); // 404 falls through gracefully

    customHandler = (method) => {
      if (method === "session_get") return rpcErr("gateway 502", "upstream_error", 502);
      return rpcOk({});
    };
    expect(await hydrateRemoteSoloSessionMessages(sess404)).toBe(false);
    expect(hydrationStateBySession()["sess-404"]?.status).toBe("error"); // 5xx surfaces retryable error!

    // --- H-4 regression: subagent-only files list returns null; parent dir slug never falsely matches ---
    expect(
      matchTranscriptPathForSession(
        [{ path: "/home/op/claude-home/projects/-ws/res-only-sub/subagents/agent-1.jsonl", size: 200 }],
        { id: "s1", resumeId: "res-only-sub", serverSessionId: null },
      ),
    ).toBe(null);
    expect(
      matchTranscriptPathForSession(
        [{ path: "/home/op/claude-home/projects/my-workspace-slug/unrelated-999.jsonl", size: 200 }],
        { id: "my-workspace-slug", resumeId: null, serverSessionId: "my-workspace-slug" },
      ),
    ).toBe(null);

    // --- M-1 pure merge checks ---
    expect(
      mergeHydratedHistoryWithLiveMessages(
        [{ id: "h1", sessionId: "s1", role: "user", content: "OK", createdAt: 1_000_000 }],
        [{ id: "l1", sessionId: "s1", role: "user", content: "OK", createdAt: 5_000_000 }],
      ).map((m) => m.id),
    ).toEqual(["h1", "l1"]);

    expect(
      mergeHydratedHistoryWithLiveMessages(
        [
          { id: "h1", sessionId: "s1", role: "user", content: "Turn 1", createdAt: 100 },
          { id: "h2", sessionId: "s1", role: "assistant", content: "Reply 1", createdAt: 200 },
          { id: "h3", sessionId: "s1", role: "user", content: "Turn 2", createdAt: 300 },
        ],
        [
          { id: "h1", sessionId: "s1", role: "user", content: "Turn 1", createdAt: 100 },
          { id: "h2", sessionId: "s1", role: "assistant", content: "Reply 1", createdAt: 200 },
        ],
      ).map((m) => m.id),
    ).toEqual(["h1", "h2", "h3"]);

    // --- Verify selectWorkspace & deleteWorkspaceAction clean hydration lifecycle ---
    const ws2 = makeWorkspace("ws-2");
    const sessWs = makeSession({ id: "sess-ws-hydrate", workspaceId: "ws-2", resumeId: "res-ws-2", serverSessionId: "srv-ws-2" });
    activateRealAccount(creds, [ws, ws2], [sessWs], { "sess-ws-hydrate": [] });
    let wsListCalled = false;
    customHandler = (method) => {
      if (method === "transcript_list") {
        wsListCalled = true;
        return rpcOk({ files: [] });
      }
      if (method === "workspace_delete") return rpcOk({ deleted: true });
      return rpcOk({});
    };
    selectWorkspace("ws-2");
    await Promise.resolve();
    expect(wsListCalled).toBe(true);
    await deleteWorkspaceAction("ws-2");
    expect(hydrationStateBySession()["sess-ws-hydrate"]).toBe(undefined);
    selectSoloSession("non-existent");
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});

test("DIFF-001 & H-1 UI E2E: SoloWorkspace renders real error text, empty, loading, Retry -> hydrated stream, and engine-switch never traps in loading", async () => {
  let attempt = 0;
  const jsonl = makeSampleClaudeJsonl("ui-e2e");
  const transcriptPath = "/home/op/claude-home/projects/-ws-repo/res-remote-1.jsonl";

  const app = await open("./fixtures/soloHistoryRecoveryHarness.tsx", {
    width: 1200,
    height: 760,
    platform: "windows",
    network: {
      "POST https://node.test/rpc": (req) => {
        const parsed = JSON.parse(req.body || "{}") as { method: string };
        if (parsed.method === "session_get") {
          return {
            status: 200,
            body: { result: { id: "srv-remote-1", workspace_name: "ws-repo", engine: "codex", resume_id: "res-remote-1" } },
          };
        }
        if (parsed.method === "transcript_list") {
          attempt += 1;
          if (attempt === 1) {
            return { status: 503, body: { error: "node offline", code: "unavailable" } };
          }
          if (attempt === 2) {
            return { status: 200, body: { result: { files: [], truncated: false } } };
          }
          return {
            status: 200,
            body: {
              result: {
                files: [{ path: transcriptPath, size: jsonl.length, mtimeMs: 1765620000000 }],
                truncated: false,
              },
            },
          };
        }
        if (parsed.method === "transcript_read") {
          return {
            status: 200,
            body: {
              result: {
                transcript: {
                  path: transcriptPath,
                  size: jsonl.length,
                  mtimeMs: 1765620000000,
                  offset: 0,
                  nextOffset: jsonl.length,
                  eof: true,
                  reset: false,
                  content: jsonl,
                },
              },
            },
          };
        }
        return { status: 200, body: { result: {} } };
      },
    },
  });

  // Initial true empty draft -> NewChatHomeView
  expect(app.shows("id:solo-home-view")).toBe(true);

  // Attempt 1: Remote session -> flat error envelope -> displays real "node offline" text (NOT [object Object])
  await app.press("id:harness-open-remote-session");
  await app.waitFor("id:solo-history-error");
  expect(app.shows("id:solo-home-view")).toBe(false);
  expect(app.shows("id:solo-history-retry-btn")).toBe(true);
  const errScreen = app.texts().join("\n");
  expect(errScreen).toContain("beatrice-client-nsh项目改进建议");
  expect(errScreen).toContain("node offline");
  expect(errScreen).not.toContain("[object Object]");

  // Attempt 2: Retry -> empty list -> shows empty-remote status card (never NewChatHomeView)
  await app.press("id:solo-history-retry-btn");
  await app.waitFor("id:solo-history-empty");
  expect(app.shows("id:solo-home-view")).toBe(false);
  expect(app.shows("id:solo-history-retry-btn")).toBe(true);

  // H-1 regression: switching engine on a 0-message remote session MUST NOT get stuck on solo-history-loading!
  await app.press("id:harness-switch-engine-codex");
  await app.waitFor("id:solo-home-view");
  expect(app.shows("id:solo-history-loading")).toBe(false);

  // Attempt 3: Reopen remote session -> transcript ready -> hydrates and displays SoloMessageStream!
  await app.press("id:harness-open-remote-session");
  await app.waitFor("id:solo-message-scroll");
  expect(app.shows("id:solo-history-error")).toBe(false);
  expect(app.shows("id:solo-history-empty")).toBe(false);
  expect(app.shows("id:solo-home-view")).toBe(false);
  const rendered = app.texts().join("\n");
  expect(rendered).toContain("Prompt ui-e2e");
  expect(rendered).toContain("Answer ui-e2e");

  // Active loading state shows loading card (no Retry button, no NewChatHomeView)
  await app.press("id:harness-enter-loading-state");
  await app.waitFor("id:solo-history-loading");
  expect(app.shows("id:solo-home-view")).toBe(false);
  expect(app.shows("id:solo-history-retry-btn")).toBe(false);

  // Back to new draft -> NewChatHomeView
  await app.press("id:harness-open-new-draft");
  await app.waitFor("id:solo-home-view");
});

test("Task 3 completeness: multibyte Chinese multi-page UTF-8 offsets, oversized read limit before EOF, stalled offset, and premature EOF never mark ready or persist incomplete history", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  const encoder = new TextEncoder();
  const makeChineseLine = (idx: number, role: "user" | "assistant") =>
    JSON.stringify({
      type: role,
      uuid: `${role}-zh-${idx}`,
      timestamp: `2026-12-13T10:${String(Math.floor(idx / 60)).padStart(2, "0")}:${String(idx % 60).padStart(2, "0")}Z`,
      message: {
        role,
        content:
          role === "user"
            ? `中文多字节分页测试第${idx}条：验证UTF-8字节偏移与🚀表情符号完整性`
            : [{ type: "text", text: `助手中文回复第${idx}条：包含代码块与全角标点《测试》✅` }],
      },
    }) + "\n";

  // Build a realistic 10-line Chinese JSONL served across 5 pages using exact UTF-8 byte offsets (like awb_node/workspace/fs.py)
  const zhLines: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    zhLines.push(makeChineseLine(i, i % 2 === 0 ? "user" : "assistant"));
  }
  const fullZhText = zhLines.join("");
  const fullZhBytes = encoder.encode(fullZhText);
  // Choose chunk byte cap smaller than 3 lines so multi-byte Chinese spans 5 real pages
  const pageCapBytes = encoder.encode(zhLines[0] + zhLines[1]).byteLength + 17; // intentionally cuts mid-line 3 so server rewinds to last '\n'

  let mode:
    | "multipage-zh"
    | "exceed-64-chunks"
    | "exceed-max-bytes-zh"
    | "stalled-offset"
    | "offset-mismatch"
    | "disappeared-mid-read"
    | "premature-eof" = "multipage-zh";
  const observedOffsets: number[] = [];

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method: string;
      params: Record<string, unknown>;
    };
    if (body.method === "transcript_list") {
      return rpcOk({
        files: [{ path: "/home/op/claude-home/projects/-ws-zh/res-zh-1.jsonl", size: fullZhBytes.byteLength, mtimeMs: 1000 }],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      const reqOffset = Number(body.params.offset ?? 0);
      observedOffsets.push(reqOffset);

      if (mode === "multipage-zh" || mode === "exceed-max-bytes-zh") {
        // Exact replica of awb_node/workspace/fs.py:read_agent_transcript byte slicing + last-newline rewind
        const sliceEnd = Math.min(fullZhBytes.byteLength, reqOffset + pageCapBytes);
        let chunk = fullZhBytes.slice(reqOffset, sliceEnd);
        if (sliceEnd < fullZhBytes.byteLength) {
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
            path: body.params.path,
            size: fullZhBytes.byteLength,
            mtimeMs: 1000,
            offset: reqOffset,
            nextOffset,
            eof: nextOffset >= fullZhBytes.byteLength,
            reset: false,
            content: new TextDecoder("utf-8").decode(chunk),
          },
        });
      }

      if (mode === "exceed-64-chunks") {
        // 70-chunk oversized file: client hits 64-chunk ceiling BEFORE eof === true!
        const chunkText = makeChineseLine(Math.floor(reqOffset / 200), "user");
        const chunkBytes = encoder.encode(chunkText).byteLength;
        const totalSize = chunkBytes * 70;
        const nextOffset = reqOffset + chunkBytes;
        return rpcOk({
          transcript: {
            path: body.params.path,
            size: totalSize,
            mtimeMs: 2000,
            offset: reqOffset,
            nextOffset,
            eof: nextOffset >= totalSize,
            reset: false,
            content: chunkText,
          },
        });
      }

      if (mode === "stalled-offset") {
        // Chunk 1 succeeds with eof=false, Chunk 2 stalls on a single JSONL line larger than server cap (nextOffset === offset, eof: false)
        const line0 = makeChineseLine(0, "user");
        const bytes0 = encoder.encode(line0).byteLength;
        if (reqOffset === 0) {
          return rpcOk({
            transcript: {
              path: body.params.path,
              size: bytes0 + 10_000_000,
              mtimeMs: 3000,
              offset: 0,
              nextOffset: bytes0,
              eof: false,
              reset: false,
              content: line0,
            },
          });
        }
        return rpcOk({
          transcript: {
            path: body.params.path,
            size: bytes0 + 10_000_000,
            mtimeMs: 3000,
            offset: reqOffset,
            nextOffset: reqOffset,
            eof: false,
            reset: false,
            content: "",
          },
        });
      }

      if (mode === "offset-mismatch") {
        const line0 = makeChineseLine(0, "user");
        const line1 = makeChineseLine(1, "assistant");
        const bytes0 = encoder.encode(line0).byteLength;
        const bytes1 = encoder.encode(line1).byteLength;
        if (reqOffset === 0) {
          return rpcOk({
            transcript: {
              path: body.params.path,
              size: bytes0 + bytes1 + 50,
              mtimeMs: 3100,
              offset: 0,
              nextOffset: bytes0,
              eof: false,
              reset: false,
              content: line0,
            },
          });
        }
        // Server jumped ahead by 50 bytes without reset=true -> must reject!
        return rpcOk({
          transcript: {
            path: body.params.path,
            size: bytes0 + bytes1 + 50,
            mtimeMs: 3100,
            offset: bytes0 + 50,
            nextOffset: bytes0 + 50 + bytes1,
            eof: true,
            reset: false,
            content: line1,
          },
        });
      }

      if (mode === "disappeared-mid-read") {
        const line0 = makeChineseLine(0, "user");
        const bytes0 = encoder.encode(line0).byteLength;
        if (reqOffset === 0) {
          return rpcOk({
            transcript: {
              path: body.params.path,
              size: bytes0 * 3,
              mtimeMs: 3200,
              offset: 0,
              nextOffset: bytes0,
              eof: false,
              reset: false,
              content: line0,
            },
          });
        }
        return rpcOk({ transcript: null });
      }

      // premature-eof: claims eof=true even though nextOffset < size
      const line0 = makeChineseLine(0, "user");
      const bytes0 = encoder.encode(line0).byteLength;
      return rpcOk({
        transcript: {
          path: body.params.path,
          size: bytes0 * 5,
          mtimeMs: 4000,
          offset: 0,
          nextOffset: bytes0,
          eof: true,
          reset: false,
          content: line0,
        },
      });
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice-completeness");
    const ws = makeWorkspace("ws-zh");

    // 1. Complete 5-page multibyte Chinese transcript hydrates completely with exact UTF-8 byte offsets
    const sessOk = makeSession({ id: "sess-zh-ok", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-ok" });
    activateRealAccount(creds, [ws], [sessOk], { "sess-zh-ok": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessOk, { maxBytes: fullZhBytes.byteLength })).toBe(true);
    expect(observedOffsets.length).toBe(5);
    // Every non-zero offset must strictly exceed UTF-16 char offset because of 3-byte CJK & 4-byte emoji
    expect(observedOffsets[1]).toBeGreaterThan((zhLines[0] + zhLines[1]).length);
    expect(hydrationStateBySession()["sess-zh-ok"]?.status).toBe("ready");
    expect(messagesBySession()["sess-zh-ok"]?.length).toBe(10);
    expect(messagesBySession()["sess-zh-ok"]?.[9]?.content).toBe("助手中文回复第9条：包含代码块与全角标点《测试》✅");

    // 2. UTF-8 byte ceiling hit BEFORE EOF (strictly between UTF-16 `.length` and UTF-8 `.byteLength`!)
    //    Proves byte-accurate accounting: UTF-16 length would wrongly allow it, UTF-8 bytes MUST stop as incomplete!
    mode = "exceed-max-bytes-zh";
    expect(fullZhBytes.byteLength).toBeGreaterThan(fullZhText.length);
    const byteCapBetweenUtf16AndUtf8 = fullZhText.length + 10;
    expect(byteCapBetweenUtf16AndUtf8).toBeLessThan(fullZhBytes.byteLength);

    const detailedByteCap = await readServerTranscriptDetailed(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws-zh/res-zh-1.jsonl",
      undefined,
      { maxBytes: byteCapBetweenUtf16AndUtf8 },
    );
    expect(detailedByteCap.complete).toBe(false);
    expect(detailedByteCap.eof).toBe(false);
    expect(detailedByteCap.truncated).toBe(true);
    expect(detailedByteCap.incompleteReason).toBe("max-bytes");
    expect(detailedByteCap.content).toBe("");

    let thrownErr: unknown = null;
    try {
      await readServerTranscript(
        creds,
        "claude-code",
        "/home/op/claude-home/projects/-ws-zh/res-zh-1.jsonl",
        undefined,
        { maxBytes: byteCapBetweenUtf16AndUtf8 },
      );
    } catch (err) {
      thrownErr = err;
    }
    expect(thrownErr instanceof TranscriptIncompleteError).toBe(true);
    expect((thrownErr as TranscriptIncompleteError).reason).toBe("max-bytes");

    const sessByteCap = makeSession({ id: "sess-zh-bytecap", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-bytecap" });
    activateRealAccount(creds, [ws], [sessByteCap], { "sess-zh-bytecap": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessByteCap, { maxBytes: byteCapBetweenUtf16AndUtf8 })).toBe(false);
    expect(hydrationStateBySession()["sess-zh-bytecap"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-zh-bytecap"]?.incompleteReason).toBe("max-bytes");
    expect(messagesBySession()["sess-zh-bytecap"]?.length).toBe(0);
    const dbAfterByteCap = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbAfterByteCap?.messagesBySession["sess-zh-bytecap"]?.length ?? 0).toBe(0);

    // 3. Oversized file hitting 64-chunk cap BEFORE EOF MUST NOT mark ready and MUST NOT persist incomplete messages!
    mode = "exceed-64-chunks";
    const sessCap = makeSession({ id: "sess-zh-cap", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-cap" });
    activateRealAccount(creds, [ws], [sessCap], { "sess-zh-cap": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessCap)).toBe(false);
    expect(hydrationStateBySession()["sess-zh-cap"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-zh-cap"]?.incompleteReason).toBe("max-chunks");
    expect(messagesBySession()["sess-zh-cap"]?.length).toBe(0);
    const dbAfterCap = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbAfterCap?.messagesBySession["sess-zh-cap"]?.length ?? 0).toBe(0);

    // 4. Stalled offset (single line > server chunk cap, eof=false) MUST NOT mark ready or persist partial!
    mode = "stalled-offset";
    const sessStall = makeSession({ id: "sess-zh-stall", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-stall" });
    activateRealAccount(creds, [ws], [sessStall], { "sess-zh-stall": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessStall)).toBe(false);
    expect(hydrationStateBySession()["sess-zh-stall"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-zh-stall"]?.incompleteReason).toBe("stalled-offset");
    expect(messagesBySession()["sess-zh-stall"]?.length).toBe(0);
    const dbAfterStall = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbAfterStall?.messagesBySession["sess-zh-stall"]?.length ?? 0).toBe(0);

    // 5. Offset mismatch (discontinuous jump without reset=true) & disappeared mid-read
    mode = "offset-mismatch";
    const mismatchRes = await readServerTranscriptDetailed(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws-zh/res-zh-1.jsonl",
    );
    expect(mismatchRes.complete).toBe(false);
    expect(mismatchRes.incompleteReason).toBe("offset-mismatch");

    mode = "disappeared-mid-read";
    const vanishedRes = await readServerTranscriptDetailed(
      creds,
      "claude-code",
      "/home/op/claude-home/projects/-ws-zh/res-zh-1.jsonl",
    );
    expect(vanishedRes.complete).toBe(false);
    expect(vanishedRes.incompleteReason).toBe("disappeared-mid-read");

    // 6. Premature eof=true while nextOffset < size MUST NOT mark ready or persist partial!
    mode = "premature-eof";
    const sessPremature = makeSession({ id: "sess-zh-premature", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-premature" });
    activateRealAccount(creds, [ws], [sessPremature], { "sess-zh-premature": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessPremature)).toBe(false);
    expect(hydrationStateBySession()["sess-zh-premature"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-zh-premature"]?.incompleteReason).toBe("not-eof");
    expect(messagesBySession()["sess-zh-premature"]?.length).toBe(0);
    const dbAfterPremature = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbAfterPremature?.messagesBySession["sess-zh-premature"]?.length ?? 0).toBe(0);

    // 7. Force reload hitting incomplete cap on an already-hydrated session preserves valid local messages!
    mode = "multipage-zh";
    const sessForce = makeSession({ id: "sess-zh-force", workspaceId: "ws-zh", resumeId: "res-zh-1", serverSessionId: "srv-zh-force" });
    activateRealAccount(creds, [ws], [sessForce], { "sess-zh-force": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessForce)).toBe(true);
    expect(messagesBySession()["sess-zh-force"]?.length).toBe(10);
    mode = "exceed-64-chunks";
    expect(await retryRemoteSoloSessionHistory("sess-zh-force")).toBe(false);
    expect(messagesBySession()["sess-zh-force"]?.length).toBe(10);
    const dbAfterForceFail = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbAfterForceFail?.messagesBySession["sess-zh-force"]?.length).toBe(10);
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});

test("Task A: rejects contradictory transcript shortfall/empty-advance, allows UTF-8 replacement expansion, and handles missing/malformed eof safely", async () => {
  const prevFetch = globalThis.fetch;
  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);

  const enc = new TextEncoder();
  const makeChineseLine = (idx: number, role: "user" | "assistant") =>
    JSON.stringify(
      role === "user"
        ? {
            type: "user",
            uuid: `ta-u-${idx}`,
            timestamp: `2026-12-17T08:00:${String(idx).padStart(2, "0")}Z`,
            message: { role: "user", content: `异常响应验证消息第${idx}条：中文与Emoji🚀` },
          }
        : {
            type: "assistant",
            uuid: `ta-a-${idx}`,
            timestamp: `2026-12-17T08:00:${String(idx).padStart(2, "0")}Z`,
            message: {
              role: "assistant",
              content: [{ type: "text", text: `异常响应验证回复第${idx}条：完整内容检查✅` }],
            },
          },
    ) + "\n";

  const line0 = makeChineseLine(0, "user");
  const line1 = makeChineseLine(1, "assistant");
  const bytes0 = enc.encode(line0).byteLength;
  const bytes1 = enc.encode(line1).byteLength;
  const totalBytes = bytes0 + bytes1;

  // Simulate Python `data.decode("utf-8", errors="replace")`: 1 invalid raw byte replaced by U+FFFD (3 UTF-8 bytes)
  const replacedLine =
    JSON.stringify({
      type: "user",
      uuid: "ta-u-fffd",
      timestamp: "2026-12-17T08:01:00Z",
      message: { role: "user", content: "包含坏字节替换\uFFFD的中文历史" },
    }) + "\n";
  const replacedUtf8Bytes = enc.encode(replacedLine).byteLength;
  // Raw wire length is 2 bytes smaller because 1 invalid byte became 3-byte U+FFFD
  const replacedWireBytes = replacedUtf8Bytes - 2;

  type Scenario =
    | "shortfall-eof-true"
    | "empty-content-advance"
    | "valid-complete"
    | "utf8-replacement-expansion"
    | "missing-eof-with-size"
    | "missing-eof-without-size"
    | "non-boolean-eof";

  let scenario: Scenario = "shortfall-eof-true";
  const transcriptPath = "/home/op/claude-home/projects/-ws-ta/res-ta-1.jsonl";

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method: string;
      params?: { offset?: number };
    };
    if (body.method === "transcript_list") {
      return rpcOk({
        files: [{ path: transcriptPath, size: bytes0 * 5, mtimeMs: 1765620099000 }],
        truncated: false,
      });
    }
    if (body.method === "transcript_read") {
      const reqOffset = Number(body.params?.offset ?? 0);
      if (scenario === "shortfall-eof-true") {
        // Contradictory server response: claims 5*N bytes read & eof=true, but content only contains 1 line (N bytes)
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: bytes0 * 5,
            mtimeMs: 1765620099000,
            offset: 0,
            nextOffset: bytes0 * 5,
            eof: true,
            reset: false,
            content: line0,
          },
        });
      }
      if (scenario === "empty-content-advance") {
        // Claims offset advanced by bytes0, yet returned empty content
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: totalBytes,
            mtimeMs: 1765620099000,
            offset: reqOffset,
            nextOffset: reqOffset + bytes0,
            eof: false,
            reset: false,
            content: "",
          },
        });
      }
      if (scenario === "valid-complete") {
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: totalBytes,
            mtimeMs: 1765620099000,
            offset: 0,
            nextOffset: totalBytes,
            eof: true,
            reset: false,
            content: line0 + line1,
          },
        });
      }
      if (scenario === "utf8-replacement-expansion") {
        // Legitimate decode("utf-8", errors="replace"): chunkUtf8Bytes > wireAdvance
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: replacedWireBytes,
            mtimeMs: 1765620099000,
            offset: 0,
            nextOffset: replacedWireBytes,
            eof: true,
            reset: false,
            content: replacedLine,
          },
        });
      }
      if (scenario === "missing-eof-with-size") {
        // eof omitted (undefined), size present: must paginate when nextOffset < size and finish at nextOffset === size
        if (reqOffset === 0) {
          return rpcOk({
            transcript: {
              path: transcriptPath,
              size: totalBytes,
              mtimeMs: 1765620099000,
              offset: 0,
              nextOffset: bytes0,
              reset: false,
              content: line0,
            },
          });
        }
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: totalBytes,
            mtimeMs: 1765620099000,
            offset: bytes0,
            nextOffset: totalBytes,
            reset: false,
            content: line1,
          },
        });
      }
      if (scenario === "missing-eof-without-size") {
        // Neither eof nor size provided: must NEVER silently accept as complete
        return rpcOk({
          transcript: {
            path: transcriptPath,
            mtimeMs: 1765620099000,
            offset: reqOffset,
            nextOffset: reqOffset,
            reset: false,
            content: reqOffset === 0 ? line0 : "",
          },
        });
      }
      if (scenario === "non-boolean-eof") {
        return rpcOk({
          transcript: {
            path: transcriptPath,
            size: bytes0,
            mtimeMs: 1765620099000,
            offset: 0,
            nextOffset: bytes0,
            eof: "true",
            reset: false,
            content: line0,
          },
        });
      }
    }
    return rpcOk({});
  }) as typeof fetch;

  try {
    const creds = makeCreds("alice-task-a");
    const ws = makeWorkspace("ws-ta");

    // 1. Contradictory shortfall with eof=true: MUST fail, NOT mark ready, and NOT persist 1 partial message!
    scenario = "shortfall-eof-true";
    const detailedShortfall = await readServerTranscriptDetailed(creds, "claude-code", transcriptPath);
    expect(detailedShortfall.complete).toBe(false);
    expect(detailedShortfall.eof).toBe(false);
    expect(detailedShortfall.truncated).toBe(true);
    expect(detailedShortfall.incompleteReason).toBe("content-shortfall");
    expect(detailedShortfall.content).toBe("");

    let thrownShortfall: unknown = null;
    try {
      await readServerTranscript(creds, "claude-code", transcriptPath);
    } catch (err) {
      thrownShortfall = err;
    }
    expect(thrownShortfall instanceof TranscriptIncompleteError).toBe(true);
    expect((thrownShortfall as TranscriptIncompleteError).reason).toBe("content-shortfall");

    const sessShortfall = makeSession({
      id: "sess-ta-shortfall",
      workspaceId: "ws-ta",
      resumeId: "res-ta-1",
      serverSessionId: "srv-ta-shortfall",
    });
    activateRealAccount(creds, [ws], [sessShortfall], { "sess-ta-shortfall": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessShortfall)).toBe(false);
    expect(hydrationStateBySession()["sess-ta-shortfall"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-ta-shortfall"]?.incompleteReason).toBe("content-shortfall");
    expect(messagesBySession()["sess-ta-shortfall"]?.length).toBe(0);
    const dbShortfall = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbShortfall?.messagesBySession["sess-ta-shortfall"]?.length ?? 0).toBe(0);

    // 2. Empty content with advancing offset -> rejected, then retry with valid response recovers cleanly!
    scenario = "empty-content-advance";
    const sessEmptyAdv = makeSession({
      id: "sess-ta-empty-adv",
      workspaceId: "ws-ta",
      resumeId: "res-ta-1",
      serverSessionId: "srv-ta-empty-adv",
    });
    activateRealAccount(creds, [ws], [sessEmptyAdv], { "sess-ta-empty-adv": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessEmptyAdv)).toBe(false);
    expect(hydrationStateBySession()["sess-ta-empty-adv"]?.status).toBe("error");
    expect(hydrationStateBySession()["sess-ta-empty-adv"]?.incompleteReason).toBe("content-shortfall");
    expect(messagesBySession()["sess-ta-empty-adv"]?.length).toBe(0);
    const dbEmptyAdv = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbEmptyAdv?.messagesBySession["sess-ta-empty-adv"]?.length ?? 0).toBe(0);

    // Retry recovers cleanly once server returns valid response
    scenario = "valid-complete";
    expect(await retryRemoteSoloSessionHistory("sess-ta-empty-adv")).toBe(true);
    expect(hydrationStateBySession()["sess-ta-empty-adv"]?.status).toBe("ready");
    expect(messagesBySession()["sess-ta-empty-adv"]?.length).toBe(2);
    const dbRecovered = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbRecovered?.messagesBySession["sess-ta-empty-adv"]?.length).toBe(2);

    // Force reload hitting contradictory shortfall preserves prior complete messages!
    scenario = "shortfall-eof-true";
    expect(await retryRemoteSoloSessionHistory("sess-ta-empty-adv")).toBe(false);
    expect(messagesBySession()["sess-ta-empty-adv"]?.length).toBe(2);
    expect(hydrationStateBySession()["sess-ta-empty-adv"]?.status).toBe("ready");
    const dbPreserved = await hydrateRealAccountState(accountNamespace(creds), db, [ws]);
    expect(dbPreserved?.messagesBySession["sess-ta-empty-adv"]?.length).toBe(2);

    // 3. Invalid UTF-8 byte replaced by U+FFFD (chunkUtf8Bytes > wireAdvance) MUST succeed!
    scenario = "utf8-replacement-expansion";
    const sessFffd = makeSession({
      id: "sess-ta-fffd",
      workspaceId: "ws-ta",
      resumeId: "res-ta-1",
      serverSessionId: "srv-ta-fffd",
    });
    activateRealAccount(creds, [ws], [sessFffd], { "sess-ta-fffd": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessFffd)).toBe(true);
    expect(hydrationStateBySession()["sess-ta-fffd"]?.status).toBe("ready");
    expect(messagesBySession()["sess-ta-fffd"]?.[0]?.content).toBe("包含坏字节替换\uFFFD的中文历史");

    // 4a. Missing eof (undefined) with size continues paginating and completes cleanly
    scenario = "missing-eof-with-size";
    const sessMissingEof = makeSession({
      id: "sess-ta-missing-eof",
      workspaceId: "ws-ta",
      resumeId: "res-ta-1",
      serverSessionId: "srv-ta-missing-eof",
    });
    activateRealAccount(creds, [ws], [sessMissingEof], { "sess-ta-missing-eof": [] });
    expect(await hydrateRemoteSoloSessionMessages(sessMissingEof)).toBe(true);
    expect(hydrationStateBySession()["sess-ta-missing-eof"]?.status).toBe("ready");
    expect(messagesBySession()["sess-ta-missing-eof"]?.length).toBe(2);

    // 4b. Missing eof AND missing size never silently marks complete
    scenario = "missing-eof-without-size";
    const resNoSize = await readServerTranscriptDetailed(creds, "claude-code", transcriptPath);
    expect(resNoSize.complete).toBe(false);
    expect(resNoSize.incompleteReason).toBe("stalled-offset");

    // 4c. Non-boolean eof ("true") rejected as unexpected-shape
    scenario = "non-boolean-eof";
    const resBadEof = await readServerTranscriptDetailed(creds, "claude-code", transcriptPath);
    expect(resBadEof.complete).toBe(false);
    expect(resBadEof.incompleteReason).toBe("unexpected-shape");
  } finally {
    bumpAuthEpoch();
    globalThis.fetch = prevFetch;
    resetAccountScopedStores();
    setNativeStoreForTesting(undefined);
  }
});
