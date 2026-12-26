/**
 * [INPUT]: `AppRoot` inside `<Window>` seeded with Reference-Pack Batch 8 data (`#66–#68, #75–#76,
 *          #84–#97`: `demo` Team space, `Alice`/`Bob` members, `演示助手` & `codex` digital employees,
 *          `示例监控平台` project (`planned`, `none`, `workspace`, 0 issues, resource `demo-web` git
 *          branch `develop` with 6 folders + 15 files including exact `.gitignore`), unassigned `DEMO-1`
 *          issue for Wakeup Step 1 picker, empty `自动化`, and empty `任务唤醒`).
 * [OUTPUT]: Graphical capture & parity test entry point (`scripts/refpack-batch8-capture-app.tsx`).
 * [POS]: Isolated visual-parity capture harness (`scripts/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { host, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "../src/app/AppRoot";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "../src/app/windowStateModel";
import { TITLE_BAR_HEIGHT } from "../src/components/layout/chromeLayoutModel";
import { projectPreviewContentCache } from "../src/features/team/ProjectFilePreviewModal";
import { projectFilesPageOpen } from "../src/features/team/ProjectFilesPage";
import { spaceWakeupsDemoOverride } from "../src/features/team/TeamWakeupsTab";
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
import { projectFilesByResource, projectResourcesByProject } from "../src/state/teamP1Store";
import { pinnedChatEmployeeIds } from "../src/state/teamP2Store";
import { spaceLabels, spaceMembers, spaceStatuses } from "../src/state/teamSpaceSettingsStore";
import {
  activeChatId,
  chatMessagesById,
  myIssues,
  pinnedTeamItems,
  runsByIssue,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  teamChats,
} from "../src/state/teamStore";
import {
  projectActivityById,
  projectMembersById,
  projectProgressById,
  selectedAutopilotDetailId,
  selectedProjectDetailId,
} from "../src/state/teamWaveCStore";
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

// 2026-12-20 10:00:00 GMT+8
const FIXED_NOW = 1_797_732_000_000;

const GITIGNORE_SAMPLE = [
  "node_modules",
  ".DS_Store",
  "dist",
  "dist-ssr",
  "*.local",
  ".env",
  ".nitro",
  ".tanstack",
  ".wrangler",
  ".output",
  ".vinxi",
  "__unconfig*",
  "todos.json",
  "",
  "# 工具产物与本地缓存",
  "test-results/",
  "playwright-report/",
  ".playwright/",
  ".env.e2e.local",
  ".serena/",
  "*:Zone.Identifier",
].join("\n");

function seedRefPackBatch8Data(): void {
  applyVisualParityFixture("empty", initialTheme);
  setAppLocale("zh-CN");
  applyThemeById(initialTheme);
  connectionMode.set("demo");
  settingsOpen.set(false);
  rightSidebarOpen.set(false);
  appMode.set("team");
  activeTeamNav.set("projects");
  activeIssueId.set("");
  activeChatId.set("");
  selectedProjectDetailId.set(null);
  selectedAutopilotDetailId.set(null);
  projectFilesPageOpen.set(false);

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

  // Single space issue unassigned to `proj-demo` so:
  // - Project Detail (`#68`, `#91`) shows `任务 0` & empty Kanban CTA
  // - Wakeup Step 1 (`#85`) lists `DEMO-1 【需求】后台用户列表支持 Excel 导出`
  const issueCpi1 = {
    id: "iss-demo-1",
    space_id: "sp-demo",
    identifier: "DEMO-1",
    title: "【需求】后台用户列表支持 Excel 导出",
    status: "backlog",
    status_key: "backlog",
    status_name: "待规划",
    status_category: "unstarted",
    priority: "medium" as const,
    assignee_name: "演示助手",
    assignee_id: "emp-assistant",
    assignee_type: "employee" as const,
    updated_at: "2026-12-17T08:00:00Z",
    created_at: "2026-12-17T07:00:00Z",
    description: "支持后台用户列表按当前筛选条件导出 Excel 文件。",
    comments: [],
    labels: [],
  };
  spaceIssues.set([issueCpi1]);
  issuesById.set({ "iss-demo-1": issueCpi1 });

  spaceProjects.set([
    {
      id: "proj-demo",
      name: "示例监控平台",
      status: "planned",
      priority: "none",
      visibility: "workspace",
      lead_name: "",
      lead_type: null,
      lead_id: null,
      open_issues: 0,
      issue_count: 0,
      done_count: 0,
      cancelled_count: 0,
      resource_count: 1,
      start_date: null,
      due_date: null,
      created_at: "2026-12-17T08:30:00Z",
      last_activity_at: "2026-12-17T08:30:00Z",
      summary: "",
    },
  ]);
  projectProgressById.set({
    "proj-demo": { total: 0, completed: 0, in_progress: 0, percent: 0 },
  });
  projectActivityById.set({ "proj-demo": [] });
  projectMembersById.set({ "proj-demo": [] });

  projectResourcesByProject.set({
    "proj-demo": [
      {
        id: "res-demo-web",
        project_id: "proj-demo",
        position: 0,
        kind: "awb",
        ref: {
          source: "git",
          git_url: "https://git.example.com/demo/demo-web.git",
          ref: "develop",
        },
        label: "demo-web",
      },
    ],
  });

  projectFilesByResource.set({
    "res-demo-web": [
      // 6 folders (`#94`)
      { path: ".github", name: ".github", kind: "dir" },
      { path: ".vscode", name: ".vscode", kind: "dir" },
      { path: "deploy", name: "deploy", kind: "dir" },
      { path: "public", name: "public", kind: "dir" },
      { path: "src", name: "src", kind: "dir" },
      { path: "tests", name: "tests", kind: "dir" },
      // 15 files (`#94` + `#95` `< 2 / 15 >` on `.gitignore`)
      { path: ".cta.json", name: ".cta.json", kind: "file", size_bytes: 0 },
      { path: ".gitignore", name: ".gitignore", kind: "file", size_bytes: 0 },
      { path: ".oxfmtrc.json", name: ".oxfmtrc.json", kind: "file", size_bytes: 0 },
      { path: ".oxlintrc.json", name: ".oxlintrc.json", kind: "file", size_bytes: 0 },
      { path: "AGENTS.md", name: "AGENTS.md", kind: "file", size_bytes: 0 },
      { path: "bun.lock", name: "bun.lock", kind: "file", size_bytes: 0 },
      { path: "components.json", name: "components.json", kind: "file", size_bytes: 0 },
      { path: "package.json", name: "package.json", kind: "file", size_bytes: 0 },
      { path: "postcss.config.js", name: "postcss.config.js", kind: "file", size_bytes: 0 },
      { path: "README.md", name: "README.md", kind: "file", size_bytes: 0 },
      { path: "tailwind.config.ts", name: "tailwind.config.ts", kind: "file", size_bytes: 0 },
      { path: "tsconfig.json", name: "tsconfig.json", kind: "file", size_bytes: 0 },
      { path: "vite.config.ts", name: "vite.config.ts", kind: "file", size_bytes: 0 },
      { path: "vitest.config.ts", name: "vitest.config.ts", kind: "file", size_bytes: 0 },
      { path: "wrangler.jsonc", name: "wrangler.jsonc", kind: "file", size_bytes: 0 },
    ],
  });

  projectPreviewContentCache.set({
    "res-demo-web:.gitignore": GITIGNORE_SAMPLE,
    "res-demo-web:.cta.json": '{\n  "framework": "react",\n  "packageManager": "bun"\n}\n',
    "res-demo-web:package.json": '{\n  "name": "demo-web",\n  "private": true,\n  "version": "1.0.0"\n}\n',
  });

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

  pinnedChatEmployeeIds.set(["emp-codex"]);
  spaceGoals.set([]);
  spaceSquads.set([]);
  spaceSkills.set([]);
  teamChats.set([]);
  chatMessagesById.set({});

  // Empty Autopilots (`#75`) & Empty Wakeups (`#84`)
  spaceAutopilots.set([]);
  spaceWakeupsDemoOverride.set([]);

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
    projects: [{ id: "proj-demo", name: "示例监控平台", status: "planned" }],
    squads: [],
  });

  const fixedSec = Math.floor(FIXED_NOW / 1000);
  claudeSubUsage.set({
    available: true,
    planDisplayName: "Claude Max",
    fiveHour: { utilization: 1, resetsAt: fixedSec + 5 * 3600 },
    sevenDay: { utilization: 6, resetsAt: fixedSec + 3 * 86400 },
    updatedAt: FIXED_NOW,
  });
  codexSubUsage.set({
    available: true,
    plan_type: "ChatGPT Pro",
    rate_limit: {
      primary_window: { used_percent: 1 },
      secondary_window: { used_percent: 6 },
    },
  });
}

seedRefPackBatch8Data();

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
        <View testID="refpack-b8-booting" style={{ flex: 1 }}>
          <Text>booting</Text>
        </View>
      }
    >
      <AppRoot />
    </If>
  </Window>
));
