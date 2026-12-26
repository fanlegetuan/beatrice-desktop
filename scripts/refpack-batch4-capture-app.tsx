/**
 * [INPUT]: `AppRoot` inside `<Window>` seeded with Reference-Pack Batch 4 data (`#01–#09`:
 *          Automations empty state + 6 Electron templates, 760px Create Automation modal,
 *          Plugins empty state + 3-card Add Plugin modal + URL import form,
 *          Skills empty state + 4-card Add Skill modal + Manual SKILL.md form).
 * [OUTPUT]: Graphical capture & parity test entry point (`scripts/refpack-batch4-capture-app.tsx`).
 * [POS]: Isolated visual-parity capture harness (`scripts/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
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
import {
  DEFAULT_SOLO_AUTOMATION_TEMPLATES,
  automationTemplates,
  homeUsageDashboardEnabled,
  personalSkills,
  pluginsByEngine,
  soloAutomations,
  soloView,
} from "../src/state/m3Store";
import { claudeSubUsage, codexSubUsage } from "../src/state/p2NodeStore";
import { inboxUnreadBySpace } from "../src/state/teamP2Store";
import { applyThemeById } from "../src/theme/themeStore";
import { applyVisualParityFixture } from "../src/protocol/fixtures/applyParityFixtures";

bootstrapApp();

const params = (host.params ?? {}) as {
  theme?: "cindy-light" | "cindy-dark";
  windowWidth?: number;
  windowHeight?: number;
};

const initialTheme = params.theme === "cindy-dark" ? "cindy-dark" : "cindy-light";
const initialW =
  typeof params.windowWidth === "number" && params.windowWidth >= MIN_WINDOW_WIDTH
    ? params.windowWidth
    : 1018;
const initialH =
  typeof params.windowHeight === "number" && params.windowHeight >= MIN_WINDOW_HEIGHT
    ? params.windowHeight
    : 710;

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FIXED_NOW = 1_797_732_573_000;

function seedRefPackBatch4Data(): void {
  applyVisualParityFixture("empty", initialTheme);
  setAppLocale("zh-CN");
  applyThemeById(initialTheme);
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("automations");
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

  const fixedSec = Math.floor(FIXED_NOW / 1000);
  quotaStatus.set({ used: 0, limit: 100, resetsAt: FIXED_NOW + 3 * DAY_MS, exceeded: false });
  claudeSubUsage.set({
    available: true,
    planDisplayName: "Claude Max",
    fiveHour: { utilization: 0, resetsAt: fixedSec + 5 * 3600 },
    sevenDay: { utilization: 6, resetsAt: fixedSec + 3 * 86400 },
    updatedAt: FIXED_NOW,
  });
  codexSubUsage.set(null);

  capabilitiesByEngine.set({
    "claude-code": {
      engine: "claude-code",
      defaultModel: "claude-sonnet-4-6",
      hasFastMode: false,
      effortLevels: ["low", "medium", "high"],
      availableModels: [
        {
          id: "claude-sonnet-4-6",
          label: "Claude Sonnet 4.6",
          engine: "claude-code",
          isDefault: true,
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
      ],
      permissionModes: ["default", "acceptEdits", "auto", "bypassPermissions"],
    },
    codex: {
      engine: "codex",
      defaultModel: "gpt-5.4",
      hasFastMode: false,
      effortLevels: ["low", "medium", "high"],
      availableModels: [
        {
          id: "gpt-5.4",
          label: "GPT-5.4",
          engine: "codex",
          isDefault: true,
          effortLevels: ["low", "medium", "high"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
        },
      ],
      permissionModes: ["default", "bypassPermissions"],
    },
  });

  workspaces.set([
    {
      id: "ws-beatrice",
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
  ]);

  sessions.set([
    {
      id: "sess-nsh-improve",
      workspaceId: "ws-beatrice",
      title: "beatrice-client-nsh项目改进建议",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      effort: "medium",
      permissionMode: "default",
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-greet",
      workspaceId: "ws-default",
      title: "问候",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      effort: "medium",
      permissionMode: "default",
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-github",
      workspaceId: "ws-default",
      title: "GitHub令牌是否可行",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      effort: "medium",
      permissionMode: "default",
      updatedAt: FIXED_NOW - 7 * DAY_MS,
    },
  ]);

  spaces.set([{ id: "sp-demo", name: "demo", slug: "demo", issue_prefix: "DEMO", role: "owner" }]);
  messagesBySession.set({
    "sess-nsh-improve": [
      { id: "m-b4-1", sessionId: "sess-nsh-improve", role: "user", content: "改进建议", createdAt: FIXED_NOW - 3 * DAY_MS },
    ],
    "sess-greet": [
      { id: "m-b4-2", sessionId: "sess-greet", role: "user", content: "你好", createdAt: FIXED_NOW - 3 * DAY_MS },
    ],
    "sess-github": [
      { id: "m-b4-3", sessionId: "sess-github", role: "user", content: "这个用 github token 可以吗", createdAt: FIXED_NOW - 7 * DAY_MS },
    ],
  });
  activeSpaceId.set("sp-demo");
  teamInbox.set([]);
  inboxUnreadBySpace.set({});
  soloAutomations.set([]);
  automationTemplates.set([...DEFAULT_SOLO_AUTOMATION_TEMPLATES]);
  pluginsByEngine.set({ "claude-code": [], codex: [] });
  personalSkills.set([]);
  activeWorkspaceId.set("ws-default");
  activeSessionId.set("sess-greet");
}

seedRefPackBatch4Data();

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
        <View testID="refpack-b4-booting" style={{ flex: 1 }}>
          <Text>booting</Text>
        </View>
      }
    >
      <AppRoot />
    </If>
  </Window>
));
