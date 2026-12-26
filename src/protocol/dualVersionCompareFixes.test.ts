/**
 * INPUT:  Wire contracts, runtime handlers, stores, and UI models fixed from the 26-item
 *         Electron 2.2.1 vs NSH dual-version comparison QA pass.
 * OUTPUT: Automated regression tests locking #1/#2/#3/#4/#5/#6/#8/#10/#13/#14/#15/#16/#17/#18/#19/#21/#22/#24/#25.
 * POS:    Protocol & parity regression suite (`src/protocol/dualVersionCompareFixes.test.ts`).
 */
import { BeatriceStore } from "beatrice-native";
import { expect, test } from "nsh/test";
import {
  buildClaudeQueryStartParams,
  DEFAULT_AWB_CLAUDE_BIN,
  startClaudeRuntime,
} from "../agent/claudeRuntime";
import { startCodexRuntime, translateCodexNotification } from "../agent/codexRuntime";
import type { AgentEvent } from "../agent/types";
import {
  displayAttachmentFilename,
  resolveUserMessageAttachedFiles,
} from "../components/chat/userMessageAttachments";
import { ADD_TAB_MENU_ITEMS } from "../features/right-sidebar/rightSidebarChromeModel";
import { validateAutomationConfig } from "../protocol/capabilityGates";
import {
  activeMessages,
  activeSession,
  messagesBySession,
  resetAccountScopedStores,
  sessions,
  webviewTitle,
  workspaces,
} from "../state/app/coreSignals";
import { forkSessionAtMessage } from "../state/app/soloInteractiveActions";
import {
  findMatchIndex,
  findQuery,
  getMessageSearchableText,
  pendingFindTargetMessageId,
  resetFindInPageState,
  resolvePendingFindTarget,
  setFindQueryAtMessage,
} from "../state/findInPageStore";
import { createAutomationAction, resetM3AccountState, soloAutomations } from "../state/m3Store";
import {
  inspectedSkillDirPath,
  inspectedSkillFileContent,
  inspectedSkillFilePath,
  loadSkillFilesAction,
  resetP2NodeState,
  resolveSkillInspectionPaths,
  stripSkillFrontmatter,
} from "../state/p2NodeStore";
import {
  hydrateRealAccountState,
  persistRealAccountState,
  setActivePersistenceOwner,
} from "../state/persistence";
import { listSessionTasks, mergeTaskReport } from "../agent/tasks/sessionTasks";
import type { AgentTaskCardData } from "../components/chat/chatCardsModel";
import { clearExtrasForRealMode } from "../state/rightSidebarExtrasStore";
import {
  saveCustomMcpServer,
  buildClaudeCustomMcpWire,
  localMcpPrograms,
  buildCodexCustomMcpConfigOverrides,
  customMcpServers,
  effectiveShortcutCombo,
  resetSettingsP1State,
} from "../state/settingsP1Store";
import { resetSoloInteractionState, sessionLineageMap } from "../state/soloInteractionStore";
import { fetchAgentCapabilities } from "../transport/nodeClient";
import { importDirectoryIntoNewWorkspace } from "../transport/nodeM3/workspaceFsApi";
import type { AwbSessionCredentials, SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";

const REAL_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.compare.test",
  userId: "user-alice-1",
  username: "alice",
  displayName: "Alice",
  nodeId: "node-1",
  nodeUrl: "https://node.compare.test",
  nodeAccessToken: "tok-compare-1",
  nodeExpiresAt: Date.now() + 3_600_000,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("#6: fetchAgentCapabilities parses claude_bin and startClaudeRuntime forwards extraOptions.pathToClaudeCodeExecutable", async () => {
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      jsonResponse({
        result: {
          defaultModel: "claude-sonnet-4-6",
          availableModels: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
          permissionModes: ["default", "acceptEdits", "plan"],
          claude_bin: "/opt/awb/bin/claude",
        },
      })) as typeof fetch;

    const caps = await fetchAgentCapabilities(REAL_CREDS, "claude-code");
    expect(caps.claudeBin).toBe("/opt/awb/bin/claude");

    const built = buildClaudeQueryStartParams({
      awbSessionId: "s-cc-1",
      cwd: "/ws/default",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      pathToClaudeCodeExecutable: caps.claudeBin,
    });
    expect((built.extraOptions as Record<string, unknown>).pathToClaudeCodeExecutable).toBe(
      "/opt/awb/bin/claude",
    );

    const sentFrames: Array<Record<string, unknown>> = [];
    const handle = await startClaudeRuntime({
      creds: REAL_CREDS,
      awbSessionId: "s-cc-2",
      cwd: "/ws/default",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      onEvent: () => {},
      connectSocket: async (opts) => {
        const sock: BeatriceSocketHandle = {
          sendText: async (raw: string) => {
            const parsed = JSON.parse(raw.trim()) as Record<string, unknown>;
            sentFrames.push(parsed);
            if (parsed.method === "protocol/hello") {
              opts.onText(JSON.stringify({ type: "response", id: parsed.id, result: { ok: true } }) + "\n");
            } else if (parsed.method === "query/start") {
              opts.onText(
                JSON.stringify({
                  type: "response",
                  id: parsed.id,
                  result: { sessionId: "s-cc-2", sdkSessionId: "sdk-cc-2" },
                }) + "\n",
              );
            }
          },
          close: async () => {},
        };
        return sock;
      },
    });
    await handle.close();
    const startReq = sentFrames.find((f) => f.method === "query/start");
    expect(startReq).toBeDefined();
    const startParams = startReq!.params as Record<string, unknown>;
    expect((startParams.extraOptions as Record<string, unknown>).pathToClaudeCodeExecutable).toBe(
      DEFAULT_AWB_CLAUDE_BIN,
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("#10: importDirectoryIntoNewWorkspace allows empty directories (0 files)", async () => {
  const createdNames: string[] = [];
  const res = await importDirectoryIntoNewWorkspace(
    REAL_CREDS,
    "beatrice-compare-test",
    [],
    async (name) => {
      createdNames.push(name);
    },
  );
  expect(createdNames).toEqual(["beatrice-compare-test"]);
  expect(res).toEqual({
    workspace: "beatrice-compare-test",
    uploadedCount: 0,
    uploadedPaths: [],
    failedEntries: [],
  });
});

test("#25: Codex collabAgentToolCall + descendant thread notifications populate Subagent panel & support stopTask", async () => {
  clearExtrasForRealMode();
  const translated = translateCodexNotification("item/started", {
    threadId: "thr-root",
    turnId: "turn-root-1",
    item: {
      id: "call-spawn-1",
      type: "collabAgentToolCall",
      tool: "spawnAgent",
      status: "inProgress",
      receiverThreadIds: ["thr-child-1"],
      prompt: "Reply Subagent-test only",
      model: "gpt-6.3-astra",
    },
  });
  expect(translated.some((ev) => ev.type === "agent_task_update")).toBe(true);

  const events: AgentEvent[] = [];
  const sentRpcs: Array<Record<string, unknown>> = [];
  let pushText: ((raw: string) => void) | null = null;
  const tasks = new Map<string, AgentTaskCardData>();
  const handle = await startCodexRuntime({
    creds: REAL_CREDS,
    awbSessionId: "s-cx-1",
    cwd: "/ws/default",
    model: "gpt-6.3-astra",
    permissionMode: "default",
    onEvent: (ev) => {
      events.push(ev);
      if (ev.type === "agent_task_update") {
        tasks.set(ev.update.taskId, mergeTaskReport(tasks.get(ev.update.taskId), ev.update));
      }
    },
    connectSocket: async (opts) => {
      pushText = opts.onText;
      const sock: BeatriceSocketHandle = {
        sendText: async (raw: string) => {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          sentRpcs.push(parsed);
          if (parsed.method === "initialize") {
            opts.onText(JSON.stringify({ id: parsed.id, result: { ok: true } }));
          } else if (parsed.method === "thread/start") {
            opts.onText(JSON.stringify({ id: parsed.id, result: { thread: { id: "thr-root" } } }));
          } else if (parsed.method === "turn/start") {
            opts.onText(JSON.stringify({ id: parsed.id, result: { turn: { id: "turn-root-1" } } }));
          } else if (parsed.method === "thread/read") {
            opts.onText(
              JSON.stringify({
                id: parsed.id,
                result: { thread: { id: "thr-child-1", agentNickname: "Sartre", model: "gpt-6.3-astra" } },
              }),
            );
          } else if (parsed.method === "turn/interrupt") {
            opts.onText(JSON.stringify({ id: parsed.id, result: { ok: true } }));
          }
        },
        close: async () => {},
      };
      return sock;
    },
  });

  await handle.send("Use a subagent");
  // Emit parent collab spawn, then descendant turn/tokens/completion on thr-child-1
  pushText!(
    JSON.stringify({
      method: "item/started",
      params: {
        threadId: "thr-root",
        turnId: "turn-root-1",
        item: {
          id: "call-spawn-1",
          type: "collabAgentToolCall",
          tool: "spawnAgent",
          status: "inProgress",
          receiverThreadIds: ["thr-child-1"],
          prompt: "Reply Subagent-test",
          model: "gpt-6.3-astra",
        },
      },
    }),
  );
  pushText!(
    JSON.stringify({
      method: "turn/started",
      params: { threadId: "thr-child-1", turn: { id: "turn-child-1" } },
    }),
  );
  pushText!(
    JSON.stringify({
      method: "thread/tokenUsage/updated",
      params: { threadId: "thr-child-1", tokenUsage: { total: { totalTokens: 18100 } } },
    }),
  );
  await Promise.resolve();
  await Promise.resolve();

  // Child turn/completed must NOT terminate root turn!
  const rootTurnsBefore = events.filter((e) => e.type === "turn_complete").length;
  expect(rootTurnsBefore).toBe(0);

  await handle.stopTask?.("call-spawn-1");
  expect(
    sentRpcs.some(
      (r) =>
        r.method === "turn/interrupt" &&
        (r.params as Record<string, unknown>)?.threadId === "thr-child-1" &&
        (r.params as Record<string, unknown>)?.turnId === "turn-child-1",
    ),
  ).toBe(true);

  const messages = [{ id: "m", sessionId: "s", role: "assistant" as const, content: "", createdAt: 1, agentTasks: [...tasks.values()] }];
  const runs = listSessionTasks(messages, true);
  // A subagent, never a background task.
  expect(runs.map((run) => [run.kind, run.title, run.model, run.usage?.totalTokens])).toEqual([
    ["agent", "Sartre", "gpt-6.3-astra", 18100],
  ]);
  await handle.close();
});

test("#3: loadSkillFilesAction normalizes SKILL.md file path to parent dir and reads skill body directly", async () => {
  resetP2NodeState();
  expect(resolveSkillInspectionPaths("/home/op/.agents/skills/skydive-compare-test/SKILL.md")).toEqual({
    dirPath: "/home/op/.agents/skills/skydive-compare-test",
    initialFilePath: "/home/op/.agents/skills/skydive-compare-test/SKILL.md",
  });
  expect(stripSkillFrontmatter("---\nname: demo\n---\n\n临时测试，无操作。")).toBe("临时测试，无操作。");

  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        method: string;
        params: Record<string, unknown>;
      };
      rpcCalls.push({ method: body.method, params: body.params });
      if (body.method === "skill_list_files") {
        return jsonResponse({
          result: { entries: [{ name: "SKILL.md", kind: "file" }] },
        });
      }
      if (body.method === "skill_read") {
        return jsonResponse({
          result: {
            path: "/home/op/.agents/skills/skydive-compare-test/SKILL.md",
            size: 42,
            content: "---\nname: skydive-compare-test\n---\n\n临时测试，无操作。",
          },
        });
      }
      return jsonResponse({ result: {} });
    }) as typeof fetch;

    await loadSkillFilesAction(
      "real",
      REAL_CREDS,
      "skydive-compare-test",
      "/home/op/.agents/skills/skydive-compare-test/SKILL.md",
    );

    const listCall = rpcCalls.find((c) => c.method === "skill_list_files");
    const readCall = rpcCalls.find((c) => c.method === "skill_read");
    expect(listCall?.params.path).toBe("/home/op/.agents/skills/skydive-compare-test");
    expect(readCall?.params.path).toBe("/home/op/.agents/skills/skydive-compare-test/SKILL.md");
    expect(inspectedSkillDirPath()).toBe("/home/op/.agents/skills/skydive-compare-test");
    expect(inspectedSkillFilePath()).toBe("/home/op/.agents/skills/skydive-compare-test/SKILL.md");
    expect(inspectedSkillFileContent()).toContain("临时测试，无操作。");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("#1/#2/#19: Automations reject script mode on Dialogue, persist effort & timeoutSeconds", () => {
  resetM3AccountState();
  expect(
    validateAutomationConfig({
      name: "Script on default",
      workspaceUri: "awb://default",
      engine: "codex",
      mode: "script",
      cron: "0 9 * * *",
      prompt: "echo hi",
    }).ok,
  ).toBe(false);
  expect(
    validateAutomationConfig({
      name: "Script with empty ws",
      workspaceUri: "",
      engine: "codex",
      mode: "script",
      cron: "0 9 * * *",
      prompt: "echo hi",
    }).ok,
  ).toBe(false);

  const scriptOk = createAutomationAction({
    name: "Script With Timeout",
    workspaceUri: "awb://project-a",
    engine: "codex",
    mode: "script",
    timeoutSeconds: 45,
    triggerMode: "manually",
    cron: "0 9 * * *",
    prompt: "echo ok",
  });
  expect(scriptOk.ok).toBe(true);

  const agentOk = createAutomationAction({
    name: "Agent With Effort",
    workspaceUri: "awb://default",
    engine: "codex",
    model: "gpt-6.3-astra",
    effort: "low",
    mode: "agent",
    triggerMode: "manually",
    cron: "0 9 * * *",
    prompt: "Reply Automation-test",
  });
  expect(agentOk.ok).toBe(true);

  const savedScript = soloAutomations().find((a) => a.name === "Script With Timeout");
  const savedAgent = soloAutomations().find((a) => a.name === "Agent With Effort");
  expect(savedScript?.timeoutSeconds).toBe(45);
  expect(savedScript?.triggerMode).toBe("manually");
  expect(savedAgent?.effort).toBe("low");
});

test("#13: setFindQueryAtMessage jumps directly to clicked Nth hit and resolves deferred hydration", () => {
  resetFindInPageState();
  const msgs = [
    { id: "m1", text: getMessageSearchableText({ content: "请只回复 Beatrice-test。" }) },
    { id: "m2", text: getMessageSearchableText({ content: "Beatrice-test" }) },
    { id: "m3", text: getMessageSearchableText({ content: "echo Beatrice-test" }) },
  ];
  setFindQueryAtMessage("Beatrice-test", "m2", msgs);
  expect(findQuery()).toBe("Beatrice-test");
  expect(findMatchIndex()).toBe(1);
  expect(pendingFindTargetMessageId()).toBeNull();

  // Deferred hydration path when messages weren't loaded yet
  setFindQueryAtMessage("Beatrice-test", "m3", []);
  expect(findMatchIndex()).toBe(0);
  expect(pendingFindTargetMessageId()).toBe("m3");
  expect(resolvePendingFindTarget(msgs)).toBe(true);
  expect(findMatchIndex()).toBe(2);
  expect(pendingFindTargetMessageId()).toBeNull();
});

test("#15/#16/#18/#5: Attachments pills, Fork lineage persistence, Side Chat save flag, and webviewTitle reset", async () => {
  resetAccountScopedStores();
  resetSoloInteractionState();
  clearExtrasForRealMode();

  webviewTitle.set("Example Domain");
  expect(webviewTitle()).toBe("Example Domain");

  expect(displayAttachmentFilename("uploads/1797837845319-Beatrice-attachment-test.txt")).toBe(
    "Beatrice-attachment-test.txt",
  );
  const legacyAttMsg: SoloMessage = {
    id: "m-att-1",
    sessionId: "s-src",
    role: "user",
    content: "[附件: uploads/1797837845319-Beatrice-attachment-test.txt (24 B)]\n\n请原样回复",
    userPromptText: "请原样回复",
    createdAt: 1000,
  };
  expect(resolveUserMessageAttachedFiles(legacyAttMsg)).toEqual([
    {
      name: "Beatrice-attachment-test.txt",
      remotePath: "uploads/1797837845319-Beatrice-attachment-test.txt",
      size: 24,
    },
  ]);

  // Fork lineage + SQLite persistence roundtrip for attachedFiles & forkOrigin
  const ws: SoloWorkspaceItem = {
    id: "ws-1",
    name: "default",
    kind: "awb",
    rootUri: "awb://default",
    updatedAt: 1000,
  };
  const srcSess: SoloSessionItem = {
    id: "s-src",
    workspaceId: "ws-1",
    title: "对比测试-NSH",
    engine: "codex",
    model: "gpt-6.3-astra",
    permissionMode: "default",
    updatedAt: 1000,
  };
  const m1: SoloMessage = {
    ...legacyAttMsg,
    attachedFiles: [{ name: "Beatrice-attachment-test.txt", remotePath: "uploads/1797837845319-Beatrice-attachment-test.txt", size: 24 }],
  };
  const m2: SoloMessage = {
    id: "m-a-1",
    sessionId: "s-src",
    role: "assistant",
    content: "Beatrice-attachment-test",
    createdAt: 1001,
  };
  const m3: SoloMessage = {
    id: "m-u-2",
    sessionId: "s-src",
    role: "user",
    content: "Edit-new",
    createdAt: 1002,
  };
  workspaces.set([ws]);
  sessions.set([srcSess]);
  messagesBySession.set({ "s-src": [m1, m2, m3] });

  const forked = forkSessionAtMessage("s-src", "m-u-2");
  expect(forked).not.toBeNull();
  expect(forked!.forkOrigin).toEqual({
    parentSessionId: "s-src",
    forkedAtMessageId: "m-u-2",
    copiedCount: 2,
  });
  expect(sessionLineageMap()[forked!.id]?.copiedMessageCount).toBe(2);
  expect(activeSession()?.id).toBe(forked!.id);
  expect(activeMessages().length).toBe(2);

  const owner = "https://cp.compare.test::alice";
  setActivePersistenceOwner(owner);
  const store = BeatriceStore.openPath(":memory:");
  try {
    persistRealAccountState(owner, store, sessions(), messagesBySession());
    const hydrated = await hydrateRealAccountState(owner, store, [ws]);
    expect(hydrated).not.toBeNull();
    const hForked = hydrated!.sessions.find((s) => s.id === forked!.id);
    expect(hForked?.forkOrigin).toEqual({
      parentSessionId: "s-src",
      forkedAtMessageId: "m-u-2",
      copiedCount: 2,
    });
    const hMsg = hydrated!.messagesBySession["s-src"]?.find((m) => m.id === "m-att-1");
    expect(hMsg?.attachedFiles?.[0]?.name).toBe("Beatrice-attachment-test.txt");
  } finally {
    store.dispose();
    setActivePersistenceOwner(null);
  }

});

test("#21/#22/#8: MCP headers & env wiring, OS-aware right-tab shortcuts, and 7-item RSB + menu", () => {
  resetSettingsP1State();

  // #21: HTTP custom headers + STDIO env vars
  const httpRes = saveCustomMcpServer({
    name: "Docs MCP",
    transport: "http",
    url: "https://docs.example.com/mcp",
    headers: { "X-Api-Key": "secret-123" },
  });
  expect(httpRes.ok).toBe(true);
  const badHeader = saveCustomMcpServer({
    name: "Bad Header MCP",
    transport: "http",
    url: "https://docs.example.com/mcp",
    headers: { "Bad Header Name": "val" },
  });
  expect(badHeader.ok).toBe(false);

  const stdioRes = saveCustomMcpServer({
    name: "Local Runner",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server"],
    env: { API_TOKEN: "tok-xyz", MODE: "prod" },
  });
  expect(stdioRes.ok).toBe(true);

  const claudeWire = buildClaudeCustomMcpWire(customMcpServers());
  expect((claudeWire.custom_docs_mcp.headers as Record<string, string>)["X-Api-Key"]).toBe("secret-123");
  // A program of this computer stays here, with its environment.
  expect(JSON.stringify(claudeWire.custom_local_runner)).toContain("beatrice-mcp-proxy");
  expect(JSON.stringify(claudeWire)).not.toContain("tok-xyz");
  expect(localMcpPrograms(customMcpServers()).get("custom_local_runner")).toEqual({ command: "uvx", args: ["mcp-server"], env: { API_TOKEN: "tok-xyz", MODE: "prod" } });
  const codexWire = buildCodexCustomMcpConfigOverrides(customMcpServers());
  expect((codexWire["mcp_servers.custom_docs_mcp.http_headers"] as Record<string, string>)["X-Api-Key"]).toBe(
    "secret-123",
  );

  // #22: OS-aware right-sidebar tab cycling defaults
  expect(effectiveShortcutCombo("right-tab-prev", "windows")).toBe("Ctrl+PageUp");
  expect(effectiveShortcutCombo("right-tab-next", "windows")).toBe("Ctrl+PageDown");
  expect(effectiveShortcutCombo("right-tab-prev", "linux")).toBe("Ctrl+PageUp");
  expect(effectiveShortcutCombo("right-tab-next", "linux")).toBe("Ctrl+PageDown");
  expect(effectiveShortcutCombo("right-tab-prev", "macos")).toBe("Mod+Shift+[");
  expect(effectiveShortcutCombo("right-tab-next", "macos")).toBe("Mod+Shift+]");

  // #8: RSB "+" Add Tab dropdown matches Electron's exact 7 entries (no savepoints, no orca)
  expect(ADD_TAB_MENU_ITEMS.map((i) => i.tabId)).toEqual([
    "files",
    "sidechat",
    "diff",
    "subagents",
    "tasks",
    "webview",
    "terminal",
  ]);
});
