/**
 * [INPUT]:  A squad and the issues of the space.
 * [OUTPUT]: The eight issues given to it that changed last, or all of them as the issue pages list them.
 * [POS]:    `src/features/team/squads/`. Upstream: `squads/SquadRecentWork.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../../i18n";
import { openCreateIssueDialog } from "../../../state/createIssueDialogStore";
import { openTeamThing } from "../../../state/teamPlaces";
import { spaceStatuses } from "../../../state/teamSpaceSettingsStore";
import { spaceIssues } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamIssueSummary, TeamSquadDetail } from "../../../transport/types";
import { Hint, PillButton, paint } from "../../settings/SettingsKit";
import { SettledIssueList } from "../SettledIssueList";
import { IssueStatusSvgIcon } from "../issueBoardStyleHelpers";
import { relativeTime } from "../relativeTime";

const RECENT = 8;

export function SquadRecentWork(props: { squad: TeamSquadDetail }): JSX.Element {
  const all = signal(false);
  const holds = (issue: TeamIssueSummary): boolean => issue.assignee_type === "squad" && issue.assignee_id === props.squad.id;
  const issues = () =>
    spaceIssues()
      .filter(holds)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const create = (): void => openCreateIssueDialog({ assigneeType: "squad", assigneeId: props.squad.id, assigneeName: props.squad.name });
  return (
    <View testID="team-squad-work" style={{ gap: SPACE["3"] }}>
      <View style={{ minHeight: 24, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamSquads.work.title")}</Text>
        <If when={issues().length > 0}>
          <PillButton testID="team-squad-work-all" size="xs" tone="quiet" label={tr(`teamSquads.work.${all() ? "collapse" : "viewAll"}`)} onPress={() => all.set(!all())} />
        </If>
      </View>
      <If
        when={all()}
        else={
          <If
            when={issues().length > 0}
            else={
              <View
                testID="team-squad-work-empty"
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderStyle: "dashed", borderColor: paint.cardBorder() }}
              >
                <View style={{ flex: 1, minWidth: 120 }}>
                  <Hint size={FONT["13"]} text={tr("teamSquads.work.empty")} />
                </View>
                <If when={!props.squad.archived_at}>
                  <PillButton testID="team-squad-work-create" size="sm" icon="plus" label={tr("teamSquads.work.create")} onPress={create} />
                </If>
              </View>
            }
          >
            <View>
              <Each of={issues().slice(0, RECENT)} key={(issue) => issue.id}>
                {(issue) => (
                  <Button
                    testID={`team-squad-work-${issue().id}`}
                    onPress={() => openTeamThing("issue", issue().id)}
                    hoverStyle={{ backgroundColor: paint.hover() }}
                    style={{ minHeight: 36, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
                  >
                    <IssueStatusSvgIcon statusKey={issue().status_key} statusCategory={issue().status_category} color={spaceStatuses().find((status) => status.key === issue().status_key)?.color} />
                    <Hint text={issue().identifier} color={paint.tertiary()} />
                    <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{issue().title}</Text>
                    <If when={!Number.isNaN(Date.parse(issue().updated_at))}>
                      <Hint text={relativeTime(issue().updated_at)} color={paint.tertiary()} />
                    </If>
                  </Button>
                )}
              </Each>
            </View>
          </If>
        }
      >
        <View style={{ height: 560 }}>
          <SettledIssueList testID="team-squad-issues" view="squad" fixed="assignee" holds={holds} empty={tr("teamSquads.work.empty")} onCreate={create} />
        </View>
      </If>
    </View>
  );
}
