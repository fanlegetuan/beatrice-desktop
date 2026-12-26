/**
 * [INPUT]:  The person whose page is open (`openMemberId`), the lists of the space.
 * [OUTPUT]: Who it is, the digital employees that belong to them, and the issues given to them or made by them.
 * [POS]:    `src/features/team/`. Upstream: `pages/MemberDetailPage.tsx`, `members/MemberBits.tsx`.
 */
import { Text, View, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trCount } from "../../i18n";
import { activeSpaceId, credentials, openTeamSpaceSettings } from "../../state/appStore";
import { openCreateIssueDialog } from "../../state/createIssueDialogStore";
import { openMemberId } from "../../state/memberPageStore";
import { openTeamThing } from "../../state/teamPlaces";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamSpaceMember } from "../../transport/types";
import { SettingsSegmentedControl } from "../settings/settingsRowStyles";
import { paint } from "../settings/SettingsKit";
import { ROLE_ICON } from "./memberRoles";
import { PageBar, pageStyle } from "./PageBar";
import { SettledIssueList } from "./SettledIssueList";
import { TeamEmptyState } from "./TeamNavBits";
import { LargeAvatar } from "./employees/EmployeeDialogs";
import { nameOf } from "./employees/employeeDraft";
import { isEmployeeArchived } from "./employeesChatModel";
import { ActorFace } from "./squads/SquadFace";

export function MemberPage(): JSX.Element {
  const member = () => spaceMembers().find((other) => other.user_id === openMemberId());
  const name = () => member()?.display_name || member()?.username || "";
  return (
    <View testID="team-member-page" style={pageStyle()}>
      <PageBar back={tr("teamSpaces.member.breadcrumb")} backTestID="team-member-back" onBack={() => openTeamSpaceSettings(activeSpaceId(), "members")} title={name()} />
      <If when={member()} else={<TeamEmptyState testID="team-member-missing" icon="circle-user" title={tr("teamSpaces.member.notFound")} hint={tr("teamSpaces.member.notFoundHint")} />}>
        {(shown) => (
          <Each of={[shown().user_id]} key={(id) => id}>
            {(id) => (
              <View style={{ flex: 1, minHeight: 0, gap: SPACE["5"], paddingHorizontal: SPACE["6"], paddingVertical: SPACE["6"] }}>
                <Head member={shown()} name={name()} />
                <Work userId={id()} name={name()} />
              </View>
            )}
          </Each>
        )}
      </If>
    </View>
  );
}

function Head(props: { member: TeamSpaceMember; name: string }): JSX.Element {
  const own = () =>
    spaceEmployees()
      .filter((employee) => employee.owner_id === props.member.user_id && !isEmployeeArchived(employee))
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  return (
    <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "flex-start", gap: SPACE["4"] }}>
      <LargeAvatar kind="member" name={props.name} avatar={props.member.avatar} />
      <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["3"], rowGap: SPACE["1"] }}>
          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["20"], fontWeight: WEIGHT.semibold, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
            <Icon name={ROLE_ICON[props.member.role] ?? "circle-user"} size={13} color={paint.primary()} />
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamSpaces.roles.${props.member.role}`)}</Text>
          </View>
          <If when={props.member.user_id === credentials()?.userId}>
            <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamSpaces.members.you")}</Text>
          </If>
        </View>
        <If when={own().length > 0}>
          <View testID="team-member-employees" style={{ marginTop: SPACE["1"], flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["2"], rowGap: SPACE["1"] }}>
            <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{trCount("teamSpaces.member.employees", own().length)}</Text>
            <Each of={own()} key={(employee) => employee.id}>
              {(employee) => (
                <Button
                  testID={`team-member-employee-${employee().id}`}
                  onPress={() => openTeamThing("employee", employee().id)}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ maxWidth: 192, flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2, paddingLeft: 2, paddingRight: SPACE["2"], borderRadius: RADIUS.full, backgroundColor: paint.chip() }}
                >
                  <ActorFace type="employee" id={employee().id} name={nameOf(employee())} size={20} />
                  <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(employee())}</Text>
                </Button>
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}

function Work(props: { userId: string; name: string }): JSX.Element {
  const { userId } = props;
  const scope = signal<"assigned" | "created">("assigned");
  return (
    <View style={{ flex: 1, minHeight: 0, gap: SPACE["3"] }}>
      <View style={{ flexShrink: 0, flexDirection: "row" }}>
        <SettingsSegmentedControl
          ariaLabel={tr("teamSpaces.member.work.label")}
          value={scope()}
          options={(["assigned", "created"] as const).map((value) => ({ value, label: tr(`teamSpaces.member.work.${value}`), testID: `team-member-work-${value}` }))}
          onValueChange={(next) => scope.set(next)}
        />
      </View>
      {/* Each of the two starts without a search and without a selection. */}
      <Each of={[scope()]} key={(which) => which}>
        {(which) => {
          const made = untracked(which) === "created";
          return (
            <SettledIssueList
              testID="team-member-work"
              view="member"
              fixed={made ? "creator" : "assignee"}
              holds={(issue) => (made ? issue.creator_type !== "employee" && issue.creator_id === userId : issue.assignee_type === "member" && issue.assignee_id === userId)}
              empty={tr(`teamSpaces.member.work.empty.${made ? "created" : "assigned"}`)}
              onCreate={() => openCreateIssueDialog(made ? {} : { assigneeType: "member", assigneeId: userId, assigneeName: props.name })}
            />
          );
        }}
      </Each>
    </View>
  );
}
