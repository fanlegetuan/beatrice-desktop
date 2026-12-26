/**
 * [INPUT]:  Execution mode, schedule/cron/webhook/interval/timezone, run-session mode, and bound-session props from `AutomationFormPanel.tsx`.
 * [OUTPUT]: `AutomationCheckboxBox` and `AutomationScheduleFields` (Sections 2–4 of the Create/Edit Automation modal).
 * [POS]:    `src/features/solo/`, extracted from `AutomationFormPanel.tsx` for modularity.
 */
import { Text, View, type Signal } from "nsh";
import { Button, Input, Select, type SelectItem } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, sessions } from "../../state/appStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, SoloSessionItem } from "../../transport/types";
import {
  describeTiming,
  IntervalFields,
  TimeZoneField,
  WebhookFields,
  type AutomationTiming,
} from "./AutomationTiming";

export type AutomationTriggerMode = "automatic" | "manually" | "webhook";
export type AutomationRunSessionMode = "fresh" | "persistent" | "bound";

const CRON_PRESETS: ReadonlyArray<{ label: string; cron: string }> = [
  { label: "每天 09:00", cron: "0 9 * * *" },
  { label: "工作日 09:00", cron: "0 9 * * 1-5" },
  { label: "每小时", cron: "0 * * * *" },
  { label: "每周一 09:00", cron: "0 9 * * 1" },
];

export function AutomationCheckboxBox(props: { checked: boolean }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        width: 14,
        height: 14,
        borderRadius: 3,
        borderWidth: 1.5,
        borderColor: props.checked
          ? themeColor("lightbox-cta-bg", tokens().accentBg)
          : themeColor("cmd-palette-item-meta", tokens().textTertiary),
        backgroundColor: props.checked
          ? themeColor("lightbox-cta-bg", tokens().accentBg)
          : "transparent",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If when={props.checked}>
        <Icon name="check" size={10} strokeWidth={2.8} color={themeColor("lightbox-cta-fg", tokens().accentFg)} />
      </If>
    </View>
  );
}

export function AutomationScheduleFields(props: {
  isSsh: () => boolean;
  isScript: () => boolean;
  formMode: () => "agent" | "script";
  onModeChange: (v: "agent" | "script") => void;
  triggerMode: () => AutomationTriggerMode;
  setTriggerMode: (v: AutomationTriggerMode) => void;
  cronEditorOpen: Signal<boolean>;
  formCron: () => string;
  onCronChange: (v: string) => void;
  timing: () => AutomationTiming;
  onTimingChange: (patch: Partial<AutomationTiming>) => void;
  runOnce: () => boolean;
  setRunOnce: (v: boolean) => void;
  hostRunning: () => boolean;
  onToggleHost: () => void;
  runSessionMode: () => AutomationRunSessionMode;
  setRunSessionMode: (v: AutomationRunSessionMode) => void;
  silentIfNoop: () => boolean;
  setSilentIfNoop: (v: boolean) => void;
  boundSessionId: () => string | null;
  setBoundSessionId: (v: string | null) => void;
  boundSessionObj: () => SoloSessionItem | null;
  boundSessionValid: () => boolean;
  boundSessionOptions: () => SelectItem[];
  onEngineChange: (v: AgentEngine) => void;
  onClearSelectedModel: () => void;
  onOpenBoundSession?: (sessionId: string) => void;
}) {
  const tokens = () => activeTheme().tokens;

  const segmentedTrackStyle = () => ({
    height: 34,
    flexShrink: 0,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 2,
    borderRadius: RADIUS.full,
    backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
    padding: 3,
  });

  const segmentItemStyle = (active: boolean) => ({
    height: 28,
    paddingHorizontal: 12,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: active
      ? themeColor("confirm-btn-secondary-border", tokens().borderDefault)
      : "transparent",
    backgroundColor: active
      ? themeColor("cmd-palette-bg", tokens().surfaceElevated)
      : "transparent",
    alignItems: "center" as const,
    justifyContent: "center" as const,
  });

  const segmentTextStyle = (active: boolean) => ({
    fontSize: FONT.xs,
    fontWeight: WEIGHT.medium,
    color: active
      ? themeColor("msg-assistant-text", tokens().textPrimary)
      : themeColor("cmd-palette-item-meta", tokens().textSecondary),
  });

  const labelStyle = () => ({
    fontSize: FONT.xs,
    lineHeight: 16,
    color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
  });

  return (
    <>
      {/* 2. Execution Mode (or SSH notice) */}
      <If when={props.isSsh()}>
        <View
          testID="auto-ssh-unsupported-notice"
          style={{
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
          }}
        >
          <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: themeColor("cmd-palette-item-meta", tokens().textSecondary) }}>
            {tr("automations.sshUnsupportedNotice")}
          </Text>
        </View>
      </If>

      <If when={!props.isSsh()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={labelStyle()}>{tr("auto.fieldExecutionMode")}</Text>
          <View style={segmentedTrackStyle()}>
            <Button
              testID="auto-new-mode-agent"
              onPress={() => props.onModeChange("agent")}
              style={segmentItemStyle(props.formMode() === "agent")}
            >
              <Text style={segmentTextStyle(props.formMode() === "agent")}>
                {tr("auto.modeAgent")}
              </Text>
            </Button>
            <Button
              testID="auto-new-mode-script"
              onPress={() => props.onModeChange("script")}
              style={segmentItemStyle(props.formMode() === "script")}
            >
              <Text style={segmentTextStyle(props.formMode() === "script")}>
                {tr("auto.modeScript")}
              </Text>
            </Button>
          </View>
        </View>
      </If>

      {/* 3. Schedule */}
      <View style={{ gap: SPACE["2"] }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Text style={labelStyle()}>{tr("auto.fieldSchedule")}</Text>
          <View style={segmentedTrackStyle()}>
            {/* The server receives them: without one there is nothing to connect to. */}
            {(connectionMode() === "real" || props.triggerMode() === "webhook"
              ? (["automatic", "manually", "webhook"] as const)
              : (["automatic", "manually"] as const)
            ).map((m) => (
              <Button
                testID={`auto-schedule-mode-${m}`}
                onPress={() => props.setTriggerMode(m)}
                style={segmentItemStyle(props.triggerMode() === m)}
              >
                <Text style={segmentTextStyle(props.triggerMode() === m)}>
                  {m === "automatic"
                    ? tr("auto.scheduleAuto")
                    : m === "manually"
                      ? tr("auto.scheduleManual")
                      : tr("auto.scheduleWebhook")}
                </Text>
              </Button>
            ))}
          </View>

          <If when={props.triggerMode() === "automatic"}>
            <Button
              testID="auto-cron-chip"
              onPress={() => props.cronEditorOpen.set(!props.cronEditorOpen())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: 12,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: props.cronEditorOpen()
                  ? themeColor("settings-source-meta", tokens().borderDefault)
                  : themeColor("cmd-palette-border", tokens().borderDefault),
                backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Icon name="timer" size={14} color={themeColor("settings-btn-secondary-text", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT["13"], color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
                {props.timing().intervalMs !== undefined
                  ? describeTiming(props.formCron(), props.timing())
                  : trVars("auto.cronChipPrefix", { schedule: describeTiming(props.formCron(), props.timing()) })}
              </Text>
              <Icon name="chevron-down" size={13} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
            </Button>

            <Button
              testID="auto-schedule-once-toggle"
              onPress={() => props.setRunOnce(!props.runOnce())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: 6,
                borderRadius: RADIUS.md,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <AutomationCheckboxBox checked={props.runOnce()} />
              <Text style={{ fontSize: FONT["13"], color: themeColor("settings-btn-secondary-text", tokens().textPrimary) }}>
                {tr("auto.scheduleOnce")}
              </Text>
            </Button>
          </If>
        </View>

        <If when={props.triggerMode() === "webhook"}>
          <WebhookFields timing={props.timing()} onChange={props.onTimingChange} />
        </If>
        <If when={props.triggerMode() === "automatic" && props.cronEditorOpen()}>
          <View style={{ paddingLeft: 36 }}>
            <IntervalFields timing={props.timing()} onChange={props.onTimingChange} />
          </View>
        </If>
        <If when={props.triggerMode() === "automatic" && props.cronEditorOpen() && props.timing().intervalMs === undefined}>
          <View style={{ paddingLeft: 36 }}>
            <TimeZoneField timing={props.timing()} onChange={props.onTimingChange} />
          </View>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              paddingLeft: 36,
            }}
          >
            <View
              style={{
                width: 148,
                height: 32,
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: themeColor("settings-input-border", tokens().borderDefault),
                backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                paddingHorizontal: 10,
                justifyContent: "center",
              }}
            >
              <Input
                autoCorrect={false}
                testID="auto-new-cron"
                value={props.formCron()}
                placeholder="0 9 * * *"
                onChange={({ value }) => props.onCronChange(value)}
                style={{
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  paddingHorizontal: 0,
                  paddingVertical: 0,
                  fontSize: FONT.xs,
                  color: themeColor("settings-input-text", tokens().textPrimary),
                }}
              />
            </View>
            <Each of={CRON_PRESETS} key={(p) => p.cron}>
              {(preset) => (
                <Button
                  onPress={() => props.onCronChange(preset().cron)}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    paddingHorizontal: 10,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor:
                      props.formCron().trim() === preset().cron
                        ? themeColor("confirm-btn-secondary-border", tokens().accentBg)
                        : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {preset().label}
                  </Text>
                </Button>
              )}
            </Each>
            <Button
              testID="auto-scheduler-host-toggle"
              onPress={props.onToggleHost}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 28,
                paddingHorizontal: 10,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: props.hostRunning()
                  ? tokens().success
                  : themeColor("border-default", tokens().borderDefault),
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Icon
                name="cpu"
                size={12}
                color={props.hostRunning() ? tokens().success : themeColor("text-secondary", tokens().textSecondary)}
              />
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                {props.hostRunning() ? tr("auto.hostActive") : tr("auto.hostStart")}
              </Text>
            </Button>
          </View>
        </If>
      </View>

      {/* 4. Run Session (Agent mode only) */}
      <If when={!props.isScript()}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: FONT["13"], color: themeColor("settings-btn-secondary-text", tokens().textPrimary) }}>
            {tr("auto.fieldRunSession")}
          </Text>
          <View style={segmentedTrackStyle()}>
            {(["fresh", "persistent", "bound"] as const).map((rm) => (
              <Button
                testID={`auto-run-mode-${rm}`}
                onPress={() => props.setRunSessionMode(rm)}
                style={segmentItemStyle(props.runSessionMode() === rm)}
              >
                <Text style={segmentTextStyle(props.runSessionMode() === rm)}>
                  {rm === "fresh"
                    ? tr("auto.runFresh")
                    : rm === "persistent"
                      ? tr("auto.runPersistent")
                      : tr("auto.runBound")}
                </Text>
              </Button>
            ))}
          </View>

          <Button
            testID="auto-silent-noop-toggle"
            onPress={() => props.setSilentIfNoop(!props.silentIfNoop())}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 34,
              paddingHorizontal: 6,
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <AutomationCheckboxBox checked={props.silentIfNoop()} />
            <Text style={{ fontSize: FONT["13"], color: themeColor("settings-btn-secondary-text", tokens().textPrimary) }}>
              {tr("auto.silentIfNoop")}
            </Text>
          </Button>

          <View
            tooltip={beatriceTooltip(tr("auto.silentIfNoopTip"), undefined, "top")}
            style={{
              width: 20,
              height: 20,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="info" size={13} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
          </View>
        </View>

        {/* B13: Existing session picker for `bound` mode */}
        <If when={props.runSessionMode() === "bound"}>
          <View
            testID="auto-bound-session-picker"
            style={{
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={labelStyle()}>{tr("auto.boundSessionLabel")}</Text>
              <If when={props.boundSessionValid() && Boolean(props.boundSessionId())}>
                <Button
                  testID="auto-bound-open-btn"
                  onPress={() => {
                    const id = props.boundSessionId();
                    if (id) props.onOpenBoundSession?.(id);
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, height: 24, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated) }}
                >
                  <Icon name="external-link" size={11} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("auto.boundOpenTask")}
                  </Text>
                </Button>
              </If>
            </View>
            <If
              when={props.boundSessionOptions().length > 0}
              else={
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("auto.boundEmptySessions")}
                </Text>
              }
            >
              <Select
                testID="auto-bound-session-select"
                items={props.boundSessionOptions()}
                value={props.boundSessionId() ?? ""}
                onChange={({ value }) => {
                  if (!value) return;
                  props.setBoundSessionId(value);
                  const picked = sessions().find((s) => s.id === value);
                  if (picked) {
                    props.onEngineChange(picked.engine);
                    props.onClearSelectedModel();
                  }
                }}
                offset={6}
                popupStyle={{
                  backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                  borderWidth: 1,
                  borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                  borderRadius: RADIUS.xl,
                  padding: 4,
                  boxShadow: themeShadow("menu"),
                }}
                itemStyle={{
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: RADIUS.md,
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
                trigger={
                  <View
                    style={{
                      height: 34,
                      paddingHorizontal: 12,
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("settings-input-border", tokens().borderDefault),
                      backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT["13"],
                        color: props.boundSessionId()
                          ? themeColor("text-primary", tokens().textPrimary)
                          : themeColor("text-tertiary", tokens().textTertiary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {props.boundSessionObj()
                        ? `${props.boundSessionObj()!.title} · ${props.boundSessionObj()!.engine === "codex" ? "Codex" : "Claude Code"}`
                        : props.boundSessionId()
                          ? `${props.boundSessionId()} (${tr("auto.boundUnavailable")})`
                          : tr("auto.boundSessionPlaceholder")}
                    </Text>
                    <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </View>
                }
              />
            </If>
            <If when={Boolean(props.boundSessionId()) && !props.boundSessionValid()}>
              <Text testID="auto-bound-unavailable-hint" style={{ fontSize: FONT["11"], color: tokens().destructive }}>
                {tr("auto.boundUnavailable")}
              </Text>
            </If>
          </View>
        </If>

        {/* B13: Bound session summary card for `persistent` mode */}
        <If when={props.runSessionMode() === "persistent" && Boolean(props.boundSessionId())}>
          <View
            testID="auto-persistent-bound-card"
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.boundSessionObj()?.title ?? props.boundSessionId() ?? ""}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <If when={props.boundSessionValid()}>
                <Button
                  testID="auto-persistent-open-btn"
                  onPress={() => {
                    const id = props.boundSessionId();
                    if (id) props.onOpenBoundSession?.(id);
                  }}
                  style={{ height: 24, paddingHorizontal: 8, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated), justifyContent: "center" }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("auto.boundOpenTask")}
                  </Text>
                </Button>
              </If>
              <Button
                testID="auto-persistent-unbind-btn"
                onPress={() => {
                  props.setBoundSessionId(null);
                  props.setRunSessionMode("fresh");
                }}
                style={{ height: 24, paddingHorizontal: 8, borderRadius: RADIUS.full, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault), justifyContent: "center" }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("auto.boundUnbind")}
                </Text>
              </Button>
            </View>
          </View>
        </If>
      </If>
    </>
  );
}
