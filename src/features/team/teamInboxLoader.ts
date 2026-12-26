/**
 * [INPUT]:  Team Inbox view/filter/pagination signals from `TeamInboxPane.tsx`.
 * [OUTPUT]: `createTeamInboxLoader` managing AbortController- and ownership-guarded
 *           fetching/pagination for main inbox, archived/snoozed tabs, and actor facets.
 * [POS]:    `src/features/team/`, extracted from `TeamInboxPane.tsx`.
 */
import type { Signal } from "nsh";
import { tr } from "../../i18n";
import {
  activeSpaceId,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  teamInbox,
} from "../../state/appStore";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
} from "../../state/authEpoch";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  archivedInboxCursor,
  archivedInboxItems,
  invalidateInboxSecondaryRequests,
  manageInboxP2Action,
} from "../../state/teamP2Store";
import { effectiveTeamTimezone } from "../../state/teamTimezone";
import {
  appendTeamInboxPageItems,
  mergeTeamInboxFirstPage,
  teamInboxCursor,
  teamInboxHasMore,
} from "../../state/teamStore";
import {
  fetchTeamInboxFacets,
  fetchTeamInboxPage,
  isTeamRequestCanceledError,
} from "../../transport/teamClient";
import type { TeamInboxEntry } from "../../transport/types";
import type { InboxFilterState, InboxViewTab } from "./inboxModel";

export const INBOX_INITIAL_WINDOW = 20;
export const INBOX_WINDOW_STEP = 20;

export interface TeamInboxLoaderContext {
  viewTab: () => InboxViewTab;
  effectiveFilters: () => InboxFilterState;
  visibleRows: () => TeamInboxEntry[];
  renderLimit: Signal<number>;
  loadingExtra: Signal<boolean>;
  tabLoading: Signal<boolean>;
  tabLoadError: Signal<string | null>;
  inboxActorFacets: Signal<{ actors: Record<string, number>; actor_names: Record<string, string> }>;
}

const localTodayKey = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((x) => String(x).padStart(2, "0")).join("-");
};

export const buildInboxFilterParams = (f: InboxFilterState) => ({
  unreadOnly: f.unreadOnly,
  actors: f.actors,
  statuses: f.statuses,
  priorities: f.priorities,
  types: f.types,
  receivedDates: f.receivedDates,
  projects: f.projects,
  assignees: f.assignees,
  labels: f.labels,
  dueDates: f.dueDates,
  negated: f.negated,
  today: localTodayKey(),
  timeZone: effectiveTeamTimezone(),
});

export function createTeamInboxLoader(ctx: TeamInboxLoaderContext) {
  const {
    viewTab,
    effectiveFilters,
    visibleRows,
    renderLimit,
    loadingExtra,
    tabLoading,
    tabLoadError,
    inboxActorFacets,
  } = ctx;

  let loadGen = 0;
  let facetsGen = 0;
  let facetsController: AbortController | null = null;
  let mainInboxGen = 0;
  let mainInboxController: AbortController | null = null;

  const abortFacetsFetch = () => {
    facetsGen += 1;
    if (facetsController) {
      facetsController.abort();
      facetsController = null;
    }
  };

  const abortMainInboxFetch = () => {
    mainInboxGen += 1;
    if (mainInboxController) {
      mainInboxController.abort();
      mainInboxController = null;
    }
  };

  const abortAll = () => {
    loadGen += 1;
    abortFacetsFetch();
    abortMainInboxFetch();
    invalidateInboxSecondaryRequests();
  };

  const abortForTabSwitch = () => {
    loadGen += 1;
    abortMainInboxFetch();
    invalidateInboxSecondaryRequests();
  };

  // Load server inbox actor facets on demand when opening the Filter menu in real mode (`B8`).
  function loadInboxActorFacets(): void {
    const sp = activeSpaceId();
    const tab = viewTab();
    const mode = connectionMode();
    const creds = credentials();
    if (mode !== "real" || !sp || !creds || (tab !== "inbox" && tab !== "archived")) {
      return;
    }
    const owner = captureAccountOwnership(creds);
    abortFacetsFetch();
    const gen = facetsGen;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    facetsController = ctrl;
    void fetchTeamInboxFacets(
      creds,
      sp,
      { archived: tab === "archived", signal: ctrl?.signal },
      refreshCurrentCredentials,
    )
      .then((res) => {
        if (
          gen !== facetsGen ||
          !isAccountOwnershipCurrent(owner) ||
          !isTargetSpaceCurrent(sp, "active", owner)
        ) {
          return;
        }
        inboxActorFacets.set({ actors: res.actors, actor_names: res.actor_names });
      })
      .catch((err) => {
        if (isTeamRequestCanceledError(err) || gen !== facetsGen) return;
        reportSilentError("team.inbox.facets", err);
      })
      .finally(() => {
        if (facetsController === ctrl) facetsController = null;
      });
  }

  async function loadSecondaryTab(tab: "archived" | "snoozed", spaceId: string): Promise<void> {
    const gen = ++loadGen;
    const creds = credentials();
    const owner = creds ? captureAccountOwnership(creds) : null;
    tabLoading.set(true);
    loadingExtra.set(false);
    tabLoadError.set(null);
    try {
      const f = effectiveFilters();
      const res = await manageInboxP2Action(
        connectionMode(),
        creds,
        tab === "archived"
          ? { kind: "load-archived", spaceId, filters: buildInboxFilterParams(f) }
          : { kind: "load-snoozed", spaceId },
        refreshCurrentCredentials,
      );
      if (res?.stale || gen !== loadGen) return;
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(spaceId, "active", owner))) return;
    } catch (err) {
      if (isTeamRequestCanceledError(err) || gen !== loadGen) return;
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(spaceId, "active", owner))) return;
      reportSilentError(`team.inbox.load.${tab}`, err);
      tabLoadError.set(err instanceof Error ? err.message : tr("team.inbox.toast.actionFailed"));
    } finally {
      if (gen === loadGen) tabLoading.set(false);
    }
  }

  async function refreshMainInbox(opts?: { unreadOnly?: boolean; replaceAll?: boolean }): Promise<void> {
    const sp = activeSpaceId();
    const creds = credentials();
    if (connectionMode() !== "real" || !creds || !sp) return;
    const owner = captureAccountOwnership(creds);
    abortMainInboxFetch();
    const reqGen = mainInboxGen;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    mainInboxController = ctrl;
    tabLoadError.set(null);
    try {
      const f = effectiveFilters();
      const page = await fetchTeamInboxPage(
        creds,
        sp,
        {
          limit: 50,
          ...buildInboxFilterParams({ ...f, unreadOnly: opts?.unreadOnly ?? f.unreadOnly }),
          signal: ctrl?.signal,
        },
        refreshCurrentCredentials,
      );
      if (
        reqGen !== mainInboxGen ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(sp, "active", owner)
      ) {
        return;
      }
      const next = opts?.replaceAll
        ? page.items
        : mergeTeamInboxFirstPage(teamInbox(), page.items, true);
      teamInbox.set(next);
      teamInboxCursor.set(page.next_cursor);
      teamInboxHasMore.set(page.has_more);
    } catch (err) {
      if (
        isTeamRequestCanceledError(err) ||
        reqGen !== mainInboxGen ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(sp, "active", owner)
      ) {
        return;
      }
      reportSilentError("team.inbox.refresh", err);
      tabLoadError.set(err instanceof Error ? err.message : tr("team.inbox.toast.actionFailed"));
    } finally {
      if (mainInboxController === ctrl) mainInboxController = null;
    }
  }

  async function loadMoreMainInbox(): Promise<void> {
    const all = visibleRows();
    if (renderLimit() < all.length) {
      renderLimit.set(Math.min(all.length, renderLimit() + INBOX_WINDOW_STEP));
      return;
    }
    const sp = activeSpaceId();
    const creds = credentials();
    const cur = teamInboxCursor();
    if (connectionMode() !== "real" || !creds || !sp || !cur || !teamInboxHasMore() || loadingExtra()) {
      return;
    }
    const owner = captureAccountOwnership(creds);
    const reqGen = mainInboxGen;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    mainInboxController = ctrl;
    loadingExtra.set(true);
    try {
      const f = effectiveFilters();
      const page = await fetchTeamInboxPage(
        creds,
        sp,
        {
          limit: 50,
          cursor: cur,
          ...buildInboxFilterParams(f),
          signal: ctrl?.signal,
        },
        refreshCurrentCredentials,
      );
      if (
        reqGen !== mainInboxGen ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(sp, "active", owner) ||
        teamInboxCursor() !== cur
      ) {
        return;
      }
      const merged = appendTeamInboxPageItems(teamInbox(), page.items);
      teamInbox.set(merged);
      teamInboxCursor.set(page.next_cursor);
      teamInboxHasMore.set(page.has_more);
      renderLimit.set(Math.max(renderLimit() + INBOX_WINDOW_STEP, merged.length));
    } catch (err) {
      if (
        isTeamRequestCanceledError(err) ||
        reqGen !== mainInboxGen ||
        !isAccountOwnershipCurrent(owner) ||
        !isTargetSpaceCurrent(sp, "active", owner)
      ) {
        return;
      }
      reportSilentError("team.inbox.loadMore", err);
    } finally {
      if (mainInboxController === ctrl) mainInboxController = null;
      if (reqGen === mainInboxGen) loadingExtra.set(false);
    }
  }

  async function loadMoreArchived(): Promise<void> {
    const sp = activeSpaceId();
    const cur = archivedInboxCursor();
    const creds = credentials();
    if (!sp || !cur) return;
    const gen = loadGen;
    const owner = creds ? captureAccountOwnership(creds) : null;
    loadingExtra.set(true);
    try {
      const res = await manageInboxP2Action(
        connectionMode(),
        creds,
        { kind: "load-archived", spaceId: sp, cursor: cur, filters: buildInboxFilterParams(effectiveFilters()) },
        refreshCurrentCredentials,
      );
      if (res?.stale || gen !== loadGen) return;
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(sp, "active", owner))) return;
      renderLimit.set(Math.max(renderLimit() + INBOX_WINDOW_STEP, archivedInboxItems().length));
    } catch (err) {
      if (isTeamRequestCanceledError(err) || gen !== loadGen) return;
      if (owner && (!isAccountOwnershipCurrent(owner) || !isTargetSpaceCurrent(sp, "active", owner))) return;
      reportSilentError("team.inbox.loadMoreArchived", err);
      tabLoadError.set(err instanceof Error ? err.message : tr("team.inbox.toast.actionFailed"));
    } finally {
      if (gen === loadGen) loadingExtra.set(false);
    }
  }

  return {
    abortAll,
    abortForTabSwitch,
    loadInboxActorFacets,
    loadSecondaryTab,
    refreshMainInbox,
    loadMoreMainInbox,
    loadMoreArchived,
  };
}
