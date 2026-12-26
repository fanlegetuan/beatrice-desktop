/**
 * INPUT:  Host commands controlling Batch 10 Solo responsive layout views (`solo`, `solo-with-sidebars`,
 *         `solo-and-settings`, `app-shell`, `toolbar-probe`), chat layout mode/width/preview/cancel/
 *         reset/reload, explicit compact density, rich Markdown content (`L01-09`), 160-message long
 *         stream (`L01-10`), dark/light theme (`L01-11`), and direct interaction timing (`L02-01`).
 * OUTPUT: Mountable NSH harness for Phase 3 Batch 10 headless E2E & GPUI verification.
 * POS:    Permanent Batch 10 responsive layout & interaction harness (`src/protocol/fixtures/`).
 */
import { Storage, host, mount, signal, View } from "nsh";
import { Input } from "nsh/base";
import { AppShell } from "../../app/AppShell";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { ChatLayoutSettings } from "../../features/settings/ChatLayoutSettings";
import { BeatriceComposer } from "../../features/solo/BeatriceComposer";
import { SoloWorkspace } from "../../features/solo/SoloWorkspace";
import { initI18n } from "../../i18n";
import { activeTheme, initThemeSystem, themeColor } from "../../theme/themeStore";
import {
  activeSessionId,
  activeWorkspaceId,
  composerDraft,
  connectionMode,
  credentials,
  isStreaming,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  messagesBySession,
  resetAccountScopedStores,
  rightSidebarOpen,
  rightSidebarWidth,
  selectSoloSession,
  selectTheme,
  sessions,
  stopStreaming,
  workspaces,
} from "../../state/appStore";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import {
  CHAT_LAYOUT_MODE_SUFFIX,
  CHAT_LAYOUT_WIDTH_SUFFIX,
  activeWideChatWidthPercent,
  cancelChatLayoutPreview,
  chatLayoutMode,
  chatLayoutPreviewWidthPercent,
  chatLayoutSavedWidthPercent,
  effectiveChatLayoutWidthPercent,
  flushChatLayoutWritesForTests,
  loadChatLayoutPrefsFromStorage,
  previewChatLayoutWidth,
  resetChatLayoutPrefsState,
  setChatLayoutModePref,
  setChatLayoutWidthPref,
  type ChatLayoutMode,
} from "../../state/chatLayoutPreferenceStore";
import {
  buildSoloScrollScopeKey,
  readChatScrollDiagnostics,
} from "../../state/chatScrollStore";
import { closeFindBar, openFindBar, setFindQuery } from "../../state/findInPageStore";
import { messageNavRailEnabled, soloView } from "../../state/m3Store";
import { scopedStorageKey, setActivePersistenceOwner } from "../../state/persistence";
import { queuedMessagesBySession } from "../../state/soloInteractionStore";
import { BeatriceStore } from "beatrice-native";
import { buildSoloSyntheticSession } from "./batch8Dataset";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

type HarnessMode =
  | "solo"
  | "solo-with-sidebars"
  | "solo-and-settings"
  | "app-shell"
  | "toolbar-probe";

const harnessMode = signal<HarnessMode>("solo");
const toolbarWrapperWidth = signal(544);
const probeOut = signal("");
let probeSeq = 0;

function publishProbe(tag: string, data: unknown): void {
  probeSeq += 1;
  probeOut.set(JSON.stringify({ seq: probeSeq, tag, data }));
}

export const BATCH10_RICH_MARKDOWN_CONTENT = [
  "已完成双端宽度与排版核对，下面包含中英混排、有序/无序列表、代码块、超长路径、引用与短/宽表格：",
  "",
  "1. 字体栈与对齐：`Inter Variable`、`HarmonyOS Sans SC` 与 `JetBrains Mono Variable` 保持基线一致。",
  "2. 超长连续路径：`/workspace/beatrice-client-nsh/src/features/solo/responsive/unified_column_width_calculation_with_fractional_padding_regression_check_20261218.tsx`",
  "",
  "- 无序条目 A：Standard 上限 `914 / 934`，Wide 范围 `50%..100%`（默认 `75%`）。",
  "- 无序条目 B：在容器达到 `1600px` 或 `widerThanStandard` 时短表格启用 `fit-content`。",
  "",
  "> 引用块：宽度与边距在 700–820 区间保持浮点连续，避免跨 701→702 反向回缩，同时不破坏 DIFF-010 窄窗交互。",
  "",
  "```ts",
  "export const VERY_LONG_UNBROKEN_IDENTIFIER_FOR_WRAP_AUDIT = \"beatrice_nsh_unified_chat_column_width_verification_payload_segment_alpha_beta_gamma_delta_epsilon\";",
  "```",
  "",
  "```diff",
  "@@ -1,3 +1,3 @@",
  "-const messagePad = Math.round(20 + 30 * progress); // causes 701->702 inversion in standard mode at 100% and 150% DPI scaling",
  "+const messagePad = COMPACT_MESSAGE_PAD + (DEFAULT_MESSAGE_PAD - COMPACT_MESSAGE_PAD) * progress; // exact float precision",
  "```",
  "",
  "| 列 | 值 |",
  "| --- | --- |",
  "| 701 | 660.5 |",
  "| 702 | 661.0 |",
  "",
  "| 宽度 | 模式 | 正文列宽 | 输入框宽 | 左边距 | 右边距 | 短表格策略 | 备注说明字段用于触发宽表格横向滚动验证 |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  "| 1180 | standard | 914 | 934 | 50 | 50 | 100% | 标准上限命中后居中展示并保留两侧留白 |",
  "| 1180 | wide-75 | 810 | 830 | 50 | 50 | 100% | 宽屏默认 75% 且不超过标准宽度时表格保持 100% |",
  "| 1440 | wide-75 | 1005 | 1025 | 50 | 50 | fit-content | 宽屏 75% 超过标准 914 时短表格收紧为 fit-content |",
  "| 1600 | standard | 914 | 934 | 50 | 50 | fit-content | 容器宽度达到 1600px 阈值时标准模式短表格也收紧 |",
].join("\n");

function makeCreds(userId: string) {
  return {
    controlPlaneUrl: "https://cp.test",
    nodeId: "node-b10",
    nodeUrl: "https://node.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
    userId,
    username: userId,
    displayName: userId,
  };
}

function seedBaseWorkspace(opts?: {
  mode?: "demo" | "real";
  userId?: string;
  includeRichSession?: boolean;
  includeLongSessions?: boolean;
  includeBlankSession?: boolean;
  withGoalAndQueue?: boolean;
}): void {
  resetAccountScopedStores();
  resetChatLayoutPrefsState();
  bumpAuthEpoch();
  const mode = opts?.mode ?? "demo";
  connectionMode.set(mode);
  if (mode === "real") {
    const uid = opts?.userId ?? "b10-ui-a";
    credentials.set(makeCreds(uid));
    setActivePersistenceOwner(uid);
  } else {
    setActivePersistenceOwner(null);
  }
  workspaces.set([
    {
      id: "ws-b10",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: 1000,
    },
  ]);
  activeWorkspaceId.set("ws-b10");

  const nextSessions = [];
  const nextMessages: Record<string, any[]> = {};

  if (opts?.includeLongSessions !== false) {
    const a = buildSoloSyntheticSession("sess-b10-a", "Solo 响应布局长会话 A", "b10a", 120);
    const b = buildSoloSyntheticSession("sess-b10-b", "Solo 响应布局长会话 B", "b10b", 80);
    if (opts?.withGoalAndQueue) {
      a.session.goal = {
        objective: "统一 Solo 聊天列与输入框宽度计算",
        status: "active",
        turnsUsed: 2,
        maxTurns: 8,
        startedAt: Date.now() - 120_000,
        updatedAt: Date.now(),
      };
    }
    nextSessions.push(a.session, b.session);
    nextMessages[a.session.id] = a.messages;
    nextMessages[b.session.id] = b.messages;
  }

  if (opts?.includeRichSession) {
    nextSessions.push({
      id: "sess-b10-rich",
      workspaceId: "ws-b10",
      title: "NSH 架构与流式渲染验证",
      engine: "claude-code" as const,
      model: "claude-sonnet-4-6",
      effort: "medium" as const,
      permissionMode: "default" as const,
      updatedAt: 2_000_000,
    });
    nextMessages["sess-b10-rich"] = [
      {
        id: "rich-u-1",
        sessionId: "sess-b10-rich",
        role: "user",
        content: "请帮我核对 Electron 与 NSH 两端在字体、布局、间距与表格排版上的核心差异，并给出优先修复项。",
        createdAt: 1_999_000,
      },
      {
        id: "rich-a-1",
        sessionId: "sess-b10-rich",
        role: "assistant",
        content: BATCH10_RICH_MARKDOWN_CONTENT,
        createdAt: 2_000_000,
      },
    ];
  }

  if (opts?.includeBlankSession) {
    nextSessions.push({
      id: "sess-b10-blank",
      workspaceId: "ws-b10",
      title: "新建对话",
      engine: "claude-code" as const,
      model: "claude-sonnet-4-6",
      effort: "medium" as const,
      permissionMode: "default" as const,
      updatedAt: 3_000_000,
    });
    nextMessages["sess-b10-blank"] = [];
  }

  sessions.set(nextSessions);
  messagesBySession.set(nextMessages);

  if (opts?.withGoalAndQueue) {
    queuedMessagesBySession.set({
      "sess-b10-a": [
        {
          id: "q-b10-1",
          text: "队列消息对齐校验：确认宽度跟随 inputWidth",
          createdAt: Date.now(),
        },
      ],
    });
  } else {
    queuedMessagesBySession.set({});
  }

  const firstId = opts?.includeRichSession
    ? "sess-b10-rich"
    : opts?.includeBlankSession && opts?.includeLongSessions === false
      ? "sess-b10-blank"
      : nextSessions[0]?.id ?? null;
  activeSessionId.set(firstId);
  soloView.set("chat");
  messageNavRailEnabled.set(true);
  leftSidebarCollapsed.set(false);
  leftSidebarRail.set(false);
  leftSidebarWidth.set(260);
  rightSidebarOpen.set(false);
  rightSidebarWidth.set(380);
}

seedBaseWorkspace({ includeLongSessions: true, includeRichSession: true, includeBlankSession: true });

host.on("seed", (raw) => {
  const data = (raw ?? {}) as {
    harnessMode?: HarnessMode;
    connectionMode?: "demo" | "real";
    userId?: string;
    includeRichSession?: boolean;
    includeLongSessions?: boolean;
    includeBlankSession?: boolean;
    withGoalAndQueue?: boolean;
    activeSessionId?: string;
    theme?: "cindy-dark" | "cindy-light";
    leftSidebarCollapsed?: boolean;
    rightSidebarOpen?: boolean;
    toolbarWrapperWidth?: number;
  };
  if (data.theme) selectTheme(data.theme);
  seedBaseWorkspace({
    mode: data.connectionMode,
    userId: data.userId,
    includeRichSession: data.includeRichSession,
    includeLongSessions: data.includeLongSessions,
    includeBlankSession: data.includeBlankSession,
    withGoalAndQueue: data.withGoalAndQueue,
  });
  if (data.activeSessionId) activeSessionId.set(data.activeSessionId);
  if (typeof data.leftSidebarCollapsed === "boolean") leftSidebarCollapsed.set(data.leftSidebarCollapsed);
  if (typeof data.rightSidebarOpen === "boolean") rightSidebarOpen.set(data.rightSidebarOpen);
  if (typeof data.toolbarWrapperWidth === "number") toolbarWrapperWidth.set(data.toolbarWrapperWidth);
  harnessMode.set(data.harnessMode ?? "solo");
  return { ok: true, activeSessionId: activeSessionId() };
});

host.on("setLayoutPref", async (raw) => {
  const data = (raw ?? {}) as {
    mode?: ChatLayoutMode;
    width?: number;
    preview?: number | null;
  };
  if (data.mode !== undefined) setChatLayoutModePref(data.mode);
  if (typeof data.width === "number") setChatLayoutWidthPref(data.width);
  if (data.preview !== undefined) previewChatLayoutWidth(data.preview);
  await flushChatLayoutWritesForTests();
  return {
    mode: chatLayoutMode(),
    savedWidth: chatLayoutSavedWidthPercent(),
    previewWidth: chatLayoutPreviewWidthPercent(),
    effectiveWidth: effectiveChatLayoutWidthPercent(),
    activeWide: activeWideChatWidthPercent(),
  };
});

host.on("getLayoutPrefState", async () => {
  await flushChatLayoutWritesForTests();
  const mKey = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX) ?? CHAT_LAYOUT_MODE_SUFFIX;
  const wKey = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX) ?? CHAT_LAYOUT_WIDTH_SUFFIX;
  publishProbe("layoutPrefState", {
    mode: chatLayoutMode(),
    savedWidth: chatLayoutSavedWidthPercent(),
    previewWidth: chatLayoutPreviewWidthPercent(),
    effectiveWidth: effectiveChatLayoutWidthPercent(),
    activeWide: activeWideChatWidthPercent(),
    storedMode: await Storage.getItem(mKey),
    storedWidth: await Storage.getItem(wKey),
  });
});

host.on("cancelPreview", () => {
  cancelChatLayoutPreview();
  publishProbe("previewCancelled", {
    savedWidth: chatLayoutSavedWidthPercent(),
    previewWidth: chatLayoutPreviewWidthPercent(),
    effectiveWidth: effectiveChatLayoutWidthPercent(),
  });
});

host.on("simulateReloadPrefs", async (raw) => {
  const data = (raw ?? {}) as { userId?: string };
  if (data.userId) {
    connectionMode.set("real");
    credentials.set(makeCreds(data.userId));
    setActivePersistenceOwner(data.userId);
  }
  resetChatLayoutPrefsState();
  await loadChatLayoutPrefsFromStorage();
  publishProbe("reloadedPrefs", {
    mode: chatLayoutMode(),
    savedWidth: chatLayoutSavedWidthPercent(),
    effectiveWidth: effectiveChatLayoutWidthPercent(),
    activeWide: activeWideChatWidthPercent(),
  });
});

host.on("clearStoredPrefs", async (raw) => {
  const data = (raw ?? {}) as { userId?: string };
  const owner = data.userId;
  const mKey = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, owner) ?? CHAT_LAYOUT_MODE_SUFFIX;
  const wKey = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, owner) ?? CHAT_LAYOUT_WIDTH_SUFFIX;
  await Storage.removeItem(mKey);
  await Storage.removeItem(wKey);
});

host.on("selectSession", (raw) => {
  const { sessionId } = raw as { sessionId: string };
  selectSoloSession(sessionId);
  publishProbe("selectedSession", { activeSessionId: activeSessionId() });
});

host.on("setSidebars", (raw) => {
  const data = (raw ?? {}) as { leftCollapsed?: boolean; rightOpen?: boolean; rightWidth?: number };
  if (typeof data.leftCollapsed === "boolean") leftSidebarCollapsed.set(data.leftCollapsed);
  if (typeof data.rightOpen === "boolean") rightSidebarOpen.set(data.rightOpen);
  if (typeof data.rightWidth === "number") rightSidebarWidth.set(data.rightWidth);
});

host.on("setToolbarWrapperWidth", (raw) => {
  const { width } = raw as { width: number };
  toolbarWrapperWidth.set(width);
});

host.on("setTheme", (raw) => {
  const { theme } = raw as { theme: "cindy-dark" | "cindy-light" };
  selectTheme(theme);
});

host.on("appendIncomingReply", (raw) => {
  const { sessionId, id, content } = raw as { sessionId: string; id: string; content: string };
  messagesBySession.update((map) => ({
    ...map,
    [sessionId]: [
      ...(map[sessionId] ?? []),
      {
        id,
        sessionId,
        role: "assistant" as const,
        content,
        createdAt: Date.now(),
      },
    ],
  }));
});

host.on("findControl", (raw) => {
  const data = (raw ?? {}) as { open: boolean; query?: string };
  if (data.open) {
    openFindBar();
    if (data.query !== undefined) setFindQuery(data.query);
  } else {
    closeFindBar();
  }
});

host.on("getScrollDiagnostics", (raw) => {
  const { sessionId } = raw as { sessionId: string };
  publishProbe(
    "scrollDiagnostics",
    readChatScrollDiagnostics(buildSoloScrollScopeKey(sessionId, "main")) ?? null,
  );
});

host.on("setComposerDraft", (raw) => {
  const { text } = raw as { text: string };
  composerDraft.set(text);
  publishProbe("composerDraft", { draft: composerDraft() });
});

host.on("getComposerDraft", () => {
  publishProbe("composerDraft", { draft: composerDraft() });
});

host.on("setStreamingState", (raw) => {
  const { streaming } = raw as { streaming: boolean };
  isStreaming.set(streaming);
});

host.on("triggerStopStreaming", () => {
  stopStreaming();
  publishProbe("streamingState", { streaming: isStreaming() });
});

function Batch10LayoutApp() {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="batch10-harness-root"
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: themeColor("content-area", tokens().surface),
      }}
    >
      <If when={harnessMode() === "solo"}>
        <SoloWorkspace />
      </If>

      <If when={harnessMode() === "solo-with-sidebars"}>
        <View style={{ flex: 1, flexDirection: "row", minHeight: 0, minWidth: 0 }}>
          <If when={!leftSidebarCollapsed()}>
            <View
              testID="b10-left-sidebar-pane"
              style={{
                width: leftSidebarWidth(),
                flexShrink: 0,
                backgroundColor: tokens().surfaceElevated,
                borderRightWidth: 1,
                borderColor: tokens().borderSubtle,
              }}
            />
          </If>
          <View testID="b10-center-pane" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            <SoloWorkspace />
          </View>
          <If when={rightSidebarOpen()}>
            <View
              testID="b10-right-sidebar-pane"
              style={{
                width: rightSidebarWidth(),
                flexShrink: 0,
                backgroundColor: tokens().surfaceElevated,
                borderLeftWidth: 1,
                borderColor: tokens().borderSubtle,
              }}
            />
          </If>
        </View>
      </If>

      <If when={harnessMode() === "solo-and-settings"}>
        <View style={{ flex: 1, flexDirection: "row", minHeight: 0, minWidth: 0 }}>
          <View
            testID="b10-settings-pane"
            style={{
              width: 460,
              flexShrink: 0,
              padding: 16,
              borderRightWidth: 1,
              borderColor: tokens().borderDefault,
              backgroundColor: tokens().surfaceCard,
            }}
          >
            <ChatLayoutSettings />
          </View>
          <View testID="b10-live-solo-pane" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            <SoloWorkspace />
          </View>
        </View>
      </If>

      <If when={harnessMode() === "app-shell"}>
        <AppShell />
      </If>

      <If when={harnessMode() === "toolbar-probe"}>
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            padding: 12,
          }}
        >
          <View
            testID="b10-toolbar-wrapper"
            style={{
              width: toolbarWrapperWidth(),
              flexShrink: 0,
            }}
          >
            <BeatriceComposer variant="chat" maxWidth={() => toolbarWrapperWidth()} />
          </View>
        </View>
      </If>

      <AppToastHost />
      <ConfirmDialogHost />
      <Input
        autoCorrect={false}
        testID="b10-probe-out"
        value={probeOut()}
        readonly
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
    </View>
  );
}

mount(() => <Batch10LayoutApp />);
