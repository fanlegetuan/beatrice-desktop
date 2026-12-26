/**
 * INPUT:  Host messages switching Solo/Team mode, toggling RightSidebar open/closed,
 *         staging composer attachments, or toggling Settings overlay.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />`
 *         in Demo mode with reactive probe state for verifying all `DIFF-003` Ask Beatrice
 *         (QuickChatBar + QuickChatPopup) matrix combinations, immediate keyboard typing,
 *         close button & Escape dismissal, focus restoration, and non-destructive state preservation.
 * POS:    Test-only fixture for `src/protocol/diff003QuickChat.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { composerInputFocused, requestComposerEditorFocus } from "../../components/new-chat/composerEditorBus";
import {
  quickChatInputFocused,
  quickChatLauncherFocused,
} from "../../components/layout/QuickChatPopup";
import {
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  appMode,
  composerDraft,
  connectionMode,
  messagesBySession,
  quickChatOpen,
  rightSidebarOpen,
  rightSidebarTab,
  sessions,
  settingsOpen,
  spaces,
  workspaces,
} from "../../state/app/coreSignals";
import { closeSettings, openSettingsAt } from "../../state/appStore";
import {
  composerAttachments,
  homeUsageDashboardEnabled,
  soloView,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import {
  resetTeamChatWindowsState,
  teamFloatingChatInputFocused,
  teamFloatingChatOpen,
} from "../../state/teamChatWindowStore";
import { spaceEmployees, teamChats } from "../../state/teamStore";
import { clearSideChat, sideChatDraft } from "../../state/rightSidebarExtrasStore";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import type { ComposerAttachment } from "../../transport/types";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);
worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

const stateTick = signal(0);

function seedState(): void {
  connectionMode.set("demo");
  settingsOpen.set(false);
  quickChatOpen.set(false);
  resetTeamChatWindowsState();
  sideChatDraft.set("");
  clearSideChat("awb://diff003-ws");
  clearSideChat("team:space-diff003");
  teamChats.set([]);
  spaceEmployees.set([
    {
      id: "emp-assistant",
      name: "演示助手",
      display_name: "演示助手",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      role: "assistant",
      status: "online",
      description: "测试数字员工",
      instructions: "",
      effort: "medium",
      access: "space",
      max_concurrent: 6,
      memory_enabled: true,
      ssh_enabled: true,
      docs_enabled: true,
      host_enabled: false,
      allow_manage_employees: false,
      system_key: null,
      can_invoke: true,
      can_manage: true,
      starters: [],
      archived_at: null,
    },
  ]);
  workspaces.set([
    {
      id: "ws-diff003",
      name: "diff003-ws",
      kind: "awb",
      rootUri: "awb://diff003-ws",
      updatedAt: Date.now() - 10_000,
    },
  ]);
  activeWorkspaceId.set("ws-diff003");
  sessions.set([
    {
      id: "sess-diff003",
      workspaceId: "ws-diff003",
      title: "DIFF-003 已有对话",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      updatedAt: Date.now() - 5_000,
      permissionMode: "default",
    },
  ]);
  activeSessionId.set("sess-diff003");
  messagesBySession.set({
    "sess-diff003": [
      {
        id: "m-1",
        sessionId: "sess-diff003",
        role: "user",
        content: "已有问题",
        createdAt: Date.now() - 9_000,
      },
      {
        id: "m-2",
        sessionId: "sess-diff003",
        role: "assistant",
        content: "已有回答",
        createdAt: Date.now() - 8_000,
      },
    ],
  });
  spaces.set([
    {
      id: "space-diff003",
      name: "Beatrice Core",
      slug: "beatrice-core",
      role: "owner",
      issue_prefix: "BC",
    },
  ]);
  activeSpaceId.set("space-diff003");
  appMode.set("solo");
  soloView.set("chat");
  rightSidebarTab.set("files");
  rightSidebarOpen.set(false);
  composerDraft.set("");
  composerAttachments.set([]);
  stateTick.set(stateTick() + 1);
}

seedState();

host.on("configure", (raw) => {
  const cfg = (raw ?? {}) as {
    mode?: "solo" | "team";
    rightSidebarOpen?: boolean;
    composerDraft?: string;
    attachments?: ComposerAttachment[];
    focusComposer?: boolean;
    settingsOpen?: boolean;
    resetSideChatDraft?: boolean;
  };
  if (cfg.settingsOpen === false) closeSettings();
  if (cfg.mode) {
    appMode.set(cfg.mode);
    if (cfg.mode === "solo") soloView.set("chat");
  }
  if (typeof cfg.rightSidebarOpen === "boolean") {
    rightSidebarOpen.set(cfg.rightSidebarOpen);
  }
  if (typeof cfg.composerDraft === "string") {
    composerDraft.set(cfg.composerDraft);
  }
  if (Array.isArray(cfg.attachments)) {
    composerAttachments.set(cfg.attachments);
  }
  if (cfg.resetSideChatDraft) {
    sideChatDraft.set("");
  }
  if (cfg.settingsOpen === true) {
    openSettingsAt("general");
  }
  if (cfg.focusComposer) {
    requestComposerEditorFocus();
  }
  stateTick.set(stateTick() + 1);
});

function probeJson(): string {
  stateTick();
  return JSON.stringify({
    appMode: appMode(),
    quickChatOpen: quickChatOpen(),
    teamFloatingChatOpen: teamFloatingChatOpen(),
    quickChatInputFocused: quickChatInputFocused(),
    teamFloatingChatInputFocused: teamFloatingChatInputFocused(),
    quickChatLauncherFocused: quickChatLauncherFocused(),
    composerFocused: composerInputFocused(),
    rightSidebarOpen: rightSidebarOpen(),
    rightSidebarTab: rightSidebarTab(),
    settingsOpen: settingsOpen(),
    composerDraft: composerDraft(),
    composerAttachments: composerAttachments().map((a) => ({ id: a.id, name: a.name })),
    sideChatDraft: sideChatDraft(),
  });
}

function Harness() {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="diff003-probe-json" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
