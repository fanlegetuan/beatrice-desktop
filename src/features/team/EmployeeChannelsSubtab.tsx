/**
 * [INPUT] `teamChannelsStore`, `ChannelParts`, `TeamDialogShell`, `TeamEmployeeDetail`
 * [OUTPUT] `EmployeeChannelsSubtab` — Employee Detail → 能力 → 集成 (ADR-0043) & `ConnectChannelDialog`
 * [POS] `src/features/team/` — mirrors upstream `EmployeeChannelsTab.tsx` & `ConnectChannelDialog` in `ChannelParts.tsx`
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, effect, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpaceId,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import {
  connectEmployeeChannelAction,
  employeeChannelsById,
  loadEmployeeChannelsAction,
  teamChannelsConfig,
} from "../../state/teamChannelsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamChannelTypeConfig } from "../../transport/teamClient";
import type { TeamEmployeeDetail } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { isEmployeeArchived } from "./employeesChatModel";
import { TeamDialogShell } from "./TeamDialogShell";
import {
  ChannelMark,
  ConnectionChip,
  DingTalkBotGroups,
  DingTalkConnectionLabel,
  WeaverGroupsLine,
  confirmDisconnectChannel,
  connectionSummary,
} from "./ChannelParts";

function mapChannelConnectError(err: unknown): { field?: string; message: string } {
  const rec = err && typeof err === "object" ? (err as { code?: string; data?: Record<string, unknown>; message?: string }) : null;
  const code = typeof rec?.code === "string" ? rec.code : "";
  const field = typeof rec?.data?.field === "string" ? rec.data.field : undefined;
  if (code === "team_channel_field_invalid" && field) {
    return { field, message: tr("teamChannels.fieldRequired") };
  }
  if (code === "team_channel_app_in_use" && field) {
    return { field, message: tr("teamChannels.appInUse") };
  }
  if (code === "team_channel_already_connected") {
    return { message: tr("teamChannels.alreadyConnected") };
  }
  if (code === "team_channel_credentials_invalid") {
    return { message: tr("teamChannels.credentialsInvalid") };
  }
  return {
    message: (err instanceof Error && err.message) || tr("teamChannels.connectFailed"),
  };
}

/** Upstream `EmployeeChannelsTab.tsx`: Employee Detail → 能力 → 集成. */
export function EmployeeChannelsSubtab(props: {
  employee: () => TeamEmployeeDetail;
  canManage: () => boolean;
}) {
  const tokens = () => activeTheme().tokens;
  const spaceId = () => activeSpaceId() || "";
  const archived = () => isEmployeeArchived(props.employee());
  const types = () => teamChannelsConfig().types;
  const installs = () => employeeChannelsById()[props.employee().id] ?? [];

  const connectingSpec = signal<TeamChannelTypeConfig | null>(null);
  const fieldValues = signal<Record<string, string>>({});
  const revealedFields = signal<Record<string, boolean>>({});
  const connectError = signal<{ field?: string; message: string } | null>(null);
  const connectBusy = signal(false);

  effect(() => {
    const empId = props.employee().id;
    const spId = spaceId();
    const enabled = teamChannelsConfig().enabled;
    const mode = connectionMode();
    const creds = credentials();
    if (!empId || !enabled) return;
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      void loadEmployeeChannelsAction(mode, creds, spId, empId, refreshCurrentCredentials);
    });
    return () => {
      alive = false;
    };
  });

  function openConnectDialog(spec: TeamChannelTypeConfig): void {
    fieldValues.set({});
    revealedFields.set({});
    connectError.set(null);
    connectingSpec.set(spec);
  }

  const formReady = () => {
    const spec = connectingSpec();
    if (!spec) return false;
    const vals = fieldValues();
    return spec.fields.every((f) => (vals[f.key] ?? "").trim().length >= f.min_len);
  };

  async function handleSubmitConnect(): Promise<void> {
    const spec = connectingSpec();
    if (!spec || !formReady() || connectBusy()) return;
    connectBusy.set(true);
    connectError.set(null);
    try {
      const vals = fieldValues();
      const payload: Record<string, string> = {};
      for (const f of spec.fields) {
        payload[f.key] = (vals[f.key] ?? "").trim();
      }
      await connectEmployeeChannelAction({
        mode: connectionMode(),
        creds: credentials(),
        spaceId: spaceId(),
        employeeId: props.employee().id,
        channelType: spec.type,
        config: payload,
        refreshToken: refreshCurrentCredentials,
      });
      connectingSpec.set(null);
    } catch (err) {
      connectError.set(mapChannelConnectError(err));
    } finally {
      connectBusy.set(false);
    }
  }

  return (
    <View testID="team-emp-view-integrations" style={{ gap: SPACE["3"] }}>
      <View style={{ gap: SPACE["1"] }}>
        <Text
          style={{
            fontSize: FONT.sm,
            fontWeight: WEIGHT.semibold,
            color: themeColor("settings-section-title", tokens().textPrimary),
          }}
        >
          {tr("team.emp.sub.integrations")}
        </Text>
        <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("teamChannels.employeeIntro")}
        </Text>
      </View>

      <View
        style={{
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
          backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceCard),
          overflow: "hidden",
        }}
      >
        <Each of={types()} key={(s) => s.type}>
          {(spec, idx) => {
            const inst = () => installs().find((i) => i.channel_type === spec().type) ?? null;
            return (
              <View
                testID={`channel-${spec().type}`}
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  gap: SPACE["3"],
                  paddingHorizontal: SPACE["4"],
                  paddingVertical: SPACE["3"],
                  borderTopWidth: idx() > 0 ? 1 : 0,
                  borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                }}
              >
                <ChannelMark type={spec().type} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        fontWeight: WEIGHT.medium,
                        color: themeColor("text-primary", tokens().textPrimary),
                      }}
                    >
                      {tr(`teamChannels.platform.${spec().type}`)}
                    </Text>
                    <If
                      when={inst()}
                      else={
                        <View
                          style={{
                            paddingHorizontal: SPACE["2"],
                            paddingVertical: 2,
                            borderRadius: RADIUS.full,
                            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                          }}
                        >
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {tr("teamChannels.notConnected")}
                          </Text>
                        </View>
                      }
                    >
                      {(activeInst) => <ConnectionChip connection={activeInst().connection} />}
                    </If>
                  </View>

                  <If when={inst()?.channel_type === "dingtalk"}>
                    <DingTalkConnectionLabel
                      inst={inst()!}
                      showLinkedIdentity={false}
                      showPermissionHelp={false}
                    />
                  </If>

                  <Text
                    style={{
                      marginTop: 2,
                      fontSize: FONT.xs,
                      lineHeight: 17,
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {inst()
                      ? connectionSummary(inst()!)
                      : tr(`teamChannels.connectHint.${spec().type}`)}
                  </Text>

                  <If when={inst()?.channel_type === "dingtalk"}>
                    <DingTalkBotGroups inst={inst()!} canForget={false} />
                  </If>
                  <If when={Boolean(inst())}>
                    <WeaverGroupsLine inst={inst()!} />
                  </If>
                </View>

                <If when={Boolean(inst() && inst()!.can_manage)}>
                  <Button
                    testID={`emp-channel-disconnect-${spec().type}`}
                    onPress={() => void confirmDisconnectChannel(spaceId(), inst()!)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceCard),
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("teamChannels.disconnect")}
                    </Text>
                  </Button>
                </If>

                <If when={!inst() && props.canManage() && !archived()}>
                  <Button
                    testID={`emp-channel-connect-${spec().type}`}
                    onPress={() => openConnectDialog(spec())}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceCard),
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("teamChannels.connect")}
                    </Text>
                  </Button>
                </If>
              </View>
            );
          }}
        </Each>
      </View>

      {/* Connect Channel Dialog (Upstream ConnectChannelDialog) */}
      <If when={connectingSpec()}>
        {(spec) => (
          <TeamDialogShell
            testID="connect-channel-dialog"
            escapeId="connect-channel-dialog"
            canDismiss={() => !connectBusy()}
            onClose={() => {
              if (!connectBusy()) connectingSpec.set(null);
            }}
            onSubmitShortcut={() => {
              if (formReady() && !connectBusy()) void handleSubmitConnect();
            }}
            cardStyle={() => ({
              width: 520,
              maxWidth: "100%",
              padding: SPACE["5"],
              gap: SPACE["4"],
            })}
          >
            <View style={{ gap: SPACE["4"] }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE["3"] }}>
                <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
                  <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {trVars("teamChannels.connectTitle", {
                      platform: tr(`teamChannels.platform.${spec().type}`),
                    })}
                  </Text>
                  <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr(`teamChannels.connectHint.${spec().type}`)}
                  </Text>
                </View>
                <Button
                  testID="connect-channel-close-btn"
                  disabled={connectBusy()}
                  onPress={() => connectingSpec.set(null)}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
                >
                  <Icon name="x" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              </View>

              <If when={Boolean(spec().callback_url)}>
                <View testID="channel-callback-url" style={{ gap: SPACE["1"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("teamChannels.callbackUrl")}
                  </Text>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                      paddingHorizontal: SPACE["2.5"],
                      paddingVertical: SPACE["2"],
                      borderRadius: RADIUS.md,
                      backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                    }}
                  >
                    <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {spec().callback_url}
                    </Text>
                    <Button
                      onPress={() => {
                        const url = spec().callback_url;
                        if (!url) return;
                        void copyTextToClipboard(url).then((ok) => {
                          if (ok) showToast({ title: tr("chat.messageActionBar.linkCopied"), tone: "info" });
                        });
                      }}
                      style={{ padding: SPACE["1"], borderRadius: RADIUS.sm }}
                    >
                      <Icon name="copy" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                    </Button>
                  </View>
                </View>
              </If>

              <Each of={spec().fields} key={(f) => f.key}>
                {(field) => {
                  const val = () => fieldValues()[field().key] ?? "";
                  const revealed = () => Boolean(revealedFields()[field().key]);
                  const errMsg = () =>
                    connectError()?.field === field().key ? connectError()!.message : "";
                  return (
                    <View style={{ gap: SPACE["1.5"] }}>
                      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr(`teamChannels.field.${field().key}`)}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <View style={{ flex: 1 }}>
                          <Input
                            autoCorrect={false}
                            testID={`connect-channel-field-${field().key}`}
                            value={val()}
                            masked={field().secret && !revealed()}
                            onChange={({ value }) => {
                              fieldValues.set({ ...fieldValues(), [field().key]: value });
                              connectError.set(null);
                            }}
                            style={{
                              height: 36,
                              paddingHorizontal: SPACE["3"],
                              borderRadius: RADIUS.lg,
                              borderWidth: 1,
                              borderColor: errMsg()
                                ? themeColor("error-fg", tokens().destructive)
                                : themeColor("settings-input-border", tokens().borderDefault),
                              backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                              fontSize: FONT["13"],
                              color: themeColor("settings-input-text", tokens().textPrimary),
                            }}
                          />
                        </View>
                        <If when={field().secret}>
                          <Button
                            testID={`connect-channel-reveal-${field().key}`}
                            accessibilityLabel={revealed() ? "Hide" : "Reveal"}
                            onPress={() =>
                              revealedFields.set({
                                ...revealedFields(),
                                [field().key]: !revealed(),
                              })
                            }
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: RADIUS.md,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Icon
                              name={revealed() ? "eye-off" : "eye"}
                              size={14}
                              color={themeColor("text-secondary", tokens().textSecondary)}
                            />
                          </Button>
                        </If>
                      </View>
                      <If when={Boolean(errMsg())}>
                        <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                          {errMsg()}
                        </Text>
                      </If>
                      <If when={!errMsg() && field().min_len > 1}>
                        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {trVars("teamChannels.minLength", { count: field().min_len })}
                        </Text>
                      </If>
                    </View>
                  );
                }}
              </Each>

              <If when={Boolean(connectError() && !connectError()?.field)}>
                <Text testID="connect-channel-error" style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                  {connectError()?.message ?? ""}
                </Text>
              </If>

              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["1"] }}>
                <Button
                  testID="connect-channel-cancel-btn"
                  disabled={connectBusy()}
                  onPress={() => connectingSpec.set(null)}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 34,
                    paddingHorizontal: SPACE["3.5"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("teamChannels.cancel")}
                  </Text>
                </Button>
                <Button
                  testID="connect-channel-submit-btn"
                  disabled={!formReady() || connectBusy()}
                  onPress={() => void handleSubmitConnect()}
                  style={{
                    height: 34,
                    paddingHorizontal: SPACE["4"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    opacity: !formReady() || connectBusy() ? 0.5 : 1,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {connectBusy() ? "…" : tr("teamChannels.connect")}
                  </Text>
                </Button>
              </View>
            </View>
          </TeamDialogShell>
        )}
      </If>
    </View>
  );
}
