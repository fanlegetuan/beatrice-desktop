/**
 * [INPUT]:  The history of the runs of an issue, what to measure it by, and whether run by run or added up.
 * [OUTPUT]: A bar for each run, of its kinds of tokens or in the colour of who ran it, or a line that rises with every run; below them who and
 *           which model took how much. A press on a bar picks its run.
 * [POS]:    `src/features/team/`, a part of `RunHistoryDialog.tsx`. Upstream: `issues/detail/RunHistoryChart.tsx`.
 */
import { Image, Scroll, Text, View, computed, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { beatriceTooltip } from "../../components/ui";
import { currentLocale, tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";
import { modelColor } from "../settings/usage/usageHistoryModel";
import { formatShortDateTime } from "./issueActivityFormat";
import {
  TOKEN_PARTS,
  chartTop,
  dayOf,
  employeeKey,
  formatRunTokensShort,
  historyCost,
  percentOf,
  sharesOf,
  valueOf,
  type HistoryRun,
  type RunHistory,
  type RunMetric,
  type Share,
} from "./runHistoryModel";
import { shortDuration } from "./teamTime";

const HEIGHT = 112;
const MIN_BAR = 12;
const AXIS_WIDTH = 64;
/** Upstream `--usage-model-1`, `-3`, `-4`, `-5`. */
const RANKS = [0, 2, 3, 4];

export const historyColor = (at: number): string => (RANKS[at] === undefined ? paint.tertiary() : modelColor(RANKS[at]!, activeTheme().type === "dark"));
export const inMetric = (value: number, metric: RunMetric): string => (metric === "tokens" ? formatRunTokensShort(value) : metric === "cost" ? historyCost(value) : shortDuration(value));

/** Who, how it went, what it used, how long it took. */
export function aboutRun({ run, recorded, tokens, cost, worked }: HistoryRun): string {
  return [run.employee_name, tr(`teamRuns.status.${run.status}`, run.status), recorded ? formatRunTokensShort(tokens) : tr("teamRuns.stripNoUsage"), recorded && cost > 0 ? historyCost(cost) : "", worked === null ? "" : shortDuration(worked)]
    .filter(Boolean)
    .join(" · ");
}

export function Swatch(props: { color: string }): JSX.Element {
  return <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 2, backgroundColor: props.color }} />;
}

export function RunHistoryChart(props: { history: RunHistory; view: "runs" | "cumulative"; metric: RunMetric; budget?: number | null; selected: string | null; onPick: (runId: string) => void; shares: boolean }): JSX.Element {
  const employees = computed(() => sharesOf(props.history.runs, props.metric, "employee"));
  const models = computed(() => sharesOf(props.history.runs, props.metric, "model"));
  return (
    <View style={{ gap: SPACE["3"] }}>
      <If when={props.view === "runs"} else={<Sums history={props.history} metric={props.metric} budget={props.metric === "tokens" ? (props.budget ?? 0) : 0} />}>
        <Bars history={props.history} metric={props.metric} employees={employees()} selected={props.selected} onPick={props.onPick} />
      </If>
      <If when={props.shares}>
        <View style={{ flexDirection: "row", gap: SPACE["4"] }}>
          <ShareBand title={tr("teamRuns.byEmployee")} shares={employees()} metric={props.metric} />
          <ShareBand title={tr("teamRuns.byModel")} shares={models()} metric={props.metric} />
        </View>
      </If>
    </View>
  );
}

function Legend(props: { color: string; label: string }): JSX.Element {
  return (
    <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
      <Swatch color={props.color} />
      <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
    </View>
  );
}

function Bars(props: { history: RunHistory; metric: RunMetric; employees: readonly Share[]; selected: string | null; onPick: (runId: string) => void }): JSX.Element {
  const runs = () => props.history.runs;
  const top = computed(() => chartTop(Math.max(0, ...runs().map((run) => valueOf(run, props.metric))), props.metric));
  const ticks = () => (top() > 0 ? [1, 0.75, 0.5, 0.25, 0].map((share) => ({ share, value: top() * share })) : [{ share: 0, value: 0 }]);
  const height = (run: HistoryRun): number => (top() > 0 && valueOf(run, props.metric) > 0 ? Math.max(2, (valueOf(run, props.metric) / top()) * HEIGHT) : 3);
  const legend = () =>
    props.metric === "tokens"
      ? TOKEN_PARTS.map((part, at) => ({ key: part.key as string, label: tr(`teamRuns.history.${part.key}`), color: historyColor(at) }))
      : [
          ...props.employees.slice(0, RANKS.length).map((share, at) => ({ key: share.key, label: share.label, color: historyColor(at) })),
          ...(props.employees.length > RANKS.length ? [{ key: ":other", label: tr("teamRuns.history.other"), color: historyColor(RANKS.length) }] : []),
        ];
  /** Every so often the day where it changes. */
  const days = computed(() => {
    const marks: { at: number; label: string }[] = [];
    const every = Math.ceil(runs().length / 7);
    runs().forEach((run, at) => {
      if (at > 0 && dayOf(run.start) === dayOf(runs()[at - 1]!.start)) return;
      if (marks.length > 0 && at - marks.at(-1)!.at < every) return;
      marks.push({ at, label: new Date(run.start).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" }) });
    });
    return marks;
  });
  const detail = (run: HistoryRun): string => `${aboutRun(run)} · ${tr(`teamRuns.history.${props.metric}`)} ${props.metric === "cost" && !run.priced ? "—" : inMetric(valueOf(run, props.metric), props.metric)}`;
  const colorOf = (run: HistoryRun): string => historyColor(props.employees.findIndex((share) => share.key === employeeKey(run.run)));
  return (
    <View testID="team-run-history-bars" style={{ gap: SPACE["2"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: SPACE["3"], rowGap: SPACE["1"] }}>
        <Each of={legend()} key={(entry) => entry.key}>{(entry) => <Legend color={entry().color} label={entry().label} />}</Each>
      </View>
      <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
        <View style={{ position: "relative", width: AXIS_WIDTH, height: HEIGHT, flexShrink: 0 }}>
          <Each of={ticks()} key={(tick) => String(tick.share)}>
            {(tick) => <Text style={{ position: "absolute", right: 0, top: (1 - tick().share) * HEIGHT - 7, fontSize: FONT["10"], lineHeight: 14, color: paint.secondary() }}>{tick().value === 0 ? "0" : inMetric(tick().value, props.metric)}</Text>}
          </Each>
        </View>
        <Scroll horizontal style={{ flex: 1, minWidth: 0 }} contentStyle={{ flexGrow: 1, minWidth: runs().length * MIN_BAR }}>
          <View style={{ flex: 1, minWidth: runs().length * MIN_BAR }}>
            <View style={{ position: "relative", height: HEIGHT, flexDirection: "row", borderBottomWidth: 1, borderColor: paint.border() }}>
              <Each of={ticks().slice(0, -1)} key={(tick) => String(tick.share)}>
                {(tick) => <View style={{ position: "absolute", left: 0, right: 0, top: (1 - tick().share) * HEIGHT, height: 1, backgroundColor: paint.border(), opacity: 0.6, pointerEvents: "none" }} />}
              </Each>
              <Each of={runs()} key={(run) => run.run.id}>
                {(run) => (
                  <Button
                    testID={`team-run-history-bar-${run().run.id}`}
                    accessibilityLabel={`${aboutRun(run())} · ${tr("teamRuns.history.runInfo")}`}
                    tooltip={beatriceTooltip(detail(run()))}
                    onPress={() => props.onPick(run().run.id)}
                    hoverStyle={{ backgroundColor: paint.hover() }}
                    style={{ flex: 1, minWidth: 0, height: HEIGHT, alignItems: "center", justifyContent: "flex-end", borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: props.selected === run().run.id ? paint.hover() : "transparent" }}
                  >
                    <View
                      style={{
                        width: "60%",
                        maxWidth: 20,
                        height: height(run()),
                        flexDirection: "column-reverse",
                        borderTopLeftRadius: 2,
                        borderTopRightRadius: 2,
                        overflow: "hidden",
                        ...(valueOf(run(), props.metric) > 0 ? { backgroundColor: colorOf(run()) } : { borderWidth: 1, borderStyle: "dashed" as const, borderColor: paint.tertiary() }),
                      }}
                    >
                      <If when={props.metric === "tokens" ? run().run.usage : null}>
                        {(usage) => <Each of={TOKEN_PARTS} key={(part) => part.key}>{(part, at) => <View style={{ flexGrow: usage()[part().tokens], flexBasis: 0, backgroundColor: historyColor(at()) }} />}</Each>}
                      </If>
                    </View>
                  </Button>
                )}
              </Each>
            </View>
            <View style={{ position: "relative", height: 20 }}>
              <Each of={days()} key={(mark) => String(mark.at)}>
                {(mark) => <Text style={{ position: "absolute", top: 4, left: `${(mark().at / Math.max(1, runs().length)) * 100}%`, fontSize: FONT["10"], color: paint.secondary(), numberOfLines: 1 }}>{mark().label}</Text>}
              </Each>
            </View>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

const PAD = 6;

function Sums(props: { history: RunHistory; metric: RunMetric; /** None: 0. */ budget: number }): JSX.Element {
  const width = signal(720);
  const points = () => props.history.sums;
  const known = () => points().length > 0 && (props.metric !== "cost" || props.history.runs.some((run) => run.priced));
  const first = () => props.history.runs[0]?.start ?? 0;
  const last = () => Math.max(first() + 1, points().at(-1)?.at ?? 0);
  const total = () => points().at(-1)?.[props.metric] ?? 0;
  const top = () => (props.budget > 0 ? Math.max(total(), props.budget) * 1.05 : total()) || 1;
  const x = (at: number): number => PAD + ((at - first()) / (last() - first())) * (width() - PAD * 2);
  const y = (value: number): number => HEIGHT - PAD - (value / top()) * (HEIGHT - PAD * 2);
  const color = () => historyColor(0);
  /** It stays as it was until the next one ends. */
  const picture = (): string => {
    let height = y(0);
    let path = `M${x(first()).toFixed(1)},${height.toFixed(1)}`;
    for (const point of points()) {
      path += `L${x(point.at).toFixed(1)},${height.toFixed(1)}`;
      height = y(point[props.metric]);
      path += `L${x(point.at).toFixed(1)},${height.toFixed(1)}`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width()} ${HEIGHT}"><path d="${path}" fill="none" stroke="${color()}" stroke-width="2"/></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };
  const note = { fontSize: FONT.xs } as const;
  return (
    <If when={known()} else={<Text testID="team-run-history-no-usage" style={{ paddingVertical: SPACE["6"], textAlign: "center", fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamRuns.noUsage")}</Text>}>
      <View testID="team-run-history-sums">
        <View
          accessibilityLabel={trVars("teamRuns.history.cumulative", { metric: tr(`teamRuns.history.${props.metric}`) })}
          onLayout={({ bounds }) => {
            if (bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1) width.set(Math.round(bounds.size.width));
          }}
          style={{ position: "relative", height: HEIGHT }}
        >
          <Image src={picture()} style={{ width: "100%", height: HEIGHT }} />
          <If when={props.budget > 0}>
            <View testID="team-run-history-budget" style={{ position: "absolute", left: PAD, right: PAD, top: y(props.budget), borderTopWidth: 1, borderStyle: "dashed", borderColor: paint.warning(), pointerEvents: "none" }} />
            <Text style={{ position: "absolute", right: SPACE["1"], top: Math.max(0, y(props.budget) - 16), fontSize: FONT["11"], color: paint.warning() }}>{trVars("teamRuns.budgetLimit", { tokens: formatRunTokensShort(props.budget) })}</Text>
          </If>
          <Each of={points()} key={(point, at) => `${at}:${point.at}`}>
            {(point) => (
              <View
                tooltip={beatriceTooltip(`${formatShortDateTime(new Date(point().at).toISOString())} · ${inMetric(point()[props.metric], props.metric)}`)}
                style={{ position: "absolute", left: x(point().at) - 3, top: y(point()[props.metric]) - 3, width: 6, height: 6, borderRadius: 3, backgroundColor: color() }}
              />
            )}
          </Each>
        </View>
        <View style={{ marginTop: SPACE["1"], flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Text style={{ ...note, color: paint.secondary() }}>{formatShortDateTime(new Date(first()).toISOString())}</Text>
          <Text style={{ ...note, color: paint.secondary() }}>{`${trVars("teamRuns.history.cumulative", { metric: tr(`teamRuns.history.${props.metric}`) })} · ${inMetric(total(), props.metric)}`}</Text>
          <Text style={{ ...note, color: paint.secondary() }}>{formatShortDateTime(new Date(last()).toISOString())}</Text>
        </View>
        <If when={props.metric === "tokens" ? props.history.peak : null}>
          {(peak) => (
            <Text style={{ ...note, marginTop: SPACE["1"], color: paint.secondary() }}>
              {trVars("teamRuns.peak", { name: peak().run.employee_name, tokens: formatRunTokensShort(peak().tokens), percent: percentOf(peak().tokens, props.history.tokens) })}
            </Text>
          )}
        </If>
      </View>
    </If>
  );
}

function ShareBand(props: { title: string; shares: readonly Share[]; metric: RunMetric }): JSX.Element {
  const total = () => props.shares.reduce((sum, share) => sum + share.value, 0);
  const rows = () => {
    const some = props.shares.filter((share) => share.value > 0);
    const rest = some.slice(RANKS.length).reduce((sum, share) => sum + share.value, 0);
    return [...some.slice(0, RANKS.length), ...(rest > 0 ? [{ key: ":other", label: tr("teamRuns.history.other"), value: rest }] : [])];
  };
  return (
    <If when={total() > 0}>
      <View style={{ flex: 1, minWidth: 0, gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{props.title}</Text>
        <View style={{ height: 6, flexDirection: "row", gap: 2, borderRadius: RADIUS.full, overflow: "hidden" }}>
          <Each of={rows()} key={(row) => row.key}>{(row, at) => <View style={{ height: 6, flexGrow: row().value / total(), flexBasis: 0, backgroundColor: historyColor(at()) }} />}</Each>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: SPACE["3"], rowGap: SPACE["1"] }}>
          <Each of={rows()} key={(row) => row.key}>
            {(row, at) => (
              <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                <Swatch color={historyColor(at())} />
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{row().label || tr("teamRuns.history.unknownModel")}</Text>
                <Text style={{ flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{inMetric(row().value, props.metric)}</Text>
                <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{`${percentOf(row().value, total())}%`}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}
