/**
 * [INPUT]:  Global overlay, modal, composer, and right-sidebar signals across Solo & Team modes.
 * [OUTPUT]: Pure & imperative shortcut action handlers (`canApprovePendingPlanNow`, `handleGlobalPlanApproveEnter`, `closeTopLayer`, `handleGlobalEscape`, `handleModEnterShortcut`, `handleCycleRightSidebarTab`) plus keymap combo helpers for `shortcuts.ts`.
 * [POS]:    `src/app/`.
 */
import { platform } from "nsh";
import {
  closeCredentialStoreHelpDialog,
  credentialStoreHelpOpen,
} from "../components/layout/shellBannersModel";
import { closeQuickChatPopup } from "../components/layout/quickChatControl";
import {
  closeTeamFloatingChat,
  teamFloatingChatOpen,
} from "../state/teamChatWindowStore";
import { popoutTabIds, rightSidebarDetached } from "../components/layout/sidebarWindowModel";
import { railPanelState, railPanelStore } from "../components/sidebar/railPanelStore";
import { dismissActiveSidebarPeek } from "../components/sidebar/useSidebarPeek";
import {
  exitSidebarSearch,
  sidebarSearchFocused,
} from "../components/sidebar/SidebarTopNav";
import { sidebarSearchMenuOpen } from "../state/sidebarSearchStore";
import { hasPendingConfirm, resolveActiveConfirm } from "../components/ui/ConfirmDialog";
import { consumeTopModalEscape } from "../components/ui/modalEscapeRegistry";
import {
  APP_EXIT_INTERRUPTED_REASON,
  resolvePromotedTailErrorMessage,
} from "../components/chat/chatErrorsModel";
import {
  cycleRightSidebarTab,
  openRightSidebarTabs,
  resolveVisibleRightSidebarTabIds,
} from "../features/right-sidebar/rightSidebarChromeModel";
import {
  activeSessionId,
  activeMessages,
  activeSession,
  appMode,
  approvePendingPlanAction,
  cancelPendingPlanAction,
  closeSettings,
  composerComposing,
  teamCommentComposing,
  credentialSwitchWaitBySession,
  dismissLiveSessionError,
  dismissTailErrorMessage,
  effectiveRightSidebarTab,
  hasOpenModal,
  isRightSidebarCurrentlyVisible,
  quickChatOpen,
  isStreaming,
  liveErrorBySession,
  rightSidebarMaximized,
  setRightSidebarTab,
  sendSoloMessage,
  settingsOpen,
  sidebarSearchQuery,
  steerQueuedMessageAction,
} from "../state/appStore";
import { cancelQueueEdit } from "../state/app/queueEdit";
import { browserCommentsOf } from "../state/browserCommentStore";
import { terminalDockMode } from "../state/terminalDockStore";
import {
  alternateFollowUpMode,
  resolveSoleSteerableQueuedMessage,
} from "../components/new-chat/worktreeQueueModel";
import { requestComposerEditorFocus } from "../components/new-chat/composerEditorBus";
import { composerAttachments, composerDraft, composerHasAtomChips } from "../state/composerDraftStore";
import {
  addRemoteProjectBusy,
  addRemoteProjectModalOpen,
  composerExtraDirsOpen,
  composerMentionOpen,
  composerSendKey,
  composerSlashOpen,
  soloView,
} from "../state/m3Store";
import { closeFindBar, findBarOpen } from "../state/findInPageStore";
import { closeCommandPalette, commandPaletteOpen } from "../state/commandPaletteStore";
import { isForeignSideChatTab } from "../state/sideChatStore";
import { resolvePlatformShortcutCombo } from "../state/settingsP1Store";
import {
  awbSshBrowseBusy,
  awbSshBrowseDialogState,
  closeAwbSshBrowseDialog,
} from "../features/settings/awbSshBrowseModel";
import {
  branchTreeModalOpen,
  cancelPlanFeedbackEdit,
  closeEditGoalDialog,
  closeNewGoalDialog,
  editGoalDialogModal,
  editingMessageDraft,
  editingMessageId,
  editingMessageSubmitting,
  followUpBehavior,
  newGoalDialogModal,
  pendingPlanBySession,
  planFeedbackEditing,
  queueEditingIdBySession,
  queuedMessagesBySession,
  rewindPreviewModal,
  setSessionTodoExpanded,
  steeringQueuedIdsBySession,
  todosBySession,
} from "../state/soloInteractionStore";
import {
  dismissMediaLightbox,
  closeTextLightbox,
  closeToolPayloadLightbox,
  mediaLightboxState,
  textLightboxState,
  toolPayloadLightboxState,
} from "../state/lightboxStore";
import { activeMarkdownTableModal, closeMarkdownTableModal } from "../state/markdownTableModalStore";
import { requestTeamOnboardingEscape, teamOnboardingOpen } from "../features/team/teamOnboardingModel";
import { restoreSettingsTriggerFocus } from "../features/settings/settingsFocusHooks";

export function toKeymapCombo(combo: string | null, os: string = platform.os): string | null {
  if (!combo) return null;
  const resolved = resolvePlatformShortcutCombo(combo, os);
  return resolved || null;
}

/** True when a resolved physical keystroke is a bare/Shift-printable key that must never fire while typing. */
export function isBareShortcutCombo(combo: string): boolean {
  const low = combo.toLowerCase();
  if (low.includes("ctrl+") || low.includes("meta+") || low.includes("alt+") || low.includes("mod+")) {
    return false;
  }
  if (low === "escape" || low === "tab" || low === "shift+tab" || /^f([1-9]|1[0-9]|2[0-4])$/.test(low)) {
    return false;
  }
  return true;
}

/** Whether global Enter currently approves the active session's pending plan (upstream PlanActionCard.tsx:113-123). */
export function canApprovePendingPlanNow(): boolean {
  if (hasPendingConfirm() || hasOpenModal() || settingsOpen()) return false;
  if (appMode() !== "solo" || soloView() !== "chat") return false;
  const sid = activeSession()?.id;
  if (!sid) return false;
  const plan = pendingPlanBySession()[sid];
  if (!plan || plan.viewerState === "edit") return false;
  if (planFeedbackEditing()) return false;
  return true;
}

/** Handles global Enter to approve an active pending plan when not editing. Returns true if consumed. */
export function handleGlobalPlanApproveEnter(): boolean {
  if (!canApprovePendingPlanNow()) return false;
  const sid = activeSession()?.id;
  if (!sid) return false;
  void approvePendingPlanAction(sid);
  return true;
}

/** Closes the question, dialog or preview that is in front, in whichever window it is; `null` when there is none. */
export function closeTopLayer(): string | null {
  // While an IME composition is active in Solo or Team comment editors, Escape cancels the
  // native composition rather than dismissing app overlays or chat cards. Behind the settings neither has the focus, and
  // one that lost it in the middle of a word may never say that it ended.
  if (!settingsOpen() && (composerComposing() || teamCommentComposing())) return "composition";
  // ConfirmDialog owns Escape while open (matches upstream ErrorBanner.tsx:207 [role="alertdialog"]).
  // Because `keymap.bind("escape")` runs before Dialog's native closeOnEscape, explicitly cancel the active confirm.
  if (hasPendingConfirm()) {
    resolveActiveConfirm(false);
    return "confirm";
  }
  const topModal = consumeTopModalEscape();
  if (topModal) {
    return topModal;
  }
  if (credentialStoreHelpOpen()) {
    closeCredentialStoreHelpDialog();
    return "credential-store-help";
  }
  if (activeMarkdownTableModal()) {
    closeMarkdownTableModal();
    return "markdown-table-modal";
  }
  if (textLightboxState()) {
    closeTextLightbox();
    return "text-lightbox";
  }
  if (toolPayloadLightboxState()) {
    closeToolPayloadLightbox();
    return "tool-payload-lightbox";
  }
  if (mediaLightboxState()) {
    dismissMediaLightbox();
    return "media-lightbox";
  }
  return null;
}

/** Handles global Escape across modals, settings, and Solo chat inline cards in strict layer order. */
export function handleGlobalEscape(): string | null {
  const layer = closeTopLayer();
  if (layer) return layer === "composition" ? null : layer;
  if (awbSshBrowseDialogState().open) {
    if (awbSshBrowseBusy()) return "awb-ssh-browse-busy";
    closeAwbSshBrowseDialog();
    return "awb-ssh-browse";
  }
  if (addRemoteProjectModalOpen()) {
    if (addRemoteProjectBusy()) return "add-remote-project-busy";
    addRemoteProjectModalOpen.set(false);
    return "add-remote-project";
  }
  if (newGoalDialogModal().open) {
    if (newGoalDialogModal().saving) return "new-goal-dialog-busy";
    closeNewGoalDialog();
    requestComposerEditorFocus();
    return "new-goal-dialog";
  }
  if (editGoalDialogModal().open) {
    closeEditGoalDialog();
    return "edit-goal-dialog";
  }
  if (rewindPreviewModal()) {
    rewindPreviewModal.set(null);
    return "rewind-preview";
  }
  if (branchTreeModalOpen()) {
    branchTreeModalOpen.set(false);
    return "branch-tree";
  }
  if (commandPaletteOpen()) {
    closeCommandPalette();
    return "command-palette";
  }
  if (quickChatOpen()) {
    closeQuickChatPopup();
    return "quick-chat";
  }
  if (teamFloatingChatOpen() && findBarOpen()) {
    closeFindBar();
    return "find-bar";
  }
  if (teamFloatingChatOpen()) {
    closeTeamFloatingChat();
    return "team-floating-chat";
  }
  if (findBarOpen()) {
    closeFindBar();
    return "find-bar";
  }
  if (teamOnboardingOpen()) {
    requestTeamOnboardingEscape();
    return "team-onboarding";
  }
  // Settings overlay sits above Solo/Team workspace — Escape must close Settings before any background chat card.
  if (settingsOpen()) {
    closeSettings();
    restoreSettingsTriggerFocus();
    return "settings";
  }
  if (railPanelState().openProjectKey !== null) {
    railPanelStore.closeProject();
    return "rail-panel-l2";
  }
  if (railPanelState().openSection !== null) {
    railPanelStore.closeAll();
    return "rail-panel";
  }
  if (dismissActiveSidebarPeek()) {
    return "sidebar-peek";
  }
  if (sidebarSearchMenuOpen()) {
    sidebarSearchMenuOpen.set(false);
    return "sidebar-search-menu";
  }
  if (appMode() === "solo" && (sidebarSearchFocused() || sidebarSearchQuery().trim().length > 0)) {
    exitSidebarSearch();
    return "sidebar-search";
  }
  // Upstream UserMessageEditBox: Escape cancels inline edit unless a commit is in flight.
  if (editingMessageId() && !editingMessageSubmitting()) {
    editingMessageId.set(null);
    editingMessageDraft.set("");
    return "message-edit";
  }

  const sid = activeSession()?.id;
  const inSolo = appMode() === "solo";
  const inSoloChat = inSolo && soloView() === "chat";
  if (inSolo) {
    if (composerExtraDirsOpen()) {
      composerExtraDirsOpen.set(false);
      requestComposerEditorFocus();
      return "extra-dirs-menu";
    }
    if (composerSlashOpen()) {
      composerSlashOpen.set(false);
      requestComposerEditorFocus();
      return "slash-palette";
    }
    if (composerMentionOpen()) {
      composerMentionOpen.set(false);
      requestComposerEditorFocus();
      return "at-mention-palette";
    }
  }
  if (inSoloChat && sid) {
    // Upstream ChatInput.tsx:2545: Escape gives up editing a queued message.
    if (queueEditingIdBySession()[sid]) {
      cancelQueueEdit(sid);
      return "queue-edit";
    }
    // Upstream TodoListCard.tsx:315-317: Escape closes a pinned todo flyout.
    if (todosBySession()[sid]?.expanded) {
      setSessionTodoExpanded(sid, false);
      return "todo-flyout";
    }
    // Upstream PlanActionCard.tsx:222-227: Escape collapses & clears feedback editor without cancelling the plan.
    if (planFeedbackEditing()) {
      cancelPlanFeedbackEdit(sid);
      return "plan-feedback-edit";
    }
    // Upstream PlanActionCard.tsx:124-127: Escape cancels pending plan review when not in source edit mode.
    const pendingPlan = pendingPlanBySession()[sid];
    if (pendingPlan && pendingPlan.viewerState !== "edit") {
      void cancelPendingPlanAction(sid);
      return "plan-cancel";
    }
  }

  // Upstream useRightSidebarMaximizeEscape: Escape restores a maximized right sidebar.
  if (rightSidebarMaximized()) {
    rightSidebarMaximized.set(false);
    return "right-sidebar-maximize";
  }

  // Upstream ErrorBanner.tsx:185-220 & CCAgentSessionView.tsx:4817:
  // Escape dismisses visible live ErrorBanner or promoted ErrorTailErrorBanner (not InterruptedTurnBanner).
  if (inSoloChat && sid) {
    if (liveErrorBySession()[sid]) {
      dismissLiveSessionError(sid);
      return "live-error";
    }
    const tail = resolvePromotedTailErrorMessage({
      messages: activeMessages(),
      hasLiveError: false,
      hasCredentialSwitchWait: Boolean(credentialSwitchWaitBySession()[sid]),
      isStreaming: isStreaming(),
    });
    if (tail && tail.errorRecord?.reason !== APP_EXIT_INTERRUPTED_REASON) {
      dismissTailErrorMessage(sid, tail.id);
      return "tail-error";
    }
  }
  return null;
}

/**
 * Handles Cmd/Ctrl+Enter across both send-key modes:
 * - `mod+enter` mode: sends composer draft using default delivery.
 * - `enter` mode while streaming:
 *   - non-empty draft: sends using `alternateFollowUpMode(followUpBehavior())` (upstream SendDeliveryTip).
 *   - empty draft with sole steerable queued item: steers that item (upstream pendingQueueRowPresentation.ts:83-92).
 */
export function handleModEnterShortcut(): boolean {
  if (appMode() !== "solo" || soloView() !== "chat") return false;
  if (settingsOpen() || hasOpenModal() || composerComposing()) return false;
  const hasDraft =
    composerDraft().trim().length > 0 ||
    composerHasAtomChips() ||
    composerAttachments().length > 0 ||
    browserCommentsOf(activeSessionId()).length > 0;
  if (composerSendKey() === "mod+enter") {
    if (!hasDraft) return false;
    void sendSoloMessage();
    return true;
  }
  if (!isStreaming()) return false;
  if (hasDraft) {
    void sendSoloMessage(undefined, { delivery: alternateFollowUpMode(followUpBehavior()) });
    return true;
  }
  const sid = activeSession()?.id;
  if (!sid) return false;
  const soleId = resolveSoleSteerableQueuedMessage(queuedMessagesBySession()[sid] ?? [], {
    editingItemId: queueEditingIdBySession()[sid] ?? null,
    steeringIds: steeringQueuedIdsBySession()[sid] ?? [],
  });
  if (!soleId) return false;
  void steerQueuedMessageAction(sid, soleId);
  return true;
}

/**
 * Upstream `RightSidebarShell.tsx:683-717`: cycles active Right Sidebar tab backward/forward
 * when the sidebar is currently visible. Returns true if tab changed.
 */
export function handleCycleRightSidebarTab(direction: "prev" | "next"): boolean {
  if (settingsOpen() || hasOpenModal() || !isRightSidebarCurrentlyVisible()) return false;
  const visibleIds = resolveVisibleRightSidebarTabIds(openRightSidebarTabs(), {
    excludeTerminal: terminalDockMode() === "bottom",
    excludePopoutIds: rightSidebarDetached() ? undefined : popoutTabIds(),
    isForeign: isForeignSideChatTab,
  });
  const next = cycleRightSidebarTab(direction, visibleIds, effectiveRightSidebarTab());
  if (!next) return false;
  setRightSidebarTab(next);
  return true;
}
