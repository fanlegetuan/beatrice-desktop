/**
 * INPUT:  Host messages switching mode, opening Settings/Terminal, rebinding shortcuts,
 *         or inspecting active search filter/sort/order state.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />`
 *         with active, archived, pinned, Claude/Codex, multi-age, and 2-workspace sessions
 *         to verify all `DIFF-004` parity requirements (archived default, independent filter/sort
 *         menu, fuzzyTitleMatch, body substring boundary, and Mod+/ vs Mod+K compatibility).
 * POS:    Test-only fixture for `src/protocol/diff004SidebarSearchParity.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { sidebarSearchFocused } from "../../components/sidebar/SidebarTopNav";
import {
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  appMode,
  closeSettings,
  collapsedWorkspaceIds,
  connectionMode,
  leftSidebarCollapsed,
  messagesBySession,
  openSettingsAt,
  openTerminalFromShortcut,
  rightSidebarOpen,
  sessions,
  settingsOpen,
  sidebarSearchQuery,
  spaces,
  workspaces,
} from "../../state/appStore";
import { commandPaletteOpen } from "../../state/commandPaletteStore";
import {
  homeUsageDashboardEnabled,
  showArchivedSessions,
  soloSidebarViewMode,
  soloView,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import {
  effectiveShortcutCombo,
  resetAllShortcutOverrides,
  setShortcutOverrideAction,
  type ShortcutChange,
} from "../../state/settingsP1Store";
import {
  resetSidebarSearchState,
  sidebarSearchActiveFilterCount,
  sidebarSearchAgentFilter,
  sidebarSearchLastActivityFilter,
  sidebarSearchMenuOpen,
  sidebarSearchProjectSelection,
  sidebarSearchSortBy,
  sidebarSearchStatusFilter,
} from "../../state/sidebarSearchStore";
import { terminalInputFocused } from "../../state/terminalDockStore";
import { pinnedSessionsList, sessionsForWorkspace } from "../../state/app/workspaceActions";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);
worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

const DAY_MS = 24 * 60 * 60 * 1000;
const stateTick = signal(0);
let lastRebindResult: ShortcutChange | null = null;

function seedParityDataset(): void {
  const now = Date.now();
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("chat");
  soloSidebarViewMode.set("projects");
  showArchivedSessions.set(false);
  settingsOpen.set(false);
  commandPaletteOpen.set(false);
  rightSidebarOpen.set(false);
  terminalInputFocused.set(false);
  sidebarSearchQuery.set("");
  resetSidebarSearchState();
  resetAllShortcutOverrides();
  lastRebindResult = null;

  spaces.set([
    {
      id: "space-search",
      name: "Beatrice Core",
      slug: "beatrice-core",
      role: "owner",
      issue_prefix: "BC",
    },
  ]);
  activeSpaceId.set("space-search");

  workspaces.set([
    {
      id: "ws-main",
      name: "alpha-project",
      kind: "awb",
      rootUri: "awb://alpha-project",
      updatedAt: now - 1000,
    },
    {
      id: "ws-collapsed",
      name: "beta-project",
      kind: "awb",
      rootUri: "awb://beta-project",
      updatedAt: now - 2000,
    },
  ]);
  activeWorkspaceId.set("ws-main");
  collapsedWorkspaceIds.set({ "ws-collapsed": true });

  sessions.set([
    {
      id: "sess-title-alpha",
      workspaceId: "ws-main",
      title: "Alpha 架构评审",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 60 * 60 * 1000, // 1h ago
    },
    {
      id: "sess-scattered-alpha",
      workspaceId: "ws-main",
      title: "A note about planning app",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 5 * 60 * 1000, // 5m ago (newer than Alpha, but scattered match for "apa")
    },
    {
      id: "sess-archived-codex",
      workspaceId: "ws-main",
      title: "ArchivedSample Codex 归档任务",
      engine: "codex",
      model: "gpt-5.4",
      permissionMode: "default",
      archived: true,
      updatedAt: now - 5 * DAY_MS, // 5d ago
    },
    {
      id: "sess-body-old",
      workspaceId: "ws-main",
      title: "普通跟进记录",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 40 * DAY_MS, // 40d ago
    },
    {
      id: "sess-codex-collapsed",
      workspaceId: "ws-collapsed",
      title: "Alpha Codex 折叠任务",
      engine: "codex",
      model: "gpt-5.4",
      permissionMode: "default",
      updatedAt: now - 2 * 60 * 60 * 1000, // 2h ago
    },
    {
      id: "sess-pinned-active",
      workspaceId: "ws-main",
      title: "Alpha 置顶任务",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      pinned: true,
      updatedAt: now - 2 * DAY_MS, // 2d ago
    },
    {
      id: "sess-remote-unloaded",
      workspaceId: "ws-main",
      title: "远端未拉取会话",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      serverSessionId: "srv-unloaded-99",
      updatedAt: now - 3 * 60 * 60 * 1000,
    },
  ]);
  activeSessionId.set("sess-title-alpha");

  messagesBySession.set({
    "sess-title-alpha": [
      {
        id: "m-1",
        sessionId: "sess-title-alpha",
        role: "user",
        content: "统一排查公共词条 CommonHitTerm",
        createdAt: now - 60 * 60 * 1000,
      },
    ],
    "sess-scattered-alpha": [
      {
        id: "m-2",
        sessionId: "sess-scattered-alpha",
        role: "assistant",
        content: "散落标题测试正文",
        createdAt: now - 5 * 60 * 1000,
      },
    ],
    "sess-archived-codex": [
      {
        id: "m-3",
        sessionId: "sess-archived-codex",
        role: "user",
        content: "归档对话命中 CommonHitTerm 且仅在归档中存在 ArchivedBodySecret",
        createdAt: now - 5 * DAY_MS,
      },
    ],
    "sess-body-old": [
      {
        id: "m-4",
        sessionId: "sess-body-old",
        role: "assistant",
        content: "正文包含 CommonHitTerm 与 QuantumCacheToken 用于测试非连续不应命中正文",
        createdAt: now - 40 * DAY_MS,
      },
    ],
    "sess-codex-collapsed": [
      {
        id: "m-5",
        sessionId: "sess-codex-collapsed",
        role: "user",
        content: "折叠目录 Codex 会话包含 CommonHitTerm",
        createdAt: now - 2 * 60 * 60 * 1000,
      },
    ],
    "sess-pinned-active": [
      {
        id: "m-6",
        sessionId: "sess-pinned-active",
        role: "user",
        content: "置顶活跃会话包含 CommonHitTerm",
        createdAt: now - 2 * DAY_MS,
      },
    ],
    "sess-remote-unloaded": [],
  });

  stateTick.set(stateTick() + 1);
}

seedParityDataset();

host.on("set-mode", (raw) => {
  appMode.set(raw === "team" ? "team" : "solo");
  stateTick.set(stateTick() + 1);
});

host.on("set-settings-open", (raw) => {
  if (raw) openSettingsAt("shortcuts");
  else closeSettings();
  stateTick.set(stateTick() + 1);
});

host.on("focus-terminal", (raw) => {
  if (raw) {
    openTerminalFromShortcut();
    terminalInputFocused.set(true);
  } else {
    terminalInputFocused.set(false);
  }
  stateTick.set(stateTick() + 1);
});

host.on("rebind-shortcut", (raw) => {
  const { id, combo } = (raw ?? {}) as { id: string; combo: string | null };
  lastRebindResult = setShortcutOverrideAction(id, combo);
  stateTick.set(stateTick() + 1);
});

host.on("set-query", (raw) => {
  sidebarSearchQuery.set(String(raw ?? ""));
  stateTick.set(stateTick() + 1);
});

function probeJson(): string {
  stateTick();
  return JSON.stringify({
    appMode: appMode(),
    query: sidebarSearchQuery(),
    focused: sidebarSearchFocused(),
    menuOpen: sidebarSearchMenuOpen(),
    commandPaletteOpen: commandPaletteOpen(),
    settingsOpen: settingsOpen(),
    terminalInputFocused: terminalInputFocused(),
    showArchivedSessions: showArchivedSessions(),
    collapsedBeta: Boolean(collapsedWorkspaceIds()["ws-collapsed"]),
    activeSessionId: activeSessionId(),
    sortBy: sidebarSearchSortBy(),
    statusFilter: sidebarSearchStatusFilter(),
    agentFilter: sidebarSearchAgentFilter(),
    activityFilter: sidebarSearchLastActivityFilter(),
    projectFilter: sidebarSearchProjectSelection(),
    activeFilterCount: sidebarSearchActiveFilterCount(),
    searchCombo: effectiveShortcutCombo("solo-sidebar-search"),
    paletteCombo: effectiveShortcutCombo("command-palette"),
    toggleSidebarCombo: effectiveShortcutCombo("toggle-sidebar"),
    leftSidebarCollapsed: leftSidebarCollapsed(),
    lastRebindResult,
    mainOrder: sessionsForWorkspace("ws-main").map((s) => s.id),
    collapsedOrder: sessionsForWorkspace("ws-collapsed").map((s) => s.id),
    pinnedOrder: pinnedSessionsList().map((s) => s.id),
  });
}

function Harness() {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="diff004-parity-probe" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
