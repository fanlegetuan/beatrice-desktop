/**
 * [INPUT]:  The user's usage on all nodes, or for its leader that of the node.
 * [OUTPUT]: The "usage" page of the settings: one range for numbers and tables, fixed windows for the charts.
 * [POS]:    `src/features/settings/usage/`. Upstream: `UsageHistorySection.tsx`, `UsageHistoryView.tsx`, `NodeUsageSection.tsx`.
 */
import { Text, View, cleanup, computed, effect, signal, untracked, type JSX } from "nsh";
import { UsageHeatmap } from "../../../components/new-chat/UsageHeatmap";
import {
  MIN_HEATMAP_WEEKS,
  buildUsageHistoryPayloadFromSources,
  formatCompactTokens,
  localDayKey,
} from "../../../components/new-chat/usageDashboardModel";
import { beatriceTooltip } from "../../../components/ui";
import { currentLocale, tr, trVars } from "../../../i18n";
import { connectionMode } from "../../../state/appStore";
import {
  USAGE_HISTORY_DAYS,
  chooseUsageScope,
  loadNodeHistory,
  loadNodeQuotas,
  loadUsageHistory,
  loadUsageRanking,
  nodeHistory,
  nodeQuotas,
  nodeUsageAllowed,
  nodeUsageDay,
  openUsagePage,
  usageHistory,
  usageRanking,
  usageScope,
} from "../../../state/usageHistoryStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { DEMO_FIXED_TS } from "../../../transport/demoDefaults";
import type { UsageHistoryRow } from "../../../transport/nodeP2Client";
import { CreateDatePicker } from "../../team/CreateIssuePickers";
import { Hint, Notice, PageTitle, SelectBox, paint } from "../SettingsKit";
import { SettingsSegmentedControl } from "../settingsRowStyles";
import { UsageBars } from "./UsageBars";
import { AgentTable, MemberTable, ModelTable, TaskTable, nodeMembers } from "./UsageTables";
import {
  NO_VALUE,
  formatUsagePercent,
  inRange,
  rangeBounds,
  rangeDay,
  rowTokens,
  summarizeUsage,
  usageBars,
  usageByAgent,
  usageByModel,
  type UsageRange,
} from "./usageHistoryModel";

const RANGES = ["all", "30d", "7d", "today"] as const;

function UsageCard(props: { testID?: string; title: string; subtitle?: string; refreshing?: boolean; children: JSX.Element }): JSX.Element {
  return (
    <View testID={props.testID} style={{ padding: SPACE["4"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), gap: SPACE["3"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: SPACE["2"], rowGap: SPACE["1"] }}>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.title}</Text>
        <If when={props.subtitle}>{(text) => <Hint text={text()} color={paint.tertiary()} />}</If>
        <If when={props.refreshing}>
          <View style={{ flexGrow: 1, alignItems: "flex-end" }}>
            <Hint text={tr("usageDashboard.updating")} size={FONT["11"]} color={paint.tertiary()} />
          </View>
        </If>
      </View>
      {props.children}
    </View>
  );
}

const Nothing = (): JSX.Element => <Hint text={tr("usageHistory.rangeEmpty")} size={FONT["13"]} color={paint.tertiary()} />;

function Stat(props: { value: string; label: string; tip?: string }): JSX.Element {
  return (
    <View
      tooltip={props.tip ? beatriceTooltip(props.tip) : undefined}
      style={{ flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, backgroundColor: paint.chip(), gap: 2 }}
    >
      <Text style={{ fontSize: FONT.base, lineHeight: 22, fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.value}</Text>
      <Hint text={props.label} />
    </View>
  );
}

const tokensOrNothing = (tokens: number): string => (tokens > 0 ? formatCompactTokens(tokens) : NO_VALUE);

export function UsagePanel(): JSX.Element {
  const range = signal<UsageRange>("30d");
  const dateOpen = signal(false);
  const weeks = signal(MIN_HEATMAP_WEEKS);
  const node = () => usageScope() === "node" && nodeUsageAllowed();

  cleanup(openUsagePage());

  const today = () => (node() ? (nodeHistory().value?.end_date ?? nodeUsageDay()) : connectionMode() === "demo" ? localDayKey(DEMO_FIXED_TS) : localDayKey());
  const part = () => (node() ? nodeHistory() : usageHistory());
  const all = computed<readonly UsageHistoryRow[]>(() => (node() ? nodeHistory().value?.daily_by_engine_model : usageHistory().value) ?? []);
  const chosen = computed(() => all().filter((row) => inRange(row.day, today(), range())));
  const order = computed(() => usageByModel(all()).map((model) => model.key));
  const byDay = computed(() => buildUsageHistoryPayloadFromSources({ historyRows: all(), operatorRecords: [], todayKey: today() }).days);
  const bars = computed(() => usageBars(all(), order(), today()));
  const day = () => rangeDay(range(), today());
  const summary = computed(() => summarizeUsage(chosen(), day() ?? today()));
  const rangeLabel = () => {
    const single = day();
    if (!single) return tr(`usageHistory.range.${range()}`);
    return new Date(`${single}T12:00:00`).toLocaleDateString(currentLocale(), { year: "numeric", month: "short", day: "numeric" });
  };
  const todayLabel = () => (day() ? trVars("usageHistory.stats.todayTokensInRange", { range: rangeLabel() }) : tr("usageHistory.stats.todayTokens"));
  const retry = () => void (node() ? loadNodeHistory() : loadUsageHistory());
  const pickDay = (picked: string) => range.set(`day:${picked}`);

  const bounds = computed(() => {
    const { start, end } = rangeBounds(range(), today(), USAGE_HISTORY_DAYS);
    return `${start}:${end}`;
  });
  effect(() => {
    const [start, end] = bounds().split(":");
    // Loading changes what it reads: tracked here, it would start itself again without end.
    if (!node()) untracked(() => void loadUsageRanking(start!, end!));
  });

  const members = computed(() => nodeMembers(nodeHistory().value, nodeQuotas().value, range(), today()));
  const chosenTotal = () => chosen().reduce((sum, row) => sum + rowTokens(row), 0);
  const rankingHint = () => {
    const base = trVars("usageHistory.tasks.subtitle", { range: rangeLabel() });
    const from = usageRanking().value?.coverageStart;
    if (!from) return base;
    const date = new Date(`${from}T12:00:00`).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" });
    return `${base} · ${trVars("usageHistory.tasks.coverage", { date })}`;
  };

  return (
    <View testID="settings-usage-panel" style={{ gap: SPACE["3.5"] }}>
      <PageTitle title={tr("settings.tabs.usage")}>
        <If when={nodeUsageAllowed()}>
          <SettingsSegmentedControl
            testID="settings-usage-scope"
            ariaLabel={tr("nodeUsage.scope")}
            value={usageScope()}
            onValueChange={chooseUsageScope}
            options={(["personal", "node"] as const).map((value) => ({ value, label: tr(`nodeUsage.${value}`), testID: `usage-scope-${value}` }))}
          />
        </If>
      </PageTitle>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.secondary() }}>{tr("usageHistory.range.label")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
          <SelectBox<UsageRange>
            testID="usage-range-trigger"
            optionTestIDPrefix="usage-range-opt-"
            label={tr("usageHistory.range.ariaLabel")}
            width={190}
            value={range()}
            options={[
              ...RANGES.map((value) => ({ value, label: tr(`usageHistory.range.${value}`) })),
              ...(range().startsWith("day:") ? [{ value: range(), label: rangeLabel() }] : []),
            ]}
            onChange={(value) => range.set(value)}
          />
          <Hint size={FONT["13"]} text={tr("usageHistory.range.date")} />
          <CreateDatePicker
            testIDPrefix="usage-date"
            icon="calendar"
            below
            placeholder={tr("usageHistory.range.date")}
            open={dateOpen()}
            onOpenChange={(open) => dateOpen.set(open)}
            value={day()}
            todayIso={today()}
            max={today()}
            onSelect={(picked) => (picked ? pickDay(picked) : range.set("30d"))}
          />
        </View>
      </View>

      <If when={part().partial && part().value !== null}>
        <Notice text={tr("usageHistory.partial")} retry={tr("usageHistory.retry")} busy={part().loading} onRetry={retry} />
      </If>

      <If
        when={part().value !== null}
        else={
          <If
            when={part().failed && !part().loading}
            else={
              <Each of={[112, 160, 144]} key="index">
                {(height) => <View style={{ height: height(), borderRadius: RADIUS.xl, backgroundColor: paint.elevated(), opacity: 0.6 }} />}
              </Each>
            }
          >
            <Notice testID="settings-usage-failed" text={tr("usageHistory.loadFailed")} retry={tr("usageHistory.retry")} onRetry={retry} />
          </If>
        }
      >
        <If
          when={all().some((row) => rowTokens(row) > 0)}
          else={
            <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["8"], alignItems: "center", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}>
              <Hint text={tr("usageHistory.empty")} size={FONT["13"]} color={paint.tertiary()} />
            </View>
          }
        >
          <UsageCard testID="settings-usage-overview-card" title={tr("usageHistory.summary.title")} refreshing={part().loading}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
              <If when={!day()}>
                <Stat value={tokensOrNothing(summary().todayTokens)} label={todayLabel()} />
              </If>
              <Stat value={tokensOrNothing(summary().tokens)} label={trVars("usageHistory.stats.totalTokensInRange", { range: rangeLabel() })} />
              <Stat
                value={trVars("usageDashboard.streakValue", { current: String(summary().streak.current), longest: String(summary().streak.longest) })}
                label={tr("usageHistory.stats.streak")}
              />
              <Stat
                value={formatUsagePercent(summary().hitRate)}
                label={trVars("usageHistory.stats.cacheHitRateInRange", { range: rangeLabel() })}
                tip={tr("usageHistory.cacheHitTooltip")}
              />
              <Stat value={String(summary().modelCount)} label={tr("usageHistory.stats.models")} />
            </View>
          </UsageCard>

          <UsageCard title={tr("usageHistory.heatmap.title")} subtitle={trVars("usageHistory.heatmap.subtitle", { count: String(weeks()) })}>
            <UsageHeatmap
              testID="settings-usage-token-heatmap"
              fillWidth
              metric="tokens"
              accentToken="process-agent-task-icon"
              windowDays="auto"
              maxHistoryDays={USAGE_HISTORY_DAYS}
              days={byDay}
              todayKey={today}
              selectedDay={day}
              onDayClick={pickDay}
              onVisibleWeeksChange={(count) => weeks.set(count)}
            />
          </UsageCard>

          <UsageCard testID="settings-usage-daily-bars-card" title={tr("usageHistory.daily.title")} subtitle={tr("usageHistory.daily.subtitle")}>
            <UsageBars bars={bars()} selectedDay={day()} recentWeek={range() === "7d"} onPickDay={pickDay} />
          </UsageCard>

          <If when={!node()}>
            <UsageCard testID="settings-usage-by-agent-card" title={tr("usageHistory.byAgent.title")} subtitle={rangeLabel()}>
              <If when={summary().tokens > 0} else={<Nothing />}>
                <AgentTable rows={usageByAgent(chosen(), day() ?? today())} rangeLabel={rangeLabel()} todayLabel={tr("usageHistory.byAgent.col.today")} hideToday={day() !== null} />
              </If>
            </UsageCard>
          </If>

          <UsageCard testID="settings-usage-by-model-card" title={tr("usageHistory.byModel.title")} subtitle={rangeLabel()}>
            <If when={summary().tokens > 0} else={<Nothing />}>
              <ModelTable rows={usageByModel(chosen())} order={order()} rangeLabel={rangeLabel()} />
            </If>
          </UsageCard>

          <If when={!node()}>
            <UsageCard testID="settings-usage-top-tasks-card" title={tr("usageHistory.tasks.title")} refreshing={usageRanking().loading} subtitle={rankingHint()}>
              <If when={usageRanking().failed || usageRanking().partial}>
                <Notice
                  text={tr(usageRanking().failed ? "usageHistory.loadFailed" : "usageHistory.partial")}
                  retry={tr("usageHistory.retry")}
                  busy={usageRanking().loading}
                  onRetry={() => {
                    const [start, end] = bounds().split(":");
                    void loadUsageRanking(start!, end!);
                  }}
                />
              </If>
              <If
                when={(usageRanking().value?.tasks.length ?? 0) > 0}
                else={
                  <If when={!usageRanking().loading && !usageRanking().failed && !usageRanking().partial}>
                    <Nothing />
                  </If>
                }
              >
                <TaskTable rows={usageRanking().value?.tasks ?? []} rangeLabel={rangeLabel()} />
              </If>
            </UsageCard>
          </If>
        </If>
      </If>

      <If when={node() && (nodeQuotas().value !== null || nodeHistory().value !== null || nodeQuotas().failed)}>
        <UsageCard title={tr("nodeUsage.byMember")}>
          <If when={nodeQuotas().failed}>
            <Notice text={tr("nodeUsage.quotaFailed")} retry={tr("nodeUsage.retry")} busy={nodeQuotas().loading} onRetry={() => void loadNodeQuotas()} />
          </If>
          <If when={members().length > 0} else={<Hint text={tr("nodeUsage.empty")} size={FONT["13"]} />}>
            <MemberTable members={members()} total={chosenTotal()} hasHistory={nodeHistory().value !== null} />
          </If>
        </UsageCard>
      </If>
    </View>
  );
}
