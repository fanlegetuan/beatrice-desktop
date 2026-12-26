/**
 * [INPUT]:  An issue: what it waits for, the issue it is a part of, and those that are the same.
 * [OUTPUT]: `IssueBlockersSection`, `IssueParentSection`, `IssueDuplicatesSection`: in its properties, each other issue on a line that leads to
 *           it, with what takes it away. A section without any is not there.
 * [POS]:    `src/features/team/`, in `IssueSidebarSections.tsx`. Upstream: `BlockersSection` in `issues/detail/BlockedOn.tsx`, `ParentSection` in
 *           `issues/detail/IssueProperties.tsx`, `issues/detail/DuplicatesSection.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { issuesById, openIssue } from "../../state/appStore";
import { issueDuplicatesByIssue } from "../../state/teamP1Store";
import { spaceIssues } from "../../state/teamStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import type { TeamIssueDetail } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { DialogButton } from "./DialogControls";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { nameOf, statusOf } from "./WorkflowParts";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { changeIssue } from "./issueChangeActions";
import { addDependency } from "./issueRelations";

interface Other {
  id: string;
  identifier: string;
  title?: string;
  status?: string;
}
/** As the lists have it, which follow every change. */
const known = (other: Other): Other => {
  const here = spaceIssues().find((one) => one.id === other.id) ?? issuesById()[other.id];
  return here ? { id: here.id, identifier: here.identifier, title: here.title, status: here.status_key } : other;
};

function OtherIssue(props: { testID: string; other: Other; note?: string; children?: JSX.Element }): JSX.Element {
  const hovered = signal(false);
  const other = () => known(props.other);
  return (
    <View onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} style={{ minHeight: 30, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: hovered() ? paint.hover() : "transparent" }}>
      <Button testID={props.testID} role="link" tooltip={other().title ? beatriceTooltip(other().title!) : undefined} onPress={() => void openIssue(other().id)} style={{ flex: 1, minWidth: 0, height: 30, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <If when={other().status}>{(status) => <IssueStatusSvgIcon statusKey={status()} statusCategory={statusOf(status())?.category} color={statusOf(status())?.color} size={14} />}</If>
        <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{other().identifier}</Text>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{other().title ?? ""}</Text>
        <If when={props.note}>{(note) => <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{note()}</Text>}</If>
      </Button>
      <View style={{ flexShrink: 0, opacity: hovered() ? 1 : 0 }}>{props.children}</View>
    </View>
  );
}

const away = (testID: string, icon: IconName, label: string, onPress: () => void): JSX.Element => (
  <Button testID={testID} accessibilityLabel={label} tooltip={beatriceTooltip(label)} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 22, height: 22, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}>
    <Icon name={icon} size={13} color={paint.secondary()} />
  </Button>
);

/** Only of a blocked issue that waits for no person. */
export function IssueBlockersSection(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal(true);
  const blockers = () => props.issue.unblock?.issues ?? [];
  const without = (id: string): void => {
    const left = blockers().filter((other) => other.issue_id !== id).map((other) => other.issue_id);
    void changeIssue(props.issue.id, { unblock: left.length > 0 ? { issue_ids: left } : null, ...(props.issue.revision === undefined ? {} : { expected_revision: props.issue.revision }) });
  };
  return (
    <If when={props.issue.status_key === "blocked" && !props.issue.unblock?.owner_id}>
      <View testID="team-issue-waiting-section">
        <SidebarSectionHeader testID="team-issue-section-hdr-waiting" title={tr("teamIssues.blocked.waiting")} count={blockers().length} expanded={open()} onToggle={() => open.set(!open())} trailing={away("team-issue-blocker-add", "plus", tr("teamIssues.blocked.addDependency"), () => void addDependency(props.issue))} />
        <If when={open()}>
          <Each of={blockers()} key={(other) => other.issue_id}>
            {(other) => (
              <OtherIssue testID={`team-issue-blocker-${other().issue_id}`} other={{ id: other().issue_id, identifier: other().identifier, title: other().title, status: other().status }} note={other().status ? nameOf(other().status!) : undefined}>
                {away(`team-issue-blocker-remove-${other().issue_id}`, "x", trVars("teamIssues.blocked.removeDependency", { id: other().identifier }), () => without(other().issue_id))}
              </OtherIssue>
            )}
          </Each>
        </If>
      </View>
    </If>
  );
}

export function IssueParentSection(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal(true);
  return (
    <If when={props.issue.parent_issue_id}>
      {(id) => (
        <View testID="team-issue-parent-section">
          <SidebarSectionHeader testID="team-issue-section-hdr-parent" title={tr("teamIssues.field.parent")} expanded={open()} onToggle={() => open.set(!open())} />
          <If when={open()}>
            <OtherIssue testID="team-issue-parent-open-btn" other={{ id: id(), identifier: "", title: id() }}>
              {away("team-issue-parent-remove-btn", "unlink", tr("teamIssues.menu.removeParent"), () => void changeIssue(props.issue.id, { parent_id: null }))}
            </OtherIssue>
          </If>
        </View>
      )}
    </If>
  );
}

export function IssueDuplicatesSection(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal(true);
  const found = () => issueDuplicatesByIssue()[props.issue.id] ?? { duplicate_of: null, duplicates: [] };
  return (
    <If when={found().duplicate_of !== null || found().duplicates.length > 0}>
      <View testID="team-issue-duplicates-section">
        <SidebarSectionHeader testID="team-issue-section-hdr-duplicates" title={tr("teamIssues.relations.duplicates")} count={found().duplicates.length || undefined} expanded={open()} onToggle={() => open.set(!open())} />
        <If when={open()}>
          <>
            <If when={found().duplicate_of}>
              {(original) => (
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["2"] }}>
                  <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssues.relations.duplicateOf")}</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <OtherIssue testID="team-issue-duplicate-of" other={original()} />
                  </View>
                  <DialogButton small testID="team-issue-duplicate-unmark" label={tr("teamIssues.relations.unmark")} onPress={() => void changeIssue(props.issue.id, { status: "todo" })} />
                </View>
              )}
            </If>
            <Each of={found().duplicates} key={(other) => other.id}>{(other) => <OtherIssue testID={`team-issue-duplicate-${other().id}`} other={other()} />}</Each>
          </>
        </If>
      </View>
    </If>
  );
}
