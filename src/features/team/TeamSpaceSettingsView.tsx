/**
 * [INPUT]:  The Team space whose settings are open and the page chosen for it.
 * [OUTPUT]: That page under its title, with where its settings are kept, what can be done there, and for members a notice
 *           that owners and admins change it.
 * [POS]:    `src/features/team/`. Upstream: `pages/settings/TeamSettingsSection.tsx`, `SettingsLayout.tsx`, `ReadOnlyNotice.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Icon, type IconName } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { teamChannelsConfig } from "../../state/teamChannelsStore";
import { loadSpaceSettingsP1Action } from "../../state/teamP1Store";
import { loadRealTeamSpaceSettings, spaceDetailError, spaceMembers, spaceSettingsTab, type TeamSpaceSettingsTab } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { Hint, Notice, PageTitle, paint } from "../settings/SettingsKit";
import { ADMIN_ONLY_TABS, canManageSpace, settingsTabScope, type SettingsScope } from "./spaceSettingsModel";
import { ChannelsPage } from "./space-settings/ChannelsPage";
import { CodePage } from "./space-settings/CodePage";
import { GeneralPage } from "./space-settings/GeneralPage";
import { LabelsPage } from "./space-settings/LabelsPage";
import { McpPage } from "./space-settings/McpPage";
import { MembersPage } from "./space-settings/MembersPage";
import { NotificationsPage } from "./space-settings/NotificationsPage";
import { PreferencesPage } from "./space-settings/PreferencesPage";
import { PropertiesPage } from "./space-settings/PropertiesPage";
import { QuickActionsPage } from "./space-settings/QuickActionsPage";
import { TemplatesPage } from "./space-settings/TemplatesPage";
import { WakeupsPage } from "./space-settings/WakeupsPage";
import { WorkflowsPage } from "./space-settings/WorkflowsPage";
import { PageActions, canManage, currentSpace } from "./space-settings/parts";

export const TEAM_SETTINGS_TAB_ICON: Record<TeamSpaceSettingsTab, IconName> = {
  general: "settings-2",
  members: "users",
  templates: "boxes",
  workflows: "workflow",
  wakeups: "alarm-clock",
  labels: "tag",
  properties: "sliders-horizontal",
  "quick-actions": "zap",
  preferences: "sliders",
  notifications: "bell",
  code: "git-branch",
  mcp: "server",
  channels: "messages-square",
};

const PAGES: Record<TeamSpaceSettingsTab, () => JSX.Element> = {
  general: GeneralPage,
  members: MembersPage,
  templates: TemplatesPage,
  workflows: WorkflowsPage,
  wakeups: WakeupsPage,
  labels: LabelsPage,
  properties: PropertiesPage,
  "quick-actions": QuickActionsPage,
  preferences: PreferencesPage,
  notifications: NotificationsPage,
  code: CodePage,
  mcp: McpPage,
  channels: ChannelsPage,
};

const SCOPE_ICON: Record<SettingsScope, IconName> = { account: "circle-user", device: "monitor", space: "building-2" };

/** Whether the page is kept with the account, on this device or for the whole space. */
function ScopeBadge(props: { scope: SettingsScope }): JSX.Element {
  return (
    <View
      testID={`team-settings-scope-${props.scope}`}
      style={{ height: 20, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.full, backgroundColor: paint.chip() }}
    >
      <Icon name={SCOPE_ICON[props.scope]} size={12} color={paint.secondary()} />
      <Text style={{ flexShrink: 1, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
        {trVars(`team.settings.scope.${props.scope}`, { name: currentSpace()?.name ?? "" })}
      </Text>
    </View>
  );
}

function ReadOnlyNotice(): JSX.Element {
  const names = () =>
    spaceMembers()
      .filter((member) => canManageSpace(member.role))
      .map((member) => member.display_name || member.username)
      .join(tr("team.settings.readOnly.separator"));
  return (
    <View
      testID="team-settings-readonly-notice"
      style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.chip() }}
    >
      <Icon name="lock" size={16} color={paint.secondary()} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("team.settings.readOnly.title")}</Text>
        <Hint size={FONT["13"]} text={names() ? trVars("team.settings.readOnly.contact", { names: names() }) : tr("team.settings.readOnly.description")} />
      </View>
    </View>
  );
}

export function TeamSpaceSettingsPanelContent(props: { onInaccessible?: (spaceId: string) => void }): JSX.Element {
  const failed = () => {
    const error = spaceDetailError();
    return error && error.spaceId === currentSpace()?.id && error.kind === "transient" ? error : null;
  };
  function retry(): void {
    const id = currentSpace()?.id;
    const creds = credentials();
    if (!id || connectionMode() !== "real" || !creds) return;
    void loadRealTeamSpaceSettings(creds, id, refreshCurrentCredentials, { expectedSpaceContext: "settings", onInaccessible: props.onInaccessible });
    void loadSpaceSettingsP1Action("real", creds, id, refreshCurrentCredentials, { expectedSpaceContext: "settings" });
  }
  return (
    <View testID="team-settings-panel-content" style={{ width: "100%", maxWidth: 920, gap: SPACE["5"] }}>
      <View testID="team-settings-page-header">
        <PageTitle title={tr(`team.settings.tab.${spaceSettingsTab()}`)}>
          <ScopeBadge scope={settingsTabScope(spaceSettingsTab())} />
          <PageActions />
        </PageTitle>
      </View>
      <If when={failed()}>
        {(error) => <Notice testID="team-settings-detail-error" text={`${tr("team.settings.loadFailed")} ${error().message}`} retry={tr("team.settings.retry")} onRetry={retry} />}
      </If>
      <If when={currentSpace() && !canManage() && ADMIN_ONLY_TABS.has(spaceSettingsTab())}>
        <ReadOnlyNotice />
      </If>
      <Each of={[spaceSettingsTab()].filter((tab) => tab !== "channels" || teamChannelsConfig().enabled)} key={(tab) => tab}>
        {(tab) => {
          const Page = PAGES[tab()];
          return <Page />;
        }}
      </Each>
    </View>
  );
}
