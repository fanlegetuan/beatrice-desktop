/**
 * [INPUT]:  The issues of a list as it is shown now.
 * [OUTPUT]: "2 working · 1 failed" with the faces of who works. Pressed it lists them: who is at which issue and for how long, which failed and
 *           with what; either can be shown alone. With failures only, a press shows those alone. Nothing if there are neither.
 * [POS]:    `src/features/team/`, in the bar above a list of issues. Upstream: `RunsChip` in `issue-views/FilterExtras.tsx`.
 */
import { Scroll, Text, View, computed, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip } from "../../components/ui";
import { tr, trCount } from "../../i18n";
import { runsAtIssues } from "../../state/spaceRuns";
import { blend } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { IconButton, openRunLog } from "./IssueCommentCard";
import { peopleAtWork } from "./IssueWorkingChip";
import { TeamAvatarBadge } from "./TeamNavBits";
import type { IssueViewConfig } from "./issueViewsModel";
import { createNow, runElapsed, shortDuration } from "./teamTime";

export function IssueRunsChip(props: {
  issues: readonly TeamIssueSummary[];
  /** The list is narrowed, so these are not all. */
  narrowed: boolean;
  config: IssueViewConfig;
  failedOnly: boolean;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
  onToggleFailedOnly: () => void;
  onOpenIssue: (issueId: string) => void;
}): JSX.Element {
  const open = signal(false);
  const rows = computed(() => props.issues.flatMap((issue) => (runsAtIssues().has(issue.id) ? [{ issue, runs: runsAtIssues().get(issue.id)! }] : [])));
  const working = () => rows().filter((row) => row.runs.working.length > 0);
  const failed = () => rows().filter((row) => row.runs.failed);
  const people = computed(() => peopleAtWork(working().flatMap((row) => row.runs.working)));
  const onlyWorking = () => Boolean(props.config.filters.working);
  const toggleWorking = () => props.onPatchConfig({ filters: { ...props.config.filters, working: !onlyWorking() || undefined, idle: undefined } });
  const orange = () => blend(themeColor("warning-accent", paint.warning()), paint.primary(), 0.75);
  const now = createNow(1_000, open);

  const chip = (press: (() => void) | null, on: boolean): JSX.Element => (
    <Button
      testID="team-issues-runs-chip"
      accessibilityState={{ expanded: open(), selected: on }}
      tooltip={beatriceTooltip(people().map((person) => person.name).join("、") || tr("teamIssueViews.filter.failedHint"))}
      onPress={press ?? undefined}
      hoverStyle={{ opacity: 0.85 }}
      style={{ height: 28, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: on ? paint.tertiary() : "transparent", backgroundColor: paint.chip() }}
    >
      <If when={people().length > 0}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Each of={people().slice(0, 3)} key={(person) => person.id}>
            {(person, at) => (
              <View style={{ marginLeft: at() > 0 ? -7 : 0 }}>
                <TeamAvatarBadge name={person().name} id={person().id} kind="employee" size={16} />
              </View>
            )}
          </Each>
        </View>
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: orange() }}>{trCount("teamIssueViews.filter.runsWorking", people().length)}</Text>
      </If>
      <If when={people().length > 0 && failed().length > 0}>
        <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>·</Text>
      </If>
      <If when={failed().length > 0}>
        <Icon name="triangle-alert" size={12} color={paint.error()} />
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.error() }}>{trCount("teamIssueViews.filter.runsFailed", failed().length)}</Text>
      </If>
      <If when={props.narrowed}>
        <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{`· ${tr("teamIssueViews.filter.runsScopeNote")}`}</Text>
      </If>
    </Button>
  );
  const heading = (label: string, count: number, on: boolean, toggle: () => void, testID: string): JSX.Element => (
    <View style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"] }}>
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{label}</Text>
      <Text style={{ flex: 1, fontSize: FONT.xs, color: paint.tertiary() }}>{String(count)}</Text>
      <Button testID={testID} accessibilityState={{ selected: on }} onPress={toggle} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6, borderRadius: RADIUS.md, backgroundColor: on ? paint.chip() : "transparent" }}>
        <If when={on}>
          <Icon name="check" size={12} color={paint.primary()} />
        </If>
        <Text style={{ fontSize: FONT.xs, color: on ? paint.primary() : paint.secondary() }}>{tr("teamIssueViews.filter.runsOnly")}</Text>
      </Button>
    </View>
  );
  const line = (issue: TeamIssueSummary, before: JSX.Element, after: JSX.Element): JSX.Element => (
    <Button
      testID={`team-issues-runs-row-${issue.id}`}
      onPress={() => {
        open.set(false);
        props.onOpenIssue(issue.id);
      }}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
    >
      {before}
      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{issue.identifier}</Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{issue.title}</Text>
      {after}
    </Button>
  );

  return (
    <If
      when={people().length > 0}
      else={
        <If
          when={failed().length > 0}
          else={
            <If when={onlyWorking()}>
              <Button testID="team-issues-runs-idle" tooltip={beatriceTooltip(tr("teamIssueViews.filter.workingHint"))} onPress={toggleWorking} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border() }}>
                <Icon name="bot" size={12} color={paint.tertiary()} />
                <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssueViews.filter.workingIdle")}</Text>
              </Button>
            </If>
          }
        >
          {chip(props.onToggleFailedOnly, props.failedOnly)}
        </If>
      }
    >
      <AppPopover open={open()} onOpenChange={({ open: next }) => open.set(next)} placement="bottom" align="start" popupStyle={{ width: 384, padding: SPACE["1"] }} trigger={chip(null, onlyWorking() || props.failedOnly)}>
        <Scroll style={{ maxHeight: 420 }}>
          <If when={props.narrowed}>
            <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamIssueViews.filter.runsScopeFiltered")}</Text>
          </If>
          {heading(tr("teamIssueViews.filter.runsWorkingSection"), people().length, onlyWorking(), toggleWorking, "team-issues-runs-only-working")}
          <Each of={working()} key={(row) => row.issue.id}>
            {(row) =>
              line(
                row().issue,
                <View style={{ flexShrink: 0, flexDirection: "row" }}>
                  <Each of={peopleAtWork(row().runs.working).slice(0, 2)} key={(person) => person.id}>{(person) => <TeamAvatarBadge name={person().name} id={person().id} kind="employee" size="sm" />}</Each>
                </View>,
                <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{shortDuration(Math.max(0, ...row().runs.working.map((run) => runElapsed(run, now()) ?? 0)))}</Text>,
              )
            }
          </Each>
          <If when={failed().length > 0}>
            {heading(tr("teamIssueViews.filter.runsFailedSection"), failed().length, props.failedOnly, props.onToggleFailedOnly, "team-issues-runs-only-failed")}
            <Each of={failed()} key={(row) => row.issue.id}>
              {(row) => line(row().issue, <Icon name="triangle-alert" size={14} color={paint.error()} />, <IconButton label={tr("teamIssueViews.filter.runsLog")} icon="scroll-text" onPress={() => openRunLog(row().runs.failed!.id)} />)}
            </Each>
          </If>
        </Scroll>
      </AppPopover>
    </If>
  );
}
