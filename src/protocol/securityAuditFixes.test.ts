import { expect, test } from "nsh/test";
import { BeatriceStore, Protocol } from "beatrice-native";
import { NdjsonParser } from "../agent/types";
import { decodeNotificationTarget, encodeNotificationTarget } from "../app/notificationsController";
import { isSafeUpdateDownloadUrl } from "../app/updaterModel";
import { boundsFillWorkArea, fitRestoreSize } from "../app/windowStateModel";
import {
  hasPendingConfirm,
  requestConfirm,
  resolveActiveConfirm,
} from "../components/ui/ConfirmDialog";
import { dismissToast, isToastStackPaused, showToast } from "../components/ui/ToastProvider";
import { sanitizeBrowserWebViewUrl } from "../features/right-sidebar/WebViewTab";
import { isValidProjectFileName } from "../features/team/orgPagesModel";
import {
  assertSafeRelativePath,
  joinStrictAwbRelPath,
  joinStrictPosixPath,
} from "./awbProfile";
import { applyUiPreference } from "../state/app/coreSignals";
import { resetDiagnosticsAccountState, sanitizeLogText } from "../state/diagnosticsStore";
import {
  sanitizeEngineOverrides,
  sanitizeProviderMemory,
  sanitizeSessionFavoriteAnchors,
} from "../state/modelPrefsStore";
import {
  hydrateRealAccountState,
  persistRealAccountState,
} from "../state/persistence";
import {
  saveCustomMcpServer,
  parseStdioCommandLine,
  resetSettingsP1State,
} from "../state/settingsP1Store";
import { BUILTIN_THEMES, mergeCustomTheme } from "../theme/generated-themes";
import {
  applyThemeById,
  followSystemColorScheme,
  followSystemTheme,
} from "../theme/themeStore";
import {
  assertSameAuthAccount,
  normalizeNodeUrl,
} from "../transport/controlPlane";
import { nodeRpc } from "../transport/nodeClient";
import {
  execWorkspaceGit,
  savepointList,
  worktreeDetect,
} from "../transport/nodeM3/gitSavepointApi";
import { fetchSubscriptionUsageWindows } from "../transport/nodeM3/skillsPluginsApi";
import { createSseParser, teamRequest } from "../transport/team/core";
import {
  buildIssuePatchWireBody,
  createIssueWakeup,
  createSpaceIssue,
} from "../transport/team/issuesApi";
import { addProjectMember } from "../transport/team/orgApi";
import { fetchSpaceUsageOverview } from "../transport/team/spacesApi";
import type { AwbSessionCredentials, SoloMessage, SoloSessionItem } from "../transport/types";

function makeCreds(overrides: Partial<AwbSessionCredentials> = {}): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.example.com",
    nodeId: "node-1",
    nodeUrl: "https://node.example.com",
    nodeAccessToken: "node-tok-a",
    nodeExpiresAt: Date.now() + 3_600_000,
    userId: "user-a",
    username: "alice",
    displayName: "Alice",
    ...overrides,
  };
}

function makeMockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { restore: () => void; calls: Array<{ url: string; init?: RequestInit }> } {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return await handler(url, init);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test("Critical #1: SQLite v2 store isolates colliding session IDs across account owners", async () => {
  const store = BeatriceStore.openPath(":memory:");
  const ownerA = "https://cp.example.com::user-a";
  const ownerB = "https://cp.example.com::user-b";
  const wsA = [{ id: "ws-a", name: "ws-a", kind: "awb" as const, rootUri: "awb://ws-a", updatedAt: 1000 }];
  const wsB = [{ id: "ws-b", name: "ws-b", kind: "awb" as const, rootUri: "awb://ws-b", updatedAt: 2000 }];

  const sessA: SoloSessionItem = {
    id: "sess-shared-1",
    workspaceId: "ws-a",
    title: "Alice Private Session",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    updatedAt: 1000,
  };
  const sessB: SoloSessionItem = {
    id: "sess-shared-1",
    workspaceId: "ws-b",
    title: "Bob Private Session",
    engine: "codex",
    model: "gpt-5.4",
    permissionMode: "default",
    updatedAt: 2000,
  };
  const msgA: SoloMessage = {
    id: "m-1",
    sessionId: "sess-shared-1",
    role: "user",
    content: "Alice secret prompt",
    createdAt: 1001,
  };
  const msgB: SoloMessage = {
    id: "m-1",
    sessionId: "sess-shared-1",
    role: "user",
    content: "Bob secret prompt",
    createdAt: 2001,
  };

  persistRealAccountState(ownerA, store, [sessA], { "sess-shared-1": [msgA] });
  persistRealAccountState(ownerB, store, [sessB], { "sess-shared-1": [msgB] });

  const hydratedA = await hydrateRealAccountState(ownerA, store, wsA);
  const hydratedB = await hydrateRealAccountState(ownerB, store, wsB);

  expect(hydratedA).not.toBeNull();
  expect(hydratedA!.sessions.length).toBe(1);
  expect(hydratedA!.sessions[0].title).toBe("Alice Private Session");
  expect(hydratedA!.messagesBySession["sess-shared-1"]?.[0]?.content).toBe("Alice secret prompt");

  expect(hydratedB).not.toBeNull();
  expect(hydratedB!.sessions.length).toBe(1);
  expect(hydratedB!.sessions[0].title).toBe("Bob Private Session");
  expect(hydratedB!.messagesBySession["sess-shared-1"]?.[0]?.content).toBe("Bob secret prompt");

  // Deleting ownerA's colliding session must not delete ownerB's session
  store.deleteSessionForOwner(ownerA, "sess-shared-1");
  const afterDeleteA = await hydrateRealAccountState(ownerA, store, wsA);
  const afterDeleteB = await hydrateRealAccountState(ownerB, store, wsB);
  expect(afterDeleteA?.sessions.length ?? 0).toBe(0);
  expect(afterDeleteB).not.toBeNull();
  expect(afterDeleteB!.sessions.length).toBe(1);
  expect(afterDeleteB!.messagesBySession["sess-shared-1"]?.[0]?.content).toBe("Bob secret prompt");
});

test("Critical #2: normalizeNodeUrl blocks HTTPS->HTTP downgrade & 401 replay aborts on account switch", async () => {
  expect(() =>
    normalizeNodeUrl("http://evil-node.example.com", "https://cp.example.com"),
  ).toThrow();
  expect(normalizeNodeUrl("http://127.0.0.1:8765/", "https://cp.example.com")).toBe(
    "http://127.0.0.1:8765",
  );
  expect(normalizeNodeUrl("https://node.example.com/", "https://cp.example.com")).toBe(
    "https://node.example.com",
  );

  const credsA = makeCreds({ userId: "user-a" });
  const credsB = makeCreds({ userId: "user-b", nodeAccessToken: "node-tok-b" });
  expect(() => assertSameAuthAccount(credsA, credsB)).toThrow();

  // Team REST 401 must NOT replay with Account B's token
  const mockTeam = makeMockFetch(
    () => new Response(JSON.stringify({ detail: "expired" }), { status: 401 }),
  );
  try {
    let threw = false;
    try {
      await teamRequest(credsA, "GET", "/team/v1/spaces", undefined, async () => credsB);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(mockTeam.calls.length).toBe(1);
  } finally {
    mockTeam.restore();
  }

  // Node RPC 401 must NOT replay with Account B's token
  const mockNode = makeMockFetch(
    () => new Response(JSON.stringify({ error: { message: "unauthorized" } }), { status: 401 }),
  );
  try {
    let threw = false;
    try {
      await nodeRpc(credsA, "whoami", {}, async () => credsB);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(mockNode.calls.length).toBe(1);
  } finally {
    mockNode.restore();
  }
});

test("H-02/H-03/H-04/H-05/H-09/H-10: URL schemes, path traversal, MCP parser, log redaction, notifications", () => {
  expect(sanitizeBrowserWebViewUrl("https://example.com/a")).toBe("https://example.com/a");
  expect(sanitizeBrowserWebViewUrl("about:blank")).toBe("about:blank");
  expect(sanitizeBrowserWebViewUrl("file:///etc/passwd")).toBe("about:blank");
  expect(sanitizeBrowserWebViewUrl("javascript:alert(1)")).toBe("about:blank");
  expect(sanitizeBrowserWebViewUrl("data:text/html,<h1>x</h1>")).toBe("about:blank");

  expect(isSafeUpdateDownloadUrl("https://releases.example.com/app.dmg")).toBe(true);
  expect(isSafeUpdateDownloadUrl("http://127.0.0.1:9000/app.dmg")).toBe(false);
  expect(isSafeUpdateDownloadUrl("http://insecure.example.com/app.dmg")).toBe(false);
  expect(isSafeUpdateDownloadUrl("file:///tmp/evil.dmg")).toBe(false);
  expect(isSafeUpdateDownloadUrl("javascript:alert(1)")).toBe(false);

  expect(() => assertSafeRelativePath("../secret")).toThrow();
  expect(() => assertSafeRelativePath("a/../../b")).toThrow();
  expect(() => assertSafeRelativePath("a\x00b")).toThrow();
  expect(() => assertSafeRelativePath("C:\\Windows\\System32")).toThrow();
  expect(() => assertSafeRelativePath("C:/Windows/System32")).toThrow();
  expect(assertSafeRelativePath("/etc/passwd")).toBe("etc/passwd");
  expect(joinStrictPosixPath("/srv/app", "/etc/passwd")).toBe("/srv/app/etc/passwd");
  expect(assertSafeRelativePath("src/index.ts")).toBe("src/index.ts");
  expect(joinStrictPosixPath("/srv/app", "src/main.ts")).toBe("/srv/app/src/main.ts");
  expect(() => joinStrictPosixPath("/srv/app", "../etc/shadow")).toThrow();
  expect(joinStrictAwbRelPath("subdir", "file.txt")).toBe("subdir/file.txt");

  expect(isValidProjectFileName("docs")).toBe(true);
  expect(isValidProjectFileName(".")).toBe(false);
  expect(isValidProjectFileName("..")).toBe(false);
  expect(isValidProjectFileName("a/b")).toBe(false);
  expect(isValidProjectFileName("a\\b")).toBe(false);
  expect(isValidProjectFileName("bad\nname")).toBe(false);

  // H-09: stdio argv parser & safe MCP config rejection
  resetSettingsP1State();
  const parsed = parseStdioCommandLine('npx -y "@modelcontextprotocol/server-fs" "/tmp/my dir"');
  expect(parsed.command).toBe("npx");
  expect(parsed.args).toEqual(["-y", "@modelcontextprotocol/server-fs", "/tmp/my dir"]);
  const badUrlRes = saveCustomMcpServer({
    name: "bad-url",
    transport: "http",
    url: "file:///etc/passwd",
  });
  expect(badUrlRes.ok).toBe(false);
  resetSettingsP1State();

  // H-10: diagnostics secret redaction
  const redacted = sanitizeLogText(
    "Authorization: Basic dXNlcjpwYXNz Cookie: sid=abc123 accessToken=tok_999 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig1234567890 -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
  );
  expect(redacted.includes("dXNlcjpwYXNz")).toBe(false);
  expect(redacted.includes("sid=abc123")).toBe(false);
  expect(redacted.includes("tok_999")).toBe(false);
  expect(redacted.includes("eyJhbGciOiJIUzI1NiJ9")).toBe(false);
  expect(redacted.includes("BEGIN PRIVATE KEY")).toBe(false);
  resetDiagnosticsAccountState();

  // Notification target strict decoding
  const encoded = encodeNotificationTarget({
    kind: "team-inbox",
    spaceId: "sp-1",
    issueId: "iss-9",
    itemId: "item-1",
  });
  expect(decodeNotificationTarget(encoded)).toEqual({
    kind: "team-inbox",
    spaceId: "sp-1",
    issueId: "iss-9",
    itemId: "item-1",
  });
  expect(decodeNotificationTarget("unknown:123")).toBeNull();
  expect(decodeNotificationTarget("solo::done")).toBeNull();
  expect(decodeNotificationTarget("solo:s1:invalid-kind")).toBeNull();
});

test("Batch 2 wire contracts: issues, members, wakeups, usage overview, subscription windows, git worktree cwd & UTF-8", async () => {
  const creds = makeCreds();
  const captured: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const mock = makeMockFetch(async (url, init) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    captured.push({ url, method: init?.method ?? "GET", body });

    if (url.includes("/team/v1/spaces/sp-1/issues")) {
      return new Response(JSON.stringify({ id: "iss-2", parent_id: body?.parent_id, title: body?.title }), {
        status: 200,
      });
    }
    if (url.includes("/team/v1/projects/proj-1/members")) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.includes("/team/v1/issues/iss-2/wakeups")) {
      return new Response(JSON.stringify({ id: "wk-1", cron_expression: body?.cron_expression }), {
        status: 200,
      });
    }
    if (url.includes("/team/v1/spaces/sp-1/usage/overview")) {
      return new Response(
        JSON.stringify({
          daily: [{ day: "2026-12-16", runs: 5 }, { day: "2026-12-17", runs: 3 }],
          by_employee: [{ employee_id: "emp-1", employee_name: "Amadeus", runs: 8 }],
          failed_runs: [{ id: "r-fail-1" }],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/rpc") && body?.method === "claude_subscription_usage") {
      return new Response(
        JSON.stringify({
          result: {
            available: true,
            fiveHour: { utilization: 42, resetsAt: Date.UTC(2026, 11, 17, 18) / 1000 },
            sevenDay: { utilization: 15 },
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/rpc") && body?.method === "codex_subscription_usage") {
      return new Response(
        JSON.stringify({
          result: {
            available: true,
            rate_limit: {
              primary_window: { used_percent: 27, reset_at: "2026-12-17T18:00:00Z" },
              secondary_window: { used_percent: 9 },
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/rpc") && body?.method === "worktree_detect") {
      return new Response(JSON.stringify({ result: { gitInstalled: true, isGitRepo: true, isInsideWorktree: true } }), {
        status: 200,
      });
    }
    if (url.endsWith("/rpc") && body?.method === "savepoint_list") {
      return new Response(JSON.stringify({ result: { savepoints: [] } }), { status: 200 });
    }
    if (url.endsWith("/rpc") && body?.method === "git_exec") {
      // UTF-8 base64 of "中文分支/提交说明"
      const bytes = new TextEncoder().encode("中文分支/提交说明");
      let bin = "";
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      return new Response(
        JSON.stringify({ result: { exitCode: 0, stdoutBase64: btoa(bin), stderr: "" } }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });

  try {
    // 1. createSpaceIssue sends parent_id (not parent_issue_id)
    const created = await createSpaceIssue(creds, "sp-1", {
      title: "Child task",
      parent_issue_id: "iss-parent-1",
    });
    expect(created.parent_issue_id).toBe("iss-parent-1");
    expect(captured[0].body?.parent_id).toBe("iss-parent-1");
    expect(captured[0].body?.parent_issue_id).toBeUndefined();

    // 2. buildIssuePatchWireBody maps revision -> expected_revision & parent_issue_id -> parent_id
    const patchBody = buildIssuePatchWireBody({
      title: "Updated",
      parent_issue_id: "iss-parent-2",
      revision: 7,
      status_id: "ignored-status-id",
      meta: { k: "v" },
    });
    expect(patchBody.parent_id).toBe("iss-parent-2");
    expect(patchBody.expected_revision).toBe(7);
    expect(patchBody.parent_issue_id).toBeUndefined();
    expect(patchBody.revision).toBeUndefined();
    expect(patchBody.meta).toBeUndefined();

    // 3. addProjectMember sends { user_ids: [...] }
    await addProjectMember(creds, "proj-1", "usr-42");
    expect(captured[1].body).toEqual({ user_ids: ["usr-42"] });

    // 4. createIssueWakeup sends structured wakeup body
    await createIssueWakeup(creds, "iss-2", {
      employee_id: "emp-1",
      schedule: "0 9 * * *",
      instruction: "Daily check",
    });
    expect(captured[2].body).toEqual({
      employee_id: "emp-1",
      kind: "cron",
      mode: "continuous",
      cron_expression: "0 9 * * *",
      timezone: "UTC",
      instruction: "Daily check",
    });

    // 5. fetchSpaceUsageOverview parses real Control Plane usage shape
    const overview = await fetchSpaceUsageOverview(creds, "sp-1");
    expect(overview?.totalRuns).toBe(8);
    expect(overview?.completedRuns).toBe(7);
    expect(overview?.activeEmployees).toBe(1);
    expect(overview?.employeeActivity[0]?.employeeName).toBe("Amadeus");

    // 6. fetchSubscriptionUsageWindows parses Claude and Codex shapes
    const ccWin = await fetchSubscriptionUsageWindows(creds, "claude-code");
    const cxWin = await fetchSubscriptionUsageWindows(creds, "codex");
    expect(ccWin.length).toBe(2);
    expect(ccWin[0].utilization).toBe(42);
    expect(cxWin.length).toBe(2);
    expect(cxWin[0].utilization).toBe(27);

    // 7. gitSavepointApi forwards worktree `cwd` and decodes UTF-8 CJK git output
    const wtUri = "awb://my-repo/.beatrice-worktrees/feat-1";
    await worktreeDetect(creds, wtUri);
    await savepointList(creds, wtUri, "sess-1");
    const gitRes = await execWorkspaceGit(creds, wtUri, ["status"]);
    const wtDetectCall = captured.find((c) => c.body?.method === "worktree_detect");
    const spListCall = captured.find((c) => c.body?.method === "savepoint_list");
    const gitExecCall = captured.find((c) => c.body?.method === "git_exec");
    expect((wtDetectCall?.body?.params as Record<string, unknown>)?.cwd).toBe(".beatrice-worktrees/feat-1");
    expect((spListCall?.body?.params as Record<string, unknown>)?.cwd).toBe(".beatrice-worktrees/feat-1");
    expect((gitExecCall?.body?.params as Record<string, unknown>)?.cwd).toBe(".beatrice-worktrees/feat-1");
    expect(gitRes.stdout).toBe("中文分支/提交说明");
  } finally {
    mock.restore();
  }

  // 8. SSE parser handles CRLF frames
  const sseFrames: Array<{ type: string; data?: Record<string, unknown> }> = [];
  const read = createSseParser((frame) => sseFrames.push(frame));
  // The break between two lines comes in two pieces.
  read('event: issue.updated\r\ndata: {"type":"issue.updated","data":{"id":"i1"}}\r');
  read("\n\r\n: ping\n\n");
  expect(sseFrames.length).toBe(1);
  expect(sseFrames[0].type).toBe("issue.updated");
  expect(sseFrames[0].data?.id).toBe("i1");

  // 9. Strict term control frame parsing rejects arbitrary JSON
  expect(Protocol.parseTermControlFrame('{"type":"ready","pid":42}')).not.toBeNull();
  expect(Protocol.parseTermControlFrame('{"type":"unknown","foo":1}')).toBeNull();
});

test("Batch 3 fixes: window restore tolerance, custom theme validation, followSystem, Toast, Confirm queue, prototype guards & NdjsonParser cap", async () => {
  // M-05: fitRestoreSize never trips boundsFillWorkArea on next cold start
  const workArea = { x: 0, y: 0, width: 1440, height: 900 };
  const fittedW = fitRestoreSize(1440, workArea.width, 960);
  const fittedH = fitRestoreSize(900, workArea.height, 640);
  expect(boundsFillWorkArea({ x: 0, y: 0, width: fittedW, height: fittedH }, workArea)).toBe(false);

  // M-25: mergeCustomTheme rejects invalid types & prototype keys
  const base = BUILTIN_THEMES[0];
  expect(() => mergeCustomTheme(base, "null")).toThrow();
  expect(() => mergeCustomTheme(base, "[]")).toThrow();
  expect(() => mergeCustomTheme(base, '{"tokens":{"surface":123}}')).toThrow();
  expect(() => mergeCustomTheme(base, '{"colors":{"__proto__":"#ffffff"}}')).toThrow();
  expect(() => mergeCustomTheme(base, '{"tokens":{"accentBg":"url(javascript:alert(1))"}}')).toThrow();
  const validMerged = mergeCustomTheme(base, '{"name":"Amber","type":"dark","tokens":{"accentBg":"#d97706"}}');
  expect(validMerged.name).toBe("Amber");
  expect(validMerged.type).toBe("dark");
  expect(validMerged.tokens.accentBg).toBe("#d97706");

  // M-13: followSystemTheme reactivity & persisted "system" preference
  applyThemeById("cindy-dark");
  expect(followSystemTheme()).toBe(false);
  applyUiPreference("themeId", "system");
  expect(followSystemTheme()).toBe(true);
  followSystemColorScheme();
  expect(followSystemTheme()).toBe(true);

  // M-15: Toast stack pause resets when all toasts are dismissed
  const tid = showToast({ title: "Test toast", durationMs: 60_000 });
  dismissToast(tid);
  expect(isToastStackPaused()).toBe(false);

  // M-16: ConfirmDialog queues concurrent calls FIFO without dropping earlier callers
  const p1 = requestConfirm({ title: "Confirm #1" });
  const p2 = requestConfirm({ title: "Confirm #2" });
  expect(hasPendingConfirm()).toBe(true);
  resolveActiveConfirm(true);
  expect(await p1).toBe(true);
  expect(hasPendingConfirm()).toBe(true);
  resolveActiveConfirm(false);
  expect(await p2).toBe(false);
  expect(hasPendingConfirm()).toBe(false);

  // M-25: modelPrefs sanitizers strip prototype-polluting keys
  const protoPayload = JSON.parse('{"__proto__":{"agent":"codex"},"anthropic:sonnet":{"agent":"cc"}}');
  const cleanOverrides = sanitizeEngineOverrides(protoPayload);
  expect(Object.prototype.hasOwnProperty.call(cleanOverrides, "__proto__")).toBe(false);
  expect(cleanOverrides["anthropic:sonnet"]?.agent).toBe("cc");

  const memPayload = JSON.parse('{"__proto__":{"lastModel":"x"},"claude-code:anthropic":{"lastModel":"m1","effortByModel":{"__proto__":"high","m1":"high"},"fastByModel":{"__proto__":true,"m1":true}}}');
  const cleanMem = sanitizeProviderMemory(memPayload);
  expect(Object.prototype.hasOwnProperty.call(cleanMem, "__proto__")).toBe(false);
  expect(Object.prototype.hasOwnProperty.call(cleanMem["claude-code:anthropic"].effortByModel, "__proto__")).toBe(false);
  expect(cleanMem["claude-code:anthropic"].effortByModel.m1).toBe("high");

  const anchorPayload = JSON.parse('{"constructor":"fav-1","sess-1":"fav-2"}');
  const cleanAnchors = sanitizeSessionFavoriteAnchors(anchorPayload);
  expect(Object.prototype.hasOwnProperty.call(cleanAnchors, "constructor")).toBe(false);
  expect(cleanAnchors["sess-1"]).toBe("fav-2");

  // NdjsonParser enforces max buffer bound (8 MiB) and recovers cleanly
  const parser = new NdjsonParser();
  const huge = "x".repeat(8 * 1024 * 1024 + 10);
  expect(parser.push(huge)).toEqual([]);
  expect(parser.push('{"ok":true}\n')).toEqual([{ ok: true }]);
});
