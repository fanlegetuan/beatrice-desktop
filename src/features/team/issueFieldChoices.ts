/**
 * [INPUT]:  Nothing but the language.
 * [OUTPUT]: Priorities with their names, and the usual statuses for a space whose own are not known yet.
 * [POS]:    `src/features/team/`; the page of an issue and its side bar offer them.
 */
import type { SelectItem } from "nsh/base";
import { tr } from "../../i18n";

export const PRIORITY_VALUES = ["urgent", "high", "medium", "low", "none"] as const;

export function priorityLabel(p: string | undefined): string {
  const norm = (p ?? "none").toLowerCase();
  if (norm === "urgent" || norm === "high" || norm === "medium" || norm === "low" || norm === "none") {
    return tr(`team.inbox.priority.${norm}`);
  }
  return p ?? tr("team.inbox.priority.none");
}

export function fallbackStatusItems(): SelectItem[] {
  return [
    { value: "backlog", title: tr("team.issues.status.backlog") },
    { value: "todo", title: tr("team.issues.status.todo") },
    { value: "in_progress", title: tr("team.issues.status.in_progress") },
    { value: "in_review", title: tr("team.issues.status.in_review") },
    { value: "done", title: tr("team.issues.status.done") },
  ];
}
