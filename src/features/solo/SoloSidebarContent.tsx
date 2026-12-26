/**
 * [INPUT]:  Solo workspaces, sessions, pinned/tag/search/inbox filters, `SoloSidebarAddPopover`,
 *           `SoloSidebarWorkspaceGroup`, `SoloSidebarSessionRow`, `SoloSidebarSearchResults`.
 * [OUTPUT]: Beatrice Solo left sidebar matching upstream `SidebarTopNav` + Pinned +
 *           `ProjectsSection`/`ProjectNode`/`SessionItem`, plus Tasks & Inbox modes.
 * [POS]:    Solo left sidebar shell (`src/features/solo/SoloSidebarContent.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { createLazyComponent } from "../../components/LazyMount";
import { SidebarTopNav } from "../../components/sidebar/SidebarTopNav";
import { AppPopover, beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSessionId,
  bulkArchiveWorkspaceSessionsAction,
  connectionMode,
  deleteSoloSession,
  deleteWorkspaceAction,
  hasRunningSessionOrOrcaInWorkspace,
  isStreaming,
  leftSidebarWidth,
  listedSessions,
  pinnedSessionsList,
  sessionsForWorkspace,
  sidebarMainStyle,
  sidebarPinnedStyle,
  sidebarSearchQuery,
  workspaces,
} from "../../state/appStore";
import { showArchivedSessions, soloSidebarViewMode } from "../../state/m3Store";
import { loadedMessages, messageCount } from "../../state/messageStore";
import { getProjectDisplayName, pinnedWorkspaceIds } from "../../state/projectPrefsStore";
import {
  compareSidebarSearchEntries,
  currentSidebarSearchFilters,
  evaluateSidebarSearchSession,
  sidebarSearchSortBy,
} from "../../state/sidebarSearchStore";
import { soloInboxMode } from "../../state/soloInboxStore";
import { selectedTagFilterIds, sessionMatchesTagFilter } from "../../state/taskTagsStore";
import { stay } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { AwbDeleteProjectDialog, ProjectAppearanceDialog } from "./SoloProjectDialogs";
import { SoloSidebarAddPopover, SoloSidebarFolderImportRetryBar } from "./SoloSidebarAddPopover";
import { SoloSidebarSearchResults } from "./SoloSidebarSearchResults";
import { SoloSidebarSessionRow } from "./SoloSidebarSessionRow";
import { SoloSidebarWorkspaceGroup } from "./SoloSidebarWorkspaceGroup";
import { TaskTagFilterBar } from "./TaskTagComponents";

type SoloTaskInboxProps = { onRequestDelete: (session: SoloSessionItem) => void };
const LazySoloTaskInbox = createLazyComponent<SoloTaskInboxProps>("SoloTaskInbox", async () => {
  const mod = await import("./SoloTaskInbox");
  return mod.SoloTaskInbox;
});

/** Beatrice Solo left sidebar matching upstream SidebarTopNav + Pinned + ProjectsSection/ProjectNode/SessionItem. */
export function SoloSidebarContent() {
  const tokens = () => activeTheme().tokens;
  const addMenuOpen = signal(false);
  const filterMenuOpen = signal(false);
  const importOpen = signal(false);
  const importBusy = signal(false);
  const projectsHeaderHovered = signal(false);
  const hoveredSessionId = signal<string | null>(null);
  const hoveredWorkspaceId = signal<string | null>(null);
  const openWsMenuId = signal<string | null>(null);
  const renamingWsId = signal<string | null>(null);
  const renameWsDraft = signal("");
  const appearanceWs = signal<SoloWorkspaceItem | null>(null);
  const deleteAwbWs = signal<SoloWorkspaceItem | null>(null);

  async function handleConfirmDeleteSession(session: SoloSessionItem): Promise<void> {
    const ok = await stay(requestConfirm({
      testID: "confirm-dialog",
      title: tr("ccAgent.sidebar.confirmDelete.title"),
      description: `${session.title} — ${tr("ccAgent.sidebar.confirmDelete.description")}`,
      destructive: true,
    }));
    if (!ok) return;
    deleteSoloSession(session.id);
    showToast({ title: `${tr("toast.sessionDeleted")}: ${session.title}`, tone: "info" });
  }

  async function handleRequestDeleteOrRemoveWorkspace(ws: SoloWorkspaceItem): Promise<void> {
    if (ws.rootUri === "awb://default") return;
    if (hasRunningSessionOrOrcaInWorkspace(ws.id)) {
      showToast({
        title: ws.kind === "ssh" ? tr("solo.project.busyRemoveSsh") : tr("solo.project.busyDelete"),
        tone: "warning",
      });
      return;
    }
    if (ws.kind === "ssh") {
      const archiveCount = listedSessions().filter((s) => s.workspaceId === ws.id && !s.archived).length;
      const ok = await stay(requestConfirm({
        testID: "confirm-dialog",
        title: trVars("solo.project.removeSshTitle", { name: getProjectDisplayName(ws) }),
        description: trVars("solo.project.removeSshDesc", { count: String(archiveCount) }),
        confirmLabel: tr("solo.project.removeSshConfirm"),
        destructive: true,
      }));
      if (!ok) return;
      try {
        await stay(deleteWorkspaceAction(ws.id));
        showToast({ title: trVars("solo.project.sshRemoved", { name: getProjectDisplayName(ws) }), tone: "info" });
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
      return;
    }
    deleteAwbWs.set(ws);
  }

  async function handleCommitAwbDelete(ws: SoloWorkspaceItem): Promise<void> {
    try {
      await stay(deleteWorkspaceAction(ws.id));
      showToast({ title: `${tr("toast.workspaceDeleted")}: ${ws.name}`, tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleBulkArchiveWorkspace(ws: SoloWorkspaceItem): Promise<void> {
    const restoring = showArchivedSessions();
    if (!restoring) {
      const candidates = listedSessions().filter((s) => s.workspaceId === ws.id && !s.archived && !s.pinned).length;
      if (candidates === 0) return;
      const ok = await stay(requestConfirm({
        testID: "confirm-dialog",
        title: trVars("solo.project.archiveAllTitle", { name: getProjectDisplayName(ws) }),
        description: trVars("solo.project.archiveAllDesc", { count: String(candidates) }),
        destructive: true,
      }));
      if (!ok) return;
    }
    const res = bulkArchiveWorkspaceSessionsAction(ws.id, !restoring);
    showToast({
      title: trVars(restoring ? "solo.project.unarchiveAllDone" : "solo.project.archiveAllDone", {
        count: String(res.count),
      }),
      tone: "info",
    });
  }

  const visiblePinned = () => pinnedSessionsList().filter((s) => sessionMatchesTagFilter(s.id));

  /**
   * Matches upstream `projectGrouping.ts:483-508`:
   * AWB/SSH remote workspace sessions are workspace anchors and stay nested under
   * their workspace folder even with 0 messages. Only unbound/local/demo 0-message
   * drafts classify above workspace folders.
   */
  const isUnclassifiedDraft = (s: SoloSessionItem): boolean => {
    if (s.pinned || messageCount(s.id) > 0) return false;
    if (connectionMode() === "real") {
      const ws = workspaces().find((w) => w.id === s.workspaceId);
      if (ws && (ws.kind === "awb" || ws.kind === "ssh")) return false;
    }
    return true;
  };

  const unclassifiedDrafts = () => {
    const out: SoloSessionItem[] = [];
    for (const ws of workspaces()) {
      for (const s of sessionsForWorkspace(ws.id)) {
        if (isUnclassifiedDraft(s) && sessionMatchesTagFilter(s.id)) {
          out.push(s);
        }
      }
    }
    return out;
  };

  const searching = () => sidebarSearchQuery().trim().length > 0;

  const visibleWorkspaces = () => {
    const list = workspaces();
    if (searching()) {
      const rawQuery = sidebarSearchQuery();
      const filters = currentSidebarSearchFilters();
      const sortBy = sidebarSearchSortBy();
      const nowMs = Date.now();
      const matchedWorkspaces: Array<{
        ws: (typeof list)[number];
        best: { session: SoloSessionItem; match: NonNullable<ReturnType<typeof evaluateSidebarSearchSession>> };
      }> = [];
      for (const ws of list) {
        const children = sessionsForWorkspace(ws.id).filter(
          (s) => !s.pinned && !isUnclassifiedDraft(s) && sessionMatchesTagFilter(s.id),
        );
        if (children.length === 0) continue;
        const topSession = children[0];
        const topMatch = evaluateSidebarSearchSession(topSession, loadedMessages(topSession.id), rawQuery, filters, nowMs);
        if (topMatch) {
          matchedWorkspaces.push({ ws, best: { session: topSession, match: topMatch } });
        }
      }
      return matchedWorkspaces
        .sort((a, b) => compareSidebarSearchEntries(a.best, b.best, sortBy))
        .map((entry) => entry.ws);
    }
    if (list.length === 1) {
      const only = list[0];
      const nonDraftCount = sessionsForWorkspace(only.id).filter(
        (s) => !s.pinned && !isUnclassifiedDraft(s) && sessionMatchesTagFilter(s.id),
      ).length;
      if (nonDraftCount === 0 && unclassifiedDrafts().length > 0) {
        return [];
      }
    }
    return list;
  };

  // Orphan sessions whose workspaceId does not match any visible workspace (DIFF-021 "对话" group).
  const orphanConversations = () => {
    const wsIds = new Set(workspaces().map((w) => w.id));
    const rawQuery = sidebarSearchQuery();
    const base = listedSessions().filter(
      (s) => !s.pinned && !s.ephemeralDraft && !wsIds.has(s.workspaceId) && sessionMatchesTagFilter(s.id),
    );
    if (searching()) {
      const filters = currentSidebarSearchFilters();
      const sortBy = sidebarSearchSortBy();
      const nowMs = Date.now();
      const matched: Array<{ session: SoloSessionItem; match: NonNullable<ReturnType<typeof evaluateSidebarSearchSession>> }> = [];
      for (const s of base) {
        const m = evaluateSidebarSearchSession(s, loadedMessages(s.id), rawQuery, filters, nowMs);
        if (m) matched.push({ session: s, match: m });
      }
      return matched.sort((a, b) => compareSidebarSearchEntries(a, b, sortBy)).map((e) => e.session);
    }
    const includeArchived = showArchivedSessions();
    return base.filter((s) => includeArchived || !s.archived);
  };

  // Flat status-grouped task lists when `soloSidebarViewMode() === "tasks"` (DIFF-021).
  const flatVisibleTasks = () => {
    const rawQuery = sidebarSearchQuery();
    const base = listedSessions().filter((s) => !s.pinned && !s.ephemeralDraft && sessionMatchesTagFilter(s.id));
    if (searching()) {
      const filters = currentSidebarSearchFilters();
      const sortBy = sidebarSearchSortBy();
      const nowMs = Date.now();
      const matched: Array<{ session: SoloSessionItem; match: NonNullable<ReturnType<typeof evaluateSidebarSearchSession>> }> = [];
      for (const s of base) {
        const m = evaluateSidebarSearchSession(s, loadedMessages(s.id), rawQuery, filters, nowMs);
        if (m) matched.push({ session: s, match: m });
      }
      return matched.sort((a, b) => compareSidebarSearchEntries(a, b, sortBy)).map((e) => e.session);
    }
    const includeArchived = showArchivedSessions();
    return base
      .filter((s) => includeArchived || !s.archived)
      .slice()
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  };

  const hasAnySearchMatch = () => {
    if (soloSidebarViewMode() === "tasks") {
      return visiblePinned().length > 0 || flatVisibleTasks().length > 0;
    }
    return (
      visiblePinned().length > 0 ||
      unclassifiedDrafts().length > 0 ||
      orphanConversations().length > 0 ||
      visibleWorkspaces().length > 0
    );
  };
  const runningTasks = () =>
    isStreaming() ? flatVisibleTasks().filter((s) => s.id === activeSessionId()) : [];
  const activeFlatTasks = () =>
    flatVisibleTasks().filter((s) => !s.archived && !(isStreaming() && s.id === activeSessionId()));
  const archivedFlatTasks = () => flatVisibleTasks().filter((s) => Boolean(s.archived));

  /** As many columns of cards as fit: about 120 px each, one in a narrow sidebar. */
  const cardColumns = (): readonly number[] => {
    const inside = leftSidebarWidth() - 24;
    return inside >= 390 ? [0, 1, 2] : inside >= 246 ? [0, 1] : [0];
  };

  function renderSessionRow(sess: () => SoloSessionItem, indented: boolean, pinnedIdx?: () => number) {
    return (
      <SoloSidebarSessionRow
        sess={sess}
        indented={indented}
        look={() => (pinnedIdx ? sidebarPinnedStyle() : sidebarMainStyle())}
        pinnedIdx={pinnedIdx}
        visiblePinned={visiblePinned}
        hoveredSessionId={hoveredSessionId}
        setHoveredSessionId={(id) => hoveredSessionId.set(id)}
        onRequestDelete={(session) => {
          void handleConfirmDeleteSession(session);
        }}
      />
    );
  }

  return (
    <View testID="solo-left-sidebar" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <SidebarTopNav />

      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: searching() ? SPACE["2"] : SPACE["3"],
          paddingBottom: SPACE["2.5"],
          gap: SPACE["3"],
        }}
      >
        <If
          when={searching()}
          else={
            <>
              <If when={visiblePinned().length > 0}>
                <View style={{ gap: SPACE["0.5"] }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1.5"],
                      paddingLeft: SPACE["3"],
                      height: 24,
                    }}
                  >
                    <Icon
                      name="pin"
                      size={13}
                      color={themeColor("sidebar-list-muted", tokens().textTertiary)}
                    />
                    <Text
                      style={{
                        fontSize: FONT.sm,
                        fontWeight: WEIGHT.medium,
                        color: themeColor("sidebar-list-muted", tokens().textTertiary),
                      }}
                    >
                      {tr("solo.pinned")}
                    </Text>
                  </View>
                  <If
                    when={sidebarPinnedStyle() === "card"}
                    else={
                      <Each of={visiblePinned()} key={(sess) => sess.id}>
                        {(sess, idx) => renderSessionRow(sess, false, idx)}
                      </Each>
                    }
                  >
                    <View testID="solo-pinned-cards" style={{ flexDirection: "row", alignItems: "flex-start", gap: 7 }}>
                      <Each of={cardColumns()} key={(column) => String(column)}>
                        {(column) => (
                          <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
                            <Each of={visiblePinned().filter((_, i) => i % cardColumns().length === column())} key={(sess) => sess.id}>
                              {(sess) => renderSessionRow(sess, false, () => visiblePinned().findIndex((other) => other.id === sess().id))}
                            </Each>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </If>

              <View style={{ gap: SPACE["0.5"] }}>
                <SoloSidebarFolderImportRetryBar importBusy={importBusy} />

                {/* Upstream ProjectsSection.tsx:725-738: 24px muted section row with hover-revealed filter/add tools */}
                <View
                  onMouseEnter={() => projectsHeaderHovered.set(true)}
                  onMouseLeave={() => projectsHeaderHovered.set(false)}
                  style={{
                    height: 24,
                    marginBottom: SPACE["1"],
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingLeft: SPACE["3"],
                    paddingRight: SPACE["1"],
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.sm,
                      fontWeight: WEIGHT.medium,
                      color: themeColor("sidebar-list-muted", tokens().textTertiary),
                    }}
                  >
                    {tr("solo.allTasks")}
                  </Text>

                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["0.5"],
                      opacity:
                        projectsHeaderHovered() ||
                        filterMenuOpen() ||
                        addMenuOpen() ||
                        importOpen() ||
                        selectedTagFilterIds().length > 0 ||
                        showArchivedSessions()
                          ? 1
                          : 0,
                    }}
                  >
                    <Button
                      testID="solo-toggle-archived-btn"
                      tooltip={beatriceTooltip(
                        showArchivedSessions() ? tr("solo.hideArchived") : tr("solo.showArchived"),
                      )}
                      accessibilityLabel={
                        showArchivedSessions() ? tr("solo.hideArchived") : tr("solo.showArchived")
                      }
                      onPress={() => showArchivedSessions.set(!showArchivedSessions())}
                      hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: RADIUS.full,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: showArchivedSessions()
                          ? themeColor("sidebar-item-hover", tokens().sidebarItemHover)
                          : "transparent",
                      }}
                    >
                      <Icon
                        name="archive"
                        size={13}
                        color={
                          showArchivedSessions()
                            ? themeColor("text-primary", tokens().textPrimary)
                            : themeColor("sidebar-list-muted", tokens().textTertiary)
                        }
                      />
                    </Button>

                    <AppPopover
                      testID="solo-projects-filter-popover"
                      open={filterMenuOpen()}
                      onOpenChange={({ open: next }) => filterMenuOpen.set(next)}
                      placement="bottom"
                      align="end"
                      popupStyle={{ width: 220, padding: SPACE["2.5"] }}
                      trigger={
                        <Button
                          testID="solo-projects-filter-btn"
                          tooltip={beatriceTooltip(tr("solo.filterTags"))}
                          accessibilityLabel={tr("solo.filterTags")}
                          hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: RADIUS.full,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor:
                              selectedTagFilterIds().length > 0
                                ? themeColor("sidebar-item-hover", tokens().sidebarItemHover)
                                : "transparent",
                          }}
                        >
                          <Icon
                            name="filter"
                            size={13}
                            color={
                              selectedTagFilterIds().length > 0
                                ? themeColor("text-primary", tokens().textPrimary)
                                : themeColor("sidebar-list-muted", tokens().textTertiary)
                            }
                          />
                        </Button>
                      }
                    >
                      <View style={{ gap: SPACE["2"] }}>
                        <Text
                          style={{
                            fontSize: FONT.xs,
                            fontWeight: WEIGHT.medium,
                            color: themeColor("text-secondary", tokens().textSecondary),
                          }}
                        >
                          {tr("solo.filterTags")}
                        </Text>
                        <TaskTagFilterBar />
                      </View>
                    </AppPopover>

                    <SoloSidebarAddPopover
                      addMenuOpen={addMenuOpen}
                      importOpen={importOpen}
                      importBusy={importBusy}
                    />
                  </View>
                </View>

                {/* Show active tag filter chips cleanly when a tag filter is applied and popover is closed */}
                <If when={selectedTagFilterIds().length > 0 && !filterMenuOpen()}>
                  <View style={{ paddingHorizontal: SPACE["2"], paddingBottom: SPACE["1"] }}>
                    <TaskTagFilterBar />
                  </View>
                </If>

                <If
                  when={searching() && !hasAnySearchMatch()}
                  else={
                    <If
                      when={soloInboxMode()}
                      else={
                        <If
                          when={soloSidebarViewMode() === "tasks"}
                          else={
                            <>
                              <If when={unclassifiedDrafts().length > 0}>
                                <View testID="solo-unclassified-drafts" style={{ gap: SPACE["0.5"] }}>
                                  <Each of={unclassifiedDrafts()} key={(sess) => sess.id}>
                                    {(sess) => renderSessionRow(sess, false)}
                                  </Each>
                                </View>
                              </If>

                              <If when={orphanConversations().length > 0}>
                                <View testID="solo-orphan-conversations" style={{ gap: SPACE["0.5"], marginBottom: SPACE["1"] }}>
                                  <Text
                                    style={{
                                      fontSize: FONT.xs,
                                      fontWeight: WEIGHT.medium,
                                      color: themeColor("sidebar-list-muted", tokens().textTertiary),
                                      paddingLeft: SPACE["3"],
                                      height: 22,
                                      lineHeight: 22,
                                    }}
                                  >
                                    {tr("solo.conversationsGroup")}
                                  </Text>
                                  <Each of={orphanConversations()} key={(sess) => sess.id}>
                                    {(sess) => renderSessionRow(sess, false)}
                                  </Each>
                                </View>
                              </If>

                              <View style={{ gap: SPACE["1"] }}>
                                <Each
                                  of={[...visibleWorkspaces()].sort((a, b) => {
                                    if (a.rootUri === "awb://default" && b.rootUri !== "awb://default") return 1;
                                    if (b.rootUri === "awb://default" && a.rootUri !== "awb://default") return -1;
                                    const ap = pinnedWorkspaceIds().includes(a.id) ? 0 : 1;
                                    const bp = pinnedWorkspaceIds().includes(b.id) ? 0 : 1;
                                    return ap - bp;
                                  })}
                                  key={(ws) => ws.id}
                                >
                                  {(ws) => (
                                    <SoloSidebarWorkspaceGroup
                                      ws={ws}
                                      searching={searching}
                                      childSessions={() =>
                                        sessionsForWorkspace(ws().id).filter(
                                          (s) => !s.pinned && !isUnclassifiedDraft(s) && sessionMatchesTagFilter(s.id),
                                        )
                                      }
                                      hoveredWorkspaceId={hoveredWorkspaceId}
                                      openWsMenuId={openWsMenuId}
                                      renamingWsId={renamingWsId}
                                      renameWsDraft={renameWsDraft}
                                      onOpenAppearance={(item) => appearanceWs.set(item)}
                                      onRequestDeleteOrRemove={(item) => {
                                        void handleRequestDeleteOrRemoveWorkspace(item);
                                      }}
                                      onBulkArchive={(item) => {
                                        void handleBulkArchiveWorkspace(item);
                                      }}
                                      renderSessionRow={(sess, indented) => renderSessionRow(sess, indented)}
                                    />
                                  )}
                                </Each>
                              </View>
                            </>
                          }
                        >
                          <View testID="solo-task-status-view" style={{ gap: SPACE["2"] }}>
                            <If when={runningTasks().length > 0}>
                              <View style={{ gap: SPACE["0.5"] }}>
                                <Text
                                  style={{
                                    fontSize: FONT.xs,
                                    fontWeight: WEIGHT.medium,
                                    color: themeColor("info-700", tokens().info),
                                    paddingLeft: SPACE["3"],
                                    height: 22,
                                    lineHeight: 22,
                                  }}
                                >
                                  {`${tr("solo.taskView.running")} (${runningTasks().length})`}
                                </Text>
                                <Each of={runningTasks()} key={(sess) => sess.id}>
                                  {(sess) => renderSessionRow(sess, false)}
                                </Each>
                              </View>
                            </If>

                            <If when={activeFlatTasks().length > 0}>
                              <View style={{ gap: SPACE["0.5"] }}>
                                <Text
                                  style={{
                                    fontSize: FONT.xs,
                                    fontWeight: WEIGHT.medium,
                                    color: themeColor("sidebar-list-muted", tokens().textTertiary),
                                    paddingLeft: SPACE["3"],
                                    height: 22,
                                    lineHeight: 22,
                                  }}
                                >
                                  {`${tr("solo.taskView.all")} (${activeFlatTasks().length})`}
                                </Text>
                                <Each of={activeFlatTasks()} key={(sess) => sess.id}>
                                  {(sess) => renderSessionRow(sess, false)}
                                </Each>
                              </View>
                            </If>

                            <If when={archivedFlatTasks().length > 0}>
                              <View style={{ gap: SPACE["0.5"] }}>
                                <Text
                                  style={{
                                    fontSize: FONT.xs,
                                    fontWeight: WEIGHT.medium,
                                    color: themeColor("sidebar-list-muted", tokens().textTertiary),
                                    paddingLeft: SPACE["3"],
                                    height: 22,
                                    lineHeight: 22,
                                  }}
                                >
                                  {`${tr("solo.taskView.archived")} (${archivedFlatTasks().length})`}
                                </Text>
                                <Each of={archivedFlatTasks()} key={(sess) => sess.id}>
                                  {(sess) => renderSessionRow(sess, false)}
                                </Each>
                              </View>
                            </If>
                          </View>
                        </If>
                      }
                    >
                      <LazySoloTaskInbox
                        onRequestDelete={(session) => {
                          void handleConfirmDeleteSession(session);
                        }}
                      />
                    </If>
                  }
                >
                  <View
                    testID="solo-search-no-results"
                    style={{
                      paddingVertical: SPACE["6"],
                      paddingHorizontal: SPACE["3"],
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        color: themeColor("sidebar-list-muted", tokens().textTertiary),
                        textAlign: "center",
                      }}
                    >
                      {tr("solo.searchNoResults")}
                    </Text>
                  </View>
                </If>
              </View>
            </>
          }
        >
          <SoloSidebarSearchResults />
        </If>
      </Scroll>

      <ProjectAppearanceDialog
        workspace={() => appearanceWs()}
        onClose={() => appearanceWs.set(null)}
      />
      <AwbDeleteProjectDialog
        workspace={() => deleteAwbWs()}
        onClose={() => deleteAwbWs.set(null)}
        onConfirmDelete={handleCommitAwbDelete}
      />
    </View>
  );
}
