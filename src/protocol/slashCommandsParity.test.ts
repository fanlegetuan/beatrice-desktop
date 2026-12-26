/**
 * [INPUT]:  `composerPalettesModel`, `appCommands`, `chatContextUsageModel`, `soloSlashCommands`,
 *           `ComposerPalettes`, `agentManager` (via `setAgentConnectSocketForTesting`), and `toast`.
 * [OUTPUT]: Comprehensive parity & wire-contract tests covering `/help`, `/context` (`query/getContextUsage`),
 *           `/` palette filtering/ranking/visibility, `/plan`, `/side`, `/compact`, kept commands
 *           (`/pwd`, `/status`, `/cost`, `/savepoint`), and case-insensitive slash matching.
 * [POS]:    `src/protocol/` (`nsh test`).
 */
import { expect, test } from "nsh/test";
import { closeAllLiveAgents, setAgentConnectSocketForTesting } from "../agent/agentManager";
import { dismissToast, toastManager, type ToastPayload } from "../utils/toast";
import { openTaskComposer } from "../components/new-chat/composerTask";
import { acceptOpenComposerPalette } from "../features/solo/ComposerPalettes";
import { tr, trVars } from "../i18n";
import {
  activeSession,
  activeSessionId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  messagesBySession,
  sendSoloMessage,
  sessions,
  workspaces,
} from "../state/appStore";
import { setSessionStreamingFlag } from "../state/app/soloTurnStreamState";
import {
  appendAttachmentToSessionDraft,
  composerDraft,
  getSessionComposerDraft,
  resetAllSessionComposerDrafts,
} from "../state/composerDraftStore";
import { composerSlashOpen, personalSkills, pluginsByEngine } from "../state/m3Store";
import { describeCommand } from "../state/models/appCommands";
import {
  isDirectCssColor,
  normalizeClaudeContextUsage,
  type ContextUsageData,
  type HelpCommandItem,
} from "../state/models/chatContextUsageModel";
import {
  buildSlashCommandCatalog,
  filterAndGroupSlashCommands,
} from "../state/models/composerPalettesModel";
import type { AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

function makeCreds(): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.slash.test",
    userId: "u-slash-1",
    username: "slashuser",
    displayName: "Slash User",
    nodeId: "node-slash-1",
    nodeUrl: "https://node.slash.test",
    nodeAccessToken: "tok-slash-1",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
}

test("buildSlashCommandCatalog & filterAndGroupSlashCommands match Electron rules while keeping pwd/status/savepoint/cost", () => {
  const skills = [
    { name: "z-skill", scope: "user" as const, description: "Z skill help text", enabled: true },
    { name: "a-skill", scope: "project" as const, description: "A skill text", enabled: true },
  ];
  const plugins = [
    {
      name: "demo-plug",
      enabled: true,
      commands: [
        { name: "plug-z", description: "Z plugin" },
        { name: "plug-a", description: "A plugin" },
      ],
    },
  ];

  // Claude Code materialized session (non-side-chat)
  const ccCatalog = buildSlashCommandCatalog({
    skills,
    plugins,
    describe: describeCommand,
    personalSkillFallback: "Personal skill",
    engine: "claude-code",
    hasSession: true,
    isSideChat: false,
  });
  expect(ccCatalog.filter((c) => c.kind === "skills").map((c) => c.name)).toEqual(["/a-skill", "/z-skill"]);
  expect(ccCatalog.filter((c) => c.kind === "plugins").map((c) => c.name)).toEqual(["/plug-a", "/plug-z"]);
  const ccAppNames = ccCatalog.filter((c) => c.kind === "app").map((c) => c.name);
  expect(ccAppNames.slice(0, 2)).toEqual(["/side", "/plan"]);
  for (const kept of ["/pwd", "/status", "/savepoint"]) {
    expect(ccAppNames).toContain(kept);
  }
  expect(ccCatalog.find((c) => c.name === "/plan")?.description).toBe(tr("planMode.menuItem"));
  expect(ccCatalog.filter((c) => c.kind === "agent").map((c) => c.name)).toEqual([
    "/compact",
    "/context",
    "/cost",
  ]);

  // Codex materialized session: no /context, /compact in app group with Compact context label, /cost kept in agent
  const codexCatalog = buildSlashCommandCatalog({
    skills,
    plugins,
    describe: describeCommand,
    personalSkillFallback: "Personal skill",
    engine: "codex",
    hasSession: true,
    isSideChat: false,
  });
  const codexApp = codexCatalog.filter((c) => c.kind === "app");
  expect(codexApp.map((c) => c.name)).toContain("/compact");
  expect(codexApp.find((c) => c.name === "/compact")?.description).toBe(
    tr("ccAgent.sidebar.sessionMenu.compact"),
  );
  expect(codexCatalog.filter((c) => c.kind === "agent").map((c) => c.name)).toEqual(["/cost"]);
  expect(codexCatalog.some((c) => c.name === "/context")).toBe(false);

  // Draft / no session & side chat hide /side (and Codex draft hides /compact)
  const codexDraft = buildSlashCommandCatalog({
    skills: [],
    plugins: [],
    describe: describeCommand,
    personalSkillFallback: "Personal skill",
    engine: "codex",
    hasSession: false,
    isSideChat: false,
  });
  expect(codexDraft.some((c) => c.name === "/side")).toBe(false);
  expect(codexDraft.some((c) => c.name === "/compact")).toBe(false);

  const sideCatalog = buildSlashCommandCatalog({
    skills: [],
    plugins: [],
    describe: describeCommand,
    personalSkillFallback: "Personal skill",
    engine: "claude-code",
    hasSession: true,
    isSideChat: true,
  });
  expect(sideCatalog.some((c) => c.name === "/side")).toBe(false);

  // Query ranking: exact > prefix > substring strictly on command name (does NOT match description)
  const ranked = filterAndGroupSlashCommands(
    [
      { name: "/my-plan-tool", kind: "app", description: "unrelated" },
      { name: "/planner", kind: "app", description: "unrelated" },
      { name: "/other", kind: "app", description: "contains plan in description only" },
      { name: "/plan", kind: "app", description: "exact" },
    ],
    "plan",
  );
  expect(ranked.flat.map((c) => c.name)).toEqual(["/plan", "/planner", "/my-plan-tool"]);

  // Truncation respects limit=25 while keeping group order skills -> plugins -> app -> agent
  const manySkills = Array.from({ length: 30 }, (_, i) => ({
    name: `cmd-${String(i).padStart(2, "0")}`,
    scope: "user" as const,
    description: "Skill",
    enabled: true,
  }));
  const manyCatalog = buildSlashCommandCatalog({
    skills: manySkills,
    plugins: [],
    describe: describeCommand,
    personalSkillFallback: "Personal skill",
  });
  expect(filterAndGroupSlashCommands(manyCatalog, "cmd-").flat.length).toBe(25);
});

test("isDirectCssColor and normalizeClaudeContextUsage match Electron semantics", () => {
  expect(isDirectCssColor("#e11d48")).toBe(true);
  expect(isDirectCssColor("rgb(10, 20, 30)")).toBe(true);
  expect(isDirectCssColor("rgba(10, 20, 30, 0.5)")).toBe(true);
  expect(isDirectCssColor("hsl(210, 50%, 50%)")).toBe(true);
  expect(isDirectCssColor("var(--msg-user-text)")).toBe(false);
  expect(isDirectCssColor("")).toBe(false);

  const withoutDeferred: ContextUsageData = {
    model: "claude-sonnet-4-6",
    totalTokens: 1000,
    maxTokens: 200_000,
    rawMaxTokens: 200_000,
    percentage: 0.5,
    categories: [{ name: "MCP tools", tokens: 500, color: "#3b82f6" }],
    mcpTools: [{ name: "search", serverName: "docs", tokens: 500, isLoaded: false }],
    memoryFiles: [],
    agents: [],
    apiUsage: null,
  };
  const normA = normalizeClaudeContextUsage(withoutDeferred);
  expect(normA.mcpTools[0].isLoaded).toBeUndefined();

  const withDeferred: ContextUsageData = {
    ...withoutDeferred,
    categories: [
      { id: "mcp_tools_deferred", kind: "deferred", name: "MCP tools (deferred)", tokens: 500 },
    ],
  };
  const normB = normalizeClaudeContextUsage(withDeferred);
  expect(normB.mcpTools[0].isLoaded).toBe(false);
});

test("/help matches engine catalog (plugins + builtins + kept commands) and /context handles Codex vs Real Claude RPC", async () => {
  const prevWs = workspaces();
  const prevSessions = sessions();
  const prevActiveWs = activeWorkspaceId();
  const prevActiveSess = activeSessionId();
  const prevMsgs = messagesBySession();
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const prevSkills = personalSkills();
  const prevPlugins = pluginsByEngine();
  const prevFetch = globalThis.fetch;

  const ws: SoloWorkspaceItem = {
    id: "ws-slash-1",
    name: "proj",
    kind: "awb",
    rootUri: "awb://proj",
    updatedAt: 1,
  };
  const ccSession: SoloSessionItem = {
    id: "sess-cc-slash",
    workspaceId: ws.id,
    title: "CC",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    serverSessionId: "srv-cc-1",
    updatedAt: 1,
  };
  const codexSession: SoloSessionItem = {
    id: "sess-cx-slash",
    workspaceId: ws.id,
    title: "CX",
    engine: "codex",
    model: "gpt-6-luna",
    permissionMode: "default",
    serverSessionId: "srv-cx-1",
    updatedAt: 1,
  };

  try {
    workspaces.set([ws]);
    sessions.set([ccSession, codexSession]);
    activeWorkspaceId.set(ws.id);
    messagesBySession.set({ [ccSession.id]: [], [codexSession.id]: [] });
    personalSkills.set([{ name: "custom-sk", scope: "user", description: "My skill", enabled: true }]);
    pluginsByEngine.set({
      "claude-code": [
        { name: "cc-plug", enabled: true, commands: [{ name: "cc-plug:run", description: "Run CC" }] },
      ],
      codex: [
        { name: "cx-plug", enabled: true, commands: [{ name: "cx-plug:run", description: "Run CX" }] },
      ],
    });
    connectionMode.set("demo");

    // Claude Code /HELP (case-insensitive) includes desktop, agent-builtin (compact/context/cost), skill, plugin
    activeSessionId.set(ccSession.id);
    await sendSoloMessage("/HELP");
    const ccHelp = (messagesBySession()[ccSession.id] ?? []).at(-1)?.systemCard;
    expect(ccHelp?.cardType).toBe("help");
    const ccCmds = (ccHelp?.data?.commands ?? []) as HelpCommandItem[];
    expect(ccCmds.some((c) => c.source === "agent-builtin" && c.name === "compact")).toBe(true);
    expect(ccCmds.some((c) => c.source === "agent-builtin" && c.name === "context")).toBe(true);
    expect(ccCmds.some((c) => c.source === "agent-builtin" && c.name === "cost")).toBe(true);
    expect(ccCmds.some((c) => c.source === "plugin" && c.name === "cc-plug:run")).toBe(true);
    expect(ccCmds.some((c) => c.source === "desktop" && c.name === "pwd")).toBe(true);
    expect(ccCmds.some((c) => c.source === "desktop" && c.name === "status")).toBe(true);
    expect(ccCmds.some((c) => c.source === "desktop" && c.name === "savepoint")).toBe(true);

    // Codex /help puts compact in desktop, omits context, keeps cost in agent-builtin, includes codex plugin
    activeSessionId.set(codexSession.id);
    await sendSoloMessage("/help");
    const cxHelp = (messagesBySession()[codexSession.id] ?? []).at(-1)?.systemCard;
    const cxCmds = (cxHelp?.data?.commands ?? []) as HelpCommandItem[];
    expect(cxCmds.some((c) => c.source === "desktop" && c.name === "compact")).toBe(true);
    expect(cxCmds.some((c) => c.name === "context")).toBe(false);
    expect(cxCmds.some((c) => c.source === "agent-builtin" && c.name === "cost")).toBe(true);
    expect(cxCmds.some((c) => c.source === "plugin" && c.name === "cx-plug:run")).toBe(true);

    // Codex /context returns unsupportedAgent error card (NO fake 2.4K/4.8K/200K estimate!)
    await sendSoloMessage("/CONTEXT");
    const cxCtx = (messagesBySession()[codexSession.id] ?? []).at(-1)?.systemCard;
    expect(cxCtx?.cardType).toBe("context");
    expect(cxCtx?.data?.usage).toBeNull();
    expect(cxCtx?.data?.error).toBe(
      trVars("chat.systemCard.context.unsupportedAgent", { agent: "Codex" }),
    );

    // Case-insensitive /PWD, /STATUS, /COST, /CLEAR on Codex
    await sendSoloMessage("/PWD");
    expect((messagesBySession()[codexSession.id] ?? []).at(-1)?.systemCard?.cardType).toBe("pwd");
    await sendSoloMessage("/STATUS");
    expect((messagesBySession()[codexSession.id] ?? []).at(-1)?.systemCard?.cardType).toBe("status");
    await sendSoloMessage("/COST");
    expect((messagesBySession()[codexSession.id] ?? []).at(-1)?.systemCard?.cardType).toBe("cost");
    await sendSoloMessage("/CLEAR");
    expect(messagesBySession()[codexSession.id]).toEqual([]);

    // Real Claude Code /context queries /cc-mgr `query/getContextUsage` and normalizes response
    const rpcSent: Array<{ method?: string; params?: Record<string, unknown> }> = [];
    setAgentConnectSocketForTesting(async (params) => {
      return {
        sendText: async (data: string) => {
          const msg = JSON.parse(data) as {
            id?: string | number;
            method?: string;
            params?: Record<string, unknown>;
          };
          rpcSent.push({ method: msg.method, params: msg.params });
          if (msg.method === "session/attach") {
            params.onText(
              JSON.stringify({
                type: "response",
                id: msg.id,
                result: { ok: true, attached: false },
              }),
            );
          } else if (msg.method === "query/start") {
            params.onText(
              JSON.stringify({
                type: "response",
                id: msg.id,
                result: { ok: true, sessionId: "srv-cc-1" },
              }),
            );
          } else if (msg.method === "query/getContextUsage") {
            params.onText(
              JSON.stringify({
                type: "response",
                id: msg.id,
                result: {
                  model: "claude-sonnet-4-6",
                  totalTokens: 12_500,
                  maxTokens: 1_000_000,
                  rawMaxTokens: 1_000_000,
                  percentage: 1.25,
                  categories: [
                    { name: "System prompt", tokens: 3_000, color: "#6366f1" },
                    { name: "MCP tools", tokens: 1_500, color: "#10b981" },
                    { name: "Free space", tokens: 987_500 },
                  ],
                  mcpTools: [{ name: "ping", serverName: "demo", tokens: 1_500, isLoaded: false }],
                  memoryFiles: [],
                  agents: [],
                  apiUsage: null,
                },
              }),
            );
          } else {
            params.onText(
              JSON.stringify({
                type: "response",
                id: msg.id,
                result: { ok: true },
              }),
            );
          }
        },
        close: async () => {},
      };
    });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            models: [{ id: "claude-sonnet-4-6", contextWindow: 1_000_000 }],
            workspaces: [{ name: "proj", path: "awb://proj" }],
            root: "/srv/proj",
            session: { id: "srv-cc-1", workspace: "proj", engine: "claude-code" },
            claude_code: { models: [{ id: "claude-sonnet-4-6", contextWindow: 1_000_000 }] },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;

    connectionMode.set("real");
    credentials.set(makeCreds());
    activeSessionId.set(ccSession.id);
    messagesBySession.set({ ...messagesBySession(), [ccSession.id]: [] });
    await sendSoloMessage("/context");

    expect(rpcSent.some((r) => r.method === "query/getContextUsage")).toBe(true);
    const liveCtxCall = rpcSent.find((r) => r.method === "query/getContextUsage")!;
    expect(liveCtxCall.params).toEqual({ sessionId: "srv-cc-1" });
    const ccCtxCard = (messagesBySession()[ccSession.id] ?? []).at(-1)?.systemCard;
    expect(ccCtxCard?.cardType).toBe("context");
    const realUsage = ccCtxCard?.data?.usage as ContextUsageData;
    expect(realUsage.rawMaxTokens).toBe(1_000_000);
    expect(realUsage.categories[0].color).toBe("#6366f1");
    expect(realUsage.mcpTools[0].isLoaded).toBeUndefined();
  } finally {
    setAgentConnectSocketForTesting(undefined);
    await closeAllLiveAgents();
    globalThis.fetch = prevFetch;
    workspaces.set(prevWs);
    sessions.set(prevSessions);
    activeWorkspaceId.set(prevActiveWs);
    activeSessionId.set(prevActiveSess);
    messagesBySession.set(prevMsgs);
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    personalSkills.set(prevSkills);
    pluginsByEngine.set(prevPlugins);
  }
});

test("/plan, /side, and Codex /compact match Electron interactive behavior", async () => {
  const prevWs = workspaces();
  const prevSessions = sessions();
  const prevActiveWs = activeWorkspaceId();
  const prevActiveSess = activeSessionId();
  const prevMsgs = messagesBySession();
  const prevMode = connectionMode();

  const clearToasts = () => {
    for (const entry of [...toastManager.entries()]) dismissToast(entry.id);
  };
  const hasToastTitle = (title: string) =>
    toastManager.entries().some((entry) => (entry.value as ToastPayload | undefined)?.title === title);

  const ws: SoloWorkspaceItem = {
    id: "ws-act-1",
    name: "proj",
    kind: "awb",
    rootUri: "awb://proj",
    updatedAt: 1,
  };
  const cxSession: SoloSessionItem = {
    id: "sess-act-cx",
    workspaceId: ws.id,
    title: "CX",
    engine: "codex",
    model: "gpt-6-luna",
    permissionMode: "default",
    planModeEnabled: false,
    updatedAt: 1,
  };

  try {
    workspaces.set([ws]);
    sessions.set([cxSession]);
    activeWorkspaceId.set(ws.id);
    activeSessionId.set(cxSession.id);
    messagesBySession.set({ [cxSession.id]: [] });
    resetAllSessionComposerDrafts();
    clearToasts();

    // 1) Bare /plan in Real mode toggles planModeEnabled WITHOUT inserting a fake assistant message
    connectionMode.set("real");
    await sendSoloMessage("/plan");
    expect(activeSession()?.planModeEnabled).toBe(true);
    expect(messagesBySession()[cxSession.id]).toEqual([]);

    // 2) Accepting /plan in palette consumes leading /plan and keeps trailing text + attachments
    sessions.set([{ ...cxSession, planModeEnabled: false }]);
    composerDraft.set("/plan keep my text");
    appendAttachmentToSessionDraft(cxSession.id, {
      id: "att-1",
      name: "note.txt",
      remotePath: "uploads/note.txt",
      size: 10,
      mimeType: "text/plain",
    });
    composerSlashOpen.set(true);
    openTaskComposer.focusIndex.set(0);
    expect(acceptOpenComposerPalette(openTaskComposer)).toBe(true);
    expect(activeSession()?.planModeEnabled).toBe(true);
    expect(composerDraft()).toBe("keep my text");
    expect(getSessionComposerDraft(cxSession.id)?.attachments.length).toBe(1);

    // 3) Accepting /side in palette consumes /side and opens a side chat immediately (host must have >= 1 message)
    messagesBySession.set({
      [cxSession.id]: [
        { id: "m-seed-1", sessionId: cxSession.id, role: "user", content: "hello", createdAt: 1 },
      ],
    });
    composerDraft.set("/side");
    composerSlashOpen.set(true);
    openTaskComposer.focusIndex.set(0);
    expect(acceptOpenComposerPalette(openTaskComposer)).toBe(true);
    expect(composerDraft()).toBe("");
    expect(sessions().some((s) => s.sideChat?.hostSessionId === cxSession.id)).toBe(true);

    // 4) Codex /compact rejects args, attachments, and mid-turn streaming
    resetAllSessionComposerDrafts();
    connectionMode.set("demo");
    clearToasts();
    await sendSoloMessage("/compact extra instructions");
    expect(hasToastTitle(tr("ccAgent.sidebar.sessionMenu.compactUsage"))).toBe(true);

    clearToasts();
    await sendSoloMessage("/compact", {
      attachments: [
        {
          id: "att-2",
          name: "img.png",
          remotePath: "uploads/img.png",
          size: 12,
          mimeType: "image/png",
        },
      ],
    });
    expect(hasToastTitle(tr("ccAgent.sidebar.sessionMenu.compactUsage"))).toBe(true);

    clearToasts();
    setSessionStreamingFlag(cxSession.id, true);
    await sendSoloMessage("/compact");
    expect(hasToastTitle(tr("ccAgent.sidebar.sessionMenu.compactBusy"))).toBe(true);
    setSessionStreamingFlag(cxSession.id, false);
  } finally {
    setSessionStreamingFlag(cxSession.id, false);
    resetAllSessionComposerDrafts();
    workspaces.set(prevWs);
    sessions.set(prevSessions);
    activeWorkspaceId.set(prevActiveWs);
    activeSessionId.set(prevActiveSess);
    messagesBySession.set(prevMsgs);
    connectionMode.set(prevMode);
    clearToasts();
    composerSlashOpen.set(false);
  }
});
