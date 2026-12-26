/**
 * [INPUT]:  The runs of an issue.
 * [OUTPUT]: In its title bar who is at work on it, orange while someone is; resting on it lists them with their times, pressing goes to the run.
 * [POS]:    `src/features/team/`, in `IssueDetailTopBar`. Upstream: `issues/detail/AgentActivityChip.tsx`.
 */
import { Text, View, computed, type JSX } from "nsh";
import { Button } from "nsh/base";
import { AppHoverCard } from "../../components/ui/AppHoverCard";
import { tr, trVars } from "../../i18n";
import { blend, fade } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueRunItem } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { TeamAvatarBadge } from "./TeamNavBits";
import { createNow, isRunUnderWay, runElapsed, shortDuration } from "./teamTime";

interface Person {
  id: string;
  name: string;
  working: boolean;
  run: TeamIssueRunItem;
}

/** Who has a run under way, those who work before those who wait. */
export function peopleAtWork(runs: readonly TeamIssueRunItem[]): Person[] {
  const people = new Map<string, Person>();
  for (const run of runs) {
    if (!isRunUnderWay(run) || run.status === "deferred") continue;
    const id = run.employee_id ?? run.employee_name;
    const working = run.status === "running";
    const known = people.get(id);
    if (!known || (working && !known.working)) people.set(id, { id, name: run.employee_name, working, run });
  }
  return [...people.values()].sort((a, b) => Number(b.working) - Number(a.working));
}

export function IssueWorkingChip(props: { runs: readonly TeamIssueRunItem[]; onOpen: (run: TeamIssueRunItem) => void }): JSX.Element {
  const people = computed(() => peopleAtWork(props.runs));
  const working = () => people().some((person) => person.working);
  const now = createNow(1_000, () => people().length > 0);
  const many = () => trVars(working() ? "teamIssues.agentActivity.workingMany" : "teamIssues.agentActivity.queuedMany", { count: people().length });
  const label = () => (people().length === 1 ? trVars(working() ? "teamIssues.agentActivity.workingOne" : "teamIssues.agentActivity.queuedOne", { name: people()[0]!.name }) : many());
  const orange = () => themeColor("warning-accent", paint.warning());
  const text = (busy: boolean) => (busy ? blend(orange(), paint.primary(), 0.75) : paint.secondary());
  return (
    <If when={people().length > 0}>
      <AppHoverCard
        placement="bottom"
        trigger={
          <Button
            testID="team-issue-working-chip"
            accessibilityLabel={`${label()} · ${tr("teamIssues.agentActivity.open")}`}
            onPress={() => props.onOpen(people()[0]!.run)}
            hoverStyle={{ backgroundColor: working() ? fade(orange(), 0.22) : paint.hover() }}
            style={{ height: 28, maxWidth: 288, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingLeft: SPACE["1"], paddingRight: SPACE["2.5"], borderRadius: RADIUS.full, backgroundColor: working() ? fade(orange(), 0.14) : paint.chip() }}
          >
            <Each of={people().slice(0, 3)} key={(person) => person.id}>{(person) => <TeamAvatarBadge name={person().name} id={person().id} kind="employee" size={18} />}</Each>
            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: text(working()), numberOfLines: 1, textOverflow: "ellipsis" }}>{label()}</Text>
          </Button>
        }
      >
        <View style={{ minWidth: 220, gap: SPACE["2"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{many()}</Text>
          <Each of={people()} key={(person) => person.id}>
            {(person) => (
              <Button accessibilityLabel={trVars("teamIssues.agentActivity.jump", { name: person().name })} onPress={() => props.onOpen(person().run)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.md }}>
                <TeamAvatarBadge name={person().name} id={person().id} kind="employee" size="sm" />
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{person().name}</Text>
                <Text style={{ fontSize: FONT.xs, color: text(person().working) }}>{tr(person().working ? "teamIssues.agentActivity.running" : "teamIssues.agentActivity.queued")}</Text>
                <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{shortDuration(runElapsed(person().run, now()) ?? 0)}</Text>
              </Button>
            )}
          </Each>
        </View>
      </AppHoverCard>
    </If>
  );
}
