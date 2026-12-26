/**
 * INPUT:  Host commands seeding real AppShell scenarios for Batch 11 M01–M05 (`DIFF-019` plus menu,
 *         `D-1913` Orca collaboration / Worker panel, narrow `NewChatHomeView`, `DIFF-020` / `D-56`
 *         0/7/8/20-tag session right-click menu, and `D-1958` user/assistant MessageActionBar hover).
 * OUTPUT: Mountable NSH harness running full real `AppShell` + `AppToastHost` for headless & GPUI tests.
 * POS:    Permanent Batch 11 high-frequency menus & actions harness (`src/protocol/fixtures/`).
 */
import { Clipboard, host, mount, signal, View } from "nsh";
import { Input } from "nsh/base";
import { setClipboardWriterForTesting } from "../../utils/clipboard";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { composerInputFocused } from "../../components/new-chat/composerEditorBus";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import {
  activeSession,
  activeSessionId,
  activeWorkspace,
  activeWorkspaceId,
  appMode,
  capabilitiesByEngine,
  composerDraft,
  connectionMode,
  credentials,
  isStreaming,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  messagesBySession,
  resetAccountScopedStores,
  rightSidebarOpen,
  rightSidebarTab,
  selectSoloSession,
  selectTheme,
  sessions,
  settingsOpen,
  settingsTab,
  workspaces,
} from "../../state/appStore";
import { setNativeStoreForTesting } from "../../state/app/coreSignals";
import {
  composerExtraDirsOpen,
  referenceDirsByWorkspace,
  soloView,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import {
  orcaTeamsByLead,
  orcaWorkers,
  resetOrcaState,
  workersForLead,
} from "../../state/orcaStore";
import { setActivePersistenceOwner } from "../../state/persistence";
import {
  TASK_TAG_COLOR_ORDER,
  resetTaskTagsState,
  sessionTagIds,
  taskTags,
  type TaskTagItem,
} from "../../state/taskTagsStore";
import { DEMO_CAPABILITIES, DEMO_CREDENTIALS, DEMO_FIXED_TS } from "../../transport/mockScenario";
import type { AgentEngine, SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import { BeatriceStore } from "beatrice-native";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

const probeOut = signal("");
let probeSeq = 0;
let lastCopiedText: string | null = null;

setClipboardWriterForTesting(async (text) => {
  lastCopiedText = text;
  try {
    return await Clipboard.writeText(text);
  } catch {
    return "written";
  }
});

function publishProbe(tag: string, data: unknown): void {
  probeSeq += 1;
  probeOut.set(JSON.stringify({ seq: probeSeq, tag, data }));
}

function buildSyntheticTags(count: number): TaskTagItem[] {
  const out: TaskTagItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const color = TASK_TAG_COLOR_ORDER[i % TASK_TAG_COLOR_ORDER.length]!;
    out.push({
      id: `b11-tag-${String(i + 1).padStart(2, "0")}`,
      name: i >= 7 ? `扩展标签-${String(i + 1).padStart(2, "0")}-超长名称测试` : `标签${i + 1}`,
      color,
    });
  }
  return out;
}

function seedScenario(opts: {
  mode?: "draft" | "active";
  connectionMode?: "real" | "demo";
  engine?: AgentEngine;
  workspace?: "awb" | "ssh" | "local";
  tagCount?: number;
  extraSidebarSessions?: number;
  theme?: "cindy-dark" | "cindy-light";
  rightSidebar?: boolean;
}): void {
  resetAccountScopedStores();
  resetOrcaState();
  resetTaskTagsState();
  setActivePersistenceOwner("b11-menu-owner");
  connectionMode.set(opts.connectionMode ?? "real");
  credentials.set({ ...DEMO_CREDENTIALS });
  appMode.set("solo");
  soloView.set("chat");
  settingsOpen.set(false);
  leftSidebarCollapsed.set(false);
  leftSidebarRail.set(false);
  leftSidebarWidth.set(260);
  rightSidebarOpen.set(Boolean(opts.rightSidebar));
  composerExtraDirsOpen.set(false);
  isStreaming.set(false);
  worktreeEnabled.set(false);
  worktreeDetectData.set({
    gitInstalled: true,
    isGitRepo: true,
    isInsideWorktree: false,
    currentBranch: "main",
    repoRoot: "/repo",
  });
  capabilitiesByEngine.set({
    "claude-code": { ...DEMO_CAPABILITIES["claude-code"] },
    codex: { ...DEMO_CAPABILITIES.codex },
  });
  selectTheme(opts.theme ?? "cindy-dark");

  const now = DEMO_FIXED_TS;
  const wsList: SoloWorkspaceItem[] = [
    {
      id: "ws-b11-awb",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: now,
    },
    {
      id: "ws-b11-ssh",
      name: "ssh://dev-227/srv/beatrice",
      kind: "ssh",
      rootUri: "ssh://dev-227/srv/beatrice",
      updatedAt: now - 60_000,
    },
    {
      id: "ws-b11-local",
      name: "local-sandbox",
      kind: "awb",
      rootUri: "/srv/local-sandbox",
      updatedAt: now - 120_000,
    },
  ];
  workspaces.set(wsList);

  const wsId =
    opts.workspace === "ssh"
      ? "ws-b11-ssh"
      : opts.workspace === "local"
        ? "ws-b11-local"
        : "ws-b11-awb";
  activeWorkspaceId.set(wsId);

  const engine = opts.engine ?? "claude-code";
  const model = engine === "codex" ? "gpt-5.4" : "claude-sonnet-4-6";

  const activeSess: SoloSessionItem = {
    id: "sess-b11-active",
    workspaceId: wsId,
    title: "B11 高频菜单与操作条验证",
    engine,
    model,
    permissionMode: "default",
    updatedAt: now - 3 * 60_000,
  };
  const draftSess: SoloSessionItem = {
    id: "sess-b11-draft",
    workspaceId: wsId,
    title: "新会话",
    engine,
    model,
    permissionMode: "default",
    updatedAt: now,
    ephemeralDraft: true,
  };

  const extraSessions: SoloSessionItem[] = [];
  const extraCount = opts.extraSidebarSessions ?? 0;
  for (let i = 0; i < extraCount; i += 1) {
    extraSessions.push({
      id: `sess-b11-row-${String(i + 1).padStart(2, "0")}`,
      workspaceId: wsId,
      title: `底部菜单验证会话 ${String(i + 1).padStart(2, "0")}`,
      engine: i % 2 === 0 ? "claude-code" : "codex",
      model: i % 2 === 0 ? "claude-sonnet-4-6" : "gpt-5.4",
      permissionMode: "default",
      updatedAt: now - (i + 5) * 60_000,
    });
  }

  sessions.set([activeSess, draftSess, ...extraSessions]);

  const msgs: SoloMessage[] = [
    {
      id: "b11-msg-u1",
      sessionId: "sess-b11-active",
      role: "user",
      content: "你好",
      createdAt: Date.now() - 180_000,
    },
    {
      id: "b11-msg-a1",
      sessionId: "sess-b11-active",
      role: "assistant",
      content: "收到，已完成第一轮核对，下面是详细说明与结构化对比结论，用于验证悬停操作条、时间与 Token 用量显示是否准确。",
      createdAt: Date.now() - 150_000,
      usage: { inputTokens: 2400, outputTokens: 850, costUsd: 0.024 },
    },
    {
      id: "b11-msg-u2",
      sessionId: "sess-b11-active",
      role: "user",
      content: "请再检查一下第二条用户消息的悬停区域、横移按钮和正文稳定性。",
      createdAt: Date.now() - 90_000,
    },
    {
      id: "b11-msg-a2",
      sessionId: "sess-b11-active",
      role: "assistant",
      content: "好的，已确认第二条助手回复。悬停在气泡或正文并横移至复制/分叉/更多按钮时，工具条应保持在原消息且正文位置不跳动。",
      createdAt: Date.now() - 60_000,
      usage: { inputTokens: 12000, outputTokens: 3400, costUsd: 0.12 },
    },
  ];
  const msgMap: Record<string, SoloMessage[]> = {
    "sess-b11-active": msgs,
    "sess-b11-draft": [],
  };
  for (const s of extraSessions) {
    msgMap[s.id] = [
      {
        id: `${s.id}-u1`,
        sessionId: s.id,
        role: "user",
        content: `消息 ${s.title}`,
        createdAt: Date.now() - 120_000,
      },
    ];
  }
  messagesBySession.set(msgMap);

  const count = opts.tagCount ?? 8;
  taskTags.set(buildSyntheticTags(count));
  sessionTagIds.set({});

  selectSoloSession(opts.mode === "draft" ? "sess-b11-draft" : "sess-b11-active");
  composerDraft.set("");
  lastCopiedText = null;
}

function readSnapshot() {
  const sess = activeSession();
  const ws = activeWorkspace();
  const sid = sess?.id ?? "";
  return {
    activeSessionId: activeSessionId(),
    activeWorkspaceRoot: ws?.rootUri ?? "",
    engine: sess?.engine ?? null,
    isDraft: Boolean(sess?.ephemeralDraft),
    permissionMode: sess?.permissionMode ?? null,
    planModeEnabled: Boolean(sess?.planModeEnabled),
    goalObjective: sess?.goal?.objective ?? null,
    composerDraft: composerDraft(),
    composerInputFocused: composerInputFocused(),
    composerExtraDirsOpen: composerExtraDirsOpen(),
    rightSidebarOpen: rightSidebarOpen(),
    rightSidebarTab: rightSidebarTab(),
    settingsOpen: settingsOpen(),
    settingsTab: settingsTab(),
    orcaTeamStatus: sid ? (orcaTeamsByLead()[sid]?.status ?? null) : null,
    orcaWorkers: sid
      ? workersForLead(sid).map((w) => ({
          id: w.id,
          label: w.label,
          engine: w.engine,
          focused: w.focused,
          archived: w.archived,
        }))
      : [],
    tagCatalogCount: taskTags().length,
    sessionTags: sid ? (sessionTagIds()[sid] ?? []) : [],
    allSessionTagIds: sessionTagIds(),
    refDirs: ws?.rootUri ? (referenceDirsByWorkspace()[ws.rootUri] ?? []) : [],
    lastCopiedText,
  };
}

host.on("cmd", (raw: unknown) => {
  const cmd = (raw ?? {}) as { op?: string; payload?: Record<string, unknown> };
  const p = cmd.payload ?? {};
  switch (cmd.op) {
    case "seed": {
      seedScenario({
        mode: (p.mode as "draft" | "active") ?? "active",
        connectionMode: (p.connectionMode as "real" | "demo") ?? "real",
        engine: (p.engine as AgentEngine) ?? "claude-code",
        workspace: (p.workspace as "awb" | "ssh" | "local") ?? "awb",
        tagCount: typeof p.tagCount === "number" ? p.tagCount : 8,
        extraSidebarSessions: typeof p.extraSidebarSessions === "number" ? p.extraSidebarSessions : 0,
        theme: (p.theme as "cindy-dark" | "cindy-light") ?? "cindy-dark",
        rightSidebar: Boolean(p.rightSidebar),
      });
      publishProbe("seed", readSnapshot());
      break;
    }
    case "set-engine": {
      const engine = (p.engine as AgentEngine) ?? "claude-code";
      const sid = activeSessionId();
      sessions.update((list) =>
        list.map((s) =>
          s.id === sid
            ? {
                ...s,
                engine,
                model: engine === "codex" ? "gpt-5.4" : "claude-sonnet-4-6",
              }
            : s,
        ),
      );
      if (typeof p.planModeSupported === "boolean") {
        capabilitiesByEngine.update((caps) => ({
          ...caps,
          [engine]: { ...caps[engine], planModeSupported: p.planModeSupported },
        }));
      }
      publishProbe("set-engine", readSnapshot());
      break;
    }
    case "set-draft": {
      composerDraft.set(String(p.text ?? ""));
      publishProbe("set-draft", readSnapshot());
      break;
    }
    case "set-tag-count": {
      const count = typeof p.count === "number" ? p.count : 0;
      taskTags.set(buildSyntheticTags(count));
      sessionTagIds.set({});
      publishProbe("set-tag-count", readSnapshot());
      break;
    }
    case "mark-active-as-worker": {
      const sid = activeSessionId();
      if (sid) {
        orcaWorkers.set([
          {
            id: "ow-self",
            teamId: "orca-parent",
            sessionId: sid,
            label: "worker-self",
            role: "Sub Worker",
            engine: "claude-code",
            model: "claude-sonnet-4-6",
            status: "idle",
            focused: true,
            archived: false,
            queue: [],
            messages: [],
          },
        ]);
      }
      publishProbe("mark-active-as-worker", readSnapshot());
      break;
    }
    case "close-settings": {
      settingsOpen.set(false);
      publishProbe("close-settings", readSnapshot());
      break;
    }
    case "read-state": {
      publishProbe("read-state", readSnapshot());
      break;
    }
    default:
      publishProbe("unknown", { op: cmd.op });
  }
});

seedScenario({ mode: "active", engine: "claude-code", workspace: "awb", tagCount: 8 });

mount(() => (
  <View testID="b11-menus-root" style={{ width: "100%", height: "100%", position: "relative" }}>
    <AppShell />
    <AppToastHost />
    <View
      style={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
    >
      <Input autoCorrect={false} testID="b11-probe-out" value={probeOut()} onChange={() => {}} />
    </View>
  </View>
));
