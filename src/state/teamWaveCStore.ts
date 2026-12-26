/**
 * INPUT: Focused Wave C stores (`teamWaveCIssuesGoalsStore`, `teamWaveCAutopilotSkillChatStore`), `teamTemplatesStore`
 * OUTPUT: Stable export-preserving barrel for Wave C signals/actions plus unified reset & demo seed helpers
 * POS: Wave C Team detail & action facade imported across `src/features/team/` and `src/state/`
 */
import { resetAllCreateIssueDrafts } from "./createIssueDraftStore";
import { resetTemplates, teamTemplates, templateInstalls, templatesState } from "./teamTemplatesStore";
import {
  goalCommentsById,
  goalRunsById,
  projectActivityById,
  projectMembersById,
  projectProgressById,
  prsByIssue,
  resetTeamWaveCIssuesGoalsState,
  selectedGoalDetailId,
  selectedIssueIds,
  selectedProjectDetailId,
  wakeupsByIssue,
} from "./teamWaveCIssuesGoalsStore";
import {
  autopilotRunsById,
  knownAutopilotWebhookUrls,
  resetTeamWaveCAutopilotSkillChatState,
  selectedAutopilotDetailId,
  showArchivedChats,
  skillDetailsById,
  skillFilesById,
  skillVersionsById,
} from "./teamWaveCAutopilotSkillChatStore";

export {
  addProjectMemberAction,
  batchDeleteSelectedIssuesAction,
  batchUpdateSelectedIssuesAction,
  clearIssueSelection,
  createSubIssueAction,
  goalCommentsById,
  goalDetailMetaById,
  goalRunsById,
  linkIssuePrAction,
  loadIssueWaveCExtras,
  loadMoreProjectActivityAction,
  openGoalDetailAction,
  openProjectDetailAction,
  postGoalCommentAction,
  prAutoCompleteByIssue,
  projectActivityById,
  projectActivityCursorById,
  projectFilesPageOpen,
  projectMembersById,
  projectProgressById,
  prsByIssue,
  refreshOpenTeamDetails,
  removeProjectMemberAction,
  requestedNewProject,
  runGoalLifecycleAction,
  runQuickActionOnIssueAction,
  selectedGoalDetailId,
  selectedIssueIds,
  selectedProjectDetailId,
  setIssuePrAutoCompleteAction,
  setIssuesSelected,
  toggleIssueSelected,
  unlinkIssuePrAction,
  updateGoalTokenBudgetAction,
  wakeupsByIssue,
  type BatchIssuePatchFields,
} from "./teamWaveCIssuesGoalsStore";

export {
  addAutopilotTriggerAction,
  applySkillDetailToStores,
  autopilotRunsById,
  copySquadAction,
  deleteAutopilotTriggerAction,
  deleteTeamChatAction,
  knownAutopilotWebhookUrls,
  loadSkillFilesAndVersions,
  markTeamChatReadAction,
  normalizeSkillDetailPayload,
  noteChatsRead,
  openAutopilotDetailAction,
  openSkillDetailAction,
  refreshOpenAutopilotDetail,
  regenerateTeamChatTitleAction,
  replayAutopilotRunAction,
  restoreSkillVersionAction,
  rotateAutopilotWebhookTokenAction,
  selectedAutopilotDetailId,
  setAutopilotSigningSecretAction,
  showArchivedChats,
  skillDetailError,
  skillDetailLoading,
  skillDetailsById,
  skillFilesById,
  skillVersionsById,
  stopAutopilotRunAction,
  toggleArchiveTeamChatAction,
  togglePinTeamChatAction,
  updateAutopilotTriggerAction,
} from "./teamWaveCAutopilotSkillChatStore";

export function resetTeamWaveCState(): void {
  resetAllCreateIssueDrafts();
  resetTeamWaveCIssuesGoalsState();
  resetTeamWaveCAutopilotSkillChatState();
  resetTemplates();
}

export function seedDemoTeamWaveC(): void {
  selectedIssueIds.set([]);
  wakeupsByIssue.set({
    "iss-101": [
      {
        id: "wk-1",
        issue_id: "iss-101",
        schedule: "0 10 * * 1-5",
        instruction: "每日 10:00 检查 Windows IME 与 WebView2 回归结果并同步评论。",
        enabled: true,
      },
    ],
  });
  prsByIssue.set({
    "iss-101": [
      {
        id: "pr-42",
        title: "feat(nsh): modal WebView2 z-order guard & CJK IME polish",
        url: "https://github.com/example/beatrice-client-nsh/pull/42",
        state: "open",
      },
    ],
  });
  selectedGoalDetailId.set(null);
  goalRunsById.set({
    "goal-1": [
      {
        id: "gr-1",
        issue_id: "",
        employee_name: "Amadeus",
        status: "completed",
        started_at: "2026-12-20T09:00:00Z",
        completed_at: "2026-12-20T09:12:00Z",
        duration_ms: 720_000,
        tokens: 48_200,
        cost_usd: 0.42,
        summary: "完成 Wave A & B 全量协议对齐与单测验证",
        created_at: "2026-12-20T09:00:00Z",
      },
    ],
  });
  goalCommentsById.set({
    "goal-1": [
      {
        id: "gc-1",
        author_name: "Amadeus (数字员工)",
        content: "核心 6 项构建门禁保持全绿。",
        created_at: "10 分钟前",
      },
    ],
  });
  selectedProjectDetailId.set(null);
  projectProgressById.set({
    "proj-nsh": { total: 12, completed: 9, in_progress: 3, percent: 75 },
  });
  projectActivityById.set({
    "proj-nsh": [
      {
        id: "pa-1",
        actor_name: "Allen (Local Demo)",
        summary: "合入 Wave A 右侧栏 8 页签扩展",
        created_at: "30 分钟前",
      },
      {
        id: "pa-2",
        actor_name: "Amadeus (数字员工)",
        summary: "通过 24 项协议与端到端回归测试",
        created_at: "5 分钟前",
      },
    ],
  });
  projectMembersById.set({
    "proj-nsh": ["Allen (Local Demo)", "Linus QA"],
  });
  selectedAutopilotDetailId.set(null);
  knownAutopilotWebhookUrls.set({});
  autopilotRunsById.set({
    "ap-1": [
      {
        id: "apr-run-1",
        status: "running",
        active: true,
        source: "schedule",
        started_at: "2 分钟前",
        summary: "正在执行协议单测与回归检查",
      },
      {
        id: "apr-run-0",
        status: "succeeded",
        active: false,
        source: "webhook",
        started_at: "昨天 09:00",
        summary: "全部 24 项检查通过",
      },
    ],
  });
  skillFilesById.set({
    "sk-1": [
      {
        id: "sf-demo-1",
        path: "references/checklist.md",
        size: 328,
        content:
          "# 桌面走查检查清单\n\n- 确认弹窗遮罩与焦点回退\n- 确认浅色 / 深色主题对比度符合规范\n- 运行 `nsh check` 与无头 `nsh test`\n",
      },
      {
        id: "sf-demo-2",
        path: "references/shortcuts.md",
        size: 196,
        content: "# 常用快捷键\n\n- `Ctrl+K` / `Cmd+K`：打开全局命令面板\n- `Esc`：关闭当前浮层或对话框\n",
      },
    ],
  });
  skillDetailsById.set({});
  skillVersionsById.set({
    "sk-1": [
      {
        version: 2,
        name: "beatrice-desktop-drive",
        description: "桌面客户端交互式 UI 走查与截图验证规范。",
        summary: "补充无头 nsh test 断言与模态避让校验",
        author_name: "Allen (Local Demo)",
        created_by_type: "member",
        restored_from_version: null,
        content_size: 124,
        file_count: 2,
        created_at: "2026-12-12T08:00:00Z",
        content:
          "## beatrice-desktop-drive (v2)\n\n使用 Playwright / 无头 `nsh test` 验证端到端交互、键盘焦点与遮挡保护。",
        files: [
          {
            path: "references/checklist.md",
            content:
              "# 桌面走查检查清单\n\n- 确认弹窗遮罩与焦点回退\n- 确认浅色 / 深色主题对比度符合规范\n- 运行 `nsh check` 与无头 `nsh test`\n",
          },
          {
            path: "references/shortcuts.md",
            content: "# 常用快捷键\n\n- `Ctrl+K` / `Cmd+K`：打开全局命令面板\n- `Esc`：关闭当前浮层或对话框\n",
          },
        ],
      },
      {
        version: 1,
        name: "beatrice-desktop-drive",
        description: "桌面客户端交互式 UI 走查与截图验证规范。",
        summary: "初始桌面走查规范",
        author_name: "Allen (Local Demo)",
        created_by_type: "member",
        restored_from_version: null,
        content_size: 86,
        file_count: 1,
        created_at: "2026-12-09T10:30:00Z",
        content: "## beatrice-desktop-drive (v1)\n\n基础 UI 截图走查流程与控制台零报错检查。",
        files: [
          {
            path: "references/checklist.md",
            content: "# 桌面走查检查清单\n\n- 基础 UI 截图走查流程\n",
          },
        ],
      },
    ],
  });
  showArchivedChats.set(false);
  teamTemplates.set([
    {
      id: "tpl-eng-core",
      name: "全栈研发协作套件",
      description: "预置代码审查员工、QA 自动化员工与标准交付 Skill 集合。",
      category: "engineering",
      employees_count: 2,
      skills_count: 3,
    },
    {
      id: "tpl-release-ops",
      name: "发布与巡检值班模板",
      description: "包含发版前门禁巡检员与定时回归 Autopilot 模板。",
      category: "operations",
      employees_count: 1,
      skills_count: 2,
    },
  ]);
  templateInstalls.set([]);
  templatesState.set("ready");
}
