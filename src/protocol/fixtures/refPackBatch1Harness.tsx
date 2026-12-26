/**
 * INPUT:  Host commands controlling mode, quota usage, viewport features, and model catalogs.
 * OUTPUT: Real `<AppShell />` harness seeding reference-pack Batch 1 data (`#48–#52`, narrow/wide
 *         quota placement, Team narrow FAB visibility, 2-step archive, `#48` search snippets,
 *         `#49` 5-row cascading filter, `#50` space switcher, `#51–#52` TeamOnboardingView).
 * POS:    Test fixture (`src/protocol/fixtures/`) for `refPackBatch1Parity.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { initI18n } from "../../i18n";
import {
  activeSessionId,
  activeSpaceId,
  activeTeamNav,
  activeWorkspaceId,
  appMode,
  capabilitiesByEngine,
  connectionMode,
  messagesBySession,
  quotaStatus,
  sessions,
  settingsOpen,
  sidebarSearchQuery,
  spaces,
  workspaces,
} from "../../state/appStore";
import { findBarOpen, findQuery } from "../../state/findInPageStore";
import { homeUsageDashboardEnabled, soloView } from "../../state/m3Store";
import { claudeSubUsage, codexSubUsage } from "../../state/p2NodeStore";
import { teamFloatingChatOpen } from "../../state/teamChatWindowStore";
import { initThemeSystem } from "../../theme/themeStore";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);

const stateTick = signal(0);
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

function seedBatch1(): void {
  const now = Date.now();
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("chat");
  settingsOpen.set(false);
  sidebarSearchQuery.set("");
  teamFloatingChatOpen.set(false);

  quotaStatus.set({ used: 0, limit: 100, resetsAt: now + 4 * HOUR_MS, exceeded: false });
  claudeSubUsage.set({
    available: true,
    fiveHour: { utilization: 0, resetsAt: now + 4 * HOUR_MS },
    sevenDay: { utilization: 6, resetsAt: now + 3 * DAY_MS },
  });
  codexSubUsage.set(null);

  capabilitiesByEngine.set({
    "claude-code": {
      engine: "claude-code",
      defaultModel: "claude-opus-4-6",
      hasFastMode: true,
      effortLevels: ["low", "medium", "high", "max"],
      availableModels: [
        {
          id: "claude-opus-4-6",
          label: "Claude Opus 4.6",
          engine: "claude-code",
          isDefault: true,
          effortLevels: ["low", "medium", "high", "max"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
        {
          id: "claude-sonnet-4-6",
          label: "Claude Sonnet 4.6",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "medium",
          contextWindow: 200_000,
        },
      ],
      permissionModes: ["default", "acceptEdits", "plan", "bypassPermissions"],
    },
    codex: {
      engine: "codex",
      defaultModel: "gpt-5.4",
      hasFastMode: false,
      effortLevels: ["none", "minimal", "low", "medium", "high", "xhigh"],
      availableModels: [
        {
          id: "gpt-5.4",
          label: "GPT-5.4",
          engine: "codex",
          isDefault: true,
          effortLevels: ["none", "minimal", "low", "medium", "high", "xhigh"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
        {
          id: "gpt-5.4-mini",
          label: "GPT-5.4-Mini",
          engine: "codex",
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "medium",
          contextWindow: 400_000,
        },
      ],
      permissionModes: ["default", "bypassPermissions"],
    },
  });

  workspaces.set([
    { id: "ws-nsh", name: "beatrice-client-nsh", kind: "awb", rootUri: "awb://beatrice-client-nsh", updatedAt: now },
    { id: "ws-default", name: "default", kind: "awb", rootUri: "awb://default", updatedAt: now - DAY_MS },
  ]);

  sessions.set([
    {
      id: "sess-gh-token",
      workspaceId: "ws-default",
      title: "GitHub令牌是否可行",
      engine: "claude-code",
      model: "claude-opus-4-6",
      permissionMode: "default",
      updatedAt: now - 7 * DAY_MS,
    },
    {
      id: "sess-nsh-advice",
      workspaceId: "ws-nsh",
      title: "beatrice-client-nsh项目改进建议",
      engine: "claude-code",
      model: "claude-opus-4-6",
      permissionMode: "default",
      updatedAt: now - 3 * DAY_MS,
    },
  ]);

  messagesBySession.set({
    "sess-gh-token": [
      {
        id: "m-gh-1",
        sessionId: "sess-gh-token",
        role: "assistant",
        content: "**不行。** 这里要填 GitLab 的访问令牌，GitHub 的不能直接复用。",
        createdAt: now - 7 * DAY_MS,
      },
      {
        id: "m-gh-2",
        sessionId: "sess-gh-token",
        role: "user",
        content: "这个用 github token 可以吗",
        createdAt: now - 7 * DAY_MS + 60_000,
      },
    ],
    "sess-nsh-advice": [
      {
        id: "m-nsh-1",
        sessionId: "sess-nsh-advice",
        role: "assistant",
        content: "**推送失败了：当前环境没有 GitHub 登录凭证。** 执行 git push 需要先配置 token。",
        createdAt: now - 7 * DAY_MS,
      },
      {
        id: "m-nsh-2",
        sessionId: "sess-nsh-advice",
        role: "assistant",
        content: "beatrice-client-nsh 是我根据 https://github.com/fanleg/beatrice 迁移的。",
        createdAt: now - 7 * DAY_MS + 10_000,
      },
      {
        id: "m-nsh-3",
        sessionId: "sess-nsh-advice",
        role: "assistant",
        content: "bundle 文件在 /data/operators/alice/github/patch.bundle",
        createdAt: now - 7 * DAY_MS + 20_000,
      },
      {
        id: "m-nsh-4",
        sessionId: "sess-nsh-advice",
        role: "assistant",
        content: "另外 github actions workflow 监听 master 分支。",
        createdAt: now - 7 * DAY_MS + 30_000,
      },
      {
        id: "m-nsh-5",
        sessionId: "sess-nsh-advice",
        role: "assistant",
        content: "第五条 github 匹配记录，用于验证折叠展开。",
        createdAt: now - 7 * DAY_MS + 40_000,
      },
    ],
  });

  spaces.set([
    {
      id: "sp-demo",
      name: "demo",
      slug: "demo",
      issue_prefix: "DEMO",
      role: "owner",
    },
  ]);
  activeSpaceId.set("sp-demo");
  activeWorkspaceId.set("ws-nsh");
  activeSessionId.set("sess-nsh-advice");
  stateTick.set(stateTick() + 1);
}

seedBatch1();

host.on("set-mode", (raw) => {
  appMode.set(raw === "team" ? "team" : "solo");
  stateTick.set(stateTick() + 1);
});

host.on("set-team-nav", (raw) => {
  activeTeamNav.set(raw as ReturnType<typeof activeTeamNav>);
  stateTick.set(stateTick() + 1);
});

function probeJson(): string {
  stateTick();
  return JSON.stringify({
    appMode: appMode(),
    activeTeamNav: activeTeamNav(),
    activeSessionId: activeSessionId(),
    findBarOpen: findBarOpen(),
    findBarQuery: findQuery(),
    archivedIds: sessions().filter((s) => s.archived).map((s) => s.id),
    teamFloatingChatOpen: teamFloatingChatOpen(),
  });
}

function Harness() {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="refpack-b1-probe" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
