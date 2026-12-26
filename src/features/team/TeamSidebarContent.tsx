/**
 * Team left sidebar navigation (`M6:team/TeamLayout` + `PinnedNav`) aligned with upstream:
 *   - `client/apps/desktop/src/renderer/features/team/TeamLayout.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/NavBits.tsx`
 *   - Top quick row: New Issue (`SquarePen`, `C` keycap) followed by Search (`Search`, `⌘K`/`Ctrl+K`)
 *   - 32px (`h-8`) rounded-full pill rows (`px-3`, `gap-2.5`, 15px icons) with inverted `TeamUnreadBadge`
 *   - Collapsible `NavGroup` headers (24px `h-6`, persisted `team.nav.closedGroups.v1`, shows active page pill when collapsed)
 *   - Pinned section (`TeamPinnedNav`) directly below primary group (`inbox`/`my-issues`/`chat`) with count badge
 */
import { platform, Scroll, signal, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Icon, type IconName } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeIssueId,
  activeSpace,
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
  teamInbox,
} from "../../state/appStore";
import { openCommandPalette } from "../../state/commandPaletteStore";
import { openCreateIssueDialog } from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { chatUnreadBySpace } from "../../state/teamP2/chatP2Store";
import { guestSpacePreview } from "../../state/teamP2Store";
import { loadProjectResourcesAction, requestedSavedViewId } from "../../state/teamP1Store";
import { openTeamPage } from "../../state/teamPlaces";
import { pinnedTeamItems, teamChats } from "../../state/teamStore";
import { noteChatsRead, openProjectDetailAction, projectFilesPageOpen, selectedProjectDetailId } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import { markAllChatsRead } from "../../transport/teamP2/chatApi";
import type { TeamNavPage, TeamPinRecord } from "../../transport/types";
import { TeamUnreadBadge } from "./TeamNavBits";
import { TeamPinnedNav } from "./TeamPinnedNav";
import {
  isTeamNavGroupClosed,
  TEAM_NAV_GROUP_HEADER_HEIGHT,
  TEAM_NAV_ICON_SIZE,
  TEAM_NAV_ROW_GAP,
  TEAM_NAV_ROW_HEIGHT,
  TEAM_NAV_ROW_PX,
  TEAM_NAV_SECTION_GAP,
  toggleTeamNavGroup,
} from "./teamShellModel";

const TOP_NAV: ReadonlyArray<{ page: TeamNavPage; icon: IconName }> = [
  { page: "inbox", icon: "inbox" },
  { page: "my-issues", icon: "circle-user" },
  { page: "chat", icon: "message-square" },
];

const WORK_NAV: ReadonlyArray<{ page: TeamNavPage; icon: IconName }> = [
  { page: "goals", icon: "target" },
  { page: "issues", icon: "list-todo" },
  { page: "projects", icon: "folder-kanban" },
  { page: "autopilots", icon: "zap" },
];

const AI_TEAM_NAV: ReadonlyArray<{ page: TeamNavPage; icon: IconName }> = [
  { page: "employees", icon: "bot" },
  { page: "squads", icon: "users" },
  { page: "skills", icon: "book-open-text" },
];

/** Upstream `TeamLayout.tsx:121-124`: only `usage` lives in footer; Space Settings & Templates open via Search/Command Palette or Space Settings tabs. */
const FOOTER_NAV: ReadonlyArray<{ page: TeamNavPage; icon: IconName }> = [
  { page: "usage", icon: "bar-chart-3" },
];

function NavGroup(props: {
  groupKey: string;
  label: string;
  current?: string;
  count?: number;
  children: JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;
  const hovered = signal(false);
  const closed = () => isTeamNavGroupClosed(props.groupKey);
  const marked = () => closed() && Boolean(props.current);
  const countable = () => props.count !== undefined;

  return (
    <View style={{ gap: SPACE["1"] }}>
      <Button
        testID={`team-nav-group-${props.groupKey}`}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onPress={() => void toggleTeamNavGroup(props.groupKey)}
        hoverStyle={
          marked() || !countable()
            ? undefined
            : { backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }
        }
        style={{
          height: TEAM_NAV_GROUP_HEADER_HEIGHT,
          paddingHorizontal: TEAM_NAV_ROW_PX,
          borderRadius: RADIUS.full,
          borderWidth: marked() ? 1 : 0,
          borderColor: themeColor("sidebar-item-active-border", tokens().borderDefault),
          backgroundColor: marked()
            ? withWallpaperGlass(themeColor("sidebar-item-active", tokens().sidebarItemActive))
            : "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
        }}
      >
        <Text
          style={{
            fontSize: FONT.sm,
            fontWeight: WEIGHT.medium,
            color: marked()
              ? themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg)
              : hovered()
                ? themeColor("sidebar-nav-text", tokens().textPrimary)
                : themeColor("sidebar-list-muted", tokens().textTertiary),
          }}
        >
          {props.label}
        </Text>
        <View style={{ opacity: hovered() || closed() ? 1 : 0 }}>
          <Icon
            name={closed() ? "chevron-right" : "chevron-down"}
            size={13}
            strokeWidth={2}
            color={
              marked()
                ? themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg)
                : themeColor("sidebar-list-muted", tokens().textTertiary)
            }
          />
        </View>
        <View style={{ flex: 1, minWidth: 0 }} />
        <If when={marked()}>
          <Text
            style={{
              maxWidth: 110,
              fontSize: FONT.xs,
              fontWeight: WEIGHT.normal,
              color: themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.current ?? ""}
          </Text>
        </If>
        <If when={!marked() && props.count !== undefined}>
          <Text
            style={{
              fontSize: FONT.xs,
              opacity: hovered() ? 1 : 0,
              color: themeColor("sidebar-list-muted", tokens().textTertiary),
            }}
          >
            {String(props.count ?? 0)}
          </Text>
        </If>
      </Button>
      <If when={!closed()}>
        <View style={{ gap: SPACE["0.5"] }}>{props.children}</View>
      </If>
    </View>
  );
}

/** Team mode left sidebar navigation inside SidebarShell, aligned with upstream TeamLayout.tsx. */
export function TeamSidebarContent() {
  const tokens = () => activeTheme().tokens;
  const isMac = () => platform.os === "macos";
  const unreadInboxCount = () => teamInbox().filter((item) => item.unread).length;
  const unreadChatCount = () => teamChats().reduce((sum, c) => sum + Math.max(0, Number(c.unread_count ?? 0)), 0);
  const isGuestSpace = () => activeSpace()?.role === "guest";

  const activeIn = (items: ReadonlyArray<{ page: TeamNavPage; icon: IconName }>): string | undefined => {
    const hit = items.find((i) => i.page === activeTeamNav());
    return hit ? tr(`team.nav.${hit.page}`) : undefined;
  };

  const activePinLabel = (): string | undefined => {
    const nav = activeTeamNav();
    if (nav === "projects") {
      const pid = selectedProjectDetailId();
      const pin = pinnedTeamItems().find((p) => p.item_type === "project" && p.id === pid);
      return pin ? pin.title || pin.identifier : undefined;
    }
    if (nav !== "issues" && nav !== "my-issues" && nav !== "inbox") return undefined;
    const pin = pinnedTeamItems().find((p) => p.id === activeIssueId());
    return pin ? pin.title || pin.identifier : undefined;
  };

  function handleSelectPin(pin: TeamPinRecord): void {
    if (pin.item_type === "project") {
      projectFilesPageOpen.set(false);
      selectedProjectDetailId.set(pin.id);
      activeTeamNav.set("projects");
      void openProjectDetailAction(connectionMode(), credentials(), pin.id, refreshCurrentCredentials);
      void loadProjectResourcesAction(connectionMode(), credentials(), pin.id, refreshCurrentCredentials);
      return;
    }
    if (pin.item_type === "view") {
      activeIssueId.set("");
      requestedSavedViewId.set(pin.id);
      activeTeamNav.set(pin.view_scope === "my" ? "my-issues" : "issues");
      return;
    }
    void openIssue(pin.id);
    activeTeamNav.set("issues");
  }

  let marking = false;
  async function markChatsRead(): Promise<void> {
    const spaceId = activeSpaceId();
    const creds = credentials();
    if (marking || !spaceId) return;
    marking = true;
    try {
      noteChatsRead(connectionMode() === "real" && creds ? await markAllChatsRead(creds, spaceId, refreshCurrentCredentials) : teamChats().map((chat) => chat.id));
      chatUnreadBySpace.set({ ...chatUnreadBySpace(), [spaceId]: 0 });
    } catch (err) {
      reportSilentError("team.chats.readAll", err);
      showToast({ title: tr("teamChat.readAllFailed"), tone: "error" });
    } finally {
      marking = false;
    }
  }
  const popupChatsMenu = (position?: { x: number; y: number }): void =>
    void Menu.popup([{ label: tr("teamChat.readAll"), onSelect: () => void markChatsRead() }], position).catch((err) => reportSilentError("team.chats.menu", err));

  function renderNavList(items: ReadonlyArray<{ page: TeamNavPage; icon: IconName }>) {
    return (
      <Each of={items} key={(item) => item.page}>
        {(item) => {
          const isActive = () => activeTeamNav() === item().page;
          const badgeCount = () => {
            if (item().page === "inbox") return unreadInboxCount();
            if (item().page === "chat") return unreadChatCount();
            return 0;
          };
          return (
            <Button
              testID={`team-nav-${item().page}`}
              onPress={() => {
                openTeamPage(item().page);
              }}
              onContextMenu={({ pagePosition }) => item().page === "chat" && unreadChatCount() > 0 && popupChatsMenu(pagePosition)}
              hoverStyle={
                isActive()
                  ? undefined
                  : { backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }
              }
              style={{
                height: TEAM_NAV_ROW_HEIGHT,
                paddingHorizontal: TEAM_NAV_ROW_PX,
                borderRadius: RADIUS.full,
                borderWidth: isActive() ? 1 : 0,
                borderColor: themeColor("sidebar-item-active-border", tokens().borderDefault),
                backgroundColor: isActive()
                  ? withWallpaperGlass(themeColor("sidebar-item-active", tokens().sidebarItemActive))
                  : "transparent",
                flexDirection: "row",
                alignItems: "center",
                gap: TEAM_NAV_ROW_GAP,
              }}
            >
              <Icon
                name={item().icon}
                size={TEAM_NAV_ICON_SIZE}
                color={
                  isActive()
                    ? themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg)
                    : themeColor("sidebar-nav-text", tokens().textSecondary)
                }
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT.sm,
                  fontWeight: isActive() ? WEIGHT.medium : WEIGHT.normal,
                  color: isActive()
                    ? themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg)
                    : themeColor("sidebar-nav-text", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {tr(`team.nav.${item().page}`)}
              </Text>
              <TeamUnreadBadge count={badgeCount()} inverted={isActive()} />
            </Button>
          );
        }}
      </Each>
    );
  }

  return (
    <View testID="team-left-sidebar" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <If when={isGuestSpace()}>
        <View
          testID="team-guest-sidebar"
          style={{ flex: 1, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], gap: SPACE["2.5"] }}
        >
          <View
            style={{
              padding: SPACE["2.5"],
              borderRadius: RADIUS.lg,
              backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderSubtle),
              gap: SPACE["1"],
            }}
          >
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
              {tr("team.guest.portalTitle")}
            </Text>
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {`${tr("team.guest.projects")}: ${guestSpacePreview()?.projects.length ?? 0}`}
            </Text>
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {`${tr("team.guest.issues")}: ${guestSpacePreview()?.issues.length ?? 0}`}
            </Text>
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {`${tr("team.guest.notices")}: ${guestSpacePreview()?.notices.length ?? 0}`}
            </Text>
          </View>
        </View>
      </If>

      <If when={!isGuestSpace()}>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          {/* Upstream TeamLayout.tsx:454-474: New Issue first, Search second, aligned with Solo sidebar action rows */}
          <View style={{ paddingHorizontal: SPACE["3"], paddingTop: SPACE["1"], paddingBottom: SPACE["0.5"], gap: SPACE["0.5"] }}>
            <Button
              testID="team-sidebar-new-issue-btn"
              onPress={() => {
                if (activeSpace()?.role === "guest") return;
                openCreateIssueDialog();
              }}
              hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
              style={{
                height: TEAM_NAV_ROW_HEIGHT,
                paddingHorizontal: TEAM_NAV_ROW_PX,
                borderRadius: RADIUS.full,
                flexDirection: "row",
                alignItems: "center",
                gap: TEAM_NAV_ROW_GAP,
              }}
            >
              <Icon
                name="square-pen"
                size={TEAM_NAV_ICON_SIZE}
                color={themeColor("sidebar-nav-text", tokens().textSecondary)}
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT.sm,
                  fontWeight: WEIGHT.normal,
                  color: themeColor("sidebar-nav-text", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {tr("team.newIssue")}
              </Text>
              <View
                style={{
                  paddingHorizontal: SPACE["1.5"],
                  paddingVertical: 2,
                  borderRadius: RADIUS.DEFAULT,
                  backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["11"],
                    fontWeight: WEIGHT.normal,
                    color: themeColor("sidebar-list-muted", tokens().textTertiary),
                  }}
                >
                  C
                </Text>
              </View>
            </Button>

            <Button
              testID="team-search-btn"
              onPress={() => openCommandPalette()}
              hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
              style={{
                height: TEAM_NAV_ROW_HEIGHT,
                paddingHorizontal: TEAM_NAV_ROW_PX,
                borderRadius: RADIUS.full,
                flexDirection: "row",
                alignItems: "center",
                gap: TEAM_NAV_ROW_GAP,
              }}
            >
              <Icon
                name="search"
                size={TEAM_NAV_ICON_SIZE}
                color={themeColor("sidebar-nav-text", tokens().textSecondary)}
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT.sm,
                  fontWeight: WEIGHT.normal,
                  color: themeColor("sidebar-nav-text", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {tr("team.nav.searchTrigger")}
              </Text>
              <View
                style={{
                  paddingHorizontal: SPACE["1.5"],
                  paddingVertical: 2,
                  borderRadius: RADIUS.DEFAULT,
                  backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["11"],
                    fontWeight: WEIGHT.normal,
                    color: themeColor("sidebar-list-muted", tokens().textTertiary),
                  }}
                >
                  {isMac() ? "⌘K" : "Ctrl+K"}
                </Text>
              </View>
            </Button>
          </View>

          <Scroll
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{
              paddingHorizontal: SPACE["3"],
              paddingBottom: SPACE["2"],
              gap: TEAM_NAV_SECTION_GAP,
            }}
          >
            <View style={{ gap: SPACE["0.5"] }}>{renderNavList(TOP_NAV)}</View>

            {/* Upstream TeamLayout.tsx:491-501: Pinned sits right beneath primary group */}
            <If when={pinnedTeamItems().length > 0}>
              <NavGroup
                groupKey="pinned"
                label={tr("solo.pinned")}
                current={activePinLabel()}
                count={pinnedTeamItems().length}
              >
                <TeamPinnedNav
                  spaceId={activeSpaceId()}
                  pins={pinnedTeamItems()}
                  activeIssueId={activeIssueId()}
                  activeNavPage={activeTeamNav()}
                  mode={connectionMode()}
                  creds={credentials()}
                  refreshToken={refreshCurrentCredentials}
                  onSelectPin={handleSelectPin}
                  onPinsChange={(next) => pinnedTeamItems.set(next)}
                />
              </NavGroup>
            </If>

            <NavGroup groupKey="work" label={tr("team.group.work")} current={activeIn(WORK_NAV)}>
              <View style={{ gap: SPACE["0.5"] }}>{renderNavList(WORK_NAV)}</View>
            </NavGroup>

            <NavGroup groupKey="aiTeam" label={tr("team.group.aiTeam")} current={activeIn(AI_TEAM_NAV)}>
              <View style={{ gap: SPACE["0.5"] }}>{renderNavList(AI_TEAM_NAV)}</View>
            </NavGroup>
          </Scroll>

          <View
            style={{
              paddingHorizontal: SPACE["3"],
              paddingTop: SPACE["2"],
              paddingBottom: 0,
              borderTopWidth: 1,
              borderColor: themeColor("sidebar-border", tokens().borderSubtle),
              gap: SPACE["0.5"],
            }}
          >
            {renderNavList(FOOTER_NAV)}
          </View>
        </View>
      </If>
    </View>
  );
}
