/**
 * Team Space Usage Leaderboard Card (Employees | Squads) aligned 1:1 with upstream UsagePage.tsx:335-480.
 */
import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { isChinese, tr, trVars } from "../../i18n";
import { spaceEmployees, spaceSquads } from "../../state/teamStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SpaceUsageOverviewPayload } from "../../transport/teamP1Client";
import { Segments } from "./AutopilotFormParts";

type EmployeeUsageRow = SpaceUsageOverviewPayload["by_employee"][number];
type SquadUsageRow = NonNullable<SpaceUsageOverviewPayload["by_squad"]>[number];
import {
  USAGE_RESTRICTED_ID,
  formatCompactTokens,
  formatUsageDuration,
  formatUsageUsd,
  totalUsageTokens,
  usageMetricValue,
  type UsageMetric,
  type UsageTimeRange,
} from "./orgPagesModel";
import { TeamAvatarBadge, TeamNoMatches } from "./TeamNavBits";

export interface TeamUsageLeaderboardCardProps {
  cardStyle: () => Record<string, unknown>;
  spaceId: () => string;
  days: () => UsageTimeRange;
  projectId: () => string;
  onClearProject: () => void;
  isEmpty: () => boolean;
  unpriced: () => boolean;
  employees: () => readonly EmployeeUsageRow[];
  squads: () => readonly SquadUsageRow[];
  barAccentColor: () => string;
  onOpenEmployee: (empId: string) => void;
}

const METRIC_LABEL_KEY: Record<UsageMetric, Parameters<typeof tr>[0]> = {
  cost: "team.org.usage.metricCost",
  tokens: "team.org.usage.metricTokens",
  time: "team.org.usage.metricTime",
  runs: "team.org.usage.metricRuns",
};

export function TeamUsageLeaderboardCard(props: TeamUsageLeaderboardCardProps) {
  const tokens = () => activeTheme().tokens;
  const isZh = () => isChinese();
  const lbKind = signal<"employees" | "squads">("employees");
  const lbSort = signal<UsageMetric>("tokens");
  const lbShowAll = signal(false);
  const expandedSquadIds = signal<string[]>([]);

  const sortKeys = (): UsageMetric[] =>
    props.unpriced() ? ["tokens", "time", "runs"] : ["cost", "tokens", "time", "runs"];

  const effectiveLbSort = (): UsageMetric =>
    props.unpriced() && lbSort() === "cost" ? "tokens" : lbSort();

  const sortedEmployees = () => {
    const s = effectiveLbSort();
    return [...props.employees()].sort((a, b) => usageMetricValue(s, b) - usageMetricValue(s, a));
  };

  const sortedSquads = () => {
    const s = effectiveLbSort();
    return [...props.squads()].sort((a, b) => usageMetricValue(s, b) - usageMetricValue(s, a));
  };

  function toggleSquadExpand(squadId: string): void {
    expandedSquadIds.update((prev) =>
      prev.includes(squadId) ? prev.filter((x) => x !== squadId) : [...prev, squadId],
    );
  }

  return (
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
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("team.org.usage.byEmployee")}
        </Text>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {trVars("teamUsage.range.days", { count: props.days() })}
        </Text>
      </View>

      <If
        when={!props.isEmpty()}
        else={
          props.projectId() ? (
            <TeamNoMatches
              title={tr("team.org.usage.emptyProject")}
              hint={tr("team.org.usage.emptyProjectBody")}
              hasFilters
              onReset={props.onClearProject}
            />
          ) : (
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.org.usage.emptyYet")}
            </Text>
          )
        }
      >
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ alignSelf: "flex-start" }}>
            <Segments
              name={tr("team.org.usage.lbTitle")}
              value={lbKind()}
              options={[
                { value: "employees", label: tr("team.org.usage.lbEmployees"), testID: "team-usage-lb-kind-employees" },
                { value: "squads", label: tr("team.org.usage.lbSquads"), testID: "team-usage-lb-kind-squads" },
              ]}
              onChange={(next) => lbKind.set(next)}
            />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"], marginBottom: SPACE["3"] }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.org.usage.compareBy")}
            </Text>
            <Segments
              dense
              name={tr("team.org.usage.compareBy")}
              value={effectiveLbSort()}
              options={sortKeys().map((k) => ({
                value: k,
                label: tr(METRIC_LABEL_KEY[k]),
                testID: `team-usage-lb-sort-${k}`,
              }))}
              onChange={(next) => lbSort.set(next)}
            />
          </View>

          <If when={lbKind() === "employees"}>
            <View style={{ width: "100%" }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingBottom: SPACE["2"],
                  borderBottomWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                }}
              >
                {/* Upstream UsagePage.tsx:421-427: `table-fixed` with w-[180px] name col and equal flex-1 distribution across remaining 5 cols */}
                <Text style={{ width: 180, flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.org.usage.colEmployee")}
                </Text>
                <Text style={{ flex: 1, minWidth: 120, paddingLeft: SPACE["3"], fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.org.usage.colRelative")}
                </Text>
                <If when={!props.unpriced()}>
                  <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "cost" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                    {`${tr("team.org.usage.metricCost")}${effectiveLbSort() === "cost" ? " ↓" : ""}`}
                  </Text>
                </If>
                <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "tokens" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${tr("team.org.usage.metricTokens")}${effectiveLbSort() === "tokens" ? " ↓" : ""}`}
                </Text>
                <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "time" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${tr("team.org.usage.colDuration")}${effectiveLbSort() === "time" ? " ↓" : ""}`}
                </Text>
                <Text style={{ flex: 1, minWidth: 64, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "runs" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${tr("team.org.usage.metricRuns")}${effectiveLbSort() === "runs" ? " ↓" : ""}`}
                </Text>
              </View>

              <Each
                of={lbShowAll() ? sortedEmployees() : sortedEmployees().slice(0, 10)}
                key={(e) => e.employee_id}
              >
                {(emp) => {
                  const maxVal = () => Math.max(1, ...sortedEmployees().map((r) => usageMetricValue(effectiveLbSort(), r)));
                  const pct = () => Math.min(100, Math.round((usageMetricValue(effectiveLbSort(), emp()) / maxVal()) * 100));
                  const isRestricted = () => emp().employee_id === USAGE_RESTRICTED_ID;
                  const isDeleted = () => !isRestricted() && !emp().name;
                  const displayName = () =>
                    isRestricted()
                      ? tr("team.org.usage.lbRestricted")
                      : emp().name || tr("team.org.usage.deletedEmployee");
                  return (
                    <Button
                      testID={`team-usage-lb-emp-${emp().employee_id}`}
                      disabled={isRestricted() || isDeleted()}
                      onPress={() => props.onOpenEmployee(emp().employee_id)}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        paddingVertical: SPACE["2"],
                        borderBottomWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <View style={{ width: 180, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], minWidth: 0 }}>
                        <If
                          when={isRestricted()}
                          else={
                            <TeamAvatarBadge
                              name={displayName()}
                              avatar={spaceEmployees().find((e) => e.id === emp().employee_id)?.avatar}
                              kind="employee"
                              size="md"
                            />
                          }
                        >
                          <View style={{ width: 24, height: 24, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), alignItems: "center", justifyContent: "center" }}>
                            <Icon name="lock" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                          </View>
                        </If>
                        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], color: isRestricted() || isDeleted() ? themeColor("text-tertiary", tokens().textTertiary) : themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                            {displayName()}
                          </Text>
                          <If when={Boolean(emp().archived)}>
                            <Text style={{ fontSize: FONT["11"], paddingHorizontal: 4, paddingVertical: 1, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                              {tr("team.org.usage.archivedBadge")}
                            </Text>
                          </If>
                        </View>
                      </View>
                      <View style={{ flex: 1, minWidth: 120, paddingLeft: SPACE["3"], flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                        <View style={{ flex: 1, height: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), flexDirection: "row", overflow: "hidden" }}>
                          <View style={{ flexGrow: Math.max(0.01, pct()), height: 6, borderRadius: RADIUS.full, backgroundColor: props.barAccentColor() }} />
                          <View style={{ flexGrow: Math.max(0, 100 - pct()), height: 6 }} />
                        </View>
                        <Text style={{ width: 36, textAlign: "right", fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {`${pct()}%`}
                        </Text>
                      </View>
                      <If when={!props.unpriced()}>
                        <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                          {formatUsageUsd(emp().cost_usd ?? 0)}
                        </Text>
                      </If>
                      <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {totalUsageTokens(emp()) > 0 ? formatCompactTokens(totalUsageTokens(emp())) : "—"}
                      </Text>
                      <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {(emp().total_seconds ?? 0) > 0 ? formatUsageDuration(emp().total_seconds ?? 0, isZh()) : "—"}
                      </Text>
                      <Text style={{ flex: 1, minWidth: 64, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {String(emp().run_count)}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
              <If when={sortedEmployees().length > 10}>
                <Button
                  testID="team-usage-lb-show-all"
                  onPress={() => lbShowAll.set(!lbShowAll())}
                  style={{ alignSelf: "flex-start", marginTop: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 4, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {lbShowAll() ? tr("team.org.usage.lbShowLess") : tr("team.org.usage.lbShowAll")}
                  </Text>
                </Button>
              </If>
            </View>
          </If>

          <If when={lbKind() === "squads"}>
            <If
              when={sortedSquads().length > 0}
              else={
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.org.usage.emptySquads")}
                </Text>
              }
            >
              <View style={{ width: "100%" }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingBottom: SPACE["2"],
                    borderBottomWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                  }}
                >
                  <Text style={{ width: 180, flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.org.usage.lbSquads")}
                  </Text>
                  <Text style={{ flex: 1, minWidth: 120, paddingLeft: SPACE["3"], fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.org.usage.colRelative")}
                  </Text>
                  <If when={!props.unpriced()}>
                    <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "cost" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                      {`${tr("team.org.usage.metricCost")}${effectiveLbSort() === "cost" ? " ↓" : ""}`}
                    </Text>
                  </If>
                  <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "tokens" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                    {`${tr("team.org.usage.metricTokens")}${effectiveLbSort() === "tokens" ? " ↓" : ""}`}
                  </Text>
                  <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "time" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                    {`${tr("team.org.usage.colDuration")}${effectiveLbSort() === "time" ? " ↓" : ""}`}
                  </Text>
                  <Text style={{ flex: 1, minWidth: 64, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: effectiveLbSort() === "runs" ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary) }}>
                    {`${tr("team.org.usage.metricRuns")}${effectiveLbSort() === "runs" ? " ↓" : ""}`}
                  </Text>
                </View>
                <Each of={lbShowAll() ? sortedSquads() : sortedSquads().slice(0, 10)} key={(sq) => sq.squad_id}>
                  {(sq) => {
                    const expanded = () => expandedSquadIds().includes(sq().squad_id);
                    const squadName = () =>
                      spaceSquads().find((s) => s.id === sq().squad_id)?.name ?? sq().squad_id;
                    const maxSqVal = () => Math.max(1, ...sortedSquads().map((r) => usageMetricValue(effectiveLbSort(), r)));
                    const pct = () => Math.min(100, Math.round((usageMetricValue(effectiveLbSort(), sq()) / maxSqVal()) * 100));
                    const sortedMembers = () =>
                      [...(sq().members ?? [])].sort((a, b) => usageMetricValue(effectiveLbSort(), b) - usageMetricValue(effectiveLbSort(), a));
                    return (
                      <View>
                        <Button
                          testID={`team-usage-lb-squad-${sq().squad_id}`}
                          onPress={() => toggleSquadExpand(sq().squad_id)}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            paddingVertical: SPACE["2"],
                            borderBottomWidth: 1,
                            borderColor: themeColor("border-default", tokens().borderDefault),
                          }}
                        >
                          <View style={{ width: 180, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], minWidth: 0 }}>
                            <Icon name={expanded() ? "chevron-down" : "chevron-right"} size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            <TeamAvatarBadge name={squadName()} kind="squad" size="sm" />
                            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                              {squadName()}
                            </Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 120, paddingLeft: SPACE["3"], flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                            <View style={{ flex: 1, height: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), flexDirection: "row", overflow: "hidden" }}>
                              <View style={{ flexGrow: Math.max(0.01, pct()), height: 6, borderRadius: RADIUS.full, backgroundColor: props.barAccentColor() }} />
                              <View style={{ flexGrow: Math.max(0, 100 - pct()), height: 6 }} />
                            </View>
                            <Text style={{ width: 36, textAlign: "right", fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                              {`${pct()}%`}
                            </Text>
                          </View>
                          <If when={!props.unpriced()}>
                            <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                              {formatUsageUsd(sq().cost_usd ?? 0)}
                            </Text>
                          </If>
                          <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {totalUsageTokens(sq()) > 0 ? formatCompactTokens(totalUsageTokens(sq())) : "—"}
                          </Text>
                          <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {(sq().total_seconds ?? 0) > 0 ? formatUsageDuration(sq().total_seconds ?? 0, isZh()) : "—"}
                          </Text>
                          <Text style={{ flex: 1, minWidth: 64, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {String(sq().run_count ?? 0)}
                          </Text>
                        </Button>
                        <If when={expanded()}>
                          <Each of={sortedMembers()} key={(m) => m.employee_id}>
                            {(m) => {
                              const mPct = () => {
                                const sqTotal = Math.max(1, usageMetricValue(effectiveLbSort(), sq()));
                                return Math.min(100, Math.round((usageMetricValue(effectiveLbSort(), m()) / sqTotal) * 100));
                              };
                              return (
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    paddingVertical: SPACE["1.5"],
                                    borderBottomWidth: 1,
                                    borderColor: themeColor("border-default", tokens().borderSubtle),
                                  }}
                                >
                                  <View style={{ width: 180, flexShrink: 0, paddingLeft: SPACE["6"], flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], minWidth: 0 }}>
                                    <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                      {resolveActorName(props.spaceId(), "employee", m().employee_id, m().employee_id)}
                                    </Text>
                                  </View>
                                  <View style={{ flex: 1, minWidth: 120, paddingLeft: SPACE["3"], flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                                    <View style={{ flex: 1, height: 4, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-chip", tokens().surfaceChip), flexDirection: "row", overflow: "hidden" }}>
                                      <View style={{ flexGrow: Math.max(0.01, mPct()), height: 4, borderRadius: RADIUS.full, backgroundColor: props.barAccentColor(), opacity: 0.7 }} />
                                      <View style={{ flexGrow: Math.max(0, 100 - mPct()), height: 4 }} />
                                    </View>
                                    <Text style={{ width: 36, textAlign: "right", fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                      {`${mPct()}%`}
                                    </Text>
                                  </View>
                                  <If when={!props.unpriced()}>
                                    <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                      {formatUsageUsd(m().cost_usd ?? 0)}
                                    </Text>
                                  </If>
                                  <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                    {totalUsageTokens(m()) > 0 ? formatCompactTokens(totalUsageTokens(m())) : "—"}
                                  </Text>
                                  <Text style={{ flex: 1, minWidth: 72, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                    {(m().total_seconds ?? 0) > 0 ? formatUsageDuration(m().total_seconds ?? 0, isZh()) : "—"}
                                  </Text>
                                  <Text style={{ flex: 1, minWidth: 64, paddingLeft: SPACE["3"], textAlign: "right", fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                    {String(m().run_count ?? 0)}
                                  </Text>
                                </View>
                              );
                            }}
                          </Each>
                        </If>
                      </View>
                    );
                  }}
                </Each>
                <If when={sortedSquads().length > 10}>
                  <Button
                    testID="team-usage-lb-squads-show-all"
                    onPress={() => lbShowAll.set(!lbShowAll())}
                    style={{ alignSelf: "flex-start", marginTop: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 4, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {lbShowAll() ? tr("team.org.usage.lbShowLess") : tr("team.org.usage.lbShowAll")}
                    </Text>
                  </Button>
                </If>
              </View>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
