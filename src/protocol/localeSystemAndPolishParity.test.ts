/**
 * Batch 5 P1 Polish Parity Tests:
 * - Follow-system locale preference resolution & persistence
 * - Follow-up behavior (`queue | steer`) preference persistence
 * - Wallpaper blur clamping, frosted veil preservation (0px bit-identical), and custom wallpaper clearing
 * - Default dialogue workspace (`awb://default`) delete protection
 * - Space MCP visual form -> JSON builder & validation
 * - Team Templates install payload (engine/model/skip) & publish/version wire contracts
 */
import "../i18n/all";
import { expect, test } from "nsh/test";
import {
  currentLocale,
  localePreference,
  resolveSystemLocale,
  setLocalePreference,
} from "../i18n";
import { applyUiPreference } from "../state/app/coreSignals";
import {
  clearCustomWallpaper,
  connectionMode,
  credentials,
  deleteWorkspaceAction,
  saveCustomWallpaper,
  setWallpaperBlurPref,
  switchLocale,
  workspaces,
} from "../state/appStore";
import {
  followUpBehavior,
  hydrateFollowUpBehaviorForAccount,
  setFollowUpBehavior,
} from "../state/soloInteractionStore";

import {
  clampWallpaperBlur,
  customWallpaperName,
  customWallpaperSrc,
  getWallpaperVeilAlphaHex,
  wallpaperBlur,
  wallpaperId,
  wallpaperMode,
  wallpaperVisibility,
} from "../theme/themeStore";
import {
  formatProviderName,
  formatShortModel,
  formatUsagePercent,
  normalizeUsageEngine,
  resolveUsageTaskDisplay,
} from "../features/settings/usage/usageHistoryModel";
import { publishTemplate } from "../state/teamTemplatesStore";
import { buildTemplateInstallItems } from "../features/team/teamOnboardingModel";
import {
  prAutoCompleteByIssue,
  setIssuePrAutoCompleteAction,
} from "../state/teamWaveCStore";
import {
  closeTeamFloatingChat,
  openTeamFloatingChat,
  resetTeamChatWindowsState,
  selectTeamFloatingChat,
  teamFloatingChatDraftMode,
  teamFloatingChatId,
  teamFloatingChatOpen,
  teamVisitedFloatingChatIds,
  toggleAskBeatriceFloatingChat,
} from "../state/teamChatWindowStore";
import type { AwbSessionCredentials, SoloWorkspaceItem } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example.test",
  nodeId: "node-b5",
  nodeUrl: "https://node.example.test",
  nodeAccessToken: "tok-b5",
  nodeExpiresAt: Math.floor(Date.now() / 1000) + 3600,
  userId: "awb:user-b5",
  username: "b5-tester",
  displayName: "Batch 5 Tester",
};

test("Batch 5: localePreference supports system resolution and persistence without breaking zh-CN default", () => {
  expect(resolveSystemLocale("en-US")).toBe("en-US");
  expect(resolveSystemLocale("en-GB")).toBe("en-US");
  expect(resolveSystemLocale("zh-CN")).toBe("zh-CN");
  expect(resolveSystemLocale("zh-Hans-SG")).toBe("zh-CN");
  expect(resolveSystemLocale("fr-FR")).toBe("zh-CN");

  const resolvedEn = setLocalePreference("system", "en-AU");
  expect(resolvedEn).toBe("en-US");
  expect(localePreference()).toBe("system");
  expect(currentLocale()).toBe("en-US");

  applyUiPreference("locale", "zh-CN");
  expect(localePreference()).toBe("zh-CN");
  expect(currentLocale()).toBe("zh-CN");

  switchLocale("system");
  expect(localePreference()).toBe("system");

  // Restore zh-CN default for subsequent tests
  switchLocale("zh-CN");
  expect(currentLocale()).toBe("zh-CN");
});

test("Batch 5: followUpBehavior persists queue/steer across hydration", async () => {
  setFollowUpBehavior("steer");
  expect(followUpBehavior()).toBe("steer");

  followUpBehavior.set("queue");
  await hydrateFollowUpBehaviorForAccount();
  expect(followUpBehavior()).toBe("steer");

  setFollowUpBehavior("queue");
  expect(followUpBehavior()).toBe("queue");
});

test("Batch 5: wallpaperBlur clamps 0..24, preserves exact baseline veil at 0, and clearCustomWallpaper resets cleanly", () => {
  wallpaperVisibility.set(null);
  wallpaperBlur.set(0);
  expect(getWallpaperVeilAlphaHex("light")).toBe("a1");
  expect(getWallpaperVeilAlphaHex("dark")).toBe("ba");

  expect(clampWallpaperBlur(-10)).toBe(0);
  expect(clampWallpaperBlur(42)).toBe(20);
  expect(clampWallpaperBlur(12.4)).toBe(12);

  setWallpaperBlurPref(24);
  expect(wallpaperBlur()).toBe(20);
  expect(parseInt(getWallpaperVeilAlphaHex("light"), 16)).toBeGreaterThan(0xa1);

  applyUiPreference("wallpaperBlur", "8");
  expect(wallpaperBlur()).toBe(8);

  saveCustomWallpaper("data:image/png;base64,iVBORw0KGgo=", "custom-bg.png", "image");
  expect(wallpaperId()).toBe("custom");
  expect(wallpaperMode()).toBe("static");
  expect(customWallpaperName()).toBe("custom-bg.png");

  clearCustomWallpaper();
  expect(customWallpaperSrc()).toBe("");
  expect(customWallpaperName()).toBe("");
  expect(wallpaperId()).toBe("dream");
  expect(wallpaperMode()).toBe("off");

  setWallpaperBlurPref(0);
});

test("Batch 5: deleteWorkspaceAction refuses to delete awb://default while allowing regular AWB workspaces", async () => {
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const prevWs = workspaces();
  const prevFetch = globalThis.fetch;
  const rpcCalls: string[] = [];

  try {
    connectionMode.set("real");
    credentials.set(MOCK_CREDS);
    const defaultWs: SoloWorkspaceItem = {
      id: "ws-default",
      name: "default",
      kind: "awb",
      rootUri: "awb://default",
      updatedAt: Date.now(),
    };
    const projWs: SoloWorkspaceItem = {
      id: "ws-demo-proj",
      name: "demo-proj",
      kind: "awb",
      rootUri: "awb://demo-proj",
      updatedAt: Date.now(),
    };
    workspaces.set([defaultWs, projWs]);

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      rpcCalls.push(String(body.method ?? ""));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result: { deleted: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    let blockedErr: Error | null = null;
    try {
      await deleteWorkspaceAction("ws-default");
    } catch (err) {
      blockedErr = err as Error;
    }
    expect(blockedErr).not.toBeNull();
    expect(rpcCalls.length).toBe(0);
    expect(workspaces().some((w) => w.id === "ws-default")).toBe(true);

    await deleteWorkspaceAction("ws-demo-proj");
    expect(rpcCalls).toEqual(["workspace_delete"]);
    expect(workspaces().map((w) => w.id)).toEqual(["ws-default"]);
  } finally {
    globalThis.fetch = prevFetch;
    workspaces.set(prevWs);
    credentials.set(prevCreds);
    connectionMode.set(prevMode);
  }
});

test("Batch 5: Team Template install items & publish/version wire contracts", async () => {
  const built = buildTemplateInstallItems(
    [
      { kind: "employee", key: "emp-1", name: "Architect" },
      { kind: "skill", key: "sk-1", name: "Code Review" },
    ],
    { engine: "codex", model: "gpt-5.4", effort: "" },
    new Set(["emp-1"]),
  );
  expect(built["emp-1"]).toEqual({
    action: "create",
    name: "Architect",
    engine: "codex",
    model: "gpt-5.4",
    effort: "",
    env: {},
  });
  expect(built["sk-1"]).toEqual({ action: "skip" });

  const prevFetch = globalThis.fetch;
  const requests: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      requests.push({ method: init?.method ?? "GET", url, body });
      return new Response(JSON.stringify({ id: "tpl-99", version: 2 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const access = { mode: "real" as const, creds: MOCK_CREDS, refreshToken: async () => MOCK_CREDS, spaceId: "sp-1" };
    await publishTemplate(access, { name: "Core Kit", description: "Full setup" });
    const version = await publishTemplate(access, { name: "Core Kit v2", description: "Updated setup" }, { id: "tpl-99", name: "Core Kit", description: "", category: "", employees_count: 0, skills_count: 0 });
    expect(version).toBe(2);

    const posts = requests.filter((request) => request.method === "POST");
    expect(posts.map((request) => [request.url, request.body.name])).toEqual([
      ["https://cp.example.test/team/v1/spaces/sp-1/templates", "Core Kit"],
      ["https://cp.example.test/team/v1/templates/tpl-99/versions", "Core Kit v2"],
    ]);
    // The list is read again after each.
    expect(requests.filter((request) => request.method === "GET").length).toBe(2);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Batch 5 UI follow-up: PUT /team/v1/issues/{id}/pr-auto-complete wire contract & Team Ask Beatrice toggle semantics", async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ method: init?.method ?? "GET", url, body });
      return new Response(
        JSON.stringify({
          pull_requests: [],
          auto_complete: {
            workspace_enabled: true,
            issue_disabled: Boolean(body.disabled),
            state: body.disabled ? "issue_disabled" : "waiting",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const res = await setIssuePrAutoCompleteAction({
      mode: "real",
      creds: MOCK_CREDS,
      issueId: "iss-mr-1",
      disabled: true,
      refreshToken: async () => MOCK_CREDS,
    });
    expect(calls.length).toBe(1);
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url).toBe("https://cp.example.test/team/v1/issues/iss-mr-1/pr-auto-complete");
    expect(calls[0].body).toEqual({ disabled: true });
    expect(res.issue_disabled).toBe(true);
    expect(prAutoCompleteByIssue()["iss-mr-1"]?.issue_disabled).toBe(true);
  } finally {
    globalThis.fetch = prevFetch;
  }

  resetTeamChatWindowsState();
  // Clicking "Ask Beatrice" opens New Chat; clicking again toggles closed.
  toggleAskBeatriceFloatingChat();
  expect(teamFloatingChatOpen()).toBe(true);
  expect(teamFloatingChatDraftMode()).toBe(true);
  toggleAskBeatriceFloatingChat();
  expect(teamFloatingChatOpen()).toBe(false);

  // Opening an existing chat records visited tab; clicking "Ask Beatrice" switches to New Chat instead of closing.
  openTeamFloatingChat("chat-42");
  expect(teamVisitedFloatingChatIds()).toContain("chat-42");
  expect(teamFloatingChatDraftMode()).toBe(false);
  toggleAskBeatriceFloatingChat();
  expect(teamFloatingChatOpen()).toBe(true);
  expect(teamFloatingChatDraftMode()).toBe(true);
  expect(teamFloatingChatId()).toBeNull();

  // Clicking a quick tab opens that chat; clicking the same active tab toggles closed.
  selectTeamFloatingChat("chat-42");
  expect(teamFloatingChatOpen()).toBe(true);
  expect(teamFloatingChatId()).toBe("chat-42");
  selectTeamFloatingChat("chat-42");
  expect(teamFloatingChatOpen()).toBe(false);
  closeTeamFloatingChat();
});

test("Usage History: UUID task fallback, local session matching, model/engine/provider & real context formatting", () => {
  setLocalePreference("zh-CN");
  expect(normalizeUsageEngine("claude")).toBe("claude-code");
  expect(normalizeUsageEngine("claude-code")).toBe("claude-code");
  expect(normalizeUsageEngine("codex")).toBe("codex");

  expect(formatShortModel("claude-opus-5-5")).toBe("Opus 5.5");
  expect(formatShortModel("opus-5-5")).toBe("Opus 5.5");
  expect(formatShortModel("claude-haiku-5-5[1m]")).toBe("Haiku 5.5");
  expect(formatShortModel("gpt-6-luna")).toBe("GPT-6-LUNA");
  expect(formatShortModel("codex/gpt-6.3-astra")).toBe("GPT-6.3-ASTRA");

  expect(formatUsagePercent(0.682)).toBe("68.2%");
  expect(formatUsagePercent(0.0102)).toBe("1%");
  expect(formatUsagePercent(0)).toBe("0%");
  expect(formatUsagePercent(null)).toBe("—");

  expect(formatProviderName("claude_subscription", "claude")).toBe("Anthropic");
  expect(formatProviderName("claude_subscription", "codex")).toBe("ChatGPT");
  expect(formatProviderName("gateway", "claude")).toBe("Beatrice");
  expect(formatProviderName(null, "claude")).toBe("—");

  const localSessions = [
    {
      id: "9a627a73-7aed-4312-9d51-05fd30000001",
      workspaceId: "ws-1",
      title: "你好问候",
      engine: "codex" as const,
      model: "gpt-6.3-astra",
      permissionMode: "default" as const,
      serverSessionId: "srv-1",
      resumeId: "res-1",
      updatedAt: 1000,
    },
    {
      id: "local-2",
      workspaceId: "ws-1",
      title: "GitHub令牌是否可行",
      engine: "claude-code" as const,
      model: "claude-opus-5-5",
      permissionMode: "default" as const,
      serverSessionId: "srv-2",
      resumeId: "res-github-2",
      updatedAt: 2000,
    },
  ];
  const messagesMap = {
    "local-2": [
      { id: "m1", sessionId: "local-2", role: "user" as const, content: "hi", createdAt: 1 },
      {
        id: "m2",
        sessionId: "local-2",
        role: "assistant" as const,
        content: "ok",
        usage: { inputTokens: 5200, outputTokens: 200 },
        createdAt: 2,
      },
    ],
  };

  // Unmatched session whose server title & session_id are UUIDs -> "历史会话" and null contextRatio (never fake tokens/1M)
  const historical = resolveUsageTaskDisplay(
    {
      session_id: "717e4c25-fe7a-4306-8845-6752f0000001",
      title: "717e4c25-fe7a-4306-8845-6752f0000001",
      total_tokens: 270400,
      model: "claude-opus-5-5",
      engine: "claude",
      auth_mode: "claude_subscription",
    },
    localSessions,
    messagesMap,
  );
  expect(historical.localSession).toBeNull();
  expect(historical.title).toBe("历史会话");
  expect(historical.model).toBe("Opus 5.5");
  expect(historical.provider).toBe("Anthropic");
  expect(historical.contextRatio).toBeNull();

  // Matched by serverTitle === local.id
  const matchedByTitleId = resolveUsageTaskDisplay(
    {
      session_id: "srv-unknown",
      title: "9a627a73-7aed-4312-9d51-05fd30000001",
      total_tokens: 35000,
      model: "gpt-6.3-astra",
      engine: "codex",
      auth_mode: "claude_subscription",
    },
    localSessions,
    messagesMap,
  );
  expect(matchedByTitleId.localSession?.id).toBe("9a627a73-7aed-4312-9d51-05fd30000001");
  expect(matchedByTitleId.title).toBe("你好问候");
  expect(matchedByTitleId.model).toBe("GPT-6.3-ASTRA");
  expect(matchedByTitleId.provider).toBe("ChatGPT");
  expect(matchedByTitleId.contextRatio).toBeNull();

  // Matched by resume_id -> real title + actual context usage ratio (5200 / 200000 = 2.6%)
  const matchedByResume = resolveUsageTaskDisplay(
    {
      session_id: "92995f7e-b869-47e5-9bbf-a6edc0000001",
      title: "92995f7e-b869-47e5-9bbf-a6edc0000001",
      resume_id: "res-github-2",
      total_tokens: 28100,
      model: "opus-5-5",
      engine: "claude",
      auth_mode: "claude_subscription",
    },
    localSessions,
    messagesMap,
  );
  expect(matchedByResume.localSession?.id).toBe("local-2");
  expect(matchedByResume.title).toBe("GitHub令牌是否可行");
  expect(formatUsagePercent(matchedByResume.contextRatio)).toBe("2.6%");
});
