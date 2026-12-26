/**
 * Full-width 29px bottom status bar (`QuickChatBar`), aligned 1:1 with upstream:
 *   - `client/apps/desktop/src/renderer/components/layout/QuickChatBar.tsx`
 *   - `client/apps/desktop/src/renderer/components/sidebar/SidebarQuotaEntry.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/chat/FloatingChat.tsx`
 *
 * Left: shared `SidebarQuotaEntry` (`inFooter={true}`).
 * Right: quick-chat launcher (`Sparkles` 14px + "问 {appTitle}").
 * Narrow (`<= 1099px`): Solo renders `QuickChatNarrowFab`; Team renders `TeamFloatingChatFab`
 * (hidden on the `对话` page or while the floating/docked chat panel is open).
 */
import { cleanup, Text, View } from "nsh";
import { Button } from "nsh/base";
import { teamSpaceUiPrefs } from "../../state/models/spaceSettingsModel";
import { tr, trVars } from "../../i18n";
import {
  connectionMode,
  activeSpace,
  activeTeamNav,
  appMode,
  closeSettings,
  quickChatOpen,
  settingsOpen,
} from "../../state/appStore";
import {
  forgetVisitedFloatingChat,
  openTeamFloatingChat,
  registerTeamFloatingCloseFocusRestore,
  selectTeamFloatingChat,
  teamFloatingChatDraftMode,
  teamFloatingChatId,
  teamFloatingChatOpen,
  isIssueDockIn,
  teamVisitedFloatingChatIds,
  toggleAskBeatriceFloatingChat,
} from "../../state/teamChatWindowStore";
import { MAIN_WINDOW } from "../../state/frontWindow";
import { activeChatPending, spacePendingChats } from "../../state/teamP2Store";
import { teamChats } from "../../state/teamStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { AttentionDot } from "../sidebar/AttentionDot";
import { SidebarQuotaEntry } from "../sidebar/SidebarQuotaEntry";
import { beatriceTooltip } from "../ui";
import {
  QUICK_CHAT_BAR_HEIGHT,
  focusQuickChatLauncher,
  quickChatLauncherFocused,
  registerQuickChatLauncherRef,
  toggleQuickChatPopup,
} from "./quickChatControl";

export { QUICK_CHAT_BAR_HEIGHT };
/** Matches upstream `useNarrowWindow.ts` (`(max-width: 1099px)`): inclusive `<= 1099` on unrounded logical viewport width. */
export const NARROW_WINDOW_MAX_WIDTH = 1099;

/** Evaluates upstream CSS `(max-width: 1099px)` semantics on unrounded logical viewport width (matches fractional DPI widths). */
export function isNarrowWindowWidth(logicalWidth: number): boolean {
  return logicalWidth > 0 && logicalWidth <= NARROW_WINDOW_MAX_WIDTH;
}

export function QuickChatBar() {
  registerTeamFloatingCloseFocusRestore(focusQuickChatLauncher);
  cleanup(() => {
    registerQuickChatLauncherRef("bar", null);
    registerTeamFloatingCloseFocusRestore(null);
    quickChatLauncherFocused.set(false);
  });
  const tokens = () => activeTheme().tokens;
  const navText = () => themeColor("text-secondary", tokens().textSecondary);
  // Match upstream Electron Win11 bottom bar tonal separation (subtle warm gray in light, deep charcoal in dark, DIFF-026).
  const barBg = () =>
    wallpaperMode() !== "off"
      ? "transparent"
      : activeTheme().type === "dark"
        ? "#141414"
        : "#ecece7";

  const isTeamMode = () => appMode() === "team";
  const showTeamAskLauncher = () =>
    isTeamMode() &&
    activeSpace()?.role !== "guest" &&
    teamSpaceUiPrefs().floatingChatEnabled &&
    activeTeamNav() !== "chat" &&
    !isIssueDockIn(MAIN_WINDOW);
  const showAskLauncher = () => (!isTeamMode() ? true : showTeamAskLauncher());
  const askActive = () =>
    isTeamMode()
      ? teamFloatingChatOpen() && (teamFloatingChatDraftMode() || !teamFloatingChatId())
      : quickChatOpen();

  const teamQuickTabs = () => {
    if (!showTeamAskLauncher()) return [];
    const runningChatIds = new Set(spacePendingChats().map((p) => p.chat_id));
    const active = teamChats().filter((c) => !c.archived && c.status !== "archived");
    const byId = new Map(active.map((c) => [c.id, c]));
    const visited = teamVisitedFloatingChatIds();
    const eligibleIds = [
      ...active
        .filter((c) => runningChatIds.has(c.id) || c.has_unread || c.unread_count > 0)
        .map((c) => c.id),
      ...visited,
    ];
    const seen = new Set<string>();
    const out: Array<{
      chat: (typeof active)[number];
      running: boolean;
      unread: boolean;
      dismissible: boolean;
    }> = [];
    for (const id of eligibleIds) {
      if (seen.has(id)) continue;
      const chat = byId.get(id);
      if (!chat) continue;
      seen.add(id);
      const running = runningChatIds.has(id);
      const unread = Boolean(chat.has_unread || chat.unread_count > 0);
      out.push({
        chat,
        running,
        unread,
        dismissible: visited.includes(id) && !running && !unread,
      });
      if (out.length >= 3) break;
    }
    return out;
  };

  function handleAskQuickChat(): void {
    if (isTeamMode()) {
      if (settingsOpen()) closeSettings();
      toggleAskBeatriceFloatingChat();
      return;
    }
    toggleQuickChatPopup();
  }

  return (
    <View
      testID="quick-chat-bar"
      style={{
        height: QUICK_CHAT_BAR_HEIGHT,
        width: "100%",
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["3"],
        paddingHorizontal: SPACE["3"],
        borderTopWidth: 1,
        borderColor: themeColor("sidebar-border", tokens().sidebarBorder),
        backgroundColor: barBg(),
      }}
    >
      {/* Left: Quota entry (upstream SidebarQuotaEntry.tsx:116 — render null when no quota windows or limit exist) */}
      <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}>
        <SidebarQuotaEntry inFooter />
      </View>

      {/* Right: Team active-chat quick tabs (Team mode) + Ask Beatrice launcher */}
      <If when={showAskLauncher()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], minWidth: 0 }}>
          <Each of={teamQuickTabs()} key={(item) => item.chat.id}>
            {(item) => {
              const chat = () => item().chat;
              const selected = () =>
                teamFloatingChatOpen() && !teamFloatingChatDraftMode() && teamFloatingChatId() === chat().id;
              return (
                <View style={{ flexDirection: "row", alignItems: "center", maxWidth: 160 }}>
                  <Button
                    testID={`quick-chat-team-tab-${chat().id}`}
                    onPress={() => {
                      if (settingsOpen()) closeSettings();
                      selectTeamFloatingChat(chat().id);
                    }}
                    hoverStyle={{
                      backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover),
                    }}
                    style={{
                      height: 24,
                      maxWidth: item().dismissible ? 140 : 156,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      backgroundColor: selected()
                        ? themeColor("sidebar-item-hover", tokens().sidebarItemHover)
                        : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1.5"],
                    }}
                  >
                    <If when={item().running || item().unread}>
                      <AttentionDot size={6} tone={item().running ? "awaiting" : "done"} />
                    </If>
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        color: selected()
                          ? themeColor("text-primary", tokens().textPrimary)
                          : navText(),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {chat().title || tr("team.chat.untitled")}
                    </Text>
                  </Button>
                  <If when={item().dismissible}>
                    <Button
                      testID={`quick-chat-team-tab-close-${chat().id}`}
                      accessibilityLabel={tr("common.close")}
                      onPress={() => forgetVisitedFloatingChat(chat().id)}
                      hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
                      style={{ width: 18, height: 18, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="x" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    </Button>
                  </If>
                </View>
              );
            }}
          </Each>
          <Button
            ref={(el) => registerQuickChatLauncherRef("bar", el)}
            testID="quick-chat-ask-btn"
            onFocusIn={() => quickChatLauncherFocused.set(true)}
            onFocusOut={() => quickChatLauncherFocused.set(false)}
            onPress={handleAskQuickChat}
            hoverStyle={{
              backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover),
            }}
            style={{
              height: 24,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              backgroundColor: askActive()
                ? themeColor("sidebar-item-hover", tokens().sidebarItemHover)
                : "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="sparkles" size={14} color={navText()} />
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.normal,
                color: navText(),
              }}
            >
              {trVars("quickChat.ask", { appTitle: tr("app.title") })}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

/** What the floating button covers at the bottom right: its 40px and the 16px below it. */
export const NARROW_FAB_CLEARANCE = 56;

/** Narrow-window (< 1100px) floating QuickChat FAB matching upstream `SoloQuickChat.tsx:209-217`. */
export function QuickChatNarrowFab() {
  cleanup(() => {
    registerQuickChatLauncherRef("fab", null);
    quickChatLauncherFocused.set(false);
  });
  const tokens = () => activeTheme().tokens;
  function handleAskQuickChat(): void {
    toggleQuickChatPopup();
  }
  return (
    <Button
      ref={(el) => registerQuickChatLauncherRef("fab", el)}
      testID="quick-chat-narrow-fab"
      accessibilityLabel={trVars("quickChat.ask", { appTitle: tr("app.title") })}
      onFocusIn={() => quickChatLauncherFocused.set(true)}
      onFocusOut={() => quickChatLauncherFocused.set(false)}
      onPress={handleAskQuickChat}
      hoverStyle={{
        backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover),
      }}
      style={{
        position: "absolute",
        right: SPACE["4"],
        bottom: SPACE["4"],
        zIndex: 40,
        width: 40,
        height: 40,
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: themeColor("sidebar-border", tokens().sidebarBorder),
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name="message-circle" size={18} color={themeColor("text-secondary", tokens().textSecondary)} />
    </Button>
  );
}

/**
 * Narrow-window Team floating chat FAB matching upstream `features/team/chat/FloatingChat.tsx:50-85`.
 * Hidden on the `对话` page or whenever the docked/floating chat panel is open.
 */
export function TeamFloatingChatFab() {
  const tokens = () => activeTheme().tokens;
  const running = () => {
    if (spacePendingChats().length > 0) return true;
    const p = connectionMode() === "demo" ? activeChatPending() : null;
    return Boolean(p && (p.run_id || p.status === "running" || p.status === "queued"));
  };
  const unreadCount = () =>
    teamChats()
      .filter((c) => !c.archived && c.status !== "archived")
      .reduce((acc, c) => acc + (c.unread_count > 0 ? c.unread_count : c.has_unread ? 1 : 0), 0);
  const label = () =>
    running()
      ? tr("team.floating.running")
      : unreadCount() > 0
        ? trVars("team.floating.unread", { count: unreadCount() })
        : tr("team.floating.default");

  return (
    <Button
      testID="team-floating-chat-fab"
      accessibilityLabel={label()}
      tooltip={beatriceTooltip(label(), "Mod+J", "left")}
      onPress={() => openTeamFloatingChat()}
      hoverStyle={{
        backgroundColor: themeColor("surface-hover", tokens().surfaceHover),
      }}
      style={{
        position: "absolute",
        right: SPACE["4"],
        bottom: SPACE["3"],
        zIndex: 40,
        height: 34,
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: SPACE["1.5"],
      }}
    >
      <Icon name="sparkles" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
      <Text
        style={{
          fontSize: FONT.xs,
          fontWeight: WEIGHT.medium,
          color: themeColor("text-primary", tokens().textPrimary),
        }}
      >
        {trVars("quickChat.ask", { appTitle: tr("app.title") })}
      </Text>
      <If when={running()}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("warning-fg", tokens().warning),
          }}
        />
      </If>
      <If when={!running() && unreadCount() > 0}>
        <AttentionDot size={8} tone="done" />
      </If>
    </Button>
  );
}
