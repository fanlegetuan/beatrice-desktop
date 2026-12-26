/**
 * [INPUT]:  Filtered & windowed inbox entries, loading/error/undo state, and row/header callbacks.
 * [OUTPUT]: `TeamInboxListColumn` rendering the left Team Inbox panel (header, undo bar, loading/error/empty states,
 *           windowed scrollable list of `TeamInboxRow`, and load-more controls).
 * [POS]:    `src/features/team/`, extracted from `TeamInboxPane.tsx`.
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { activeIssueId, activeSpaceId, openTeamSpaceSettings } from "../../state/appStore";
import { archivedInboxCursor, archivedInboxItems } from "../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";
import { inboxCompactMode, type InboxBulkAction, type InboxFilterState, type InboxViewTab } from "./inboxModel";
import { TeamInboxHeader, type InboxActorFilterOption, type InboxStatusFilterOption } from "./TeamInboxHeader";
import { TeamInboxRow } from "./TeamInboxRow";
import type { TeamInboxUndoEntry } from "./TeamInboxSubpanels";
import { TeamEmptyState, TeamNoMatches } from "./TeamNavBits";

export interface TeamInboxListColumnProps {
  viewTab: InboxViewTab;
  narrow: boolean;
  filters: InboxFilterState;
  statusOptions: InboxStatusFilterOption[];
  actorOptions: InboxActorFilterOption[];
  projectOptions: InboxActorFilterOption[];
  assigneeOptions: InboxActorFilterOption[];
  labelOptions: InboxActorFilterOption[];
  unreadSummaryTotal: number;
  lastUndo: TeamInboxUndoEntry;
  tabLoading: boolean;
  tabLoadError: string | null;
  loadingExtra: boolean;
  isBlank: boolean;
  activeFilterCount: number;
  rawRowCount: number;
  visibleRowsCount: number;
  windowedVisibleRows: TeamInboxEntry[];
  hasMoreMainOrWindow: boolean;
  selectedNonIssueEntryId: string | null;
  mutedUndoByInboxId: Record<string, string | null | undefined>;
  issueActivityOf: (issueId: string) => "running" | "queued" | null;
  onSwitchView: (next: InboxViewTab) => void;
  onChangeFilters: (next: InboxFilterState) => void;
  onToggleUnreadOnly: (next: boolean) => void;
  onClearFilters: () => void;
  onResetFilters: () => void;
  onOpenFilterMenu: () => void;
  onBulkAction: (action: InboxBulkAction) => void;
  onSyncSummary: () => void;
  onLoadArchived: () => void;
  onUndo: () => void;
  onRetryLoad: () => void;
  onScrollNearEnd: () => void;
  onLoadMoreMain: () => void;
  onLoadMoreArchived: () => void;
  onSelectEntry: (entry: TeamInboxEntry) => void;
  onArchiveOrRestore: (entry: TeamInboxEntry) => void;
  onSnooze: (entry: TeamInboxEntry, until: string | null) => void;
  onCustomSnooze: (entry: TeamInboxEntry) => void;
  onToggleRead: (entry: TeamInboxEntry, markRead: boolean) => void;
  onMuteArchive: (entry: TeamInboxEntry, scope?: "issue" | "subtree") => void;
  onUndoMute: (entry: TeamInboxEntry) => void;
}

export function TeamInboxListColumn(props: TeamInboxListColumnProps): JSX.Element {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      testID="team-inbox-list"
      focusable
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
      }}
    >
      <TeamInboxHeader
        viewTab={props.viewTab}
        filters={props.filters}
        statusOptions={props.statusOptions}
        actorOptions={props.actorOptions}
        projectOptions={props.projectOptions}
        assigneeOptions={props.assigneeOptions}
        labelOptions={props.labelOptions}
        unreadSummaryTotal={props.unreadSummaryTotal}
        archivedCount={archivedInboxItems().length}
        onSwitchView={props.onSwitchView}
        onChangeFilters={props.onChangeFilters}
        onToggleUnreadOnly={props.onToggleUnreadOnly}
        onClearFilters={props.onClearFilters}
        onOpenFilterMenu={props.onOpenFilterMenu}
        onBulkAction={props.onBulkAction}
        onSyncSummary={props.onSyncSummary}
        onLoadArchived={props.onLoadArchived}
      />

      <If when={props.lastUndo}>
        {(undo) => (
          <View
            testID="team-inbox-undo-bar"
            style={{
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["1.5"],
              borderBottomWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
            }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.xs,
                color: themeColor("text-secondary", tokens().textSecondary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {undo().entry.title}
            </Text>
            <Button
              testID="team-inbox-undo-btn"
              onPress={props.onUndo}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: 2,
                borderRadius: RADIUS.sm,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
              }}
            >
              <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.inbox.toast.undo")}
              </Text>
            </Button>
          </View>
        )}
      </If>

      <If when={props.tabLoading && props.rawRowCount === 0}>
        <View testID="team-inbox-loading" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE["6"] }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.inbox.list.loadingMore")}
          </Text>
        </View>
      </If>

      <If when={!props.tabLoading && Boolean(props.tabLoadError) && props.rawRowCount === 0}>
        <View
          testID="team-inbox-error"
          style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE["6"], gap: SPACE["2"] }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), textAlign: "center" }}>
            {props.tabLoadError ?? tr("team.inbox.toast.actionFailed")}
          </Text>
          <Button
            testID="team-inbox-retry-btn"
            onPress={props.onRetryLoad}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.inbox.list.retry")}
            </Text>
          </Button>
        </View>
      </If>

      <If when={!props.tabLoading && (!props.tabLoadError || props.rawRowCount > 0)}>
        <If
          when={props.isBlank}
          else={
            <Scroll
              testID="team-inbox-scroll"
              onScroll={(e) => {
                const remaining = e.contentSize.height - (e.offset.y + e.size.height);
                if (remaining <= 120) props.onScrollNearEnd();
              }}
              style={{ flex: 1, minHeight: 0 }}
              contentStyle={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], gap: 0 }}
            >
              <If
                when={props.visibleRowsCount > 0}
                else={
                  <TeamNoMatches
                    testID="team-inbox-no-matches"
                    title={tr("team.inbox.filters.empty")}
                    hasFilters={props.activeFilterCount > 0}
                    onReset={props.onResetFilters}
                    resetTestID="team-inbox-clear-filters-btn"
                  />
                }
              >
                <Each of={props.windowedVisibleRows} key={(entry) => `${props.viewTab}:${entry.id}`}>
                  {(entry) => (
                    <TeamInboxRow
                      entry={entry()}
                      viewTab={props.viewTab}
                      selected={
                        entry().issue_id
                          ? activeIssueId() === entry().issue_id
                          : props.selectedNonIssueEntryId === entry().id
                      }
                      compact={inboxCompactMode()}
                      activity={entry().issue_id ? props.issueActivityOf(entry().issue_id) : null}
                      hasMuteUndo={Object.prototype.hasOwnProperty.call(props.mutedUndoByInboxId, entry().id)}
                      onSelect={props.onSelectEntry}
                      onArchiveOrRestore={props.onArchiveOrRestore}
                      onSnooze={props.onSnooze}
                      onCustomSnooze={props.onCustomSnooze}
                      onToggleRead={props.onToggleRead}
                      onMuteArchive={props.onMuteArchive}
                      onUndoMute={props.onUndoMute}
                    />
                  )}
                </Each>

                <If when={props.hasMoreMainOrWindow}>
                  <View style={{ paddingVertical: SPACE["2"], alignItems: "center" }}>
                    <Button
                      testID="team-inbox-load-more-main-btn"
                      disabled={props.loadingExtra}
                      onPress={props.onLoadMoreMain}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["3"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {props.loadingExtra ? tr("team.inbox.list.loadingMore") : tr("team.inbox.list.loadMore")}
                      </Text>
                    </Button>
                  </View>
                </If>

                <If when={props.viewTab === "archived" && Boolean(archivedInboxCursor())}>
                  <View style={{ paddingVertical: SPACE["2"], alignItems: "center" }}>
                    <Button
                      testID="team-inbox-load-more-btn"
                      disabled={props.loadingExtra}
                      onPress={props.onLoadMoreArchived}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["3"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {props.loadingExtra ? tr("team.inbox.list.loadingMore") : tr("team.inbox.list.loadMore")}
                      </Text>
                    </Button>
                  </View>
                </If>
              </If>
            </Scroll>
          }
        >
          <If
            when={props.viewTab === "inbox" && !props.narrow}
            else={
              <TeamEmptyState
                testID="team-inbox-empty-state"
                icon={props.viewTab === "archived" ? "archive" : props.viewTab === "snoozed" ? "clock-3" : "inbox"}
                title={
                  props.viewTab === "archived"
                    ? tr("team.inbox.list.archivedEmpty")
                    : props.viewTab === "snoozed"
                      ? tr("team.inbox.list.snoozedEmpty")
                      : tr("team.inbox.list.empty")
                }
                action={
                  props.viewTab === "inbox" ? (
                    <Button
                      testID="team-inbox-empty-notif-settings"
                      onPress={() => openTeamSpaceSettings(activeSpaceId(), "notifications")}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1.5"],
                      }}
                    >
                      <Icon name="settings" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.inbox.list.notificationSettings")}
                      </Text>
                    </Button>
                  ) : undefined
                }
              />
            }
          >
            {/* Upstream InboxPage.tsx:1296: wide split-pane inbox keeps left list empty and shows the primary empty state in the right detail pane. */}
            <View style={{ flex: 1 }} />
          </If>
        </If>
      </If>
    </View>
  );
}
