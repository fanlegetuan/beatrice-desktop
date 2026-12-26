/**
 * [INPUT]:  The pages of the settings and, when they were opened from a Team space, those of the space.
 * [OUTPUT]: The list of pages at the left. A lock marks pages of the space the user may only read.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsSidebarNav.tsx`, `TeamSettingsNav` in `TeamSettingsSection.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { openSettingsAt, openTeamSpaceSettings, settingsScope, settingsTab, type SettingsTabId } from "../../state/appStore";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { teamChannelsConfig } from "../../state/teamChannelsStore";
import { settingsAnchor, spaceSettingsTab } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import type { TeamSpaceItem } from "../../transport/types";
import { TeamAvatarBadge } from "../team/TeamNavBits";
import { TEAM_SETTINGS_TAB_ICON } from "../team/TeamSpaceSettingsView";
import { ADMIN_ONLY_TABS, canManageSpace, visibleTeamSettingsGroups } from "../team/spaceSettingsModel";
import { paint } from "./SettingsKit";
import { TAB_LABELS } from "./settingsSearchCatalog";

const PAGES: ReadonlyArray<{ id: SettingsTabId; icon: IconName }> = [
  { id: "general", icon: "settings-2" },
  { id: "appearance", icon: "palette" },
  { id: "personalization", icon: "sparkles" },
  { id: "providers", icon: "boxes" },
  { id: "usage", icon: "chart-column" },
  { id: "shortcuts", icon: "keyboard" },
  { id: "import", icon: "file-up" },
  { id: "remote-control", icon: "monitor-smartphone" },
  { id: "builtin-tools", icon: "wrench" },
  { id: "computer-use", icon: "monitor-cog" },
  { id: "help", icon: "help-circle" },
  { id: "about", icon: "info" },
];

function NavItem(props: { testID: string; icon: IconName; label: string; selected: boolean; locked?: boolean; onPress: () => void }): JSX.Element {
  const t = () => activeTheme().tokens;
  const color = () => (props.selected ? themeColor("sidebar-item-active-foreground", t().sidebarItemActiveFg) : themeColor("settings-menu-text", t().textPrimary));
  return (
    <Button
      testID={props.testID}
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      tooltip={props.locked ? beatriceTooltip(tr("team.settings.adminOnly")) : undefined}
      onPress={props.onPress}
      hoverStyle={props.selected ? undefined : { backgroundColor: themeColor("sidebar-item-hover", t().sidebarItemHover) }}
      style={{
        height: 36,
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: props.selected ? themeColor("sidebar-item-active-border", t().borderDefault) : "transparent",
        backgroundColor: props.selected ? withWallpaperGlass(themeColor("sidebar-item-active", t().sidebarItemActive)) : "transparent",
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2.5"],
      }}
    >
      <Icon name={props.icon} size={15} color={color()} />
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: FONT.sm,
          fontWeight: props.selected ? WEIGHT.medium : WEIGHT.normal,
          color: color(),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
      <If when={props.locked}>
        <View testID={props.testID.replace("-tab-", "-lock-")}>
          <Icon name="lock" size={12} color={paint.tertiary()} />
        </View>
      </If>
    </Button>
  );
}

function GroupLabel(props: { text: string; testID?: string; first?: boolean }): JSX.Element {
  return (
    <Text
      testID={props.testID}
      style={{
        paddingHorizontal: SPACE["3"],
        paddingTop: props.first ? 0 : SPACE["2.5"],
        paddingBottom: SPACE["1"],
        fontSize: FONT.xs,
        fontWeight: WEIGHT.medium,
        color: paint.tertiary(),
      }}
    >
      {props.text}
    </Text>
  );
}

export function SettingsNav(props: { space: TeamSpaceItem | null }): JSX.Element {
  const inTeam = () => settingsScope() === "team";
  return (
    <>
      <View role="tablist" accessibilityLabel={tr("settings.title")} style={{ gap: 2 }}>
        <If when={props.space}>
          <GroupLabel first testID="settings-group-app-label" text={tr("settings.groups.app")} />
        </If>
        <Each of={PAGES} key={(page) => page.id}>
          {(page) => (
            <NavItem
              testID={`settings-tab-${page().id}`}
              icon={page().icon}
              label={tr(TAB_LABELS[page().id])}
              selected={!inTeam() && settingsTab() === page().id}
              onPress={() => {
                highlightedSettingsSection.set(null);
                openSettingsAt(page().id, { preserveSpaceContext: true });
              }}
            />
          )}
        </Each>
      </View>
      <If when={props.space}>
        {(space) => (
          <View testID="settings-team-space-nav" style={{ marginTop: SPACE["3"], paddingTop: SPACE["3"], borderTopWidth: 1, borderColor: paint.border(), gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingBottom: SPACE["1"] }}>
              <TeamAvatarBadge size="sm" kind="space" name={space().name} avatar={space().icon} />
              <Text
                testID="settings-team-space-name"
                style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}
              >
                {space().name}
              </Text>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{tr("team.settings.groups.workspace")}</Text>
            </View>
            <Each of={visibleTeamSettingsGroups(teamChannelsConfig().enabled)} key={(group) => group.id}>
              {(group) => (
                <View style={{ gap: 2 }}>
                  <If when={group().id !== "workspace"}>
                    <GroupLabel text={tr(`team.settings.groups.${group().id}`)} />
                  </If>
                  <Each of={group().tabs} key={(tab) => tab}>
                    {(tab) => (
                      <NavItem
                        testID={`settings-team-tab-${tab()}`}
                        icon={TEAM_SETTINGS_TAB_ICON[tab()]}
                        label={tr(`team.settings.tab.${tab()}`)}
                        selected={inTeam() && spaceSettingsTab() === tab()}
                        locked={!canManageSpace(space().role) && ADMIN_ONLY_TABS.has(tab())}
                        onPress={() => {
                          settingsAnchor.set(null);
                          openTeamSpaceSettings(space().id, tab());
                        }}
                      />
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        )}
      </If>
    </>
  );
}
