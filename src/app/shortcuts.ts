/**
 * [INPUT]:  User shortcut overrides (`shortcutOverrides`), `composerSendKey`, and app navigation/modal state.
 * [OUTPUT]: `registerAppShortcuts`, `registerPlanApproveEnterShortcut`, and re-exported Escape/Enter/Tab handlers from `shortcutHandlers.ts`.
 * [POS]:    `src/app/`.
 */
import { keymap } from "nsh";
import { registerEscapeActionHandlers } from "../state/escapeBridge";
import {
  activeFileSaveNonce,
  closeTeamIssueDock,
  dispatchWebViewShortcutAction,
  projectSearchFocusNonce,
  runWithTeamNavHistorySuppressed,
  startNewTeamFloatingChat,
  stepTeamNavHistory,
  teamDetailAsideOpen,
  teamFloatingChatOpen,
  isIssueDockIn,
  teamIssueFindNonce,
  teamIssueSnoozeMenuNonce,
  teamIssuesSearchFocusNonce,
  toggleTeamFloatingChat,
} from "../state/teamChatWindowStore";
import { MAIN_WINDOW } from "../state/frontWindow";
import { reportSilentError } from "../state/diagnosticsStore";
import { saveShownFile } from "../state/employeePageStore";
import { openTeamPage } from "../state/teamPlaces";
import { popoutTabIds, rightSidebarDetached } from "../components/layout/sidebarWindowModel";
import { focusSidebarSearchInput } from "../components/sidebar/SidebarTopNav";
import { hasPendingConfirm } from "../components/ui/ConfirmDialog";
import {
  closeRightSidebarTab,
  openRightSidebarTabs,
  resolveVisibleRightSidebarTabIds,
} from "../features/right-sidebar/rightSidebarChromeModel";
import {
  activeIssueId,
  activeSession,
  activeSpace,
  activeTeamNav,
  appMode,
  capabilitiesByEngine,
  closeSettings,
  createSoloSession,
  effectiveRightSidebarTab,
  ensureRightSidebarVisible,
  hasOpenModal,
  isRightSidebarCurrentlyVisible,
  openIssue,
  quickChatOpen,
  openContextSettings,
  rightSidebarOpen,
  selectSoloSession,
  listedSessions,
  setRightSidebarTab,
  setSessionPermissionMode,
  settingsOpen,
  settingsTab,
  toggleLeftSidebarCollapsed,
  toggleRightSidebarOrDetachedWindow,
  hideTerminalPanel,
  openTerminalFromShortcut,
} from "../state/appStore";
import {
  resetUiFontSizePref,
  setUiFontSizePref,
  uiFontSize,
} from "../features/settings/settingsAppearanceSoloModel";
import { openCreateIssueDialog } from "../state/createIssueDialogStore";
import { terminalDockMode, terminalInputFocused } from "../state/terminalDockStore";
import {
  getNextPermissionMode,
  needsFullAccessConfirmation,
  normalizePermissionMode,
  resolvePermissionOptions,
} from "../components/new-chat/composerControlsModel";
import { confirmFullAccessUpgrade } from "../components/new-chat/FullAccessConfirmContent";
import { composerSendKey, soloView } from "../state/m3Store";
import { openFindBar } from "../state/findInPageStore";
import { toggleCommandPalette } from "../state/commandPaletteStore";
import { isForeignSideChatTab } from "../state/sideChatStore";
import {
  effectiveShortcutCombo,
  shortcutOverrides,
  shortcutRecording,
} from "../state/settingsP1Store";
import {
  canApprovePendingPlanNow,
  closeTopLayer,
  handleCycleRightSidebarTab,
  handleGlobalEscape,
  handleGlobalPlanApproveEnter,
  handleModEnterShortcut,
  isBareShortcutCombo,
  toKeymapCombo,
} from "./shortcutHandlers";

type TeamNavTarget = ReturnType<typeof activeTeamNav>;

export {
  canApprovePendingPlanNow,
  closeTopLayer,
  handleCycleRightSidebarTab,
  handleGlobalEscape,
  handleGlobalPlanApproveEnter,
  handleModEnterShortcut,
};

/** Registers global desktop/web shortcuts reactively honoring user `shortcutOverrides` and `composerSendKey`. `closeWindow`: beside the main window. */
export function registerAppShortcuts(closeWindow?: () => void): () => void {
  // Track ONLY shortcut preference dependencies so modal/plan transitions never churn all 16 bindings.
  shortcutOverrides();
  composerSendKey();
  if (shortcutRecording()) return () => {};

  const disposers: Array<() => void> = [];
  const claimedAppCombos = new Set<string>();
  const safeBind = (
    key: string | null,
    fn: () => void,
    when?: "notEditing" | "always",
    opts?: { overFocused?: boolean },
  ) => {
    if (!key) return;
    const bare = isBareShortcutCombo(key);
    const effectiveWhen: "notEditing" | "always" = when ?? (bare ? "notEditing" : "always");
    // Non-bare app shortcuts (Ctrl/Cmd/Alt combos, Shift+Tab, F-keys) must set `overFocused: true`
    // so GPUI's auto-focused Solo `<RichEditor>` never swallows them before app handlers run.
    const overFocused = opts?.overFocused ?? (!bare && effectiveWhen === "always");
    try {
      disposers.push(
        keymap.bind(key, fn, {
          when: effectiveWhen,
          ...(overFocused ? { overFocused: true } : {}),
        }),
      );
    } catch {
      // Ignore keys unsupported by a host environment
    }
  };
  const safeBindUniqueApp = (
    key: string | null,
    fn: () => void,
    when?: "notEditing" | "always",
    opts?: { overFocused?: boolean },
  ) => {
    if (!key || claimedAppCombos.has(key)) return;
    claimedAppCombos.add(key);
    safeBind(key, fn, when, opts);
  };
  const isOverlayBlocking = () => settingsOpen() || hasOpenModal() || hasPendingConfirm();

  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("toggle-sidebar")),
    () => {
      if (isOverlayBlocking()) return;
      toggleLeftSidebarCollapsed();
    },
    "always",
  );
  const isSecondarySoloWindow = Boolean(closeWindow);
  if (!isSecondarySoloWindow) {
    // Upstream `team-toggle-chat` (`Mod+J`): toggle Team Floating Chat (or close Issue Docked Chat if open).
    safeBind(
      toKeymapCombo(effectiveShortcutCombo("team-toggle-chat")),
      () => {
        if (isOverlayBlocking()) return;
        if (appMode() !== "team" || activeSpace()?.role === "guest") return;
        if (isIssueDockIn(MAIN_WINDOW)) {
          closeTeamIssueDock();
        } else {
          toggleTeamFloatingChat();
        }
      },
      "always",
    );
    safeBind(
      toKeymapCombo(effectiveShortcutCombo("team-new-floating-chat")),
      () => {
        if (isOverlayBlocking()) return;
        if (appMode() !== "team" || activeSpace()?.role === "guest") return;
        startNewTeamFloatingChat();
      },
      "always",
    );
  }
  const toggleRightSidebarCombo = toKeymapCombo(effectiveShortcutCombo("team-toggle-right-sidebar"));
  safeBind(
    toggleRightSidebarCombo,
    () => {
      if (isOverlayBlocking()) return;
      if (appMode() === "team") {
        teamDetailAsideOpen.set(!teamDetailAsideOpen());
      } else if (soloView() === "chat") {
        toggleRightSidebarOrDetachedWindow();
      }
    },
    toggleRightSidebarCombo && isBareShortcutCombo(toggleRightSidebarCombo) ? "notEditing" : "always",
  );
  if (!isSecondarySoloWindow) {
    const teamGoBackCombo = toKeymapCombo(effectiveShortcutCombo("team-go-back"));
    safeBind(
      teamGoBackCombo,
      () => {
        if (isOverlayBlocking() || appMode() !== "team") return;
        const prev = stepTeamNavHistory(-1);
        if (!prev) return;
        runWithTeamNavHistorySuppressed(() => {
          activeTeamNav.set(prev.nav as TeamNavTarget);
          if (prev.issueId) {
            void openIssue(prev.issueId);
          } else {
            activeIssueId.set("");
          }
        });
      },
      teamGoBackCombo && isBareShortcutCombo(teamGoBackCombo) ? "notEditing" : "always",
    );
    const teamGoForwardCombo = toKeymapCombo(effectiveShortcutCombo("team-go-forward"));
    safeBind(
      teamGoForwardCombo,
      () => {
        if (isOverlayBlocking() || appMode() !== "team") return;
        const next = stepTeamNavHistory(1);
        if (!next) return;
        runWithTeamNavHistorySuppressed(() => {
          activeTeamNav.set(next.nav as TeamNavTarget);
          if (next.issueId) {
            void openIssue(next.issueId);
          } else {
            activeIssueId.set("");
          }
        });
      },
      teamGoForwardCombo && isBareShortcutCombo(teamGoForwardCombo) ? "notEditing" : "always",
    );
    safeBind(
      toKeymapCombo(effectiveShortcutCombo("team-search-issues")),
      () => {
        if (isOverlayBlocking() || appMode() !== "team") return;
        if (activeTeamNav() === "issues" || activeTeamNav() === "my-issues") {
          teamIssuesSearchFocusNonce.set(teamIssuesSearchFocusNonce() + 1);
        } else {
          toggleCommandPalette();
        }
      },
      "notEditing",
    );
    safeBind(
      toKeymapCombo(effectiveShortcutCombo("team-snooze-inbox")),
      () => {
        if (isOverlayBlocking() || appMode() !== "team" || !activeIssueId()) return;
        teamIssueSnoozeMenuNonce.set(teamIssueSnoozeMenuNonce() + 1);
      },
      "notEditing",
    );
    const teamGoNavMap: ReadonlyArray<[string, TeamNavTarget | "settings"]> = [
      ["team-go-inbox", "inbox"],
      ["team-go-my-issues", "my-issues"],
      ["team-go-chat", "chat"],
      ["team-go-goals", "goals"],
      ["team-go-issues", "issues"],
      ["team-go-projects", "projects"],
      ["team-go-autopilots", "autopilots"],
      ["team-go-employees", "employees"],
      ["team-go-squads", "squads"],
      ["team-go-skills", "skills"],
      ["team-go-usage", "usage"],
      ["team-go-settings", "settings"],
    ];
    for (const [shortcutId, navTarget] of teamGoNavMap) {
      const goCombo = toKeymapCombo(effectiveShortcutCombo(shortcutId));
      safeBind(
        goCombo,
        () => {
          if (isOverlayBlocking() || appMode() !== "team") return;
          openTeamPage(navTarget);
        },
        goCombo && isBareShortcutCombo(goCombo) ? "notEditing" : "always",
      );
    }
  }
  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("search-in-project")),
    () => {
      if (isOverlayBlocking() || appMode() !== "solo") return;
      ensureRightSidebarVisible();
      setRightSidebarTab("files");
      projectSearchFocusNonce.set(projectSearchFocusNonce() + 1);
    },
    "always",
  );
  const zoomInCombo = toKeymapCombo(effectiveShortcutCombo("zoom-in"));
  safeBindUniqueApp(
    zoomInCombo,
    () => {
      if (hasPendingConfirm()) return;
      setUiFontSizePref(uiFontSize() + 1);
    },
    "always",
  );
  if (zoomInCombo && effectiveShortcutCombo("zoom-in") === "Mod+Plus") {
    safeBind(
      toKeymapCombo("Mod+Shift+Plus"),
      () => {
        if (hasPendingConfirm()) return;
        setUiFontSizePref(uiFontSize() + 1);
      },
      "always",
    );
  }
  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("zoom-out")),
    () => {
      if (hasPendingConfirm()) return;
      setUiFontSizePref(uiFontSize() - 1);
    },
    "always",
  );
  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("zoom-reset")),
    () => {
      if (hasPendingConfirm()) return;
      resetUiFontSizePref();
    },
    "always",
  );
  const canUseBrowserShortcut = () =>
    !isOverlayBlocking() &&
    appMode() === "solo" &&
    isRightSidebarCurrentlyVisible() &&
    effectiveRightSidebarTab() === "webview";
  safeBind(
    toKeymapCombo(effectiveShortcutCombo("browser-focus-url")),
    () => {
      if (!canUseBrowserShortcut()) return;
      dispatchWebViewShortcutAction("focus-url");
    },
    "always",
  );
  safeBind(
    toKeymapCombo(effectiveShortcutCombo("browser-back")),
    () => {
      if (!canUseBrowserShortcut()) return;
      dispatchWebViewShortcutAction("back");
    },
    "always",
  );
  safeBind(
    toKeymapCombo(effectiveShortcutCombo("browser-forward")),
    () => {
      if (!canUseBrowserShortcut()) return;
      dispatchWebViewShortcutAction("forward");
    },
    "always",
  );
  const browserReloadCombo = toKeymapCombo(effectiveShortcutCombo("browser-reload"));
  safeBind(
    browserReloadCombo,
    () => {
      if (!canUseBrowserShortcut()) return;
      dispatchWebViewShortcutAction("reload");
    },
    "always",
  );
  if (browserReloadCombo) {
    safeBind(
      "f5",
      () => {
        if (!canUseBrowserShortcut()) return;
        dispatchWebViewShortcutAction("reload");
      },
      "always",
    );
  }
  safeBindUniqueApp(
    toKeymapCombo("Mod+,"),
    () => {
      if (hasPendingConfirm()) return;
      if (settingsOpen()) {
        closeSettings();
      } else {
        openContextSettings(settingsTab());
      }
    },
    "always",
  );
  const cmdPaletteCombo = toKeymapCombo(effectiveShortcutCombo("command-palette"));
  const sidebarSearchCombo = toKeymapCombo(effectiveShortcutCombo("solo-sidebar-search"));
  if (cmdPaletteCombo && sidebarSearchCombo && cmdPaletteCombo === sidebarSearchCombo) {
    // Upstream 2.2.1 parity: Ctrl+K / ⌘K focuses Solo inline search in Solo mode
    // and opens the Team command palette in Team mode.
    safeBindUniqueApp(
      cmdPaletteCombo,
      () => {
        if (hasPendingConfirm()) return;
        if (appMode() === "solo") {
          if (isOverlayBlocking() || quickChatOpen() || terminalInputFocused()) return;
          focusSidebarSearchInput();
          return;
        }
        toggleCommandPalette();
      },
      "always",
    );
  } else {
    safeBindUniqueApp(
      cmdPaletteCombo,
      () => {
        if (hasPendingConfirm()) return;
        toggleCommandPalette();
      },
      "always",
    );
    safeBindUniqueApp(
      sidebarSearchCombo,
      () => {
        if (isOverlayBlocking() || quickChatOpen() || appMode() !== "solo" || terminalInputFocused()) return;
        focusSidebarSearchInput();
      },
      "always",
    );
  }
  // Keep Command Palette reachable in Solo mode via secondary shortcut without colliding with Ctrl+K search.
  safeBindUniqueApp(
    toKeymapCombo("Mod+Shift+P"),
    () => {
      if (hasPendingConfirm()) return;
      toggleCommandPalette();
    },
    "always",
  );
  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("find-in-page")),
    () => {
      if (hasPendingConfirm() || settingsOpen() || hasOpenModal()) return;
      if (appMode() === "team") {
        const onIssue = Boolean(activeIssueId()) && ["inbox", "issues", "my-issues"].includes(activeTeamNav());
        // Else in the chat that is open, on its page or over another one.
        if (teamFloatingChatOpen() || (!onIssue && activeTeamNav() === "chat")) openFindBar();
        else if (onIssue) teamIssueFindNonce.set(teamIssueFindNonce() + 1);
        return;
      }
      openFindBar();
    },
    "always",
  );
  const newMakerCombo = toKeymapCombo(effectiveShortcutCombo("new-maker"));
  safeBindUniqueApp(
    newMakerCombo,
    () => {
      if (isOverlayBlocking()) return;
      if (appMode() === "solo") {
        soloView.set("chat");
        createSoloSession();
      }
    },
    newMakerCombo && isBareShortcutCombo(newMakerCombo) ? "notEditing" : "always",
  );
  // Upstream `save-file` (`Mod+S`): save active dirty file in Right Sidebar FilesTab, WorkdirBrowseView or an employee's workspace.
  safeBindUniqueApp(
    toKeymapCombo("Mod+S"),
    () => {
      if (isOverlayBlocking()) return;
      if (appMode() !== "solo") {
        saveShownFile.run?.();
        return;
      }
      activeFileSaveNonce.set(activeFileSaveNonce() + 1);
    },
    "always",
  );
  // Upstream `close-tab-or-window` (`Mod+W`): close active right-sidebar tab when open in Solo mode.
  safeBindUniqueApp(
    toKeymapCombo("Mod+W"),
    () => {
      if (isOverlayBlocking() || appMode() !== "solo") return;
      if (soloView() !== "chat" || !isRightSidebarCurrentlyVisible()) {
        closeWindow?.();
        return;
      }
      const curTab = effectiveRightSidebarTab();
      if (terminalDockMode() === "sidebar" && curTab === "terminal") {
        hideTerminalPanel();
        return;
      }
      const visIds = resolveVisibleRightSidebarTabIds(openRightSidebarTabs(), {
        excludeTerminal: terminalDockMode() === "bottom",
        excludePopoutIds: rightSidebarDetached() ? undefined : popoutTabIds(),
        isForeign: isForeignSideChatTab,
      });
      const next = closeRightSidebarTab(curTab, curTab, visIds);
      if (next) {
        setRightSidebarTab(next);
      } else {
        rightSidebarOpen.set(false);
      }
    },
    "always",
  );
  safeBindUniqueApp(
    toKeymapCombo(effectiveShortcutCombo("open-terminal")),
    () => {
      // Upstream `open-terminal` (⌃`): session view only; bottom dock toggles like the top-bar
      // button, sidebar dock only opens. Creates a terminal first when the workspace has none.
      if (appMode() !== "solo" || soloView() !== "chat" || isOverlayBlocking()) return;
      openTerminalFromShortcut();
    },
    "always",
  );
  const rightTabPrevCombo = toKeymapCombo(effectiveShortcutCombo("right-tab-prev"));
  const rightTabNextCombo = toKeymapCombo(effectiveShortcutCombo("right-tab-next"));
  safeBindUniqueApp(
    rightTabPrevCombo,
    () => {
      if (isOverlayBlocking()) return;
      handleCycleRightSidebarTab("prev");
    },
    "always",
  );
  safeBindUniqueApp(
    rightTabNextCombo,
    () => {
      if (isOverlayBlocking()) return;
      handleCycleRightSidebarTab("next");
    },
    "always",
  );
  // Upstream appShortcuts.ts:253-268 secondary combos: only active when primary shortcut is not unbound.
  // Primary combo is already OS-aware (`Ctrl+PageUp`/`Ctrl+PageDown` on Windows/Linux, `Mod+Shift+[`/`]` on macOS).
  if (rightTabPrevCombo) {
    safeBind(
      "ctrl+shift+tab",
      () => {
        if (isOverlayBlocking()) return;
        handleCycleRightSidebarTab("prev");
      },
      "always",
    );
  }
  if (rightTabNextCombo) {
    safeBind(
      "ctrl+tab",
      () => {
        if (isOverlayBlocking()) return;
        handleCycleRightSidebarTab("next");
      },
      "always",
    );
  }
  safeBind(
    toKeymapCombo(effectiveShortcutCombo("cycle-permission-mode")),
    () => {
      const sess = activeSession();
      if (!sess || appMode() !== "solo" || soloView() !== "chat" || isOverlayBlocking()) return;
      const options = resolvePermissionOptions({
        engine: sess.engine,
        capabilityModes: capabilitiesByEngine()[sess.engine]?.permissionModes,
      });
      const current = normalizePermissionMode(sess.permissionMode, options);
      const next = getNextPermissionMode(current, options);
      if (!next || next === current) return;
      if (needsFullAccessConfirmation(current, next)) {
        const targetSessionId = sess.id;
        void confirmFullAccessUpgrade().then((confirmed) => {
          if (!confirmed) return;
          if (activeSession()?.id !== targetSessionId) return;
          setSessionPermissionMode(next);
        });
        return;
      }
      setSessionPermissionMode(next);
    },
    "always",
  );
  // Upstream `switch-session-1` .. `switch-session-9` (`Mod+1` .. `Mod+9`): jump to visible Solo sidebar slot.
  for (let slot = 1; slot <= 9; slot += 1) {
    safeBindUniqueApp(
      toKeymapCombo(`Mod+${slot}`),
      () => {
        if (isOverlayBlocking() || appMode() !== "solo" || terminalInputFocused()) return;
        const activeList = listedSessions().filter((s) => !s.archived && !s.ephemeralDraft);
        const ordered = [
          ...activeList.filter((s) => s.pinned),
          ...activeList.filter((s) => !s.pinned),
        ];
        const target = ordered[slot - 1];
        if (!target) return;
        soloView.set("chat");
        selectSoloSession(target.id);
      },
      "always",
    );
  }
  const teamNewIssueCombo = toKeymapCombo(effectiveShortcutCombo("team-new-issue"));
  safeBind(
    teamNewIssueCombo,
    () => {
      if (isOverlayBlocking()) return;
      if (appMode() === "team" && activeSpace()?.role !== "guest") {
        openCreateIssueDialog();
      } else if (appMode() === "solo" && teamNewIssueCombo === "c") {
        // Upstream `SidebarTopNav.tsx:80`: Solo sidebar "新建" displays `C` and creates a new task when not editing.
        soloView.set("chat");
        createSoloSession();
      }
    },
    teamNewIssueCombo && isBareShortcutCombo(teamNewIssueCombo) ? "notEditing" : "always",
  );
  if (teamNewIssueCombo !== "c") {
    safeBind(
      "c",
      () => {
        if (isOverlayBlocking() || appMode() !== "solo") return;
        soloView.set("chat");
        createSoloSession();
      },
      "notEditing",
    );
  }

  safeBind(
    "mod+enter",
    () => {
      if (isOverlayBlocking()) return;
      handleModEnterShortcut();
    },
    "always",
    { overFocused: false },
  );

  safeBind(
    "escape",
    () => {
      handleGlobalEscape();
    },
    "always",
    { overFocused: false },
  );

  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (err) {
        reportSilentError("shortcuts.dispose", err);
      }
    }
  };
}

/** Isolated reactive binding for Enter-to-approve pending plan so base shortcuts never churn. */
export function registerPlanApproveEnterShortcut(): () => void {
  if (!canApprovePendingPlanNow()) {
    return () => {};
  }
  try {
    return keymap.bind(
      "enter",
      () => {
        handleGlobalPlanApproveEnter();
      },
      { when: "notEditing" },
    );
  } catch {
    return () => {};
  }
}

registerEscapeActionHandlers({
  closeTopLayer,
  handleGlobalEscape,
});
