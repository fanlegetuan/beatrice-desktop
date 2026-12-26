/**
 * SidebarTopNav — unified pill-row top action/navigation list for Solo expanded sidebar.
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/sidebar/SidebarTopNav.tsx`
 *   - `client/apps/desktop/src/renderer/components/sidebar/SidebarInlineSearch.tsx`
 *
 * Visual spec:
 *   - Unified row: `h-8 (32px) w-full rounded-full px-3 (12px) gap-2.5 (10px) text-sm (14px)`
 *     using `sidebar-nav-text` and hover `sidebar-item-hover`.
 *   - Search row sits flat & borderless at rest (morphing to bordered `sidebar-search-input-bg`
 *     only when hovered, focused, holding a query, or while the filter menu is open), displaying
 *     the live effective shortcut keycap for `solo-sidebar-search` (default `Mod+/` -> `Ctrl+/` or `⌘/`).
 *   - Keycap badges (`C`, `Ctrl+/`) are borderless with soft translucent surface fill.
 *   - Active search query hides Automations & Plugins rows so matching sessions sit right under search.
 */
import { cleanup, platform, signal, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import {
  createSoloSession,
  leftSidebarCollapsed,
  setLeftSidebarCollapsed,
  sidebarSearchQuery,
} from "../../state/appStore";
import { soloView } from "../../state/m3Store";
import { effectiveShortcutCombo } from "../../state/settingsP1Store";
import { sidebarSearchMenuOpen } from "../../state/sidebarSearchStore";
import { bindWindow, perWindow, windowSignal } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { formatShortcutCombo } from "../ui/AppTooltip";
import { SidebarSearchFilterPopover } from "./SidebarSearchFilterPopover";

/** Reactive focus observability for the Solo sidebar inline search input (`DIFF-004`). */
export const sidebarSearchFocused = windowSignal(false);
const field = perWindow(() => ({ input: null as ViewRef | null, timer: null as ReturnType<typeof setTimeout> | null }));

/** Programmatically focuses the Solo sidebar inline search input (expanding a collapsed sidebar if needed). */
export function focusSidebarSearchInput(): boolean {
  const own = field();
  if (own.timer !== null) {
    clearTimeout(own.timer);
    own.timer = null;
  }
  if (leftSidebarCollapsed()) {
    setLeftSidebarCollapsed(false);
    own.timer = setTimeout(() => {
      own.timer = null;
      try {
        own.input?.focus();
      } catch {
        // Headless / unmounted
      }
    }, 0);
    return true;
  }
  if (!own.input) return false;
  try {
    own.input.focus();
    return true;
  } catch {
    // Input handle may be detached or unsupported in headless environment.
    return false;
  }
}

/** Clears active sidebar search query, closes filter popover, blurs input, and exits search chrome cleanly. */
export function exitSidebarSearch(): void {
  sidebarSearchMenuOpen.set(false);
  sidebarSearchQuery.set("");
  sidebarSearchFocused.set(false);
  try {
    field().input?.blur();
  } catch {
    // Headless / unfocused environment
  }
}

export function SidebarTopNav() {
  const bound = bindWindow();
  const tokens = () => activeTheme().tokens;
  const searchHovered = signal(false);
  let searchInputRef: ViewRef | null = null;
  const own = field();
  const searching = () => sidebarSearchQuery().trim().length > 0;
  const searchActiveChrome = () =>
    searchHovered() || sidebarSearchFocused() || searching() || sidebarSearchMenuOpen();
  const searchShortcutLabel = () => {
    const combo = effectiveShortcutCombo("solo-sidebar-search");
    if (!combo) return null;
    return formatShortcutCombo(combo, platform.os);
  };
  function focusSidebarSearch(): void {
    try {
      searchInputRef?.focus();
    } catch {
      // Headless / unfocused environment
    }
  }
  cleanup(() => {
    if (own.timer !== null) {
      clearTimeout(own.timer);
      own.timer = null;
    }
    if (own.input === searchInputRef) own.input = null;
    searchInputRef = null;
    sidebarSearchFocused.set(false);
    sidebarSearchMenuOpen.set(false);
  });
  const isAutomations = () => soloView() === "automations";
  const isPlugins = () => soloView() === "plugins";

  const navText = () => themeColor("sidebar-nav-text", tokens().textPrimary);
  const itemHover = () => themeColor("sidebar-item-hover", tokens().sidebarItemHover);
  const activeBg = () => themeColor("sidebar-item-active", tokens().sidebarItemActive);
  const activeBorder = () => themeColor("sidebar-item-active-border", tokens().borderDefault);
  const activeFg = () => themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg);
  const keycapBg = () => themeColor("surface-chip", tokens().surfaceChip);
  const mutedText = () => themeColor("sidebar-list-muted", tokens().textTertiary);

  return (
    <View
      testID="sidebar-top-nav"
      style={{
        paddingTop: SPACE["1"],
        paddingHorizontal: SPACE["3"],
        paddingBottom: 18,
        gap: SPACE["0.5"],
        flexShrink: 0,
      }}
    >
      {/* New Session row with borderless trailing `C` shortcut badge */}
      <Button
        testID="solo-new-session-btn"
        accessibilityLabel={tr("solo.newSession")}
        onPress={() => createSoloSession()}
        hoverStyle={{ backgroundColor: itemHover() }}
        style={{
          height: 32,
          width: "100%",
          paddingLeft: SPACE["3"],
          paddingRight: 11,
          borderRadius: RADIUS.full,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2.5"],
        }}
      >
        <Icon name="circle-plus" size={15} color={navText()} />
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: FONT.sm,
            fontWeight: WEIGHT.normal,
            color: navText(),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {tr("solo.newSession")}
        </Text>
        <View
          style={{
            paddingHorizontal: SPACE["1.5"],
            paddingVertical: 2,
            borderRadius: RADIUS.DEFAULT,
            backgroundColor: keycapBg(),
          }}
        >
          <Text
            style={{
              fontSize: FONT["11"],
              fontWeight: WEIGHT.normal,
              color: mutedText(),
            }}
          >
            C
          </Text>
        </View>
      </Button>

      {/* Flat borderless inline search pill (clicking anywhere focuses input & morphs placeholder, matching Electron SidebarInlineSearch) */}
      <View
        testID="sidebar-inline-search"
        onPress={() => focusSidebarSearch()}
        onMouseEnter={() => searchHovered.set(true)}
        onMouseLeave={() => searchHovered.set(false)}
        style={{
          height: 32,
          width: "100%",
          paddingLeft: SPACE["3"],
          paddingRight: 11,
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: searchActiveChrome()
            ? themeColor("border-default", tokens().borderDefault)
            : "transparent",
          backgroundColor: searchActiveChrome()
            ? themeColor("sidebar-search-input-bg", tokens().surfaceElevated)
            : "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2.5"],
        }}
      >
        <Button
          testID="solo-search-focus-btn"
          accessibilityLabel={tr("solo.searchPlaceholder")}
          onPress={() => focusSidebarSearch()}
          style={{
            width: 20,
            height: 28,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Icon name="search" size={15} color={navText()} />
        </Button>
        <View style={{ flex: 1, minWidth: 0, height: 30, justifyContent: "center" }}>
          <Input
            autoCorrect={false}
            ref={(node) => {
              searchInputRef = node;
              own.input = node;
            }}
            testID="solo-search-input"
            value={sidebarSearchQuery()}
            placeholder={
              sidebarSearchFocused() || searching()
                ? tr("solo.searchActivePlaceholder")
                : tr("solo.searchPlaceholder")
            }
            onFocus={bound(() => sidebarSearchFocused.set(true))}
            onBlur={bound(() => sidebarSearchFocused.set(false))}
            onChange={({ value }) => sidebarSearchQuery.set(value)}
            style={{
              width: "100%",
              backgroundColor: "transparent",
              borderWidth: 0,
              paddingTop: 3,
              paddingBottom: 1,
              fontSize: FONT.sm,
              lineHeight: 20,
              color: themeColor("foreground", tokens().textPrimary),
              placeholderColor: searchActiveChrome() ? mutedText() : navText(),
              caretColor: themeColor("caret-accent", tokens().accentBg),
            }}
          />
        </View>
        <If when={searching()}>
          <Button
            testID="solo-search-clear-btn"
            accessibilityLabel={tr("sidebar.searchClear")}
            onPress={() => exitSidebarSearch()}
            hoverStyle={{ backgroundColor: itemHover() }}
            style={{
              width: 18,
              height: 18,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name="x" size={12} color={mutedText()} />
          </Button>
        </If>
        <If
          when={searchHovered() || sidebarSearchFocused() || searching() || sidebarSearchMenuOpen()}
          else={
            <If when={Boolean(searchShortcutLabel())}>
              <Button
                testID="solo-search-shortcut-badge"
                onPress={() => focusSidebarSearch()}
                style={{
                  paddingHorizontal: SPACE["1.5"],
                  paddingVertical: 2,
                  borderRadius: RADIUS.DEFAULT,
                  backgroundColor: keycapBg(),
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["11"],
                    fontWeight: WEIGHT.normal,
                    color: mutedText(),
                  }}
                >
                  {searchShortcutLabel() ?? ""}
                </Text>
              </Button>
            </If>
          }
        >
          <SidebarSearchFilterPopover />
        </If>
      </View>

      {/* Upstream SidebarTopNav.tsx:90: hide Automations / Plugins rows while search query is active */}
      <If when={!searching()}>
        <View style={{ gap: SPACE["0.5"] }}>
          <Button
            testID="solo-nav-automations"
            accessibilityLabel={tr("solo.nav.automations")}
            accessibilityState={{ selected: isAutomations() }}
            onPress={() => soloView.set("automations")}
            hoverStyle={
              isAutomations()
                ? { backgroundColor: activeBg() }
                : { backgroundColor: itemHover() }
            }
            style={{
              height: 32,
              width: "100%",
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: isAutomations() ? 1 : 0,
              borderColor: activeBorder(),
              backgroundColor: isAutomations() ? activeBg() : "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2.5"],
            }}
          >
            <Icon
              name="timer"
              size={15}
              color={isAutomations() ? activeFg() : navText()}
            />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.sm,
                fontWeight: isAutomations() ? WEIGHT.medium : WEIGHT.normal,
                color: isAutomations() ? activeFg() : navText(),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {tr("solo.nav.automations")}
            </Text>
          </Button>

          <Button
            testID="solo-nav-plugins"
            accessibilityLabel={tr("solo.nav.plugins")}
            accessibilityState={{ selected: isPlugins() }}
            onPress={() => soloView.set("plugins")}
            hoverStyle={
              isPlugins()
                ? { backgroundColor: activeBg() }
                : { backgroundColor: itemHover() }
            }
            style={{
              height: 32,
              width: "100%",
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: isPlugins() ? 1 : 0,
              borderColor: activeBorder(),
              backgroundColor: isPlugins() ? activeBg() : "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2.5"],
            }}
          >
            <Icon
              name="plug"
              size={15}
              color={isPlugins() ? activeFg() : navText()}
            />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.sm,
                fontWeight: isPlugins() ? WEIGHT.medium : WEIGHT.normal,
                color: isPlugins() ? activeFg() : navText(),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {tr("solo.nav.plugins")}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  );
}
