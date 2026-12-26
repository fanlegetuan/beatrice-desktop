/**
 * [INPUT]:  An issue of a list and its row or card.
 * [OUTPUT]: A right click on it offers what can be done without opening it: status, priority, assignee, dates; pinning; sub-issues and its parent;
 *           copying, archiving, deleting.
 * [POS]:    `src/features/team/`. Upstream: `issues/IssueActionsMenu.tsx`.
 */
import { Clipboard, type JSX } from "nsh";
import { AppContextMenu, AppMenuItem, AppMenuSeparator, AppSubmenu, requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpace, activeSpaceId } from "../../state/appStore";
import { openCreateSubIssueDialog } from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { pickIssue } from "../../state/issueWriteGuard";
import type { TeamIssueSummary } from "../../transport/types";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { PRIORITY_VALUES, priorityLabel } from "./issueFieldChoices";
import { changeListedIssue, deleteIssue, mayDeleteIssue, pinnedIssueIds, projectStatuses, togglePinIssue } from "./issueListActions";
import { assigneeKey, assigneeOptions, assigneePatch } from "./issuePeople";
import { localizeSystemStatusLabel } from "./issueViewsModel";

const dayFromNow = (days: number): string => {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};
const CLOSED = new Set(["done", "closed", "completed"]);

export function IssueContextMenu(props: { issue: TeamIssueSummary; row: JSX.Element }): JSX.Element {
  const issue = () => props.issue;
  const change = (patch: Parameters<typeof changeListedIssue>[1]) => void changeListedIssue(issue(), patch);
  const chosen = (on: boolean) => (on ? "✓" : undefined);
  const mayArchive = () => Boolean(issue().archived_at) || CLOSED.has(issue().status_category ?? "");

  async function setParent(): Promise<void> {
    const parent = await pickIssue({ title: tr("teamIssues.menu.setParent"), excludeIds: [issue().id] });
    if (parent) change({ parent_id: parent.id });
  }
  async function addChild(): Promise<void> {
    const child = await pickIssue({ title: tr("teamIssues.menu.addSubIssue"), excludeIds: [issue().id] });
    if (child) await changeListedIssue(child, { parent_id: issue().id });
  }
  function copyLink(): void {
    const { id, identifier, title, space_id } = issue();
    const link = `[${identifier} ${title}](beatrice://team/${encodeURIComponent(space_id || activeSpaceId())}/issues/${encodeURIComponent(id)})`;
    Clipboard.writeText(link).then(
      () => showToast({ title: tr("teamIssues.menu.titleLinkCopied"), tone: "success" }),
      (err) => {
        reportSilentError("team.issueMenu.copyLink", err);
        showToast({ title: tr("teamIssues.menu.titleLinkFailed"), tone: "error" });
      },
    );
  }
  async function remove(): Promise<void> {
    const target = issue();
    if (await requestConfirm({ testID: "confirm-dialog", title: tr("team.detail.deleteTitle"), description: tr("team.detail.deleteDescription"), confirmLabel: tr("teamIssues.action.delete"), destructive: true })) await deleteIssue(target);
  }

  const date = (field: "start_date" | "due_date", icon: "calendar-days" | "calendar", label: string): JSX.Element => (
    <AppSubmenu testID={`team-card-menu-${field}`} icon={icon} label={label}>
      <AppMenuItem testID={`team-card-menu-${field}-today`} label={tr("teamIssues.menu.today")} note={dayFromNow(0).slice(5)} onSelect={() => change({ [field]: dayFromNow(0) })} />
      <AppMenuItem label={tr("teamIssues.menu.tomorrow")} note={dayFromNow(1).slice(5)} onSelect={() => change({ [field]: dayFromNow(1) })} />
      <AppMenuItem label={tr("teamIssues.menu.nextWeek")} note={dayFromNow(7).slice(5)} onSelect={() => change({ [field]: dayFromNow(7) })} />
      <If when={issue()[field]}>
        <AppMenuSeparator />
        <AppMenuItem label={tr("teamIssues.menu.clearDate")} note={issue()[field]?.slice(5)} onSelect={() => change({ [field]: null })} />
      </If>
    </AppSubmenu>
  );

  return (
    <AppContextMenu disabled={activeSpace()?.role === "guest"} row={props.row}>
      <AppSubmenu testID="team-card-menu-status" icon="circle-dot" label={tr("teamIssues.field.status")}>
        <Each of={projectStatuses(issue().project_id)} key={(status) => status.id}>
          {(status) => (
            <AppMenuItem
              testID={`team-card-menu-status-${status().key}`}
              picture={() => <IssueStatusSvgIcon statusKey={status().key} statusCategory={status().category} color={status().color} size={14} />}
              label={localizeSystemStatusLabel(status())}
              note={chosen(status().key === issue().status_key)}
              onSelect={() => status().key !== issue().status_key && change({ status: status().key })}
            />
          )}
        </Each>
      </AppSubmenu>
      <AppSubmenu testID="team-card-menu-priority" icon="signal-high" label={tr("teamIssues.field.priority")}>
        <Each of={PRIORITY_VALUES} key={(priority) => priority}>
          {(priority) => (
            <AppMenuItem
              testID={`team-card-menu-priority-${priority()}`}
              picture={() => <IssuePrioritySvgIcon priority={priority()} size={14} />}
              label={priorityLabel(priority())}
              note={chosen(priority() === issue().priority)}
              onSelect={() => priority() !== issue().priority && change({ priority: priority() })}
            />
          )}
        </Each>
      </AppSubmenu>
      <AppSubmenu testID="team-card-menu-assignee" icon="circle-user" label={tr("teamIssues.field.assignee")}>
        <Each of={assigneeOptions()} key={(option) => option.value}>
          {(option) => (
            <AppMenuItem
              testID={`team-card-menu-assignee-${option().value}`}
              picture={option().icon}
              label={option().label}
              note={chosen(option().value === assigneeKey(issue()))}
              onSelect={() => option().value !== assigneeKey(issue()) && change(assigneePatch(option().value))}
            />
          )}
        </Each>
      </AppSubmenu>
      {date("start_date", "calendar-days", tr("teamIssues.field.startDate"))}
      {date("due_date", "calendar", tr("teamIssues.field.dueDate"))}
      <AppMenuSeparator />
      <AppMenuItem testID="team-card-menu-pin" icon={pinnedIssueIds().has(issue().id) ? "pin-off" : "pin"} label={tr(pinnedIssueIds().has(issue().id) ? "team.detail.unpin" : "team.detail.pin")} onSelect={() => void togglePinIssue(issue())} />
      <AppMenuSeparator />
      <AppMenuItem testID="team-card-menu-subissue" icon="plus" label={tr("teamIssues.menu.createSubIssue")} onSelect={() => openCreateSubIssueDialog(issue())} />
      <AppSubmenu testID="team-card-menu-relations" icon="network" label={tr("teamIssues.menu.relations")}>
        <AppMenuItem label={tr("teamIssues.menu.setParent")} onSelect={() => void setParent()} />
        <If when={issue().parent_issue_id}>
          <AppMenuItem label={tr("teamIssues.menu.removeParent")} onSelect={() => change({ parent_id: null })} />
        </If>
        <AppMenuItem label={tr("teamIssues.menu.addSubIssue")} onSelect={() => void addChild()} />
      </AppSubmenu>
      <AppMenuSeparator />
      <AppMenuItem testID="team-card-menu-copy" icon="link" label={tr("teamIssues.menu.copyTitleLink")} onSelect={copyLink} />
      <If when={mayArchive()}>
        <AppMenuItem testID="team-card-menu-archive" icon={issue().archived_at ? "archive-restore" : "archive"} label={tr(issue().archived_at ? "teamIssues.menu.unarchive" : "teamIssues.menu.archive")} onSelect={() => change({ archived: !issue().archived_at })} />
      </If>
      <If when={mayDeleteIssue(issue())}>
        <AppMenuItem testID="team-card-menu-delete" icon="trash-2" destructive label={tr("teamIssues.action.delete")} onSelect={() => void remove()} />
      </If>
    </AppContextMenu>
  );
}
