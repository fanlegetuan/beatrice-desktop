/**
 * [INPUT]:  Issues that passed the filters, how they are to be shown (`IssueViewConfig`), and what a new one in a group begins with.
 * [OUTPUT]: `IssueViewBody`: them as a board, list, table, swimlanes or Gantt chart, with a preview of one beside it, the bar for those that are
 *           selected, and how many are hidden. While there are none: `empty`, or that nothing fits the filters.
 * [POS]:    `src/features/team/`, below a bar of its own in `IssuesBoardView.tsx` and `EmbeddedIssuesView.tsx`. Upstream: the lower part of
 *           `issues/IssuesView.tsx`.
 */
import { View, cleanup, computed, effect, linkedSignal, untracked, type JSX, type ViewRef } from "nsh";
import { tr } from "../../i18n";
import { activeIssueId, activeTeamNav } from "../../state/appStore";
import { closePeek, isPeeking, openListedIssue, peekHostWidth, registerListedColumns } from "../../state/issuePeekStore";
import { keepRecentRuns } from "../../state/spaceRuns";
import { keepWakeupCues } from "../../state/spaceWakeups";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { clearIssueSelection, selectedIssueIds, setIssuesSelected, toggleIssueSelected } from "../../state/teamWaveCStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import type { TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { sliceHeadWindow } from "../../utils/windowSlice";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { IssueBatchFloatingBar } from "./IssueBatchFloatingBar";
import { IssueBoardCanvas, type GroupDefaults } from "./IssueBoard";
import { IssueListCanvas } from "./IssueListViewCanvas";
import { IssuePeekPanel, createPeekKeys } from "./IssuePeekPanel";
import { IssueGanttCanvas } from "./IssueGantt";
import { IssueSwimlaneCanvas } from "./IssueSwimlanes";
import { IssueTableCanvas } from "./IssueTableViewCanvas";
import { IssueHiddenFooter } from "./IssueToolbarParts";
import { TeamNoMatches } from "./TeamNavBits";
import { IssuesBoardLoadStates } from "./issueBoardStyleHelpers";
import { batchBusy, boardStatuses, deleteIssue, deleteSelectedIssues, moveIssueToStatus, patchSelectedIssues, pinnedIssueIds, setIssuePriority, togglePinIssue } from "./issueListActions";
import { buildIssueGroups, groupingProperty, issueListGroupOpenByKey, setIssueListGroupOpenPref, type IssueViewConfig, type filterIssuesForView } from "./issueViewsModel";

/** So many rows of a list or table, and with each press of the button below them. */
const PAGE = 80;

export interface IssueViewBodyProps {
  testID: string;
  /** Under this name it is kept which groups are open. */
  viewKey: string;
  config: IssueViewConfig;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
  /** Before the filters. */
  all: readonly TeamIssueSummary[];
  found: ReturnType<typeof filterIssuesForView>;
  search: string;
  /** Other than by the search. */
  filtered: boolean;
  onReset: () => void;
  /** The columns of the board; those of the default workflow without. */
  statuses?: readonly TeamStatusEntry[];
  /** At the head of a column of a status. */
  columnExtra?: (status: string, hovered: () => boolean) => JSX.Element;
  empty: () => JSX.Element;
  /** Nothing was made here yet: the board says where to begin. */
  firstTask?: boolean;
  mayCreate: boolean;
  onCreate: (defaults: GroupDefaults) => void;
  onBindFirstTaskCreateRef?: (ref: ViewRef | null) => void;
  state?: "ready" | "loading" | "failed";
  onRetry?: () => void;
}

export function IssueViewBody(props: IssueViewBodyProps): JSX.Element {
  // Other filters begin at the top again.
  const asked = computed(() => JSON.stringify([props.viewKey, props.search, props.config.filters, props.config.tab]));
  const limit = linkedSignal(() => {
    void asked();
    return PAGE;
  });
  const mode = () => props.config.mode;
  const visible = () => props.found.visible;
  const windowed = computed(() => sliceHeadWindow(visible(), limit()));
  const more = (): void => limit.set(limit() + PAGE);
  const ready = () => (props.state ?? "ready") === "ready";
  const nothing = () => visible().length === 0 && mode() !== "board";
  const statuses = () => props.statuses ?? boardStatuses();
  const page = resolveActiveSpaceId;

  untracked(clearIssueSelection);
  cleanup(clearIssueSelection);
  keepRecentRuns();
  keepWakeupCues();
  createPeekKeys();

  // What left the list is no longer selected.
  effect(() => {
    const here = new Set(props.all.map((issue) => issue.id));
    const kept = selectedIssueIds().filter((id) => here.has(id));
    if (kept.length !== selectedIssueIds().length) selectedIssueIds.set(kept);
  });

  const groups = computed(() => {
    const { grouping, hidden_statuses, filters } = props.config;
    const { projects } = getSpaceCatalog(page());
    return buildIssueGroups(mode() === "list" ? windowed().visible : visible(), grouping, {
      statuses: spaceStatuses(),
      columns: statuses(),
      property: groupingProperty(grouping, spaceCustomProperties()),
      noValue: tr("teamIssueViews.filter.noValue"),
      onlyFilled: Boolean(props.search.trim()),
      projectTitle: (id) => projects[id]?.name ?? id,
      actorName: (issue) => resolveActorName(issue.space_id || page(), issue.assignee_type ?? "member", issue.assignee_id, issue.assignee_name),
      labels: { noAssignee: tr("team.issues.filter.noAssignee"), noProject: tr("team.issues.filter.noProject") },
      hiddenStatuses: hidden_statuses,
      explicitStatusFilter: filters.status,
    });
  });

  // The order a preview goes through them in (reactive getter, zero effect signal writes).
  const currentColumns = computed(() => {
    const open = issueListGroupOpenByKey()[props.viewKey] ?? {};
    const ids = (issues: readonly TeamIssueSummary[]): string[] => issues.map((issue) => issue.id);
    if (mode() === "board") return groups().map((group) => ids(group.issues));
    if (mode() === "list") return [groups().flatMap((group) => (open[group.key] === false ? [] : ids(group.issues)))];
    return [ids(visible())];
  });
  const unregisterColumns = registerListedColumns(currentColumns);
  cleanup(unregisterColumns);
  // A preview goes with the list. What takes its place, its own page or another issue named in it, has a page of its own.
  let previewed = false;
  effect(() => {
    const [now, id] = [isPeeking(), activeIssueId()];
    if (previewed && !now && id && !["issues", "my-issues"].includes(untracked(activeTeamNav))) activeTeamNav.set("issues");
    previewed = now;
  });
  cleanup(() => untracked(isPeeking) && closePeek());
  function open(issueId: string, shift: boolean): void {
    openListedIssue(issueId, shift);
    // The same one pressed again only closes its preview.
    if (activeIssueId() && !isPeeking() && !["issues", "my-issues"].includes(activeTeamNav())) activeTeamNav.set("issues");
  }

  return (
    <>
      <View
        testID={props.testID}
        onLayout={({ bounds }) => {
          if (bounds.size.width > 0 && Math.abs(bounds.size.width - peekHostWidth()) >= 1) peekHostWidth.set(bounds.size.width);
        }}
        style={{ position: "relative", flex: 1, minHeight: 0, minWidth: 0 }}
      >
        <IssuesBoardLoadStates showLoadError={props.state === "failed"} showLoading={props.state === "loading"} onRetry={() => props.onRetry?.()} />
        <If when={ready() && nothing()}>
          <If when={props.filtered || props.search.trim()} else={props.empty()}>
            <TeamNoMatches
              testID="team-issues-no-matches"
              title={tr("team.issues.noMatch")}
              hasFilters={props.filtered}
              hasSearch={Boolean(props.search.trim())}
              onReset={props.onReset}
              resetTestID="team-issues-no-matches-reset"
            />
          </If>
        </If>
        <If when={ready() && !nothing()}>
          <>
            <If when={mode() === "board"}>
              <IssueBoardCanvas
                groups={groups()}
                config={props.config}
                selectedIds={selectedIssueIds()}
                firstTask={props.firstTask}
                canCreate={props.mayCreate}
                columnExtra={props.columnExtra}
                onOpenIssue={open}
                onHideStatus={(key) => props.onPatchConfig({ hidden_statuses: [...new Set([...props.config.hidden_statuses, key])] })}
                onCreate={props.onCreate}
                onBindFirstTaskCreateRef={props.onBindFirstTaskCreateRef}
              />
            </If>
            <If when={mode() === "list"}>
              <IssueListCanvas
                groups={groups()}
                groupOpenState={issueListGroupOpenByKey()[props.viewKey] ?? {}}
                onToggleGroupOpen={(key, next) => void setIssueListGroupOpenPref(props.viewKey, key, next)}
                config={props.config}
                selectedIds={selectedIssueIds()}
                hiddenWindowCount={windowed().hiddenCount}
                onShowMore={more}
                onOpenIssue={open}
                onToggleSelect={toggleIssueSelected}
                onSelectMany={setIssuesSelected}
                onFocusCreate={props.onCreate}
                onQuickMoveStatus={(issue, status) => void moveIssueToStatus(issue, status)}
                onChangePriority={(issue, priority) => void setIssuePriority(issue, priority)}
                onTogglePin={(issue) => void togglePinIssue(issue)}
                onDeleteIssue={(issue) => void deleteIssue(issue)}
                pinnedIssueIds={pinnedIssueIds()}
              />
            </If>
            <If when={mode() === "table"}>
              <IssueTableCanvas
                issues={windowed().visible}
                config={props.config}
                selectedIds={selectedIssueIds()}
                hiddenWindowCount={windowed().hiddenCount}
                onShowMore={more}
                onPatchConfig={props.onPatchConfig}
                onOpenIssue={open}
                onToggleSelect={toggleIssueSelected}
                onSelectMany={setIssuesSelected}
              />
            </If>
            <If when={mode() === "swimlanes"}>
              <IssueSwimlaneCanvas
                issues={visible()}
                allIssues={props.all}
                statuses={statuses()}
                config={props.config}
                onPatchConfig={props.onPatchConfig}
                mayChange={props.mayCreate}
                onOpenIssue={open}
              />
            </If>
            <If when={mode() === "gantt"}>
              <IssueGanttCanvas issues={visible()} zoom={props.config.gantt_zoom} onChangeZoom={(zoom) => props.onPatchConfig({ gantt_zoom: zoom })} onOpenIssue={open} />
            </If>
          </>
        </If>
        <If when={isPeeking()}>
          <IssuePeekPanel />
        </If>
      </View>
      <If when={selectedIssueIds().length > 0}>
        <IssueBatchFloatingBar
          selectedIds={selectedIssueIds()}
          issues={props.all}
          busy={batchBusy()}
          onBatchPatch={(fields) => void patchSelectedIssues(fields)}
          onBatchDelete={() => void deleteSelectedIssues()}
          onClear={clearIssueSelection}
        />
      </If>
      <If when={ready() && !nothing() && props.found.hiddenCount > 0}>
        <IssueHiddenFooter config={props.config} count={props.found.hiddenCount} statusKeys={props.found.hiddenStatusKeys} onPatchConfig={props.onPatchConfig} />
      </If>
    </>
  );
}
