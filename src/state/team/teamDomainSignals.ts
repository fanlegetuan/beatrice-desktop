/**
 * [INPUT]:  Team domain state mutations from loaders, SSE handlers, and UI actions.
 * [OUTPUT]: Shared reactive signals for issues, goals, projects, autopilots, employees, squads, skills, chats, inbox, pins, runs, and coordination epoch `teamDomainState`.
 * [POS]:    `src/state/team/`, leaf module re-exported by `src/state/teamStore.ts`.
 */
import { signal, untracked } from "nsh";
import { resolveActorName } from "../../team/spaceCatalog";
import type { ActiveRunItem } from "../../transport/teamClient";
import type {
  TeamAutopilotItem,
  TeamChatMessage,
  TeamChatSession,
  TeamEmployeeDetail,
  TeamGoalItem,
  TeamInboxEntry,
  TeamIssueRunItem,
  TeamIssueSummary,
  TeamIssueViewMode,
  TeamPinRecord,
  TeamProjectDetail,
  TeamSkillItem,
  TeamSquadDetail,
  TeamUsageOverview,
} from "../../transport/types";
import { wakeupsRefreshRev, bumpWakeupsRefreshRev } from "../teamRefreshSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "../authEpoch";
export { wakeupsRefreshRev, bumpWakeupsRefreshRev };

/** Shared sequence & space ownership state across Team domain slices (zero circular imports). */
export const teamDomainState = {
  /** Context epoch bumped ONLY on account/space switch or full reset (`resetTeamDomainState`). */
  contextSeq: 0,
  /** Space-level domain refresh sequence (does NOT invalidate same-space chat pagination or sends). */
  domainLoadSeq: 0,
  /** Full-space issues refresh sequence (does NOT invalidate domain lists or mine-only reloads). */
  issuesLoadSeq: 0,
  /** Mine-only issues refresh sequence, isolated from `issuesLoadSeq` so SSE my-issues refreshes never stall full loads. */
  myIssuesLoadSeq: 0,
  activeSpaceId: "",
  /** Whose lists are shown. */
  shownSpaceId: "",
};

/** Snapshot of account & active Team space ownership captured before async Team mutations. */
export interface TeamWriteScope {
  readonly epoch: number;
  readonly ctxSeq: number;
  readonly spaceId: string;
}

export function captureTeamWriteScope(spaceId?: string): TeamWriteScope {
  return {
    epoch: getAuthEpoch(),
    ctxSeq: teamDomainState.contextSeq,
    spaceId: spaceId ?? teamDomainState.activeSpaceId,
  };
}

export function isTeamWriteScopeCurrent(scope: TeamWriteScope): boolean {
  if (!isAuthEpochCurrent(scope.epoch)) return false;
  if (scope.ctxSeq !== teamDomainState.contextSeq) return false;
  if (scope.spaceId && teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== scope.spaceId) {
    return false;
  }
  return true;
}

/** The lists of a space, each read by a request of its own. */
export const TEAM_LISTS = ["issues", "goals", "projects", "autopilots", "employees", "squads", "skills", "chats"] as const;
export type TeamList = (typeof TEAM_LISTS)[number];
/** Those nobody has seen yet: a page says that it is loading rather than that there is nothing. Not so while a known list is read again. */
export const awaitedTeamLists = signal<ReadonlySet<TeamList>>(new Set());
export const isAwaited = (list: TeamList): boolean => awaitedTeamLists().has(list);

/** The lists of goals and automations say less than their details: what an open one has beyond them stays. */
export function keepDetails<T extends { id: string }>(shown: readonly T[], next: T[]): T[] {
  const before = new Map(shown.map((item) => [item.id, item]));
  return next.map((item) => ({ ...before.get(item.id), ...item }));
}

export const spaceIssues = signal<TeamIssueSummary[]>([]);
export const myIssues = signal<TeamIssueSummary[]>([]);
/** Archived ones, while a list that shows them asks for them (`askedIssues.ts`): the server leaves them out of the lists above. */
export const archivedIssues = signal<TeamIssueSummary[]>([]);
/** Goes up each time the lists above were read again. */
export const issueListTurn = signal(0);
/** Goes up each time issues were followed or no longer are, here or elsewhere. */
export const subscriptionTurn = signal(0);

/** Changes the rows of an issue in whichever lists it is. One that is archived by that joins those that are, or it would be gone until they are read again. */
export function changeIssueRows(change: (row: TeamIssueSummary) => TeamIssueSummary): void {
  const known = new Set(archivedIssues().map((row) => row.id));
  const joined: TeamIssueSummary[] = [];
  const changed = (rows: readonly TeamIssueSummary[]): TeamIssueSummary[] =>
    rows.map((row) => {
      const next = change(row);
      if (!row.archived_at && next.archived_at && !known.has(row.id)) {
        known.add(row.id);
        joined.push(next);
      }
      return next;
    });
  const archived = changed(archivedIssues());
  spaceIssues.set(changed(spaceIssues()));
  myIssues.set(changed(myIssues()));
  if (archived.length + joined.length > 0) archivedIssues.set([...archived, ...joined]);
}

export function removeIssueRows(ids: ReadonlySet<string>): void {
  const stays = (row: TeamIssueSummary): boolean => !ids.has(row.id);
  spaceIssues.set(spaceIssues().filter(stays));
  myIssues.set(myIssues().filter(stays));
  archivedIssues.set(archivedIssues().filter(stays));
}

/** Those and the archived ones that are known. */
export function withArchived(rows: readonly TeamIssueSummary[]): TeamIssueSummary[] {
  const here = new Set(rows.map((row) => row.id));
  return [...rows, ...archivedIssues().filter((row) => !here.has(row.id))];
}
export const teamIssuesLoading = signal(false);
export const teamIssuesError = signal<string | null>(null);
export const issueViewMode = signal<TeamIssueViewMode>("board");
export const issueFilterPriority = signal<string>("all");
export const issueSearchQuery = signal("");

export const spaceGoals = signal<TeamGoalItem[]>([]);
export const teamGoalsError = signal<string | null>(null);
export const spaceProjects = signal<TeamProjectDetail[]>([]);
export const teamProjectsError = signal<string | null>(null);
export const spaceAutopilots = signal<TeamAutopilotItem[]>([]);
export const teamAutopilotsError = signal<string | null>(null);
export const spaceEmployees = signal<TeamEmployeeDetail[]>([]);
export const teamEmployeesError = signal<string | null>(null);
export const spaceActiveRuns = signal<ActiveRunItem[]>([]);
export const spaceSquads = signal<TeamSquadDetail[]>([]);
export const teamSquadsError = signal<string | null>(null);
export const spaceSkills = signal<TeamSkillItem[]>([]);
export const teamSkillsError = signal<string | null>(null);
export const selectedSkillId = signal<string>("");

export const teamChats = signal<TeamChatSession[]>([]);
export const activeChatId = signal<string>("");
export const chatMessagesById = signal<Record<string, TeamChatMessage[]>>({});
/** Per-chat cursor for older history pagination (`GET /team/v1/chats/{id}/messages?before=...&limit=50`). */
export const chatHistoryCursorById = signal<Record<string, string | null>>({});
export const chatLoadingOlderById = signal<Record<string, boolean>>({});
export const spaceUsageOverview = signal<TeamUsageOverview | null>(null);
export const inboxFilter = signal<"all" | "unread">("all");
export const teamInboxCursor = signal<string | null>(null);
export const teamInboxHasMore = signal(false);

/**
 * Merges a refreshed first page of Team Inbox items into `prev` while preserving object references
 * for unchanged rows (`D-1856`: prevents unnecessary row rebuilds on live SSE notifications) and
 * retaining any already-loaded older page rows when `preserveOlder` is true.
 */
export function mergeTeamInboxFirstPage(
  prev: ReadonlyArray<TeamInboxEntry>,
  incoming: ReadonlyArray<TeamInboxEntry>,
  preserveOlder = true,
): TeamInboxEntry[] {
  const prevById = new Map<string, TeamInboxEntry>();
  for (const row of prev) prevById.set(row.id, row);
  const incomingIds = new Set<string>();
  const head: TeamInboxEntry[] = [];
  for (const next of incoming) {
    incomingIds.add(next.id);
    const old = prevById.get(next.id);
    if (
      old &&
      old.issue_id === next.issue_id &&
      old.title === next.title &&
      old.unread === next.unread &&
      old.status_name === next.status_name &&
      old.summary === next.summary &&
      old.updated_at === next.updated_at &&
      old.failed === next.failed
    ) {
      head.push(old);
    } else {
      head.push(next);
    }
  }
  if (!preserveOlder) return head;
  // Keep tail items loaded via earlier pagination when the incoming page filled a full 50-item page.
  if (incoming.length >= 50) {
    for (const old of prev) {
      if (!incomingIds.has(old.id)) head.push(old);
    }
  }
  return head;
}

/** Appends a next-page Inbox slice deduplicated by `id` while preserving existing row references. */
export function appendTeamInboxPageItems(
  prev: ReadonlyArray<TeamInboxEntry>,
  incoming: ReadonlyArray<TeamInboxEntry>,
): TeamInboxEntry[] {
  const seen = new Set(prev.map((it) => it.id));
  const tail = incoming.filter((it) => !seen.has(it.id));
  return tail.length > 0 ? [...prev, ...tail] : [...prev];
}

export const pinnedTeamItems = signal<TeamPinRecord[]>([]);
export const runsByIssue = signal<Record<string, TeamIssueRunItem[]>>({});

/** With the name of whose it is. */
export function enrichTeamIssue(spaceId: string, it: TeamIssueSummary): TeamIssueSummary {
  const name = resolveActorName(spaceId, it.assignee_type ?? "member", it.assignee_id, it.assignee_name);
  // Who is not known yet is not called by an id.
  return { ...it, assignee_name: name === it.assignee_id ? it.assignee_name : name };
}

/** The names came after the issues: those of the open space get them now. */
export function nameAssignees(spaceId: string): void {
  if (spaceId !== teamDomainState.shownSpaceId) return;
  for (const list of [spaceIssues, myIssues, archivedIssues]) {
    let changed = false;
    const rows = untracked(list).map((row) => {
      const named = enrichTeamIssue(spaceId, row);
      if (named.assignee_name === row.assignee_name) return row;
      changed = true;
      return named;
    });
    if (changed) list.set(rows);
  }
}
