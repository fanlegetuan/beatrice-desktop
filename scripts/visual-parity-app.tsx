/**
 * Test-only Visual Parity Harness Entry Point (`scripts/visual-parity-app.tsx`).
 *
 * Mounts the exact production `<AppRoot />` component while supporting deterministic
 * `host.params` modes for automated visual verification:
 *   - `fixture`: "login" | "populated" | "empty" | "typography"
 *   - `theme`: "cindy-light" | "cindy-dark"
 *   - `frameMode`: "hidden" (default) | "frameless" (P3 native window frame empirical probe)
 *   - Live `host.on("applyFixture", ...)` hook for switching Populated <-> Empty within a session
 */
import { Clipboard, Text, View, host, mount } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "../src/app/AppRoot";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from "../src/app/windowStateModel";
import { TITLE_BAR_HEIGHT } from "../src/components/layout/chromeLayoutModel";
import { SidebarWindowHost } from "../src/components/layout/SidebarTabWindowLayout";
import { requestMainWindowClose } from "../src/components/layout/WindowControls";
import { tr } from "../src/i18n";
import { BeatriceStore } from "beatrice-native";
import { setNativeStoreForTesting } from "../src/state/app/coreSignals";
import {
  activeSessionId,
  activeTeamNav,
  appMode,
  bootstrapApp,
  connectionMode,
  credentials,
  filesEntries,
  hydratingSessionIds,
  hydrationStateBySession,
  messagesBySession,
  openSettingsAt,
  quotaStatus,
  reviewEvidence,
  rightSidebarOpen,
  rightSidebarTab,
  selectSoloSession,
  sessions,
  workspaces,
} from "../src/state/appStore";
import { openRightSidebarTabs } from "../src/features/right-sidebar/rightSidebarChromeModel";
import { automationTemplates, soloView, type AutomationTemplateItem } from "../src/state/m3Store";
import { activeChatInteractions, activeChatPending, activeChatWakeups } from "../src/state/teamP2Store";
import {
  activeChatId,
  chatMessagesById,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  teamChats,
} from "../src/state/teamStore";
import { FONT_CODE, FONT_UI } from "../src/theme/scale";
import { activeTheme, applyThemeById } from "../src/theme/themeStore";
import {
  applyVisualParityFixture,
  type ParityFixtureKind,
} from "../src/protocol/fixtures/applyParityFixtures";
import parityData from "../src/protocol/fixtures/parity-fixtures.json";

bootstrapApp();

const params = (host.params ?? {}) as {
  fixture?: ParityFixtureKind | "typography";
  theme?: "cindy-light" | "cindy-dark";
  frameMode?: "hidden" | "frameless";
  windowWidth?: number;
  windowHeight?: number;
};

const initialTheme = params.theme === "cindy-dark" ? "cindy-dark" : "cindy-light";
const isTypography = params.fixture === "typography";
const isFrameless = params.frameMode === "frameless";
const initialWindowWidth =
  typeof params.windowWidth === "number" && params.windowWidth >= MIN_WINDOW_WIDTH
    ? params.windowWidth
    : DEFAULT_WINDOW_WIDTH;
const initialWindowHeight =
  typeof params.windowHeight === "number" && params.windowHeight >= MIN_WINDOW_HEIGHT
    ? params.windowHeight
    : DEFAULT_WINDOW_HEIGHT;

if (isTypography) {
  applyThemeById(initialTheme);
} else if (
  params.fixture === "login" ||
  params.fixture === "populated" ||
  params.fixture === "empty" ||
  params.fixture === "markdown"
) {
  applyVisualParityFixture(params.fixture, initialTheme);
}

host.on<{ fixture: ParityFixtureKind; theme?: "cindy-light" | "cindy-dark" }>("applyFixture", (msg) => {
  if (!msg?.fixture) return;
  applyVisualParityFixture(msg.fixture, msg.theme ?? initialTheme);
});

let savedDemo1Messages: ReturnType<typeof messagesBySession>[string] | null = null;
host.on("openEmptyHome", () => {
  const cur = messagesBySession();
  if (savedDemo1Messages === null && cur["sess-demo-1"]) {
    savedDemo1Messages = cur["sess-demo-1"];
  }
  messagesBySession.set({ ...cur, "sess-demo-1": [] });
  activeSessionId.set("__home_draft__");
});
host.on("closeEmptyHome", () => {
  if (savedDemo1Messages !== null) {
    messagesBySession.set({ ...messagesBySession(), "sess-demo-1": savedDemo1Messages });
    savedDemo1Messages = null;
  }
  activeSessionId.set("sess-demo-1");
});
host.on<{ mode?: "solo" | "team" }>("setAppMode", (msg) => {
  if (msg?.mode === "solo" || msg?.mode === "team") {
    appMode.set(msg.mode);
  }
});
host.on<{ templates?: AutomationTemplateItem[] }>("setAutomationTemplates", (msg) => {
  automationTemplates.set(Array.isArray(msg?.templates) ? msg.templates : []);
});
host.on<{ variant: string }>("applyMatchedStateVariant", (msg) => {
  const fixedIso = parityData.fixedIso;
  if (msg?.variant === "team-goals-paused") {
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
  } else if (msg?.variant === "team-employees-owned") {
    spaceEmployees.set([
      {
        id: "emp-1",
        name: "Amadeus",
        display_name: "Amadeus",
        engine: "claude-code",
        model: "claude-opus-4-6",
        role: "Architect",
        status: "idle",
        owner_id: parityData.user.id,
        owner_name: parityData.user.displayName,
        is_owner: true,
        can_manage: true,
        can_invoke: true,
        access: "space",
        archived_at: null,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
      {
        id: "emp-2",
        name: "Codex Worker",
        display_name: "Codex Worker",
        engine: "codex",
        model: "gpt-5.4",
        role: "UI Engineer",
        status: "idle",
        owner_id: "usr-other",
        owner_name: "Other Member",
        is_owner: false,
        can_manage: false,
        can_invoke: true,
        access: "members",
        archived_at: null,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
      {
        id: "emp-3",
        name: "Archived Reviewer",
        display_name: "Archived Reviewer",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        role: "QA Auditor",
        status: "archived",
        owner_id: "usr-other",
        owner_name: "Other Member",
        is_owner: false,
        can_manage: false,
        can_invoke: false,
        access: "private",
        archived_at: fixedIso,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
    ]);
  } else if (msg?.variant === "solo-scheduled-templates") {
    automationTemplates.set([
      {
        id: "nightly-test-heal",
        name: "夜间自愈测试",
        description: "每晚跑测试，失败项在隔离 worktree 尝试最小修复",
        category: "dev-automation",
        categoryName: "开发自动化",
        cron: "0 2 * * *",
        prompt: "运行项目的测试套件，如果有失败项，在隔离 worktree 尝试给出最小修复。",
        engine: "claude-code",
      },
      {
        id: "pr-gatekeeper",
        name: "PR 守门人",
        description: "工作日预审开放 PR 的新增改动，按严重程度报告风险",
        category: "dev-automation",
        categoryName: "开发自动化",
        cron: "0 10 * * 1-5",
        prompt: "检查仓库当前开放的 PR，对新增改动做一轮预审。",
        engine: "claude-code",
      },
    ]);
  } else if (msg?.variant === "team-projects-clean") {
    spaceProjects.update((list) => list.map((p) => ({ ...p })));
  } else if (msg?.variant === "solo-plan-active-default" || msg?.variant === "solo-plan-active-accept-edits") {
    const nextPerm = msg.variant === "solo-plan-active-accept-edits" ? "acceptEdits" : "default";
    sessions.update((list) =>
      list.map((s) =>
        s.id === "sess-demo-plan"
          ? { ...s, permissionMode: nextPerm, planModeEnabled: true }
          : s,
      ),
    );
    appMode.set("solo");
    soloView.set("chat");
    selectSoloSession("sess-demo-plan");
  }
});
host.on<{ scene: string }>("applyR24ParityFixture", (msg) => {
  const fixedIso = parityData.fixedIso;
  const scene = msg?.scene || "";
  if (scene === "team-seed") {
    spaceEmployees.set([
      {
        id: "emp-1",
        name: "Amadeus",
        display_name: "Amadeus",
        avatar: null,
        engine: "claude-code",
        model: "claude-opus-4-6",
        role: "Architect",
        description: "架构设计与双端视觉回归审查",
        status: "idle",
        owner_id: parityData.user.id,
        owner_name: parityData.user.displayName,
        is_owner: true,
        can_manage: true,
        can_invoke: true,
        access: "space",
        archived_at: null,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
      {
        id: "emp-2",
        name: "Codex Worker",
        display_name: "Codex Worker",
        avatar: null,
        engine: "codex",
        model: "gpt-5.4",
        role: "UI Engineer",
        description: "自动化测试与工程验证",
        status: "idle",
        owner_id: parityData.user.id,
        owner_name: parityData.user.displayName,
        is_owner: true,
        can_manage: true,
        can_invoke: true,
        access: "space",
        archived_at: null,
        created_at: fixedIso,
        updated_at: fixedIso,
      },
    ]);
    teamChats.set([
      {
        id: "chat-r24-1",
        employee_id: "emp-1",
        employee_name: "Amadeus",
        title: "界面对齐与协议校验",
        status: "active",
        unread_count: 0,
        pinned: false,
        archived: false,
        last_message: {
          role: "assistant",
          content: "已完成 Electron 与 NSH 双端视觉与交互基线核对。",
          created_at: fixedIso,
        },
        created_at: "2026-12-14T11:25:00.000Z",
        updated_at: fixedIso,
      },
      {
        id: "chat-r24-2",
        employee_id: "emp-2",
        employee_name: "Codex Worker",
        title: "自动化回归脚本整理",
        status: "active",
        unread_count: 0,
        pinned: false,
        archived: false,
        last_message: {
          role: "assistant",
          content: "所有协议契约测试均已通过。",
          created_at: "2026-12-13T10:00:00.000Z",
        },
        created_at: "2026-12-13T09:55:00.000Z",
        updated_at: "2026-12-13T10:00:00.000Z",
      },
    ]);
    activeChatId.set("chat-r24-1");
    chatMessagesById.set({
      "chat-r24-1": [
        {
          id: "cmsg-r24-1",
          chat_id: "chat-r24-1",
          role: "user",
          author_name: parityData.user.displayName,
          content: "请列出本次双端对齐的核心检查项，并确认没有残留调试面板。",
          created_at: "2026-12-14T11:25:00.000Z",
        },
        {
          id: "cmsg-r24-2",
          chat_id: "chat-r24-1",
          role: "assistant",
          author_name: "Amadeus",
          content:
            "已完成 Electron 与 NSH 双端视觉与交互基线核对。\n\n1. 移除非 Electron 内部调试条与冗余按钮。\n2. 统一头像、时间戳格式与悬浮操作栏。\n3. 保持原生键盘、焦点与中文输入行为一致。",
          created_at: fixedIso,
        },
      ],
    });
    activeChatWakeups.set([]);
    activeChatPending.set({ run_id: null, status: null, queued: [] });
    activeChatInteractions.set({ interactions: [], generation: "", revision: 0 });
    spaceAutopilots.set([
      {
        id: "ap-r24-1",
        name: "每日回归巡检",
        schedule: "0 9 * * *",
        enabled: true,
        status: "active",
        execution_mode: "run_only",
        assignee_type: "employee",
        assignee_id: "emp-1",
        employee_name: "Amadeus",
        trigger_kinds: ["schedule"],
        last_run_status: "completed",
        last_run_at: fixedIso,
        next_run_at: "2026-12-15T01:00:00.000Z",
        created_at: "2026-12-10T03:00:00.000Z",
        can_write: true,
      },
    ]);
    spaceSquads.set([
      {
        id: "sq-r24-1",
        name: "核心架构小队",
        description: "负责渲染一致性与协议边界验收",
        leader_id: "emp-1",
        leader_name: "Amadeus",
        member_ids: ["emp-1", "emp-2"],
        member_count: 2,
        created_at: "2026-12-10T03:00:00.000Z",
      },
    ]);
    spaceSkills.set([
      {
        id: "sk-r24-1",
        name: "视觉回归验收",
        description: "自动对照 Electron 与 NSH 的布局与文案规范",
        content: "# 视觉回归验收\n\n保持 1:1 视觉与交互一致。",
        employee_count: 2,
        origin: { type: "manual" },
        updated_at: fixedIso,
        created_at: "2026-12-10T03:00:00.000Z",
        can_manage: true,
      },
    ]);
    appMode.set("team");
    activeTeamNav.set("chat");
  } else if (scene === "solo-rsb-review-nongit") {
    appMode.set("solo");
    soloView.set("chat");
    selectSoloSession("sess-demo-1");
    openRightSidebarTabs.set(["diff", "files"]);
    reviewEvidence.set({
      isGitRepo: false,
      dirty: false,
      branch: "",
      stagedFiles: [],
      unstagedFiles: [],
      untrackedFiles: [],
      stagedDiff: "",
      unstagedDiff: "",
      disabledReason: "non-git",
    });
    rightSidebarTab.set("diff");
    rightSidebarOpen.set(true);
  } else if (scene === "solo-rsb-files") {
    appMode.set("solo");
    soloView.set("chat");
    selectSoloSession("sess-demo-1");
    openRightSidebarTabs.set(["diff", "files"]);
    filesEntries.set([
      { name: "src", path: "src", type: "dir", size: 0 },
      { name: "README.md", path: "README.md", type: "file", size: 2048 },
      { name: "package.json", path: "package.json", type: "file", size: 1024 },
    ]);
    rightSidebarTab.set("files");
    rightSidebarOpen.set(true);
  } else if (scene === "settings-usage") {
    appMode.set("solo");
    soloView.set("chat");
    rightSidebarOpen.set(false);
    quotaStatus.set({ limit: null, used: 0, resetsAt: null, exceeded: false });
    openSettingsAt("usage");
  }
});
host.on<{ text?: string }>("writeClipboardSentinel", (msg) => {
  if (typeof msg?.text === "string") {
    void Clipboard.writeText(msg.text);
  }
});
host.on<{ sessionId?: string }>("selectSoloSession", (msg) => {
  if (typeof msg?.sessionId === "string" && msg.sessionId) {
    appMode.set("solo");
    soloView.set("chat");
    selectSoloSession(msg.sessionId);
  }
});
let historyStateMemStore: BeatriceStore | null = null;
host.on<{ state?: "loading" | "empty" | "error" }>("applyHistoryRecoveryState", (msg) => {
  const state = msg?.state;
  if (state !== "loading" && state !== "empty" && state !== "error") return;
  if (!historyStateMemStore) {
    historyStateMemStore = BeatriceStore.openPath(":memory:");
    setNativeStoreForTesting(historyStateMemStore);
  }
  const sid = "sess-history-state";
  const wsId = workspaces()[0]?.id || parityData.workspace.id;
  const bindingKey = `${wsId}|claude-code|srv-history-state|res-history-state`;
  const fixedTs = parityData.fixedTs;

  connectionMode.set("real");
  credentials.set({
    controlPlaneUrl: "https://cp.local.invalid",
    nodeId: "node-visual-test",
    nodeUrl: "https://node.local.invalid",
    nodeAccessToken: "synthetic-visual-tok",
    nodeExpiresAt: fixedTs + 3600_000,
    userId: parityData.user.id,
    username: "alice-visual",
    displayName: parityData.user.displayName,
  });

  if (!sessions().some((s) => s.id === sid)) {
    sessions.set([
      {
        id: sid,
        workspaceId: wsId,
        title: "beatrice-client-nsh项目改进建议",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        serverSessionId: "srv-history-state",
        resumeId: "res-history-state",
        updatedAt: fixedTs,
      },
      ...sessions(),
    ]);
  }
  messagesBySession.set({ ...messagesBySession(), [sid]: [] });
  appMode.set("solo");
  soloView.set("chat");
  rightSidebarOpen.set(false);
  activeSessionId.set(sid);

  if (state === "loading") {
    hydratingSessionIds.set({ ...hydratingSessionIds(), [sid]: true });
    hydrationStateBySession.set({
      ...hydrationStateBySession(),
      [sid]: { status: "loading", updatedAt: fixedTs, bindingKey },
    });
  } else if (state === "empty") {
    hydratingSessionIds.update((prev) => {
      const next = { ...prev };
      delete next[sid];
      return next;
    });
    hydrationStateBySession.set({
      ...hydrationStateBySession(),
      [sid]: { status: "empty", emptyReason: "list-empty", updatedAt: fixedTs, bindingKey },
    });
  } else {
    hydratingSessionIds.update((prev) => {
      const next = { ...prev };
      delete next[sid];
      return next;
    });
    hydrationStateBySession.set({
      ...hydrationStateBySession(),
      [sid]: {
        status: "error",
        errorMessage: "Execution Node 503: upstream transcript service temporarily unavailable",
        updatedAt: fixedTs,
        bindingKey,
      },
    });
  }
});
host.on<{ sessionId?: string; userText?: string; assistantContent?: string }>(
  "loadR20MultiCodeSession",
  (msg) => {
    const sid = msg?.sessionId || "sess-r20-codes";
    const now = parityData.fixedTs;
    const existing = sessions();
    if (!existing.some((s) => s.id === sid)) {
      const base = existing[0];
      sessions.set([
        ...existing,
        {
          ...(base ?? {
            id: sid,
            workspaceId: parityData.workspace.id,
            title: "R20 Interactive Codes",
            engine: "claude-code",
            model: "claude-sonnet-4-6",
            effort: "medium",
            permissionMode: "default",
            createdAt: now,
            updatedAt: now,
          }),
          id: sid,
          title: "R20 Interactive Codes",
          updatedAt: now,
        },
      ]);
    }
    messagesBySession.set({
      ...messagesBySession(),
      [sid]: [
        {
          id: "r20-u1",
          sessionId: sid,
          role: "user",
          content: msg?.userText || "请提供两个独立的代码块用于复制与缩进验证。",
          createdAt: now - 1000,
        },
        {
          id: "r20-a1",
          sessionId: sid,
          role: "assistant",
          content:
            msg?.assistantContent ||
            [
              "第一段普通说明文字，用于测试单段内跨行鼠标拖拽选区与快捷键复制能力，这里特意补充足够长度以确保在宽屏聊天栏中自然折行为两行并完整命中两端字形边界。",
              "",
              "第二段补充说明文字，包含中英文混排 Parity 校验。",
              "",
              "```ts",
              "export    const ALPHA_TOKEN = 'alpha';",
              "  function indentedAlpha() {",
              "    return ALPHA_TOKEN;",
              "  }",
              "```",
              "",
              "```rust",
              "pub fn beta_check(level: usize) -> &'static str {",
              "    match level {",
              "        1 => \"beta-one\",",
              "        _ => \"beta-other\",",
              "    }",
              "}",
              "```",
            ].join("\n"),
          createdAt: now,
        },
      ],
    });
    appMode.set("solo");
    soloView.set("chat");
    selectSoloSession(sid);
  },
);

function TypographyAuditView() {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="typography-audit-root"
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: tokens().surface,
        padding: 20,
        gap: 8,
      }}
    >
      {parityData.typographySamples.map((sample) => {
        const lh = Math.round(sample.size * 1.45);
        return (
          <View
            testID={`typo-row-${sample.id}`}
            style={{
              width: sample.wrap ? 320 : sample.truncate ? 460 : "100%",
              ...(sample.wrap ? {} : { height: lh + 10 }),
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: tokens().borderDefault,
              backgroundColor: tokens().surfaceCard,
              justifyContent: "center",
            }}
          >
            <Text
              testID={`typo-text-${sample.id}`}
              style={{
                fontFamily: sample.mono ? FONT_CODE : FONT_UI,
                fontSize: sample.size,
                fontWeight: sample.weight as "400" | "500" | "600" | "700",
                lineHeight: lh,
                color: tokens().textPrimary,
                ...(sample.truncate ? { numberOfLines: 1, textOverflow: "ellipsis" as const } : {}),
              }}
            >
              {sample.text}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

mount(() => (
  <>
    <Window
      id="main"
      title={tr("app.title")}
      defaultSize={{ width: initialWindowWidth, height: initialWindowHeight }}
      minSize={{ width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }}
      frame={isFrameless ? "none" : "default"}
      shadow={true}
      titleBar={isFrameless ? undefined : { style: "hidden", height: TITLE_BAR_HEIGHT }}
      closeOnPress={false}
      onClosePress={() => {
        void requestMainWindowClose(Window.get("main"));
      }}
    >
      {isTypography ? TypographyAuditView : AppRoot}
    </Window>
    <SidebarWindowHost />
  </>
));
