/**
 * [INPUT]:  The usage overview of the open space, the chosen days, and whether the page is narrow.
 * [OUTPUT]: `TeamUsageErrorsPanel`: failed runs in figures, over time, by reason and by digital employee; a row lists its runs below.
 * [POS]:    `src/features/team/`, a tab of `TeamUsageView.tsx`. Upstream: `pages/UsagePage.tsx` (`ErrorsTab`).
 */
import { Text, View, computed, effect, signal, untracked, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { spaceUsageOverview } from "../../state/teamP1Store";
import { blendInto } from "../../theme/oklch";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { Segments } from "./AutopilotFormParts";
import { USAGE_MIN_RATE_SAMPLE, USAGE_RESTRICTED_ID, bucketizeUsage, dayKeysWindow, formatTeamFailureReason, grainsForDays, sortFailureOffenders, type UsageGrain } from "./orgPagesModel";
import { TeamAvatarBadge } from "./TeamNavBits";
import { UsageFailedRuns } from "./UsageFailedRuns";
import { UsageCard, UsageErrorBars, UsageFigure } from "./UsageParts";
import { failureSummary, hiddenOf, rateText, runsOf, type FailingEmployee, type FailureGroup } from "./usageErrors";

/** How much of the red each reason gets, the most frequent first. */
const REASON_SHARES = [0.48, 0.86, 0.72, 0.3, 0.6, 0.38, 1];
const reasonColor = (index: number): string => blendInto(paint.error(), paint.elevated(), REASON_SHARES[index % REASON_SHARES.length]!);

const COUNT_WIDTH = 56;
const RATE_WIDTH = 64;
/** Below the name: chevron, face and the gaps before it. */
const REASON_INDENT = 52;

const nameOf = (employee: Pick<FailingEmployee, "id" | "name">): string =>
  employee.id === USAGE_RESTRICTED_ID ? tr("teamUsage.leaderboard.restricted") : employee.name || tr("teamUsage.leaderboard.deleted");

function HeadCell(props: { text: string; width?: number; strong?: boolean }): JSX.Element {
  return (
    <Text
      style={{ ...(props.width ? { width: props.width, flexShrink: 0, textAlign: "right" } : { flex: 1, minWidth: 0 }), fontSize: FONT.xs, lineHeight: 18, fontWeight: WEIGHT.medium, color: props.strong ? paint.primary() : paint.secondary(), numberOfLines: 1 }}
    >
      {props.text}
    </Text>
  );
}

function NumberCell(props: { text: string; width: number; color: string; strong?: boolean }): JSX.Element {
  return <Text style={{ width: props.width, flexShrink: 0, textAlign: "right", fontVariant: ["tabular-nums"], fontSize: FONT["13"], fontWeight: props.strong ? WEIGHT.medium : WEIGHT.normal, color: props.color }}>{props.text}</Text>;
}

/** A line of a table; its runs are listed below while it is open. */
function GroupRow(props: { testID: string; label: string; open: boolean; hints: readonly string[]; onPress: () => void; children?: JSX.Element }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={`${props.label} · ${tr("teamUsage.errors.showRuns")}`}
      accessibilityState={{ expanded: props.open }}
      tooltip={beatriceTooltip([tr("teamUsage.errors.showRuns"), ...props.hints].join(" · "))}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "center", paddingVertical: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border(), backgroundColor: props.open ? paint.hover() : "transparent" }}
    >
      {props.children}
    </Button>
  );
}

const Chevron = (props: { open: boolean }): JSX.Element => <Icon name={props.open ? "chevron-down" : "chevron-right"} size={13} color={paint.tertiary()} />;
const Dot = (props: { color: string }): JSX.Element => <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 2, backgroundColor: props.color }} />;
const Nothing = (): JSX.Element => <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamUsage.errors.none")}</Text>;

export function TeamUsageErrorsPanel(props: { days: number; narrow: boolean; onReveal?: (node: ViewRef) => void }): JSX.Element {
  const sortBy = signal<"failed" | "rate">("failed");
  const grain = signal<UsageGrain>("daily");
  const group = signal<FailureGroup | null>(null);
  let runsCard: ViewRef | null = null;

  const summary = computed(() => failureSummary(spaceUsageOverview()));
  const employees = computed(() => sortFailureOffenders(summary().byEmployee, sortBy()));
  const reasons = computed(() => summary().byReason.map((row, index) => ({ ...row, label: formatTeamFailureReason(row.reason, tr), index })));
  const grains = () => grainsForDays(props.days);
  const activeGrain = (): UsageGrain => (grains().includes(grain()) ? grain() : grains()[0]!);
  const buckets = computed(() => bucketizeUsage(dayKeysWindow(props.days), (day) => summary().byDate.get(day) ?? 0, activeGrain()));
  const worst = () => summary().byEmployee[0];

  const isOpen = (kind: FailureGroup["kind"], key: string): boolean => group()?.kind === kind && group()?.key === key;
  const toggle = (next: FailureGroup): void => group.set(isOpen(next.kind, next.key) ? null : next);
  const groupTitle = (open: FailureGroup): string => trVars("teamUsage.errors.runsTitle", { filter: open.kind === "reason" ? formatTeamFailureReason(open.key, tr) : open.name });
  /** Said when not all of them can be listed. */
  const shownHint = (of: FailureGroup, total: number): string[] => {
    const shown = runsOf(spaceUsageOverview().failed_runs, of).length;
    return shown < total ? [trVars("teamUsage.errors.visibleOf", { shown, total })] : [];
  };

  // Other days or another project may have none of the open group.
  effect(() => {
    const open = group();
    if (!open) return;
    const there = open.kind === "reason" ? summary().byReason.some((row) => row.reason === open.key) : summary().byEmployee.some((row) => row.id === open.key);
    if (!there) untracked(() => group.set(null));
  });
  effect(() => {
    if (!group()) return;
    const waiting = setTimeout(() => runsCard && props.onReveal?.(runsCard), 50);
    return () => clearTimeout(waiting);
  });

  return (
    <View testID="team-usage-errors-panel" style={{ gap: SPACE["3.5"] }}>
      <UsageCard title={tr("teamUsage.kpi.title")} note={trVars("teamUsage.range.days", { count: props.days })}>
        <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
          <UsageFigure value={String(summary().failed)} label={trVars("teamUsage.errors.failed", { count: props.days })} note={trVars("teamUsage.errors.failedHint", { total: summary().total })} />
          <UsageFigure value={rateText(summary().failed, summary().total, 1)} label={tr("teamUsage.errors.rate")} />
          <UsageFigure
            value={String(summary().byEmployee.length)}
            label={trVars("teamUsage.errors.affected", { count: props.days })}
            note={worst() ? trVars("teamUsage.errors.affectedHint", { name: nameOf(worst()!), count: worst()!.failed }) : undefined}
          />
        </View>
      </UsageCard>

      <UsageCard
        testID="team-errors-trend"
        title={tr("teamUsage.errors.trend")}
        actions={
          // The card stays as high where there is nothing to choose.
          <View style={{ opacity: grains().length > 1 ? 1 : 0, pointerEvents: grains().length > 1 ? "auto" : "none" }}>
            <Segments
              dense
              name={tr("teamUsage.trend.grain")}
              value={activeGrain()}
              options={[
                { value: "daily", label: tr("teamUsage.trend.daily"), testID: "team-errors-grain-daily" },
                { value: "weekly", label: tr("teamUsage.trend.weekly"), testID: "team-errors-grain-weekly" },
              ]}
              onChange={(next) => grain.set(next)}
            />
          </View>
        }
      >
        <UsageErrorBars buckets={buckets()} emptyText={tr("teamUsage.errors.none")} />
      </UsageCard>

      <View style={{ flexDirection: props.narrow ? "column" : "row", gap: SPACE["3.5"] }}>
        <UsageCard testID="team-usage-errors-mix" fill={!props.narrow} title={tr("teamUsage.errors.mix")} note={summary().failed > 0 ? trVars("teamUsage.errors.mixCount", { count: summary().failed }) : undefined}>
          <If when={reasons().length > 0} else={<Nothing />}>
            <View style={{ gap: SPACE["2"] }}>
              <View style={{ height: 8, borderRadius: RADIUS.full, overflow: "hidden", flexDirection: "row", backgroundColor: paint.chip() }}>
                <Each of={reasons()} key={(row) => row.reason}>
                  {(row) => <View style={{ height: 8, flexGrow: row().count, flexBasis: 0, backgroundColor: reasonColor(row().index) }} />}
                </Each>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["4"], rowGap: SPACE["1"] }}>
                <Each of={reasons()} key={(row) => row.reason}>
                  {(row) => (
                    <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                      <Dot color={reasonColor(row().index)} />
                      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 18, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{row().label}</Text>
                      <Text style={{ flexShrink: 0, fontVariant: ["tabular-nums"], fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary() }}>{String(row().count)}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
            <View>
              <View style={{ flexDirection: "row", paddingBottom: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}>
                <HeadCell text={tr("teamUsage.errors.colReason")} />
                <HeadCell text={tr("teamUsage.errors.colFailed")} width={COUNT_WIDTH} />
              </View>
              <Each of={reasons()} key={(row) => row.reason}>
                {(row) => {
                  const mine = (): FailureGroup => ({ kind: "reason", key: row().reason });
                  const open = () => isOpen("reason", row().reason);
                  return (
                    <GroupRow testID={`team-errors-reason-${row().reason}`} label={row().label} open={open()} hints={shownHint(mine(), row().count)} onPress={() => toggle(mine())}>
                      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <Dot color={reasonColor(row().index)} />
                        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{row().label}</Text>
                        <Chevron open={open()} />
                      </View>
                      <NumberCell text={String(row().count)} width={COUNT_WIDTH} color={paint.error()} />
                    </GroupRow>
                  );
                }}
              </Each>
            </View>
          </If>
        </UsageCard>

        <UsageCard
          fill={!props.narrow}
          title={tr("teamUsage.errors.byEmployee")}
          actions={
            <If when={employees().length > 0}>
              <Segments
                dense
                name={tr("teamUsage.errors.sortLabel")}
                value={sortBy()}
                options={[
                  { value: "failed", label: tr("teamUsage.errors.sortFailed"), testID: "team-errors-sort-failed" },
                  { value: "rate", label: tr("teamUsage.errors.sortRate"), testID: "team-errors-sort-rate" },
                ]}
                onChange={(next) => sortBy.set(next)}
              />
            </If>
          }
        >
          <If when={employees().length > 0} else={<Nothing />}>
            <View>
              <View style={{ flexDirection: "row", paddingBottom: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}>
                <HeadCell text={tr("teamUsage.leaderboard.employee")} />
                <HeadCell text={tr("teamUsage.errors.colFailed")} width={COUNT_WIDTH} />
                <View tooltip={beatriceTooltip(tr("teamUsage.errors.colRunsHint"))}>
                  <HeadCell text={tr("teamUsage.errors.colRuns")} width={COUNT_WIDTH} />
                </View>
                <HeadCell text={tr("teamUsage.errors.rate")} width={RATE_WIDTH} strong={sortBy() === "rate"} />
              </View>
              <Each of={employees()} key={(row) => row.id}>
                {(row) => {
                  const mine = (): FailureGroup => ({ kind: "employee", key: row().id, name: nameOf(row()) });
                  const open = () => isOpen("employee", row().id);
                  const few = () => row().total < USAGE_MIN_RATE_SAMPLE;
                  const hints = () => [...shownHint(mine(), row().failed), ...(few() ? [trVars("teamUsage.errors.smallSample", { count: USAGE_MIN_RATE_SAMPLE })] : [])];
                  return (
                    <GroupRow testID={`team-errors-emp-${row().id}`} label={nameOf(row())} open={open()} hints={hints()} onPress={() => toggle(mine())}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                          <Chevron open={open()} />
                          <View style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                            <If when={row().id === USAGE_RESTRICTED_ID} else={<TeamAvatarBadge kind="employee" id={row().id} name={nameOf(row())} size="md" />}>
                              <View style={{ width: 24, height: 24, flexShrink: 0, borderRadius: RADIUS.md, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
                                <Icon name="lock" size={13} color={paint.tertiary()} />
                              </View>
                            </If>
                            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], color: row().id === USAGE_RESTRICTED_ID ? paint.secondary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(row())}</Text>
                          </View>
                        </View>
                        <Text style={{ marginLeft: REASON_INDENT, fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{formatTeamFailureReason(row().topReason, tr)}</Text>
                      </View>
                      <NumberCell text={String(row().failed)} width={COUNT_WIDTH} color={paint.error()} strong />
                      <NumberCell text={String(row().total)} width={COUNT_WIDTH} color={paint.primary()} />
                      <NumberCell text={rateText(row().failed, row().total, 0)} width={RATE_WIDTH} color={few() ? paint.tertiary() : paint.primary()} />
                    </GroupRow>
                  );
                }}
              </Each>
            </View>
          </If>
        </UsageCard>
      </View>

      <If when={group()}>
        {(open) => (
          <View ref={(node: ViewRef) => void (runsCard = node)}>
            <UsageFailedRuns
              title={groupTitle(open())}
              runs={runsOf(spaceUsageOverview().failed_runs, open())}
              hidden={hiddenOf(spaceUsageOverview().failed_runs, open())}
              onClose={() => group.set(null)}
            />
          </View>
        )}
      </If>
    </View>
  );
}
