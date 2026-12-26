/**
 * RightSidebarPane — workspace Right Sidebar shell & TabBar (`[▾ TabOverview] [Tabs + "+"] [Controls]`).
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/right-sidebar/RightSidebarShell.tsx`
 *   - `client/apps/desktop/src/renderer/features/right-sidebar/TabBar.tsx`
 *
 * Deviation (NSH):
 *   - SortableJS drag-to-reorder tabs are not available on NSH; tab management uses TabOverview,
 *     AddTabDropdown, close buttons, and native right-click Menu.popup context menus.
 */
import { Scroll, Text, View, cleanup, effect, linkedSignal, platform, reduceMotion, signal, untracked, type ScrollRef, type ViewRef } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import {
  currentWindow,
  isAvailable as isDesktopWindowAvailable,
  Menu,
  Window,
  type MenuItem,
  type WindowRef,
} from "nsh/desktop";
import { Icon, type IconName } from "../../components/Icon";
import {
  ACTIVE_CHROME_CLUSTER_WIDTH,
  CHROME_ACTIONS_GEOMETRY,
  MAC_RIGHT_TWO_TOGGLES_WIDTH,
  TITLE_BAR_HEIGHT,
} from "../../components/layout/chromeLayoutModel";
import { RightSidebarDetach } from "../../components/layout/RightSidebarDetach";
import {
  detachSingleRightSidebarTab,
  mergeBackSingleRightSidebarTab,
  pendingRightSidebarTabFocus,
  popoutActiveTabId,
  popoutTabIds,
  requestRightSidebarTabFocus,
  resolveEffectiveTabFromList,
} from "../../components/layout/sidebarWindowModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeSession,
  appMode,
  effectiveRightSidebarTab,
  leftSidebarCollapsed,
  leftSidebarRail,
  rightSidebarMaximized,
  rightSidebarOpen,
  selectedFilePath,
  setRightSidebarTab,
  showTerminalPanel,
  webviewTitle,
} from "../../state/appStore";
import { confirmAndEndOrcaTeam, orcaTeamsByLead } from "../../state/orcaStore";
import { soloView } from "../../state/m3Store";
import { isForeignSideChatTab, isSideChatTab } from "../../state/sideChatStore";
import { terminalDockMode } from "../../state/terminalDockStore";
import { inMainWindow } from "../../state/windowState";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { RightSidebarTab } from "../../transport/types";
import { createLazyComponent } from "../../components/LazyMount";
import { AddTabDropdown } from "./AddTabDropdown";
import { detachRightSidebar } from "./detachRightSidebar";
import { EmptyState } from "./EmptyState";
import {
  RIGHT_TABS,
  closeAllRightSidebarTabs,
  closeOtherRightSidebarTabs,
  closeRightSidebarTab,
  getRightSidebarTabLabelKey,
  openOrFocusRightSidebarTab,
  openRightSidebarTabOpenedAt,
  openRightSidebarTabs,
  resolveTabPillPresentation,
  resolveVisibleRightSidebarTabIds,
  rightSidebarTabMeta,
  TAB_PILL_HEIGHT,
  TAB_SLOT_MAX_WIDTH,
  TAB_SLOT_MIN_WIDTH,
  type TabPillVariant,
} from "./rightSidebarChromeModel";
import { baseName } from "./files/fileTreeModel";
import { openNewSideChat } from "./sidechat/sideChatActions";
import { TabBodyErrorBoundary } from "./TabBodyErrorBoundary";
import { SidebarTabOverview, type TabOverviewItem } from "./TabOverview";

const ReviewPanel = createLazyComponent<Record<string, never>>("ReviewPanel", async () => {
  const mod = await import("./review/ReviewPanel");
  return mod.ReviewPanel;
});
const FilesTab = createLazyComponent<Record<string, never>>("FilesTab", async () => {
  const mod = await import("./FilesTab");
  return mod.FilesTab;
});
const SideChatPanel = createLazyComponent<{ tabId: RightSidebarTab; active: boolean }>("SideChatPanel", async () => {
  const mod = await import("./sidechat/SideChatPanel");
  return mod.SideChatPanel;
});
const TerminalTab = createLazyComponent<Record<string, never>>("TerminalTab", async () => {
  const mod = await import("./TerminalTab");
  return mod.TerminalTab;
});
const WebViewTab = createLazyComponent<{ commentSupported?: boolean }>("WebViewTab", async () => {
  const mod = await import("./WebViewTab");
  return mod.WebViewTab;
});
const SavepointsTab = createLazyComponent<Record<string, never>>("SavepointsTab", async () => {
  const mod = await import("./SavepointsTab");
  return mod.SavepointsTab;
});
const SubagentsPanel = createLazyComponent<Record<string, never>>("SubagentsPanel", async () => {
  const mod = await import("./subagents/SubagentsPanel");
  return mod.SubagentsPanel;
});
const BackgroundTasksPanel = createLazyComponent<Record<string, never>>("BackgroundTasksPanel", async () => {
  const mod = await import("./tasks/BackgroundTasksPanel");
  return mod.BackgroundTasksPanel;
});
const OrcaCollabPanel = createLazyComponent<{ isDetachedWindow?: boolean }>("OrcaCollabPanel", async () => {
  const mod = await import("../solo/OrcaCollabPanel");
  return mod.OrcaCollabPanel;
});
const ResourceUsageBody = createLazyComponent<Record<string, never>>("ResourceUsageBody", async () => {
  const mod = await import("./resource-usage/ResourceUsageBody");
  return () => mod.ResourceUsageBody({});
});

export { RIGHT_TABS, detachRightSidebar, getRightSidebarTabLabelKey };

const tabMeta = rightSidebarTabMeta;

export interface RightSidebarPaneProps {
  /** True when mounted inside a detached secondary window (`SidebarTabWindowLayout`). */
  isDetachedWindow?: boolean;
  /** When provided, only these tabs are rendered (single-tab / multi-tab popout window). */
  hostedTabIds?: readonly RightSidebarTab[];
  /** Override active tab state for isolated popout tab windows. */
  activeTabOverride?: RightSidebarTab | null;
  /** Override tab selection callback for isolated popout tab windows. */
  onSelectTabOverride?: (tabId: RightSidebarTab) => void;
}

/** Right Sidebar workspace tab bar routing all 9 tabs with TabOverview, AddTabDropdown, EmptyState, and ErrorBoundary. */
export function RightSidebarPane(props: RightSidebarPaneProps = {}) {
  const tokens = () => activeTheme().tokens;
  let winRef: WindowRef | null = null;
  try {
    winRef = currentWindow();
  } catch {
    winRef = null;
  }

  const isMac = () => platform.os === "macos";
  const isDetached = () => Boolean(props.isDetachedWindow);
  const pillVariant = (): TabPillVariant => (!isDetached() && isMac() ? "chip" : "flush");
  const testPrefix = () => (isDetached() ? "detached-rsb" : "rsb");

  // Docked at the bottom, the terminal has no right sidebar tab in EITHER inline or detached
  // windows because the main window's TerminalDockHost owns the PTY writer (single-host invariant).
  // Inline main window also excludes tabs currently popped out to `SidebarTabWindowLayout` so
  // WebView/Terminal hosts are never double-instantiated across windows.
  // Tab ordering strictly preserves `openRightSidebarTabs` (or `hostedTabIds`) order.
  const visibleTabs = () => {
    const ids = resolveVisibleRightSidebarTabIds(openRightSidebarTabs(), {
      excludeTerminal: terminalDockMode() === "bottom",
      excludePopoutIds: isDetached() ? undefined : popoutTabIds(),
      hostedTabIds: props.hostedTabIds,
      isForeign: isForeignSideChatTab,
    });
    const resolved: Array<(typeof RIGHT_TABS)[number]> = [];
    for (const id of ids) {
      const meta = tabMeta(id);
      if (meta) resolved.push(meta);
    }
    return resolved;
  };

  const existingTabSet = () => new Set<RightSidebarTab>(visibleTabs().map((t) => t.id));
  // Upstream AddTabDropdown.tsx:47: only popout tab windows hide "terminal"; in bottom-dock mode
  // selecting "terminal" focuses/opens the bottom terminal strip via showTerminalPanel().
  const hiddenAddTabSet = () => {
    const hidden = new Set<RightSidebarTab>();
    if (Boolean(props.hostedTabIds)) {
      hidden.add("terminal");
    }
    return hidden;
  };

  const currentTab = (): RightSidebarTab | null => {
    const ids = visibleTabs().map((t) => t.id);
    const requested =
      props.activeTabOverride !== undefined ? props.activeTabOverride : effectiveRightSidebarTab();
    return resolveEffectiveTabFromList(requested, ids);
  };

  // Lazy keep-alive mounted tab set (upstream RightSidebarShell.tsx:934-947):
  // Once a tab is visited it stays mounted while open so switching tabs preserves WebView pages,
  // file drafts, diff collapse state, scroll positions, and Side Chat input. Closed tabs unmount immediately.
  let prevMountedTabs: RightSidebarTab[] = [];
  const mountedTabs = linkedSignal<RightSidebarTab[]>(() => {
    const openSet = new Set(visibleTabs().map((t) => t.id));
    const active = currentTab();
    const next = prevMountedTabs.filter((id) => openSet.has(id));
    if (active && openSet.has(active) && !next.includes(active)) {
      next.push(active);
    }
    if (next.length === prevMountedTabs.length && next.every((id, i) => prevMountedTabs[i] === id)) {
      return prevMountedTabs;
    }
    prevMountedTabs = next;
    return next;
  });
  const tabScrollRef = signal<ScrollRef | null>(null);
  const tabStripWidth = signal(0);
  const tabLayouts = new Map<RightSidebarTab, { x: number; width: number }>();
  const tabRefs = new Map<RightSidebarTab, ViewRef>();
  let focusRestoreTimer: ReturnType<typeof setTimeout> | null = null;
  cleanup(() => {
    if (focusRestoreTimer !== null) {
      clearTimeout(focusRestoreTimer);
      focusRestoreTimer = null;
    }
  });

  // Restore keyboard focus to the merged-back tab in the main window (D-124 / W02).
  effect(() => {
    if (isDetached()) return;
    const target = pendingRightSidebarTabFocus();
    if (!target) return;
    if (!visibleTabs().some((t) => t.id === target)) return;
    if (focusRestoreTimer !== null) {
      clearTimeout(focusRestoreTimer);
    }
    focusRestoreTimer = setTimeout(() => {
      focusRestoreTimer = null;
      if (untracked(pendingRightSidebarTabFocus) === target) {
        pendingRightSidebarTabFocus.set(null);
      }
      const node = tabRefs.get(target);
      if (node) {
        try {
          node.focus();
        } catch {
          // Ignore on targets without programmatic tab focus
        }
      }
    }, 0);
  });

  // Keep the active tab scrolled into view when activated or when the sidebar narrows/expands (DIFF-018 / W01).
  effect(() => {
    const active = currentTab();
    const scroller = tabScrollRef();
    const stripW = tabStripWidth();
    if (!active || !scroller) return;
    const animated = !reduceMotion();
    const layout = tabLayouts.get(active);
    if (layout) {
      const targetX =
        stripW > 0 && layout.x + layout.width > stripW
          ? Math.max(0, layout.x - Math.max(16, Math.floor((stripW - layout.width) / 2)))
          : Math.max(0, layout.x - 16);
      scroller.scrollTo({ x: targetX, animated });
    } else {
      const idx = visibleTabs().findIndex((t) => t.id === active);
      if (idx > 0) {
        scroller.scrollTo({ x: Math.max(0, idx * 72 - 16), animated });
      }
    }
  });

  function selectTab(tabId: RightSidebarTab): void {
    if (props.onSelectTabOverride) {
      props.onSelectTabOverride(tabId);
    } else {
      openOrFocusRightSidebarTab(tabId);
      setRightSidebarTab(tabId);
    }
  }

  function handleAddTab(tabId: RightSidebarTab): void {
    if (tabId === "terminal" && terminalDockMode() === "bottom") {
      showTerminalPanel();
      return;
    }
    if (tabId === "sidechat" && !props.hostedTabIds) {
      openNewSideChat();
      return;
    }
    if (props.hostedTabIds) {
      openOrFocusRightSidebarTab(tabId);
      detachSingleRightSidebarTab(tabId, { desktopAvailable: isDesktopWindowAvailable });
      return;
    }
    openOrFocusRightSidebarTab(tabId);
    setRightSidebarTab(tabId);
  }

  async function guardCloseOrcaIfActive(): Promise<boolean> {
    const sid = activeSession()?.id ?? "";
    if (!sid) return true;
    const team = orcaTeamsByLead()[sid];
    if (!team || team.status !== "active") return true;
    const res = await confirmAndEndOrcaTeam(sid);
    if (res.error) {
      showToast({ title: res.error, tone: "error" });
      return false;
    }
    if (res.ended) {
      showToast({ title: tr("orca.teamEnded"), tone: "info" });
    }
    return res.ended;
  }

  function handleCloseTab(tabId: RightSidebarTab): void {
    const doClose = () => {
      const visIds = visibleTabs().map((t) => t.id);
      if (props.hostedTabIds) {
        // Upstream SidebarTabWindowLayout.tsx:17-19: closing a popped-out tab removes it from both
        // the popout window and open tabs (never resurrects it in the main sidebar).
        const next = closeRightSidebarTab(tabId, currentTab(), visIds);
        mergeBackSingleRightSidebarTab(tabId);
        if (next && popoutTabIds().includes(next)) {
          popoutActiveTabId.set(next);
        }
        return;
      }
      const next = closeRightSidebarTab(tabId, currentTab(), visIds);
      if (next) setRightSidebarTab(next);
    };
    if (tabId === "orca") {
      void guardCloseOrcaIfActive().then((ok) => {
        if (ok) doClose();
      });
      return;
    }
    doClose();
  }

  function handleCloseOtherTabs(keepTabId: RightSidebarTab): void {
    if (props.hostedTabIds) return;
    const visIds = visibleTabs().map((t) => t.id);
    if (keepTabId !== "orca" && visIds.includes("orca")) {
      void guardCloseOrcaIfActive().then((ok) => {
        if (!ok) return;
        closeOtherRightSidebarTabs(keepTabId, visibleTabs().map((t) => t.id));
        setRightSidebarTab(keepTabId);
      });
      return;
    }
    closeOtherRightSidebarTabs(keepTabId, visIds);
    setRightSidebarTab(keepTabId);
  }

  function handleCloseAllTabs(): void {
    if (props.hostedTabIds) return;
    const visIds = visibleTabs().map((t) => t.id);
    if (visIds.includes("orca")) {
      void guardCloseOrcaIfActive().then((ok) => {
        if (!ok) return;
        closeAllRightSidebarTabs(visibleTabs().map((t) => t.id));
      });
      return;
    }
    closeAllRightSidebarTabs(visIds);
  }

  function handlePopoutTab(tabId: RightSidebarTab): void {
    const ok = detachSingleRightSidebarTab(tabId, {
      desktopAvailable: isDesktopWindowAvailable,
    });
    if (!ok) {
      showToast({ title: tr("rightSidebar.window.detachUnavailable"), tone: "info" });
    }
  }

  function openTabContextMenu(tabId: RightSidebarTab, at?: { x: number; y: number }): void {
    const tabsCount = visibleTabs().length;
    const items: Array<MenuItem | null | undefined | false> = [
      {
        label: tr("rightSidebar.tabs.contextMenu.close"),
        onSelect: () => handleCloseTab(tabId),
      },
      !props.hostedTabIds && {
        label: tr("rightSidebar.tabs.contextMenu.closeOthers"),
        disabled: tabsCount <= 1,
        onSelect: () => handleCloseOtherTabs(tabId),
      },
      !props.hostedTabIds && {
        label: tr("rightSidebar.tabs.contextMenu.closeAll"),
        onSelect: () => handleCloseAllTabs(),
      },
      !isDetached() && inMainWindow() && {
        label: tr("rightSidebar.tabs.contextMenu.openInWindow"),
        onSelect: () => handlePopoutTab(tabId),
      },
      Boolean(props.hostedTabIds) && {
        label: tr("rightSidebar.tabWindow.mergeBack"),
        onSelect: () =>
          mergeBackSingleRightSidebarTab(tabId, {
            onFocusInMain: (id) => {
              openOrFocusRightSidebarTab(id);
              setRightSidebarTab(id);
              rightSidebarOpen.set(true);
              requestRightSidebarTabFocus(id);
              try {
                Window.get("main")?.focus();
              } catch {
                // Ignore off-desktop or headless focus errors
              }
            },
          }),
      },
    ];
    void Menu.popup(items, at);
  }

  const resolveTabLabel = (item: { id: RightSidebarTab; key: string }): string => {
    if (item.id === "webview") {
      const dynamicTitle = webviewTitle().trim();
      if (dynamicTitle) return dynamicTitle;
    }
    // The file tab is named after the file it shows, as upstream.
    if (item.id === "files" && selectedFilePath()) return baseName(selectedFilePath());
    return tr(item.key);
  };

  const overviewItems = (): TabOverviewItem[] => {
    const openedMap = openRightSidebarTabOpenedAt();
    return visibleTabs().map((item) => {
      const title = resolveTabLabel(item);
      return {
        id: item.id,
        icon: item.icon,
        title,
        searchText: title,
        active: currentTab() === item.id,
        openedAt: openedMap[item.id] ?? null,
        onActivate: () => selectTab(item.id),
        onClose: () => handleCloseTab(item.id),
      };
    });
  };

  // When maximized over the main area with left sidebar collapsed or rail, reserve left space for ChromeActions.
  const leftChromeInset = () => {
    if (isDetached()) return 0;
    if (!rightSidebarMaximized() || (!leftSidebarCollapsed() && !leftSidebarRail())) return 0;
    const isFullscreen = winRef?.state()?.mode === "fullScreen";
    const macTraffic =
      isMac() && !isFullscreen && leftSidebarCollapsed()
        ? CHROME_ACTIONS_GEOMETRY.macTrafficLightLeft
        : 0;
    return macTraffic + ACTIVE_CHROME_CLUSTER_WIDTH + 8;
  };

  // On macOS, the merged 46px tab bar reserves exact right room for the hoisted top-right buttons
  // (Detach + Terminal + Toggle = 100px in Solo chat; Detach + Toggle = 68px in Team mode).
  // On Windows/Linux (upstream RightSidebarShell.tsx), a separate 46px drag row sits above a 36px
  // TabBar so hoisted WindowControls + toggles never squeeze tabs even at 300px minimum width.
  const macRightSpacerWidth = () => {
    if (isDetached() || !isMac()) return 0;
    const isSoloChat = appMode() === "solo" && soloView() === "chat";
    // macOS hoisted strip has Detach + Maximize + Terminal + Toggle (4×28 + 3×4 + 8 = 132)
    return isSoloChat ? 132 : MAC_RIGHT_TWO_TOGGLES_WIDTH;
  };

  return (
    <View
      testID={isDetached() ? "detached-right-sidebar" : "right-sidebar"}
      style={{
        flex: 1,
        width: "100%",
        minWidth: 0,
        minHeight: 0,
        backgroundColor:
          !isDetached() && wallpaperMode() !== "off"
            ? "transparent"
            : withBackdropAlpha(themeColor("panel-bg", tokens().surface), wallpaperMode(), "e0"),
      }}
    >
      {/* Windows / Linux 46px top window-drag strip underneath hoisted WindowControls + toggles (upstream RightSidebar.tsx:258 — borderless above TabBar) */}
      <If when={!isDetached() && !isMac()}>
        <View
          testID="rsb-win-drag-strip"
          desktop={WINDOW_DRAG_DESKTOP}
          style={{
            height: TITLE_BAR_HEIGHT,
            width: "100%",
            flexShrink: 0,
            backgroundColor: wallpaperMode() !== "off" ? "transparent" : themeColor("panel-bg", tokens().surface),
          }}
        />
      </If>

      <View
        testID={isDetached() ? "detached-rsb-tab-bar" : "rsb-tab-bar"}
        desktop={!isDetached() && isMac() ? WINDOW_DRAG_DESKTOP : WINDOW_NO_DRAG_DESKTOP}
        style={{
          height: !isDetached() && isMac() ? TITLE_BAR_HEIGHT : 36,
          paddingLeft: !isDetached() && isMac() ? SPACE["2"] + leftChromeInset() : SPACE["2"],
          paddingRight: !isDetached() && isMac() ? 0 : SPACE["2"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderSubtle),
          backgroundColor: wallpaperMode() !== "off" ? "transparent" : themeColor("panel-bg", tokens().surfaceElevated),
          flexDirection: "row",
          alignItems: pillVariant() === "chip" ? "center" : "flex-end",
          gap: SPACE["1"],
          flexShrink: 0,
        }}
      >
        {/* Pinned far-left TabOverview (▾) outside horizontal scroll (upstream TabBar.tsx:459) */}
        <If when={visibleTabs().length > 0}>
          <SidebarTabOverview items={overviewItems()} testIDPrefix={testPrefix()} />
        </If>

        {/* Tab strip container: Scroll shrinks to fit tabs when uncrowded so "+" sits flush next to the last tab,
            and pins "+" visibly at the right edge when tabs overflow (never pushed off-screen on mouse-only Windows). */}
        <View
          onLayout={({ bounds }) => {
            if (bounds.size.width > 0 && Math.abs(bounds.size.width - tabStripWidth()) > 1) {
              tabStripWidth.set(bounds.size.width);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            height: "100%",
            overflow: "hidden",
            flexDirection: "row",
            alignItems: pillVariant() === "chip" ? "center" : "flex-end",
            gap: SPACE["1"],
          }}
        >
          <Scroll
            testID={isDetached() ? "detached-rsb-tabs-scroll" : "rsb-tabs-scroll"}
            ref={(node) => tabScrollRef.set(node)}
            desktop={WINDOW_NO_DRAG_DESKTOP}
            horizontal
            scrollbar={false}
            style={{ flexShrink: 1, minWidth: 0 }}
            contentStyle={{
              minWidth: "100%",
              flexDirection: "row",
              alignItems: pillVariant() === "chip" ? "center" : "flex-end",
              gap: SPACE["1"],
              paddingTop: pillVariant() === "chip" ? 0 : 4,
            }}
          >
            <Tabs
              orientation="horizontal"
              accessibilityLabel={tr("rsb.title")}
              style={{
                flexDirection: "row",
                alignItems: pillVariant() === "chip" ? "center" : "flex-end",
                gap: SPACE["1"],
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              <Each of={visibleTabs()} key={(item) => item.id}>
                {(item) => (
                  <RightSidebarTabPill
                    tabId={item().id}
                    label={resolveTabLabel(item())}
                    icon={item().icon}
                    selected={currentTab() === item().id}
                    variant={pillVariant()}
                    testIDPrefix={testPrefix()}
                    onLayoutRect={(rect) => {
                      tabLayouts.set(item().id, rect);
                    }}
                    onTabRef={(node) => {
                      if (node) tabRefs.set(item().id, node);
                      else tabRefs.delete(item().id);
                    }}
                    onSelect={() => selectTab(item().id)}
                    onClose={() => handleCloseTab(item().id)}
                    onContextMenu={(at) => openTabContextMenu(item().id, at)}
                  />
                )}
              </Each>
            </Tabs>
          </Scroll>
          {/* Upstream TabBar.tsx:446-455: "+" sits right after the last tab, staying reachable even on overflow */}
          <View
            style={{
              height: pillVariant() === "chip" ? TAB_PILL_HEIGHT : 36,
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <AddTabDropdown
              existingTabs={existingTabSet()}
              hiddenTabs={hiddenAddTabSet()}
              onSelect={handleAddTab}
              testIDPrefix={testPrefix()}
            />
          </View>
        </View>

        {/* Right controls container vertically centered even in flush TabBar */}
        <View
          desktop={WINDOW_NO_DRAG_DESKTOP}
          style={{
            height: "100%",
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: isMac() ? SPACE["1"] : SPACE["0.5"],
          }}
        >
          {/* Windows / Linux inline TabBar detach & circular maximize buttons (upstream TabBar.tsx:300-335) */}
          <If when={!isDetached() && !isMac()}>
            <If when={inMainWindow()}>
              <RightSidebarDetach size="chip" onDetach={detachRightSidebar} />
            </If>
            <Button
              testID="rsb-maximize-btn"
              desktop={WINDOW_NO_DRAG_DESKTOP}
              accessibilityLabel={rightSidebarMaximized() ? tr("rsb.restore") : tr("rsb.maximize")}
              tooltip={beatriceTooltip(rightSidebarMaximized() ? tr("rsb.restore") : tr("rsb.maximize"))}
              onPress={() => rightSidebarMaximized.set(!rightSidebarMaximized())}
              hoverStyle={{ backgroundColor: themeColor("titlebar-button-hover", tokens().surfaceHover) }}
              style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
            >
              <Icon
                name={rightSidebarMaximized() ? "minimize-2" : "maximize-2"}
                size={14}
                color={themeColor("titlebar-icon", tokens().textSecondary)}
              />
            </Button>
          </If>

          <If when={macRightSpacerWidth() > 0}>
            <View
              testID="rsb-chrome-right-spacer"
              style={{
                height: "100%",
                flexShrink: 0,
                width: macRightSpacerWidth(),
              }}
            />
          </If>
        </View>
      </View>

      {/* Upstream RightSidebarShell.tsx:911,939-947: edge-to-edge zero body padding + keep-alive mounted tab bodies */}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          padding: 0,
          backgroundColor: wallpaperMode() !== "off" ? "transparent" : themeColor("panel-bg", tokens().surface),
        }}
      >
        <If when={!currentTab()}>
          <EmptyState
            hideTerminalAction={Boolean(props.hostedTabIds)}
            onAddFileTab={() => handleAddTab("files")}
            onAddSideChatTab={() => handleAddTab("sidechat")}
            onAddReviewTab={() => handleAddTab("diff")}
            onAddSubagentsTab={() => handleAddTab("subagents")}
            onAddBackgroundTasksTab={() => handleAddTab("tasks")}
            onAddBrowserTab={() => handleAddTab("webview")}
            onAddTerminalTab={() => handleAddTab("terminal")}
          />
        </If>
        <Each of={mountedTabs()} key={(id) => id}>
          {(tabId) => {
            const isActive = () => currentTab() === tabId();
            return (
              <View
                testID={`rsb-body-host-${tabId()}`}
                style={{
                  display: isActive() ? "flex" : "none",
                  flex: 1,
                  minHeight: 0,
                  minWidth: 0,
                }}
              >
                <TabBodyErrorBoundary tabId={tabId()} tabKind={tabId()}>
                  {renderRightSidebarTabBody(tabId(), isDetached(), isActive)}
                </TabBodyErrorBoundary>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

function renderRightSidebarTabBody(tabId: RightSidebarTab, isDetachedWindow: boolean, isActive: () => boolean) {
  if (isSideChatTab(tabId)) return <SideChatPanel tabId={tabId} active={isActive()} />;
  switch (tabId) {
    case "terminal":
      return <TerminalTab />;
    case "diff":
      return <ReviewPanel />;
    case "files":
      return <FilesTab />;
    case "savepoints":
      return <SavepointsTab />;
    case "webview":
      return <WebViewTab commentSupported={!isDetachedWindow} />;
    case "subagents":
      return <SubagentsPanel />;
    case "tasks":
      return <BackgroundTasksPanel />;
    case "orca":
      return <OrcaCollabPanel isDetachedWindow={isDetachedWindow} />;
    case "resource-usage":
      return <ResourceUsageBody />;
  }
}

/** Upstream `TabBar.tsx:795-922` (`TabPillShell`): 30px height, flush vs chip variant, hover/always close button. */
function RightSidebarTabPill(props: {
  tabId: RightSidebarTab;
  label: string;
  icon: IconName;
  selected: boolean;
  variant: TabPillVariant;
  testIDPrefix: string;
  onLayoutRect?: (rect: { x: number; width: number }) => void;
  onTabRef?: (node: ViewRef | null) => void;
  onSelect: () => void;
  onClose: () => void;
  onContextMenu: (at?: { x: number; y: number }) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const hovered = signal(false);
  const closeHovered = signal(false);
  const pres = () => resolveTabPillPresentation(props.variant);
  // Upstream TabBar.tsx:747: in flush mode, close × appears ONLY on hover so long titles never get clipped at rest.
  const showClose = () => pres().closeVisibility === "always" || hovered();

  return (
    <View
      desktop={WINDOW_NO_DRAG_DESKTOP}
      onLayout={(e) => {
        props.onLayoutRect?.({ x: e.bounds.origin.x, width: e.bounds.size.width });
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onContextMenu={(e) => {
        props.onContextMenu(e.pagePosition);
      }}
      style={{
        position: "relative",
        height: TAB_PILL_HEIGHT,
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: TAB_SLOT_MAX_WIDTH,
        minWidth: TAB_SLOT_MIN_WIDTH,
        maxWidth: TAB_SLOT_MAX_WIDTH,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: SPACE["1.5"],
        paddingRight: SPACE["1.5"],
        gap: SPACE["1"],
        borderTopLeftRadius: RADIUS.lg,
        borderTopRightRadius: RADIUS.lg,
        borderBottomLeftRadius: pres().roundedTopOnly ? 0 : RADIUS.lg,
        borderBottomRightRadius: pres().roundedTopOnly ? 0 : RADIUS.lg,
        borderTopWidth: props.selected ? 1 : 0,
        borderLeftWidth: props.selected ? 1 : 0,
        borderRightWidth: props.selected ? 1 : 0,
        borderBottomWidth: props.selected && pres().fourSideBorderWhenActive ? 1 : 0,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: props.selected
          ? themeColor("surface", tokens().surfaceCard)
          : hovered()
            ? themeColor("surface-hover", tokens().surfaceHover)
            : "transparent",
      }}
    >
      <Tab
        testID={`${props.testIDPrefix}-tab-${props.tabId}`}
        ref={(node) => props.onTabRef?.(node)}
        selected={props.selected}
        onPress={props.onSelect}
        style={{
          flex: 1,
          minWidth: 0,
          height: "100%",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
          paddingRight: showClose() ? 18 : 0,
        }}
      >
        <Icon
          name={props.icon}
          size={13}
          color={
            props.selected
              ? themeColor("text-primary", tokens().textPrimary)
              : themeColor("text-tertiary", tokens().textTertiary)
          }
        />
        <Text
          style={{
            flexShrink: 1,
            minWidth: 0,
            fontSize: FONT.xs,
            fontWeight: props.selected ? "500" : "400",
            color: props.selected
              ? themeColor("text-primary", tokens().textPrimary)
              : themeColor("text-secondary", tokens().textSecondary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.label}
        </Text>
      </Tab>

      <View
        onMouseEnter={() => closeHovered.set(true)}
        onMouseLeave={() => closeHovered.set(false)}
        style={{
          position: "absolute",
          right: SPACE["1"],
          top: (TAB_PILL_HEIGHT - 16) / 2,
          borderRadius: RADIUS.full,
          backgroundColor: showClose()
            ? props.selected
              ? themeColor("surface", tokens().surfaceCard)
              : themeColor("surface-hover", tokens().surfaceHover)
            : "transparent",
          opacity: showClose() ? 1 : 0,
          pointerEvents: showClose() ? "auto" : "none",
        }}
      >
        <Button
          testID={`${props.testIDPrefix}-tab-close-${props.tabId}`}
          desktop={WINDOW_NO_DRAG_DESKTOP}
          accessibilityLabel={tr("rightSidebar.tabs.tabCloseAria")}
          onPress={props.onClose}
          style={{
            width: 16,
            height: 16,
            borderRadius: RADIUS.full,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name="x"
            size={10}
            color={
              closeHovered()
                ? themeColor("text-primary", tokens().textPrimary)
                : themeColor("text-tertiary", tokens().textTertiary)
            }
          />
        </Button>
      </View>
    </View>
  );
}
