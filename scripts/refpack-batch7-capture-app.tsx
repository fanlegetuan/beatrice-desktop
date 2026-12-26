/**
 * [INPUT]: `AppRoot` inside `<Window>` seeded with Reference-Pack Batch 7 data (`#60–#64, #69–#74`:
 *          `demo` Team space, `Alice`/`Bob` members, `演示助手` (`claude助手`, `claude-sonnet-4-6`) and
 *          `codex` (`gpt-6-luna`) digital employees, `c7n-cli` skill, 8 `对话` threads, empty `目标`,
 *          empty `小队`, and 30-day `用量` overview `$1.74 / 4.4M / 13 分钟 / 51 次运行`).
 * [OUTPUT]: Graphical capture & parity test entry point (`scripts/refpack-batch7-capture-app.tsx`).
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
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  bootstrapApp,
  connectionMode,
  credentials,
  issuesById,
  rightSidebarOpen,
  settingsOpen,
  spaces,
  teamInbox,
} from "../src/state/appStore";
import { claudeSubUsage, codexSubUsage } from "../src/state/p2NodeStore";
import { spaceUsageOverview, spaceUsageUpdatedAt } from "../src/state/teamP1Store";
import { pinnedChatEmployeeIds } from "../src/state/teamP2Store";
import { spaceLabels, spaceMembers, spaceStatuses } from "../src/state/teamSpaceSettingsStore";
import {
  activeChatId,
  chatMessagesById,
  myIssues,
  pinnedTeamItems,
  runsByIssue,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  teamChats,
} from "../src/state/teamStore";
import { setSpaceCatalog } from "../src/team/spaceCatalog";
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

// 2026-12-20 09:59:00 GMT+8
const FIXED_NOW = 1_797_731_940_000;

function seedRefPackBatch7Data(): void {
  applyVisualParityFixture("empty", initialTheme);
  setAppLocale("zh-CN");
  applyThemeById(initialTheme);
  connectionMode.set("demo");
  settingsOpen.set(false);
  rightSidebarOpen.set(false);
  appMode.set("team");
  activeTeamNav.set("chat");
  activeIssueId.set("");
  activeChatId.set("");

  credentials.set({
    controlPlaneUrl: "https://cp.demo.local",
    userId: "usr-alice",
    username: "alice",
    displayName: "Alice",
    nodeId: "node-local",
    nodeUrl: "https://node.demo.local",
    nodeAccessToken: "demo-tok",
    nodeExpiresAt: FIXED_NOW + 3_600_000,
  });

  spaces.set([
    { id: "sp-demo", slug: "demo", name: "demo", issue_prefix: "DEMO", role: "owner" },
  ]);
  activeSpaceId.set("sp-demo");
  pinnedTeamItems.set([]);
  teamInbox.set([]);
  myIssues.set([]);
  spaceIssues.set([]);
  issuesById.set({});
  runsByIssue.set({});

  spaceMembers.set([
    {
      user_id: "usr-alice",
      username: "alice",
      display_name: "Alice",
      role: "owner",
      kind: "human",
    },
    {
      user_id: "usr-bob",
      username: "bob",
      display_name: "Bob",
      role: "member",
      kind: "human",
    },
  ]);

  const statusesSeed = [
    { id: "st-backlog", key: "backlog", name: "待规划", category: "unstarted", color: "#9ca3af", position: 0 },
    { id: "st-todo", key: "todo", name: "待办", category: "unstarted", color: "#6b7280", position: 1 },
    { id: "st-prog", key: "in_progress", name: "进行中", category: "started", color: "#f59e0b", position: 2 },
    { id: "st-done", key: "done", name: "已完成", category: "done", color: "#3b82f6", position: 3 },
    { id: "st-cancel", key: "cancelled", name: "已取消", category: "closed", color: "#6b7280", position: 4 },
  ];
  spaceStatuses.set(statusesSeed);

  spaceLabels.set([]);

  spaceProjects.set([
    {
      id: "proj-demo",
      name: "示例监控平台",
      status: "active",
      lead_name: "Alice",
      open_issues: 1,
      summary: "示例监控与数据分析后台",
    },
  ]);

  spaceEmployees.set([
    {
      id: "emp-assistant",
      name: "演示助手",
      display_name: "演示助手",
      avatar: "preset:ai-models/DeepSeek",
      role: "engineer",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      description: "claude助手",
      instructions: "团队研发与代码仓库协作助手。",
      status: "online",
      access: "space",
      owner_id: "usr-alice",
      owner_name: "Alice",
      is_owner: true,
      can_invoke: true,
      can_manage: true,
      max_concurrent: 6,
      created_at: "2026-12-17T08:30:00Z",
    },
    {
      id: "emp-codex",
      name: "codex",
      display_name: "codex",
      avatar: "preset:ai-models/Gemini",
      role: "engineer",
      engine: "codex",
      model: "gpt-6-luna",
      description: "",
      instructions: "Codex 团队数字员工。",
      status: "online",
      access: "space",
      owner_id: "usr-alice",
      owner_name: "Alice",
      is_owner: true,
      can_invoke: true,
      can_manage: true,
      max_concurrent: 6,
      created_at: "2026-12-16T08:00:00Z",
    },
  ]);

  // Quick-bar pinned employee (`#60`, `#61`): `codex` pinned, `演示助手` available in `+` picker
  pinnedChatEmployeeIds.set(["emp-codex"]);

  // Empty Goals (`#62`–`#64`) and empty Squads (`#72`–`#73`)
  spaceGoals.set([]);
  spaceSquads.set([]);

  // Space Skills (`#71` shows `c7n-cli` card with switch)
  spaceSkills.set([
    {
      id: "sk-c7n-cli",
      name: "c7n-cli",
      description:
        "Interact with Demo Cloud platform via the demo-cli tool. Use when the user asks about Demo Cloud organizations, projects, issues, ...",
      content: "# c7n-cli\nUse c7n CLI to inspect organizations, projects, and issues.",
      updated_at: "2026-12-18T08:00:00Z",
    },
  ]);

  // 8 Team Chat threads matching `#60` & `#61`
  teamChats.set([
    {
      id: "chat-1",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "创建前端工程师克劳德数字员工",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "我现在没法创建数字员工,因为我的工具里没有“创建员工”这一项。我能做的只有查看、修改、归档已有员工,没有新建。系统也没有...",
        created_at: "2026-12-17T08:20:00Z",
      },
      updated_at: "2026-12-17T08:20:00Z",
    },
    {
      id: "chat-2",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "项目查询",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "暂时看不到。项目绑定了代码仓库 demo-web（develop 分支），但我拉取时认证失败了：缺少访问 git.example.com 的 Git...",
        created_at: "2026-12-17T04:10:00Z",
      },
      updated_at: "2026-12-17T04:10:00Z",
    },
    {
      id: "chat-3",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "配置 GitLab Token 后能否查看代码仓库",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content: "你好！有什么需要我帮忙的吗？",
        created_at: "2026-12-16T09:00:00Z",
      },
      updated_at: "2026-12-16T09:00:00Z",
    },
    {
      id: "chat-4",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "询问项目数量",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "明白，之前把问题归结为“安装 OpenSSH”不准确：镜像不带 ssh 是设计如此；即使补装，当前检出链路也不会为 SSH 地址注入 Gi...",
        created_at: "2026-12-14T11:30:00Z",
      },
      updated_at: "2026-12-14T11:30:00Z",
    },
    {
      id: "chat-5",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "项目性质咨询",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "GitLab 已经连接成功，状态是\"已连接\"。这个弹窗问的是：以后在项目里选\"在 GitLab 上新建\"仓库时，新仓库放在哪个组下。你...",
        created_at: "2026-12-14T05:15:00Z",
      },
      updated_at: "2026-12-14T05:15:00Z",
    },
    {
      id: "chat-6",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "小明的问候",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content: "你好，Alice！有什么我可以帮你的吗？",
        created_at: "2026-12-10T10:15:00Z",
      },
      updated_at: "2026-12-10T10:15:00Z",
    },
    {
      id: "chat-7",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "完成确认",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "我是大肥鱼,Beatrice 团队空间里的数字员工。我能做这些事：写代码和处理仓库 - 检出代码仓库,读代码、改代码、修 bug、写功能...",
        created_at: "2026-12-10T08:00:00Z",
      },
      updated_at: "2026-12-10T08:00:00Z",
    },
    {
      id: "chat-8",
      employee_id: "emp-assistant",
      employee_name: "演示助手",
      title: "我的主要能力介绍",
      unread_count: 0,
      last_message: {
        role: "assistant",
        content:
          "我是大肥鱼，Beatrice 团队空间里的数字员工。下面这些事我做得比较顺手： 1. 写代码和维护代码 - 拉取仓库，写功能、修 bug、...",
        created_at: "2026-12-10T05:30:00Z",
      },
      updated_at: "2026-12-10T05:30:00Z",
    },
  ]);
  chatMessagesById.set({});

  // Team Usage Overview (`#74`: $1.74, 4.4M tokens, 输入 161.5k · 输出 23.3k, 13 分钟, 51 次运行, 失败 2 · 涉及 1 个任务)
  spaceUsageOverview.set({
    daily: [
      {
        date: "2026-12-10",
        run_count: 4,
        input_tokens: 12_000,
        output_tokens: 1_800,
        cache_read_tokens: 190_000,
        cost_usd: 0.09,
        total_seconds: 55,
        duration_count: 4,
        failed_count: 0,
        issue_count: 0,
      },
      {
        date: "2026-12-11",
        run_count: 11,
        input_tokens: 34_500,
        output_tokens: 5_100,
        cache_read_tokens: 920_000,
        cost_usd: 0.36,
        total_seconds: 175,
        duration_count: 11,
        failed_count: 0,
        issue_count: 0,
      },
      {
        date: "2026-12-14",
        run_count: 24,
        input_tokens: 82_000,
        output_tokens: 11_600,
        cache_read_tokens: 2_310_000,
        cost_usd: 0.91,
        total_seconds: 390,
        duration_count: 24,
        failed_count: 1,
        issue_count: 1,
      },
      {
        date: "2026-12-16",
        run_count: 6,
        input_tokens: 17_000,
        output_tokens: 2_500,
        cache_read_tokens: 405_000,
        cost_usd: 0.19,
        total_seconds: 85,
        duration_count: 6,
        failed_count: 1,
        issue_count: 0,
      },
      {
        date: "2026-12-17",
        run_count: 6,
        input_tokens: 16_000,
        output_tokens: 2_300,
        cache_read_tokens: 390_200,
        cost_usd: 0.19,
        total_seconds: 75,
        duration_count: 6,
        failed_count: 0,
        issue_count: 0,
      },
    ],
    by_employee: [
      {
        employee_id: "emp-assistant",
        name: "演示助手",
        run_count: 45,
        input_tokens: 142_000,
        output_tokens: 20_500,
        cache_read_tokens: 3_750_000,
        cost_usd: 1.54,
        total_seconds: 690,
        duration_count: 45,
        failed_count: 2,
        issue_count: 1,
      },
      {
        employee_id: "emp-codex",
        name: "codex",
        run_count: 6,
        input_tokens: 19_500,
        output_tokens: 2_800,
        cache_read_tokens: 465_200,
        cost_usd: 0.2,
        total_seconds: 90,
        duration_count: 6,
        failed_count: 0,
        issue_count: 0,
      },
    ],
    by_squad: [],
    failures_daily: [
      { date: "2026-12-14", status: "failed", failure_reason: "auth_failed", run_count: 1 },
      { date: "2026-12-16", status: "failed", failure_reason: "timeout", run_count: 1 },
    ],
    failures_by_employee: [
      { employee_id: "emp-assistant", name: "演示助手", status: "failed", failure_reason: "auth_failed", run_count: 2 },
    ],
    failed_runs: { runs: [], hidden: [] },
  });
  spaceUsageUpdatedAt.set(FIXED_NOW);

  setSpaceCatalog("sp-demo", {
    members: [
      { id: "usr-alice", name: "alice", display_name: "Alice" },
      { id: "usr-bob", name: "bob", display_name: "Bob" },
    ],
    employees: [
      { id: "emp-assistant", name: "演示助手", display_name: "演示助手" },
      { id: "emp-codex", name: "codex", display_name: "codex" },
    ],
    statuses: statusesSeed,
    labels: [],
    projects: [{ id: "proj-demo", name: "示例监控平台", status: "active" }],
    squads: [],
  });

  const fixedSec = Math.floor(FIXED_NOW / 1000);
  claudeSubUsage.set({
    available: true,
    planDisplayName: "Claude Max",
    fiveHour: { utilization: 0, resetsAt: fixedSec + 5 * 3600 },
    sevenDay: { utilization: 6, resetsAt: fixedSec + 3 * 86400 },
    updatedAt: FIXED_NOW,
  });
  codexSubUsage.set({
    available: true,
    plan_type: "ChatGPT Pro",
    rate_limit: {
      primary_window: { used_percent: 0 },
      secondary_window: { used_percent: 6 },
    },
  });
}

seedRefPackBatch7Data();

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
        <View testID="refpack-b7-booting" style={{ flex: 1 }}>
          <Text>booting</Text>
        </View>
      }
    >
      <AppRoot />
    </If>
  </Window>
));
