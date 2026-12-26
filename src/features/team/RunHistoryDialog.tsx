/**
 * [INPUT]:  The runs of an issue, with those of its sub-issues if asked for, or of a goal and what they may use together.
 * [OUTPUT]: "Run history": what they used, cost and took together, a chart of them, and the list of all with their details.
 * [POS]:    `src/features/team/`, opened from `IssueExecutionLogSection.tsx` and `GoalUsageSection.tsx`. Upstream: `issues/detail/RunsDialog.tsx`.
 */
import { Text, View, computed, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Spinner } from "../../components/Spinner";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamIssueRunItem } from "../../transport/types";
import { Checkbox, paint } from "../settings/SettingsKit";
import { IconButton } from "./IssueCommentCard";
import { RunHistoryChart } from "./RunHistoryChart";
import { RunHistoryList } from "./RunHistoryList";
import { TeamDialogShell } from "./TeamDialogShell";
import { RUN_METRICS, buildRunHistory, formatRunTokensShort, historyCost, percentOf, type RunMetric } from "./runHistoryModel";
import { createNow, isRunUnderWay, shortDuration } from "./teamTime";

/** Below this the two bands under the chart go, for the list to have room. */
const ROOMY = 620;

export interface RunHistoryScope {
  withChildren: boolean;
  state: "ready" | "loading" | "failed";
  onChange: (withChildren: boolean) => void;
  onRetry: () => void;
}

export function RunHistoryDialog(props: { runs: readonly TeamIssueRunItem[]; subject: string; /** Tokens. */ budget?: number | null; /** Only for an issue with sub-issues. */ scope: RunHistoryScope | null; onClose: () => void }): JSX.Element {
  const view = signal<"runs" | "cumulative">("runs");
  const metric = signal<RunMetric>("tokens");
  const opened = signal<string | null>(null);
  const wanted = signal<{ id: string; nonce: number } | null>(null);
  const size = signal({ width: 1040, height: 784 });
  const now = createNow(1_000, () => props.runs.some(isRunUnderWay));
  const history = computed(() => buildRunHistory(props.runs, now()));

  const ready = () => (props.scope?.state ?? "ready") === "ready";

  const stats = (): { key: string; label: string; value: string; hint?: string }[] => {
    const { parts, tokens, cost, worked, elapsed, failed, cancelled, active, runs } = history();
    const given = parts.input + parts.cacheRead + parts.cacheWrite;
    const time = (ms: number): string => (ms > 0 ? shortDuration(ms) : "—");
    return [
      { key: "tokens", label: tr("teamRuns.statTokens"), value: formatRunTokensShort(tokens), hint: [given > 0 && trVars("teamRuns.history.cachedInput", { percent: percentOf(parts.cacheRead, given) }), props.budget && trVars("teamRuns.budgetLimit", { tokens: formatRunTokensShort(props.budget) })].filter(Boolean).join(" · ") },
      { key: "output", label: tr("teamRuns.history.outputTotal"), value: formatRunTokensShort(parts.output) },
      { key: "spent", label: tr("teamRuns.history.estimatedCost"), value: runs.some((run) => run.priced) ? historyCost(cost) : "—" },
      { key: "agent", label: tr("teamRuns.statAgentTime"), value: time(worked), hint: `${tr("teamRuns.statElapsed")} ${time(elapsed)}` },
      {
        key: "runs",
        label: tr("teamRuns.statRuns"),
        value: String(runs.length),
        hint: [failed && trVars("teamRuns.countFailed", { count: failed }), cancelled && trVars("teamRuns.countCancelled", { count: cancelled }), active && trVars("teamRuns.countActive", { count: active })].filter(Boolean).join(" · "),
      },
    ];
  };
  const unpriced = (): string =>
    [...new Set(history().runs.filter((run) => run.recorded && run.run.usage?.cost_breakdown === null).map((run) => run.run.model || tr("teamRuns.history.unknownModel")))].join(", ");

  const choice = <T extends string>(testID: string, label: string, options: readonly { id: T; label: string }[], chosen: () => T, choose: (id: T) => void): JSX.Element => (
    <View accessibilityLabel={label} style={{ flexDirection: "row", gap: 2, padding: 2, borderRadius: RADIUS.md, backgroundColor: paint.hover() }}>
      <Each of={options} key={(option) => option.id}>
        {(option) => {
          const on = () => chosen() === option().id;
          return (
            <Button testID={`${testID}-${option().id}`} accessibilityState={{ selected: on() }} onPress={() => choose(option().id)} style={{ minHeight: 24, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm, justifyContent: "center", backgroundColor: on() ? paint.elevated() : "transparent" }}>
              <Text style={{ fontSize: FONT.xs, fontWeight: on() ? WEIGHT.semibold : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>{option().label}</Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
  const message = (text: string): JSX.Element => <Text style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["6"], fontSize: FONT.xs, color: paint.secondary() }}>{text}</Text>;

  return (
    <TeamDialogShell testID="team-run-history" escapeId="team-run-history" onClose={props.onClose} cardStyle={() => ({ width: "100%", maxWidth: 1040, height: "100%", maxHeight: 784, overflow: "hidden" })}>
      <View
        onLayout={({ bounds }) => {
          const { width, height } = bounds.size;
          if (width > 0 && (Math.abs(width - size().width) >= 1 || Math.abs(height - size().height) >= 1)) size.set({ width, height });
        }}
        style={{ flex: 1, minHeight: 0 }}
      >
        <View style={{ flexShrink: 0, gap: SPACE["1"], paddingHorizontal: SPACE["5"], paddingTop: SPACE["4"], paddingBottom: SPACE["3"], borderBottomWidth: 1, borderColor: paint.border() }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: paint.primary() }}>{tr("teamRuns.timelineTitle")}</Text>
            <IconButton testID="team-run-history-close" label={tr("teamRuns.close")} icon="x" size={16} onPress={props.onClose} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.subject}</Text>
            <If when={props.scope}>
              {(scope) => (
                <Checkbox inline
                  testID="team-run-history-children"
                  label={tr("teamRuns.includeChildren")}
                  checked={scope().withChildren}
                  onChange={(on) => {
                    opened.set(null);
                    scope().onChange(on);
                  }}
                />
              )}
            </If>
          </View>
        </View>
        <If when={props.scope?.state === "loading"}>
          <View style={{ padding: SPACE["6"], alignItems: "center" }}>
            <Spinner size={16} color={paint.secondary()} />
          </View>
        </If>
        <If when={props.scope?.state === "failed"}>
          <Button testID="team-run-history-retry" onPress={() => props.scope?.onRetry()} style={{ alignSelf: "flex-start", padding: SPACE["4"] }}>
            <Text style={{ fontSize: FONT.xs, color: paint.error(), textDecorationLine: "underline" }}>{tr("teamRuns.scopeRetry")}</Text>
          </Button>
        </If>
        <If when={ready() && history().runs.length === 0}>{message(tr("teamRuns.inline.empty"))}</If>
        <If when={ready() && history().runs.length > 0}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <View style={{ flexShrink: 0, gap: SPACE["3"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["3"], borderBottomWidth: 1, borderColor: paint.border() }}>
              <View testID="team-run-history-stats" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
                <Each of={stats()} key={(stat) => stat.key}>
                  {(stat) => (
                    <View style={{ flexGrow: 1, flexBasis: size().width >= 720 ? 0 : "30%", minWidth: 0 }}>
                      <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{stat().label}</Text>
                      <Text style={{ fontSize: size().width >= 720 ? FONT["20"] : FONT.lg, fontWeight: WEIGHT.semibold, color: paint.primary(), numberOfLines: 1 }}>{stat().value}</Text>
                      <If when={stat().hint}>{(hint) => <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{hint()}</Text>}</If>
                    </View>
                  )}
                </Each>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
                {choice("team-run-history-view", tr("teamRuns.viewLabel"), [{ id: "runs", label: tr("teamRuns.viewRuns") }, { id: "cumulative", label: tr("teamRuns.viewCumulative") }] as const, view, (id) => view.set(id))}
                {choice("team-run-history-metric", tr("teamRuns.history.metric"), RUN_METRICS.map((id) => ({ id, label: tr(`teamRuns.history.${id}`) })), metric, (id) => metric.set(id))}
              </View>
              <RunHistoryChart
                history={history()}
                view={view()}
                metric={metric()}
                budget={props.budget}
                selected={opened()}
                shares={size().height >= ROOMY}
                onPick={(id) => {
                  opened.set(id);
                  wanted.set({ id, nonce: (wanted()?.nonce ?? 0) + 1 });
                }}
              />
            </View>
            <RunHistoryList runs={history().runs} now={now()} width={size().width} opened={opened()} wanted={wanted()} onToggle={(id) => opened.set(opened() === id ? null : id)} />
            <View style={{ flexShrink: 0, paddingHorizontal: SPACE["5"], paddingVertical: SPACE["2"], borderTopWidth: 1, borderColor: paint.border() }}>
              <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{tr("teamRuns.history.estimateNote")}</Text>
              <If when={unpriced()}>{(models) => <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{trVars("teamRuns.history.unpriced", { models: models() })}</Text>}</If>
            </View>
          </View>
        </If>
      </View>
    </TeamDialogShell>
  );
}
