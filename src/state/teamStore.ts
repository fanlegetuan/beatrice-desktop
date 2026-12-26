/**
 * [INPUT]:  Team space bootstrap, SSE refresh triggers, and Demo/Real mode lifecycle.
 * [OUTPUT]: Space domain loaders (`loadRealTeamDomain`, `reloadSpaceIssuesAction`, `refreshSpace*Action`, `resetTeamDomainState`, `seedDemoTeamDomain`) plus unified re-exports of `src/state/team/*`.
 * [POS]:    `src/state/`.
 */
import { batch, untracked } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import { orNothing } from "./orNothing";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  fetchEmployeeActivity,
  fetchEmployeeRunCounts,
  fetchSpaceActiveRuns,
  fetchSpaceAutopilots,
  fetchSpaceEmployees,
  fetchSpaceGoals,
  fetchSpaceIssues,
  fetchSpacePins,
  fetchSpaceProjects,
  fetchSpaceSkills,
  fetchSpaceSquads,
  fetchSpaceUsageOverview,
  fetchTeamChats,
} from "../transport/teamClient";
import { employeeActivityRows, employeeRunCounts } from "./settingsWaveDStore";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { resetTeamChatWindowsState } from "./teamChatWindowStore";
import { myIssuesActiveScope } from "./myIssuesScope";
import type { AwbSessionCredentials, ConnectionMode, TeamChatSession, TeamIssueSummary } from "../transport/types";
import { messageOf } from "../utils/errors";
import {
  TEAM_LISTS,
  activeChatId,
  archivedIssues,
  awaitedTeamLists,
  chatHistoryCursorById,
  chatLoadingOlderById,
  chatMessagesById,
  enrichTeamIssue,
  inboxFilter,
  isAwaited,
  issueFilterPriority,
  issueListTurn,
  issueSearchQuery,
  issueViewMode,
  keepDetails,
  myIssues,
  pinnedTeamItems,
  runsByIssue,
  selectedSkillId,
  spaceActiveRuns,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  spaceUsageOverview,
  teamAutopilotsError,
  teamChats,
  teamDomainState,
  teamEmployeesError,
  teamGoalsError,
  teamInboxCursor,
  teamInboxHasMore,
  teamIssuesError,
  teamIssuesLoading,
  teamProjectsError,
  teamSkillsError,
  teamSquadsError,
  type TeamList,
  wakeupsRefreshRev,
} from "./team/teamDomainSignals";
import {
  clearChatPreviewOwnershipState,
  reconcileChatListPreview,
  refreshActiveChatMessages,
  resetTeamChatSeqState,
  syncServerChatPreviews,
} from "./team/teamChatDomainActions";
import { keepSame } from "./team/issueEvents";

export * from "./team/teamDomainSignals";
export * from "./team/teamChatDomainActions";
export * from "./team/teamIssueRunActions";
export * from "./team/teamOrgCreateActions";

let autopilotsRefreshSeq = 0;

/** Targeted single-endpoint Autopilot refresh for fast SSE updates (`D-1863`, <=1.5s). */
export async function refreshSpaceAutopilotsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (!spaceId) return;
  const seq = ++autopilotsRefreshSeq;
  const epoch = getAuthEpoch();
  try {
    const list = await fetchSpaceAutopilots(creds, spaceId, refreshToken);
    if (seq !== autopilotsRefreshSeq || !isAuthEpochCurrent(epoch)) return;
    if (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId) return;
    spaceAutopilots.set(keepDetails(spaceAutopilots(), list));
    teamAutopilotsError.set(null);
  } catch (err) {
    if (seq !== autopilotsRefreshSeq || !isAuthEpochCurrent(epoch)) return;
    reportSilentError("state.teamStore.refreshSpaceAutopilotsAction", err);
  }
}

export function resetTeamDomainState(): void {
  teamDomainState.contextSeq += 1;
  teamDomainState.domainLoadSeq += 1;
  teamDomainState.issuesLoadSeq += 1;
  teamDomainState.myIssuesLoadSeq += 1;
  teamDomainState.activeSpaceId = "";
  teamDomainState.shownSpaceId = "";
  resetTeamChatSeqState();
  resetTeamChatWindowsState();
  chatHistoryCursorById.set({});
  chatLoadingOlderById.set({});
  teamInboxCursor.set(null);
  teamInboxHasMore.set(false);
  spaceIssues.set([]);
  myIssues.set([]);
  archivedIssues.set([]);
  teamIssuesLoading.set(false);
  awaitedTeamLists.set(new Set());
  for (const error of Object.values(LIST_ERRORS)) error?.set(null);
  issueViewMode.set("board");
  issueFilterPriority.set("all");
  issueSearchQuery.set("");
  spaceGoals.set([]);
  spaceProjects.set([]);
  spaceAutopilots.set([]);
  wakeupsRefreshRev.set(0);
  spaceEmployees.set([]);
  spaceActiveRuns.set([]);
  spaceSquads.set([]);
  spaceSkills.set([]);
  selectedSkillId.set("");
  teamChats.set([]);
  activeChatId.set("");
  chatMessagesById.set({});
  spaceUsageOverview.set(null);
  inboxFilter.set("all");
  pinnedTeamItems.set([]);
  runsByIssue.set({});
}

export function clearTeamListErrors(): void {
  for (const error of Object.values(LIST_ERRORS)) error?.set(null);
}

export async function reloadSpaceIssuesAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
  mineOnly = false,
): Promise<boolean> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const spaceCurrent = () =>
    ctxSeq === teamDomainState.contextSeq &&
    isAuthEpochCurrent(epoch) &&
    (!teamDomainState.activeSpaceId || teamDomainState.activeSpaceId === spaceId);
  const scope = myIssuesActiveScope();

  if (mineOnly) {
    const mySeq = ++teamDomainState.myIssuesLoadSeq;
    const isMyCurrent = () => spaceCurrent() && mySeq === teamDomainState.myIssuesLoadSeq;
    try {
      const mine = await fetchSpaceIssues(creds, spaceId, { mineOnly: true, scope }, refreshToken);
      if (!isMyCurrent()) return false;
      myIssues.set(keepSame(myIssues(), mine.map((it) => enrichTeamIssue(spaceId, it))));
      issueListTurn.update((turn) => turn + 1);
      return true;
    } catch (err) {
      if (!isMyCurrent()) return false;
      reportSilentError("state.teamStore.reloadMyIssues", err);
      teamIssuesError.set(messageOf(err));
      return false;
    }
  }

  const issueSeq = ++teamDomainState.issuesLoadSeq;
  const mySeq = ++teamDomainState.myIssuesLoadSeq;
  const isFullCurrent = () => spaceCurrent() && issueSeq === teamDomainState.issuesLoadSeq;
  const isMyCurrent = () => spaceCurrent() && mySeq === teamDomainState.myIssuesLoadSeq;
  teamIssuesLoading.set(true);
  teamIssuesError.set(null);
  try {
    const [issues, mine] = await Promise.all([
      fetchSpaceIssues(creds, spaceId, false, refreshToken),
      fetchSpaceIssues(creds, spaceId, { mineOnly: true, scope }, refreshToken),
    ]);
    if (!isFullCurrent()) return false;
    spaceIssues.set(keepSame(spaceIssues(), issues.map((it) => enrichTeamIssue(spaceId, it))));
    if (isMyCurrent()) {
      myIssues.set(keepSame(myIssues(), mine.map((it) => enrichTeamIssue(spaceId, it))));
    }
    arrived("issues");
    issueListTurn.update((turn) => turn + 1);
    return true;
  } catch (err) {
    if (!isFullCurrent()) return false;
    reportSilentError("state.teamStore.reloadSpaceIssues", err);
    teamIssuesError.set(messageOf(err));
    return false;
  } finally {
    if (isFullCurrent()) {
      teamIssuesLoading.set(false);
    }
  }
}

/** Targeted single-collection SSE refreshers (1-2 HTTP requests instead of all 14 in `loadRealTeamDomain`). */
export async function refreshSpaceGoalsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const items = await fetchSpaceGoals(creds, spaceId, refreshToken);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  spaceGoals.set(keepDetails(spaceGoals(), items));
  teamGoalsError.set(null);
}

export async function refreshSpaceProjectsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const items = await fetchSpaceProjects(creds, spaceId, refreshToken);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  spaceProjects.set(items);
  teamProjectsError.set(null);
}

export async function refreshSpaceSquadsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const items = await fetchSpaceSquads(creds, spaceId, refreshToken);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  spaceSquads.set(items);
  teamSquadsError.set(null);
}

export async function refreshSpaceSkillsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const items = await fetchSpaceSkills(creds, spaceId, refreshToken);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  spaceSkills.set(items);
  const curSelected = selectedSkillId();
  if (curSelected && !items.some((s) => s.id === curSelected)) {
    selectedSkillId.set("");
  }
  teamSkillsError.set(null);
}

export async function refreshSpaceEmployeesAndRunsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const [employees, activeRuns] = await Promise.all([
    orNothing(fetchSpaceEmployees(creds, spaceId, refreshToken), "state.teamStore.refreshEmployees"),
    orNothing(fetchSpaceActiveRuns(creds, spaceId, refreshToken), "state.teamStore.refreshActiveRuns"),
  ]);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  if (employees) spaceEmployees.set(employees);
  if (activeRuns) spaceActiveRuns.set(activeRuns);
}

function mergeActiveChatsPreservingArchived(
  existing: readonly TeamChatSession[],
  incomingActive: readonly TeamChatSession[],
): TeamChatSession[] {
  const activeIds = new Set(incomingActive.map((c) => c.id));
  const preservedArchived = existing.filter(
    (c) => (c.archived || c.status === "archived") && !activeIds.has(c.id),
  );
  return [...incomingActive, ...preservedArchived];
}

export async function refreshSpaceChatsListAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const chats = await fetchTeamChats(creds, spaceId, refreshToken, "active");
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  const pendingChatIds = syncServerChatPreviews(chats);
  teamChats.update((prev) => mergeActiveChatsPreservingArchived(prev, chats));
  for (const id of pendingChatIds) reconcileChatListPreview(id);
}

export async function refreshSpacePinsAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const pins = await fetchSpacePins(creds, spaceId, refreshToken);
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  pinnedTeamItems.set(pins);
}

export async function loadArchivedTeamChatsAction(
  creds: AwbSessionCredentials | null,
  mode: ConnectionMode,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds || !spaceId) return;
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const archived = await fetchTeamChats(creds, spaceId, refreshToken, "archived");
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch) || (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId)) return;
  teamChats.update((existing) => {
    const byId = new Map(existing.map((c) => [c.id, c]));
    for (const c of archived) {
      byId.set(c.id, { ...c, archived: true, status: "archived" });
    }
    return [...byId.values()];
  });
}

/** What went wrong with a list, where its page says so. */
const LIST_ERRORS: Record<Exclude<TeamList, "chats">, typeof teamIssuesError> & { chats?: undefined } = {
  issues: teamIssuesError,
  goals: teamGoalsError,
  projects: teamProjectsError,
  autopilots: teamAutopilotsError,
  employees: teamEmployeesError,
  squads: teamSquadsError,
  skills: teamSkillsError,
};

function arrived(list: TeamList): void {
  if (isAwaited(list)) awaitedTeamLists.set(new Set([...awaitedTeamLists()].filter((other) => other !== list)));
}

function emptyTeamLists(): void {
  spaceIssues.set([]);
  myIssues.set([]);
  spaceGoals.set([]);
  spaceProjects.set([]);
  spaceAutopilots.set([]);
  spaceEmployees.set([]);
  spaceSquads.set([]);
  spaceSkills.set([]);
  teamChats.set([]);
  pinnedTeamItems.set([]);
  spaceActiveRuns.set([]);
  spaceUsageOverview.set(null);
  employeeRunCounts.set([]);
  employeeActivityRows.set([]);
}

/** Reads all lists of a space at once; each is shown as soon as it is there. */
export async function loadRealTeamDomain(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const switchingSpace = Boolean(teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== spaceId);
  if (switchingSpace) {
    teamDomainState.contextSeq += 1;
    resetTeamChatSeqState();
    chatHistoryCursorById.set({});
    chatLoadingOlderById.set({});
    chatMessagesById.set({});
  }
  const ctxSeq = teamDomainState.contextSeq;
  const domainSeq = ++teamDomainState.domainLoadSeq;
  const issueSeq = ++teamDomainState.issuesLoadSeq;
  const myIssueSeq = ++teamDomainState.myIssuesLoadSeq;
  const epoch = getAuthEpoch();
  const isCurrent = () => domainSeq === teamDomainState.domainLoadSeq && ctxSeq === teamDomainState.contextSeq && isAuthEpochCurrent(epoch);
  const spaceIssuesAreCurrent = () => isCurrent() && issueSeq === teamDomainState.issuesLoadSeq;
  const myIssuesAreCurrent = () => isCurrent() && myIssueSeq === teamDomainState.myIssuesLoadSeq;
  const scope = myIssuesActiveScope();
  teamDomainState.activeSpaceId = spaceId;
  untracked(() => batch(() => {
    // Those of one space are not shown under the name of another. What failed is awaited again.
    if (teamDomainState.shownSpaceId !== spaceId) {
      emptyTeamLists();
      awaitedTeamLists.set(new Set(TEAM_LISTS));
    } else {
      awaitedTeamLists.set(new Set(TEAM_LISTS.filter((list) => isAwaited(list) || LIST_ERRORS[list]?.())));
    }
    teamDomainState.shownSpaceId = spaceId;
    teamIssuesLoading.set(true);
    for (const error of Object.values(LIST_ERRORS)) error?.set(null);
  }));

  /** Shows a list as it arrives. One that could not be read stays as it was. */
  const show = async <T,>(list: Exclude<TeamList, "issues">, load: Promise<T>, put: (items: T) => void): Promise<void> => {
    const answer = await load.then(
      (items) => () => put(items),
      (err: unknown) => () => {
        reportSilentError(`state.teamStore.load.${list}`, err);
        LIST_ERRORS[list]?.set(messageOf(err));
      },
    );
    if (!isCurrent()) return;
    batch(() => {
      answer();
      arrived(list);
    });
  };
  /** Beside the lists; without it they are as good. */
  const add = async <T,>(what: string, load: Promise<T>, put: (value: T) => void): Promise<void> => {
    const value = await orNothing(load, `state.teamStore.load.${what}`);
    if (value !== undefined && isCurrent()) put(value);
  };
  const showIssues = async (
    list: typeof spaceIssues,
    load: Promise<TeamIssueSummary[]>,
    stillCurrent: () => boolean,
  ): Promise<void> => {
    try {
      const rows = await load;
      if (!stillCurrent()) return;
      batch(() => {
        list.set(keepSame(list(), rows.map((row) => enrichTeamIssue(spaceId, row))));
        if (list === spaceIssues) arrived("issues");
      });
    } catch (err) {
      if (!stillCurrent()) return;
      reportSilentError("state.teamStore.load.issues", err);
      teamIssuesError.set(messageOf(err));
    }
  };
  const issues = async (): Promise<void> => {
    await Promise.all([
      showIssues(spaceIssues, fetchSpaceIssues(creds, spaceId, false, refreshToken), spaceIssuesAreCurrent),
      showIssues(myIssues, fetchSpaceIssues(creds, spaceId, { mineOnly: true, scope }, refreshToken), myIssuesAreCurrent),
    ]);
    // A later full load of the issues tells of itself; mine-only SSE reloads do not stall full loads.
    if (ctxSeq !== teamDomainState.contextSeq || issueSeq !== teamDomainState.issuesLoadSeq || !isAuthEpochCurrent(epoch)) return;
    batch(() => {
      arrived("issues");
      teamIssuesLoading.set(false);
      issueListTurn.update((turn) => turn + 1);
    });
  };
  const chats = async (): Promise<void> => {
    await show("chats", fetchTeamChats(creds, spaceId, refreshToken, "active"), (rows) => {
      // Refresh authoritative confirmed previews from server chats while preserving
      // still-pending optimistic overlays and already-loaded archived chats for same-space refreshes.
      const pendingChatIds = syncServerChatPreviews(rows);
      teamChats.update((prev) => mergeActiveChatsPreservingArchived(prev, rows));
      for (const id of pendingChatIds) reconcileChatListPreview(id);
    });
    if (!isCurrent()) return;
    const open = teamChats().some((chat) => chat.id === activeChatId()) ? activeChatId() : (teamChats()[0]?.id ?? "");
    if (!open) return;
    activeChatId.set(open);
    await refreshActiveChatMessages(creds, open, refreshToken, { expectedSpaceId: spaceId });
  };

  await Promise.all([
    issues(),
    show("goals", fetchSpaceGoals(creds, spaceId, refreshToken), (items) => spaceGoals.set(keepDetails(spaceGoals(), items))),
    show("projects", fetchSpaceProjects(creds, spaceId, refreshToken), (items) => spaceProjects.set(items)),
    show("autopilots", fetchSpaceAutopilots(creds, spaceId, refreshToken), (items) => spaceAutopilots.set(keepDetails(spaceAutopilots(), items))),
    show("employees", fetchSpaceEmployees(creds, spaceId, refreshToken), (items) => spaceEmployees.set(items)),
    show("squads", fetchSpaceSquads(creds, spaceId, refreshToken), (items) => spaceSquads.set(items)),
    show("skills", fetchSpaceSkills(creds, spaceId, refreshToken), (items) => {
      spaceSkills.set(items);
      if (selectedSkillId() && !items.some((skill) => skill.id === selectedSkillId())) selectedSkillId.set("");
    }),
    chats(),
    add("usage", fetchSpaceUsageOverview(creds, spaceId, refreshToken), (usage) => spaceUsageOverview.set(usage)),
    add("pins", fetchSpacePins(creds, spaceId, refreshToken), (pins) => pinnedTeamItems.set(pins)),
    add("activeRuns", fetchSpaceActiveRuns(creds, spaceId, refreshToken), (runs) => spaceActiveRuns.set(runs)),
    add("runCounts", fetchEmployeeRunCounts(creds, spaceId, refreshToken), (counts) => employeeRunCounts.set(counts)),
    add("activity", fetchEmployeeActivity(creds, spaceId, 30, refreshToken), (rows) => employeeActivityRows.set(rows)),
  ]);
}
