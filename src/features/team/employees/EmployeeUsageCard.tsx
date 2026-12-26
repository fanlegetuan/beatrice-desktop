/**
 * [INPUT]:  The usage of a digital employee over the last 7, 30 or 90 days.
 * [OUTPUT]: Tokens, cost, runs, time, how many succeed and how long they take, and a bar for every day.
 * [POS]:    `src/features/team/employees/`. Upstream: `usage/EmployeeUsageCard.tsx`, `usage/BarChart.tsx`.
 */
import { Text, View, effect, signal, untracked, type JSX } from "nsh";
import { beatriceTooltip } from "../../../components/ui";
import { isChinese, tr, trVars } from "../../../i18n";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { employeeUsageBy, loadEmployeeUsage } from "../../../state/employeePageStore";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme } from "../../../theme/themeStore";
import { localizedDuration } from "../../solo/workGroupModel";
import { Card, Hint, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { modelColor } from "../../settings/usage/usageHistoryModel";
import { successRate } from "../employeesChatModel";
import { dayKeysWindow, formatCompactTokens, formatUsageDuration, formatUsageUsd, niceUsageScale, totalUsageTokens } from "../orgPagesModel";
import { session } from "./employeeActions";

const RANGES = ["7", "30", "90"] as const;
const HEIGHT = 64;

function Figure(props: { label: string; value: string; tip?: string }): JSX.Element {
  return (
    <View tooltip={props.tip ? beatriceTooltip(props.tip) : undefined} style={{ flexGrow: 1, flexShrink: 1, flexBasis: "30%", minWidth: 96 }}>
      <Hint text={props.label} />
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1 }}>{props.value}</Text>
    </View>
  );
}

/** `ended` changes when a run of the employee ended: the numbers are read again. */
export function EmployeeUsageCard(props: { employeeId: string; ended: string }): JSX.Element {
  const range = signal<(typeof RANGES)[number]>("30");
  const pointed = signal<number | null>(null);
  const days = () => Number(range());
  effect(() => {
    void props.ended;
    const { employeeId } = props;
    const wanted = days();
    untracked(() => void loadEmployeeUsage(session(), employeeId, wanted).catch((err) => reportSilentError("team.employee.usage", err)));
  });
  const read = () => employeeUsageBy()[`${props.employeeId}:${range()}`];
  const usage = () => {
    const now = read();
    return typeof now === "object" ? now : null;
  };
  const totals = () => usage()?.totals;
  const failed = () => totals()?.failed_count ?? 0;
  const rate = () => {
    const sum = totals();
    return sum ? successRate(sum.run_count - failed() - (sum.cancelled_count ?? 0), failed()) : null;
  };
  const average = () => {
    const sum = totals();
    return sum?.duration_count ? (sum.total_seconds ?? 0) / sum.duration_count : 0;
  };
  const bars = () => {
    const byDay = new Map((usage()?.daily ?? []).map((day) => [day.date, day.run_count]));
    return dayKeysWindow(days()).map((day) => ({ day, runs: byDay.get(day) ?? 0 }));
  };
  const scale = () => niceUsageScale(Math.max(0, ...bars().map((bar) => bar.runs)), true);
  const tall = (runs: number) => (runs > 0 && scale().top > 0 ? Math.max(3, Math.round((runs / scale().top) * HEIGHT)) : 2);
  const ofPointed = () => {
    const at = pointed();
    const bar = at === null ? undefined : bars()[at];
    return bar ? `${bar.day.slice(5)} · ${trVars("teamEmployees.usage.runsOnDay", { count: bar.runs })}` : "";
  };
  const labels = () => [0, Math.floor((bars().length - 1) / 2), bars().length - 1].map((at) => bars()[at]?.day.slice(5) ?? "");

  return (
    <Card testID="team-emp-overview-usage">
      <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"], gap: SPACE["3"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Text style={{ flex: 1, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("teamUsage.employee.title")}</Text>
          <SettingsSegmentedControl
            ariaLabel={tr("teamUsage.employee.title")}
            value={range()}
            options={RANGES.map((value) => ({ value, label: trVars("teamUsage.range.days", { count: value }), testID: `team-emp-usage-${value}` }))}
            onValueChange={(next) => range.set(next)}
          />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["3"] }}>
          <Figure label={tr("teamUsage.employee.tokens")} value={totals() ? formatCompactTokens(totalUsageTokens(totals()!)) : "—"} />
          <Figure
            label={tr("teamUsage.employee.cost")}
            value={formatUsageUsd(totals()?.cost_usd ?? 0)}
            tip={
              totals() && (totals()!.cost_usd ?? 0) <= 0 && totalUsageTokens(totals()!) > 0
                ? tr("team.org.usage.kpiUnpricedHint")
                : undefined
            }
          />
          <Figure
            label={tr("teamUsage.employee.runs")}
            value={totals() ? `${totals()!.run_count}${failed() ? ` (${trVars("teamUsage.employee.failed", { count: failed() })})` : ""}` : "—"}
          />
          <Figure label={tr("teamUsage.employee.time")} value={formatUsageDuration(totals()?.total_seconds ?? 0, isChinese())} />
          <Figure
            label={tr("teamUsage.employee.successRate")}
            value={rate() === null ? "—" : `${rate()}%`}
            tip={totals() ? tr(rate() === null ? "teamUsage.employee.successUnavailable" : "teamUsage.employee.successHint") : undefined}
          />
          <Figure label={tr("teamUsage.employee.avgDuration")} value={average() > 0 ? localizedDuration(average() * 1000) : "—"} />
        </View>
        <View accessibilityLabel={tr("teamEmployees.usage.chartRuns")} style={{ gap: SPACE["1"] }}>
          <View style={{ height: 16, flexDirection: "row", justifyContent: "flex-end" }}>
            <Hint size={FONT["11"]} text={ofPointed()} />
          </View>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <If when={scale().ticks.length > 0}>
              <View style={{ width: 24, height: HEIGHT }}>
                <Each of={scale().ticks} key={(tick) => String(tick)}>
                  {(tick) => (
                    <Text style={{ position: "absolute", right: 0, bottom: (tick() / scale().top) * HEIGHT - 6, fontSize: FONT["11"], lineHeight: 12, color: paint.tertiary() }}>{String(tick())}</Text>
                  )}
                </Each>
              </View>
            </If>
            <View onMouseLeave={() => pointed.set(null)} style={{ position: "relative", flex: 1, minWidth: 0, height: HEIGHT }}>
              <Each of={scale().ticks} key={(tick) => String(tick)}>
                {(tick) => (
                  <View style={{ position: "absolute", left: 0, right: 0, bottom: (tick() / scale().top) * HEIGHT, height: 1, opacity: 0.5, backgroundColor: paint.border() }} />
                )}
              </Each>
              <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "flex-end", gap: days() > 30 ? 1 : 3 }}>
                <Each of={bars()} key={(bar) => bar.day}>
                  {(bar, index) => (
                    <View onMouseEnter={() => pointed.set(index())} style={{ flex: 1, minWidth: 0, height: HEIGHT, justifyContent: "flex-end", alignItems: "center" }}>
                      <View
                        style={{
                          width: "100%",
                          maxWidth: 28,
                          height: tall(bar().runs),
                          borderRadius: 2,
                          opacity: pointed() === null || pointed() === index() ? 1 : 0.6,
                          backgroundColor: bar().runs > 0 ? modelColor(0, activeTheme().type === "dark") : paint.chip(),
                        }}
                      />
                    </View>
                  )}
                </Each>
              </View>
              <If when={!totals()?.run_count}>
                <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
                  <Hint
                    text={tr(totals() ? "teamUsage.trend.empty.runs" : read() === "failed" ? "team.state.loadFailed" : "teamEmployees.common.loading")}
                    color={paint.tertiary()}
                  />
                </View>
              </If>
            </View>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingLeft: scale().ticks.length > 0 ? 30 : 0 }}>
            <Each of={labels()} key="index">
              {(label) => <Hint size={FONT["11"]} text={label()} color={paint.tertiary()} />}
            </Each>
          </View>
        </View>
      </View>
    </Card>
  );
}
