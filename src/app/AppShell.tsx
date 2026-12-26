import { cleanup, effect, linkedSignal, platform, reduceMotion, signal, untracked, View, type JSX } from "nsh";
import { Button, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { currentWindow, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { Icon } from "../components/Icon";
import { ChromeActions } from "../components/layout/ChromeActions";
import { TITLE_BAR_HEIGHT } from "../components/layout/chromeLayoutModel";
import {
  QUICK_CHAT_BAR_HEIGHT,
  QuickChatBar,
  NARROW_FAB_CLEARANCE,
  QuickChatNarrowFab,
  TeamFloatingChatFab,
  isNarrowWindowWidth,
} from "../components/layout/QuickChatBar";
import { RightSidebarDetach } from "../components/layout/RightSidebarDetach";
import {
  closeWholeSidebarWindowOnly,
  openDetachedWholeSidebarWindow,
  resolveRightSidebarInlineVisible,
  resolveRightSidebarToggleState,
  rightSidebarDetached,
  rightSidebarWindowOpen,
} from "../components/layout/sidebarWindowModel";
import {
  WindowClosingOverlay,
  WindowControls,
  windowClosing,
} from "../components/layout/WindowControls";
import { WINDOW_NO_DRAG_DESKTOP } from "../components/layout/windowDrag";
import { ModeSwitcher } from "../components/sidebar/ModeSwitcher";
import { SidebarShell } from "../components/sidebar/SidebarShell";
import { PEEK_CLOSE_ANIM_MS } from "../components/sidebar/sidebarPeekModel";
import { useSidebarPeek } from "../components/sidebar/useSidebarPeek";
import { beatriceTooltip, ConfirmDialogHost, showToast } from "../components/ui";
import { detachRightSidebar } from "../features/right-sidebar/detachRightSidebar";
import type { RightSidebarPaneProps } from "../features/right-sidebar/RightSidebarPane";
import { createLazyComponent } from "../components/LazyMount";
import { awbSshBrowseDialogState } from "../features/settings/awbSshBrowseModel";
import { focusActiveSettingsBoundary } from "../features/settings/settingsFocusHooks";
import { SoloSidebarContent } from "../features/solo/SoloSidebarContent";
import { SoloWorkspace } from "../features/solo/SoloWorkspace";
import { teamOnboardingOpen } from "../features/team/teamOnboardingModel";
import { commandPaletteOpen } from "../state/commandPaletteStore";
import { mediaLightboxState, textLightboxState, toolPayloadLightboxState } from "../state/lightboxStore";
import { activeMarkdownTableModal } from "../state/markdownTableModalStore";
import { isIssueDockIn, teamFloatingChatOpen } from "../state/teamChatWindowStore";
import { joinSpaceOpen } from "../state/teamSpaceSettingsStore";
import { MAIN_WINDOW } from "../state/frontWindow";
import { teamSpaceUiPrefs } from "../features/team/spaceSettingsModel";

const SettingsView = createLazyComponent<{ bottomInset?: number }>("SettingsView", async () => {
  const mod = await import("../features/settings/SettingsView");
  return mod.SettingsView;
});
const TeamWorkspace = createLazyComponent<Record<string, never>>("TeamWorkspace", async () => {
  const mod = await import("../features/team/TeamWorkspace");
  return mod.TeamWorkspace;
});
const TeamOnboardingView = createLazyComponent<Record<string, never>>("TeamOnboardingView", async () => {
  const mod = await import("../features/team/TeamOnboardingView");
  return mod.TeamOnboardingView;
});
const TeamSidebarContent = createLazyComponent<Record<string, never>>("TeamSidebarContent", async () => {
  const mod = await import("../features/team/TeamSidebarContent");
  return mod.TeamSidebarContent;
});
const QuickChatPopup = createLazyComponent<{ narrow?: boolean }>("QuickChatPopup", async () => {
  const mod = await import("../components/layout/QuickChatPopup");
  return mod.QuickChatPopup;
});
const JoinSpaceDialogHost = createLazyComponent<Record<string, never>>("JoinSpaceDialogHost", async () => {
  const mod = await import("../features/team/JoinSpaceDialog");
  return mod.JoinSpaceDialogHost;
});
const AwbSshBrowseDialogHost = createLazyComponent<Record<string, never>>("AwbSshBrowseDialogHost", async () => {
  const mod = await import("../features/settings/AwbSshBrowseDialog");
  return mod.AwbSshBrowseDialogHost;
});
const CommandPalette = createLazyComponent<Record<string, never>>("CommandPalette", async () => {
  const mod = await import("./CommandPalette");
  return mod.CommandPalette;
});
const MarkdownTableModal = createLazyComponent<Record<string, never>>("MarkdownTableModal", async () => {
  const mod = await import("../components/chat/MarkdownTableModal");
  return mod.MarkdownTableModal;
});
const MediaLightboxModal = createLazyComponent<Record<string, never>>("MediaLightboxModal", async () => {
  const mod = await import("../features/solo/MediaLightboxModal");
  return mod.MediaLightboxModal;
});
const ToolPayloadLightbox = createLazyComponent<Record<string, never>>("ToolPayloadLightbox", async () => {
  const mod = await import("../components/chat/ToolPayloadLightbox");
  return mod.ToolPayloadLightbox;
});
const TextLightbox = createLazyComponent<Record<string, never>>("TextLightbox", async () => {
  const mod = await import("../components/chat/TextLightbox");
  return mod.TextLightbox;
});
const TerminalDockHost = createLazyComponent<Record<string, never>>("TerminalDockHost", async () => {
  const mod = await import("../features/right-sidebar/TerminalDockHost");
  return mod.TerminalDockHost;
});
const RightSidebarPane = createLazyComponent<RightSidebarPaneProps>("RightSidebarPane", async () => {
  const mod = await import("../features/right-sidebar/RightSidebarPane");
  return mod.RightSidebarPane;
});
const RailPanelHost = createLazyComponent<Record<string, never>>("RailPanelHost", async () => {
  const mod = await import("../components/sidebar/RailPanelHost");
  return mod.RailPanelHost;
});
import {
  activeTeamNav,
  appMode,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_RAIL_WIDTH,
  activeSession,
  persistRightSidebarWindowPrefs,
  quickChatOpen,
  rightSidebarMaximized,
  rightSidebarOpen,
  rightSidebarWidth,
  setLeftSidebarRail,
  setLeftSidebarWidth,
  setRightSidebarWidth,
  settingsOpen,
  terminalPanelVisible,
  toggleLeftSidebarCollapsed,
  toggleTerminalPanel,
} from "../state/appStore";
import { soloView } from "../state/m3Store";
import { bindWindow, inMainWindow } from "../state/windowState";
import {
  TERMINAL_DOCK_MIN_HEIGHT,
  terminalBottomHeight,
  terminalDockMode,
} from "../state/terminalDockStore";
import { themeShadow } from "../theme/elevation";
import { CHROME, MOTION, RADIUS, SPACE } from "../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../theme/themeStore";
import { tr } from "../i18n";
import { registerAppShortcuts, registerPlanApproveEnterShortcut } from "./shortcuts";

/**
 * The whole layout: the side bar, the page, the right side bar, the terminal strip and the dialogs. A task's own window has it too,
 * with a state of its own (`state/windowState.ts`) and without what there is once: quick chat, team pages.
 */
export function AppShell(): JSX.Element {
  const main = untracked(inMainWindow);
  const own = bindWindow();
  const window = main ? null : currentWindow();
  const sidebarCollapsed = () => leftSidebarCollapsed();
  const handleToggleSidebarCollapsed = toggleLeftSidebarCollapsed;

  // The panel keeps the user's dragged width until `size` changes. A drag that resolves to the
  // state already held (79–119 in rail → 78, 121–179 expanded at the minimum → 180) leaves `size`
  // unchanged, so push the raw width, then the resolved one, to snap it back.
  // Upstream TeamLayout has no 78px rail mode — rail applies strictly to Solo.
  const effectiveLeftRail = () => appMode() === "solo" && leftSidebarRail();
  const shellWidth = signal(0);
  const isNarrowWindow = () => isNarrowWindowWidth(shellWidth());
  const resolvedLeftPanelSize = () => {
    const base = effectiveLeftRail() ? LEFT_SIDEBAR_RAIL_WIDTH : leftSidebarWidth();
    const w = shellWidth();
    if (!effectiveLeftRail() && appMode() === "team" && isNarrowWindow()) {
      return Math.max(180, Math.min(base, 240) - 1);
    }
    if (!effectiveLeftRail() && w > 0 && w < 960 && rightPanelVisible()) {
      return Math.min(base, 200) - 1;
    }
    return effectiveLeftRail() ? base : Math.max(180, base - 1);
  };
  const leftPanelSize = linkedSignal(resolvedLeftPanelSize);
  let leftPanelResizeTimer: ReturnType<typeof setTimeout> | null = null;
  cleanup(() => {
    if (leftPanelResizeTimer !== null) {
      clearTimeout(leftPanelResizeTimer);
      leftPanelResizeTimer = null;
    }
  });
  function handleLeftPanelResize(size: number): void {
    leftPanelSize.set(size);
    setLeftSidebarWidth(size > LEFT_SIDEBAR_RAIL_WIDTH ? size + 1 : size, { debounce: true });
    const target = resolvedLeftPanelSize();
    if (leftPanelResizeTimer !== null) {
      clearTimeout(leftPanelResizeTimer);
      leftPanelResizeTimer = null;
    }
    if (target !== size) {
      leftPanelResizeTimer = setTimeout(() => {
        leftPanelResizeTimer = null;
        leftPanelSize.set(target);
      }, 0);
    }
  }
  const effectiveRightPanelSize = () => {
    const preferred = rightSidebarWidth();
    const w = shellWidth();
    if (w <= 0) return preferred;
    const leftW = sidebarCollapsed() ? 0 : resolvedLeftPanelSize();
    // Preserve >= 640px center canvas on 1280px class windows so Solo header actions stay directly visible,
    // while allowing full 460px RSB width on 1400px+ viewports (DIFF-018).
    const minCenter = w >= 1200 && w < 1400 ? 640 : 360;
    const maxAllowed = Math.max(220, w - leftW - minCenter);
    return Math.min(preferred, maxAllowed);
  };
  const rightPanelSize = linkedSignal(effectiveRightPanelSize);
  let rightPanelResizeTimer: ReturnType<typeof setTimeout> | null = null;
  cleanup(() => {
    if (rightPanelResizeTimer !== null) {
      clearTimeout(rightPanelResizeTimer);
      rightPanelResizeTimer = null;
    }
  });
  function handleRightPanelResize(size: number): void {
    rightPanelSize.set(size);
    // Maximized or narrow-viewport auto-clamp must not overwrite user's preferred width.
    if (!rightSidebarMaximized() && (shellWidth() <= 0 || shellWidth() >= 960)) {
      setRightSidebarWidth(size, { debounce: true });
    }
    const target = effectiveRightPanelSize();
    if (rightPanelResizeTimer !== null) {
      clearTimeout(rightPanelResizeTimer);
      rightPanelResizeTimer = null;
    }
    if (target !== size) {
      rightPanelResizeTimer = setTimeout(() => {
        rightPanelResizeTimer = null;
        rightPanelSize.set(target);
      }, 0);
    }
  }

  const tokens = () => activeTheme().tokens;
  const isMac = () => platform.os === "macos";
  const hasNativeRightCaption = () => {
    try {
      return (currentWindow()?.titleBar().right ?? 0) > 0;
    } catch {
      // Headless or web targets have no native window titleBar API; default to no caption inset.
      return false;
    }
  };
  const peek = useSidebarPeek({
    isCollapsed: () => sidebarCollapsed(),
    enabled: () => !settingsOpen(),
  });
  const rightSidebarAvailable = () =>
    appMode() === "solo" && soloView() === "chat" && !settingsOpen() && !teamOnboardingOpen();
  // Upstream MainLayout:1580-1588 — force-collapse right sidebar when detached into a secondary
  // window (never double-mounts WebView/Terminal) or when the Solo route does not declare
  // rightSidebarAvailable (Automations / Plugins / WorkdirBrowse). Keep mounted underneath
  // full-screen SettingsView so WebViewTab's modal guard placeholder stays mounted as expected.
  const rightPanelVisible = () =>
    resolveRightSidebarInlineVisible({
      rightSidebarOpen: rightSidebarOpen(),
      rightSidebarDetached: rightSidebarDetached(),
      appMode: appMode(),
      soloView: soloView(),
    });
  const rightToggleState = () =>
    resolveRightSidebarToggleState({
      rightSidebarOpen: rightSidebarOpen(),
      rightSidebarDetached: rightSidebarDetached(),
      rightSidebarWindowOpen: rightSidebarWindowOpen(),
    });
  // Upstream mounts the bottom terminal strip only while the session view is on screen
  // (`rightSidebarAvailable`); settings / automations / plugins pages never show it.
  const bottomDockVisible = () =>
    rightSidebarAvailable() &&
    terminalDockMode() === "bottom" &&
    terminalPanelVisible();
  effect(() => registerAppShortcuts(window ? () => window.close() : undefined));
  effect(() => registerPlanApproveEnterShortcut());

  function handleToggleRightSidebar(): void {
    const state = rightToggleState();
    if (state.mode === "detached-window") {
      if (state.collapsed) {
        const ok = openDetachedWholeSidebarWindow({
          desktopAvailable: isDesktopWindowAvailable,
          onPersistLastOpen: (lastOpen) => persistRightSidebarWindowPrefs({ lastOpen }),
        });
        if (!ok) {
          showToast({ title: tr("rightSidebar.window.detachUnavailable"), tone: "info" });
        }
      } else {
        closeWholeSidebarWindowOnly({
          onPersistLastOpen: (lastOpen) => persistRightSidebarWindowPrefs({ lastOpen }),
        });
      }
      return;
    }
    rightSidebarOpen.set(!rightSidebarOpen());
  }

  // Upstream MainLayout: collapsing, detaching, switching session or leaving the session
  // view exits maximize (the chat area must never stay hidden behind a closed panel).
  let maximizedForSession = "";
  effect(() => {
    if (!rightSidebarMaximized()) {
      maximizedForSession = activeSession()?.id ?? "";
      return;
    }
    const sid = activeSession()?.id ?? "";
    if (
      !rightSidebarOpen() ||
      rightSidebarDetached() ||
      appMode() !== "solo" ||
      soloView() !== "chat" ||
      settingsOpen() ||
      sid !== maximizedForSession
    ) {
      rightSidebarMaximized.set(false);
    }
  });

  return (
    <View
      testID="app-shell"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - shellWidth()) > 0.01) {
          shellWidth.set(bounds.size.width);
        }
      }}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        position: "relative",
        backgroundColor:
          wallpaperMode() !== "off"
            ? "transparent"
            : themeColor("content-area", tokens().surface),
      }}
    >
      <View
        accessibilityElementsHidden={settingsOpen()}
        importantForAccessibility={settingsOpen() ? "no-hide-descendants" : "auto"}
        onFocusIn={() => {
          if (settingsOpen()) {
            focusActiveSettingsBoundary();
          }
        }}
        style={{ flex: 1, minHeight: 0, minWidth: 0 }}
      >
      <ResizablePanelGroup
        testID="app-resizable-layout"
        axis="horizontal"
        handleAccessibilityLabel="Resize panels"
        handleStyle={{
          width: 1,
          backgroundColor: themeColor("sidebar-border", tokens().sidebarBorder),
        }}
        style={{ flex: 1, minHeight: 0, minWidth: 0 }}
      >
        <ResizablePanel
          testID="left-resizable-panel"
          fixed
          size={leftPanelSize()}
          minSize={main && appMode() === "solo" ? LEFT_SIDEBAR_RAIL_WIDTH : 180}
          maxSize={LEFT_SIDEBAR_MAX_WIDTH}
          visible={!sidebarCollapsed()}
          onResize={own(({ size }) => handleLeftPanelResize(size))}
          style={{ minHeight: 0, minWidth: 0 }}
        >
          <If when={!sidebarCollapsed()}>
            <SidebarShell forceExpanded={appMode() === "team"} showNarrowQuota={isNarrowWindow}>
              <If when={appMode() === "solo"} else={<TeamSidebarContent />}>
                <SoloSidebarContent />
              </If>
            </SidebarShell>
          </If>
        </ResizablePanel>

        <ResizablePanel
          testID="workspace-column-panel"
          minSize={CHROME.mainMinWidth}
          style={{ flex: 1, minHeight: 0, minWidth: 0 }}
        >
          <View
            onMouseEnter={() => peek.onPointerOutsideTrigger()}
            style={{ flex: 1, minHeight: 0, minWidth: 0 }}
          >
          {/* Chat + right sidebar row on top, bottom terminal strip below spanning both (upstream MainLayout). */}
          <ResizablePanelGroup
            testID="workspace-vertical-layout"
            axis="vertical"
            handleAccessibilityLabel="Resize terminal panel"
            handleStyle={{
              height: 1,
              backgroundColor: themeColor("border-default", tokens().borderSubtle),
            }}
            style={{ flex: 1, minHeight: 0, minWidth: 0 }}
          >
            <ResizablePanel testID="workspace-top-panel" minSize={200} style={{ minHeight: 0, minWidth: 0 }}>
              <ResizablePanelGroup
                testID="workspace-row-layout"
                axis="horizontal"
                handleAccessibilityLabel="Resize panels"
                handleStyle={{
                  width: 1,
                  backgroundColor: themeColor("border-default", tokens().borderDefault),
                }}
                style={{ flex: 1, minHeight: 0, minWidth: 0 }}
              >
                <ResizablePanel
                  testID="main-resizable-panel"
                  minSize={CHROME.mainMinWidth}
                  visible={!rightSidebarMaximized()}
                  style={{ flex: 1, minHeight: 0, minWidth: 0 }}
                >
                  <If when={appMode() === "solo"} else={<TeamWorkspace />}>
                    <SoloWorkspace />
                  </If>
                </ResizablePanel>

                <ResizablePanel
                  testID="right-resizable-panel"
                  fixed={!rightSidebarMaximized()}
                  size={rightSidebarMaximized() ? null : rightPanelSize()}
                  minSize={120}
                  maxSize={rightSidebarMaximized() ? null : 760}
                  visible={rightPanelVisible()}
                  onResize={own(({ size }) => handleRightPanelResize(size))}
                  style={{ minHeight: 0, minWidth: 0 }}
                >
                  <If when={rightPanelVisible()}>
                    {/* In a narrow window the round chat button floats over this corner. */}
                    <View style={{ flex: 1, minHeight: 0, minWidth: 0, paddingBottom: isNarrowWindow() && !bottomDockVisible() ? NARROW_FAB_CLEARANCE : 0 }}>
                      <RightSidebarPane />
                    </View>
                  </If>
                </ResizablePanel>
              </ResizablePanelGroup>
            </ResizablePanel>

            <ResizablePanel
              testID="terminal-dock-resizable-panel"
              fixed
              size={terminalBottomHeight()}
              minSize={TERMINAL_DOCK_MIN_HEIGHT}
              visible={bottomDockVisible()}
              onResize={own(({ size }) => {
                // Only a visible strip reports a meaningful height (hidden panels may report 0).
                if (bottomDockVisible() && size >= TERMINAL_DOCK_MIN_HEIGHT) terminalBottomHeight.set(size);
              })}
              style={{ minHeight: 0, minWidth: 0 }}
            >
              <If when={bottomDockVisible()}>
                <TerminalDockHost />
              </If>
            </ResizablePanel>
          </ResizablePanelGroup>
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>
      </View>

      {/* Upstream MainLayout.tsx:1757 & TeamLayout.tsx:572: 29px bottom QuickChatBar on >= 1100px (stays visible under Settings),
          floating 40px FAB on narrow (< 1100px) windows (Solo: QuickChatNarrowFab; Team: TeamFloatingChatFab, hidden on `chat` or open dock/panel). */}
      <If when={main && !isNarrowWindow()}>
        <QuickChatBar />
      </If>
      <If when={main && isNarrowWindow() && !settingsOpen() && appMode() === "solo"}>
        <QuickChatNarrowFab />
      </If>
      <If
        when={
          isNarrowWindow() &&
          !settingsOpen() &&
          appMode() === "team" &&
          teamSpaceUiPrefs().floatingChatEnabled &&
          activeTeamNav() !== "chat" &&
          !isIssueDockIn(MAIN_WINDOW) &&
          !teamFloatingChatOpen()
        }
      >
        <TeamFloatingChatFab />
      </If>

      {/* Upstream Sidebar.tsx:168 — collapsed hover-peek floating overlay drawer (zIndex 15, below ChromeActions zIndex 20) */}
      <If when={peek.isPeekVisible() && !settingsOpen()}>
        <View
          testID="sidebar-peek-drawer"
          onMouseEnter={() => peek.onDrawerEnter()}
          onMouseLeave={() => peek.onDrawerLeave()}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: leftSidebarWidth(),
            zIndex: 15,
            overflow: "hidden",
            borderRightWidth: 1,
            borderColor: themeColor("sidebar-border", tokens().sidebarBorder),
            boxShadow: themeShadow("menu"),
            transform: [{ translateX: peek.peekState() === "peekClosing" ? -leftSidebarWidth() : 0 }],
            opacity: peek.peekState() === "peekClosing" ? 0 : 1,
            transitionProperty:
              !reduceMotion() && peek.peekState() !== "pinning" ? "opacity, transform" : undefined,
            transitionDuration:
              reduceMotion() || peek.peekState() === "pinning" ? 0 : PEEK_CLOSE_ANIM_MS,
            transitionTimingFunction: MOTION.easeMove,
          }}
        >
          <SidebarShell testID="beatrice-sidebar-peek" forceExpanded isPeekDrawer showNarrowQuota={isNarrowWindow}>
            <If when={appMode() === "solo"} else={<TeamSidebarContent />}>
              <SoloSidebarContent />
            </If>
          </SidebarShell>
        </View>
      </If>

      {/* Upstream MainLayout.tsx:1512-1518 & TeamLayout.tsx:545-550: persistent top-left ChromeActions + compact ModeSwitcher when collapsed */}
      <If when={!settingsOpen()}>
        <ChromeActions
          isSidebarCollapsed={sidebarCollapsed()}
          onToggleSidebar={() => {
            // Pinning an open hover-peek drawer exits rail mode so it stays at full expanded width.
            if (sidebarCollapsed() && peek.isPeekVisible() && leftSidebarRail()) {
              setLeftSidebarRail(false);
            }
            handleToggleSidebarCollapsed();
          }}
          onToggleHoverChange={peek.onTriggerHoverChange}
          trailing={sidebarCollapsed() && appMode() === "team" ? <ModeSwitcher compact /> : undefined}
        />
      </If>

      <If when={settingsOpen()}>
        <SettingsView bottomInset={main && !isNarrowWindow() ? QUICK_CHAT_BAR_HEIGHT : 0} />
      </If>

      <If when={main && teamOnboardingOpen()}>
        <TeamOnboardingView />
      </If>

      {/* Upstream MainLayout.tsx:1679-1755: hoisted top-right chrome strip (detach/max on macOS + toggles + Win/Linux WindowControls) */}
      <View
        testID="window-chrome-top-right"
        desktop={WINDOW_NO_DRAG_DESKTOP}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          zIndex: 50,
          height: TITLE_BAR_HEIGHT,
          paddingRight: !isMac() && hasNativeRightCaption() ? 0 : SPACE["2"],
          flexDirection: "row",
          alignItems: "center",
          gap: isMac() ? SPACE["1"] : SPACE["0.5"],
        }}
      >
        <If when={main && isMac() && rightSidebarOpen() && !rightSidebarDetached() && rightSidebarAvailable()}>
          <RightSidebarDetach size="toolbar" onDetach={detachRightSidebar} />
        </If>

        <If
          when={
            isMac() &&
            !settingsOpen() &&
            rightSidebarOpen() &&
            !rightSidebarDetached() &&
            rightSidebarAvailable()
          }
        >
          <Button
            testID="mac-rsb-maximize-btn"
            desktop={WINDOW_NO_DRAG_DESKTOP}
            accessibilityLabel={
              rightSidebarMaximized() ? tr("rsb.restore") : tr("rsb.maximize")
            }
            tooltip={beatriceTooltip(
              rightSidebarMaximized() ? tr("rsb.restore") : tr("rsb.maximize"),
              undefined,
              "bottom",
            )}
            onPress={() => rightSidebarMaximized.set(!rightSidebarMaximized())}
            hoverStyle={{
              backgroundColor: themeColor("titlebar-button-hover", tokens().surfaceHover),
            }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={rightSidebarMaximized() ? "minimize-2" : "maximize-2"}
              size={14}
              color={themeColor("titlebar-icon", tokens().textSecondary)}
            />
          </Button>
        </If>

        <If when={rightSidebarAvailable()}>
          <Button
            testID="solo-terminal-toggle-btn"
            desktop={WINDOW_NO_DRAG_DESKTOP}
            accessibilityLabel={terminalPanelVisible() ? tr("rsb.term.hidePanel") : tr("rsb.term.showPanel")}
            tooltip={beatriceTooltip(
              terminalPanelVisible() ? tr("rsb.term.hidePanel") : tr("rsb.term.showPanel"),
              "Ctrl+`",
              "bottom",
            )}
            onPress={toggleTerminalPanel}
            hoverStyle={{
              backgroundColor: themeColor(
                isMac() ? "titlebar-button-hover" : "titlebar-control-hover",
                tokens().surfaceHover,
              ),
            }}
            style={{
              width: 28,
              height: 28,
              borderRadius: isMac() ? RADIUS.md : 0,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: terminalPanelVisible()
                ? themeColor("surface", tokens().surface)
                : "transparent",
            }}
          >
            <Icon
              name="square-terminal"
              size={isMac() ? 16 : 14}
              color={
                terminalPanelVisible()
                  ? themeColor("text-primary", tokens().textPrimary)
                  : themeColor("titlebar-icon", tokens().textSecondary)
              }
            />
          </Button>
        </If>

        <If when={!settingsOpen() && rightSidebarAvailable()}>
          <Button
            testID="toggle-right-sidebar-btn"
            desktop={WINDOW_NO_DRAG_DESKTOP}
            accessibilityLabel={
              !rightToggleState().collapsed
                ? tr("contentHeader.collapsePanel")
                : tr("contentHeader.expandPanel")
            }
            tooltip={beatriceTooltip(tr("tooltip.toggleRightSidebar"), "Mod+J", "bottom")}
            onPress={handleToggleRightSidebar}
            hoverStyle={{
              backgroundColor: themeColor(
                isMac() ? "titlebar-button-hover" : "titlebar-control-hover",
                tokens().surfaceHover,
              ),
            }}
            style={{
              width: 28,
              height: 28,
              borderRadius: isMac() ? RADIUS.md : 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={!rightToggleState().collapsed ? "panel-right-close" : "panel-right-open"}
              size={isMac() ? 16 : 14}
              color={themeColor("titlebar-icon", tokens().textSecondary)}
            />
          </Button>
        </If>

        <If when={!isMac()}>
          <WindowControls isSecondaryWindow={!main} onWindowClose={window ? () => window.close() : undefined} />
        </If>
      </View>

      <If when={main}>
        <If when={leftSidebarRail() && !leftSidebarCollapsed() && !settingsOpen() && appMode() === "solo"}>
          <RailPanelHost />
        </If>
        <If when={quickChatOpen()}>
          <QuickChatPopup narrow={isNarrowWindow()} />
        </If>
        <If when={joinSpaceOpen()}>
          <JoinSpaceDialogHost />
        </If>
        <WindowClosingOverlay visible={windowClosing()} />
      </If>
      <If when={Boolean(awbSshBrowseDialogState())}>
        <AwbSshBrowseDialogHost />
      </If>
      <If when={commandPaletteOpen()}>
        <CommandPalette />
      </If>
      <If when={Boolean(activeMarkdownTableModal())}>
        <MarkdownTableModal />
      </If>
      <If when={Boolean(mediaLightboxState())}>
        <MediaLightboxModal />
      </If>
      <If when={Boolean(toolPayloadLightboxState())}>
        <ToolPayloadLightbox />
      </If>
      <If when={Boolean(textLightboxState())}>
        <TextLightbox />
      </If>
      <ConfirmDialogHost />
    </View>
  );
}
