/**
 * INPUT:  `AppRoot` inside `<Window>` seeded with realistic reference-pack Batch 3 data
 *         (`#43–#47`: active Solo session `GitHub令牌是否可行` on `awb://default` with collapsed/expanded
 *         WorkGroup thinking, 3-group header `···` menu, active `+` menu, `5小时 剩余 100% | 3天 剩余 94% | 本任务 28.1k tokens`,
 *         and missing/foreign workspace session `beatrice-client-nsh项目改进建议` with inline file-link chip,
 *         warm-beige read-only banner, disabled composer, and `本任务 $23.23` + 23% context ring).
 * OUTPUT: Graphical capture & parity test entry point (`scripts/refpack-batch3-capture-app.tsx`).
 * POS:    Isolated visual-parity capture harness (`scripts/`).
 */
import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "../src/app/AppRoot";
import { SoloSessionWindowHost } from "../src/app/SoloSessionWindowHost";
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
import { claudeSubUsage, codexSubUsage, sessionTokenTotalsById } from "../src/state/p2NodeStore";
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

const GITHUB_TOKEN_MARKDOWN = [
  "**不行**。这里要填 **GitLab** 的访问令牌。GitHub token 只在 github.com 上有效，GitLab 实例不认它，填进去连接会失败。",
  "",
  "**GitLab 访问令牌的获取方法：**",
  "",
  "1. 登录你的 GitLab 实例（就是「实例地址」里填的那个，比如 `https://gitlab.example.com`；如果用的是官方 SaaS，就填 `https://gitlab.com`）",
  "2. 点右上角头像 → **Preferences / 偏好设置** → 左侧 **Access Tokens / 访问令牌**（也可以直接打开 `<实例地址>/-/user_settings/personal_access_tokens`）",
  "3. 点 **Add new token**，填好名称和过期时间，再勾选权限：",
  "   - 只需要把 MR 关联到任务：勾 `read_api`",
  "   - 还要用这个连接「在 GitLab 上新建」仓库：勾 `api`",
  "4. 创建后复制令牌（一般以 `glpat-` 开头，只显示这一次），粘贴到「访问令牌」框里",
  "",
  "如果你的代码其实托管在 GitHub 上，就不要用这个弹窗，去找平台里「连接 GitHub」的入口。",
].join("\n");

const FOREIGN_WS_ASSISTANT_1 = [
  "推送用的 bundle 文件在 [/data/operators/alice/workspaces/patch.bundle](/data/operators/alice/workspaces/patch.bundle)，按上次给的命令在有权限的机器上推送即可。",
  "",
  "`.github/workflows/ci.yml` 只在推送到 `main` 时触发，而主分支是 `master`，所以直接推 `master` 时 CI 不会跑，有空可以把它改成 `master`。",
  "",
  "以后想按路线图继续推进，可以开启目标模式，粘贴 `docs/PARITY-ROADMAP-PROMPT.md` 里的主提示词。",
].join("\n");

const FOREIGN_WS_ASSISTANT_2 = [
  "你好！上次的改动已经提交在本地分支 `parity/ui-layout-alignment`，推送用的 bundle 文件也准备好了。",
  "",
  "今天想做什么？可以接着推进迁移路线图，比如从 M0 验收基础设施开始；也可以处理推送、CI 触发分支之类的事，或者别的问题。",
].join("\n");

function seedRefPackBatch3Data(): void {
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
          id: "claude-opus-5-5",
          label: "Claude Opus 5.5",
          engine: "claude-code",
          isDefault: true,
          effortLevels: ["low", "medium", "high", "xhigh", "max"],
          defaultEffort: "medium",
          contextWindow: 1_000_000,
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

  workspaces.set([
    {
      id: "ws-beatrice",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      missing: true,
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
      model: "claude-opus-5-5",
      effort: "medium",
      permissionMode: "bypassPermissions",
      workspaceMissing: true,
      totalCostUsd: 23.23,
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-greet",
      workspaceId: "ws-default",
      title: "问候",
      engine: "claude-code",
      model: "claude-opus-5-5",
      effort: "medium",
      permissionMode: "bypassPermissions",
      updatedAt: FIXED_NOW - 3 * DAY_MS,
    },
    {
      id: "sess-github",
      workspaceId: "ws-default",
      title: "GitHub令牌是否可行",
      engine: "claude-code",
      model: "claude-opus-5-5",
      effort: "medium",
      permissionMode: "bypassPermissions",
      updatedAt: FIXED_NOW - 7 * DAY_MS,
    },
  ]);

  sessionTokenTotalsById.set({
    "sess-github": 28_100,
  });

  messagesBySession.set({
    "sess-github": [
      {
        id: "msg-gh-u1",
        sessionId: "sess-github",
        role: "user",
        content: "这个用 github token 可以吗",
        createdAt: FIXED_NOW - 7 * DAY_MS,
      },
      {
        id: "msg-gh-a1",
        sessionId: "sess-github",
        role: "assistant",
        content: GITHUB_TOKEN_MARKDOWN,
        thinking:
          "The answer is no: a GitHub token won't work here. I need a GitLab Personal Access Token, the one starting with glpat-, generated on the GitLab instance itself. I'll explain how to create one.",
        usage: { inputTokens: 28_100, outputTokens: 0 },
        createdAt: FIXED_NOW - 7 * DAY_MS + 1_000,
        completedAt: FIXED_NOW - 7 * DAY_MS + 4_000,
      },
    ],
    "sess-greet": [
      {
        id: "msg-gr-u1",
        sessionId: "sess-greet",
        role: "user",
        content: "你好",
        createdAt: FIXED_NOW - 3 * DAY_MS,
      },
    ],
    "sess-nsh-improve": [
      {
        id: "msg-nsh-a1",
        sessionId: "sess-nsh-improve",
        role: "assistant",
        content: FOREIGN_WS_ASSISTANT_1,
        createdAt: FIXED_NOW - 3 * DAY_MS,
      },
      {
        id: "msg-nsh-u2",
        sessionId: "sess-nsh-improve",
        role: "user",
        content: "你好",
        createdAt: FIXED_NOW - 3 * DAY_MS + 2_000,
      },
      {
        id: "msg-nsh-a2",
        sessionId: "sess-nsh-improve",
        role: "assistant",
        content: FOREIGN_WS_ASSISTANT_2,
        usage: { inputTokens: 230_000, outputTokens: 0, costUsd: 23.23 },
        createdAt: FIXED_NOW - 3 * DAY_MS + 4_000,
        completedAt: FIXED_NOW - 3 * DAY_MS + 7_000,
      },
    ],
  });

  spaces.set([{ id: "sp-demo", name: "demo", slug: "demo", issue_prefix: "DEMO", role: "owner" }]);
  activeSpaceId.set("sp-demo");
  teamInbox.set([]);
  inboxUnreadBySpace.set({});
  pluginsByEngine.set({ "claude-code": [], codex: [] });
  activeWorkspaceId.set("ws-default");
  activeSessionId.set("sess-github");
}

seedRefPackBatch3Data();

const ready = signal(false);
setTimeout(() => ready.set(true), 0);

mount(() => (
  <>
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
          <View testID="refpack-b3-booting" style={{ flex: 1 }}>
            <Text>booting</Text>
          </View>
        }
      >
        <AppRoot />
      </If>
    </Window>
    <SoloSessionWindowHost />
  </>
));
