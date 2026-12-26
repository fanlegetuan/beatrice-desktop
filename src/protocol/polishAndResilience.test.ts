import "../i18n/all";
import { expect, test } from "nsh/test";
import { waitUntil } from "./fixtures/waitUntil";
import { classifyFileKind, drawioXmlToMermaid } from "../features/right-sidebar/FilePreviewPane";
import {
  buildLiveTeamMentionCandidates,
  extractTrailingMentionQuery,
  filterTeamMentionCandidates,
} from "../features/team/TeamMentionPalette";
import { currentLocale, setAppLocale, tr } from "../i18n";
import { EN_US_TRANSLATIONS } from "../i18n/en-US";
import { ZH_CN_TRANSLATIONS } from "../i18n/zh-CN";
import { clientLogs, reportSilentError } from "../state/diagnosticsStore";
import { createDebouncedAccountPersister } from "../state/persistence";
import { spaceMembers } from "../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceSquads } from "../state/teamStore";
import { nodeRpc } from "../transport/nodeClient";
import { buildWebProxyWsUrl, resolveWebProxyOrigin } from "../transport/wsAdapter";
import { startTeamEventStream, type TeamEventFrame } from "../transport/teamClient";
import type { AwbSessionCredentials } from "../transport/types";
import { base64ToBytes, bytesToBase64 } from "../utils/base64";
import { sliceHeadWindow } from "../utils/windowSlice";

test("Optimization: debounced incremental persistence, reportSilentError diagnostics, and chunked base64", async () => {
  // 1. Base64 round-trip: >48 KiB multi-chunk payload
  const big = new Uint8Array(49_152);
  for (let i = 0; i < big.length; i += 1) {
    big[i] = (i * 31 + 7) & 0xff;
  }
  const bigRoundTrip = base64ToBytes(bytesToBase64(big));
  expect(bigRoundTrip.length).toBe(big.length);
  expect(bigRoundTrip[0]).toBe(big[0]);
  expect(bigRoundTrip[32_768]).toBe(big[32_768]);
  expect(bigRoundTrip[49_151]).toBe(big[49_151]);

  // 2. reportSilentError ignores AbortError/"aborted" and redacts Bearer tokens
  const prevLogs = clientLogs();
  try {
    const startCount = clientLogs().length;
    const abortErr = new Error("Request aborted");
    abortErr.name = "AbortError";
    reportSilentError("test.abort", abortErr);
    reportSilentError("test.abortObj", { name: "AbortError", message: "cancelled" });
    reportSilentError("test.abortedStr", "aborted");
    expect(clientLogs().length).toBe(startCount);

    reportSilentError(
      "test.net",
      new Error('500 failed with Bearer secret_token_xyz {"access_token":"secret_json_val"}'),
    );
    const last = clientLogs()[clientLogs().length - 1];
    expect(last.level).toBe("warn");
    expect(last.scope).toBe("test.net");
    expect(last.message).toContain("Bearer [REDACTED]");
    expect(last.message).not.toContain("secret_token_xyz");
    expect(last.message).not.toContain("secret_json_val");
  } finally {
    clientLogs.set(prevLogs);
  }

  // 3. createDebouncedAccountPersister coalesces calls & only upserts dirty sessions
  const upsertedSessionIds: string[] = [];
  const appendedMsgIds: string[] = [];
  const prefsWritten: string[] = [];
  type FakeStore = NonNullable<
    ReturnType<Parameters<typeof createDebouncedAccountPersister>[0]["getStore"]>
  >;
  const fakeStore = {
    upsertSessionJson: (raw: string) => {
      const parsed = JSON.parse(raw) as { id: string };
      upsertedSessionIds.push(parsed.id);
    },
    appendMessageJson: (raw: string) => {
      const parsed = JSON.parse(raw) as { id: string };
      appendedMsgIds.push(parsed.id);
    },
    setPreference: (key: string) => {
      prefsWritten.push(key);
    },
  } as unknown as FakeStore;

  let currentOwner: string | null = "https://cp.test::alice";
  const mockSessions = [
    {
      id: "s-1",
      workspaceId: "ws-1",
      title: "Session 1",
      engine: "claude-code" as const,
      model: "claude-sonnet-4-6",
      permissionMode: "default" as const,
      updatedAt: 1000,
    },
    {
      id: "s-2",
      workspaceId: "ws-1",
      title: "Session 2",
      engine: "codex" as const,
      model: "gpt-5.4",
      permissionMode: "default" as const,
      updatedAt: 2000,
    },
  ];
  const mockMessages = {
    "s-1": [{ id: "m-1", sessionId: "s-1", role: "user" as const, content: "hi", createdAt: 1001 }],
    "s-2": [{ id: "m-2", sessionId: "s-2", role: "user" as const, content: "yo", createdAt: 2001 }],
  };

  const persister = createDebouncedAccountPersister(
    {
      getOwner: () => currentOwner,
      getStore: () => fakeStore,
      getSessions: () => mockSessions,
      getMessagesBySession: () => mockMessages,
      getWorkspaces: () => [],
    },
    15,
  );

  // Rapid repeated schedule for s-2 should coalesce into ONE incremental write for ONLY s-2
  persister.schedule("s-2");
  persister.schedule("s-2");
  expect(persister.hasPending()).toBe(true);
  expect(upsertedSessionIds).toEqual([]);
  await waitUntil(() => !persister.hasPending() && upsertedSessionIds.length === 1, {
    label: "debounced session persister flushed",
  });
  expect(persister.hasPending()).toBe(false);
  expect(upsertedSessionIds).toEqual(["s-2"]);
  expect(appendedMsgIds).toEqual(["m-2"]);

  // Immediate flush writes dirty session immediately
  upsertedSessionIds.length = 0;
  appendedMsgIds.length = 0;
  persister.schedule("s-1");
  persister.flush();
  expect(upsertedSessionIds).toEqual(["s-1"]);
  expect(appendedMsgIds).toEqual(["m-1"]);

  // Owner mismatch before flush MUST discard stale write (no cross-account leak!)
  upsertedSessionIds.length = 0;
  persister.schedule("s-1");
  currentOwner = "https://cp.test::bob";
  persister.flush();
  expect(upsertedSessionIds).toEqual([]);
  expect(persister.hasPending()).toBe(false);
});

test("Brand i18n interpolation resolves {appTitle} cleanly in zh-CN and en-US with zero raw placeholders", () => {
  const prevLocale = currentLocale();
  try {
    for (const loc of ["zh-CN", "en-US"] as const) {
      setAppLocale(loc);
      const dict = loc === "zh-CN" ? ZH_CN_TRANSLATIONS : EN_US_TRANSLATIONS;
      const brandKeys = Object.keys(dict).filter(
        (k) => k !== "app.title" && dict[k].includes("{appTitle}"),
      );
      expect(brandKeys.length >= 5).toBe(true);

      const title = tr("app.title");
      expect(title.length > 0).toBe(true);
      for (const k of brandKeys) {
        const rendered = tr(k);
        expect(rendered).toContain(title);
        expect(rendered).not.toContain("{appTitle}");
      }
      // Verify no key in the active dictionary hardcodes "Beatrice" except app.title
      for (const [k, raw] of Object.entries(dict)) {
        if (k === "app.title") continue;
        expect(raw.includes("Beatrice")).toBe(false);
      }
    }
  } finally {
    setAppLocale(prevLocale);
  }
});

test("FilePreviewPane helpers and windowSlice", () => {
  // 1. FilePreviewPane classifiers & drawio converter
  expect(classifyFileKind("README.md")).toBe("markdown");
  expect(classifyFileKind("icon.SVG")).toBe("svg");
  expect(classifyFileKind("shot.webp")).toBe("image");
  expect(classifyFileKind("spec.pdf")).toBe("pdf");
  expect(classifyFileKind("arch.drawio")).toBe("drawio");
  expect(classifyFileKind("main.ts")).toBe("code");
  expect(drawioXmlToMermaid('<mxCell value="Client"/><mxCell value="Server"/>')).toContain('N0["Client"]');
  expect(drawioXmlToMermaid("<mxfile/>")).toContain("Drawio Diagram");

  expect(sliceHeadWindow([], 10)).toEqual({ visible: [], hiddenCount: 0 });
  expect(sliceHeadWindow([1, 2, 3], 3)).toEqual({ visible: [1, 2, 3], hiddenCount: 0 });
  expect(sliceHeadWindow([1, 2, 3, 4, 5], 2)).toEqual({ visible: [1, 2], hiddenCount: 3 });
});

test("TeamMentionPalette query and live candidates", () => {
  // 1. Mention token extraction & replacement
  expect(extractTrailingMentionQuery("hello @lin")).toBe("lin");
  expect(extractTrailingMentionQuery("@")).toBe("");
  expect(extractTrailingMentionQuery("email@domain.com")).toBe(null);
  expect(extractTrailingMentionQuery("hello @lin done")).toBe(null);

  // 2. Live candidates from spaceEmployees (excluding archived) + spaceMembers + spaceSquads
  const prevEmps = spaceEmployees();
  const prevMems = spaceMembers();
  const prevSqs = spaceSquads();
  try {
    spaceEmployees.set([
      {
        id: "emp-1",
        name: "coder-bot",
        display_name: "Coder Bot",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        role: "Engineer",
        status: "online",
      },
      {
        id: "emp-archived",
        name: "old-bot",
        display_name: "Old Bot",
        engine: "codex",
        model: "gpt-5.4",
        role: "Legacy",
        status: "archived",
      },
    ]);
    spaceMembers.set([
      {
        user_id: "u-alice",
        username: "alice",
        display_name: "Alice Chen",
        role: "admin",
      },
    ]);
    spaceSquads.set([
      {
        id: "sq-core",
        name: "core-team",
        description: "Core",
        member_ids: ["emp-1"],
      },
    ]);

    const live = buildLiveTeamMentionCandidates();
    expect(live.map((c) => c.id)).toEqual(["emp-1", "u-alice", "sq-core", "all"]);
    expect(filterTeamMentionCandidates(live, "ali").map((c) => c.handle)).toEqual(["alice"]);
    expect(filterTeamMentionCandidates(live, "squad").map((c) => c.id)).toEqual(["sq-core"]);
  } finally {
    spaceEmployees.set(prevEmps);
    spaceMembers.set(prevMems);
    spaceSquads.set(prevSqs);
  }
});

test("Resilience: nodeRpc 401 refresh-and-retry once & Team SSE 401/mid-stream drop reconnects with reset", async () => {
  const origFetch = globalThis.fetch;
  let creds: AwbSessionCredentials = {
    controlPlaneUrl: "https://cp.resilience.test",
    userId: "u-res",
    username: "resilience",
    displayName: "Resilience Tester",
    nodeId: "node-res-1",
    nodeUrl: "https://node.resilience.test",
    nodeAccessToken: "tok-expired",
    nodeExpiresAt: Date.now() + 60_000,
  };

  try {
    // Part A: nodeRpc HTTP 401 -> calls refreshToken once -> retries with refreshed token
    const seenAuthHeaders: string[] = [];
    let refreshCount = 0;
    globalThis.fetch = (async (_url: unknown, init?: { headers?: Record<string, string> }) => {
      const auth = init?.headers?.Authorization ?? "";
      seenAuthHeaders.push(auth);
      if (auth === "Bearer tok-expired") {
        return {
          ok: false,
          status: 401,
          text: async () => JSON.stringify({ error: "expired" }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ result: { ok: true, token: auth } }),
      };
    }) as unknown as typeof fetch;

    const refreshFn = async (): Promise<AwbSessionCredentials> => {
      refreshCount += 1;
      creds = { ...creds, nodeAccessToken: "tok-fresh" };
      return creds;
    };

    const res = await nodeRpc<{ ok: boolean; token: string }>(creds, "whoami", {}, refreshFn);
    expect(refreshCount).toBe(1);
    expect(seenAuthHeaders).toEqual(["Bearer tok-expired", "Bearer tok-fresh"]);
    expect(res).toEqual({ ok: true, token: "Bearer tok-fresh" });

    // Part B: startTeamEventStream recovers from initial 401, then mid-stream drop -> emits closed -> reconnects -> emits open + reset
    creds = { ...creds, nodeAccessToken: "tok-sse-old" };
    let sseAttempt = 0;
    let sseRefreshCount = 0;
    const frames: TeamEventFrame[] = [];
    const enc = new TextEncoder();

    globalThis.fetch = (async (_url: unknown, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => {
      sseAttempt += 1;
      const auth = init?.headers?.Authorization ?? "";
      if (sseAttempt === 1) {
        expect(auth).toBe("Bearer tok-sse-old");
        return { ok: false, status: 401, body: null };
      }
      if (sseAttempt === 2) {
        expect(auth).toBe("Bearer tok-sse-new");
        let chunkIdx = 0;
        return {
          ok: true,
          status: 200,
          body: {
            getReader: () => ({
              read: async () => {
                chunkIdx += 1;
                if (chunkIdx === 1) {
                  return { done: false, value: enc.encode('data: {"type":"ready"}\n\n') };
                }
                throw new Error("simulated network drop");
              },
            }),
          },
        };
      }
      // Attempt 3: reconnect succeeds with ready + live frame, then stays open until aborted
      let chunkIdx = 0;
      return {
        ok: true,
        status: 200,
        body: {
          getReader: () => ({
            read: async () => {
              chunkIdx += 1;
              if (chunkIdx === 1) {
                return {
                  done: false,
                  value: enc.encode(
                    'data: {"type":"ready"}\n\ndata: {"type":"issue:updated","space_id":"sp-1","issue_id":"iss-9"}\n\n',
                  ),
                };
              }
              return await new Promise<{ done: true; value: undefined }>((resolve) => {
                if (init?.signal?.aborted) {
                  resolve({ done: true, value: undefined });
                  return;
                }
                init?.signal?.addEventListener("abort", () => resolve({ done: true, value: undefined }), {
                  once: true,
                });
              });
            },
          }),
        },
      };
    }) as unknown as typeof fetch;

    const stop = startTeamEventStream(
      () => creds,
      async () => {
        sseRefreshCount += 1;
        creds = { ...creds, nodeAccessToken: "tok-sse-new" };
        return creds;
      },
      (frame) => {
        frames.push(frame);
      },
      0,
    );

    try {
      await waitUntil(() => frames.some((f) => f.type === "issue:updated"), {
        timeoutMs: 2500,
        intervalMs: 25,
        label: "SSE issue:updated frame received",
      });
      expect(sseRefreshCount).toBe(1);
      expect(sseAttempt).toBe(3);
      expect(frames.some((f) => f.type === "connection" && f.state === "open")).toBe(true);
      expect(frames.some((f) => f.type === "connection" && f.state === "closed")).toBe(true);
      expect(frames.some((f) => f.type === "reset")).toBe(true);
      expect(frames.some((f) => f.type === "issue:updated")).toBe(true);
    } finally {
      stop();
    }

    // Confirm stop() prevents any further reconnects
    const attemptsAfterStop = sseAttempt;
    await new Promise((r) => setTimeout(r, 60));
    expect(sseAttempt).toBe(attemptsAfterStop);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("WebSocket proxy URL resolves parent/realm origin inside NSH about:blank iframe realm", () => {
  // 1. NSH browser realm runs app code inside about:blank iframe -> fall through to parent.location
  const iframeUrl = buildWebProxyWsUrl("https://node1.example.com", "/codex-app-server", "tok-1", {
    location: { protocol: "about:", host: "" },
    parentLocation: { protocol: "http:", host: "127.0.0.1:8788" },
    realmBase: "http://127.0.0.1:8788/",
  });
  expect(iframeUrl).toBe(
    "ws://127.0.0.1:8788/_node/codex-app-server?_node=https%3A%2F%2Fnode1.example.com&token=tok-1",
  );

  // 2. Cross-origin / missing parentLocation falls back cleanly to HTTPS __nsh_browser_realm.base -> wss:
  const httpsRealmUrl = buildWebProxyWsUrl("https://node1.example.com", "/cc-mgr?session_id=s1", "tok-2", {
    location: { protocol: "about:", host: "" },
    parentLocation: null,
    realmBase: "https://beatrice.example.com/subpath/",
  });
  expect(httpsRealmUrl).toBe(
    "wss://beatrice.example.com/_node/cc-mgr?session_id=s1&_node=https%3A%2F%2Fnode1.example.com&token=tok-2",
  );

  // 3. Direct http/https globalThis.location takes highest precedence
  expect(
    resolveWebProxyOrigin({
      location: { protocol: "http:", host: "127.0.0.1:8799" },
      parentLocation: { protocol: "http:", host: "127.0.0.1:8788" },
    }),
  ).toEqual({ proto: "ws:", host: "127.0.0.1:8799" });

  // 4. Headless / missing origin defaults to 127.0.0.1:8780
  expect(
    resolveWebProxyOrigin({
      location: { protocol: "about:", host: "" },
      parentLocation: null,
      realmBase: null,
      realmEntry: "blob:null/1234",
      moduleUrl: "file:///tmp/app.js",
    }),
  ).toEqual({ proto: "ws:", host: "127.0.0.1:8780" });
});
