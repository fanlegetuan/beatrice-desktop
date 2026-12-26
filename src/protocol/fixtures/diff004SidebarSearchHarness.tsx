/**
 * INPUT:  Host messages seeding title-only, body-only, pinned, collapsed-workspace,
 *         attachment-prefixed, and unloaded-remote-history Solo sessions, plus simulating
 *         remote history hydration on session open.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />`
 *         for verifying every `DIFF-004` Sidebar Search contract against Electron reference scope.
 * POS:    Test-only fixture for `src/protocol/diff004SidebarSearch.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { sidebarSearchFocused } from "../../components/sidebar/SidebarTopNav";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  collapsedWorkspaceIds,
  connectionMode,
  messagesBySession,
  rightSidebarOpen,
  sessions,
  settingsOpen,
  sidebarSearchQuery,
  workspaces,
} from "../../state/app/coreSignals";
import { pinnedSessionsList, sessionsForWorkspace } from "../../state/app/workspaceActions";
import {
  homeUsageDashboardEnabled,
  showArchivedSessions,
  soloSidebarViewMode,
  soloView,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);
worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

const stateTick = signal(0);

function seedDataset(): void {
  const now = Date.now();
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("chat");
  soloSidebarViewMode.set("projects");
  showArchivedSessions.set(false);
  settingsOpen.set(false);
  rightSidebarOpen.set(false);
  sidebarSearchQuery.set("");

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
      name: "collapsed-project",
      kind: "awb",
      rootUri: "awb://collapsed-project",
      updatedAt: now - 2000,
    },
  ]);
  activeWorkspaceId.set("ws-main");
  collapsedWorkspaceIds.set({ "ws-collapsed": true });

  sessions.set([
    {
      id: "sess-title-only",
      workspaceId: "ws-main",
      title: "Alpha 架构评审",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 1000,
    },
    {
      id: "sess-body-only",
      workspaceId: "ws-main",
      title: "日常跟进记录",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 2000,
    },
    {
      id: "sess-remote-unloaded",
      workspaceId: "ws-main",
      title: "远端历史待拉取",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      serverSessionId: "srv-remote-unloaded-1",
      updatedAt: now - 3000,
    },
    {
      id: "sess-attached-meta",
      workspaceId: "ws-main",
      title: "附件发送验证",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 4000,
    },
    {
      id: "sess-collapsed-body",
      workspaceId: "ws-collapsed",
      title: "折叠目录任务",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 5000,
    },
    {
      id: "sess-pinned-body",
      workspaceId: "ws-main",
      title: "置顶日常单",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      pinned: true,
      updatedAt: now - 6000,
    },
  ]);
  activeSessionId.set("sess-title-only");

  messagesBySession.set({
    "sess-title-only": [
      {
        id: "m-title-1",
        sessionId: "sess-title-only",
        role: "user",
        content: "常规进度同步，无特殊词条",
        createdAt: now - 10_000,
      },
    ],
    "sess-body-only": [
      {
        id: "m-body-1",
        sessionId: "sess-body-only",
        role: "user",
        content: "请帮我排查 QuantumCacheToken 在量子缓存里的命中率",
        createdAt: now - 9_000,
      },
      {
        id: "m-body-2",
        sessionId: "sess-body-only",
        role: "assistant",
        content: "已定位到缓存分片索引偏移。",
        createdAt: now - 8_000,
      },
    ],
    // Intentionally empty locally: simulates unloaded remote server transcript
    "sess-remote-unloaded": [],
    "sess-attached-meta": [
      {
        id: "m-att-1",
        sessionId: "sess-attached-meta",
        role: "user",
        content: "[附件: uploads/secret-meta-path.txt (12 B)]\n\n正文可见词条可见",
        userPromptText: "正文可见词条可见",
        createdAt: now - 7_000,
      },
    ],
    "sess-collapsed-body": [
      {
        id: "m-col-1",
        sessionId: "sess-collapsed-body",
        role: "assistant",
        content: "折叠项目日志包含 QuantumCacheToken 排查记录",
        createdAt: now - 6_000,
      },
    ],
    "sess-pinned-body": [
      {
        id: "m-pin-1",
        sessionId: "sess-pinned-body",
        role: "assistant",
        content: "置顶对话中的独有正文词 PinBodyOnlyKeyword",
        createdAt: now - 5_000,
      },
    ],
  });

  stateTick.set(stateTick() + 1);
}

seedDataset();

host.on("reset", () => {
  seedDataset();
});

host.on("hydrate-remote-session", () => {
  const now = Date.now();
  messagesBySession.update((prev) => ({
    ...prev,
    "sess-remote-unloaded": [
      {
        id: "m-remote-1",
        sessionId: "sess-remote-unloaded",
        role: "assistant",
        content: "远端拉取完成的记录包含 RemoteTranscriptOnlyKeyword",
        createdAt: now - 1000,
      },
    ],
  }));
  stateTick.set(stateTick() + 1);
});

host.on("set-query", (raw) => {
  sidebarSearchQuery.set(String(raw ?? ""));
  stateTick.set(stateTick() + 1);
});

function probeJson(): string {
  stateTick();
  return JSON.stringify({
    query: sidebarSearchQuery(),
    focused: sidebarSearchFocused(),
    activeSessionId: activeSessionId(),
    collapsedWs: Boolean(collapsedWorkspaceIds()["ws-collapsed"]),
    mainIds: sessionsForWorkspace("ws-main").map((s) => s.id),
    collapsedIds: sessionsForWorkspace("ws-collapsed").map((s) => s.id),
    pinnedIds: pinnedSessionsList().map((s) => s.id),
  });
}

function Harness() {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="diff004-probe-json" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
