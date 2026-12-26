/**
 * [INPUT]:  A goal and all runs that count for it.
 * [OUTPUT]: What they used and cost together, a bar for each of the latest; both open the history of all runs, with the tokens the goal may use.
 * [POS]:    `src/features/team/`, a part of the details in `TeamGoalsView.tsx`. Upstream: `detail.budgetUsage` in `pages/GoalDetailPage.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { goalRunsById } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamGoalItem } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { RunCostBars, spentIn } from "./RunCostBars";
import { RunHistoryDialog } from "./RunHistoryDialog";
import { formatRunTokensShort, historyCost } from "./runHistoryModel";

export function GoalUsageSection(props: { goal: TeamGoalItem }): JSX.Element {
  const history = signal(false);
  const runs = () => goalRunsById()[props.goal.id] ?? [];
  const budget = () => props.goal.token_budget ?? props.goal.usage?.budget_limit ?? null;
  const used = () => props.goal.usage?.used_tokens || runs().reduce((sum, run) => sum + spentIn(run), 0);
  const cost = () => props.goal.usage?.cost_usd ?? runs().reduce((sum, run) => sum + (run.cost_usd ?? 0), 0);
  const tokens = () => (budget() ? `${formatRunTokensShort(used())} / ${formatRunTokensShort(budget()!)}` : trVars("teamGoals.detail.usageTokens", { tokens: formatRunTokensShort(used()) }));
  const summary = () => {
    const burn = props.goal.usage?.burn_per_day ?? 0;
    return [trVars("teamGoals.detail.usageSummary", { runs: props.goal.usage?.run_count ?? runs().length, cost: historyCost(cost()) }), burn > 0 ? `${tr("teamGoals.detail.burn")} ${formatRunTokensShort(burn)}` : ""].filter(Boolean).join(" · ");
  };
  return (
    <View testID="team-goal-usage" style={{ gap: SPACE["1"] }}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: paint.secondary() }}>{tr("teamGoals.detail.budgetUsage")}</Text>
      <If when={runs().length > 0} else={<Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamGoals.detail.noUsage")}</Text>}>
        <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{tokens()}</Text>
        <View style={{ maxWidth: 360 }}>
          <RunCostBars testID="team-goal-run-bars" runs={runs()} onOpen={() => history.set(true)} />
        </View>
        <Button testID="team-goal-runs-open" onPress={() => history.set(true)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", paddingHorizontal: SPACE["1"], paddingVertical: 2, borderRadius: RADIUS.sm }}>
          <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{summary()}</Text>
        </Button>
      </If>
      <If when={history()}>
        <RunHistoryDialog runs={runs()} subject={props.goal.title} budget={budget()} scope={null} onClose={() => history.set(false)} />
      </If>
    </View>
  );
}
