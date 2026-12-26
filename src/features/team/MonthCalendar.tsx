/**
 * [INPUT]:  The day that is chosen, if one is.
 * [OUTPUT]: A month of days to choose from, with buttons to the months around it.
 * [POS]:    `src/features/team/`; the date picker of `CreateIssuePickers.tsx`, also in `DateTimeField.tsx`, and the date filter show it.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { isChinese, zhText } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

interface CalendarCell {
  iso: string;
  day: number;
  inMonth: boolean;
}

function buildCalendarWeeks(year: number, monthIndex: number): CalendarCell[][] {
  const firstDow = new Date(year, monthIndex, 1).getDay(); // 0=Sun..6=Sat
  const start = new Date(year, monthIndex, 1 - firstDow);
  const weeks: CalendarCell[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: CalendarCell[] = [];
    for (let d = 0; d < 7; d++) {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, "0");
      const day = String(cur.getDate()).padStart(2, "0");
      row.push({
        iso: `${y}-${m}-${day}`,
        day: cur.getDate(),
        inMonth: cur.getMonth() === monthIndex,
      });
    }
    weeks.push(row);
  }
  return weeks;
}

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
const WEEKDAYS_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

export function MonthCalendar(props: {
  testIDPrefix: string;
  value: string | null;
  todayIso?: string;
  /** Days after it cannot be picked. */
  max?: string;
  onSelect: (iso: string) => void;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const now = new Date();
  const shown = props.value ?? props.todayIso;
  const initialDate = shown ? new Date(`${shown}T00:00:00`) : now;
  const viewYear = signal(Number.isNaN(initialDate.getTime()) ? now.getFullYear() : initialDate.getFullYear());
  const viewMonth = signal(Number.isNaN(initialDate.getTime()) ? now.getMonth() : initialDate.getMonth());

  const todayIso = () =>
    props.todayIso ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const isZh = () => isChinese();
  const monthLabel = () =>
    isZh()
      ? zhText(`${viewYear()}年${viewMonth() + 1}月`)
      : new Date(viewYear(), viewMonth(), 1).toLocaleString("en-US", { month: "long", year: "numeric" });
  const weeks = () => buildCalendarWeeks(viewYear(), viewMonth());

  function stepMonth(delta: number): void {
    const d = new Date(viewYear(), viewMonth() + delta, 1);
    viewYear.set(d.getFullYear());
    viewMonth.set(d.getMonth());
  }

  return (
    <View>
      {/* Month Navigation */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: SPACE["3"],
          paddingTop: SPACE["2.5"],
          paddingBottom: SPACE["2"],
        }}
      >
        <Button
          testID={`${props.testIDPrefix}-prev-month`}
          onPress={() => stepMonth(-1)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="chevron-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          {monthLabel()}
        </Text>
        <Button
          testID={`${props.testIDPrefix}-next-month`}
          onPress={() => stepMonth(1)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="chevron-right" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </View>

      {/* Weekday Header */}
      <View style={{ flexDirection: "row", paddingHorizontal: SPACE["2.5"], paddingBottom: SPACE["1"] }}>
        {(isZh() ? WEEKDAYS_ZH : WEEKDAYS_EN).map((wd) => (
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {wd}
            </Text>
          </View>
        ))}
      </View>

      {/* 6-Week Calendar Grid */}
      <View style={{ paddingHorizontal: SPACE["2.5"], gap: 2 }}>
        <Each of={weeks()} key="index">
          {(week) => (
            <View style={{ flexDirection: "row", gap: 2 }}>
              <Each of={week()} key={(cell) => cell.iso}>
                {(cell) => {
                  const isSelected = () => props.value === cell().iso;
                  const isToday = () => cell().iso === todayIso();
                  const tooLate = () => Boolean(props.max && cell().iso > props.max);
                  return (
                    <Button
                      disabled={tooLate()}
                      testID={`${props.testIDPrefix}-day-${cell().iso}`}
                      onPress={() => props.onSelect(cell().iso)}
                      hoverStyle={
                        isSelected() || tooLate()
                          ? undefined
                          : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                      }
                      style={{
                        flex: 1,
                        opacity: tooLate() ? 0.35 : 1,
                        height: 30,
                        borderRadius: RADIUS.md,
                        backgroundColor: isSelected()
                          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                          : isToday()
                            ? themeColor("surface-hover", tokens().surfaceChip)
                            : "transparent",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: FONT["13"],
                          fontWeight: isSelected() || isToday() ? WEIGHT.medium : WEIGHT.normal,
                          color: isSelected()
                            ? themeColor("accent-pure-cta-fg", tokens().accentFg)
                            : cell().inMonth
                              ? themeColor("text-primary", tokens().textPrimary)
                              : themeColor("text-tertiary", tokens().textTertiary),
                        }}
                      >
                        {String(cell().day)}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
