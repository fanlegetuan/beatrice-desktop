import { keymap, Storage } from "nsh";
import { expect, test } from "nsh/test";
import { buildSoloRuntimeLaunchConfig } from "../agent/agentManager";
import { buildClaudeQueryStartParams } from "../agent/claudeRuntime";
import { registerAppShortcuts } from "../app/shortcuts";
import { isSshHostDraftValid } from "../features/settings/RemoteHostsPanel";
import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_UI_FONT_SIZE,
  resetUiFontSizePref,
  setCodeFontSizePref,
  setUiFontSizePref,
  uiFontSize,
} from "../features/settings/settingsAppearanceSoloModel";
import { computeChatTypographyScale } from "../features/solo/chatLayoutModel";
import {
  loadIssueDetailPrefs,
  resetIssueDetailPrefs,
  teamComposerPrefs,
} from "../features/team/issueDetailModel";
import {
  getSpaceCreateFields,
  resetTeamSpaceUiPrefs,
  saveTeamSpaceUiPrefs,
  setSpaceCreateFieldVisible,
  teamSpaceUiPrefs,
} from "../features/team/spaceSettingsModel";
import {
  activeIssueId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  rightSidebarOpen,
  workspaces,
} from "../state/appStore";
import { addSshProject } from "../state/app/workspaceActions";
import { bumpAuthEpoch } from "../state/authEpoch";
import {
  claudeMemoryEnabled,
  codexMemoryEnabled,
  loadPersonalPrefsFromStorage,
  memoryEnabled,
  resetM3AccountState,
  setPersonalPref,
} from "../state/m3Store";
import { setActivePersistenceOwner } from "../state/persistence";
import {
  builtinToolsState,
  hydrateSoloTeamToolsFromServer,
  resetAllShortcutOverrides,
  setShortcutOverrideAction,
  updateBuiltinToolsAction,
} from "../state/settingsP1Store";
import {
  pushTeamNavHistory,
  resetTeamChatWindowsState,
  teamDetailAsideOpen,
  teamFloatingChatOpen,
  teamIssueDockOpen,
  teamIssueSnoozeMenuNonce,
  teamIssuesSearchFocusNonce,
} from "../state/teamChatWindowStore";
import {
  hydrateTeamDevicePrefsForAccount,
  resetSpaceSettingsP1State,
  saveTeamDevicePrefsAction,
  teamDevicePrefs,
} from "../state/teamP1/spaceSettingsP1Store";
import {
  activePrDiffPreview,
  activeRunTranscript,
  inspectTeamRunAction,
  loadPrDiffAction,
} from "../state/teamP2/issuesInboxP2Store";
import { employeeRevisionsById, loadEmployeeRevisions } from "../state/employeePageStore";
import type { AwbSessionCredentials } from "../transport/types";

const REAL_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  nodeUrl: "https://node.test.local",
  nodeId: "node-1",
  userId: "user-batch2-1",
  username: "alice",
  displayName: "Alice",
  nodeAccessToken: "node-tok",
  nodeExpiresAt: Date.now() + 3600_000,
};

interface RecordedFetch {
  method: string;
  url: string;
  body: unknown;
}

function withMockFetch(
  handler: (req: RecordedFetch) => { status?: number; json?: unknown } | Promise<{ status?: number; json?: unknown }>,
  fn: (calls: RecordedFetch[]) => Promise<void>,
): Promise<void> {
  const orig = globalThis.fetch;
  const calls: RecordedFetch[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown = undefined;
    if (typeof init?.body === "string" && init.body.length > 0) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const rec: RecordedFetch = { method, url, body };
    calls.push(rec);
    const res = await handler(rec);
    const status = res.status ?? 200;
    const text = res.json === undefined ? "" : JSON.stringify(res.json);
    return new Response(text, {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return fn(calls).finally(() => {
    globalThis.fetch = orig;
  });
}

test("Batch 2.1: Team preferences unify teamSpaceUiPrefs/teamDevicePrefs with teamComposerPrefs across cold reload", async () => {
  const owner = `batch2-prefs-${Date.now()}`;
  setActivePersistenceOwner(owner);
  resetSpaceSettingsP1State();
  resetIssueDetailPrefs();
  resetTeamSpaceUiPrefs();

  saveTeamSpaceUiPrefs((prev) => ({ ...prev, stickyCommentBar: false }), owner);
  expect(teamSpaceUiPrefs().stickyCommentBar).toBe(false);
  expect(teamComposerPrefs().sticky).toBe(false);

  await saveTeamDevicePrefsAction("demo", null, {
    runningReply: "after_run",
    imageLayout: "full",
    issueOpenMode: "peek",
  });
  expect(teamDevicePrefs().runningReply).toBe("after_run");
  expect(teamDevicePrefs().imageLayout).toBe("full");
  expect(teamDevicePrefs().issueOpenMode).toBe("peek");
  expect(teamComposerPrefs().runningReply).toBe("after_run");
  expect(teamComposerPrefs().imageLayout).toBe("full");

  setSpaceCreateFieldVisible("space-eng", "manual", "labels", false, owner);
  setSpaceCreateFieldVisible("space-eng", "quick", "due_date", false, owner);
  expect(getSpaceCreateFields("space-eng").manual).not.toContain("labels");
  expect(getSpaceCreateFields("space-eng").quick).not.toContain("due_date");

  // Wait for background Storage writes then simulate cold restart
  await new Promise((r) => setTimeout(r, 20));
  resetSpaceSettingsP1State();
  resetIssueDetailPrefs();
  expect(teamComposerPrefs().sticky).toBe(true);
  expect(teamDevicePrefs().issueOpenMode).toBe("page");

  await hydrateTeamDevicePrefsForAccount(owner);
  await loadIssueDetailPrefs(owner);

  expect(teamSpaceUiPrefs().stickyCommentBar).toBe(false);
  expect(teamComposerPrefs().sticky).toBe(false);
  expect(teamDevicePrefs().runningReply).toBe("after_run");
  expect(teamComposerPrefs().runningReply).toBe("after_run");
  expect(teamDevicePrefs().imageLayout).toBe("full");
  expect(teamComposerPrefs().imageLayout).toBe("full");
  expect(teamDevicePrefs().issueOpenMode).toBe("peek");
  expect(getSpaceCreateFields("space-eng").manual).not.toContain("labels");
  expect(getSpaceCreateFields("space-eng").quick).not.toContain("due_date");

  // Account B isolation check
  const ownerB = `batch2-prefs-b-${Date.now()}`;
  setActivePersistenceOwner(ownerB);
  resetSpaceSettingsP1State();
  resetIssueDetailPrefs();
  await hydrateTeamDevicePrefsForAccount(ownerB);
  expect(teamSpaceUiPrefs().stickyCommentBar).toBe(true);
  expect(teamComposerPrefs().sticky).toBe(true);
  expect(teamDevicePrefs().issueOpenMode).toBe("page");
  expect(getSpaceCreateFields("space-eng").manual).toContain("labels");
});

test("Batch 2.2: MR Diff, Run Transcript & Employee Revisions load and respect account ownership", async () => {
  bumpAuthEpoch();
  activePrDiffPreview.set(null);
  activeRunTranscript.set(null);
  employeeRevisionsById.set({});

  await withMockFetch(
    (req) => {
      if (req.url.includes("/pull-requests/pr-9/diff")) {
        return {
          json: {
            files: [{ old_path: "a.ts", new_path: "a.ts", status: "modified", diff: "+ok", too_large: false }],
            truncated: false,
            web_url: "https://gitlab.test/mr/9",
          },
        };
      }
      if (req.url.includes("/runs/run-9/messages")) {
        return {
          json: [
            { run_id: "run-9", seq: 1, type: "assistant", tool: null, call_id: null, content: "Done!", input: null, output: null },
          ],
        };
      }
      if (req.url.includes("/runs/run-9")) {
        return { json: { id: "run-9", status: "completed", model: "claude-sonnet-4-6" } };
      }
      if (req.url.includes("/employees/emp-7/revisions")) {
        return { json: { revisions: [{ id: "rev-1", summary: "Updated prompt", created_at: "2026-12-20T00:00:00Z" }] } };
      }
      if (req.url.includes("/employees/emp-7/usage")) {
        return { json: { total_tokens: 12000 } };
      }
      if (req.url.includes("/employees/emp-7")) {
        return { json: { id: "emp-7", display_name: "Amadeus" } };
      }
      return { json: {} };
    },
    async () => {
      await loadPrDiffAction("real", REAL_CREDS, "iss-1", "pr-9");
      expect(activePrDiffPreview()?.prId).toBe("pr-9");
      expect(activePrDiffPreview()?.diff.files[0]?.new_path).toBe("a.ts");
      expect(activePrDiffPreview()?.diff.web_url).toBe("https://gitlab.test/mr/9");

      await inspectTeamRunAction("real", REAL_CREDS, { kind: "open", runId: "run-9" });
      expect(activeRunTranscript()?.runId).toBe("run-9");
      expect(activeRunTranscript()?.messages.length).toBe(1);
      expect(activeRunTranscript()?.messages[0]?.content).toBe("Done!");

      await loadEmployeeRevisions({ mode: "real", creds: REAL_CREDS }, "emp-7");
      expect(employeeRevisionsById()["emp-7"]?.rows.length).toBe(1);
      expect(employeeRevisionsById()["emp-7"]?.rows[0]?.summary).toBe("Updated prompt");
    },
  );
});

test("Batch 2.3: addSshProject invokes ssh_project_add RPC, validates SSH form, and solo_team_tools hydrates + rolls back", async () => {
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const prevWs = workspaces();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set(REAL_CREDS);
  workspaces.set([]);

  try {
    // SSH form validation rules
    expect(isSshHostDraftValid({ id: "", host: "1.2.3.4", user: "root", secret: "pw" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "bad alias", host: "1.2.3.4", user: "root", secret: "pw" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "bad*", host: "1.2.3.4", user: "root", secret: "pw" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "web-1", host: "", user: "root", secret: "pw" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "web-1", host: "1.2.3.4", user: "", secret: "pw" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "web-1", host: "1.2.3.4", user: "root", secret: "" }, false)).toBe(false);
    expect(isSshHostDraftValid({ id: "web-1", host: "1.2.3.4", user: "ubuntu", secret: "pw" }, false)).toBe(true);

    // ssh_project_add RPC + deduplication + skipRemoteRpc
    await withMockFetch(
      (req) => {
        if (req.url.endsWith("/rpc")) {
          return { json: { result: { ok: true } } };
        }
        if (req.url.includes("/team/v1/me") && req.method === "GET") {
          return { json: { solo_team_tools: false } };
        }
        if (req.url.includes("/team/v1/me") && req.method === "PATCH") {
          return { status: 500, json: { detail: "db_unavailable" } };
        }
        return { json: {} };
      },
      async (calls) => {
        await addSshProject("prod-web", "/srv/app");
        const sshAddCalls = () =>
          calls.filter(
            (c) => c.url.endsWith("/rpc") && (c.body as { method?: string } | null)?.method === "ssh_project_add",
          );
        expect(sshAddCalls().length).toBe(1);
        expect(sshAddCalls()[0]?.body).toEqual({
          method: "ssh_project_add",
          params: { host: "prod-web", dir: "/srv/app" },
        });
        expect(workspaces().some((w) => w.rootUri === "ssh://prod-web/srv/app")).toBe(true);

        // skipRemoteRpc avoids duplicate RPC from browse/modal callers
        await addSshProject("prod-web", "/srv/other", { skipRemoteRpc: true });
        expect(sshAddCalls().length).toBe(1);
        expect(workspaces().some((w) => w.rootUri === "ssh://prod-web/srv/other")).toBe(true);

        // solo_team_tools hydration from GET /team/v1/me
        const hydrated = await hydrateSoloTeamToolsFromServer(REAL_CREDS);
        expect(hydrated).toBe(false);
        expect(builtinToolsState().soloTeamTools).toBe(false);

        // solo_team_tools optimistic PATCH failure rolls back to false
        let patchThrew = false;
        try {
          await updateBuiltinToolsAction({ soloTeamTools: true }, { mode: "real", creds: REAL_CREDS });
        } catch {
          patchThrew = true;
        }
        expect(patchThrew).toBe(true);
        expect(builtinToolsState().soloTeamTools).toBe(false);
      },
    );
  } finally {
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    workspaces.set(prevWs);
  }
});

test("Batch 2.4: App Settings switches persist and forward to Solo runtime + typography scale", async () => {
  const owner = `batch2-mem-${Date.now()}`;
  setActivePersistenceOwner(owner);
  resetM3AccountState();

  setPersonalPref("memoryEnabled", "false");
  setPersonalPref("claudeMemoryEnabled", "false");
  setPersonalPref("codexMemoryEnabled", "false");
  await new Promise((r) => setTimeout(r, 20));

  resetM3AccountState();
  expect(memoryEnabled()).toBe(true);
  expect(claudeMemoryEnabled()).toBe(true);
  expect(codexMemoryEnabled()).toBe(true);

  loadPersonalPrefsFromStorage(owner);
  await new Promise((r) => setTimeout(r, 20));
  expect(memoryEnabled()).toBe(false);
  expect(claudeMemoryEnabled()).toBe(false);
  expect(codexMemoryEnabled()).toBe(false);

  // Runtime launch config forwarding: primary memory ON + compaction 82% + SSH OFF on ssh:// + team ON
  const launchOn = buildSoloRuntimeLaunchConfig({
    serverSessionId: "srv-s1",
    workspaceRootUri: "ssh://prod-web/srv/app",
    cwd: "/data/ws",
    userSystemPrompt: "Be concise.",
    prefs: {
      compactionPct: 82,
      memoryEnabled: true,
      claudeMemoryEnabled: true,
      codexMemoryEnabled: true,
      silentEncryptedRetry: true,
      builtinTools: { ssh: false, docs: true, hostExec: false, collab: false, browser: false, computer: false, soloTeamTools: true },
    },
  });
  expect(launchOn.claudeEnv.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE).toBe("82");
  expect(launchOn.claudeAutoMemoryEnabled).toBe(false);
  expect(launchOn.claudeMcpServers.beatrice_memory).toBeDefined();
  expect(launchOn.claudeMcpServers.beatrice_ssh).toBeUndefined();
  expect(launchOn.claudeMcpServers.beatrice_docs?.args).toEqual(["--no-warnings", "/opt/awb/cc-mgr/beatrice-docs.cjs", "--cwd", "/data/ws", "--agent-kind", "claude-code"]);
  expect((launchOn.codexConfigOverrides["mcp_servers.beatrice_docs.args"] as string[]).at(-1)).toBe("codex");
  expect(launchOn.codexConfigOverrides["mcp_servers.beatrice_team.tool_timeout_sec"]).toBeGreaterThan(60);
  expect(launchOn.claudeMcpServers.beatrice_team).toEqual({
    type: "stdio",
    command: "python3",
    args: ["/opt/awb/libexec/awb-team-mcp.py", "--session", "srv-s1"],
  });
  expect(launchOn.effectiveSystemPrompt).toContain("SSH 远程命令");

  const startParams = buildClaudeQueryStartParams({
    awbSessionId: "srv-s1",
    cwd: "/data/ws",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    env: launchOn.claudeEnv,
    autoMemoryEnabled: launchOn.claudeAutoMemoryEnabled,
    mcpServers: launchOn.claudeMcpServers,
  });
  expect((startParams.env as Record<string, string>).CLAUDE_AUTOCOMPACT_PCT_OVERRIDE).toBe("82");
  expect(((startParams.extraOptions as Record<string, unknown>).settings as Record<string, unknown>).autoMemoryEnabled).toBe(false);

  // Primary memory OFF -> Claude & Codex native switches take effect
  const launchOff = buildSoloRuntimeLaunchConfig({
    serverSessionId: "srv-s2",
    workspaceRootUri: "awb://default",
    prefs: {
      memoryEnabled: false,
      claudeMemoryEnabled: false,
      codexMemoryEnabled: false,
    },
  });
  expect(launchOff.claudeMcpServers.beatrice_memory).toBeUndefined();
  expect(launchOff.claudeAutoMemoryEnabled).toBe(false);
  expect(launchOff.claudeEnv.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
  expect(launchOff.codexConfigOverrides["features.memories"]).toBe(false);

  // Typography scaling preserves exact defaults and reacts to uiFontSize / codeFontSize
  resetUiFontSizePref();
  setCodeFontSizePref(DEFAULT_CODE_FONT_SIZE);
  const baseline = computeChatTypographyScale(false);
  expect(baseline.bodySize).toBe(15);
  expect(baseline.codeBlockSize).toBe(14);
  setUiFontSizePref(DEFAULT_UI_FONT_SIZE + 2);
  setCodeFontSizePref(DEFAULT_CODE_FONT_SIZE - 2);
  const scaled = computeChatTypographyScale(false);
  expect(scaled.bodySize).toBe(17);
  expect(scaled.codeBlockSize).toBe(12);
  resetUiFontSizePref();
  setCodeFontSizePref(DEFAULT_CODE_FONT_SIZE);
});

test("Batch 2.5: Shortcuts fix Mod+J Team chat, prevent unbound right-tab leak, and wire Team nav & zoom", () => {
  resetAllShortcutOverrides();
  resetTeamChatWindowsState();
  resetUiFontSizePref();
  const prevAppMode = appMode();
  const prevNav = activeTeamNav();
  const prevIssue = activeIssueId();
  const prevRsb = rightSidebarOpen();

  const origBind = keymap.bind;
  const bound = new Map<string, Array<() => void>>();
  (keymap as unknown as { bind: typeof keymap.bind }).bind = ((combo: string, fn: () => void) => {
    const list = bound.get(combo) ?? [];
    list.push(fn);
    bound.set(combo, list);
    return () => {
      const cur = bound.get(combo);
      if (cur) {
        const idx = cur.indexOf(fn);
        if (idx >= 0) cur.splice(idx, 1);
      }
    };
  }) as typeof keymap.bind;

  try {
    // 1. Mod+J toggles Team Floating Chat (never Solo right sidebar)
    const dispose1 = registerAppShortcuts();
    const modJ = [...bound.keys()].find((k) => k.endsWith("+j") && !k.includes("shift"));
    expect(modJ).toBeDefined();

    appMode.set("solo");
    rightSidebarOpen.set(false);
    for (const fn of bound.get(modJ!) ?? []) fn();
    expect(rightSidebarOpen()).toBe(false);
    expect(teamFloatingChatOpen()).toBe(false);

    appMode.set("team");
    teamIssueDockOpen.set(false);
    for (const fn of bound.get(modJ!) ?? []) fn();
    expect(teamFloatingChatOpen()).toBe(true);
    for (const fn of bound.get(modJ!) ?? []) fn();
    expect(teamFloatingChatOpen()).toBe(false);

    // Team toggle right sidebar (Mod+/) & snooze (h) & search (/)
    const modSlash = [...bound.keys()].find((k) => k.endsWith("+/"));
    expect(modSlash).toBeDefined();
    expect(teamDetailAsideOpen()).toBe(true);
    for (const fn of bound.get(modSlash!) ?? []) fn();
    expect(teamDetailAsideOpen()).toBe(false);

    activeIssueId.set("iss-1");
    const snoozeBefore = teamIssueSnoozeMenuNonce();
    for (const fn of bound.get("h") ?? []) fn();
    expect(teamIssueSnoozeMenuNonce()).toBe(snoozeBefore + 1);

    activeTeamNav.set("issues");
    const searchBefore = teamIssuesSearchFocusNonce();
    for (const fn of bound.get("/") ?? []) fn();
    expect(teamIssuesSearchFocusNonce()).toBe(searchBefore + 1);

    // Team nav history back/forward
    pushTeamNavHistory("inbox", "");
    pushTeamNavHistory("goals", "");
    activeTeamNav.set("goals");
    const modBack = [...bound.keys()].find((k) => k.endsWith("+[") && !k.includes("shift"));
    const modFwd = [...bound.keys()].find((k) => k.endsWith("+]") && !k.includes("shift"));
    expect(modBack).toBeDefined();
    expect(modFwd).toBeDefined();
    for (const fn of bound.get(modBack!) ?? []) fn();
    expect(activeTeamNav()).toBe("inbox");
    for (const fn of bound.get(modFwd!) ?? []) fn();
    expect(activeTeamNav()).toBe("goals");

    // Zoom in / reset
    const modPlus = [...bound.keys()].find((k) => k.endsWith("+=") || k.endsWith("+plus") || k.endsWith("++"));
    const modZero = [...bound.keys()].find((k) => k.endsWith("+0"));
    expect(modPlus).toBeDefined();
    expect(modZero).toBeDefined();
    for (const fn of bound.get(modPlus!) ?? []) fn();
    expect(uiFontSize()).toBe(DEFAULT_UI_FONT_SIZE + 1);
    for (const fn of bound.get(modZero!) ?? []) fn();
    expect(uiFontSize()).toBe(DEFAULT_UI_FONT_SIZE);

    dispose1();
    bound.clear();

    // 2. Unbinding right-tab-prev / right-tab-next stops secondary ctrl+tab / ctrl+shift+tab leak
    expect(setShortcutOverrideAction("right-tab-prev", null).ok).toBe(true);
    expect(setShortcutOverrideAction("right-tab-next", null).ok).toBe(true);
    expect(setShortcutOverrideAction("team-go-goals", "G").ok).toBe(true);
    const dispose2 = registerAppShortcuts();
    expect(bound.get("ctrl+shift+tab")?.length ?? 0).toBe(0);
    expect(bound.get("ctrl+tab")?.length ?? 0).toBe(0);
    expect(bound.get("ctrl+pageup")?.length ?? 0).toBe(0);
    expect(bound.get("ctrl+pagedown")?.length ?? 0).toBe(0);

    // Custom team-go-goals shortcut navigates directly
    activeTeamNav.set("inbox");
    for (const fn of bound.get("g") ?? []) fn();
    expect(activeTeamNav()).toBe("goals");

    dispose2();
  } finally {
    (keymap as unknown as { bind: typeof keymap.bind }).bind = origBind;
    resetAllShortcutOverrides();
    resetTeamChatWindowsState();
    resetUiFontSizePref();
    appMode.set(prevAppMode);
    activeTeamNav.set(prevNav);
    activeIssueId.set(prevIssue);
    rightSidebarOpen.set(prevRsb);
    void Storage;
  }
});
