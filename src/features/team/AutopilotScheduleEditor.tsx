/**
 * [INPUT]:  A cron expression and its time zone.
 * [OUTPUT]: `AutopilotScheduleEditor`: at a time or at intervals (with the hours they are meant for), how it repeats, the time zone; below
 *           it what that means in words, the expression itself, and the next three times as the server counts them.
 * [POS]:    `src/features/team/AutopilotScheduleEditor.tsx`, in the dialog of an automation and in the triggers of its page.
 *           Upstream: `autopilots/ScheduleEditor.tsx`.
 */
import { Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { OptionsPicker, beatriceTooltip, type PickerOption } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { nextCronAt } from "../../protocol/cronSchedule";
import { allTimeZones, zoneOffsetLabel } from "../../protocol/timeZones";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { previewAutopilotCron } from "../../transport/teamClient";
import { paint } from "../settings/SettingsKit";
import { FieldButton, FieldLabel, GroupLabel, NumberField, Pick, Segments, TimeField, type OpenList } from "./AutopilotFormParts";
import {
  COMMON_TIMEZONES,
  countdown,
  dayAndTime,
  describeSchedule,
  fromCron,
  timezoneCity,
  toCron,
  type RepeatKind,
  type ScheduleParts,
} from "./autopilotScheduleModel";
import { createNow } from "./teamTime";

const REPEATS: readonly RepeatKind[] = ["daily", "weekdays", "weekly", "monthly", "yearly", "custom"];
const UNITS = ["hours", "minutes"] as const;
/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const upTo = (count: number): readonly number[] => Array.from({ length: count }, (_, i) => i + 1);
const MONTHS = upTo(12);
const DAYS = upTo(31);
const PREVIEWS = 3;
const PREVIEW_DELAY_MS = 300;

export interface ScheduleValue {
  cron: string;
  timezone: string;
}

/** The chosen one, the common ones, all others: each once. */
function zoneOptions(current: string): PickerOption[] {
  const option = (zone: string, group: string): PickerOption => {
    const city = timezoneCity(zone);
    const plain = city === (zone.split("/").pop() ?? zone).replace(/_/g, " ");
    return { value: zone, group, label: plain ? zone : `${city} ${zone}`, note: zoneOffsetLabel(zone) };
  };
  const common = COMMON_TIMEZONES.filter((zone) => zone !== current);
  const pinned = new Set([current, ...common]);
  return [
    option(current, tr("teamAutopilots.schedule.tzCurrent")),
    ...common.map((zone) => option(zone, tr("teamAutopilots.schedule.tzCommon"))),
    ...allTimeZones()
      .filter((zone) => !pinned.has(zone))
      .map((zone) => option(zone, tr("teamAutopilots.schedule.tzAll"))),
  ];
}

/** The next times; fails for an expression or zone nobody understands. */
async function nextRuns({ cron, timezone }: ScheduleValue): Promise<string[]> {
  const [creds, spaceId] = [credentials(), resolveActiveSpaceId()];
  if (connectionMode() === "real" && creds && spaceId) return previewAutopilotCron(creds, spaceId, cron, PREVIEWS, refreshCurrentCredentials, timezone);
  const runs: string[] = [];
  for (let after = Date.now(); runs.length < PREVIEWS; ) {
    const at = nextCronAt(cron, new Date(after), timezone);
    if (at === null) throw new Error(tr("teamAutopilots.schedule.invalid"));
    runs.push(new Date(at).toISOString());
    after = at;
  }
  return runs;
}

export function AutopilotScheduleEditor(props: {
  /** Before those of the lists and fields, of which there may be several. */
  testID: string;
  value: ScheduleValue;
  onChange: (value: ScheduleValue) => void;
  /** Which list is open, if whoever is around it has to know. */
  lists?: OpenList;
}): JSX.Element {
  const id = untracked(() => props.testID);
  const lists: OpenList = untracked(() => props.lists) ?? signal<string | null>(null);
  const parts = signal<ScheduleParts>(untracked(() => fromCron(props.value.cron)));
  const editCron = signal(false);
  const preview = signal<{ runs: string[]; failed: boolean }>({ runs: [], failed: false });
  const now = createNow(30_000);

  const update = (patch: Partial<ScheduleParts>): void => {
    const next = { ...parts(), ...patch };
    parts.set(next);
    if (next.repeat !== "custom") props.onChange({ ...props.value, cron: toCron(next) });
  };
  const setCron = (cron: string): void => {
    // On the way to an expression it may be one that has fields of its own: the text field stays all the same.
    parts.set(parts().repeat === "custom" ? { ...fromCron(cron), repeat: "custom" } : fromCron(cron));
    props.onChange({ ...props.value, cron });
  };

  // The form around it changes with every letter typed anywhere; asked for again only when one of these is another.
  const shownCron = computed(() => props.value.cron);
  const shownZone = computed(() => props.value.timezone);
  effect(() => {
    const [cron, timezone] = [shownCron(), shownZone()];
    let alive = true;
    const timer = setTimeout(
      () => {
        if (!cron.trim()) {
          preview.set({ runs: [], failed: false });
          return;
        }
        void untracked(() => nextRuns({ cron, timezone })).then(
          (runs) => alive && preview.set({ runs, failed: false }),
          () => alive && preview.set({ runs: [], failed: true }),
        );
      },
      cron.trim() ? PREVIEW_DELAY_MS : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  const custom = () => parts().repeat === "custom";
  const human = () => describeSchedule(props.value.cron);
  const word = (key: string): JSX.Element => (
    <If when={tr(key).trim()}>{(text) => <Text style={{ flexShrink: 0, fontSize: FONT.sm, color: paint.primary() }}>{text()}</Text>}</If>
  );

  const interval = (): JSX.Element => (
    <>
      <View style={{ marginTop: SPACE["2"], flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        {word("teamAutopilots.schedule.everyPrefix")}
        <NumberField
          testID={`${id}-interval`}
          name={tr("teamAutopilots.schedule.interval")}
          value={parts().interval}
          min={1}
          max={parts().unit === "hours" ? 23 : 59}
          onChange={(count) => update({ interval: count })}
        />
        <Pick
          id={`${id}-unit`}
          lists={lists}
          width={96}
          name={tr("teamAutopilots.schedule.unit")}
          value={parts().unit}
          options={UNITS}
          text={(unit) => tr(`teamAutopilots.schedule.units.${unit}`)}
          onChange={(unit) => update({ unit, interval: Math.min(parts().interval, unit === "hours" ? 23 : 59) })}
        />
        <If when={parts().unit === "hours"}>
          {word("teamAutopilots.schedule.atMinute")}
          <NumberField testID={`${id}-minute`} name={tr("teamAutopilots.schedule.minute")} value={parts().minute} min={0} max={59} onChange={(minute) => update({ minute })} />
          {word("teamAutopilots.schedule.minuteSuffix")}
        </If>
      </View>
      {/* The whole day is from 0 to 23. */}
      <View accessibilityLabel={tr("teamAutopilots.schedule.window")} style={{ marginTop: SPACE["2"], flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        {word("teamAutopilots.schedule.windowPrefix")}
        <NumberField
          testID={`${id}-from`}
          name={tr("teamAutopilots.schedule.windowFrom")}
          value={parts().winFrom}
          min={0}
          max={23}
          onChange={(winFrom) => update({ winFrom, winTo: Math.max(parts().winTo, winFrom) })}
        />
        {word("teamAutopilots.schedule.windowMid")}
        <NumberField testID={`${id}-to`} name={tr("teamAutopilots.schedule.windowTo")} value={parts().winTo} min={parts().winFrom} max={23} onChange={(winTo) => update({ winTo })} />
        {word("teamAutopilots.schedule.windowSuffix")}
      </View>
    </>
  );

  const weekday = (day: number): JSX.Element => {
    const on = () => parts().weekdays.includes(day);
    return (
      <Button
        testID={`${id}-weekday-${day}`}
        accessibilityLabel={tr(`teamAutopilots.schedule.days.${day}`)}
        accessibilityState={{ selected: on() }}
        onPress={() => {
          const next = on() ? parts().weekdays.filter((other) => other !== day) : [...parts().weekdays, day];
          if (next.length > 0) update({ weekdays: next });
        }}
        hoverStyle={on() ? undefined : { backgroundColor: paint.hover() }}
        style={{
          flex: 1,
          height: 36,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: on() ? themeColor("confirm-btn-secondary-border", activeTheme().tokens.borderDefault) : themeColor("cmd-palette-border", activeTheme().tokens.borderDefault),
          backgroundColor: on() ? themeColor("chat-input-chip-bg", activeTheme().tokens.surfaceChip) : "transparent",
        }}
      >
        <Text
          style={{
            fontSize: FONT["13"],
            fontWeight: on() ? WEIGHT.medium : WEIGHT.normal,
            color: on() ? themeColor("msg-assistant-text", activeTheme().tokens.textPrimary) : themeColor("cmd-palette-item-meta", activeTheme().tokens.textSecondary),
          }}
        >
          {tr(`teamAutopilots.schedule.daysShort.${day}`)}
        </Text>
      </Button>
    );
  };

  return (
    <View testID={id} style={{ gap: SPACE["4"] }}>
      <If when={!custom()}>
        <View>
          <FieldLabel text={tr("teamAutopilots.schedule.time")} />
          <Segments
            fullWidth
            name={tr("teamAutopilots.schedule.timeKind")}
            value={parts().timeKind}
            options={[
              { value: "at", label: tr("teamAutopilots.schedule.at"), testID: `${id}-kind-at` },
              { value: "every", label: tr("teamAutopilots.schedule.every"), testID: `${id}-kind-every` },
            ]}
            onChange={(timeKind) => update({ timeKind })}
          />
          <If when={parts().timeKind === "at"} else={interval()}>
            <View style={{ marginTop: SPACE["2"], flexDirection: "row" }}>
              <TimeField testID={`${id}-time`} value={parts().time} onChange={(time) => update({ time })} />
            </View>
          </If>
        </View>
      </If>

      <View>
        <FieldLabel text={tr("teamAutopilots.schedule.repeat")} />
        <View style={{ flexDirection: "row" }}>
          <Pick
            id={`${id}-repeat`}
            lists={lists}
            name={tr("teamAutopilots.schedule.repeat")}
            value={parts().repeat}
            options={REPEATS}
            text={(repeat) => tr(`teamAutopilots.schedule.modes.${repeat}`)}
            onChange={(repeat) => update({ repeat })}
          />
        </View>
        <If when={parts().repeat === "monthly" || parts().repeat === "yearly"}>
          <View style={{ marginTop: SPACE["2"], flexDirection: "row", gap: SPACE["2"] }}>
            <If when={parts().repeat === "yearly"}>
              <Pick
                id={`${id}-month`}
                lists={lists}
                name={tr("teamAutopilots.schedule.month")}
                value={parts().month}
                options={MONTHS}
                text={(month) => trVars("teamAutopilots.schedule.monthOption", { month })}
                onChange={(month) => update({ month })}
              />
            </If>
            <Pick
              id={`${id}-day`}
              lists={lists}
              name={tr("teamAutopilots.schedule.monthDay")}
              value={parts().monthDay}
              options={DAYS}
              text={(day) => trVars("teamAutopilots.schedule.monthDayOption", { day })}
              onChange={(monthDay) => update({ monthDay })}
            />
          </View>
        </If>
        <If when={parts().repeat === "weekly"}>
          <View accessibilityLabel={tr("teamAutopilots.schedule.weekday")} style={{ marginTop: SPACE["2"], flexDirection: "row", gap: SPACE["1"] }}>
            {WEEK.map((day) => weekday(day))}
          </View>
        </If>
      </View>

      <View>
        <FieldLabel text={tr("teamAutopilots.schedule.timezone")} />
        <OptionsPicker
          testID={`${id}-tz`}
          style={{ width: "100%" }}
          width={320}
          open={lists() === `${id}-tz`}
          onOpenChange={(open) => lists.set(open ? `${id}-tz` : null)}
          options={lists() === `${id}-tz` ? zoneOptions(props.value.timezone) : []}
          selected={props.value.timezone}
          onSelect={(timezone) => props.onChange({ ...props.value, timezone })}
          trigger={
            <FieldButton
              testID={`${id}-tz-trigger`}
              name={tr("teamAutopilots.schedule.timezone")}
              icon={() => <Icon name="globe" size={14} color={paint.secondary()} />}
              label={timezoneCity(props.value.timezone)}
              note={zoneOffsetLabel(props.value.timezone)}
            />
          }
        />
      </View>

      <View>
        <GroupLabel text={tr("teamAutopilots.schedule.preview")} />
        <View testID={`${id}-preview`} style={{ gap: SPACE["2"], padding: SPACE["3"], borderRadius: RADIUS.xl, backgroundColor: themeColor("surface-hover-soft", activeTheme().tokens.surfaceCard) }}>
          <If when={human()}>
            {(text) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                <Icon name="clock" size={14} color={paint.secondary()} />
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{text()}</Text>
              </View>
            )}
          </If>
          <If
            when={custom() || editCron()}
            else={
              <Button
                testID={`${id}-cron-edit`}
                accessibilityLabel={tr("teamAutopilots.schedule.editCron")}
                tooltip={beatriceTooltip(tr("teamAutopilots.schedule.editCron"))}
                onPress={() => editCron.set(true)}
                hoverStyle={{ opacity: 0.8 }}
                style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
              >
                <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: paint.secondary() }}>{props.value.cron}</Text>
                <Icon name="pencil" size={11} color={paint.tertiary()} />
              </Button>
            }
          >
            <View style={{ gap: SPACE["1"] }}>
              <Input
                autoCorrect={false}
                testID={`${id}-cron`}
                accessibilityLabel={tr("teamAutopilots.schedule.cron")}
                autoFocus={untracked(editCron)}
                value={props.value.cron}
                placeholder="0 9 * * 1-5"
                onChange={({ value }) => setCron(value)}
                onBlur={() => editCron.set(false)}
                style={{
                  height: 32,
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: paint.border(),
                  backgroundColor: paint.elevated(),
                  fontFamily: FONT_CODE,
                  fontSize: FONT.xs,
                  color: paint.primary(),
                  placeholderColor: themeColor("text-placeholder", activeTheme().tokens.textTertiary),
                }}
              />
              <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{tr("teamAutopilots.schedule.cronHint")}</Text>
            </View>
          </If>
          <View>
            <View style={{ marginBottom: SPACE["1"] }}>
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamAutopilots.schedule.next")}</Text>
            </View>
            <If when={!preview().failed} else={<Text testID={`${id}-invalid`} style={{ fontSize: FONT["13"], color: paint.error() }}>{tr("teamAutopilots.schedule.invalid")}</Text>}>
              <If when={preview().runs.length > 0} else={<Text style={{ fontSize: FONT.sm, color: paint.secondary() }}>{tr("teamAutopilots.schedule.noPreview")}</Text>}>
                <View testID={`${id}-next`} style={{ gap: SPACE["1"] }}>
                  <Each of={preview().runs} key={(run) => run}>
                    {(run) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
                        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontVariant: ["tabular-nums"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{dayAndTime(run())}</Text>
                        <Text style={{ flexShrink: 0, fontSize: FONT.sm, color: paint.secondary() }}>{countdown(run(), now())}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </If>
          </View>
        </View>
      </View>
    </View>
  );
}
