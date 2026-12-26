/**
 * [INPUT]:  `AppRoot` mounted inside `<Window>` seeded via `applyVisualParityFixture("populated", theme)`
 *           plus deterministic Batch 14 U01 fixed dataset (6 Inbox entries, Issue comment thread,
 *           paused & running Goals with parent-child tasks, 2 Team Autopilots, and 1 SSH workspace).
 * [OUTPUT]: Test-only real-shell harness for `src/protocol/batch14UsabilityLayout.test.ts` that never
 *           modifies Track 1 locked `applyParityFixtures.ts` or `visual-regression/baseline/`.
 * [POS]:    Batch 14 `U01` usability/layout fixture (`src/protocol/fixtures/batch14UsabilityHarness.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Text, View, host, mount, signal } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "../../app/AppRoot";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "../../app/windowStateModel";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { tr } from "../../i18n";
import {
  activeIssueId,
  activeTeamNav,
  appMode,
  bootstrapApp,
  issuesById,
  teamInbox,
  workspaces,
} from "../../state/appStore";
import {
  spaceAutopilots,
  spaceGoals,
  spaceIssues,
} from "../../state/teamStore";
import { applyVisualParityFixture } from "./applyParityFixtures";
import parityData from "./parity-fixtures.json";

bootstrapApp();

const params = (host.params ?? {}) as {
  mode?: "u01" | "matched-goals";
  theme?: "cindy-light" | "cindy-dark";
  windowWidth?: number;
  windowHeight?: number;
};

const initialTheme = params.theme === "cindy-dark" ? "cindy-dark" : "cindy-light";
const initialW = typeof params.windowWidth === "number" && params.windowWidth >= MIN_WINDOW_WIDTH ? params.windowWidth : 1440;
const initialH = typeof params.windowHeight === "number" && params.windowHeight >= MIN_WINDOW_HEIGHT ? params.windowHeight : 900;
const harnessMode = params.mode === "matched-goals" ? "matched-goals" : "u01";

function seedBatch14U01Data() {
  applyVisualParityFixture("populated", initialTheme);
  const fixedIso = parityData.fixedIso;
  const fixedTs = parityData.fixedTs;
  const spaceId = parityData.space.id;

  // Add deterministic SSH workspace alongside AWB for D-23 / D-84 form checks
  workspaces.set([
    ...workspaces(),
    {
      id: "ws-u01-ssh",
      name: "remote-ssh-host",
      kind: "ssh",
      rootUri: "ssh://dev@prod-node-01/srv/app",
      updatedAt: fixedTs - 60_000,
    },
  ]);

  // Seed 6 deterministic Inbox notifications + corresponding issues
  const inboxItems = Array.from({ length: 6 }, (_, idx) => {
    const n = idx + 1;
    const issueId = `iss-u01-${n}`;
    return {
      id: `inb-u01-${n}`,
      issue_id: issueId,
      title: `收件箱校验任务 #${n}：${n === 1 ? "首项状态与未读标记" : n === 6 ? "末项可达与键盘定位" : "协作成员评论流"}`,
      identifier: `BEA-${100 + n}`,
      status_name: n % 2 === 0 ? "待处理" : "进行中",
      status_key: n % 2 === 0 ? "todo" : "in_progress",
      status_category: n % 2 === 0 ? "unstarted" : "started",
      priority: (n === 1 ? "urgent" : n === 2 ? "high" : "medium") as "urgent" | "high" | "medium",
      unread: n <= 3,
      summary: `Amadeus 提及了你：请核对第 ${n} 条协作通知的排版与焦点返回路径。`,
      updated_at: fixedIso,
      created_at: fixedIso,
      type: "mention",
      actor_type: "employee" as const,
      actor_id: "emp-1",
      actor_name: "Amadeus",
    };
  });
  teamInbox.set(inboxItems);

  const extraIssues = inboxItems.map((row, idx) => ({
    id: row.issue_id,
    space_id: spaceId,
    identifier: row.identifier,
    title: row.title,
    description: `第 ${idx + 1} 条任务的固定对照说明，用于验证 U01 宽窄明暗主题排版与滚动无裁切。`,
    status_id: idx % 2 === 0 ? "st-in-progress" : "st-todo",
    status_key: row.status_key,
    status_name: row.status_name,
    status_category: row.status_category,
    priority: row.priority,
    assignee_id: "emp-1",
    assignee_type: "employee" as const,
    assignee_name: "Amadeus",
    creator_id: parityData.user.id,
    creator_type: "member" as const,
    project_id: parityData.teamProjects[0]?.id ?? null,
    goal_id: idx < 2 ? "goal-1" : null,
    parent_issue_id: idx === 1 ? "iss-u01-1" : null,
    created_at: fixedIso,
    updated_at: fixedIso,
    position: 10 + idx,
  }));
  spaceIssues.set([...spaceIssues(), ...extraIssues]);

  const nextDetails = { ...issuesById() };
  for (const iss of extraIssues) {
    nextDetails[iss.id] = {
      ...iss,
      description: iss.description ?? "",
      comments:
        iss.id === "iss-u01-1"
          ? [
              {
                id: "cmt-u01-root",
                issue_id: iss.id,
                author_name: "Amadeus",
                author_type: "employee",
                author_id: "emp-1",
                content: "已完成首轮接口字段核对，请 @[Allen (Local Demo)](member:usr-demo) 复核并确认结论。",
                created_at: fixedIso,
                reactions: { "👍": 2, "🎉": 1 },
                reacted_emojis: ["👍"],
              },
              {
                id: "cmt-u01-reply",
                issue_id: iss.id,
                parent_id: "cmt-u01-root",
                thread_root_id: "cmt-u01-root",
                author_name: parityData.user.displayName,
                author_type: "member",
                author_id: parityData.user.id,
                content: "已确认契约一致，设为最终结论。",
                created_at: fixedIso,
                reactions: {},
                reacted_emojis: [],
              },
            ]
          : [],
    };
  }
  issuesById.set(nextDetails);

  // Seed both paused (unevaluated) and running (3/5) goals so both groups are visible in U01
  spaceGoals.set([
    {
      id: "goal-u01-paused",
      title: "等待确认的新版本发布门禁（已暂停 / 未评估）",
      status: "running",
      paused: true,
      situation: null,
      progress: 0,
      owner_name: "Amadeus",
      owner_type: "employee",
      owner_id: "emp-1",
      done_when: "全量自动化与实机截图全部通过",
      scope: "仅包含客户端迁移相关模块",
      constraints: "不得修改服务端与旧版参考仓",
      stop_if: "连续 3 次回归失败",
      summary: "等待人工确认是否恢复推进",
      evaluated: null,
      due_date: "2026-12-28",
      created_at: fixedIso,
      updated_at: fixedIso,
    },
    ...spaceGoals().map((g) => ({
      ...g,
      done_when: "双端视觉预算与功能测试全部通过",
      scope: "Solo 与 Team 核心路径",
      constraints: "保持零漂移",
      stop_if: "主链路阻塞",
    })),
  ]);

  // Seed 2 Team Autopilots for D-375 wide (1400x900) vs narrow (900x800) verification
  spaceAutopilots.set([
    {
      id: "ap-u01-1",
      name: "工作日每日早间巡检",
      schedule: "0 9 * * 1-5",
      timezone: "Asia/Shanghai",
      trigger_kinds: ["schedule"],
      execution_mode: "create_issue",
      enabled: true,
      status: "active",
      employee_name: "Amadeus",
      assignee_type: "employee",
      assignee_id: "emp-1",
      creator_name: parityData.user.displayName,
      last_run_at: fixedIso,
      last_run_status: "succeeded",
      next_run_at: "2026-12-20T09:00:00+08:00",
      created_at: fixedIso,
      can_write: true,
    },
    {
      id: "ap-u01-2",
      name: "周报汇总与指标对账",
      schedule: "30 18 * * 5",
      timezone: "America/Los_Angeles",
      trigger_kinds: ["schedule"],
      execution_mode: "run_only",
      enabled: false,
      status: "paused",
      employee_name: "Codex Worker",
      assignee_type: "employee",
      assignee_id: "emp-2",
      creator_name: parityData.user.displayName,
      last_run_at: fixedIso,
      last_run_status: "completed",
      next_run_at: "2026-12-25T18:30:00-08:00",
      created_at: fixedIso,
      can_write: true,
    },
  ]);

  activeIssueId.set("iss-u01-1");
  appMode.set("team");
  activeTeamNav.set("inbox");
}

if (harnessMode === "matched-goals") {
  applyVisualParityFixture("populated", initialTheme);
} else {
  seedBatch14U01Data();
}

host.on("resetU01Seed", () => {
  seedBatch14U01Data();
});

host.on<{ mode?: "solo" | "team" }>("setAppMode", (msg) => {
  if (msg?.mode === "solo" || msg?.mode === "team") {
    appMode.set(msg.mode);
  }
});

host.on<{ variant?: string }>("applyMatchedStateVariant", (msg) => {
  if (msg?.variant === "team-goals-paused") {
    const fixedIso = parityData.fixedIso;
    spaceGoals.set([
      {
        id: "goal-1",
        title: parityData.teamGoals[0].title,
        status: "running",
        paused: true,
        situation: null,
        progress: 0,
        owner_name: "Amadeus",
        owner_type: "employee",
        owner_id: "emp-1",
        summary: parityData.teamGoals[0].description,
        evaluated: null,
        due_date: parityData.teamGoals[0].due_date,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
    ]);
  }
});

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
        <View testID="b14-u01-booting" style={{ flex: 1 }}>
          <Text>booting</Text>
        </View>
      }
    >
      <AppRoot />
    </If>
  </Window>
));
