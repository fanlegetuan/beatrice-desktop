/**
 * INPUT:  Team sidebar / toolbar / shortcut / column-add triggers (`openCreateIssueDialog`).
 * OUTPUT: Global centered CreateIssueDialog open state, default field prefill, and optional
 *         close focus-restore callback hosted once inside `TeamWorkspace` (matching Electron
 *         `TeamLayout.tsx:558` so creating an issue works over ANY Team route).
 * POS:    Team issue-creation dialog coordinator (`src/state/`).
 */
import { signal } from "nsh";
import type { TeamIssueDetail, TeamIssueSummary } from "../transport/types";

export interface CreateIssueDialogDefaults {
  title?: string;
  description?: string;
  statusKey?: string;
  priority?: TeamIssueSummary["priority"];
  projectId?: string | null;
  parentId?: string | null;
  assigneeType?: "member" | "employee" | "squad" | null;
  assigneeId?: string | null;
  assigneeName?: string | null;
  properties?: Record<string, unknown>;
  /** The new issue becomes a sub-issue of this comment's issue and carries the discussion up to it. */
  anchorCommentId?: string;
  fromFirstTask?: boolean;
  onReturnFocus?: () => void;
}

export const createIssueDialogOpen = signal(false);
export const createIssueDialogDefaults = signal<CreateIssueDialogDefaults>({});

/** Opens the global centered Create Issue modal over the current Team view. */
export function openCreateIssueDialog(defaults: CreateIssueDialogDefaults = {}): void {
  createIssueDialogDefaults.set(defaults);
  createIssueDialogOpen.set(true);
}

/** Opens the dialog for a sub-issue: it stays in the parent's project and starts with its assignee. */
export function openCreateSubIssueDialog(
  parent: Pick<TeamIssueDetail, "id" | "project_id" | "assignee_id" | "assignee_type" | "assignee_name">,
  opts: { anchorCommentId?: string; title?: string } = {},
): void {
  openCreateIssueDialog({
    parentId: parent.id,
    projectId: parent.project_id ?? null,
    ...(parent.assignee_id && parent.assignee_type
      ? { assigneeType: parent.assignee_type, assigneeId: parent.assignee_id, assigneeName: parent.assignee_name }
      : {}),
    ...opts,
  });
}

/** Closes the global Create Issue modal and invokes any registered focus-return callback. */
export function closeCreateIssueDialog(opts?: { restoreFocus?: boolean }): void {
  const cb = opts?.restoreFocus !== false ? createIssueDialogDefaults().onReturnFocus : undefined;
  createIssueDialogOpen.set(false);
  createIssueDialogDefaults.set({});
  if (cb) setTimeout(cb, 0);
}
