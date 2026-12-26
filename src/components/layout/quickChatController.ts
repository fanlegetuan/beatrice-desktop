/**
 * [INPUT]:  Solo session/workspace/capability/model/orca/sideChat stores and `./quickChatControl`.
 * [OUTPUT]: `createQuickChatController` & `QuickChatController` owning all QuickChat drawer
 *           state, focus effect/cleanup, workspace/engine/model/permission/plan resolution,
 *           `+` quick actions, attachment handling, and independent multi-turn send logic.
 * [POS]:    State/action controller for lazy-loaded `QuickChatPopup` (`src/components/layout/quickChatController.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, linkedSignal, signal, untracked, type ViewRef } from "nsh";
import { tr } from "../../i18n";
import {
  activeSession,
  activeSpace,
  activeStreamingSessionIds,
  activeWorkspace,
  appMode,
  capabilitiesByEngine,
  connectionMode,
  credentials,
  exitPlanMode,
  listedSessions,
  messagesBySession,
  quickChatOpen,
  refreshCurrentCredentials,
  selectSoloSession,
  sendSoloMessage,
  sessions,
  setRightSidebarTab,
  setSessionGoal,
  setSessionPermissionMode,
  stopStreaming,
  toggleSessionPlanMode,
  workspaces,
} from "../../state/appStore";
import { pickLocalFiles } from "../../state/m3Store";
import { fileToSend } from "../../state/app/attachedPictures";
import { closeRightSidebarTab, openRightSidebarTabs } from "../../state/models/rightSidebarChromeModel";
import {
  confirmAndEndOrcaTeam,
  isOrcaWorkerSession,
  openOrcaCreateModal,
  orcaTeamsByLead,
} from "../../state/orcaStore";
import {
  clearSideChat,
  sendSideChatQuestion,
  sideChatBusy,
  sideChatByWorkspace,
  sideChatDraft,
} from "../../state/rightSidebarExtrasStore";
import { openNewGoalDialog } from "../../state/soloInteractionStore";
import type { AgentEngine, ComposerAttachment, PermissionMode, SoloSessionItem } from "../../transport/types";
import type { ComposerPlusQuickAction } from "../new-chat/AtMentionPanel";
import { showToast } from "../ui";
import { closeQuickChatPopup, quickChatInputFocused } from "./quickChatControl";

export function createQuickChatController() {
  const inputHeight = signal(60);
  const composing = signal(false);
  const expanded = signal(false);
  const historyMenuOpen = linkedSignal(() => {
    void quickChatOpen();
    return false;
  });
  const workspaceMenuOpen = linkedSignal(() => {
    void quickChatOpen();
    return false;
  });
  const plusMenuOpen = linkedSignal(() => {
    void quickChatOpen();
    return false;
  });
  const plusQuery = linkedSignal(() => {
    void quickChatOpen();
    return "";
  });
  const selectedSessionId = signal<string | null>(null);
  const selectedWorkspaceId = signal<string | null>(null);
  const quickEngine = signal<AgentEngine | null>(null);
  const quickModel = signal<string | null>(null);
  const quickEffort = signal<string | null>(null);
  const quickFastMode = signal<boolean | null>(null);
  const quickPermissionMode = signal<PermissionMode | null>(null);
  const quickPlanMode = signal(false);
  const quickAttachments = signal<ComposerAttachment[]>([]);
  let inputRef: ViewRef | null = null;
  let openFocusTimer: ReturnType<typeof setTimeout> | null = null;

  effect(() => {
    const isOpen = quickChatOpen();
    if (openFocusTimer !== null) {
      clearTimeout(openFocusTimer);
      openFocusTimer = null;
    }
    if (!isOpen) {
      if (untracked(quickChatInputFocused)) quickChatInputFocused.set(false);
      return;
    }
    openFocusTimer = setTimeout(() => {
      openFocusTimer = null;
      if (!quickChatOpen()) return;
      try {
        inputRef?.focus();
      } catch {
        // Headless / unfocused environment
      }
    }, 0);
  });

  cleanup(() => {
    if (openFocusTimer !== null) {
      clearTimeout(openFocusTimer);
      openFocusTimer = null;
    }
    quickChatInputFocused.set(false);
    inputRef = null;
  });

  function setInputRef(el: ViewRef | null): void {
    inputRef = el;
  }

  const effectiveWorkspace = () => {
    const chosenId = selectedWorkspaceId();
    if (chosenId === "__dialogue__") {
      return workspaces().find((w) => w.rootUri === "awb://default" || w.name === "default") ?? null;
    }
    if (chosenId) {
      const hit = workspaces().find((w) => w.id === chosenId);
      if (hit) return hit;
    }
    return activeWorkspace();
  };

  const isDialogueWorkspace = () => {
    const ws = effectiveWorkspace();
    return !ws || ws.rootUri === "awb://default" || ws.name === "default";
  };

  const projectWorkspaces = () =>
    workspaces().filter((w) => w.rootUri !== "awb://default" && w.name !== "default");

  const wsKey = () =>
    appMode() === "team" && !selectedWorkspaceId()
      ? `team:${activeSpace()?.id ?? "default"}`
      : effectiveWorkspace()?.rootUri ?? "awb://default";

  const activeSelectedSession = () => {
    const sid = selectedSessionId();
    return sid ? (sessions().find((s) => s.id === sid) ?? null) : null;
  };

  const recentConversations = () =>
    listedSessions()
      .filter((s) => !s.archived)
      .slice(0, 20);

  const effectiveEngine = (): AgentEngine =>
    quickEngine() ?? activeSelectedSession()?.engine ?? activeSession()?.engine ?? "claude-code";

  /** The model shown is the one asked: the picked one, the open task's if it is of this engine, or the server's first choice. */
  const chosenModel = (): string => {
    const task = [activeSelectedSession(), activeSession()].find((sess) => sess?.model && sess.engine === effectiveEngine());
    return quickModel() || task?.model || capabilitiesByEngine()[effectiveEngine()]?.defaultModel || "";
  };

  const effectivePermissionMode = (): PermissionMode => {
    const raw =
      quickPermissionMode() ??
      activeSelectedSession()?.permissionMode ??
      activeSession()?.permissionMode ??
      "default";
    return effectiveEngine() === "codex" && (raw === "acceptEdits" || raw === "plan")
      ? "default"
      : raw;
  };

  const effectiveEffort = (): string | null => {
    const sess = activeSelectedSession();
    if (sess) return sess.effort ?? null;
    return (
      quickEffort() ??
      (activeSession()?.engine === effectiveEngine() ? (activeSession()?.effort ?? null) : null)
    );
  };

  const effectiveFastMode = (): boolean => {
    const sess = activeSelectedSession();
    if (sess) return Boolean(sess.fastMode);
    return (
      quickFastMode() ??
      Boolean(activeSession()?.engine === effectiveEngine() && activeSession()?.fastMode)
    );
  };

  const effectivePlanMode = (): boolean => {
    const sess = activeSelectedSession();
    return sess ? Boolean(sess.planModeEnabled) || sess.permissionMode === "plan" : quickPlanMode();
  };

  function resetQuickDraftOverrides(): void {
    quickEngine.set(null);
    quickModel.set(null);
    quickEffort.set(null);
    quickFastMode.set(null);
    quickPermissionMode.set(null);
    quickPlanMode.set(false);
  }

  function focusQuickInput(): void {
    try {
      inputRef?.focus();
    } catch {
      // Headless / unfocused environment
    }
  }

  function appendDraftToken(token: string): void {
    const cur = sideChatDraft();
    const sep = cur.length > 0 && !/\s$/.test(cur) ? " " : "";
    sideChatDraft.set(`${cur}${sep}${token} `);
    focusQuickInput();
  }

  const displayMessages = () => {
    const sess = activeSelectedSession();
    if (sess) {
      return (messagesBySession()[sess.id] ?? []).map((m) => ({
        id: m.id,
        role: m.role === "user" ? ("user" as const) : ("assistant" as const),
        content: m.content,
      }));
    }
    return sideChatByWorkspace()[wsKey()] ?? [];
  };

  const isSelectedStreaming = () => {
    const sid = selectedSessionId();
    return Boolean(sid && activeStreamingSessionIds()[sid]);
  };

  const isRemoteWorkspace = () => {
    const root = effectiveWorkspace()?.rootUri ?? "";
    return !root || root.startsWith("awb://") || root.startsWith("ssh://");
  };

  const canEditExtraDirs = () => connectionMode() === "demo" || !isRemoteWorkspace();

  function closePlusMenu(restoreFocus = true): void {
    plusMenuOpen.set(false);
    plusQuery.set("");
    if (restoreFocus) focusQuickInput();
  }

  function handleNewChat(): void {
    selectedSessionId.set(null);
    resetQuickDraftOverrides();
    quickAttachments.set([]);
    clearSideChat(wsKey());
    historyMenuOpen.set(false);
    plusMenuOpen.set(false);
    plusQuery.set("");
    focusQuickInput();
  }

  async function handleAttachQuickFiles(): Promise<void> {
    const ws = effectiveWorkspace() ?? workspaces()[0] ?? null;
    const place = { mode: connectionMode(), creds: credentials(), rootUri: ws?.rootUri ?? "awb://default" };
    await pickLocalFiles(
      () => true,
      (file) => quickAttachments.set([...quickAttachments(), fileToSend(file, place)]),
    );
  }

  function handleQuickPermissionChange(mode: PermissionMode): void {
    const sess = activeSelectedSession();
    if (sess) {
      setSessionPermissionMode(mode, sess.id);
      return;
    }
    quickPermissionMode.set(mode);
  }

  function handleToggleQuickPlanMode(): void {
    const sess = activeSelectedSession();
    if (sess) {
      toggleSessionPlanMode(undefined, sess.id);
      return;
    }
    quickPlanMode.set(!quickPlanMode());
  }

  function handleExitQuickPlanMode(): void {
    const sess = activeSelectedSession();
    if (sess) {
      exitPlanMode(sess.id);
      return;
    }
    quickPlanMode.set(false);
  }

  function createQuickChatSession(titleFallback: string): SoloSessionItem | null {
    const targetWs = effectiveWorkspace() ?? workspaces()[0] ?? null;
    if (!targetWs) return null;
    const createdId = `sess-quick-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const desiredEngine = effectiveEngine();
    const desiredModel = chosenModel();
    const desiredEffort = effectiveEffort();
    const desiredFast = effectiveFastMode();
    const desiredPerm = effectivePermissionMode();
    const created: SoloSessionItem = {
      id: createdId,
      workspaceId: targetWs.id,
      title: titleFallback || tr("quickChat.newConversation"),
      engine: desiredEngine,
      model: desiredModel,
      ...(desiredEffort ? { effort: desiredEffort } : {}),
      ...(desiredFast ? { fastMode: true } : {}),
      permissionMode: desiredPerm,
      ...(quickPlanMode() ? { planModeEnabled: true } : {}),
      pinned: false,
      updatedAt: Date.now(),
    };
    sessions.set([created, ...sessions()]);
    messagesBySession.set({ ...messagesBySession(), [createdId]: [] });
    selectedSessionId.set(createdId);
    resetQuickDraftOverrides();
    return created;
  }

  function handleOpenFullSession(): void {
    const sid = selectedSessionId();
    if (!sid) return;
    appMode.set("solo");
    selectSoloSession(sid);
    closeQuickChatPopup();
  }

  const plusQuickActions = (): ComposerPlusQuickAction[] => {
    const sess = activeSelectedSession();
    const sid = sess?.id ?? "";
    const engine = effectiveEngine();
    const cap = capabilitiesByEngine()[engine];
    const busy = isSelectedStreaming();
    const planSupported = cap ? cap.planModeSupported !== false : true;
    const inPlan = effectivePlanMode();
    const collabEligible = !sess || !isOrcaWorkerSession(sid);
    const collabEnabled = Boolean(sid && orcaTeamsByLead()[sid]?.status === "active");

    const actions: ComposerPlusQuickAction[] = [
      {
        id: "new-goal",
        testID: "quick-chat-plus-goal-btn",
        icon: "target",
        label: tr("goal.newGoalMenuItem"),
        disabled: busy,
        disabledReason: busy ? tr("solo.streaming") : undefined,
        onSelect: () => {
          closePlusMenu(false);
          if (appMode() !== "solo") appMode.set("solo");
          if (sess) {
            openNewGoalDialog({
              sessionId: sess.id,
              initialObjective: sideChatDraft(),
            });
            return;
          }
          openNewGoalDialog({
            initialObjective: sideChatDraft(),
            onSubmitOverride: (objective, limits) => {
              const created = createQuickChatSession(objective.slice(0, 36));
              if (created) {
                setSessionGoal(created.id, objective, "active", limits);
                sideChatDraft.set("");
              }
            },
          });
        },
      },
      {
        id: "plan-mode",
        testID: "quick-chat-plus-plan-btn",
        icon: "clipboard-list",
        label: tr("planMode.menuItem"),
        checked: inPlan,
        disabled: busy || !planSupported,
        disabledReason: !planSupported
          ? tr("planMode.unsupported")
          : busy
            ? tr("solo.streaming")
            : undefined,
        onSelect: () => {
          closePlusMenu(true);
          handleToggleQuickPlanMode();
        },
      },
    ];

    if (collabEligible) {
      actions.push({
        id: "collaboration",
        testID: "quick-chat-plus-collab-btn",
        icon: "users",
        label: tr("solo.collabMode"),
        checked: collabEnabled,
        emphasized: collabEnabled,
        disabled: busy,
        disabledReason: busy ? tr("solo.streaming") : undefined,
        onSelect: () => {
          closePlusMenu(false);
          if (sess && collabEnabled) {
            void confirmAndEndOrcaTeam(sess.id, {
              onCloseTab: () => {
                const next = closeRightSidebarTab("orca", "orca", openRightSidebarTabs());
                if (next) setRightSidebarTab(next);
              },
            }).then((res) => {
              if (res.error) {
                showToast({ title: res.error, tone: "error" });
              } else if (res.ended) {
                showToast({ title: tr("orca.teamEnded"), tone: "info" });
              }
            });
            return;
          }
          const target = sess ?? createQuickChatSession(tr("quickChat.newConversation"));
          if (!target) return;
          if (appMode() !== "solo") appMode.set("solo");
          openOrcaCreateModal({
            leadSessionId: target.id,
            mode: "enable",
            showWorkdir: false,
          });
        },
      });
    }
    return actions;
  };

  async function handleSend(): Promise<void> {
    const sess = activeSelectedSession();
    if (sess && activeStreamingSessionIds()[sess.id]) {
      stopStreaming(sess.id);
      return;
    }
    if (sideChatBusy()) return;
    const text = sideChatDraft().trim();
    const atts = quickAttachments();
    if (!text && atts.length === 0) return;
    sideChatDraft.set("");
    quickAttachments.set([]);
    inputHeight.set(60);

    if (sess) {
      await sendSoloMessage(text, {
        sessionId: sess.id,
        independent: true,
        attachments: atts,
      });
      return;
    }

    // Create a genuine multi-turn Solo session in the target workspace without touching main activeSessionId or composer focus.
    const created = createQuickChatSession(text.slice(0, 36) || tr("quickChat.newConversation"));
    if (created) {
      await sendSoloMessage(text, {
        sessionId: created.id,
        independent: true,
        attachments: atts,
      });
      if (quickChatOpen()) {
        focusQuickInput();
      }
      return;
    }

    await sendSideChatQuestion(wsKey(), text, {
      mode: connectionMode(),
      creds: credentials(),
      engine: effectiveEngine(),
      model: chosenModel() || undefined,
      workspaceUri:
        appMode() === "team" && !selectedWorkspaceId()
          ? null
          : (effectiveWorkspace()?.rootUri ?? "awb://default"),
      refreshToken: refreshCurrentCredentials,
    });
  }

  return {
    inputHeight,
    composing,
    expanded,
    historyMenuOpen,
    workspaceMenuOpen,
    plusMenuOpen,
    plusQuery,
    selectedSessionId,
    selectedWorkspaceId,
    quickEngine,
    quickModel,
    quickEffort,
    quickFastMode,
    quickPermissionMode,
    quickAttachments,
    setInputRef,
    effectiveWorkspace,
    isDialogueWorkspace,
    projectWorkspaces,
    activeSelectedSession,
    recentConversations,
    effectiveEngine,
    chosenModel,
    effectivePermissionMode,
    effectiveEffort,
    effectiveFastMode,
    effectivePlanMode,
    resetQuickDraftOverrides,
    focusQuickInput,
    appendDraftToken,
    displayMessages,
    isSelectedStreaming,
    canEditExtraDirs,
    closePlusMenu,
    handleNewChat,
    handleAttachQuickFiles,
    handleQuickPermissionChange,
    handleExitQuickPlanMode,
    handleOpenFullSession,
    plusQuickActions,
    handleSend,
  };
}

export type QuickChatController = ReturnType<typeof createQuickChatController>;
