/**
 * [INPUT]:  Team space/inbox/filter/selection stores and shortcuts.
 * [OUTPUT]: `TeamInboxPane` coordinating Team Inbox state, keyboard navigation,
 *           data loading (`teamInboxLoader.ts`), mutations (`teamInboxMutations.ts`),
 *           list (`TeamInboxListColumn.tsx`), and detail (`TeamInboxDetailColumn.tsx`).
 * [POS]:    `src/features/team/`, aligned with upstream `InboxPage.tsx`, `EmptyState.tsx`, and `useListColumnWidth.ts`.
 */
import { View, batch, cleanup, computed, effect, keymap, linkedSignal, platform, signal, untracked } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { hasPendingConfirm } from "../../components/ui";
import {
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  hasOpenModal,
  openIssue,
  refreshCurrentCredentials,
  settingsOpen,
  teamInbox,
} from "../../state/appStore";
import { authEpochVersion } from "../../state/authEpoch";
import {
  effectiveShortcutCombo,
  resolvePlatformShortcutCombo,
  shortcutOverrides,
} from "../../state/settingsP1Store";
import { reportSilentError } from "../../state/diagnosticsStore";
import { openGoalDetailAction } from "../../state/teamWaveCStore";
import {
  archivedInboxCursor,
  archivedInboxItems,
  inboxUnreadBySpace,
  manageInboxP2Action,
  requestedInboxViewTab,
  setPendingIssueLanding,
  snoozedInboxItems,
} from "../../state/teamP2Store";
import { spaceLabels, spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { runsAtIssues } from "../../state/spaceRuns";
import {
  inboxFilter,
  runsByIssue,
  spaceEmployees,
  spaceProjects,
  teamInboxCursor,
  teamInboxHasMore,
} from "../../state/teamStore";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { markTeamInboxRead } from "../../transport/teamClient";
import type { TeamInboxEntry } from "../../transport/types";
import {
  countInboxFilters,
  EMPTY_INBOX_FILTERS,
  filterInboxEntries,
  INBOX_LIST_MAX_WIDTH,
  INBOX_LIST_MIN_WIDTH,
  INBOX_NARROW_BREAKPOINT,
  inboxActorFilterKey,
  inboxListWidth,
  mapRawToInboxEntry,
  selectAdjacentInboxIssueId,
  setInboxListWidthPref,
  type InboxFilterState,
  type InboxViewTab,
} from "./inboxModel";
import { TeamInboxCustomSnoozeDialog } from "./TeamInboxCustomSnoozeDialog";
import { TeamInboxDetailColumn } from "./TeamInboxDetailColumn";
import type { InboxActorFilterOption, InboxStatusFilterOption } from "./TeamInboxHeader";
import { TeamInboxListColumn } from "./TeamInboxListColumn";
import type { TeamInboxUndoEntry } from "./TeamInboxSubpanels";
import { createTeamInboxLoader, INBOX_INITIAL_WINDOW, INBOX_WINDOW_STEP } from "./teamInboxLoader";
import { createTeamInboxMutations } from "./teamInboxMutations";
import { localizedStatusName } from "./statusNames";

export function TeamInboxPane() {
  const tokens = () => activeTheme().tokens;
  const paneWidth = signal(1200);
  const narrow = () => paneWidth() < INBOX_NARROW_BREAKPOINT;
  const selectedNonIssueEntry = signal<TeamInboxEntry | null>(null);
  const detailOnly = () => narrow() && (Boolean(activeIssueId()) || Boolean(selectedNonIssueEntry()));
  const viewTab = signal<InboxViewTab>("inbox");
  const filters = signal<InboxFilterState>(EMPTY_INBOX_FILTERS);
  const spaceEpochKey = computed(() => `${activeSpaceId()}:${authEpochVersion()}`);
  const mutedUndoByInboxId = linkedSignal<Record<string, string | null | undefined>>(() => {
    void spaceEpochKey();
    return {};
  });
  const lastUndo = linkedSignal<TeamInboxUndoEntry>(() => {
    void spaceEpochKey();
    return null;
  });
  const loadingExtra = linkedSignal(() => {
    void spaceEpochKey();
    return false;
  });
  const tabLoading = linkedSignal(() => {
    void spaceEpochKey();
    return false;
  });
  const tabLoadError = linkedSignal<string | null>(() => {
    void spaceEpochKey();
    return null;
  });
  const renderLimit = linkedSignal(() => {
    void spaceEpochKey();
    return INBOX_INITIAL_WINDOW;
  });
  const inboxActorFacets = linkedSignal<{ actors: Record<string, number>; actor_names: Record<string, string> }>(() => {
    void spaceEpochKey();
    return { actors: {}, actor_names: {} };
  });
  const customSnoozeTarget = linkedSignal<TeamInboxEntry | null>(() => {
    void spaceEpochKey();
    return null;
  });
  let snoozedAutoCheckedKey = "";
  let lastSpaceId = activeSpaceId();
  let lastAuthEpoch = authEpochVersion();

  const effectiveFilters = (): InboxFilterState => ({
    ...filters(),
    unreadOnly: filters().unreadOnly || inboxFilter() === "unread",
  });

  const activeRunningIssueIds = computed<Set<string>>(() => {
    const out = new Set<string>();
    for (const [issueId, entry] of runsAtIssues()) {
      if (entry.working.length > 0 || entry.queued.length > 0) out.add(issueId);
    }
    for (const [issueId, list] of Object.entries(runsByIssue())) {
      if (list.some((r) => r.status === "running" || r.status === "queued")) out.add(issueId);
    }
    return out;
  });

  const issueActivityOf = (issueId: string): "running" | "queued" | null => {
    const spaceEntry = runsAtIssues().get(issueId);
    if (spaceEntry && spaceEntry.working.length > 0) return "running";
    const list = runsByIssue()[issueId] ?? [];
    if (list.some((r) => r.status === "running")) return "running";
    if (spaceEntry && spaceEntry.queued.length > 0) return "queued";
    if (list.some((r) => r.status === "queued")) return "queued";
    return null;
  };

  const rawRowsForTab = computed<TeamInboxEntry[]>(() => {
    if (viewTab() === "snoozed") return snoozedInboxItems().map(mapRawToInboxEntry);
    if (viewTab() === "archived") return archivedInboxItems().map(mapRawToInboxEntry);
    return teamInbox();
  });

  const statusOptions = computed<InboxStatusFilterOption[]>(() => {
    const seen = new Set<string>();
    const out: InboxStatusFilterOption[] = [];
    const statusMap = new Map<string, (ReturnType<typeof spaceStatuses>)[number]>();
    for (const st of spaceStatuses()) {
      if (st.key) statusMap.set(st.key, st);
      const key = (st.key || st.name || "").trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        out.push({ key, label: localizedStatusName(st, key) });
      }
    }
    for (const row of rawRowsForTab()) {
      const key = (row.status_key || row.status_name || "").trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        const match = statusMap.get(key);
        out.push({ key, label: match ? localizedStatusName(match, key) : localizedStatusName(undefined, key) });
      }
    }
    return out;
  });

  const actorOptions = computed<InboxActorFilterOption[]>(() => {
    const facets = inboxActorFacets();
    const map = new Map<string, InboxActorFilterOption>();
    for (const [key, count] of Object.entries(facets.actors)) {
      const label = facets.actor_names[key] || key.replace(/^(member|employee|system):/, "");
      map.set(key, { key, label, count });
    }
    for (const row of rawRowsForTab()) {
      const key = inboxActorFilterKey(row);
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: row.actor_name?.trim() || key.replace(/^(member|employee|system):/, ""),
        });
      }
    }
    return [...map.values()].sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  });

  const projectOptions = computed<InboxActorFilterOption[]>(() =>
    spaceProjects()
      .filter((p) => !p.archived_at)
      .map((p) => ({ key: p.id, label: p.name })),
  );

  const assigneeOptions = computed<InboxActorFilterOption[]>(() => {
    const out: InboxActorFilterOption[] = [];
    for (const e of spaceEmployees()) {
      if (!e.archived_at) out.push({ key: `employee:${e.id}`, label: e.display_name || e.name });
    }
    for (const m of spaceMembers()) {
      out.push({ key: `member:${m.user_id}`, label: m.display_name || m.user_id });
    }
    return out;
  });

  const labelOptions = computed<InboxActorFilterOption[]>(() =>
    spaceLabels().map((l) => ({ key: l.id, label: l.name })),
  );

  const earliestSnoozeUntil = computed<string | null>(() => {
    let best: string | null = null;
    let bestMs = Infinity;
    for (const row of snoozedInboxItems()) {
      const iso = typeof row.snoozed_until === "string" ? row.snoozed_until : null;
      if (!iso) continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms < bestMs) {
        bestMs = ms;
        best = iso;
      }
    }
    return best;
  });

  async function handleSelectInboxEntry(it: TeamInboxEntry): Promise<void> {
    if (it.issue_id) {
      selectedNonIssueEntry.set(null);
      setPendingIssueLanding(it.issue_id, it.landing ?? null);
      await openIssue(it.issue_id);
      return;
    }
    if (it.unread && viewTab() === "inbox") {
      teamInbox.update((list) => list.map((x) => (x.id === it.id ? { ...x, unread: false } : x)));
      const creds = credentials();
      const sp = activeSpaceId();
      if (connectionMode() === "real" && creds && sp) {
        void markTeamInboxRead(creds, sp, it.id, refreshCurrentCredentials).catch((err) =>
          reportSilentError("team.inbox.markNonIssueRead", err),
        );
      }
    }
    if (it.goal_id) {
      selectedNonIssueEntry.set(null);
      activeTeamNav.set("goals");
      void openGoalDetailAction(
        connectionMode(),
        credentials(),
        it.goal_id,
        refreshCurrentCredentials,
        { forceOpen: true },
      );
      return;
    }
    activeIssueId.set("");
    selectedNonIssueEntry.set(it);
  }

  const visibleRows = computed<TeamInboxEntry[]>(() =>
    filterInboxEntries(rawRowsForTab(), effectiveFilters(), {
      archived: viewTab() === "archived",
      activeIssueIds: activeRunningIssueIds(),
      pinnedIdleKey:
        viewTab() === "inbox" && effectiveFilters().idleOnly && activeIssueId() ? activeIssueId() : null,
      openGroupKey: viewTab() === "inbox" && activeIssueId() ? activeIssueId() : null,
    }),
  );

  /** Windowed visible slice (`D-1855`): first screen draws only initial rows and grows on scroll/load-more. */
  const windowedVisibleRows = computed<TeamInboxEntry[]>(() => {
    const all = visibleRows();
    const lim = renderLimit();
    return all.length > lim ? all.slice(0, lim) : all;
  });

  const hasMoreMainOrWindow = computed(
    () =>
      viewTab() === "inbox" &&
      (renderLimit() < visibleRows().length || (teamInboxHasMore() && Boolean(teamInboxCursor()))),
  );

  const activeFilterCount = computed(() => countInboxFilters(effectiveFilters(), viewTab() === "archived"));
  const isBlank = computed(() => rawRowsForTab().length === 0 && activeFilterCount() === 0 && !tabLoading() && !tabLoadError());
  const unreadSummaryTotal = computed(() => Object.values(inboxUnreadBySpace()).reduce((a, b) => a + b, 0));

  const {
    abortAll,
    abortForTabSwitch,
    loadInboxActorFacets,
    loadSecondaryTab,
    refreshMainInbox,
    loadMoreMainInbox,
    loadMoreArchived,
  } = createTeamInboxLoader({
    viewTab,
    effectiveFilters,
    visibleRows,
    renderLimit,
    loadingExtra,
    tabLoading,
    tabLoadError,
    inboxActorFacets,
  });

  cleanup(abortAll);

  // Auto-fetch snoozed items once per space/epoch when main inbox is empty in Real mode so empty state shows count & next wake time.
  effect(() => {
    const sp = activeSpaceId();
    const ep = authEpochVersion();
    const blank = isBlank();
    const tab = viewTab();
    if (!blank || tab !== "inbox" || connectionMode() !== "real" || !sp || !credentials()) return;
    const key = `${ep}:${sp}`;
    if (snoozedAutoCheckedKey === key) return;
    snoozedAutoCheckedKey = key;
    const creds = credentials();
    const mode = connectionMode();
    queueMicrotask(() => {
      void manageInboxP2Action(mode, creds, { kind: "load-snoozed", spaceId: sp }, refreshCurrentCredentials).catch(
        (err) => reportSilentError("team.inbox.loadSnoozed", err),
      );
    });
  });

  // Reload archived/snoozed and clear shared secondary store whenever active space or auth epoch changes (`I01`).
  effect(() => {
    const sp = activeSpaceId();
    const ep = authEpochVersion();
    if (sp === lastSpaceId && ep === lastAuthEpoch) return;
    lastSpaceId = sp;
    lastAuthEpoch = ep;
    abortAll();
    const tab = untracked(viewTab);
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      batch(() => {
        if (untracked(archivedInboxItems).length > 0) archivedInboxItems.set([]);
        if (untracked(archivedInboxCursor) !== null) archivedInboxCursor.set(null);
        if (untracked(snoozedInboxItems).length > 0) snoozedInboxItems.set([]);
      });
      if (sp && (tab === "archived" || tab === "snoozed")) {
        void loadSecondaryTab(tab, sp);
      }
    });
    return () => {
      alive = false;
    };
  });

  function advanceSelectionAfterRemove(removedIssueId: string, beforeRows: readonly TeamInboxEntry[]): void {
    const current = activeIssueId();
    const nextId = selectAdjacentInboxIssueId(beforeRows, removedIssueId, current);
    if (nextId !== current) {
      if (nextId) {
        void openIssue(nextId);
      } else {
        activeIssueId.set("");
      }
    }
  }

  const {
    handleUndoBanner,
    handleArchiveOrRestore,
    retryWithSourceContext,
    recreateByHand,
    handleSnooze,
    handleToggleRead,
    handleMuteArchive,
    handleUndoMute,
    handleBulkAction,
  } = createTeamInboxMutations({
    viewTab,
    visibleRows,
    lastUndo,
    mutedUndoByInboxId,
    advanceSelectionAfterRemove,
    refreshMainInbox,
  });

  function switchView(next: InboxViewTab): void {
    if (viewTab() === next) return;
    abortForTabSwitch();
    viewTab.set(next);
    tabLoadError.set(null);
    loadingExtra.set(false);
    renderLimit.set(INBOX_INITIAL_WINDOW);
    const sp = activeSpaceId();
    if (!sp) return;
    if (next === "archived" || next === "snoozed") {
      void loadSecondaryTab(next, sp);
    } else {
      tabLoading.set(false);
    }
  }

  // Consume one-shot deep-link requests (e.g. Space Settings -> Notifications -> "View archived inbox").
  effect(() => {
    const req = requestedInboxViewTab();
    if (!req) return;
    queueMicrotask(() => {
      if (untracked(requestedInboxViewTab) !== req) return;
      requestedInboxViewTab.set(null);
      if (untracked(viewTab) !== req) {
        switchView(req);
      } else if (req === "archived" || req === "snoozed") {
        const sp = untracked(activeSpaceId);
        if (sp) void loadSecondaryTab(req, sp);
      }
    });
  });

  function moveSelectionByDelta(delta: number): void {
    const rows = visibleRows();
    if (rows.length === 0) return;
    const curId = activeIssueId();
    const curIdx = rows.findIndex((r) => r.issue_id === curId);
    const nextIdx =
      curIdx < 0
        ? delta >= 0
          ? 0
          : rows.length - 1
        : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
    const target = rows[nextIdx];
    if (!target) return;
    if (nextIdx >= renderLimit()) {
      renderLimit.set(nextIdx + INBOX_WINDOW_STEP);
    }
    if (target.issue_id !== curId) {
      void openIssue(target.issue_id);
    }
  }

  effect(() => {
    // Re-bind reactively whenever the user updates shortcut overrides in Settings -> Keyboard Shortcuts.
    shortcutOverrides();
    const canNavigate = () =>
      appMode() === "team" &&
      activeTeamNav() === "inbox" &&
      !settingsOpen() &&
      !hasOpenModal() &&
      !hasPendingConfirm();
    const disposers: Array<() => void> = [];
    const bindKey = (rawCombo: string | null, fn: () => void) => {
      if (!rawCombo) return;
      const combo = resolvePlatformShortcutCombo(rawCombo, platform.os);
      if (!combo) return;
      try {
        disposers.push(
          keymap.bind(
            combo,
            () => {
              if (!canNavigate()) return;
              fn();
            },
            { when: "notEditing" },
          ),
        );
      } catch {
        // Ignore keys unsupported by host
      }
    };
    const nextCombo = effectiveShortcutCombo("team-inbox-next");
    const prevCombo = effectiveShortcutCombo("team-inbox-prev");
    const archiveCombo = effectiveShortcutCombo("team-archive-inbox");
    const unsubArchiveCombo = effectiveShortcutCombo("team-unsubscribe-archive-inbox");
    const undoCombo = effectiveShortcutCombo("team-undo-inbox");

    bindKey(nextCombo, () => moveSelectionByDelta(1));
    if (nextCombo === "Down") bindKey("j", () => moveSelectionByDelta(1));
    bindKey(prevCombo, () => moveSelectionByDelta(-1));
    if (prevCombo === "Up") bindKey("k", () => moveSelectionByDelta(-1));
    bindKey(archiveCombo, () => {
      const cur =
        visibleRows().find((r) => (r.issue_id ? r.issue_id === activeIssueId() : r.id === selectedNonIssueEntry()?.id));
      if (cur) handleArchiveOrRestore(cur);
    });
    bindKey(unsubArchiveCombo, () => {
      const cur = visibleRows().find((r) => r.issue_id === activeIssueId());
      if (cur && cur.can_unsubscribe_archive) void handleMuteArchive(cur);
    });
    bindKey(undoCombo, () => {
      if (lastUndo()) void handleUndoBanner();
    });
    return () => {
      for (const unbind of disposers) {
        try {
          unbind();
        } catch (err) {
          reportSilentError("teamInbox.unbindShortcut", err);
        }
      }
    };
  });

  function clearFilters(): void {
    inboxFilter.set("all");
    filters.set(EMPTY_INBOX_FILTERS);
  }

  function renderDetailColumn(besideList?: boolean) {
    return (
      <TeamInboxDetailColumn
        besideList={besideList}
        narrow={narrow()}
        viewTab={viewTab()}
        isBlank={isBlank()}
        undoTitle={lastUndo()?.entry.title ?? null}
        earliestSnoozeUntil={earliestSnoozeUntil()}
        selectedNonIssueEntry={selectedNonIssueEntry()}
        visibleRows={visibleRows}
        onClearNonIssue={() => selectedNonIssueEntry.set(null)}
        onUndo={() => void handleUndoBanner()}
        onOpenSnoozed={() => switchView("snoozed")}
        onRetryWithSourceContext={(runId) => void retryWithSourceContext(runId)}
        onRecreateByHand={recreateByHand}
        onArchiveOrRestore={handleArchiveOrRestore}
        onMuteArchive={(entry, scope) => void handleMuteArchive(entry, scope)}
        onSnooze={handleSnooze}
      />
    );
  }

  return (
    <View
      testID="team-inbox-root"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - paneWidth()) >= 0.5) {
          paneWidth.set(bounds.size.width);
        }
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0 }}
    >
      <If
        when={detailOnly()}
        else={
          <ResizablePanelGroup
            testID="team-inbox-split"
            axis="horizontal"
            handleAccessibilityLabel="Resize inbox list"
            handleStyle={{ width: 1, backgroundColor: themeColor("border-default", tokens().borderDefault) }}
            handleThumbStyle={{ width: 0, height: 0, backgroundColor: "transparent" }}
            style={{ flex: 1, minHeight: 0, minWidth: 0 }}
          >
            <ResizablePanel
              testID="team-inbox-list-panel"
              fixed
              size={Math.max(INBOX_LIST_MIN_WIDTH - 1, inboxListWidth() - 1)}
              minSize={INBOX_LIST_MIN_WIDTH - 1}
              maxSize={INBOX_LIST_MAX_WIDTH - 1}
              onResize={({ size }) => void setInboxListWidthPref(size + 1, undefined, { debounce: true })}
              style={{ minHeight: 0, minWidth: 0 }}
            >
              <TeamInboxListColumn
                viewTab={viewTab()}
                narrow={narrow()}
                filters={effectiveFilters()}
                statusOptions={statusOptions()}
                actorOptions={actorOptions()}
                projectOptions={projectOptions()}
                assigneeOptions={assigneeOptions()}
                labelOptions={labelOptions()}
                unreadSummaryTotal={unreadSummaryTotal()}
                lastUndo={lastUndo()}
                tabLoading={tabLoading()}
                tabLoadError={tabLoadError()}
                loadingExtra={loadingExtra()}
                isBlank={isBlank()}
                activeFilterCount={activeFilterCount()}
                rawRowCount={rawRowsForTab().length}
                visibleRowsCount={visibleRows().length}
                windowedVisibleRows={windowedVisibleRows()}
                hasMoreMainOrWindow={hasMoreMainOrWindow()}
                selectedNonIssueEntryId={selectedNonIssueEntry()?.id ?? null}
                mutedUndoByInboxId={mutedUndoByInboxId()}
                issueActivityOf={issueActivityOf}
                onSwitchView={switchView}
                onChangeFilters={(next) => {
                  filters.set(next);
                  renderLimit.set(INBOX_INITIAL_WINDOW);
                  if (connectionMode() === "real") {
                    if (viewTab() === "inbox") {
                      void refreshMainInbox({ unreadOnly: next.unreadOnly || inboxFilter() === "unread", replaceAll: true });
                    } else if (viewTab() === "archived" && activeSpaceId()) {
                      void loadSecondaryTab("archived", activeSpaceId());
                    }
                  }
                }}
                onToggleUnreadOnly={(next) => {
                  inboxFilter.set(next ? "unread" : "all");
                  filters.set({ ...filters(), unreadOnly: next });
                  renderLimit.set(INBOX_INITIAL_WINDOW);
                  if (connectionMode() === "real") {
                    if (viewTab() === "inbox") {
                      void refreshMainInbox({ unreadOnly: next, replaceAll: true });
                    } else if (viewTab() === "archived" && activeSpaceId()) {
                      void loadSecondaryTab("archived", activeSpaceId());
                    }
                  }
                }}
                onClearFilters={() => {
                  clearFilters();
                  renderLimit.set(INBOX_INITIAL_WINDOW);
                  if (connectionMode() === "real") {
                    if (viewTab() === "inbox") {
                      void refreshMainInbox({ unreadOnly: false, replaceAll: true });
                    } else if (viewTab() === "archived" && activeSpaceId()) {
                      void loadSecondaryTab("archived", activeSpaceId());
                    }
                  }
                }}
                onResetFilters={clearFilters}
                onOpenFilterMenu={loadInboxActorFacets}
                onBulkAction={(action) => void handleBulkAction(action)}
                onSyncSummary={() =>
                  void manageInboxP2Action(connectionMode(), credentials(), { kind: "refresh-summary" }, refreshCurrentCredentials)
                }
                onLoadArchived={() => {
                  const sp = activeSpaceId();
                  if (!sp) return;
                  void loadSecondaryTab("archived", sp);
                }}
                onUndo={() => void handleUndoBanner()}
                onRetryLoad={() => {
                  const sp = activeSpaceId();
                  const tab = viewTab();
                  if (sp && (tab === "archived" || tab === "snoozed")) {
                    void loadSecondaryTab(tab, sp);
                  } else if (sp && tab === "inbox") {
                    void refreshMainInbox({ unreadOnly: effectiveFilters().unreadOnly, replaceAll: true });
                  }
                }}
                onScrollNearEnd={() => {
                  if (viewTab() === "inbox" && hasMoreMainOrWindow()) {
                    void loadMoreMainInbox();
                  } else if (viewTab() === "archived" && renderLimit() < visibleRows().length) {
                    renderLimit.set(Math.min(visibleRows().length, renderLimit() + INBOX_WINDOW_STEP));
                  }
                }}
                onLoadMoreMain={() => void loadMoreMainInbox()}
                onLoadMoreArchived={() => void loadMoreArchived()}
                onSelectEntry={(it) => void handleSelectInboxEntry(it)}
                onArchiveOrRestore={handleArchiveOrRestore}
                onSnooze={(it, until) => void handleSnooze(it, until)}
                onCustomSnooze={(it) => customSnoozeTarget.set(it)}
                onToggleRead={(it, markRead) => void handleToggleRead(it, markRead)}
                onMuteArchive={(it, scope) => void handleMuteArchive(it, scope)}
                onUndoMute={(it) => void handleUndoMute(it)}
              />
            </ResizablePanel>

            <ResizablePanel minSize={0} style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
              {renderDetailColumn(true)}
            </ResizablePanel>
          </ResizablePanelGroup>
        }
      >
        <View testID="team-inbox-detail-only" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          {renderDetailColumn(false)}
        </View>
      </If>

      <If when={customSnoozeTarget()}>
        {(target) => (
          <TeamInboxCustomSnoozeDialog
            entry={target()}
            onClose={() => customSnoozeTarget.set(null)}
            onSubmit={(untilIso) => {
              const entry = target();
              customSnoozeTarget.set(null);
              void handleSnooze(entry, untilIso);
            }}
          />
        )}
      </If>
    </View>
  );
}
