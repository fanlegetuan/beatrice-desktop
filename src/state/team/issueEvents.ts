/**
 * [INPUT]:  What the server says of single issues as they change (`issue:created`, `issue:updated`, `issue:deleted`), each with the whole issue.
 * [OUTPUT]: `applyIssueEvents`: puts it into the lists of the open space, and answers which of them have to be read again after all;
 *           `keepSame`: a list read again, in which what did not change is the same object as before.
 * [POS]:    `src/state/team/`, for the event stream (`app/authLifecycle.ts`) and `teamStore.ts`. Upstream: `query/issueUpdaters.ts`.
 */
import { batch, untracked } from "nsh";
import { issueOfRow } from "../../transport/team/issuesApi";
import type { TeamIssueSummary } from "../../transport/types";
import type { MyIssuesScope } from "../myIssuesScope";
import { enrichTeamIssue, issueListTurn, myIssues, spaceIssues } from "./teamDomainSignals";

export interface IssueEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** `all`: every list; `mine`: only that of the user's own. */
export type ListsToRead = "none" | "mine" | "all";

const CLOSED = new Set(["done", "closed"]);
const isClosed = (issue: TeamIssueSummary): boolean => CLOSED.has(issue.status_category ?? "");

/** As the server lists them. */
const inOrder = (a: TeamIssueSummary, b: TeamIssueSummary): number =>
  (a.position ?? 0) - (b.position ?? 0) || (b.created_at ?? "").localeCompare(a.created_at ?? "") || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

function putIn(list: readonly TeamIssueSummary[], issue: TeamIssueSummary): TeamIssueSummary[] {
  const at = list.findIndex((other) => inOrder(issue, other) < 0);
  return at < 0 ? [...list, issue] : [...list.slice(0, at), issue, ...list.slice(at)];
}

/** The number of sub-issues is only in lists. Of an issue that has them it follows from how one of them changes. */
function countChild(lists: Lists, before: TeamIssueSummary | null, after: TeamIssueSummary | null): void {
  const add = (parent: string | null | undefined, total: number, done: number): void => {
    if (!parent || (!total && !done)) return;
    const change = (row: TeamIssueSummary): TeamIssueSummary =>
      row.id === parent ? { ...row, child_progress: { total: Math.max(0, (row.child_progress?.total ?? 0) + total), done: Math.max(0, (row.child_progress?.done ?? 0) + done) } } : row;
    lists.all = lists.all.map(change);
    lists.mine = lists.mine.map(change);
  };
  const [was, is] = [before && isClosed(before) ? 1 : 0, after && isClosed(after) ? 1 : 0];
  if (before?.parent_issue_id === after?.parent_issue_id) return add(after?.parent_issue_id, 0, is - was);
  add(before?.parent_issue_id, -1, -was);
  add(after?.parent_issue_id, 1, is);
}

interface Lists {
  all: readonly TeamIssueSummary[];
  mine: readonly TeamIssueSummary[];
}

/** `loading`: the lists are being read, perhaps from before these events. */
export function applyIssueEvents(spaceId: string, events: readonly IssueEvent[], { scope, loading }: { scope: MyIssuesScope; loading: boolean }): ListsToRead {
  if (loading) return "all";
  const lists: Lists = { all: untracked(spaceIssues), mine: untracked(myIssues) };
  const [all, mine] = [lists.all, lists.mine];
  let read: ListsToRead = "none";
  for (const { type, payload } of events) {
    if (type === "issue:deleted") {
      const id = String(payload.issue_id ?? "");
      const gone = lists.all.find((issue) => issue.id === id);
      if (!id) return "all";
      // Archived ones are in no list; what they were part of is not known here.
      if (!gone) return "all";
      lists.all = lists.all.filter((issue) => issue.id !== id);
      lists.mine = lists.mine.filter((issue) => issue.id !== id);
      countChild(lists, gone, null);
      continue;
    }
    const row = payload.issue as Record<string, unknown> | undefined;
    if (!row || typeof row.id !== "string" || typeof row.position !== "number" || typeof row.created_at !== "string") return "all";
    const issue = enrichTeamIssue(spaceId, issueOfRow(row, spaceId));
    const known = lists.all.find((other) => other.id === issue.id);
    if (type === "issue:created") {
      if (known) continue;
      if (issue.archived_at) return "all";
      lists.all = putIn(lists.all, { ...issue, child_progress: { total: 0, done: 0 } });
      countChild(lists, null, issue);
      read = "mine";
      continue;
    }
    // Taken out of the archive, or shown to this user only now.
    if (!known) return "all";
    if ((known.revision ?? 0) >= (issue.revision ?? 1)) continue;
    const next: TeamIssueSummary = { ...known, ...issue, child_progress: known.child_progress };
    const changes = Array.isArray(payload.changes) ? (payload.changes as string[]) : null;
    const place = (list: readonly TeamIssueSummary[]): readonly TeamIssueSummary[] => {
      if (!list.some((other) => other.id === next.id)) return list;
      if (next.archived_at) return list.filter((other) => other.id !== next.id);
      if (known.position !== next.position) return putIn(list.filter((other) => other.id !== next.id), next);
      return list.map((other) => (other.id === next.id ? next : other));
    };
    const own = lists.mine.some((other) => other.id === next.id);
    lists.all = place(lists.all);
    lists.mine = place(lists.mine);
    countChild(lists, known, next);
    // Whether it is one of the user's own: with another assignee it may not be any more, and by taking part it may have become one.
    const assigned = !changes || changes.some((field) => field === "assignee_id" || field === "assignee_type");
    if (scope === "assigned" ? assigned : scope !== "created" && (assigned || !own)) read = "mine";
  }
  batch(() => {
    if (lists.all !== all) spaceIssues.set([...lists.all]);
    if (lists.mine !== mine) myIssues.set([...lists.mine]);
    if (lists.all !== all || lists.mine !== mine) issueListTurn.update((turn) => turn + 1);
  });
  return read;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && sameValue(left[key], right[key]));
}

/** Rows that are drawn already stay as they are; with nothing new it is the old list itself. */
export function keepSame<T extends { id: string }>(before: readonly T[], next: readonly T[]): T[] {
  const old = new Map(before.map((item) => [item.id, item]));
  let same = before.length === next.length;
  const kept = next.map((item, index) => {
    const was = old.get(item.id);
    const one = was && sameValue(was, item) ? was : item;
    if (one !== before[index]) same = false;
    return one;
  });
  return same ? (before as T[]) : kept;
}
