/**
 * [OUTPUT]: `assigneeOptions`: who an issue can be given to, for a picker: nobody, then members, digital employees and squads of the open space,
 *           each `<type>:<id>`; `assigneePatch`: what choosing one changes.
 * [POS]:    `src/features/team/`, for the cards of the board and the menu of an issue. Upstream: `useAssigneeOptions` in `issues/pickers.tsx`.
 */
import type { PickerOption } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { getSpaceCatalog } from "../../team/spaceCatalog";
import type { IssuePatchInput } from "../../transport/team/issuesApi";
import type { TeamIssueSummary } from "../../transport/types";
import { TeamAvatarBadge } from "./TeamNavBits";

export const NOBODY = "none";
export const assigneeKey = (issue: Pick<TeamIssueSummary, "assignee_id" | "assignee_type">): string => (issue.assignee_id && issue.assignee_type ? `${issue.assignee_type}:${issue.assignee_id}` : NOBODY);

export function assigneeOptions(): PickerOption[] {
  const { members, employees, squads } = getSpaceCatalog(activeSpaceId());
  const option = (kind: "member" | "employee" | "squad", group: string) => (one: { id: string; name: string; display_name?: string }): PickerOption => {
    const label = one.display_name || one.name;
    return { value: `${kind}:${one.id}`, label, alias: one.name, group, icon: () => <TeamAvatarBadge name={label} id={one.id} kind={kind} size="sm" /> };
  };
  return [
    { value: NOBODY, label: tr("teamIssues.assignee.none") },
    ...Object.values(members).map(option("member", tr("teamIssues.assignee.members"))),
    ...Object.values(employees).map(option("employee", tr("teamIssues.assignee.employees"))),
    ...Object.values(squads).map(option("squad", tr("teamIssues.assignee.squads"))),
  ];
}

export function assigneePatch(value: string): IssuePatchInput {
  const at = value.indexOf(":");
  return at < 0 ? { assignee_type: null, assignee_id: null } : { assignee_type: value.slice(0, at), assignee_id: value.slice(at + 1) };
}
