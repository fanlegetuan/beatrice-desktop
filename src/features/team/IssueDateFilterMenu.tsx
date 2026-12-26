/**
 * [INPUT]:  The days issues must have been created or changed on.
 * [OUTPUT]: The part of the filter menu that changes them: which of the two, today or the last days, or a first and a last day of one's own.
 * [POS]:    `src/features/team/`, in `IssueFilterMenu.tsx`. Upstream: `DateFilterMenu` in `issue-views/FilterExtras.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { MonthCalendar } from "./MonthCalendar";
import type { IssueDateFilter } from "./issueViewsModel";
import { dayOf } from "./runHistoryModel";

const DAY = 86_400_000;
const PRESETS = [
  { key: "today", days: 1 },
  { key: "last3Days", days: 3 },
  { key: "last7Days", days: 7 },
] as const;

/** Today is one of them. */
export const lastDays = (days: number, now = Date.now()): { from: string; to: string } => ({ from: dayOf(now - (days - 1) * DAY), to: dayOf(now) });

export function IssueDateFilterMenu(props: { value: IssueDateFilter | undefined; onChange: (value: IssueDateFilter | undefined) => void }): JSX.Element {
  const now = (): IssueDateFilter => props.value ?? { field: "created" };
  const picking = signal<"from" | "to" | null>(null);
  return (
    <View testID="team-filter-date" style={{ gap: SPACE["1"] }}>
      <View style={{ flexDirection: "row", gap: SPACE["1"], paddingHorizontal: SPACE["1"], paddingTop: SPACE["1"] }}>
        <Each of={["created", "updated"] as const} key={(field) => field}>
          {(field) => {
            const on = () => now().field === field();
            return (
              <Button
                testID={`team-filter-date-${field()}`}
                role="radio"
                accessibilityState={{ checked: on() }}
                onPress={() => props.onChange({ ...now(), field: field() })}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ flex: 1, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", backgroundColor: on() ? paint.chip() : "transparent" }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: paint.primary() }}>{tr(`teamIssueViews.filter.dateField.${field()}`)}</Text>
              </Button>
            );
          }}
        </Each>
      </View>
      <Each of={PRESETS} key={(preset) => preset.key}>
        {(preset) => (
          <Button
            testID={`team-filter-date-${preset().key}`}
            onPress={() => {
              picking.set(null);
              props.onChange({ field: now().field, ...lastDays(preset().days) });
            }}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center" }}
          >
            <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{tr(`teamIssueViews.filter.${preset().key}`)}</Text>
          </Button>
        )}
      </Each>
      <Each of={["from", "to"] as const} key={(end) => end}>
        {(end) => (
          <View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2.5"] }}>
              <Text style={{ width: 28, fontSize: FONT.xs, color: paint.tertiary() }}>{tr(`teamIssueViews.filter.${end()}`)}</Text>
              <Button
                testID={`team-filter-date-${end()}`}
                accessibilityLabel={tr(`teamIssueViews.filter.${end()}`)}
                accessibilityState={{ expanded: picking() === end() }}
                onPress={() => picking.set(picking() === end() ? null : end())}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ flex: 1, height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: picking() === end() ? paint.focus() : paint.border() }}
              >
                <Icon name="calendar" size={12} color={paint.tertiary()} />
                <Text style={{ flex: 1, fontSize: FONT.xs, color: now()[end()] ? paint.primary() : paint.tertiary() }}>{now()[end()] ?? tr("team.create.noDate")}</Text>
              </Button>
              <If when={now()[end()]}>
                <Button testID={`team-filter-date-${end()}-clear`} accessibilityLabel={tr("teamIssueViews.filter.clear")} onPress={() => props.onChange({ ...now(), [end()]: undefined })} hoverStyle={{ backgroundColor: paint.hover() }} style={{ padding: SPACE["1"], borderRadius: RADIUS.sm }}>
                  <Icon name="x" size={12} color={paint.tertiary()} />
                </Button>
              </If>
            </View>
            <If when={picking() === end()}>
              <MonthCalendar
                testIDPrefix={`team-filter-date-${end()}`}
                value={now()[end()] ?? null}
                onSelect={(day) => {
                  picking.set(null);
                  props.onChange({ ...now(), [end()]: day });
                }}
              />
            </If>
          </View>
        )}
      </Each>
      <If when={now().from || now().to}>
        <Button testID="team-filter-date-clear" onPress={() => props.onChange(undefined)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-end", paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}>
          <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssueViews.filter.clear")}</Text>
        </Button>
      </If>
    </View>
  );
}
