/**
 * [INPUT]:  The bots digital employees of a Team space have in chat tools.
 * [OUTPUT]: The page "channels", by platform. Bots are connected on the page of a digital employee and can be cut off here.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `ChannelsSettings.tsx`.
 */
import { Text, View, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { loadSpaceChannelsAction, spaceChannelInstallations, spaceChannelsError, spaceChannelsLoading, teamChannelsConfig } from "../../../state/teamChannelsStore";
import { spaceEmployees } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { TEAM_CHANNEL_TYPES, type TeamChannelType } from "../../../transport/teamClient";
import { Card, FullDivider, Hint, Notice, PillButton, Section, paint } from "../../settings/SettingsKit";
import { ChannelMark, ConnectionChip, DingTalkBotGroups, DingTalkConnectionLabel, WeaverGroupsLine, confirmDisconnectChannel, connectionSummary } from "../ChannelParts";
import { TeamAvatarBadge } from "../TeamNavBits";
import { EmptyLine, canManage, spaceId } from "./parts";

export function ChannelsPage(): JSX.Element {
  const chosen = signal<TeamChannelType | null>(null);
  const types = (): readonly TeamChannelType[] => (teamChannelsConfig().types.length > 0 ? teamChannelsConfig().types.map((type) => type.type) : TEAM_CHANNEL_TYPES);
  const current = (): TeamChannelType => {
    const type = chosen();
    return type && types().includes(type) ? type : (types()[0] ?? "dingtalk");
  };
  const of = (type: string) => spaceChannelInstallations().filter((bot) => bot.channel_type === type);
  const load = () => void loadSpaceChannelsAction(connectionMode(), credentials(), spaceId(), refreshCurrentCredentials, { expectedSpaceContext: "settings" });
  effect(() => {
    spaceId();
    untracked(load);
  });
  const face = (id: string) => spaceEmployees().find((employee) => employee.id === id);
  return (
    <View testID="team-settings-channels-tab" style={{ gap: SPACE["6"] }}>
      <Hint size={FONT["13"]} text={tr("teamChannels.settingsIntro")} />
      <View role="tablist" testID="team-channels-platform-tabs" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
        <Each of={types()} key={(type) => type}>
          {(type) => {
            const on = () => current() === type();
            return (
              <Button
                testID={`team-channels-platform-${type()}`}
                role="tab"
                accessibilityState={{ selected: on() }}
                onPress={() => chosen.set(type())}
                hoverStyle={on() ? undefined : { backgroundColor: themeColor("settings-menu-bg-hover", activeTheme().tokens.surfaceHover) }}
                style={{
                  height: 32,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.md,
                  backgroundColor: on() ? themeColor("settings-menu-bg-selected", activeTheme().tokens.surfaceChip) : "transparent",
                }}
              >
                <Text style={{ fontSize: FONT["13"], fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>{tr(`teamChannels.platform.${type()}`)}</Text>
                <Hint text={String(of(type()).length)} color={paint.tertiary()} />
              </Button>
            );
          }}
        </Each>
      </View>
      <Section title={tr("teamChannels.connectedEmployees")}>
        <If when={spaceChannelsError()}>{(error) => <Notice testID="team-channels-error" text={error()} retry={tr("team.settings.retry")} onRetry={load} />}</If>
        <If when={!spaceChannelsError() || of(current()).length > 0}>
          <Card>
            <If when={of(current()).length === 0 && !spaceChannelsLoading()}>
              <EmptyLine testID="team-channels-empty" text={trVars("teamChannels.noneConnected", { platform: tr(`teamChannels.platform.${current()}`) })} />
            </If>
            <Each of={of(current())} key={(bot) => bot.id}>
              {(bot, index) => (
                <>
                  <If when={index() > 0}>
                    <FullDivider />
                  </If>
                  <View testID={`channel-installation-${bot().id}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
                    <ChannelMark type={bot().channel_type} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                        <TeamAvatarBadge name={face(bot().employee_id)?.display_name ?? bot().employee_id} avatar={face(bot().employee_id)?.avatar} kind="employee" size="sm" />
                        <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                          {face(bot().employee_id)?.display_name ?? bot().employee_id}
                        </Text>
                        <ConnectionChip connection={bot().connection} />
                      </View>
                      <If when={bot().channel_type === "dingtalk"}>
                        <DingTalkConnectionLabel inst={bot()} showLinkedIdentity={bot().can_manage} showPermissionHelp={bot().can_manage} />
                      </If>
                      <Hint text={connectionSummary(bot())} />
                      <If when={bot().channel_type === "dingtalk"}>
                        <DingTalkBotGroups inst={bot()} canForget={canManage()} showDescription={false} />
                      </If>
                      <WeaverGroupsLine inst={bot()} />
                    </View>
                    <If when={bot().can_manage}>
                      <PillButton testID={`channel-disconnect-${bot().id}`} size="sm" label={tr("teamChannels.disconnect")} onPress={() => void confirmDisconnectChannel(spaceId(), bot())} />
                    </If>
                  </View>
                </>
              )}
            </Each>
          </Card>
        </If>
      </Section>
    </View>
  );
}
