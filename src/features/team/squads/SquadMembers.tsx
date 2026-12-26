/**
 * [INPUT]:  The members of a squad and what they do now.
 * [OUTPUT]: A card for each: who it is and in what part, the issue it works on, when it was last active; what can be done with
 *           it behind "…" and on a right click. Above them the ways to more members.
 * [POS]:    `src/features/team/squads/`. Upstream: `squads/SquadMembersTab.tsx`, `squads/AddSquadMemberDialog.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, OptionsPicker, type PickerOption } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { openNewEmployee } from "../../../state/employeePageStore";
import { openTeamThing } from "../../../state/teamPlaces";
import { spaceMembers, spaceStatuses } from "../../../state/teamSpaceSettingsStore";
import { activeTeamNav } from "../../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { SquadMemberStatusEntry } from "../../../transport/teamP2/orgSpaceApi";
import type { TeamSquadDetail, TeamSquadMemberDetail } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Hint, PillButton, TextField, paint } from "../../settings/SettingsKit";
import { nameOf } from "../employees/employeeDraft";
import { IssueStatusSvgIcon } from "../issueBoardStyleHelpers";
import { relativeTime } from "../relativeTime";
import { EditInPlace } from "./EditInPlace";
import { ActorFace } from "./SquadFace";
import { addToSquad, employeesToAdd, removeFromSquad, saveMemberRole, saveSquad } from "./squadActions";

export const memberKey = (member: { member_type: string; member_id: string }): string => `${member.member_type}:${member.member_id}`;

export function SquadMembers(props: { squad: TeamSquadDetail; members: readonly TeamSquadMemberDetail[]; statuses: readonly SquadMemberStatusEntry[]; canManage: boolean }): JSX.Element {
  const adding = signal(false);
  const newEmployee = (): void => {
    const { id } = props.squad;
    activeTeamNav.set("employees");
    openNewEmployee(null, id);
  };
  return (
    <View testID="team-squad-members" style={{ gap: SPACE["4"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 120 }}>
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamSquads.members.title")}</Text>
          <Hint text={trCount("teamSquads.members.count", props.members.length)} />
        </View>
        <If when={props.canManage}>
          <PillButton testID="team-squad-new-employee" size="sm" icon="plus" label={tr("teamSquads.members.createEmployee")} onPress={newEmployee} />
          <PillButton testID="team-squad-add-member" size="sm" icon="user-plus" label={tr("teamSquads.members.add")} onPress={() => adding.set(true)} />
        </If>
      </View>
      <View style={{ gap: SPACE["2"] }}>
        <Each of={props.members} key={memberKey}>
          {(member) => <MemberCard squad={props.squad} member={member()} status={props.statuses.find((other) => memberKey(other) === memberKey(member()))} canManage={props.canManage} />}
        </Each>
      </View>
      <If when={adding()}>
        <AddMemberDialog squad={props.squad} members={props.members} onClose={() => adding.set(false)} />
      </If>
    </View>
  );
}

function MemberCard(props: { squad: TeamSquadDetail; member: TeamSquadMemberDetail; status?: SquadMemberStatusEntry; canManage: boolean }): JSX.Element {
  const open = signal(false);
  const id = () => props.member.member_id;
  const isEmployee = () => props.member.member_type === "employee";
  const isLeader = () => isEmployee() && id() === props.squad.leader_id;
  const mayLead = () => props.canManage && isEmployee() && !isLeader() && props.status?.status !== "archived";
  const mayRemove = () => props.canManage && !isLeader();
  const issue = () => props.status?.active_issues[0];
  const more = () => (props.status?.active_issues.length ?? 0) - 1;
  const lastActive = () => (props.status?.last_active_at && props.status.status !== "working" ? props.status.last_active_at : null);
  const openIt = (): void => openTeamThing(isEmployee() ? "employee" : "member", id());
  const items = (): JSX.Element => (
    <>
      <If when={isEmployee()}>
        <AppMenuItem testID={`team-squad-member-view-${id()}`} label={tr("teamSquads.members.viewEmployee")} onSelect={openIt} />
      </If>
      <If when={mayLead()}>
        <AppMenuItem testID={`team-squad-member-lead-${id()}`} label={tr("teamSquads.members.makeLeader")} onSelect={() => void saveSquad(props.squad, { leader_id: id() }, tr("teamSquads.toasts.leaderUpdated"))} />
      </If>
      <If when={mayRemove()}>
        <AppMenuItem testID={`team-squad-member-remove-${id()}`} destructive label={tr("teamSquads.members.remove")} onSelect={() => void removeFromSquad(props.squad, props.member)} />
      </If>
    </>
  );
  const chip = (): JSX.Element => (
    <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 1, borderRadius: RADIUS.sm, backgroundColor: themeColor("warning-bg-soft", activeTheme().tokens.surfaceChip) }}>
      <Icon name="crown" size={11} color={paint.warning()} />
      <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.warning() }}>{tr("teamSquads.members.leader")}</Text>
    </View>
  );
  const card = (): JSX.Element => (
    <View testID={`team-squad-member-${id()}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], padding: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }}>
      <ActorFace type={props.member.member_type} id={id()} name={props.member.name} size={32} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["2"], rowGap: 2 }}>
          <Button testID={`team-squad-member-name-${id()}`} onPress={openIt} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, minWidth: 0 }}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.member.name}</Text>
          </Button>
          <Hint text={tr(`teamSquads.memberType.${props.member.member_type}`)} color={paint.tertiary()} />
          <If when={isLeader()}>{chip()}</If>
          <If when={props.status?.status}>
            {(status) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: status() === "working" ? "#f97316" : paint.tertiary() }} />
                <Hint text={tr(`teamSquads.status.${status()}`)} />
              </View>
            )}
          </If>
        </View>
        <View style={{ marginTop: 2 }}>
          <EditInPlace
            testID={`team-squad-member-role-${id()}`}
            value={isLeader() && props.member.role === "leader" ? "" : props.member.role}
            editable={props.canManage}
            mayBeEmpty
            maxLength={256}
            label={trVars("teamSquads.members.roleLabel", { name: props.member.name })}
            empty={tr("teamSquads.members.roleEmpty")}
            placeholder={tr("teamSquads.members.rolePlaceholder")}
            onSave={(role) => void saveMemberRole(props.squad, props.member, role)}
          />
        </View>
        <If when={issue()}>
          {(at) => (
            <View style={{ marginTop: 4, flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Button testID={`team-squad-member-issue-${id()}`} onPress={() => openTeamThing("issue", at().issue_id)} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                <IssueStatusSvgIcon
                  size={12}
                  statusKey={at().issue_status}
                  statusCategory={spaceStatuses().find((status) => status.key === at().issue_status)?.category}
                  color={spaceStatuses().find((status) => status.key === at().issue_status)?.color}
                />
                <Hint text={at().identifier} />
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{at().title}</Text>
              </Button>
              <If when={more() > 0}>
                <Hint text={`· ${trVars("teamSquads.members.moreIssues", { count: more() })}`} />
              </If>
            </View>
          )}
        </If>
        <If when={lastActive()}>{(when) => <Hint text={trVars("teamSquads.members.lastActive", { time: relativeTime(when()) })} color={paint.tertiary()} />}</If>
      </View>
      <If when={isEmployee() || mayRemove()}>
        <AppMenu
          open={open()}
          onOpenChange={({ open: next }) => open.set(next)}
          trigger={
            <Button
              testID={`team-squad-member-menu-${id()}`}
              accessibilityLabel={trVars("teamSquads.members.menu", { name: props.member.name })}
              hoverStyle={{ backgroundColor: paint.hover() }}
              style={{ width: 24, height: 24, flexShrink: 0, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="more-horizontal" size={14} color={paint.secondary()} />
            </Button>
          }
        >
          {items()}
        </AppMenu>
      </If>
    </View>
  );
  return (
    <AppContextMenu disabled={!isEmployee() && !mayRemove()} row={card()}>
      {items()}
    </AppContextMenu>
  );
}

function AddMemberDialog(props: { squad: TeamSquadDetail; members: readonly TeamSquadMemberDetail[]; onClose: () => void }): JSX.Element {
  const picked = signal("");
  const role = signal("");
  const open = signal(false);
  const busy = signal(false);
  const options = (): PickerOption[] => {
    const there = new Set(props.members.map(memberKey));
    const option = (type: "member" | "employee", id: string, label: string, group: string): PickerOption => ({ value: `${type}:${id}`, label, group, icon: () => <ActorFace type={type} id={id} name={label} size={20} /> });
    return [
      ...spaceMembers().filter((person) => person.kind !== "ai").map((person) => option("member", person.user_id, person.display_name || person.username, tr("teamSquads.addMember.members"))),
      ...employeesToAdd().map((employee) => option("employee", employee.id, nameOf(employee), tr("teamSquads.addMember.employees"))),
    ].filter((entry) => !there.has(entry.value));
  };
  const chosen = () => options().find((entry) => entry.value === picked());
  async function submit(): Promise<void> {
    const who = chosen();
    if (!who || busy()) return;
    busy.set(true);
    const type = who.value.startsWith("employee:") ? "employee" : "member";
    if (await addToSquad(props.squad, { type, id: who.value.slice(type.length + 1), role: role().trim() })) props.onClose();
    else busy.set(false);
  }
  return (
    <SettingsDialog
      testID="team-squad-add-member-dialog"
      title={tr("teamSquads.addMember.title")}
      width={440}
      busy={busy()}
      // Escape closes the list first.
      onClose={() => (open() ? open.set(false) : props.onClose())}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-squad-add-member"
          cancel={tr("teamSquads.common.cancel")}
          submit={tr("teamSquads.addMember.add")}
          busy={busy()}
          disabled={!chosen()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <OptionsPicker
        testID="team-squad-add-member-picker"
        open={open()}
        onOpenChange={(next) => open.set(next && !busy())}
        width={400}
        placeholder={tr("teamSquads.addMember.search")}
        options={options()}
        selected={picked()}
        onSelect={(value) => picked.set(value)}
        trigger={
          <Button
            testID="team-squad-add-member-trigger"
            accessibilityLabel={tr("teamSquads.create.membersPlaceholder")}
            style={{ width: 408, maxWidth: "100%", height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}
          >
            <If when={chosen()?.icon}>{(icon) => icon()()}</If>
            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: chosen() ? paint.primary() : paint.tertiary(), numberOfLines: 1 }}>{chosen()?.label ?? tr("teamSquads.create.membersPlaceholder")}</Text>
            <Icon name="chevron-down" size={14} color={paint.tertiary()} />
          </Button>
        }
      />
      <TextField testID="team-squad-add-member-role" label={tr("teamSquads.addMember.role")} placeholder={tr("teamSquads.addMember.rolePlaceholder")} maxLength={256} value={role()} onChange={(value) => role.set(value)} />
    </SettingsDialog>
  );
}
