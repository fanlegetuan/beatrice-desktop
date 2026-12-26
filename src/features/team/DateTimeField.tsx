/**
 * [INPUT]:  A day (`2026-12-24`), or a day with a time (`2026-12-24T18:30`), as they are on this clock; `null` or empty for none.
 * [OUTPUT]: `DateField`: the day in a box that opens a month to choose from. `DateTimeField`: beside it the hour and the minute.
 * [POS]:    `src/features/team/`, for the times of wakeups. Upstream: `components/ui/date-picker.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSelect } from "../../components/ui";
import { currentLocale, tr } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { CreateDatePicker } from "./CreateIssuePickers";
import { withPart } from "./dateTimeValue";

const HEIGHT = 32;

export function DateField(props: { testID: string; value: string | null; label: string; onChange: (day: string | null) => void }): JSX.Element {
  const open = signal(false);
  const shown = (): string =>
    props.value ? new Date(`${props.value}T00:00:00`).toLocaleDateString(currentLocale(), { year: "numeric", month: "2-digit", day: "2-digit" }) : tr("teamIssues.datePicker.noDate");
  return (
    <CreateDatePicker
      testIDPrefix={props.testID}
      icon="calendar"
      placeholder={tr("teamIssues.datePicker.noDate")}
      open={open()}
      onOpenChange={(next) => open.set(next)}
      value={props.value}
      onSelect={(day) => props.onChange(day)}
      below
      trigger={
        <Button
          testID={`${props.testID}-trigger`}
          accessibilityLabel={`${props.label} ${shown()}`}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ width: "100%", height: HEIGHT, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}
        >
          <Icon name="calendar" size={14} color={paint.tertiary()} />
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: props.value ? paint.primary() : paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{shown()}</Text>
        </Button>
      }
    />
  );
}

const upTo = (count: number) => Array.from({ length: count }, (_, i) => String(i).padStart(2, "0")).map((value) => ({ value, label: value }));
const HOURS = upTo(24);
const MINUTES = upTo(60);

export function DateTimeField(props: { testID: string; value: string; label: string; onChange: (value: string) => void }): JSX.Element {
  const part = (of: "hour" | "minute", value: string, options: typeof HOURS): JSX.Element => (
    <AppSelect
      testID={`${props.testID}-${of}`}
      optionTestIDPrefix={`${props.testID}-${of}-`}
      accessibilityLabel={`${tr(`teamIssues.datePicker.${of}`)} ${value}`}
      value={value}
      placeholder="--"
      options={options}
      minWidth={64}
      align="end"
      triggerStyle={{ width: 64, height: HEIGHT, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg, gap: SPACE["1"] }}
      popupStyle={{ minWidth: 88, padding: SPACE["1"] }}
      onChange={(next) => props.onChange(withPart(props.value, { [of]: next }))}
    />
  );
  return (
    <View testID={props.testID} style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <DateField testID={`${props.testID}-day`} value={props.value.slice(0, 10) || null} label={props.label} onChange={(day) => props.onChange(withPart(props.value, { day }))} />
      </View>
      {part("hour", props.value.slice(11, 13), HOURS)}
      <Text style={{ fontSize: FONT["13"], color: paint.tertiary() }}>:</Text>
      {part("minute", props.value.slice(14, 16), MINUTES)}
    </View>
  );
}
