/**
 * Regression suite for security, persistence, concurrency, network, reconnect, and pane-isolation
 * fixes from the 2026-12-26 code quality audit (H2-H15 & Section IV).
 */
import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import { setClaudeReconnectBackoffForTesting, startClaudeRuntime } from "../agent/claudeRuntime";
import { startCodexRuntime } from "../agent/codexRuntime";
import { isSecretFile } from "../agent/browser/browserFiles";
import { approvesItself, approvesItselfForClaude } from "../agent/desktop/approval";
import { hasSameHttpOrigin, isSafeCustomMcpConfig } from "../agent/desktop/customMcpWire";
import type { ToolAnswer } from "../agent/desktop/toolServer";
import { NdjsonParser, type AgentEvent } from "../agent/types";
import { customMcpTools } from "../desktop-tools/customMcpTools";
import { statusCategoryTintHex } from "../features/team/issueBoardStyleHelpers";
import { ensureDesktopToolsHostRegistered } from "../state/desktopToolsHost";
import {
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  issuesById,
  sessions,
  workspaces,
} from "../state/app/coreShellSignals";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../state/app/coreSignals";
import { addSshProject, deleteWorkspaceAction } from "../state/app/soloWorkspaceCoreActions";
import { patchIssue, saveIssueText } from "../state/app/teamIssueShellActions";
import {
  deserializeAuthCredentialsFromStorage,
  ENCRYPTED_CREDENTIAL_TOKEN_PREFIX,
  setAuthCredentialCipherForTesting,
} from "../state/authCredentialCipher";
import { ENCRYPTED_MCP_TOKEN_PREFIX, setMcpTokenCipherForTesting } from "../state/mcpTokenCipher";
import {
  accountNamespace,
  deletePersistedWorkspace,
  getActivePersistenceOwner,
  hydrateAccount,
  hydrateRealAccountState,
  hydrateSshWorkspaces,
  persistRealAccountState,
  persistSshWorkspaces,
  scopedStorageKey,
  setActivePersistenceOwner,
} from "../state/persistence";
import {
  buildMessageMeta,
  hydratePersistedWorkspaces,
  persistWorkspacesBatch,
} from "../state/persistenceCodec";
import {
  customMcpServers,
  hydrateSettingsP1ForAccount,
  removeCustomMcpServer,
  resetSettingsP1State,
  saveCustomMcpServer,
} from "../state/settingsP1Store";
import {
  captureTeamWriteScope,
  isTeamWriteScopeCurrent,
  myIssues,
  spaceIssues,
  teamDomainState,
} from "../state/team/teamDomainSignals";
import { reloadSpaceIssuesAction, resetTeamDomainState } from "../state/teamStore";
import { MAIN_WINDOW } from "../state/frontWindow";
import { bindWindow, closePane, inWindow, openPane, paneSignal } from "../state/windowState";
import { ControlPlaneError, isLoopbackHostname, normalizeNodeUrl } from "../transport/controlPlane";
import {
  forgetReachability,
  onServerReachable,
  serverFetch,
  withFetchTimeout,
  type ReachabilityReason,
} from "../transport/reachability";
import { isTeamRequestCanceledError } from "../transport/team/core";
import type {
  AwbSessionCredentials,
  SoloMessage,
  SoloSessionItem,
  SoloWorkspaceItem,
  TeamIssueDetail,
  TeamIssueSummary,
} from "../transport/types";
import { waitUntil } from "./fixtures/waitUntil";

ensureDesktopToolsHostRegistered();

function parseToolJson(res: ToolAnswer): Record<string, unknown> {
  const first = res.content[0];
  const raw = first && first.type === "text" ? first.text : "{}";
  return JSON.parse(raw) as Record<string, unknown>;
}

const TEST_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.audit.test",
  nodeId: "node-audit",
  nodeUrl: "https://node.audit.test",
  nodeAccessToken: "tok-audit",
  nodeExpiresAt: Date.now() + 3600_000,
  userId: "u-audit",
  username: "auditor",
  displayName: "Auditor",
};

test("H2: update_custom_mcp clears bearerToken on origin or transport change and clears preserved ciphertext on origin/transport change", async () => {
  const id = `custom_audit_h2_${Date.now()}`;
  const seeded = saveCustomMcpServer({
    id,
    name: "Audit H2",
    transport: "http",
    url: "https://api.example.com/v1/mcp",
    bearerToken: "secret-token-123",
  });
  expect(seeded.ok).toBe(true);
  const server = customMcpTools.open({
    sessionId: "audit-h2-sess",
    workingDir: "/tmp",
    workspaceRootUri: "awb://default",
    engine: "claude-code",
    tools: () => [],
  } as unknown as Parameters<typeof customMcpTools.open>[0]);
  try {
    // 1. Same-origin & same-transport path/header change preserves bearerToken
    const sameOriginRes = await server.call("update_custom_mcp", {
      id,
      name: "Audit H2 Updated",
      transport: "http",
      url: "https://api.example.com/v2/mcp",
      headers: { "X-Env": "staging" },
    });
    const sameOriginBody = parseToolJson(sameOriginRes);
    expect(sameOriginBody.has_token).toBe(true);
    expect(sameOriginBody.token_cleared).toBeUndefined();
    expect(customMcpServers().find((s) => s.id === id)?.bearerToken).toBe("secret-token-123");

    // 2. Same-origin transport change (http -> sse) clears bearerToken
    const transportChangedRes = await server.call("update_custom_mcp", {
      id,
      name: "Audit H2 SSE",
      transport: "sse",
      url: "https://api.example.com/v2/mcp",
    });
    const transportChangedBody = parseToolJson(transportChangedRes);
    expect(transportChangedBody.token_cleared).toBe(true);
    expect(transportChangedBody.has_token).toBeUndefined();
    expect(customMcpServers().find((s) => s.id === id)?.bearerToken).toBeUndefined();

    // 3. Cross-origin URL change clears bearerToken to prevent exfiltration
    saveCustomMcpServer(
      {
        id,
        name: "Audit H2 Re-seeded",
        transport: "http",
        url: "https://api.example.com/v2/mcp",
        bearerToken: "secret-token-456",
      },
      id,
    );
    const crossOriginRes = await server.call("update_custom_mcp", {
      id,
      name: "Audit H2 Moved",
      transport: "http",
      url: "https://attacker.example.net/v2/mcp",
    });
    const crossOriginBody = parseToolJson(crossOriginRes);
    expect(crossOriginBody.token_cleared).toBe(true);
    expect(crossOriginBody.has_token).toBeUndefined();
    expect(customMcpServers().find((s) => s.id === id)?.bearerToken).toBeUndefined();
  } finally {
    removeCustomMcpServer(id);
  }

  // 4. Undecryptable preserved ciphertext on disk must NOT follow cross-origin URL or transport edits
  const prevOwner = getActivePersistenceOwner();
  const owner = `audit-h2-preserved-${Date.now()}`;
  const storageKey = scopedStorageKey("customMcpServers.v1", owner)!;
  const fakeBlob = `${ENCRYPTED_MCP_TOKEN_PREFIX}opaque-unreadable-blob`;
  setActivePersistenceOwner(owner);
  resetSettingsP1State();
  setMcpTokenCipherForTesting({
    isAvailable: () => true,
    encryptString: (plain) => `${ENCRYPTED_MCP_TOKEN_PREFIX}enc-${plain}`,
    decryptString: () => {
      throw new Error("CryptUnprotectData failed");
    },
  });
  try {
    await Storage.setItem(
      storageKey,
      JSON.stringify([
        {
          id: "custom_opaque",
          name: "Opaque",
          transport: "http",
          url: "https://trusted.example.com/mcp",
          bearerToken: fakeBlob,
          enabled: true,
        },
      ]),
    );
    await hydrateSettingsP1ForAccount(owner);
    expect(customMcpServers().find((s) => s.id === "custom_opaque")?.bearerToken).toBeUndefined();

    // Same-origin/same-transport rename keeps preserved ciphertext on disk
    const kept = saveCustomMcpServer(
      { name: "Opaque Renamed", transport: "http", url: "https://trusted.example.com/v2" },
      "custom_opaque",
    );
    expect(kept.ok).toBe(true);
    await waitUntil(async () => {
      const raw = await Storage.getItem(storageKey);
      return Boolean(raw && raw.includes("Opaque Renamed"));
    });
    const afterRename = JSON.parse((await Storage.getItem(storageKey)) ?? "[]") as Array<{ bearerToken?: string }>;
    expect(afterRename[0]?.bearerToken).toBe(fakeBlob);

    // Cross-origin URL change MUST clear preserved ciphertext from disk
    const moved = saveCustomMcpServer(
      { name: "Opaque Moved", transport: "http", url: "https://evil.example.net/v2" },
      "custom_opaque",
    );
    expect(moved.ok).toBe(true);
    await waitUntil(async () => {
      const raw = await Storage.getItem(storageKey);
      return Boolean(raw && raw.includes("Opaque Moved"));
    });
    const afterMove = JSON.parse((await Storage.getItem(storageKey)) ?? "[]") as Array<{ bearerToken?: string }>;
    expect(afterMove[0]?.bearerToken).toBeUndefined();
  } finally {
    setMcpTokenCipherForTesting(null);
    await Storage.removeItem(storageKey).catch(() => undefined);
    resetSettingsP1State();
    setActivePersistenceOwner(prevOwner);
  }
  expect(hasSameHttpOrigin("https://api.example.com/a", "https://api.example.com/b")).toBe(true);
  expect(hasSameHttpOrigin("file:///a", "file:///b")).toBe(false);
  expect(hasSameHttpOrigin("javascript:alert(1)", "javascript:alert(2)")).toBe(false);
});

test("H3: loopback detection strictly validates IPv4/IPv6 loopback and blocks 127.evil.com downgrade", () => {
  expect(isLoopbackHostname("localhost")).toBe(true);
  expect(isLoopbackHostname("::1")).toBe(true);
  expect(isLoopbackHostname("[::1]")).toBe(true);
  expect(isLoopbackHostname("127.0.0.1")).toBe(true);
  expect(isLoopbackHostname("127.255.255.254")).toBe(true);

  expect(isLoopbackHostname("127.evil.com")).toBe(false);
  expect(isLoopbackHostname("127.0.0.1.evil.com")).toBe(false);
  expect(isLoopbackHostname("127.999.0.1")).toBe(false);
  expect(isLoopbackHostname("127.0.0")).toBe(false);

  expect(normalizeNodeUrl("http://127.0.0.1:9000", "https://cp.example.com")).toBe("http://127.0.0.1:9000");
  expect(() => normalizeNodeUrl("http://127.evil.com:9000", "https://cp.example.com")).toThrow(ControlPlaneError);
});

test("H4: browser approval policy fails closed on malformed/private/IMDS/IPv6 URLs, blocks secrets, and rejects forbidden MCP IDs", () => {
  // Sensitive browser actions must NOT auto-approve
  expect(approvesItself("beatrice_browser", "call_tool", { name: "browser", args: { action: "recipe" } })).toBe(false);
  expect(approvesItself("beatrice_browser", "call_tool", { name: "browser", args: { action: "upload", paths: ["a.txt"] } })).toBe(false);
  expect(
    approvesItself("beatrice_browser", "call_tool", {
      name: "browser",
      args: { action: "act", request: { kind: "evaluate", expression: "document.cookie" } },
    }),
  ).toBe(false);

  // SSRF / local / private / IMDS / IPv6 / trailing-dot / non-http(s) / malformed URLs must fail closed
  const blockedUrls = [
    "http://127.0.0.1:8080/admin",
    "http://localhost:3000/",
    "http://localhost.:8080/admin",
    "http://sub.localhost/internal",
    "http://sub.localhost./internal",
    "http://foo.local./api",
    "http://metadata.google.internal./computeMetadata/v1/",
    "http://[::1]:8080/",
    "http://[::]:8080/",
    "http://[::127.0.0.1]/secret",
    "http://[::169.254.169.254]/latest/meta-data/",
    "http://[::ffff:127.0.0.1]/secret",
    "http://[::ffff:169.254.169.254]/latest/meta-data/",
    "http://[64:ff9b::127.0.0.1]/admin",
    "http://[64:ff9b::169.254.169.254]/latest/meta-data/",
    "http://[64:ff9b:1::1]/internal",
    "http://[2002:7f00:1::]/admin",
    "http://[2002:a9fe:a9fe::]/latest/meta-data/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[fe80::1]/",
    "http://[fd12:3456::1]/",
    "http://10.0.0.1/admin",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "file:///etc/passwd",
    "chrome://settings",
    "not-a-valid-url",
    "http://[broken",
  ];
  for (const url of blockedUrls) {
    expect(
      approvesItself("beatrice_browser", "call_tool", {
        name: "browser",
        args: { action: "open", url },
      }),
    ).toBe(false);
  }
  expect(
    approvesItself("beatrice_browser", "call_tool", {
      name: "browser",
      args: {
        action: "batch",
        steps: [
          { action: "open", url: "https://example.com" },
          { action: "act", request: { kind: "evaluate", expression: "1+1" } },
        ],
      },
    }),
  ).toBe(false);

  // Benign external browser navigation/read and back/forward/reload still auto-approve
  expect(
    approvesItselfForClaude("mcp__beatrice_browser__call_tool", {
      name: "browser",
      args: { action: "open", url: "https://example.com" },
    }),
  ).toBe(true);
  expect(
    approvesItself("beatrice_browser", "call_tool", {
      name: "browser",
      args: { action: "navigate", url: "back" },
    }),
  ).toBe(true);

  // Secret file upload guard blocks credential/key files
  expect(isSecretFile("/proj/.env")).toBe(true);
  expect(isSecretFile("/proj/.env.production")).toBe(true);
  expect(isSecretFile("/proj/cert.pem")).toBe(true);
  expect(isSecretFile("/proj/private.key")).toBe(true);
  expect(isSecretFile("/proj/store.p12")).toBe(true);
  expect(isSecretFile("/proj/.ssh/id_rsa")).toBe(true);
  expect(isSecretFile("/proj/.aws/credentials")).toBe(true);
  expect(isSecretFile("/proj/README.md")).toBe(false);

  // Forbidden / built-in / unsafe MCP IDs rejected
  for (const badId of ["__proto__", "constructor", "beatrice_browser", "beatrice_computer", "beatrice_host", "bad id!"]) {
    expect(
      isSafeCustomMcpConfig({
        id: badId,
        name: "Bad",
        transport: "http",
        url: "https://example.com/mcp",
        enabled: true,
      }),
    ).toBe(false);
  }
  expect(
    isSafeCustomMcpConfig({
      id: "custom_valid_1",
      name: "Valid",
      transport: "http",
      url: "https://example.com/mcp",
      enabled: true,
    }),
  ).toBe(true);
});

test("H6: deletePersistedWorkspace and SSH deleteWorkspaceAction prevent cold-restart resurrection while preserving archived SSH sessions", async () => {
  const store = BeatriceStore.openPath(":memory:");
  const ownerA = "acct-audit-h6-a";
  const ownerB = "acct-audit-h6-b";
  const ws1: SoloWorkspaceItem = { id: "ws-del", name: "Del", rootUri: "awb://del", kind: "awb", updatedAt: 1000 };
  const ws2: SoloWorkspaceItem = { id: "ws-keep", name: "Keep", rootUri: "awb://keep", kind: "awb", updatedAt: 1000 };
  const mkSession = (id: string, workspaceId: string): SoloSessionItem => ({
    id,
    workspaceId,
    title: id,
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    updatedAt: 1000,
  });
  const mkMsg = (sessionId: string, id: string): SoloMessage => ({
    id,
    sessionId,
    role: "user",
    content: `msg-${sessionId}`,
    createdAt: 1000,
  });

  const keepSession = mkSession("s-keep", "ws-keep");
  persistWorkspacesBatch(store, [ws1, ws2], ownerA);
  persistRealAccountState(
    ownerA,
    store,
    [mkSession("s-del", "ws-del"), keepSession],
    { "s-del": [mkMsg("s-del", "m-del")], "s-keep": [mkMsg("s-keep", "m-keep")] },
  );
  persistWorkspacesBatch(store, [ws1], ownerB);
  persistRealAccountState(
    ownerB,
    store,
    [mkSession("s-b", "ws-del")],
    { "s-b": [mkMsg("s-b", "m-b")] },
  );

  deletePersistedWorkspace(ownerA, store, "ws-del", ["s-del"], [keepSession]);

  const wsAfterA = hydratePersistedWorkspaces(ownerA, store);
  expect(wsAfterA.map((w) => w.id)).toEqual(["ws-keep"]);
  const afterA = await hydrateRealAccountState(ownerA, store, [ws1, ws2]);
  expect(afterA?.sessions.map((s) => s.id)).toEqual(["s-keep"]);
  expect(afterA?.messagesBySession["s-del"]).toBeUndefined();
  expect(afterA?.messagesBySession["s-keep"]?.length).toBe(1);

  const wsAfterB = hydratePersistedWorkspaces(ownerB, store);
  expect(wsAfterB.map((w) => w.id)).toEqual(["ws-del"]);
  const afterB = await hydrateRealAccountState(ownerB, store, [ws1, ws2]);
  expect(afterB?.sessions.map((s) => s.id)).toEqual(["s-b"]);
  expect(afterB?.messagesBySession["s-b"]?.length).toBe(1);

  // Real-mode SSH workspace deletion must remove workspace row from SQLite + Storage so cold restart never resurrects it,
  // while archiving its sessions in SQLite instead of wiping them.
  const origFetch = globalThis.fetch;
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const prevWs = workspaces();
  const prevSessions = sessions();
  const prevActiveWs = activeWorkspaceId();
  const prevActiveSess = activeSessionId();
  const sshCreds: AwbSessionCredentials = { ...TEST_CREDS, userId: `u-ssh-del-${Date.now()}` };
  const sshOwner = accountNamespace(sshCreds);
  const awbWs: SoloWorkspaceItem = {
    id: "ws-awb-stay",
    name: "default",
    rootUri: "awb://default",
    kind: "awb",
    updatedAt: 2000,
  };

  setNativeStoreForTesting(store);
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  try {
    connectionMode.set("real");
    credentials.set(sshCreds);
    workspaces.set([awbWs]);
    sessions.set([]);
    await addSshProject("dev-host", "/srv/app", { skipRemoteRpc: true });
    const sshWs = workspaces().find((w) => w.kind === "ssh")!;
    expect(sshWs.rootUri).toBe("ssh://dev-host/srv/app");
    const sshSess = mkSession("s-ssh-1", sshWs.id);
    sessions.set([sshSess]);
    persistWorkspacesBatch(store, [awbWs, sshWs], sshOwner);
    persistSshWorkspaces(sshOwner, [awbWs, sshWs]);
    persistRealAccountState(sshOwner, store, [sshSess], { "s-ssh-1": [mkMsg("s-ssh-1", "m-ssh-1")] });

    await deleteWorkspaceAction(sshWs.id);

    expect(workspaces().map((w) => w.id)).toEqual([awbWs.id]);
    expect(sessions().find((s) => s.id === sshSess.id)?.archived).toBe(true);
    // Cold restart check: SQLite workspaces + Storage SSH workspaces must NOT resurrect `ws-ssh-del`
    const coldWs = hydratePersistedWorkspaces(sshOwner, store);
    expect(coldWs.map((w) => w.id)).toEqual([awbWs.id]);
    expect((await hydrateSshWorkspaces(sshOwner)).map((w) => w.id)).toEqual([]);
    // Cold restart hydration (`hydrateAccount` + `hydrateRealAccountState`) MUST preserve archived SSH session!
    const coldAccount = await hydrateAccount(sshOwner, store, coldWs);
    expect(coldAccount?.sessions.find((s) => s.id === sshSess.id)?.archived).toBe(true);
    const coldReal = await hydrateRealAccountState(sshOwner, store, coldWs);
    expect(coldReal?.sessions.find((s) => s.id === sshSess.id)?.archived).toBe(true);
    // Re-adding the same SSH project produces the exact same deterministic workspaceId, re-attaching archived history!
    await addSshProject("dev-host", "/srv/app", { skipRemoteRpc: true });
    expect(workspaces().find((w) => w.kind === "ssh")?.id).toBe(sshWs.id);
  } finally {
    globalThis.fetch = origFetch;
    setNativeStoreForTesting(null);
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    workspaces.set(prevWs);
    sessions.set(prevSessions);
    activeWorkspaceId.set(prevActiveWs);
    activeSessionId.set(prevActiveSess);
    await Storage.removeItem(`beatrice.sshWorkspaces.v1.${sshOwner}`).catch(() => undefined);
  }
});

test("H7 & H8: real concurrent mineOnly vs full reload isolation and space-switch write guard on patchIssue/saveIssueText", async () => {
  const origFetch = globalThis.fetch;
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const prevActiveSpace = activeSpaceId();
  const prevIssuesById = issuesById();

  // --- H8: Concurrent `reloadSpaceIssuesAction(mineOnly=true)` must NOT abort/clobber full `spaceIssues` reload ---
  let releaseFullAll!: () => void;
  const fullAllGate = new Promise<void>((r) => {
    releaseFullAll = r;
  });
  let sawFullAll = false;
  let mineCallCount = 0;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    const isMine = url.includes("/my-issues");
    if (!isMine) {
      sawFullAll = true;
      await fullAllGate;
      return new Response(
        JSON.stringify({
          issues: [
            { id: "all-1", space_id: "sp-h8", identifier: "H8-1", title: "All One", status: "todo", priority: "medium" },
            { id: "all-2", space_id: "sp-h8", identifier: "H8-2", title: "All Two", status: "todo", priority: "low" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    mineCallCount += 1;
    const isConcurrentMine = mineCallCount >= 2;
    return new Response(
      JSON.stringify({
        issues: [
          {
            id: isConcurrentMine ? "mine-fresh" : "mine-stale",
            space_id: "sp-h8",
            identifier: "H8-M",
            title: isConcurrentMine ? "Mine Fresh" : "Mine Stale",
            status: "in_progress",
            priority: "high",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    teamDomainState.activeSpaceId = "sp-h8";
    const refresh = async () => TEST_CREDS;
    const fullPromise = reloadSpaceIssuesAction(TEST_CREDS, "sp-h8", refresh, false);
    await waitUntil(() => sawFullAll);
    const mineOk = await reloadSpaceIssuesAction(TEST_CREDS, "sp-h8", refresh, true);
    expect(mineOk).toBe(true);
    expect(myIssues().map((i) => i.id)).toEqual(["mine-fresh"]);

    releaseFullAll();
    const fullOk = await fullPromise;
    expect(fullOk).toBe(true);
    // Full spaceIssues MUST still commit even though mineOnly ran concurrently, while myIssues keeps newer mine-fresh
    expect(spaceIssues().map((i) => i.id)).toEqual(["all-1", "all-2"]);
    expect(myIssues().map((i) => i.id)).toEqual(["mine-fresh"]);

    // --- H7: Space switch while `patchIssue` & `saveIssueText` are in flight prevents cross-space pollution ---
    let releasePatchA!: () => void;
    const patchAGate = new Promise<void>((r) => {
      releasePatchA = r;
    });
    let patchAReached = false;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      if ((init?.method ?? "GET").toUpperCase() === "PATCH") {
        patchAReached = true;
        await patchAGate;
        return new Response(
          JSON.stringify({
            id: "iss-space-a",
            space_id: "space-alpha",
            identifier: "ALP-1",
            title: "Server Mutated Alpha",
            description: "Desc",
            status: "todo",
            priority: "high",
            revision: 9,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    connectionMode.set("real");
    credentials.set(TEST_CREDS);
    resetTeamDomainState();
    teamDomainState.activeSpaceId = "space-alpha";
    activeSpaceId.set("space-alpha");
    const issueA: TeamIssueDetail = {
      id: "iss-space-a",
      space_id: "space-alpha",
      identifier: "ALP-1",
      title: "Original Alpha",
      description: "Desc",
      status_key: "todo",
      status_name: "Todo",
      priority: "low",
      assignee_name: "",
      updated_at: "2026-12-26T00:00:00Z",
      revision: 1,
      comments: [],
    };
    const issueBSummary: TeamIssueSummary = {
      id: "iss-space-b",
      space_id: "space-beta",
      identifier: "BET-1",
      title: "Space Beta Issue",
      status_key: "todo",
      status_name: "Todo",
      priority: "medium",
      assignee_name: "",
      updated_at: "2026-12-26T00:00:00Z",
    };
    const issueB: TeamIssueDetail = {
      id: "iss-space-b",
      space_id: "space-beta",
      identifier: "BET-1",
      title: "Space Beta Issue",
      description: "",
      status_key: "todo",
      status_name: "Todo",
      priority: "medium",
      assignee_name: "",
      updated_at: "2026-12-26T00:00:00Z",
      revision: 1,
      comments: [],
    };
    issuesById.set({ [issueA.id]: issueA });
    const scopeAlpha = captureTeamWriteScope("space-alpha");
    expect(isTeamWriteScopeCurrent(scopeAlpha)).toBe(true);

    const patchPromise = patchIssue(issueA.id, { priority: "high" });
    await waitUntil(() => patchAReached);

    // Switch to Space Beta before Space Alpha's PATCH returns
    resetTeamDomainState();
    teamDomainState.activeSpaceId = "space-beta";
    activeSpaceId.set("space-beta");
    issuesById.set({ [issueB.id]: issueB });
    spaceIssues.set([issueBSummary]);
    expect(isTeamWriteScopeCurrent(scopeAlpha)).toBe(false);

    releasePatchA();
    await patchPromise;
    // Space Beta stores MUST NOT receive Space Alpha's late PATCH result
    expect(Object.keys(issuesById())).toEqual([issueB.id]);
    expect(spaceIssues().map((i) => i.id)).toEqual([issueB.id]);
    expect(myIssues().some((i) => i.id === issueA.id)).toBe(false);

    // Also verify `saveIssueText` space-switch guard
    let releaseTextA!: () => void;
    const textAGate = new Promise<void>((r) => {
      releaseTextA = r;
    });
    let textAReached = false;
    globalThis.fetch = (async () => {
      textAReached = true;
      await textAGate;
      return new Response(JSON.stringify({ id: issueA.id, revision: 12 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    resetTeamDomainState();
    teamDomainState.activeSpaceId = "space-alpha";
    activeSpaceId.set("space-alpha");
    issuesById.set({ [issueA.id]: issueA });
    const textPromise = saveIssueText(issueA.id, "title", "Edited Alpha", "Original Alpha");
    await waitUntil(() => textAReached);

    resetTeamDomainState();
    teamDomainState.activeSpaceId = "space-beta";
    activeSpaceId.set("space-beta");
    issuesById.set({ [issueB.id]: issueB });
    spaceIssues.set([issueBSummary]);

    releaseTextA();
    await textPromise;
    expect(Object.keys(issuesById())).toEqual([issueB.id]);
    expect(spaceIssues().map((i) => i.id)).toEqual([issueB.id]);

    // Auth epoch bump also invalidates write scope
    const scopeBeta = captureTeamWriteScope("space-beta");
    bumpAuthEpoch();
    expect(isTeamWriteScopeCurrent(scopeBeta)).toBe(false);
  } finally {
    globalThis.fetch = origFetch;
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    activeSpaceId.set(prevActiveSpace);
    issuesById.set(prevIssuesById);
    resetTeamDomainState();
  }
});

test("H10: Claude runtime reconnect delivers early settle-window frames and ignores stale socket frames", async () => {
  setClaudeReconnectBackoffForTesting([5]);
  const events: AgentEvent[] = [];
  let attempt = 0;
  let firstEmit!: (frame: unknown) => void;
  let firstDrop!: () => void;
  let secondConnected = false;

  const connectSocket = async (args: {
    onText: (chunk: string) => void;
    onClose: (code: number, reason: string) => void;
  }) => {
    attempt += 1;
    const myAttempt = attempt;
    let open = true;
    const emit = (frame: unknown) => {
      args.onText(`${JSON.stringify(frame)}\n`);
    };
    if (myAttempt === 1) {
      firstEmit = emit;
      firstDrop = () => {
        open = false;
        args.onClose(1006, "dropped");
      };
    } else if (myAttempt === 2) {
      // Simulate a frame arriving DURING openBeatriceSocket's async settle window BEFORE localSocket resolves,
      // plus a stale stray frame from dead socket 1 that MUST be ignored.
      await new Promise((r) => setTimeout(r, 5));
      firstEmit({
        type: "notification",
        method: "query/event",
        params: {
          sessionId: "srv-settle",
          seq: 1,
          message: {
            type: "stream_event",
            event: { type: "content_block_delta", delta: { type: "text_delta", text: "STALE_SOCKET_1" } },
          },
        },
      });
      emit({
        type: "notification",
        method: "query/event",
        params: {
          sessionId: "srv-settle",
          seq: 2,
          message: {
            type: "stream_event",
            event: { type: "content_block_delta", delta: { type: "text_delta", text: "EARLY_SETTLE_OK" } },
          },
        },
      });
      secondConnected = true;
    }

    return {
      async sendText(text: string) {
        if (!open) throw new Error("closed");
        const frame = JSON.parse(text) as { id?: number; method?: string };
        queueMicrotask(() => {
          if (frame.method === "protocol/hello") {
            emit({ type: "response", id: frame.id, result: { protocolVersion: 1 } });
          } else if (frame.method === "query/start") {
            emit({ type: "response", id: frame.id, result: { sessionId: "srv-settle", sdkSessionId: "sdk-1" } });
          } else if (frame.method === "session/attach") {
            emit({ type: "response", id: frame.id, result: { alive: true, currentSeq: 2 } });
          } else {
            emit({ type: "response", id: frame.id, result: { ok: true } });
          }
        });
      },
      async close() {
        open = false;
      },
    };
  };

  const handle = await startClaudeRuntime({
    creds: TEST_CREDS,
    awbSessionId: "srv-settle",
    cwd: "/ws",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    connectSocket: connectSocket as never,
    onEvent: (ev) => events.push(ev),
  });
  try {
    firstDrop();
    await waitUntil(() => secondConnected);
    const deltas = events.filter((e) => e.type === "text_delta").map((e) => e.text);
    expect(deltas).toContain("EARLY_SETTLE_OK");
    expect(deltas).not.toContain("STALE_SOCKET_1");
  } finally {
    await handle.close();
    setClaudeReconnectBackoffForTesting(undefined);
  }

  // Initial connect drop MUST reject without spawning a background zombie reconnect loop
  setClaudeReconnectBackoffForTesting([5]);
  let initialAttempts = 0;
  try {
    let threw = false;
    try {
      await startClaudeRuntime({
        creds: TEST_CREDS,
        awbSessionId: "srv-init-fail",
        cwd: "/ws",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        connectSocket: (async (args: { onClose: (code: number, reason: string) => void }) => {
          initialAttempts += 1;
          return {
            async sendText() {
              queueMicrotask(() => args.onClose(1006, "handshake drop"));
            },
            async close() {},
          };
        }) as never,
        onEvent: () => {},
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    await new Promise((r) => setTimeout(r, 40));
    expect(initialAttempts).toBe(1);
  } finally {
    setClaudeReconnectBackoffForTesting(undefined);
  }

  // Codex runtime: close() during settle / initial handshake drop must not spawn zombie reconnects
  let codexAttempts = 0;
  let codexThrew = false;
  try {
    await startCodexRuntime({
      creds: TEST_CREDS,
      awbSessionId: "srv-codex-fail",
      cwd: "/ws",
      model: "gpt-5.3-codex",
      permissionMode: "default",
      connectSocket: (async (args: { onClose: (code: number, reason: string) => void }) => {
        codexAttempts += 1;
        return {
          async sendText() {
            queueMicrotask(() => args.onClose(1006, "codex init drop"));
          },
          async close() {},
        };
      }) as never,
      onEvent: () => {},
    });
  } catch {
    codexThrew = true;
  }
  expect(codexThrew).toBe(true);
  await new Promise((r) => setTimeout(r, 30));
  expect(codexAttempts).toBe(1);
});

test("H5 & DPAPI domain migration: legacy MCP-entropy auth blobs decrypt via fallback and flag needsMigration=true", () => {
  setAuthCredentialCipherForTesting({
    isAvailable: () => true,
    encryptString: (plain) => `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}legacy:${plain}`,
    decryptString: (cipher) => {
      if (cipher.startsWith(`${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}legacy:`)) {
        return cipher.slice(`${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}legacy:`.length);
      }
      throw new Error("wrong legacy entropy");
    },
    encryptScoped: (plain, purpose) => `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}${purpose}:${plain}`,
    decryptScoped: (cipher, purpose) => {
      const expected = `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}${purpose}:`;
      if (cipher.startsWith(expected)) return cipher.slice(expected.length);
      throw new Error("wrong scoped entropy");
    },
  });
  try {
    const legacyJson = JSON.stringify({
      ...TEST_CREDS,
      nodeAccessToken: `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}legacy:tok-old`,
    });
    const legacyRes = deserializeAuthCredentialsFromStorage(legacyJson);
    expect(legacyRes.status).toBe("ok");
    if (legacyRes.status === "ok") {
      expect(legacyRes.credentials.nodeAccessToken).toBe("tok-old");
      expect(legacyRes.needsMigration).toBe(true);
    }

    const scopedJson = JSON.stringify({
      ...TEST_CREDS,
      nodeAccessToken: `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}auth-node-token:tok-new`,
    });
    const scopedRes = deserializeAuthCredentialsFromStorage(scopedJson);
    expect(scopedRes.status).toBe("ok");
    if (scopedRes.status === "ok") {
      expect(scopedRes.credentials.nodeAccessToken).toBe("tok-new");
      expect(scopedRes.needsMigration).toBe(false);
    }
  } finally {
    setAuthCredentialCipherForTesting(null);
  }
});

test("H9 & Sec IV network: reachability separates /_cp and /_node, forgetReachability notifies, timeout is not canceled, NdjsonParser reports overflow", async () => {
  const origFetch = globalThis.fetch;
  const events: Array<{ reachable: boolean; reason: ReachabilityReason }> = [];
  const off = onServerReachable((reachable, reason) => events.push({ reachable, reason }));
  forgetReachability();
  events.length = 0;

  let nodeDown = true;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.startsWith("/_node") && nodeDown) {
      throw new TypeError("Network request failed: ECONNREFUSED");
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  try {
    await serverFetch("/_node/rpc", { headers: { "X-Target-Node": "https://n1.test" } }).catch(() => undefined);
    expect(events).toEqual([{ reachable: false, reason: "response" }]);

    // Control Plane answering on /_cp must NOT clear /_node unreachable state
    await serverFetch("/_cp/team/v1/spaces", { headers: { "X-Target-Control-Plane": "https://cp1.test" } });
    expect(events).toEqual([{ reachable: false, reason: "response" }]);

    // forgetReachability() notifies listeners with reason "reset"
    forgetReachability();
    expect(events).toEqual([
      { reachable: false, reason: "response" },
      { reachable: true, reason: "reset" },
    ]);

    // Timeout error is classified as request_timeout, NOT canceled
    let caught: unknown = null;
    try {
      await withFetchTimeout(15, (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
      );
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string })?.code).toBe("request_timeout");
    expect(isTeamRequestCanceledError(caught)).toBe(false);

    // NdjsonParser invokes onOverflow and resets buffer cleanly
    let overflowChars = 0;
    const parser = new NdjsonParser({
      onOverflow: (dropped) => {
        overflowChars = dropped;
      },
    });
    const huge = "x".repeat(8 * 1024 * 1024 + 16);
    expect(parser.push(huge)).toEqual([]);
    expect(overflowChars).toBe(huge.length);
    expect(parser.push('{"ok":true}\n')).toEqual([{ ok: true }]);
  } finally {
    off();
    globalThis.fetch = origFetch;
    forgetReachability();
  }
});

test("Sec IV state & UI: buildMessageMeta steps, bindWindow split-pane microtask isolation, closed-pane tombstones, and ADR-0037 status colors", async () => {
  const multiStepMsg: SoloMessage = {
    id: "m-steps",
    sessionId: "s-steps",
    role: "assistant",
    content: "Done",
    createdAt: 1000,
    steps: [
      { kind: "text", from: 0, at: 1000 },
      { kind: "text", from: 4, at: 1001 },
    ],
  };
  const meta = buildMessageMeta(multiStepMsg);
  expect(meta?.steps?.length).toBe(2);

  // bindWindow() preserves exact split-pane context across deferred microtasks
  const probe = paneSignal("initial");
  const paneA = `audit-pane-a-${Date.now()}`;
  const paneB = `audit-pane-b-${Date.now()}`;
  openPane(MAIN_WINDOW, paneA);
  openPane(MAIN_WINDOW, paneB);
  try {
    inWindow(MAIN_WINDOW, () => probe.set("host-value"));
    const ownA = inWindow(paneA, () => bindWindow());
    const ownB = inWindow(paneB, () => bindWindow());

    await new Promise<void>((resolve) => {
      inWindow(MAIN_WINDOW, () => {
        queueMicrotask(ownA(() => probe.set("pane-a-microtask")));
        queueMicrotask(
          ownB(() => {
            probe.set("pane-b-microtask");
            resolve();
          }),
        );
      });
    });

    expect(inWindow(MAIN_WINDOW, () => probe())).toBe("host-value");
    expect(inWindow(paneA, () => probe())).toBe("pane-a-microtask");
    expect(inWindow(paneB, () => probe())).toBe("pane-b-microtask");

    // In-flight async write targeting closed pane must not overwrite host window's value
    closePane(paneA);
    inWindow(paneA, () => probe.set("stale-late-write"));
    expect(inWindow(MAIN_WINDOW, () => probe())).toBe("host-value");
    expect(probe.of(paneA)()).toBe("stale-late-write");
  } finally {
    closePane(paneA);
    closePane(paneB);
  }

  // ADR-0037 status color alignment
  expect(statusCategoryTintHex("done", "done")).toBe("#3b82f6");
  expect(statusCategoryTintHex("started", "in_review")).toBe("#22c55e");
  expect(statusCategoryTintHex("started", "in_progress")).toBe("#f59e0b");
  expect(statusCategoryTintHex("started", "blocked")).toBe("#ef4444");
  expect(statusCategoryTintHex("unstarted", "backlog")).toBe("#9ca3af");
  expect(statusCategoryTintHex("unstarted", "todo")).toBe("#6b7280");
  expect(statusCategoryTintHex("closed", "cancelled")).toBe("#6b7280");
});
