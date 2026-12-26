/**
 * INPUT:  `AppRoot` inside `<Window>` seeded with realistic reference-pack Batch 2 data
 *         (`#35–#42`: Solo Home blank draft on `awb://default` `"对话"`, `beatrice-client-nsh`
 *         & `对话` sidebar groups, `5h 100% · 周 94%` quota, 0 SSH hosts for `#37` warning toast,
 *         and Claude/Codex model catalogs matching `#42`).
 * OUTPUT: Graphical capture & parity test entry point (`scripts/refpack-batch2-capture-app.tsx`).
 * POS:    Isolated visual-parity capture harness (`scripts/`).
 */
import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "../src/app/AppRoot";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "../src/app/windowStateModel";
import { TITLE_BAR_HEIGHT } from "../src/components/layout/chromeLayoutModel";
import { setAppLocale, tr } from "../src/i18n";
import {
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  appMode,
  bootstrapApp,
  capabilitiesByEngine,
  connectionMode,
  credentials,
  messagesBySession,
  quotaStatus,
  rightSidebarOpen,
  sessions,
  settingsOpen,
  sidebarSearchQuery,
  spaces,
  sshHosts,
  teamInbox,
  workspaces,
} from "../src/state/appStore";
import { homeUsageDashboardEnabled, pluginsByEngine, soloView } from "../src/state/m3Store";
import { claudeSubUsage, codexSubUsage } from "../src/state/p2NodeStore";
import { inboxUnreadBySpace } from "../src/state/teamP2Store";
import { applyThemeById } from "../src/theme/themeStore";
import { applyVisualParityFixture } from "../src/protocol/fixtures/applyParityFixtures";

bootstrapApp();

const params = (host.params ?? {}) as {
  theme?: "cindy-light" | "cindy-dark";
  windowWidth?: number;
  windowHeight?: number;
  projectsEmpty?: boolean;
};

const initialTheme = params.theme === "cindy-dark" ? "cindy-dark" : "cindy-light";
const initialW = typeof params.windowWidth === "number" && params.windowWidth >= MIN_WINDOW_WIDTH ? params.windowWidth : 1018;
const initialH = typeof params.windowHeight === "number" && params.windowHeight >= MIN_WINDOW_HEIGHT ? params.windowHeight : 710;

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FIXED_NOW = 1_797_732_573_000;

function seedRefPackBatch2Data(): void {
  applyVisualParityFixture("populated", initialTheme);
  setAppLocale("zh-CN");
  applyThemeById(initialTheme);
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("chat");
  settingsOpen.set(false);
  rightSidebarOpen.set(false);
  homeUsageDashboardEnabled.set(false);
  sidebarSearchQuery.set("");
  sshHosts.set([]);

  credentials.set({
    controlPlaneUrl: "https://awb.beatrice.local",
    userId: "awb:alice",
    username: "alice",
    displayName: "Alice",
    nodeId: "node-cn-1",
    nodeUrl: "https://node-cn-1.beatrice.local",
    nodeAccessToken: "demo-token",
    nodeExpiresAt: FIXED_NOW + 24 * HOUR_MS,
  });

  quotaStatus.set({ used: 0, limit: 100, resetsAt: FIXED_NOW + 4 * HOUR_MS, exceeded: false });
  claudeSubUsage.set({
    available: true,
    fiveHour: { utilization: 0, resetsAt: FIXED_NOW + 4 * HOUR_MS },
    sevenDay: { utilization: 6, resetsAt: FIXED_NOW + 3 * DAY_MS },
  });
  codexSubUsage.set(null);

  capabilitiesByEngine.set({
    "claude-code": {
      engine: "claude-code",
      defaultModel: "claude-opus-5-5",
      hasFastMode: true,
      effortLevels: ["low", "medium", "high", "xhigh", "max"],
      availableModels: [
        {
          id: "claude-fable-5-2",
          label: "Claude Fable 5.2",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high", "xhigh", "max"],
          defaultEffort: "high",
          contextWindow: 1_000_000,
        },
        {
          id: "claude-haiku-5-5",
          label: "Claude Haiku 5.5",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "high",
          contextWindow: 200_000,
        },
        {
          id: "claude-sonnet-5-5",
          label: "Claude Sonnet 5.5",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high", "xhigh"],
          defaultEffort: "high",
          contextWindow: 200_000,
        },
        {
          id: "claude-opus-5-5",
          label: "Claude Opus 5.5",
          engine: "claude-code",
          isDefault: true,
          effortLevels: ["low", "medium", "high", "xhigh", "max"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
        {
          id: "claude-fable-5-1",
          label: "Claude Fable 5.1",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high", "xhigh", "max"],
          defaultEffort: "high",
          contextWindow: 1_000_000,
        },
        {
          id: "claude-opus-5",
          label: "Claude Opus 5",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high", "xhigh", "max"],
          defaultEffort: "high",
          contextWindow: 1_000_000,
        },
        {
          id: "claude-sonnet-5",
          label: "Claude Sonnet 5",
          engine: "claude-code",
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "high",
          contextWindow: 200_000,
        },
      ],
      permissionModes: ["default", "acceptEdits", "auto", "bypassPermissions"],
    },
    codex: {
      engine: "codex",
      defaultModel: "gpt-6.3-astra",
      hasFastMode: false,
      effortLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      availableModels: [
        {
          id: "gpt-6.3-astra",
          label: "GPT-6.3-Astra",
          engine: "codex",
          isDefault: true,
          effortLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
      ],
      permissionModes: ["default", "bypassPermissions"],
    },
  });

  workspaces.set(
    params.projectsEmpty
      ? [
          {
            id: "ws-default",
            name: "default",
            kind: "awb",
            rootUri: "awb://default",
            updatedAt: FIXED_NOW - 3 * DAY_MS,
          },
        ]
      : [
          {
            id: "ws-nsh",
            name: "beatrice-client-nsh",
            kind: "awb",
            rootUri: "awb://beatrice-client-nsh",
            updatedAt: FIXED_NOW - 3 * DAY_MS,
          },
          {
            id: "ws-default",
            name: "default",
            kind: "awb",
            rootUri: "awb://default",
            updatedAt: FIXED_NOW - 3 * DAY_MS,
          },
        ],
  );

  sessions.set([
    {
      id: "sess-draft-home",
      workspaceId: "ws-default",
      title: "新对话",
      engine: "claude-code",
      model: "claude-opus-5-5",
      effort: "medium",
      permissionMode: "bypassPermissions",
      ephemeralDraft: true,
      updatedAt: FIXED_NOW,
    },
    {
      id: "sess-nsh-advice",
      workspaceId: "ws-nsh",
      title: "beatrice-client-nsh项目改进建议",
      engine: "claude-code",
      model: "claude-opus-5-5",
      permissionMode: "bypassPermissions",
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-hello",
      workspaceId: "ws-default",
      title: "问候",
      engine: "claude-code",
      model: "claude-opus-5-5",
      permissionMode: "default",
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-gh-token",
      workspaceId: "ws-default",
      title: "GitHub令牌是否可行",
      engine: "claude-code",
      model: "claude-opus-5-5",
      permissionMode: "default",
      updatedAt: FIXED_NOW - 7 * DAY_MS,
    },
  ]);

  messagesBySession.set({
    "sess-draft-home": [],
    "sess-nsh-advice": [
      { id: "m-nsh-1", sessionId: "sess-nsh-advice", role: "user", content: "你好", createdAt: FIXED_NOW - 3 * DAY_MS },
    ],
    "sess-hello": [
      { id: "m-h-1", sessionId: "sess-hello", role: "user", content: "你好", createdAt: FIXED_NOW - 3 * DAY_MS },
    ],
    "sess-gh-token": [
      { id: "m-g-1", sessionId: "sess-gh-token", role: "user", content: "这个用 github token 可以吗", createdAt: FIXED_NOW - 7 * DAY_MS },
    ],
  });

  spaces.set([{ id: "sp-demo", name: "demo", slug: "demo", issue_prefix: "DEMO", role: "owner" }]);
  activeSpaceId.set("sp-demo");
  teamInbox.set([]);
  inboxUnreadBySpace.set({});
  pluginsByEngine.set({ "claude-code": [], codex: [] });
  activeWorkspaceId.set("ws-default");
  activeSessionId.set("sess-draft-home");
}

seedRefPackBatch2Data();

const ready = signal(false);
setTimeout(() => ready.set(true), 0);

mount(() => (
  <Window
    id="main"
    title={tr("app.title")}
    defaultSize={{ width: initialW, height: initialH }}
    minSize={{ width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }}
    frame="default"
    shadow={true}
    titleBar={{ style: "hidden", height: TITLE_BAR_HEIGHT }}
    closeOnPress={false}
  >
    <If
      when={ready()}
      else={
        <View testID="refpack-b2-booting" style={{ flex: 1 }}>
          <Text>booting</Text>
        </View>
      }
    >
      <AppRoot />
    </If>
  </Window>
));
