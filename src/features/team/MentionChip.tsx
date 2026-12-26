/**
 * [INPUT]:  Someone or something mentioned in a text, by kind and id (`mention://…`), and what the text calls it.
 * [OUTPUT]: `MentionChip`: its name; an issue with its status, number and title, a project with its sign, a goal with its status, all as
 *           they are now. The pointer resting on one opens a card about it. `WebLinkCard`: the address of a link, to copy or open.
 *           Known only by name while asked for, and if it is gone.
 * [POS]:    `src/features/team/`, for `TeamMarkdown.tsx` and the replies in Solo. Upstream: `comments/{MentionChip,MentionHoverCard}.tsx`,
 *           `employees/EmployeeProfileCard.tsx`, `members/MemberBits.tsx`.
 */
import { Clipboard, Text, View, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppHoverCard, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { openTeamMention, teamMention } from "../../state/issueRefs";
import { openTeamThing, type TeamThing } from "../../state/teamPlaces";
import { readTeamRef, spaceDirectory, teamRef, type SpaceDirectory, type TeamRef, type TeamRefKind } from "../../state/teamRefs";
import { spaceActiveRuns } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { ROLE_ICON } from "./memberRoles";
import { ProjectIcon } from "./ProjectIcon";
import { TeamAvatarBadge } from "./TeamNavBits";
import { engineDisplayLabel, isEmployeeArchived, workloadOf } from "./employeesChatModel";
import { nameOf } from "./employees/employeeDraft";
import { workloadText } from "./employees/runModel";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon, formatTeamPriorityLabel } from "./issueBoardStyleHelpers";
import { localizedStatusName } from "./statusNames";

const WIDEST = 288;
const CARD = 320;
const FACE = 18;

const GOAL_LOOK: Record<string, { key: string; category: string; color: string }> = {
  achieved: { key: "done", category: "done", color: "#3b82f6" },
  cancelled: { key: "cancelled", category: "closed", color: "#6b7280" },
};
const RUNNING = { key: "in_progress", category: "started", color: "#f59e0b" };

const GoalStatusIcon = (props: { status: string; size: number }): JSX.Element => {
  const look = () => GOAL_LOOK[props.status] ?? RUNNING;
  return <IssueStatusSvgIcon statusKey={look().key} statusCategory={look().category} color={look().color} size={props.size} />;
};

const statusOf = (ref: TeamRef) => spaceDirectory(ref.spaceId)?.statuses.find((status) => status.key === ref.status);
const isRef = (kind: TeamThing): kind is TeamRefKind => kind === "issue" || kind === "project" || kind === "goal";

/** What stands in a comment, without its marks. */
export const plainPreview = (markdown: string): string =>
  markdown
    .replace(/\[@?([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*>`_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export interface MentionProps {
  url: string;
  kind: TeamThing;
  id: string;
  label: string;
  /** Of the text around it. */
  fontSize: number;
  lineHeight: number;
}

/** For links of a text; `null` for any that is no mention. */
export function mentionChip(url: string, label: string, type: { bodySize: number; bodyLineHeight: number }): JSX.Element | null {
  const named = teamMention(url);
  return named && <MentionChip url={url} kind={named.kind} id={named.id} label={label} fontSize={type.bodySize} lineHeight={type.bodyLineHeight} />;
}

export function MentionChip(props: MentionProps): JSX.Element {
  const ref = () => (isRef(props.kind) ? teamRef(props.kind, props.id) : undefined);
  const name = () => ref()?.title || props.label;
  const words = () => [ref()?.identifier, name()].filter(Boolean).join(" ");
  const chip = (
    <Button
      testID="team-mention"
      role="link"
      accessibilityLabel={words()}
      onPress={() => openTeamMention(props.url)}
      hoverStyle={{ opacity: 0.78 }}
      style={{ maxWidth: WIDEST, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4, borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}
    >
      <If when={ref()}>
        {(known) => (
          <>
            <If when={props.kind === "issue"}>
              <IssueStatusSvgIcon statusKey={known().status} statusCategory={known().statusCategory} color={statusOf(known())?.color} size={14} />
              <Text style={{ flexShrink: 0, fontSize: props.fontSize, lineHeight: props.lineHeight, fontWeight: WEIGHT.medium, color: paint.primary() }}>{known().identifier || props.label}</Text>
            </If>
            <If when={props.kind === "project"}>
              <ProjectIcon value={known().icon} size={13} />
            </If>
            <If when={props.kind === "goal"}>
              <GoalStatusIcon status={known().status} size={14} />
            </If>
          </>
        )}
      </If>
      <If when={props.kind !== "issue" || !ref() || ref()?.title}>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: props.fontSize, lineHeight: props.lineHeight, ...(props.kind === "issue" && ref() ? {} : { fontWeight: WEIGHT.medium }), color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
      </If>
    </Button>
  );
  return <View copyText={words()}>{hasCard(props.kind) ? <Resting trigger={chip} card={<Card {...props} />} /> : chip}</View>;
}

const hasCard = (kind: TeamThing): boolean => isRef(kind) || kind === "employee" || kind === "member";

/** `card` is made on each opening. */
function Resting(props: { trigger: JSX.Element; card: JSX.Element; width?: number }): JSX.Element {
  return (
    <AppHoverCard testID="team-hover-card" openDelay={500} closeDelay={150} placement="bottom" align="start" offset={4} trigger={props.trigger} popupStyle={{ width: props.width ?? CARD }}>
      {props.card}
    </AppHoverCard>
  );
}

function Card(props: { kind: TeamThing; id: string; label: string }): JSX.Element {
  if (props.kind === "employee") return <EmployeeCard id={props.id} />;
  if (props.kind === "member") return <MemberCard id={props.id} />;
  return <RefCard kind={props.kind as TeamRefKind} id={props.id} label={props.label} />;
}

const Small = (props: { text: string; color?: string }): JSX.Element => <Text style={{ fontSize: FONT.xs, color: props.color ?? paint.secondary() }}>{props.text}</Text>;
const Clipped = (props: { text: string; color?: string; lines?: number }): JSX.Element => (
  <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 18, color: props.color ?? paint.primary(), numberOfLines: props.lines ?? 1, textOverflow: "ellipsis" }}>{props.text}</Text>
);

function Row(props: { label: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["4"] }}>
      <View style={{ width: 64, flexShrink: 0 }}>
        <Small text={props.label} color={paint.tertiary()} />
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>{props.children}</View>
    </View>
  );
}

function personOf(ref: TeamRef, lists: SpaceDirectory | undefined): { name: string; avatar?: string | null } | null {
  if (!ref.personType || !ref.personId) return null;
  const { personType: type, personId: id } = ref;
  if (type === "employee") {
    const employee = lists?.employees.find((other) => other.id === id);
    if (employee) return { name: nameOf(employee), avatar: employee.avatar };
  } else if (type === "squad") {
    const squad = lists?.squads.find((other) => other.id === id);
    if (squad) return { name: squad.name, avatar: squad.avatar };
  } else {
    const member = lists?.members.find((other) => other.user_id === id);
    if (member) return { name: member.display_name || member.username, avatar: member.avatar };
  }
  return ref.personName && ref.personName !== id ? { name: ref.personName } : null;
}

function RefCard(props: { kind: TeamRefKind; id: string; label: string }): JSX.Element {
  // What it is about may not be in the lists, and what was read once has changed since.
  readTeamRef(untracked(() => props.kind), untracked(() => props.id));
  const ref = () => teamRef(props.kind, props.id);
  return (
    <If
      when={ref()}
      else={
        <View style={{ gap: SPACE["1"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{props.label}</Text>
          <Small text={ref() === null ? tr("teamIssues.hoverCard.notFound") : "…"} color={paint.tertiary()} />
        </View>
      }
    >
      {(known) => <KnownRef kind={props.kind} known={known()} />}
    </If>
  );
}

function KnownRef(props: { kind: TeamRefKind; known: TeamRef }): JSX.Element {
  const lists = () => spaceDirectory(props.known.spaceId);
  const person = () => personOf(props.known, lists());
  const project = () => (props.kind === "issue" && props.known.projectId ? lists()?.projects.find((other) => other.id === props.known.projectId) : undefined);
  const about = () => plainPreview(props.known.description ?? "");
  const overdue = () =>
    props.kind === "issue" && Boolean(props.known.dueDate) && props.known.statusCategory !== "done" && props.known.statusCategory !== "closed" && props.known.dueDate! < new Date().toLocaleDateString("sv-SE");
  const personLabel = () => (props.kind === "issue" ? tr("teamIssues.field.assignee") : props.kind === "goal" ? tr("teamGoals.field.owner") : tr("teamIssues.hoverCard.lead"));
  return (
    <View testID={`team-hover-card-${props.kind}`} style={{ gap: SPACE["2"] }}>
      <If when={props.kind === "issue"}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <IssueStatusSvgIcon statusKey={props.known.status} statusCategory={props.known.statusCategory} color={statusOf(props.known)?.color} size={14} />
          <Text style={{ flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{props.known.identifier ?? ""}</Text>
          <Small text="·" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Clipped text={localizedStatusName(statusOf(props.known), props.known.status || props.known.statusName || "")} color={paint.secondary()} />
          </View>
          <If when={props.known.priority && props.known.priority !== "none"}>
            <IssuePrioritySvgIcon priority={props.known.priority} size={14} />
            <Small text={formatTeamPriorityLabel(props.known.priority)} />
          </If>
        </View>
      </If>
      <If when={props.kind === "goal"}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <GoalStatusIcon status={props.known.status} size={14} />
          <Small text={tr(`teamGoals.status.${GOAL_LOOK[props.known.status] ? (props.known.status as "achieved" | "cancelled") : "running"}`)} />
        </View>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <If when={props.kind === "project"}>
          <ProjectIcon value={props.known.icon} size={14} />
        </If>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, lineHeight: 20, fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.known.title}</Text>
        <If when={props.kind === "project" && props.known.status}>
          <Small text={tr(`teamProjects.status.${props.known.status as "planned"}`)} />
        </If>
      </View>
      <If when={about()}>
        <Clipped text={about()} color={paint.secondary()} lines={props.kind === "project" ? 3 : 2} />
      </If>
      <View style={{ gap: SPACE["1.5"], paddingTop: SPACE["2"], borderTopWidth: 1, borderColor: paint.border() }}>
        <Row label={personLabel()}>
          <If when={person()} else={<Small text={tr("teamIssues.hoverCard.unassigned")} color={paint.tertiary()} />}>
            {(who) => (
              <>
                <TeamAvatarBadge size={FACE} kind={props.known.personType === "employee" ? "employee" : props.known.personType === "squad" ? "squad" : "member"} name={who().name} avatar={who().avatar} />
                <Clipped text={who().name} />
              </>
            )}
          </If>
        </Row>
        <If when={project()}>
          {(found) => (
            <Row label={tr("teamIssues.field.project")}>
              <ProjectIcon value={found().icon} size={13} />
              <Clipped text={found().name} />
            </Row>
          )}
        </If>
        <If when={props.kind === "project"}>
          <Row label={tr("teamIssues.hoverCard.issues")}>
            <Clipped text={trVars("teamIssues.hoverCard.issueProgress", { done: props.known.done ?? 0, total: props.known.total ?? 0 })} />
          </Row>
        </If>
        <If when={props.known.dueDate}>
          <Row label={props.kind === "goal" ? tr("teamGoals.field.dueDate") : tr("teamIssues.field.dueDate")}>
            <Clipped text={props.known.dueDate!} color={overdue() ? paint.error() : undefined} />
          </Row>
        </If>
      </View>
    </View>
  );
}

function EmployeeCard(props: { id: string }): JSX.Element {
  const employee = () => spaceDirectory(activeSpaceId())?.employees.find((other) => other.id === props.id);
  const skills = () => (employee()?.skills ?? []).filter((skill) => skill.enabled).map((skill) => skill.name);
  return (
    <If when={employee()} else={<Small text={tr("teamEmployees.profileCard.unavailable")} />}>
      {(known) => (
        <View testID="team-hover-card-employee" style={{ gap: SPACE["3"] }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"] }}>
            <TeamAvatarBadge size={44} kind="employee" name={nameOf(known())} avatar={known().avatar} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(known())}</Text>
              <Small text={isEmployeeArchived(known()) ? tr("teamEmployees.profileCard.archived") : workloadText(workloadOf(spaceActiveRuns(), known().id))} />
            </View>
            <If when={!isEmployeeArchived(known())}>
              <Button testID="team-hover-card-open" onPress={() => openTeamThing("employee", known().id)} hoverStyle={{ opacity: 0.78 }}>
                <Small text={tr("teamEmployees.profileCard.detailLink")} color={paint.primary()} />
              </Button>
            </If>
          </View>
          <If when={known().description}>
            <Clipped text={known().description!} color={paint.secondary()} lines={2} />
          </If>
          <View style={{ gap: SPACE["1.5"] }}>
            <Row label={tr("teamEmployees.profileCard.engineModel")}>
              <Clipped text={`${engineDisplayLabel(known().engine)} · ${known().model}`} />
            </Row>
            <If when={skills().length > 0}>
              <Row label={tr("teamEmployees.profileCard.skills")}>
                <Clipped text={skills().join("、")} />
              </Row>
            </If>
            <If when={known().owner_name}>
              <Row label={tr("teamEmployees.profileCard.owner")}>
                <Clipped text={known().owner_name!} />
              </Row>
            </If>
          </View>
        </View>
      )}
    </If>
  );
}

const MOST_OWN = 2;

function MemberCard(props: { id: string }): JSX.Element {
  const lists = () => spaceDirectory(activeSpaceId());
  const member = () => lists()?.members.find((other) => other.user_id === props.id);
  const own = () =>
    (lists()?.employees ?? []).filter((employee) => employee.owner_id === props.id && !isEmployeeArchived(employee)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  return (
    <If when={member()} else={<Small text={tr("teamSpaces.member.unavailable")} />}>
      {(known) => (
        <View testID="team-hover-card-member" style={{ gap: SPACE["3"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <TeamAvatarBadge size={44} kind="member" name={known().display_name || known().username} avatar={known().avatar} />
            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{known().display_name || known().username}</Text>
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
              <Icon name={ROLE_ICON[known().role] ?? "circle-user"} size={13} color={paint.primary()} />
              <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamSpaces.roles.${known().role}`)}</Text>
            </View>
          </View>
          <If when={own().length > 0}>
            <View style={{ gap: SPACE["1.5"] }}>
              <Small text={trCount("teamSpaces.member.employees", own().length)} />
              <Each of={own().slice(0, MOST_OWN)} key={(employee) => employee.id}>
                {(employee) => (
                  <Button onPress={() => openTeamThing("employee", employee().id)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}>
                    <TeamAvatarBadge size={22} kind="employee" name={nameOf(employee())} avatar={employee().avatar} />
                    <Clipped text={nameOf(employee())} />
                  </Button>
                )}
              </Each>
              <If when={own().length > MOST_OWN}>
                <Small text={trCount("teamSpaces.member.moreEmployees", own().length - MOST_OWN)} />
              </If>
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

const ADDRESS_WIDTH = 360;

/** Around a link to a web page. */
export function WebLinkCard(props: { url: string; trigger: JSX.Element; onOpen: () => void }): JSX.Element {
  const copy = (): void => {
    void Clipboard.writeText(props.url).then(
      () => showToast({ title: tr("teamIssues.hoverCard.linkCopied"), tone: "success" }),
      (err: unknown) => {
        reportSilentError("team.copyLink", err);
        showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
      },
    );
  };
  const action = (label: string, icon: "copy" | "external-link", run: () => void): JSX.Element => (
    <Button accessibilityLabel={label} tooltip={beatriceTooltip(label)} onPress={run} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexShrink: 0, padding: SPACE["1"], borderRadius: RADIUS.sm }}>
      <Icon name={icon} size={14} color={paint.secondary()} />
    </Button>
  );
  return (
    <Resting
      width={ADDRESS_WIDTH}
      trigger={props.trigger}
      card={
        <View testID="team-hover-card-link" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Clipped text={props.url} color={paint.secondary()} />
          </View>
          {action(tr("teamIssues.hoverCard.copyLink"), "copy", copy)}
          {action(tr("teamIssues.hoverCard.openLink"), "external-link", props.onOpen)}
        </View>
      }
    />
  );
}
