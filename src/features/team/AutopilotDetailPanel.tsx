/**
 * [INPUT]:  `autopilot`, `canWrite`, `cardStyle`, `onClose`, `onEdit`, `autopilotRunsById`,
 *           trigger CRUD / rotate-webhook-token / set-signing-secret actions, and `fetchAutopilotRunDetail`.
 * [OUTPUT]: Full Team Autopilot Detail panel (`B4`) with Runbook preview, multi-trigger & webhook URL/HMAC/filter
 *           management, rule versions audit log, run history with clickable issue jump & delivery detail inspection.
 * [POS]:    Mounted inside `TeamAutopilotsView.tsx` when an autopilot is selected (`src/features/team/AutopilotDetailPanel.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSwitch, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  triggerAutopilotInSpace,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  addAutopilotTriggerAction,
  autopilotRunsById,
  deleteAutopilotTriggerAction,
  knownAutopilotWebhookUrls,
  replayAutopilotRunAction,
  rotateAutopilotWebhookTokenAction,
  setAutopilotSigningSecretAction,
  updateAutopilotTriggerAction,
} from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { retryIssueRun } from "../../transport/team/issuesApi";
import type { TeamAutopilotItem, TeamAutopilotRun, TeamAutopilotTrigger } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { AutopilotDeliveryDialog } from "./AutopilotDeliveryDialog";
import { AutopilotRunsHistorySection } from "./AutopilotRunsHistorySection";
import { AutopilotScheduleEditor } from "./AutopilotScheduleEditor";
import { formatHumanCron, formatTeamTimestamp } from "./orgPagesModel";
import { messageOf } from "../../utils/errors";

export function AutopilotDetailPanel(props: {
  autopilot: () => TeamAutopilotItem;
  canWrite: () => boolean;
  cardStyle: () => Record<string, unknown>;
  onClose: () => void;
  onEdit: (ap: TeamAutopilotItem, focus?: "project") => void;
}) {
  const tokens = () => activeTheme().tokens;
  const ap = () => props.autopilot();
  const runs = () => autopilotRunsById()[ap().id] ?? [];
  const triggers = (): TeamAutopilotTrigger[] => {
    const list = ap().triggers;
    if (list && list.length > 0) return list;
    if (ap().schedule) {
      return [
        {
          id: `tapt-fallback-${ap().id}`,
          kind: "schedule",
          enabled: true,
          cron_expression: ap().schedule,
          timezone: ap().timezone ?? "Asia/Shanghai",
        },
      ];
    }
    return [];
  };
  const versions = () => ap().rule_versions ?? [];

  const secretEditTriggerId = signal<string | null>(null);
  const secretDraft = signal("");
  const filterEditTriggerId = signal<string | null>(null);
  const filterEventDraft = signal("");
  const filterActionsDraft = signal("");
  const scheduleEditTriggerId = signal<string | null>(null);
  const scheduleCronDraft = signal("0 9 * * *");
  const scheduleTzDraft = signal("Asia/Shanghai");
  const deliveryModalRun = signal<TeamAutopilotRun | null>(null);
  const busy = signal(false);

  async function handleCopyUrl(url: string): Promise<void> {
    const res = await copyTextToClipboard(url);
    showToast({
      title: res.ok ? tr("team.ap.webhookSecret.copied") : tr("team.settings.shareLinks.copyFailed"),
      tone: res.ok ? "success" : "error",
    });
  }

  async function handleRotateWebhook(trig: TeamAutopilotTrigger): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("team.ap.detail.rotateUrl"),
      description: tr("team.ap.detail.rotateConfirm"),
      destructive: true,
    });
    if (!ok) return;
    busy.set(true);
    try {
      await rotateAutopilotWebhookTokenAction({
        mode: connectionMode(),
        creds: credentials(),
        autopilotId: ap().id,
        triggerId: trig.id,
        refreshToken: refreshCurrentCredentials,
      });
      showToast({ title: tr("team.ap.detail.rotated"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleSaveSecret(trigId: string, secretValue: string): Promise<void> {
    const trimmed = secretValue.trim();
    if (trimmed && (trimmed.length < 16 || trimmed.length > 256)) {
      showToast({ title: tr("team.ap.detail.secretTooShort"), tone: "error" });
      return;
    }
    busy.set(true);
    try {
      await setAutopilotSigningSecretAction({
        mode: connectionMode(),
        creds: credentials(),
        autopilotId: ap().id,
        triggerId: trigId,
        signingSecret: trimmed,
        refreshToken: refreshCurrentCredentials,
      });
      secretEditTriggerId.set(null);
      secretDraft.set("");
      showToast({ title: tr("team.ap.detail.secretSaved"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleSaveFilters(trigId: string): Promise<void> {
    const ev = filterEventDraft().trim();
    const actions = filterActionsDraft()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const filters = ev ? [{ event: ev, ...(actions.length > 0 ? { actions } : {}) }] : [];
    busy.set(true);
    try {
      await updateAutopilotTriggerAction({
        mode: connectionMode(),
        creds: credentials(),
        autopilotId: ap().id,
        triggerId: trigId,
        patch: { event_filters: filters },
        refreshToken: refreshCurrentCredentials,
      });
      filterEditTriggerId.set(null);
      showToast({ title: tr("team.ap.dialog.save"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleSaveSchedule(trigId: string): Promise<void> {
    const cron = scheduleCronDraft().trim();
    if (!cron) return;
    busy.set(true);
    try {
      await updateAutopilotTriggerAction({
        mode: connectionMode(),
        creds: credentials(),
        autopilotId: ap().id,
        triggerId: trigId,
        patch: { cron_expression: cron, timezone: scheduleTzDraft() },
        refreshToken: refreshCurrentCredentials,
      });
      scheduleEditTriggerId.set(null);
      showToast({ title: tr("team.ap.dialog.save"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleReplay(run: TeamAutopilotRun): Promise<void> {
    await replayAutopilotRunAction({
      mode: connectionMode(),
      creds: credentials(),
      autopilotId: ap().id,
      runId: run.id,
      refreshToken: refreshCurrentCredentials,
    }).catch((err) => {
      reportSilentError("team.autopilots.replayRun", err);
      showToast({ title: messageOf(err), tone: "error" });
    });
  }

  async function handleRetryFailedRun(run: TeamAutopilotRun): Promise<void> {
    if (!run.retry_run_id || connectionMode() !== "real" || !credentials()) return;
    busy.set(true);
    try {
      await retryIssueRun(credentials()!, run.retry_run_id, false, refreshCurrentCredentials);
      showToast({ title: tr("team.ap.run.retry"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  const webhookDisplayUrl = (trig: TeamAutopilotTrigger): string => {
    const cached = knownAutopilotWebhookUrls()[trig.id];
    if (cached) return cached;
    if (trig.webhook_url) return trig.webhook_url;
    const base = credentials()?.controlPlaneUrl?.replace(/\/+$/, "") || "";
    const suffix = trig.webhook_token_hint ? `awt_••••${trig.webhook_token_hint}` : "awt_••••";
    return `${base}/team/hooks/autopilots/${suffix}`;
  };

  return (
    <View testID="team-autopilot-detail-panel" style={{ ...props.cardStyle(), gap: SPACE["3"] }}>
      {/* Header */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"], flexWrap: "wrap" }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {ap().name}
          </Text>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {`${ap().employee_name} · ${tr(`team.org.ap.mode.${ap().execution_mode ?? "create_issue"}`)}`}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <If when={props.canWrite()}>
            <Button
              testID={`team-ap-detail-run-${ap().id}`}
              onPress={() =>
                void triggerAutopilotInSpace(ap().id).catch((err) =>
                  showToast({ title: messageOf(err), tone: "error" }),
                )
              }
              style={{
                paddingHorizontal: SPACE["2.5"],
                paddingVertical: 5,
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Icon name="play" size={11} color={themeColor("text-primary", tokens().textPrimary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.org.ap.triggerNow")}
              </Text>
            </Button>
            <Button
              testID={`team-ap-detail-edit-${ap().id}`}
              onPress={() => props.onEdit(ap())}
              style={{
                paddingHorizontal: SPACE["2.5"],
                paddingVertical: 5,
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.ap.detail.edit")}
              </Text>
            </Button>
          </If>
          <Button
            testID="team-ap-detail-close"
            onPress={() => props.onClose()}
            style={{ padding: 4, borderRadius: RADIUS.sm }}
          >
            <Icon name="x" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </View>
      </View>

      {/* Pause Reason Banner */}
      <If when={Boolean(ap().pause_reason)}>
        <View
          style={{
            padding: SPACE["2"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("warning-accent", tokens().warning),
            backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard),
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("warning-fg", tokens().warning) }}>
            {trVars("team.ap.detail.pauseReason", { reason: ap().pause_reason ?? "" })}
          </Text>
        </View>
      </If>

      {/* Runbook Preview */}
      <If when={Boolean(ap().description?.trim())}>
        <View
          style={{
            padding: SPACE["2.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderSubtle),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            gap: 4,
          }}
        >
          <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.ap.detail.runbook")}
          </Text>
          <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-primary", tokens().textPrimary) }}>
            {ap().description ?? ""}
          </Text>
        </View>
      </If>

      {/* Triggers Section */}
      <View testID="team-ap-detail-triggers" style={{ gap: SPACE["2"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {`${tr("team.ap.detail.triggers")} (${triggers().length})`}
          </Text>
          <If when={props.canWrite()}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Button
                testID="team-ap-detail-add-schedule"
                disabled={busy()}
                onPress={() =>
                  void addAutopilotTriggerAction({
                    mode: connectionMode(),
                    creds: credentials(),
                    autopilotId: ap().id,
                    input: { kind: "schedule", cron_expression: "0 9 * * *", timezone: "Asia/Shanghai" },
                    refreshToken: refreshCurrentCredentials,
                  }).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                }
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`+ ${tr("team.ap.dialog.addScheduleTrigger")}`}
                </Text>
              </Button>
              <Button
                testID="team-ap-detail-add-webhook"
                disabled={busy()}
                onPress={() =>
                  void addAutopilotTriggerAction({
                    mode: connectionMode(),
                    creds: credentials(),
                    autopilotId: ap().id,
                    input: { kind: "webhook" },
                    refreshToken: refreshCurrentCredentials,
                  }).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                }
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`+ ${tr("team.ap.dialog.addWebhookTrigger")}`}
                </Text>
              </Button>
            </View>
          </If>
        </View>

        <If
          when={triggers().length > 0}
          else={
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.ap.dialog.zeroTriggers")}
            </Text>
          }
        >
          <View style={{ gap: SPACE["1.5"] }}>
            <Each of={triggers()} key={(t) => t.id}>
              {(trig) => {
                const isWebhook = () => trig().kind === "webhook";
                const urlText = () => webhookDisplayUrl(trig());
                const canCopyLiveUrl = () => Boolean(knownAutopilotWebhookUrls()[trig().id] || trig().webhook_url);
                return (
                  <View
                    testID={`team-ap-detail-trigger-${trig().id}`}
                    style={{
                      padding: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      gap: SPACE["1.5"],
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                        <Icon
                          name={isWebhook() ? "webhook" : "clock"}
                          size={13}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {isWebhook()
                            ? tr("team.ap.dialog.triggerWebhook")
                            : formatHumanCron(trig().cron_expression || "", trig().timezone, { includeTimezone: true })}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <If when={!isWebhook() && props.canWrite()}>
                          <Button
                            testID={`team-ap-trig-edit-schedule-${trig().id}`}
                            onPress={() => {
                              if (scheduleEditTriggerId() === trig().id) {
                                scheduleEditTriggerId.set(null);
                              } else {
                                scheduleCronDraft.set(trig().cron_expression || "0 9 * * *");
                                scheduleTzDraft.set(trig().timezone || "Asia/Shanghai");
                                scheduleEditTriggerId.set(trig().id);
                              }
                            }}
                            style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                              {tr("team.ap.sched.editTrigger")}
                            </Text>
                          </Button>
                        </If>
                        <AppSwitch
                          testID={`team-ap-trig-switch-${trig().id}`}
                          accessibilityLabel={trig().id}
                          checked={trig().enabled !== false}
                          disabled={!props.canWrite() || busy()}
                          onChange={(checked) =>
                            void updateAutopilotTriggerAction({
                              mode: connectionMode(),
                              creds: credentials(),
                              autopilotId: ap().id,
                              triggerId: trig().id,
                              patch: { enabled: checked },
                              refreshToken: refreshCurrentCredentials,
                            }).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                          }
                        />
                        <If when={props.canWrite()}>
                          <Button
                            testID={`team-ap-trig-del-${trig().id}`}
                            accessibilityLabel={tr("team.org.projects.delete")}
                            onPress={() =>
                              void deleteAutopilotTriggerAction({
                                mode: connectionMode(),
                                creds: credentials(),
                                autopilotId: ap().id,
                                triggerId: trig().id,
                                refreshToken: refreshCurrentCredentials,
                              }).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                            }
                            style={{ padding: 4 }}
                          >
                            <Icon name="trash-2" size={12} color={themeColor("error-fg", tokens().destructive)} />
                          </Button>
                        </If>
                      </View>
                    </View>

                    <If when={!isWebhook() && scheduleEditTriggerId() === trig().id}>
                      <View style={{ gap: SPACE["2"], paddingTop: SPACE["1"] }}>
                        <AutopilotScheduleEditor
                          testID={`team-ap-schedule-${trig().id}`}
                          value={{ cron: scheduleCronDraft(), timezone: scheduleTzDraft() }}
                          onChange={(next) => {
                            scheduleCronDraft.set(next.cron);
                            scheduleTzDraft.set(next.timezone);
                          }}
                        />
                        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
                          <Button
                            onPress={() => scheduleEditTriggerId.set(null)}
                            style={{
                              height: 26,
                              paddingHorizontal: 8,
                              borderRadius: RADIUS.sm,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderDefault),
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("common.cancel")}
                            </Text>
                          </Button>
                          <Button
                            testID={`team-ap-trig-save-schedule-${trig().id}`}
                            disabled={busy()}
                            onPress={() => void handleSaveSchedule(trig().id)}
                            style={{
                              height: 26,
                              paddingHorizontal: 10,
                              borderRadius: RADIUS.sm,
                              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                              {tr("team.ap.dialog.save")}
                            </Text>
                          </Button>
                        </View>
                      </View>
                    </If>

                    <If when={isWebhook()}>
                      <View style={{ gap: SPACE["1.5"] }}>
                        {/* Webhook URL + Copy + Regenerate */}
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flexWrap: "wrap" }}>
                          <Text
                            style={{
                              flex: 1,
                              fontSize: FONT["11"],
                              color: themeColor("text-secondary", tokens().textSecondary),
                            }}
                          >
                            {`${tr("team.ap.detail.webhookUrl")}: ${urlText()}`}
                          </Text>
                          <If when={canCopyLiveUrl()}>
                            <Button
                              testID={`team-ap-trig-copy-${trig().id}`}
                              onPress={() => void handleCopyUrl(urlText())}
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 3,
                                borderRadius: RADIUS.sm,
                                borderWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderDefault),
                              }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {tr("team.ap.webhookSecret.copy")}
                              </Text>
                            </Button>
                          </If>
                          <If when={props.canWrite()}>
                            <Button
                              testID={`team-ap-trig-rotate-${trig().id}`}
                              disabled={busy()}
                              onPress={() => void handleRotateWebhook(trig())}
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 3,
                                borderRadius: RADIUS.sm,
                                borderWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderDefault),
                              }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {tr("team.ap.detail.rotateUrl")}
                              </Text>
                            </Button>
                          </If>
                        </View>

                        {/* Event Filters summary & inline edit */}
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"], flexWrap: "wrap" }}>
                          <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {`${tr("team.ap.detail.eventFilters")}: ${
                              (trig().event_filters?.length ?? 0) > 0
                                ? trig()
                                    .event_filters!.map(
                                      (f) => `${f.event}${f.actions?.length ? ` (${f.actions.join(",")})` : ""}`,
                                    )
                                    .join("; ")
                                : tr("team.ap.detail.allEvents")
                            }`}
                          </Text>
                          <If when={props.canWrite()}>
                            <Button
                              testID={`team-ap-trig-edit-filter-${trig().id}`}
                              onPress={() => {
                                if (filterEditTriggerId() === trig().id) {
                                  filterEditTriggerId.set(null);
                                } else {
                                  const f0 = trig().event_filters?.[0];
                                  filterEventDraft.set(f0?.event ?? "");
                                  filterActionsDraft.set(f0?.actions?.join(", ") ?? "");
                                  filterEditTriggerId.set(trig().id);
                                }
                              }}
                              style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                                {tr("team.ap.detail.eventFilters")}
                              </Text>
                            </Button>
                          </If>
                        </View>
                        <If when={filterEditTriggerId() === trig().id}>
                          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                            <View style={{ flex: 1 }}>
                              <Input
                                autoCorrect={false}
                                testID={`team-ap-trig-filter-event-${trig().id}`}
                                value={filterEventDraft()}
                                placeholder={tr("team.ap.dialog.webhookEventFilter")}
                                onChange={({ value }) => filterEventDraft.set(value)}
                                style={{
                                  height: 28,
                                  paddingHorizontal: 8,
                                  borderRadius: RADIUS.sm,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderDefault),
                                  fontSize: FONT["11"],
                                  color: themeColor("text-primary", tokens().textPrimary),
                                }}
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Input
                                autoCorrect={false}
                                testID={`team-ap-trig-filter-actions-${trig().id}`}
                                value={filterActionsDraft()}
                                placeholder={tr("team.ap.dialog.webhookActions")}
                                onChange={({ value }) => filterActionsDraft.set(value)}
                                style={{
                                  height: 28,
                                  paddingHorizontal: 8,
                                  borderRadius: RADIUS.sm,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderDefault),
                                  fontSize: FONT["11"],
                                  color: themeColor("text-primary", tokens().textPrimary),
                                }}
                              />
                            </View>
                            <Button
                              testID={`team-ap-trig-filter-save-${trig().id}`}
                              onPress={() => void handleSaveFilters(trig().id)}
                              style={{
                                height: 28,
                                paddingHorizontal: 8,
                                borderRadius: RADIUS.sm,
                                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                                justifyContent: "center",
                              }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                                {tr("team.ap.dialog.save")}
                              </Text>
                            </Button>
                          </View>
                        </If>

                        {/* HMAC Signing Secret */}
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"], flexWrap: "wrap" }}>
                          <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {`${tr("team.ap.detail.signingSecret")}: ${
                              trig().has_signing_secret
                                ? trVars("team.ap.detail.signingSecretSet", { hint: trig().signing_secret_hint ?? "••••" })
                                : tr("team.ap.detail.signingSecretNone")
                            }`}
                          </Text>
                          <If when={props.canWrite()}>
                            <View style={{ flexDirection: "row", gap: 6 }}>
                              <Button
                                testID={`team-ap-trig-secret-btn-${trig().id}`}
                                onPress={() => {
                                  secretEditTriggerId.set(secretEditTriggerId() === trig().id ? null : trig().id);
                                  secretDraft.set("");
                                }}
                                style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                              >
                                <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                                  {tr("team.ap.detail.updateSecret")}
                                </Text>
                              </Button>
                              <If when={Boolean(trig().has_signing_secret)}>
                                <Button
                                  testID={`team-ap-trig-secret-clear-${trig().id}`}
                                  onPress={() => void handleSaveSecret(trig().id, "")}
                                  style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                                >
                                  <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                                    {tr("team.ap.detail.clearSecret")}
                                  </Text>
                                </Button>
                              </If>
                            </View>
                          </If>
                        </View>
                        <If when={secretEditTriggerId() === trig().id}>
                          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                            <View style={{ flex: 1 }}>
                              <Input
                                autoCorrect={false}
                                testID={`team-ap-trig-secret-input-${trig().id}`}
                                value={secretDraft()}
                                placeholder={tr("team.ap.dialog.webhookSecret")}
                                onChange={({ value }) => secretDraft.set(value)}
                                style={{
                                  height: 28,
                                  paddingHorizontal: 8,
                                  borderRadius: RADIUS.sm,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderDefault),
                                  fontSize: FONT["11"],
                                  color: themeColor("text-primary", tokens().textPrimary),
                                }}
                              />
                            </View>
                            <Button
                              testID={`team-ap-trig-secret-save-${trig().id}`}
                              onPress={() => void handleSaveSecret(trig().id, secretDraft())}
                              style={{
                                height: 28,
                                paddingHorizontal: 8,
                                borderRadius: RADIUS.sm,
                                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                                justifyContent: "center",
                              }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                                {tr("team.ap.dialog.save")}
                              </Text>
                            </Button>
                          </View>
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Rule Versions */}
      <View testID="team-ap-detail-versions" style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
          {`${tr("team.ap.detail.versions")} (${versions().length})`}
        </Text>
        <If
          when={versions().length > 0}
          else={
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.ap.detail.noVersions")}
            </Text>
          }
        >
          <View style={{ gap: 4 }}>
            <Each of={versions().slice(0, 8)} key={(v) => v.id}>
              {(ver) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: SPACE["2"],
                    paddingVertical: 4,
                    borderBottomWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderSubtle),
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
                    {`${ver().actor_name} · ${trVars("team.ap.detail.changedFields", { fields: ver().changed.join(", ") || "-" })}`}
                  </Text>
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {formatTeamTimestamp(ver().created_at)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      <AutopilotRunsHistorySection
        autopilot={ap}
        runs={runs}
        canWrite={props.canWrite}
        busy={busy}
        onEdit={props.onEdit}
        onOpenDelivery={(run) => deliveryModalRun.set(run)}
        onRetryFailedRun={handleRetryFailedRun}
        onReplay={handleReplay}
      />

      <If when={Boolean(deliveryModalRun())}>
        <AutopilotDeliveryDialog
          autopilotId={ap().id}
          delivery={deliveryModalRun()!}
          canWrite={props.canWrite()}
          active={ap().status === "active"}
          onClose={() => deliveryModalRun.set(null)}
          onReplay={handleReplay}
        />
      </If>
    </View>
  );
}
