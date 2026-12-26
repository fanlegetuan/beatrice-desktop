/**
 * [INPUT]:  The bots of digital employees in DingTalk, Weaver and Feishu.
 * [OUTPUT]: The parts that show one of them, and the question before it is disconnected.
 * [POS]:    `src/features/team/`; for the settings of a space and the page of a digital employee.
 *           Upstream: `channels/ChannelParts.tsx`, `channels/DingTalkParts.tsx`.
 */
import { Text, View, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { formatRelativeTime } from "../../components/chat/messageActionBarModel";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import {
  channelGroupsByInstallId,
  channelGroupsErrorByInstallId,
  channelGroupsLoadingByInstallId,
  disconnectChannelInstallationAction,
  forgetChannelGroupAction,
  inactiveGroupsByInstallId,
  loadChannelGroupsAction,
  loadInactiveChannelGroupsAction,
} from "../../state/teamChannelsStore";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import { TEAM_CHANNEL_MISSING_CHAT_MANAGE, type TeamChannelGroup, type TeamChannelInstallation } from "../../transport/teamClient";
import { Chip, Hint, IconTile, paint } from "../settings/SettingsKit";

const CHAT_MANAGE_PERMISSION = "qyapi_chat_manage";

export function ChannelMark(props: { type: string }): JSX.Element {
  return <IconTile icon={props.type === "weaver" ? "building-2" : "message-circle"} />;
}

export function ConnectionChip(props: { connection: TeamChannelInstallation["connection"] }): JSX.Element {
  const color = () => {
    const { state } = props.connection;
    return state === "connected" ? paint.success() : state === "connecting" ? paint.warning() : state === "error" ? paint.error() : paint.secondary();
  };
  return <Chip text={tr(`teamChannels.state.${props.connection.state}`)} color={color()} tip={props.connection.error || undefined} />;
}

export function connectionSummary(inst: TeamChannelInstallation): string {
  const day = new Date(inst.created_at ?? "");
  return [
    inst.config.app_key && `${inst.channel_type === "feishu" ? "App ID" : "AppKey"} ${inst.config.app_key}`,
    inst.bot_name,
    !Number.isNaN(day.getTime()) && trVars("teamChannels.connectedAt", { date: day.toLocaleDateString(currentLocale()) }),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function WeaverGroupsLine(props: { inst: TeamChannelInstallation }): JSX.Element {
  return (
    <If when={props.inst.channel_type === "weaver" && props.inst.groups.length > 0}>
      <Hint testID="weaver-groups" text={trVars("teamChannels.weaverGroups", { groups: props.inst.groups.map((group) => group.name || group.group_id).join(", ") })} />
    </If>
  );
}

export async function confirmDisconnectChannel(spaceId: string, installation: TeamChannelInstallation): Promise<boolean> {
  const ok = await requestConfirm({
    testID: "confirm-dialog",
    title: trVars("teamChannels.disconnectTitle", { platform: tr(`teamChannels.platform.${installation.channel_type}`) }),
    description: tr("teamChannels.disconnectDesc"),
    confirmLabel: tr("teamChannels.disconnect"),
    destructive: true,
  });
  if (!ok) return false;
  try {
    await disconnectChannelInstallationAction({ mode: connectionMode(), creds: credentials(), spaceId, installation, refreshToken: refreshCurrentCredentials });
    return true;
  } catch (err) {
    showToast({ title: err instanceof Error && err.message ? err.message : tr("teamChannels.disconnectFailed"), tone: "error" });
    return false;
  }
}

export function DingTalkConnectionLabel(props: {
  inst: TeamChannelInstallation;
  /** Only those who manage the bot see which accounts are linked. */
  showLinkedIdentity: boolean;
  showPermissionHelp: boolean;
}): JSX.Element {
  const linked = () => (props.showLinkedIdentity && props.inst.bound_user_ids.length > 0 ? trVars("teamChannels.dingtalk.identityLabel", { identity: props.inst.bound_user_ids.join(", ") }) : null);
  const help = `${tr("teamChannels.dingtalk.permissionPrefix")} ${CHAT_MANAGE_PERMISSION} ${tr("teamChannels.dingtalk.permissionSuffix")}`;
  return (
    <View testID="dingtalk-connection-label" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
      <View style={{ width: 6, height: 6, flexShrink: 0, borderRadius: 3, backgroundColor: paint.success() }} />
      <View tooltip={linked() ? beatriceTooltip(linked()!) : undefined} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Hint text={tr("teamChannels.dingtalk.botConnected")} />
        <Text style={{ flexShrink: 1, fontSize: FONT.xs, lineHeight: 17, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          {props.inst.bot_name || tr("teamChannels.dingtalk.botIdentityUnavailable")}
        </Text>
      </View>
      <If when={props.showPermissionHelp && props.inst.bot_identity_issue === TEAM_CHANNEL_MISSING_CHAT_MANAGE}>
        <View testID="dingtalk-permission-help" accessibilityLabel={help} tooltip={beatriceTooltip(help)}>
          <Icon name="info" size={14} color={paint.secondary()} />
        </View>
      </If>
    </View>
  );
}

function GroupRow(props: { group: TeamChannelGroup; canForget: boolean; onForget: () => void }): JSX.Element {
  const over = signal(false);
  const activity = () => {
    const at = Date.parse(props.group.last_active_at ?? "");
    if (Number.isNaN(at)) return null;
    const time = formatRelativeTime(at, Date.now(), (key, vars) => trVars(key, vars ?? {}));
    return `${trVars("teamChannels.dingtalk.groupLastActive", { time })} · ${trCount("teamChannels.dingtalk.groupMentions", props.group.mention_count)}`;
  };
  return (
    <View
      testID="dingtalk-group-item"
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ gap: 6, paddingVertical: SPACE["2.5"], borderTopWidth: 1, borderColor: paint.cardBorder() }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Text style={{ flexShrink: 1, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {props.group.title || tr("teamChannels.dingtalk.groupUntitled")}
          </Text>
          <If when={props.canForget}>
            <Button testID={`dingtalk-group-forget-${props.group.conversation_id}`} onPress={props.onForget} style={{ opacity: over() ? 1 : 0 }} focusStyle={{ opacity: 1 }}>
              <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.normal, color: paint.secondary() }}>{tr("teamChannels.dingtalk.groupForget")}</Text>
            </Button>
          </If>
        </View>
        <View
          accessibilityLabel={`${tr("teamChannels.dingtalk.conversationIdLabel")} ${props.group.conversation_id}`}
          tooltip={beatriceTooltip(tr("teamChannels.dingtalk.conversationIdLabel"))}
          style={{ maxWidth: "60%", flexShrink: 1 }}
        >
          <Hint mono text={props.group.conversation_id} color={paint.tertiary()} />
        </View>
      </View>
      <If when={activity()}>{(text) => <Hint testID="dingtalk-group-activity" text={text()} />}</If>
    </View>
  );
}

/** The groups where somebody called the bot; those silent for 90 days are folded. */
export function DingTalkBotGroups(props: { inst: TeamChannelInstallation; canForget: boolean; showDescription?: boolean }): JSX.Element {
  const { id } = props.inst;
  const open = signal(false);
  const page = () => channelGroupsByInstallId()[id];
  const loading = () => Boolean(channelGroupsLoadingByInstallId()[id]);
  const failed = () => Boolean(channelGroupsErrorByInstallId()[id]);
  const groups = () => page()?.groups ?? [];
  const silent = () => page()?.inactive_count ?? 0;
  const older = () => inactiveGroupsByInstallId()[id];
  const load = () => void loadChannelGroupsAction(connectionMode(), credentials(), id, refreshCurrentCredentials);
  const loadOlder = (fresh: boolean) => void loadInactiveChannelGroupsAction(connectionMode(), credentials(), id, fresh, refreshCurrentCredentials);
  effect(() =>
    untracked(() => {
      if (!page() && !loading()) load();
    }),
  );

  async function forget(group: TeamChannelGroup): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamChannels.dingtalk.groupForgetTitle"),
      description: tr("teamChannels.dingtalk.groupForgetDesc"),
      confirmLabel: tr("teamChannels.dingtalk.groupForgetConfirm"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await forgetChannelGroupAction({ mode: connectionMode(), creds: credentials(), installationId: id, conversationId: group.conversation_id, refreshToken: refreshCurrentCredentials });
      showToast({ title: tr("teamChannels.dingtalk.groupForgetSuccess"), tone: "success" });
    } catch (err) {
      showToast({ title: err instanceof Error && err.message ? err.message : tr("teamChannels.dingtalk.groupForgetFailed"), tone: "error" });
    }
  }
  const list = (rows: () => readonly TeamChannelGroup[]) => (
    <Each of={rows()} key={(group) => group.conversation_id}>
      {(group) => <GroupRow group={group()} canForget={props.canForget} onForget={() => void forget(group())} />}
    </Each>
  );
  const link = (testID: string, text: () => string, press: () => void) => (
    <Button testID={testID} onPress={press}>
      <Text style={{ fontSize: FONT.xs, lineHeight: 17, fontWeight: WEIGHT.normal, textDecorationLine: "underline", color: paint.primary() }}>{text()}</Text>
    </Button>
  );
  return (
    <View testID="dingtalk-bot-groups" style={{ gap: SPACE["2"], paddingTop: SPACE["3"], alignItems: "stretch" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamChannels.dingtalk.groupsTitle")}</Text>
        <Hint text={String(groups().length)} color={paint.tertiary()} />
      </View>
      <If when={props.showDescription !== false && groups().length > 0}>
        <Hint text={tr("teamChannels.dingtalk.groupsDescription")} />
      </If>
      <If
        when={!loading() && !failed()}
        else={
          <If when={loading()} else={<View style={{ flexDirection: "row", gap: SPACE["2"] }}>
            <Hint text={tr("teamChannels.dingtalk.groupsError")} color={paint.error()} />
            {link("dingtalk-groups-retry", () => tr("teamChannels.dingtalk.groupsRetry"), load)}
          </View>}>
            <Hint text={tr("teamChannels.dingtalk.groupsLoading")} />
          </If>
        }
      >
        <View>{list(groups)}</View>
        <If when={groups().length === 0}>
          <Hint text={tr(`teamChannels.dingtalk.${silent() > 0 ? "groupsNoRecent" : "groupsEmpty"}`)} />
        </If>
        <If when={silent() > 0}>
          <Button
            testID="dingtalk-groups-inactive"
            accessibilityState={{ expanded: open() }}
            onPress={() => {
              open.set(!open());
              if (open() && !older()?.groups.length) loadOlder(true);
            }}
            style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: SPACE["1"] }}
          >
            <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} color={paint.secondary()} />
            <Hint text={trVars("teamChannels.dingtalk.groupsInactive", { count: silent() })} />
          </Button>
          <If when={open()}>
            <View style={{ alignItems: "stretch" }}>
              {list(() => older()?.groups ?? [])}
              <If when={older()?.loading}>
                <Hint text={tr("teamChannels.dingtalk.groupsLoading")} />
              </If>
              <View style={{ flexDirection: "row" }}>
                <If when={older()?.error}>{link("dingtalk-inactive-retry", () => tr("teamChannels.dingtalk.groupsRetry"), () => loadOlder(!older()?.groups.length))}</If>
                <If when={!older()?.loading && !older()?.error && typeof older()?.nextOffset === "number"}>
                  {link("dingtalk-groups-more", () => tr("teamChannels.dingtalk.groupsLoadMore"), () => loadOlder(false))}
                </If>
              </View>
            </View>
          </If>
        </If>
      </If>
    </View>
  );
}
