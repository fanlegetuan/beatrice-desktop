/**
 * [INPUT]:  Issues of one kind on a page about something else: of a project, or done or asked for by a digital employee, a member or a squad.
 * [OUTPUT]: `EmbeddedIssuesView`: the lists of the issue pages with their search, filters and display, kept under a name of its own.
 * [POS]:    `src/features/team/`; `SettledIssueList.tsx` and `ProjectDetailKanbanTab.tsx` use it. Upstream: `issues/IssuesView.tsx` with `fixed`,
 *           `storageKey`, `transientFilters`, `listOnly`.
 */
import { Text, View, computed, signal, untracked, type JSX } from "nsh";
import { trVars } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { activeSpace, activeTeamNav } from "../../state/appStore";
import { buildIssueFacetsQuery, keepAskedIssues } from "../../state/askedIssues";
import { isPeeking, openListedIssue } from "../../state/issuePeekStore";
import { spaceIssues, withArchived } from "../../state/teamStore";
import { FONT, SPACE } from "../../theme/scale";
import type { TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import type { GroupDefaults } from "./IssueBoard";
import { IssueDisplayMenu } from "./IssueDisplayMenu";
import { IssueFilterMenu } from "./IssueFilterMenu";
import { IssueRunsChip } from "./IssueRunsChip";
import { IssueFilterChips, IssueSearchBox } from "./IssueToolbarParts";
import { IssueViewBody, type IssueViewBodyProps } from "./IssueViewBody";
import { IssueModeMenu, IssueScopeTabs } from "./IssueViewMenus";
import { failedRunIssueIds, issueFilterFacts } from "./issueListActions";
import { countActiveIssueFilters, countIssueFacet, filterIssuesForView, getIssueViewConfig, normalizeIssueViewConfig, saveIssueViewConfigPref, type IssueViewConfig, type IssueViewFilters } from "./issueViewsModel";

export function EmbeddedIssuesView(props: {
  testID: string;
  viewKey: string;
  /** Which of the space's. */
  holds: (issue: TeamIssueSummary) => boolean;
  /** What is the same for all of them, so no filter asks for it. */
  fixed: "assignee" | "creator" | "project";
  /** Optional server-side facet filter matching `fixed` (e.g. `{ project: [projectId] }`). */
  facetsFixed?: { assignee?: string[]; creator?: string[]; project?: string[] };
  /** No other ways to show them. */
  listOnly?: boolean;
  /** Came for these only: shown as a list, and nothing of it is kept. */
  only?: IssueViewFilters | null;
  statuses?: readonly TeamStatusEntry[];
  columnExtra?: IssueViewBodyProps["columnExtra"];
  /** At the right of the bar, before the filters. */
  extra?: () => JSX.Element;
  empty: () => JSX.Element;
  onCreate?: (defaults: GroupDefaults) => void;
}): JSX.Element {
  const search = signal("");
  const failedOnly = signal(false);
  const only = untracked(() => props.only ?? null);
  const passing = signal<IssueViewConfig | null>(only && normalizeIssueViewConfig({ ...getIssueViewConfig(props.viewKey), mode: "list", tab: "all", show_sub_issues: true, hidden_statuses: [], filters: only }));

  const config = (): IssueViewConfig => {
    const kept = passing() ?? getIssueViewConfig(props.viewKey);
    return { ...kept, ...(props.listOnly ? { mode: "list" as const } : {}), ...(props.fixed === "project" ? {} : { tab: "all" as const }), filters: { ...kept.filters, [props.fixed]: undefined } };
  };
  function patchConfig(patch: Partial<IssueViewConfig>): void {
    const next = normalizeIssueViewConfig({ ...config(), ...patch });
    if (passing()) passing.set(next);
    else void saveIssueViewConfigPref(props.viewKey, next);
  }
  function clear(): void {
    search.set("");
    failedOnly.set(false);
    patchConfig({ filters: {} });
  }

  const asked = keepAskedIssues(() => ({ filters: config().filters }));
  const issues = computed(() => (config().filters.archived ? withArchived(spaceIssues()) : spaceIssues()).filter((issue) => props.holds(issue)));
  const failing = () => failedOnly() && failedRunIssueIds().size > 0;
  const facts = () => ({ query: search(), ...issueFilterFacts(), failedOnly: failing() });
  const found = () => filterIssuesForView(issues(), config(), facts());
  const filterCount = () => countActiveIssueFilters(config().filters) + (failing() ? 1 : 0);
  const mayCreate = () => Boolean(props.onCreate) && activeSpace()?.role !== "guest";

  return (
    <View style={{ position: "relative", flex: 1, minHeight: 0, minWidth: 0 }}>
      <View
        testID={`${props.testID}-toolbar`}
        style={{ flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}
      >
        <If when={props.fixed === "project"}>
          <IssueScopeTabs tab={config().tab} onTab={(tab) => patchConfig({ tab })} />
        </If>
        <IssueSearchBox query={search()} onChange={(query) => search.set(query)} />
        <IssueRunsChip
          issues={found().visible}
          narrowed={filterCount() > 0 || Boolean(search().trim()) || config().tab !== "all"}
          config={config()}
          failedOnly={failedOnly()}
          onPatchConfig={patchConfig}
          onToggleFailedOnly={() => failedOnly.set(!failedOnly())}
          onOpenIssue={(issueId) => {
            openListedIssue(issueId);
            if (!isPeeking()) activeTeamNav.set("issues");
          }}
        />
        <View style={{ flex: 1 }} />
        <Text testID={`${props.testID}-count`} style={{ fontSize: FONT.xs, color: paint.secondary() }}>{trVars("team.issues.count", { count: found().visible.length })}</Text>
        {props.extra?.()}
        <IssueFilterMenu
          config={config()}
          filterCount={filterCount()}
          without={props.fixed}
          countsOf={(facet) => countIssueFacet(issues(), config(), facet, facts())}
          facets={
            props.facetsFixed
              ? () => ({
                  spaceId: resolveActiveSpaceId(),
                  query: buildIssueFacetsQuery(config(), {
                    searchQuery: search(),
                    fixed: props.facetsFixed,
                  }),
                })
              : undefined
          }
          onPatchConfig={patchConfig}
        />
        <IssueDisplayMenu config={config()} statuses={props.statuses} onPatchConfig={patchConfig} />
        <If when={!props.listOnly}>
          <IssueModeMenu mode={config().mode} onMode={(mode) => patchConfig({ mode })} />
        </If>
      </View>
      <IssueFilterChips
        config={config()}
        failedOnly={failedOnly()}
        onPatchConfig={patchConfig}
        onToggleFailedOnly={() => failedOnly.set(!failedOnly())}
        onClearAllFilters={clear}
      />
      <IssueViewBody
        testID={`${props.testID}-body`}
        viewKey={props.viewKey}
        config={config()}
        onPatchConfig={patchConfig}
        all={issues()}
        state={asked.state()}
        onRetry={asked.retry}
        found={found()}
        search={search()}
        filtered={filterCount() > 0 || config().tab !== "all"}
        onReset={clear}
        statuses={props.statuses}
        columnExtra={props.columnExtra}
        empty={props.empty}
        firstTask={issues().length === 0}
        mayCreate={mayCreate()}
        onCreate={(defaults) => props.onCreate?.(defaults)}
      />
    </View>
  );
}
