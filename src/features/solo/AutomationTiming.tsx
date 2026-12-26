/**
 * [INPUT]:  When an automation is to run, as the form holds it (`AutomationTiming`).
 * [OUTPUT]: `IntervalFields` (calendar or so long after the last run), `TimeZoneField`, `WebhookFields` and the
 *           sentences that say it (`describeTiming`).
 * [POS]:    `src/features/solo/`, parts of `AutomationFormPanel.tsx`. Upstream: `ScheduleChips.tsx`, `ScheduleFormDialog.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { localTimeZone } from "../../protocol/timeZones";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloAutomationItem } from "../../transport/types";
import { pad2 } from "../../utils/values";

const NUM_RE = /^\d+$/;

/** Formats 5-field cron into Electron's `summarizeConfig` localized human summary. */
export function summarizeAutomationCron(expr: string): string {
  const trimmed = expr.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) return trimmed;
  const [mm, hh, dom, mon, dow] = parts;
  if (trimmed === "* * * * *") return tr("auto.detail.everyMinute");
  if (trimmed === "0 * * * *") return tr("auto.detail.hourly");
  const minMatch = /^\*\/(\d+) \* \* \* \*$/.exec(trimmed);
  if (minMatch) {
    const count = Number(minMatch[1]);
    return count <= 1 ? tr("auto.detail.everyMinute") : trVars("auto.detail.everyMinutes", { count });
  }
  const hourMatch = /^0 \*\/(\d+) \* \* \*$/.exec(trimmed);
  if (hourMatch) {
    return trVars("auto.detail.everyHours", { count: Number(hourMatch[1]) });
  }
  if (dom === "*" && mon === "*" && NUM_RE.test(mm) && NUM_RE.test(hh)) {
    const time = `${pad2(Number(hh))}:${pad2(Number(mm))}`;
    if (dow === "*") return trVars("auto.detail.daily", { time });
    if (dow === "1-5") return trVars("auto.detail.weekdays", { time });
    if (dow === "0,6" || dow === "6,0") return trVars("auto.detail.weekends", { time });
    if (/^[0-6]$/.test(dow)) {
      const weekdayKey = `auto.detail.weekday${dow}` as Parameters<typeof tr>[0];
      return trVars("auto.detail.weekly", { weekday: tr(weekdayKey), time });
    }
  }
  if (mon === "*" && dow === "*" && NUM_RE.test(mm) && NUM_RE.test(hh) && NUM_RE.test(dom)) {
    const time = `${pad2(Number(hh))}:${pad2(Number(mm))}`;
    return trVars("auto.detail.monthly", { day: Number(dom), time });
  }
  return trimmed;
}

export interface AutomationTiming {
  /** Set: so long after the last run has ended; the calendar expression rests then. */
  intervalMs?: number;
  timezone: string;
  webhookSource: "github" | "generic";
  /** As typed, with commas. */
  webhookEvents: string;
}

export const DEFAULT_TIMING: AutomationTiming = { timezone: "", webhookSource: "github", webhookEvents: "" };
const [MINUTE, HOUR] = [60_000, 3_600_000];

export function timingOf(item: SoloAutomationItem): AutomationTiming {
  return { intervalMs: item.intervalMs, timezone: item.timezone ?? "", webhookSource: item.webhook?.source ?? "github", webhookEvents: item.webhook?.events.join(", ") ?? "" };
}

export function describeInterval(ms: number): string {
  if (ms % HOUR === 0) return trVars("auto.detail.everyHours", { count: ms / HOUR });
  return trVars("auto.detail.everyMinutes", { count: Math.round((ms / MINUTE) * 10) / 10 });
}

/** The zone is only worth a word where it is not the one of this computer. */
export function describeTiming(cron: string, timing: Pick<AutomationTiming, "intervalMs"> & { timezone?: string }): string {
  if (timing.intervalMs !== undefined) return trVars("scheduler.chips.timingMode.intervalChip", { schedule: describeInterval(timing.intervalMs) });
  const elsewhere = timing.timezone && timing.timezone !== localTimeZone() ? ` (${timing.timezone})` : "";
  return `${summarizeAutomationCron(cron)}${elsewhere}`;
}

const tokens = () => activeTheme().tokens;

function Choice<T extends string>(props: { testID: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }): JSX.Element {
  return (
    <View style={{ height: 32, flexDirection: "row", alignItems: "center", gap: 2, padding: 2, borderRadius: RADIUS.full, backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip) }}>
      {props.options.map((option) => (
        <Button
          testID={`${props.testID}-${option.value}`}
          onPress={() => props.onChange(option.value)}
          style={{
            height: 28,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            justifyContent: "center",
            backgroundColor: props.value === option.value ? themeColor("surface-elevated", tokens().surfaceElevated) : "transparent",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: props.value === option.value ? themeColor("msg-assistant-text", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>{option.label}</Text>
        </Button>
      ))}
    </View>
  );
}

function Field(props: { testID: string; width?: number; value: string; placeholder?: string; onChange: (value: string) => void }): JSX.Element {
  return (
    <Input
      autoCorrect={false}
      testID={props.testID}
      value={props.value}
      placeholder={props.placeholder}
      onChange={({ value }) => props.onChange(value)}
      style={{
        ...(props.width ? { width: props.width } : { flex: 1, minWidth: 200 }),
        height: 32,
        paddingHorizontal: 10,
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: themeColor("settings-input-border", tokens().borderDefault),
        backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
        fontSize: FONT.xs,
        color: themeColor("settings-input-text", tokens().textPrimary),
      }}
    />
  );
}

const Note = (props: { text: string }): JSX.Element => (
  <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>{props.text}</Text>
);

export function IntervalFields(props: { timing: AutomationTiming; onChange: (patch: Partial<AutomationTiming>) => void }): JSX.Element {
  const interval = () => props.timing.intervalMs;
  /** Chosen, not read off the number: "60" on the way to "600" is still minutes. */
  const hours = signal(Boolean(props.timing.intervalMs) && props.timing.intervalMs! % HOUR === 0);
  const unit = () => (hours() ? HOUR : MINUTE);
  const setCount = (typed: string) => {
    const count = Number(typed.replace(/[^\d]/g, "").slice(0, 5));
    props.onChange({ intervalMs: count * unit() });
  };
  return (
    <View style={{ gap: SPACE["2"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <Choice
          testID="auto-timing"
          value={interval() === undefined ? "cron" : "interval"}
          options={[
            { value: "cron", label: tr("scheduler.chips.timingMode.cron") },
            { value: "interval", label: tr("scheduler.chips.timingMode.interval") },
          ]}
          onChange={(mode) => props.onChange({ intervalMs: mode === "cron" ? undefined : (interval() ?? 30 * MINUTE) })}
        />
        <If when={interval() !== undefined}>
          <Field testID="auto-interval-count" width={72} value={interval() ? String(Math.round(interval()! / unit())) : ""} placeholder="30" onChange={setCount} />
          <Choice
            testID="auto-interval-unit"
            value={hours() ? "hours" : "minutes"}
            options={[
              { value: "minutes", label: tr("auto.unitMinutes") },
              { value: "hours", label: tr("auto.unitHours") },
            ]}
            onChange={(next) => {
              const count = Math.max(1, Math.round((interval() ?? MINUTE) / unit()));
              hours.set(next === "hours");
              props.onChange({ intervalMs: count * unit() });
            }}
          />
        </If>
      </View>
      <Note text={tr(interval() === undefined ? "scheduler.chips.timingMode.cronHint" : "scheduler.chips.timingMode.intervalHint")} />
    </View>
  );
}

export function TimeZoneField(props: { timing: AutomationTiming; onChange: (patch: Partial<AutomationTiming>) => void }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
      <Note text={tr("auto.timezone")} />
      <Field testID="auto-timezone" width={200} value={props.timing.timezone} placeholder={localTimeZone() || "Asia/Shanghai"} onChange={(timezone) => props.onChange({ timezone: timezone.trim() })} />
    </View>
  );
}

export function WebhookFields(props: { timing: AutomationTiming; onChange: (patch: Partial<AutomationTiming>) => void }): JSX.Element {
  return (
    <View testID="auto-webhook-fields" style={{ gap: SPACE["2"], paddingLeft: 36 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <Note text={tr("scheduler.webhook.sender")} />
        <Choice
          testID="auto-webhook-source"
          value={props.timing.webhookSource}
          options={[
            { value: "github", label: tr("scheduler.webhook.github") },
            { value: "generic", label: tr("scheduler.webhook.generic") },
          ]}
          onChange={(webhookSource) => props.onChange({ webhookSource })}
        />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <Note text={tr("scheduler.webhook.events")} />
        <Field testID="auto-webhook-events" value={props.timing.webhookEvents} placeholder={tr("scheduler.webhook.eventPlaceholder")} onChange={(webhookEvents) => props.onChange({ webhookEvents })} />
      </View>
      <Note text={tr("scheduler.webhook.afterSave")} />
    </View>
  );
}
