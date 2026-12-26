/**
 * Team Space Usage Dashboard (`M6:team/UsagePage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/pages/UsagePage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/usage/model.ts`
 */
import { Text, View, effect, signal, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { AppPopover, beatriceTooltip } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { isChinese, tr, trVars } from "../../i18n";
import { activeTeamNav, connectionMode, credentials } from "../../state/app/coreShellSignals";
import { refreshCurrentCredentials, resolveActiveSpaceId } from "../../state/app/coreSignals";
import {
  loadSpaceUsageOverviewAction,
  spaceUsageError,
  spaceUsageLoaded,
  spaceUsageLoading,
  spaceUsageOverview,
  spaceUsageUpdatedAt,
} from "../../state/teamP1Store";
import { selectedEmployeeId } from "../../state/teamSpaceSettingsStore";
import { effectiveTeamTimezone } from "../../state/teamTimezone";
import { spaceProjects } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { pad2 } from "../../utils/values";
import { Segments } from "./AutopilotFormParts";
import { ProjectIcon } from "./ProjectIcon";
import { TeamUsageErrorsPanel } from "./TeamUsageErrorsView";
import { TeamUsageLeaderboardCard } from "./TeamUsageLeaderboardCard";
import {
  USAGE_RESTRICTED_ID,
  USAGE_TIME_RANGES,
  bucketizeUsage,
  dayKeysWindow,
  defaultUsageMetric,
  durationScale,
  formatCompactTokens,
  formatUsageDuration,
  formatUsageUsd,
  grainsForDays,
  niceUsageScale,
  runBreakdownParts,
  sumUsageTotals,
  totalUsageTokens,
  usageMetricValue,
  type UsageGrain,
  type UsageMetric,
  type UsageTimeRange,
} from "./orgPagesModel";

function viewerTzOffset(): string {
  const tz = effectiveTeamTimezone();
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date());
    const name = parts.find((p) => p.type === "timeZoneName")?.value;
    if (name && name.startsWith("GMT")) return name;
  } catch {
    // Fallback to OS offset
  }
  try {
    const mins = -new Date().getTimezoneOffset();
    const sign = mins >= 0 ? "+" : "-";
    const abs = Math.abs(mins);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return m ? `GMT${sign}${h}:${pad2(m)}` : `GMT${sign}${h}`;
  } catch {
    return "GMT+8";
  }
}

function formatUpdatedClock(ts: number | null): string {
  if (!ts) return "";
  try {
    const tz = effectiveTeamTimezone();
    let hhmm = "";
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date(ts));
      const hh = parts.find((p) => p.type === "hour")?.value;
      const mm = parts.find((p) => p.type === "minute")?.value;
      if (hh && mm) hhmm = `${hh}:${mm}`;
    } catch {
      hhmm = "";
    }
    if (!hhmm) {
      const d = new Date(ts);
      hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    return trVars("team.org.usage.updatedAt", { tz: viewerTzOffset(), time: hhmm });
  } catch {
    // Invalid timestamp or unsupported Intl timezone; omit updated-at clock label.
    return "";
  }
}

export function TeamUsageView(props: {
  cardStyle: () => Record<string, unknown>;
  /** Scrolls the page until the view is in sight. */
  onReveal?: (node: ViewRef) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;
  const isZh = () => isChinese();

  const subTab = signal<"usage" | "errors">("usage");
  const days = signal<UsageTimeRange>(30);
  const projectId = signal<string>("");
  const rangeMenuOpen = signal(false);
  const projectMenuOpen = signal(false);
  const grain = signal<UsageGrain>("daily");
  const pickedMetric = signal<UsageMetric | null>(null);
  const hoveredBarIdx = signal<number | null>(null);
  const contentWidth = signal(0);
  const compactKpiGrid = () => contentWidth() > 0 && contentWidth() < 860;
  /** Upstream goes by the window (1024), which has the sidebar in it. */
  const oneColumn = () => contentWidth() > 0 && contentWidth() < 764;

  const ov = () => spaceUsageOverview();
  const totals = () => sumUsageTotals(ov().daily);
  const unpriced = () => totals().cost_usd <= 0;
  const hasTokens = () => totalUsageTokens(totals()) > 0;
  const activeMetric = (): UsageMetric => pickedMetric() ?? defaultUsageMetric(totals());
  const availableGrains = () => grainsForDays(days());
  const activeGrain = (): UsageGrain =>
    availableGrains().includes(grain()) ? grain() : availableGrains()[0];
  const barAccentColor = () => (activeTheme().type === "dark" ? "#2dd4bf" : "#14b8a6");

  const byDate = () => new Map(ov().daily.map((d) => [d.date, d]));
  const trendBuckets = () => {
    const map = byDate();
    const m = activeMetric();
    return bucketizeUsage(
      dayKeysWindow(days()),
      (k) => usageMetricValue(m, map.get(k)),
      activeGrain(),
      m === "runs" ? (k) => runBreakdownParts(map.get(k)) : undefined,
    );
  };
  const maxTrendValue = () => Math.max(0, ...trendBuckets().map((b) => b.value));
  const durScale = () => durationScale(maxTrendValue(), isZh());
  const chartScale = () =>
    activeMetric() === "time"
      ? { top: durScale().top, ticks: durScale().ticks }
      : niceUsageScale(maxTrendValue(), activeMetric() === "runs");
  const formatChartVal = (v: number): string => {
    const m = activeMetric();
    if (m === "cost") return v > 0 ? formatUsageUsd(v) : "—";
    if (m === "tokens") return formatCompactTokens(v).replace(/K$/, "k");
    if (m === "time") return durScale().format(v);
    return String(Math.round(v));
  };
  const hoveredReadout = (): string => {
    const idx = hoveredBarIdx();
    if (idx === null) return "";
    const b = trendBuckets()[idx];
    if (!b) return "";
    const m = activeMetric();
    const valStr =
      m === "cost"
        ? formatUsageUsd(b.value)
        : m === "tokens"
          ? formatCompactTokens(b.value)
          : m === "time"
            ? formatUsageDuration(b.value, isZh())
            : String(Math.round(b.value));
    if (m === "runs" && b.parts) {
      return `${b.key} · ${valStr} (${tr("team.org.usage.seriesCompleted")} ${b.parts[0]} · ${tr("team.org.usage.seriesFailed")} ${b.parts[1]} · ${tr("team.org.usage.seriesCancelled")} ${b.parts[2]})`;
    }
    return `${b.key} · ${valStr}`;
  };

  const isEmpty = () => ov().daily.length === 0 && ov().by_employee.length === 0;

  function triggerReload(): void {
    const sp = currentSpaceId();
    if (!sp) return;
    void loadSpaceUsageOverviewAction(
      connectionMode(),
      credentials(),
      sp,
      days(),
      refreshCurrentCredentials,
      projectId() || undefined,
    );
  }

  let lastUsageSpaceId = "";

  effect(() => {
    const sp = currentSpaceId();
    if (sp !== lastUsageSpaceId) {
      lastUsageSpaceId = sp;
      if (projectId()) {
        projectId.set("");
        return;
      }
    }
    const d = days();
    const pid = projectId();
    if (!sp || connectionMode() === "demo") return;
    void loadSpaceUsageOverviewAction(
      connectionMode(),
      credentials(),
      sp,
      d,
      refreshCurrentCredentials,
      pid || undefined,
    );
  });

  function openEmployee(empId: string): void {
    if (!empId || empId === USAGE_RESTRICTED_ID) return;
    selectedEmployeeId.set(empId);
    activeTeamNav.set("employees");
  }

  return (
    <View
      testID="team-usage-panel"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - contentWidth()) >= 1) {
          contentWidth.set(bounds.size.width);
        }
      }}
      style={{ width: "100%" }}
    >
      {/* Upstream UsagePage.tsx:176-193: 68px list header with timezone updated clock + refresh */}
      <View
        style={{
          minHeight: 68,
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
          flexShrink: 0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Icon name="bar-chart-3" size={18} color={themeColor("settings-section-desc", tokens().textSecondary)} />
          <Text
            style={{
              fontSize: FONT.lg,
              fontWeight: WEIGHT.medium,
              lineHeight: 20,
              color: themeColor("msg-assistant-text", tokens().textPrimary),
            }}
          >
            {tr("team.nav.usage")}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <If when={Boolean(spaceUsageUpdatedAt())}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {formatUpdatedClock(spaceUsageUpdatedAt())}
            </Text>
          </If>
          <Button
            testID="team-usage-refresh-btn"
            disabled={spaceUsageLoading()}
            onPress={triggerReload}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 24,
              width: 32,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="refresh-cw" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </View>
      </View>

      {/* Upstream UsagePage.tsx:195-242: 44px border-b underline tab bar + 30d & All Projects selects */}
      <View
        style={{
          height: 44,
          paddingHorizontal: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["2"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "stretch", height: "100%" }}>
          {(
            [
              { id: "usage" as const, labelKey: "team.org.usage.tabOverview" as const },
              { id: "errors" as const, labelKey: "team.org.usage.tabErrors" as const },
            ] as const
          ).map((t) => {
            const active = () => subTab() === t.id;
            return (
              <Button
                testID={`team-usage-subtab-${t.id}`}
                onPress={() => {
                  subTab.set(t.id);
                }}
                style={{
                  height: "100%",
                  paddingHorizontal: SPACE["2.5"],
                  borderBottomWidth: 2,
                  borderColor: active() ? themeColor("text-primary", tokens().textPrimary) : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["13"],
                    fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                    color: active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr(t.labelKey)}
                </Text>
              </Button>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <AppPopover
            open={rangeMenuOpen()}
            onOpenChange={({ open }) => rangeMenuOpen.set(open)}
            align="end"
            placement="bottom"
            popupStyle={{ width: 120, padding: SPACE["1"] }}
            trigger={
              <Button
                testID={`team-usage-range-${days()}`}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  width: 96,
                  height: 28,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {trVars("teamUsage.range.days", { count: days() })}
                </Text>
                <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              {(USAGE_TIME_RANGES as readonly UsageTimeRange[]).map((r) => (
                <Button
                  testID={`team-usage-range-opt-${r}`}
                  onPress={() => {
                    days.set(r);
                    rangeMenuOpen.set(false);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.sm,
                    backgroundColor: days() === r ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {trVars("team.org.usage.rangeDaysLong", { count: r })}
                  </Text>
                </Button>
              ))}
            </View>
          </AppPopover>

          <AppPopover
            open={projectMenuOpen()}
            onOpenChange={({ open }) => projectMenuOpen.set(open)}
            align="end"
            placement="bottom"
            popupStyle={{ width: 180, padding: SPACE["1"] }}
            trigger={
              <Button
                testID="team-usage-project-all"
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  width: 180,
                  height: 28,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    color: themeColor("text-primary", tokens().textPrimary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {projectId()
                    ? (spaceProjects().find((p) => p.id === projectId())?.name ?? tr("team.org.usage.allProjects"))
                    : tr("team.org.usage.allProjects")}
                </Text>
                <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              <Button
                onPress={() => {
                  projectId.set("");
                  projectMenuOpen.set(false);
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm, justifyContent: "center" }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.org.usage.allProjects")}
                </Text>
              </Button>
              <Each of={spaceProjects()} key={(p) => p.id}>
                {(p) => (
                  <Button
                    onPress={() => {
                      projectId.set(p().id);
                      projectMenuOpen.set(false);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
                  >
                    <ProjectIcon value={p().icon} size={14} />
                    <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {p().name}
                    </Text>
                  </Button>
                )}
              </Each>
            </View>
          </AppPopover>
          <If when={Boolean(projectId())}>
            <Button
              testID="team-usage-project-clear"
              accessibilityLabel={tr("team.org.usage.clearProject")}
              tooltip={beatriceTooltip(tr("team.org.usage.clearProject"))}
              onPress={() => projectId.set("")}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                width: 24,
                height: 24,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="x" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </If>
        </View>
      </View>

      {/* Main centered content container: max-w-6xl mx-auto p-6 (+12px right scrollbar-gutter parity) gap-3.5 */}
      <View
        style={{
          width: "100%",
          maxWidth: 1152,
          alignSelf: "center",
          paddingTop: SPACE["6"],
          paddingBottom: SPACE["6"],
          paddingLeft: SPACE["6"],
          paddingRight: SPACE["6"] + 12,
          gap: SPACE["3.5"],
        }}
      >
        {/* Initial loading skeleton */}
        <If when={!spaceUsageLoaded() && spaceUsageLoading() && connectionMode() === "real"}>
          <View testID="team-usage-skeleton" style={{ gap: SPACE["3.5"] }}>
            <View style={{ ...props.cardStyle(), backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated), padding: SPACE["4"], gap: SPACE["3"] }}>
              <View style={{ width: 96, height: 14, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }} />
              <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                {[0, 1, 2, 3].map(() => (
                  <View style={{ flex: 1, height: 76, borderRadius: RADIUS.lg, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }} />
                ))}
              </View>
            </View>
            <View style={{ ...props.cardStyle(), backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated), height: 220, padding: SPACE["4"] }} />
          </View>
        </If>

        {/* Initial error replaces body */}
        <If when={!spaceUsageLoaded() && Boolean(spaceUsageError()) && connectionMode() === "real"}>
          <View
            testID="team-usage-error-banner"
            style={{
              ...props.cardStyle(),
              borderColor: themeColor("error-border", tokens().destructive),
              padding: SPACE["6"],
              alignItems: "center",
              justifyContent: "center",
              gap: SPACE["3"],
            }}
          >
            <Text style={{ fontSize: FONT["13"], color: themeColor("error-fg", tokens().destructive) }}>
              {`${tr("team.org.usage.loadFailed")}: ${spaceUsageError() ?? ""}`}
            </Text>
            <Button
              testID="team-usage-retry-btn"
              onPress={triggerReload}
              style={{
                paddingHorizontal: SPACE["3"],
                paddingVertical: SPACE["1.5"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.org.usage.retry")}
              </Text>
            </Button>
          </View>
        </If>

        {/* Non-blocking error banner when refreshing existing loaded data */}
        <If when={spaceUsageLoaded() && Boolean(spaceUsageError())}>
          <View
            testID="team-usage-error-banner"
            style={{
              ...props.cardStyle(),
              borderColor: themeColor("error-border", tokens().destructive),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ fontSize: FONT["13"], color: themeColor("error-fg", tokens().destructive) }}>
              {`${tr("team.org.usage.loadFailed")}: ${spaceUsageError() ?? ""}`}
            </Text>
            <Button
              testID="team-usage-retry-btn"
              onPress={triggerReload}
              style={{
                paddingHorizontal: SPACE["2.5"],
                paddingVertical: 4,
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.org.usage.retry")}
              </Text>
            </Button>
          </View>
        </If>

        {/* Errors subtab */}
        <If when={subTab() === "errors" && (spaceUsageLoaded() || connectionMode() === "demo")}>
          <TeamUsageErrorsPanel days={days()} narrow={oneColumn()} onReveal={props.onReveal} />
        </If>

        {/* Overview subtab */}
        <If when={subTab() === "usage" && (spaceUsageLoaded() || connectionMode() === "demo")}>
          {/* Card 1: Totals (4 flat surface-chip tiles) */}
          <View
            style={{
              ...props.cardStyle(),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              borderColor: themeColor("border-default", tokens().borderDefault),
              padding: SPACE["4"],
              gap: SPACE["3"],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, lineHeight: 21, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("teamUsage.kpi.title")}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {trVars("teamUsage.range.days", { count: days() })}
              </Text>
            </View>
            {(() => {
              const kpis = [
                {
                  val: !unpriced() ? formatUsageUsd(totals().cost_usd) : hasTokens() ? tr("team.org.usage.kpiUnpriced") : "—",
                  muted: unpriced(),
                  label: trVars("team.org.usage.kpiCostRange", { count: days() }),
                  hint: unpriced() && hasTokens() ? tr("team.org.usage.kpiUnpricedHint") : " ",
                },
                {
                  val: hasTokens() ? formatCompactTokens(totalUsageTokens(totals())) : "—",
                  muted: false,
                  label: trVars("team.org.usage.kpiTokensRange", { count: days() }),
                  hint: hasTokens()
                    ? trVars("team.org.usage.kpiTokensHint", {
                        input: formatCompactTokens(totals().input_tokens),
                        output: formatCompactTokens(totals().output_tokens),
                      })
                    : " ",
                },
                {
                  val: formatUsageDuration(totals().total_seconds, isZh()),
                  muted: false,
                  label: trVars("team.org.usage.kpiDurationRange", { count: days() }),
                  hint: trVars("team.org.usage.runsUnit", { count: totals().run_count }),
                },
                {
                  val: String(totals().run_count),
                  muted: false,
                  label: trVars("team.org.usage.kpiRunsRange", { count: days() }),
                  hint: trVars("team.org.usage.kpiRunsHint", {
                    failed: totals().failed_count,
                    issues: totals().issue_count,
                  }),
                },
              ];
              const renderTile = (kpi: (typeof kpis)[number]) => (
                <View style={{ flex: 1, minWidth: 0, paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["2.5"], borderRadius: RADIUS.lg, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), gap: 2 }}>
                  <Text
                    style={{
                      fontSize: FONT.base,
                      fontWeight: WEIGHT.medium,
                      lineHeight: 22.4,
                      color: kpi.muted
                        ? themeColor("text-secondary", tokens().textSecondary)
                        : themeColor("text-primary", tokens().textPrimary),
                    }}
                  >
                    {kpi.val}
                  </Text>
                  <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {kpi.label}
                  </Text>
                  <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {kpi.hint}
                  </Text>
                </View>
              );
              return (
                <If
                  when={compactKpiGrid()}
                  else={
                    <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                      {kpis.map(renderTile)}
                    </View>
                  }
                >
                  <View style={{ gap: SPACE["2"] }}>
                    <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                      {renderTile(kpis[0])}
                      {renderTile(kpis[1])}
                    </View>
                    <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                      {renderTile(kpis[2])}
                      {renderTile(kpis[3])}
                    </View>
                  </View>
                </If>
              );
            })()}
          </View>

          {/* Card 2: Trend Bar Chart (upstream BarChart.tsx) */}
          <View
            testID="team-usage-trend-chart"
            style={{
              ...props.cardStyle(),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              borderColor: themeColor("border-default", tokens().borderDefault),
              padding: SPACE["4"],
              gap: SPACE["3"],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, lineHeight: 21, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.org.usage.trendHeading")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
                <If when={availableGrains().length > 1}>
                  <Segments
                    dense
                    name={tr("teamUsage.trend.grain")}
                    value={activeGrain()}
                    options={[
                      { value: "daily", label: tr("team.org.usage.grainDaily"), testID: "team-usage-grain-daily" },
                      { value: "weekly", label: tr("team.org.usage.grainWeekly"), testID: "team-usage-grain-weekly" },
                    ]}
                    onChange={(next) => grain.set(next)}
                  />
                </If>
                <Segments
                  dense
                  name={tr("team.org.usage.metricSelector")}
                  value={activeMetric()}
                  options={[
                    { value: "cost", label: tr("team.org.usage.metricCost"), testID: "team-usage-metric-cost" },
                    { value: "tokens", label: tr("team.org.usage.metricTokens"), testID: "team-usage-metric-tokens" },
                    { value: "time", label: tr("team.org.usage.metricTime"), testID: "team-usage-metric-time" },
                    { value: "runs", label: tr("team.org.usage.metricRuns"), testID: "team-usage-metric-runs" },
                  ]}
                  onChange={(next) => pickedMetric.set(next)}
                />
              </View>
            </View>

            {/* Upstream BarChart.tsx:66-76 wraps legend (mb-2, h-18) + plot in one container without extra card gap */}
            <View>
            <If when={!compactKpiGrid() || (activeMetric() === "runs" && maxTrendValue() > 0) || Boolean(hoveredReadout())}>
              <View style={{ height: 18, marginBottom: SPACE["2"], flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {hoveredReadout()}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], opacity: activeMetric() === "runs" && maxTrendValue() > 0 ? 1 : 0 }}>
                  {[
                    { color: barAccentColor(), label: tr("team.org.usage.seriesCompleted") },
                    { color: themeColor("error-fg", tokens().destructive), label: tr("team.org.usage.seriesFailed") },
                    { color: themeColor("text-tertiary", tokens().textTertiary), label: tr("team.org.usage.seriesCancelled") },
                  ].map((s) => (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: s.color }} />
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{s.label}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </If>

            {/* Chart plot area with Y-axis ticks, grid lines, bars, and X-axis date ticks */}
            <View style={{ flexDirection: "row", gap: 6 }}>
              <If when={chartScale().ticks.length > 0}>
                <View style={{ width: 40, height: 140, position: "relative", flexShrink: 0 }}>
                  {chartScale().ticks.map((v) => {
                    const topY = Math.max(0, Math.round(140 - (v / chartScale().top) * 140) - 6);
                    return (
                      <Text
                        style={{
                          position: "absolute",
                          right: 0,
                          top: topY,
                          fontSize: FONT["11"],
                          lineHeight: 12,
                          numberOfLines: 1,
                          color: themeColor("text-tertiary", tokens().textTertiary),
                        }}
                      >
                        {formatChartVal(v)}
                      </Text>
                    );
                  })}
                </View>
              </If>

              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ height: 140, position: "relative" }}>
                  {chartScale().ticks.map((v) => (
                    <View
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        bottom: Math.round((v / chartScale().top) * 140),
                        height: 1,
                        backgroundColor: themeColor("border-default", tokens().borderDefault),
                        opacity: 0.5,
                      }}
                    />
                  ))}
                  <View
                    onMouseLeave={() => hoveredBarIdx.set(null)}
                    style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "flex-end", gap: 3 }}
                  >
                    <Each of={trendBuckets()} key={(b) => b.key}>
                      {(b, idx) => {
                        const totalH = () =>
                          chartScale().top > 0 && b().value > 0
                            ? Math.max(3, Math.round((b().value / chartScale().top) * 140))
                            : 2;
                        const parts = () => b().parts;
                        const barOpacity = () =>
                          hoveredBarIdx() === null || hoveredBarIdx() === idx() ? 1 : 0.55;
                        return (
                          <View
                            onMouseEnter={() => hoveredBarIdx.set(idx())}
                            style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "flex-end", height: 140, opacity: barOpacity() }}
                          >
                            <If
                              when={activeMetric() === "runs" && Boolean(parts()) && b().value > 0}
                              else={
                                <View
                                  style={{
                                    width: "100%",
                                    maxWidth: 28,
                                    height: totalH(),
                                    borderRadius: 2,
                                    backgroundColor:
                                      b().value > 0
                                        ? barAccentColor()
                                        : themeColor("surface-chip", tokens().surfaceChip),
                                  }}
                                />
                              }
                            >
                              <View style={{ width: "100%", maxWidth: 28, height: totalH(), borderRadius: 2, overflow: "hidden", justifyContent: "flex-end" }}>
                                <If when={(parts()?.[2] ?? 0) > 0}>
                                  <View style={{ flexGrow: parts()![2], width: "100%", backgroundColor: themeColor("text-tertiary", tokens().textTertiary) }} />
                                </If>
                                <If when={(parts()?.[1] ?? 0) > 0}>
                                  <View style={{ flexGrow: parts()![1], width: "100%", backgroundColor: themeColor("error-fg", tokens().destructive) }} />
                                </If>
                                <If when={(parts()?.[0] ?? 0) > 0}>
                                  <View style={{ flexGrow: parts()![0], width: "100%", backgroundColor: barAccentColor() }} />
                                </If>
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                  <If when={maxTrendValue() === 0}>
                    <View
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr(`team.org.usage.trendEmpty.${activeMetric()}`)}
                      </Text>
                    </View>
                  </If>
                </View>

                {/* X-axis 3 date ticks (first / mid / last) */}
                <If when={trendBuckets().length > 0}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {trendBuckets()[0]?.label ?? ""}
                    </Text>
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {trendBuckets()[Math.floor((trendBuckets().length - 1) / 2)]?.label ?? ""}
                    </Text>
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {trendBuckets()[trendBuckets().length - 1]?.label ?? ""}
                    </Text>
                  </View>
                </If>
              </View>
            </View>
            </View>
          </View>

          {/* Card 3: Leaderboard (upstream UsagePage.tsx:335-480) */}
          <TeamUsageLeaderboardCard
            cardStyle={props.cardStyle}
            spaceId={currentSpaceId}
            days={days}
            projectId={projectId}
            onClearProject={() => projectId.set("")}
            isEmpty={isEmpty}
            unpriced={unpriced}
            employees={() => ov().by_employee}
            squads={() => ov().by_squad ?? []}
            barAccentColor={barAccentColor}
            onOpenEmployee={openEmployee}
          />
        </If>
      </View>
    </View>
  );
}
