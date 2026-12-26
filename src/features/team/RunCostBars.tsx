/**
 * [INPUT]:  The runs of an issue or a goal.
 * [OUTPUT]: `RunCostBars`: a small bar for each of the latest, as high as the tokens it used; a press opens their history. What a run is called
 *           and says of itself in one line.
 * [POS]:    `src/features/team/`; beside an issue (`IssueExecutionLogSection.tsx`) and a goal (`GoalUsageSection.tsx`). Upstream:
 *           `issues/detail/RunCostBars.tsx`.
 */
import { Text, View, computed, type JSX } from "nsh";
import { Button } from "nsh/base";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueRunItem } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { modelColor } from "../settings/usage/usageHistoryModel";
import { formatShortDateTime } from "./issueActivityFormat";
import { formatRunCostShort, formatRunTokensShort } from "./runHistoryModel";
import { isRunUnderWay, shortDuration } from "./teamTime";

const MIN_BARS = 24;
const MAX_BARS = 40;
const BAR_HEIGHT = 40;
const STUB_HEIGHT = 4;

export const spentIn = (run: TeamIssueRunItem): number => Math.max(0, run.tokens ?? 0);
export const runStatusText = (run: TeamIssueRunItem): string => tr(`teamRuns.status.${run.status}`, run.status);
export const latestFirst = (a: TeamIssueRunItem, b: TeamIssueRunItem): number => b.started_at.localeCompare(a.started_at);

export function aboutListedRun(run: TeamIssueRunItem): string {
  return [
    run.employee_name,
    runStatusText(run),
    spentIn(run) > 0 ? formatRunTokensShort(spentIn(run)) : tr("teamRuns.stripNoUsage"),
    (run.cost_usd ?? 0) > 0 ? formatRunCostShort(run.cost_usd!) : "",
    run.duration_ms ? shortDuration(run.duration_ms) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What each run used, the oldest first. */
export function RunCostBars(props: { testID?: string; runs: readonly TeamIssueRunItem[]; onOpen: () => void }): JSX.Element {
  const shown = computed(() => [...props.runs].sort(latestFirst).slice(0, MAX_BARS).reverse());
  const most = () => Math.max(1, ...shown().map(spentIn));
  const color = (run: TeamIssueRunItem): string => {
    if (isRunUnderWay(run)) return themeColor("info-700", paint.focus());
    if (run.status === "failed") return paint.error();
    return run.status === "cancelled" || spentIn(run) === 0 ? themeColor("text-disabled", paint.tertiary()) : modelColor(0, activeTheme().type === "dark");
  };
  const last = () => shown().at(-1);
  return (
    <Button testID={props.testID ?? "team-issue-run-cost-bars"} accessibilityLabel={tr("teamRuns.stripAria")} onPress={props.onOpen} hoverStyle={{ backgroundColor: paint.hover() }} style={{ marginTop: SPACE["2"], padding: SPACE["1"], borderRadius: RADIUS.md, alignItems: "stretch" }}>
      <View style={{ height: BAR_HEIGHT, flexDirection: "row", alignItems: "flex-end", gap: 1 }}>
        <Each of={shown()} key={(run) => run.id}>
          {(run) => <View tooltip={beatriceTooltip(aboutListedRun(run()))} style={{ flex: 1, minWidth: 3, height: Math.max(STUB_HEIGHT, Math.round((spentIn(run()) / most()) * BAR_HEIGHT)), borderRadius: 1, opacity: run().status === "cancelled" ? 0.6 : 0.8, backgroundColor: color(run()) }} />}
        </Each>
        <Each of={Array.from({ length: Math.max(0, MIN_BARS - shown().length) }, (_, at) => at)} key={(at) => String(at)}>{() => <View style={{ flex: 1, minWidth: 3 }} />}</Each>
      </View>
      <View style={{ marginTop: SPACE["1"], flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: FONT["10"], color: paint.tertiary() }}>{formatShortDateTime(shown()[0]?.started_at)}</Text>
        <Text style={{ fontSize: FONT["10"], color: paint.tertiary() }}>{last() && isRunUnderWay(last()!) ? tr("teamRuns.sparklineNow") : formatShortDateTime(last()?.completed_at ?? last()?.started_at)}</Text>
      </View>
    </Button>
  );
}
