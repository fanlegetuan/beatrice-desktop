/**
 * Team Issues (`M6:team/IssuesPage`) & My Issues (`M6:team/MyIssuesPage`) workspace orchestrator.
 * Upstream references:
 *   - `client/apps/desktop/src/renderer/features/team/pages/IssuesPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/pages/MyIssuesPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/issues/IssuesView.tsx`
 */
import { Text, View, computed, effect, linkedSignal, signal, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { activeSpaceId, activeTeamNav, connectionMode, credentials, refreshCurrentCredentials, spaces, teamNewIssueFocusNonce } from "../../state/appStore";
import { ganttZoomLevel, requestedSavedViewId, savedIssueViews } from "../../state/teamP1Store";
import { keepAskedIssues } from "../../state/askedIssues";
import { openListedIssue } from "../../state/issuePeekStore";
import { myIssuesActiveScope, type MyIssuesScope } from "../../state/myIssuesScope";
import { chooseMyIssuesScope } from "../../state/teamPlaces";
import {
  issueFilterPriority,
  issueSearchQuery,
  issueViewMode,
  myIssues,
  reloadSpaceIssuesAction,
  spaceIssues,
  teamIssuesError,
  teamIssuesLoading,
  withArchived,
} from "../../state/teamStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { SavedIssueViewRecord } from "../../transport/teamP1Client";
import { openCreateIssueDialog, closeCreateIssueDialog, createIssueDialogOpen } from "../../state/createIssueDialogStore";
import { CreateIssueDialogHost } from "./CreateIssueDialog";
import { failedRunIssueIds, issueFilterFacts } from "./issueListActions";
import type { GroupDefaults } from "./IssueBoard";
import { IssueViewBody } from "./IssueViewBody";
import { IssueViewToolbar } from "./IssueViewToolbar";
import {
  countActiveIssueFilters,
  DEFAULT_ISSUE_VIEW_CONFIG,
  filterIssuesForView,
  getIssueViewConfig,
  issueViewConfigsByKey,
  MY_ISSUES_SCOPES,
  normalizeIssueViewConfig,
  sameIssueViewConfig,
  saveIssueViewConfigPref,
  countIssueFacet,
  type IssueViewConfig,
} from "./issueViewsModel";
import { TeamEmptyState } from "./TeamNavBits";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

export function IssuesBoardView() {
  const tokens = () => activeTheme().tokens;
  const firstTaskCreateRef = signal<ViewRef | null>(null);
  let lastHandledFocusNonce = 0;

  const isMyIssues = () => activeTeamNav() === "my-issues";
  const spId = resolveActiveSpaceId;
  const spaceNavKey = computed(() => `${spId()}:${activeTeamNav()}`);
  const failedOnly = linkedSignal(() => {
    void spaceNavKey();
    return false;
  });
  const activeSavedView = linkedSignal<SavedIssueViewRecord | null>(() => {
    void spaceNavKey();
    return null;
  });
  const activeSavedConfig = linkedSignal<IssueViewConfig | null>(() => {
    void spaceNavKey();
    return null;
  });
  const viewKey = () => `team.issues.view.${spId()}${isMyIssues() ? ".my" : ""}`;

  // Effective view config: active Saved View working copy OR persisted per-space/page config,
  // synchronized with global `issueViewMode` and `ganttZoomLevel` signals for external callers.
  const config = (): IssueViewConfig => {
    const base = activeSavedConfig() ?? getIssueViewConfig(viewKey());
    return {
      ...base,
      mode: issueViewMode(),
      gantt_zoom: ganttZoomLevel(),
    };
  };

  // Sync persisted config into global `issueViewMode`/`ganttZoomLevel` both on navigation
  // and whenever async cold-start Storage hydration updates `issueViewConfigsByKey`.
  effect(() => {
    const key = viewKey();
    const persisted = issueViewConfigsByKey()[key];
    if (activeSavedView()) return;
    const resolved = persisted ?? DEFAULT_ISSUE_VIEW_CONFIG;
    const modeChanged = issueViewMode() !== resolved.mode;
    const zoomChanged = ganttZoomLevel() !== resolved.gantt_zoom;
    if (!modeChanged && !zoomChanged) return;
    let alive = true;
    queueMicrotask(() => {
      if (!alive || activeSavedView() || viewKey() !== key) return;
      if (issueViewMode() !== resolved.mode) issueViewMode.set(resolved.mode);
      if (ganttZoomLevel() !== resolved.gantt_zoom) ganttZoomLevel.set(resolved.gantt_zoom);
    });
    return () => {
      alive = false;
    };
  });

  // Focus new-issue dialog on `C` keyboard shortcut.
  effect(() => {
    const nonce = teamNewIssueFocusNonce();
    if (nonce > 0 && nonce !== lastHandledFocusNonce) {
      lastHandledFocusNonce = nonce;
      if (!canCreateIssues()) return;
      openCreateBar();
    }
  });

  // Apply a pinned saved view requested from TeamSidebarContent once mounted / views hydrated.
  effect(() => {
    const reqId = requestedSavedViewId();
    if (!reqId) return;
    const views = savedIssueViews();
    const matched = views.find((v) => v.id === reqId);
    if (!matched) return;
    handleSelectSavedView(matched);
    requestedSavedViewId.set(null);
  });

  const asked = keepAskedIssues(() => ({ filters: config().filters, scope: isMyIssues() ? myIssuesActiveScope() : undefined }));
  const sourceIssues = computed(() => {
    const rows = isMyIssues() ? myIssues() : spaceIssues();
    return config().filters.archived ? withArchived(rows) : rows;
  });

  const filterFacts = () => ({
    query: issueSearchQuery(),
    ...issueFilterFacts(),
    failedOnly: failedOnly() && failedRunIssueIds().size > 0,
    myScope: isMyIssues() ? myIssuesActiveScope() : undefined,
  });
  const filterResult = computed(() => filterIssuesForView(sourceIssues(), config(), filterFacts()));

  const filteredIssues = computed(() => filterResult().visible);

  const failedCount = computed(() => {
    const failed = failedRunIssueIds();
    return filteredIssues().filter((issue) => failed.has(issue.id)).length;
  });

  const savedViewDirty = computed((): boolean => {
    const sv = activeSavedView();
    if (!sv) return false;
    return !sameIssueViewConfig(config(), normalizeIssueViewConfig(sv.config));
  });

  function patchConfig(patch: Partial<IssueViewConfig>): void {
    const next = normalizeIssueViewConfig({ ...config(), ...patch });
    if (patch.mode) issueViewMode.set(next.mode);
    if (patch.gantt_zoom) ganttZoomLevel.set(next.gantt_zoom);
    if (activeSavedView()) {
      activeSavedConfig.set(next);
    } else {
      void saveIssueViewConfigPref(viewKey(), next);
    }
  }

  async function handleChangeMyScope(scope: MyIssuesScope): Promise<void> {
    activeSavedView.set(null);
    activeSavedConfig.set(null);
    await chooseMyIssuesScope(scope);
  }

  function handleSelectSavedView(view: SavedIssueViewRecord | null): void {
    if (!view) {
      activeSavedView.set(null);
      activeSavedConfig.set(null);
      const restored = getIssueViewConfig(viewKey());
      issueViewMode.set(restored.mode);
      ganttZoomLevel.set(restored.gantt_zoom);
      return;
    }
    const normalized = normalizeIssueViewConfig(view.config);
    activeSavedView.set(view);
    activeSavedConfig.set(normalized);
    issueViewMode.set(normalized.mode);
    ganttZoomLevel.set(normalized.gantt_zoom);
    const rawSearch = view.config?.search;
    if (typeof rawSearch === "string") issueSearchQuery.set(rawSearch);
    const rawMyScope = view.config?.my_scope;
    if (
      isMyIssues() &&
      typeof rawMyScope === "string" &&
      (MY_ISSUES_SCOPES as readonly string[]).includes(rawMyScope) &&
      rawMyScope !== myIssuesActiveScope()
    ) {
      void chooseMyIssuesScope(rawMyScope as MyIssuesScope);
    }
  }

  function handleClearAllFilters(): void {
    issueSearchQuery.set("");
    issueFilterPriority.set("all");
    failedOnly.set(false);
    patchConfig({ filters: {} });
  }

  function openCreateBar(from: GroupDefaults = {}, fromFirstTask = false): void {
    if (!canCreateIssues()) return;
    const me = credentials();
    const mine = isMyIssues() && myIssuesActiveScope() === "assigned" && me ? { type: "member" as const, id: me.userId } : null;
    const assignee = from.assignee ?? mine;
    openCreateIssueDialog({
      statusKey: from.status,
      ...(from.projectId ? { projectId: from.projectId } : {}),
      ...(from.properties ? { properties: from.properties } : {}),
      ...(assignee ? { assigneeType: assignee.type, assigneeId: assignee.id, assigneeName: resolveActorName(spId(), assignee.type, assignee.id, me?.displayName) } : {}),
      fromFirstTask,
      onReturnFocus: fromFirstTask ? () => firstTaskCreateRef()?.focus() : undefined,
    });
  }

  const activeSpaceRole = () => spaces().find((s) => s.id === spId())?.role ?? "member";
  const canCreateIssues = () => activeSpaceRole() !== "viewer" && activeSpaceRole() !== "guest";
  const hasAnyActiveFilter = () =>
    countActiveIssueFilters(config().filters) > 0 ||
    failedOnly() ||
    Boolean(issueSearchQuery().trim()) ||
    issueFilterPriority() !== "all";
  const showFirstTaskEmpty = () =>
    !isMyIssues() && sourceIssues().length === 0 && !hasAnyActiveFilter();
  const showLoadError = () => (Boolean(teamIssuesError()) && sourceIssues().length === 0) || asked.state() === "failed";
  const showLoading = () => !showLoadError() && ((teamIssuesLoading() && sourceIssues().length === 0) || asked.state() === "loading");
  function handleRetryLoad(): void {
    if (asked.state() === "failed") {
      asked.retry();
      return;
    }
    const creds = credentials();
    const sp = activeSpaceId();
    if (connectionMode() === "real" && creds && sp) {
      void reloadSpaceIssuesAction(creds, sp, refreshCurrentCredentials, isMyIssues());
    } else {
      teamIssuesError.set(null);
    }
  }

  return (
    <View
      testID="team-issues-pane"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        overflow: "hidden",
        backgroundColor: withBackdropAlpha(
          themeColor("content-area", tokens().surfaceElevated),
          wallpaperMode(),
          "d4",
        ),
      }}
    >
      <IssueViewToolbar
        isMyIssues={isMyIssues()}
        myScope={myIssuesActiveScope()}
        onChangeMyScope={(sc) => void handleChangeMyScope(sc)}
        shownCount={filteredIssues().length}
        config={config()}
        countsOf={(facet) => countIssueFacet(sourceIssues(), config(), facet, filterFacts())}
        onPatchConfig={patchConfig}
        searchQuery={issueSearchQuery()}
        onSearchChange={(q) => issueSearchQuery.set(q)}
        issues={filteredIssues()}
        onOpenIssue={(id) => openListedIssue(id)}
        failedOnly={failedOnly()}
        onToggleFailedOnly={() => failedOnly.set(!failedOnly())}
        onClearAllFilters={handleClearAllFilters}
        activeSavedView={activeSavedView()}
        savedViewDirty={savedViewDirty()}
        onSelectSavedView={handleSelectSavedView}
        onSavedViewUpdated={(view) => {
          activeSavedView.set(view);
          activeSavedConfig.set(normalizeIssueViewConfig(view.config));
        }}
        onToggleCreate={() => (createIssueDialogOpen() ? closeCreateIssueDialog() : openCreateBar())}
        onFocusCreate={() => openCreateBar()}
      />

      <IssueViewBody
        testID="team-issues-body"
        viewKey={viewKey()}
        config={config()}
        onPatchConfig={patchConfig}
        all={sourceIssues()}
        found={filterResult()}
        search={issueSearchQuery()}
        filtered={countActiveIssueFilters(config().filters) > 0 || (failedOnly() && failedCount() > 0)}
        onReset={handleClearAllFilters}
        state={showLoadError() ? "failed" : showLoading() ? "loading" : "ready"}
        onRetry={handleRetryLoad}
        firstTask={showFirstTaskEmpty()}
        mayCreate={canCreateIssues()}
        onCreate={(defaults) => openCreateBar(defaults, showFirstTaskEmpty() && defaults.status === "todo")}
        onBindFirstTaskCreateRef={(ref) => firstTaskCreateRef.set(ref)}
        empty={() => (
          <TeamEmptyState
            testID="team-issues-empty-state"
            icon="list-todo"
            title={
              isMyIssues()
                ? tr(`team.issues.my.empty.${myIssuesActiveScope()}`)
                : tr("team.issues.empty")
            }
            action={
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <Button
                  testID="team-issues-empty-new-btn"
                  onPress={() => openCreateBar()}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.md,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1"],
                  }}
                >
                  <Icon name="plus" size={13} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.newIssue")}
                  </Text>
                </Button>
                <If when={!isMyIssues()}>
                  <Button
                    testID="team-issues-empty-chat-btn"
                    onPress={() => activeTeamNav.set("chat")}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1"],
                    }}
                  >
                    <Icon name="message-square" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.issues.breakDownWithChat")}
                    </Text>
                  </Button>
                </If>
              </View>
            }
          />
        )}
      />
      <CreateIssueDialogHost />
    </View>
  );
}
