/**
 * [INPUT]:  What a list of issues is narrowed by, and how many issues each option would leave.
 * [OUTPUT]: `IssueFilterMenu`: a menu with one item for each thing to filter by; pointing at one shows its options beside it, and choosing them
 *           leaves the menu open.
 * [POS]:    `src/features/team/`, in the bars above lists of issues. Upstream: `filterMenu`, `MultiFilter` in `issues/IssuesView.tsx`,
 *           `issue-views/FilterExtras.tsx`.
 */
import { Scroll, Text, View, computed, signal, type JSX } from "nsh";
import { Button, Input, MenuItem, Submenu } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu } from "../../components/ui";
import { tr } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { keepIssueFacets } from "../../state/askedIssues";
import { spaceLabels, spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceProjects, spaceSquads } from "../../state/teamStore";
import { getSpaceCatalog } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { statusNameToWireKey, type TeamIssueFacetsQuery } from "../../transport/teamClient";
import { matchesText } from "../../utils/pinyin";
import { paint } from "../settings/SettingsKit";
import { IssueDateFilterMenu } from "./IssueDateFilterMenu";
import { IssuePropertyFilterMenu } from "./IssuePropertyFilterMenu";
import { TeamAvatarBadge } from "./TeamNavBits";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { hasDateFilter, toggleStringIn, type IssueFacet, type IssueViewConfig, type IssueViewFilters } from "./issueViewsModel";
import { localizedStatusName } from "./statusNames";

const PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;
const PROJECT_STATUSES = ["planned", "in_progress", "paused", "completed", "cancelled"] as const;
const DEFAULT_STATUSES = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"] as const;

const MENU_WIDTH = 216;
const OPTIONS_WIDTH = 256;
const OPTIONS_HEIGHT = 384;

interface Option {
  value: string;
  label: string;
  group?: string;
  icon?: () => JSX.Element;
}

const lit = () => ({ backgroundColor: paint.hover() });

/** One thing to filter by. What is beside it is made when it opens. */
function Dimension(props: { testID: string; label: string; count: number; children?: JSX.Element }): JSX.Element {
  const open = signal(false);
  return (
    <Submenu
      offset={2}
      onOpenChange={({ open: next }) => open.set(next)}
      trigger={
        <View
          testID={props.testID}
          accessibilityLabel={props.label}
          hoverStyle={lit()}
          focusStyle={lit()}
          style={{ width: MENU_WIDTH, height: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, ...(open() ? lit() : {}) }}
        >
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: props.count > 0 ? WEIGHT.medium : WEIGHT.normal, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
          <If when={props.count > 0}>
            <View style={{ paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
              <Text style={{ fontSize: FONT.xs, fontVariant: ["tabular-nums"], color: paint.primary() }}>{String(props.count)}</Text>
            </View>
          </If>
          <Icon name="chevron-right" size={14} color={paint.tertiary()} />
        </View>
      }
    >
      {props.children}
    </Submenu>
  );
}

/** Something that is on or off; the menu stays. */
function Choice(props: { testID: string; label: string; on: boolean; width?: number; icon?: () => JSX.Element; count?: number; onPress: () => void }): JSX.Element {
  return (
    <MenuItem
      testID={props.testID}
      checked={props.on}
      closeOnSelect={false}
      onSelect={() => props.onPress()}
      hoverStyle={lit()}
      style={{ ...(props.width ? { width: props.width } : {}), minHeight: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
    >
      <If when={props.icon}>{(icon) => icon()()}</If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
      <If when={props.count !== undefined}>
        <Text style={{ flexShrink: 0, fontSize: FONT.xs, fontVariant: ["tabular-nums"], color: paint.tertiary() }}>{String(props.count ?? 0)}</Text>
      </If>
      <If when={props.on}>
        <Icon name="check" size={14} color={paint.primary()} />
      </If>
    </MenuItem>
  );
}

/** Those one can choose from, with a search. */
function Options(props: { prefix: string; options: readonly Option[]; selected: readonly string[]; counts?: () => ReadonlyMap<string, number>; onToggle: (value: string) => void }): JSX.Element {
  const query = signal("");
  const shown = () => props.options.filter((option) => matchesText(option.label, query()));
  const counts = computed(() => props.counts?.() ?? null);
  return (
    <View style={{ width: OPTIONS_WIDTH, gap: SPACE["1"] }}>
      <Input
        autoCorrect={false}
        testID={`${props.prefix}-search`}
        accessibilityLabel={tr("teamIssues.picker.search")}
        placeholder={tr("teamIssues.picker.search")}
        value={query()}
        onChange={({ value }) => query.set(value)}
        onSubmit={() => {
          const only = shown();
          if (query().trim() && only.length === 1) props.onToggle(only[0]!.value);
        }}
        style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), backgroundColor: "transparent", fontSize: FONT.sm, color: paint.primary(), placeholderColor: paint.tertiary() }}
      />
      <Scroll style={{ maxHeight: OPTIONS_HEIGHT }}>
        <Each of={shown()} key={(option) => option.value}>
          {(option, index) => (
            <View>
              <If when={option().group && option().group !== shown()[index() - 1]?.group}>
                <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT.xs, color: paint.tertiary() }}>{option().group}</Text>
              </If>
              <Choice
                testID={`${props.prefix}-${option().value}`}
                label={option().label}
                icon={option().icon}
                on={props.selected.includes(option().value)}
                count={counts() ? (counts()!.get(option().value) ?? 0) : undefined}
                onPress={() => props.onToggle(option().value)}
              />
            </View>
          )}
        </Each>
        <If when={shown().length === 0}>
          <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], fontSize: FONT.sm, color: paint.tertiary() }}>{tr("teamIssues.picker.empty")}</Text>
        </If>
      </Scroll>
    </View>
  );
}

function statusOptions(): Option[] {
  const own = spaceStatuses();
  if (own.length === 0) {
    return DEFAULT_STATUSES.map((key) => ({ value: key, label: tr(`team.issues.status.${key}`), icon: () => <IssueStatusSvgIcon statusKey={key} size={14} /> }));
  }
  return own.map((status) => {
    const key = status.key ?? statusNameToWireKey(status.name);
    return { value: key, label: localizedStatusName(status, status.name), icon: () => <IssueStatusSvgIcon statusKey={key} statusCategory={status.category} color={status.color} size={14} /> };
  });
}

/** Issues are given to squads too, but not created by them. */
function actorOptions(forAssignee: boolean): Option[] {
  const face = (kind: "member" | "employee" | "squad", id: string, name: string, avatar?: string | null) => (): JSX.Element => <TeamAvatarBadge kind={kind} id={id} name={name} avatar={avatar} size={16} />;
  const known = Object.values(getSpaceCatalog(resolveActiveSpaceId()).members);
  const members = known.length > 0 ? known.map((member) => ({ id: member.id, name: member.display_name || member.name })) : spaceMembers().map((member) => ({ id: member.user_id, name: member.display_name || member.username }));
  return [
    ...(forAssignee ? [{ value: "none", label: tr("teamIssues.assignee.none") }] : []),
    ...members.map(({ id, name }) => ({ value: `member:${id}`, label: name, group: tr("teamIssues.assignee.members"), icon: face("member", id, name) })),
    ...spaceEmployees().map((employee) => {
      const name = employee.display_name || employee.name;
      return { value: `employee:${employee.id}`, label: name, group: tr("teamIssues.assignee.employees"), icon: face("employee", employee.id, name, employee.avatar) };
    }),
    ...(forAssignee ? spaceSquads().map((squad) => ({ value: `squad:${squad.id}`, label: squad.name, group: tr("teamIssues.assignee.squads"), icon: face("squad", squad.id, squad.name, squad.avatar) })) : []),
  ];
}

function labelOptions(): Option[] {
  const known = Object.values(getSpaceCatalog(resolveActiveSpaceId()).labels);
  return [
    { value: "none", label: tr("team.issues.filter.unlabeled") },
    ...(known.length > 0 ? known : spaceLabels()).map((label) => ({
      value: label.id,
      label: label.name,
      icon: () => <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: label.color || paint.tertiary() }} />,
    })),
  ];
}

export function IssueFilterMenu(props: {
  config: IssueViewConfig;
  filterCount: number;
  /** Settled by the page, so not offered. */
  without?: "assignee" | "creator" | "project";
  /** Issues under each option of a filter. */
  countsOf: (facet: IssueFacet) => ReadonlyMap<string, number>;
  /** Optional server `issues/facets` query descriptor; when provided in Real mode, live counts supersede local cache while the menu is open. */
  facets?: () => { spaceId: string; query: TeamIssueFacetsQuery } | null;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
}): JSX.Element {
  const menuOpen = signal(false);
  const filters = () => props.config.filters;
  const change = (patch: Partial<IssueViewFilters>): void => props.onPatchConfig({ filters: { ...filters(), ...patch } });
  const serverFacets = keepIssueFacets(() => {
    const req = props.facets?.();
    if (!req) return null;
    return { enabled: menuOpen(), spaceId: req.spaceId, query: req.query };
  });
  const countsFor = (facet: IssueFacet): ReadonlyMap<string, number> => {
    const live = serverFacets();
    if (live) {
      return new Map(Object.entries(live[facet] ?? {}));
    }
    return props.countsOf(facet);
  };

  /** A filter with a list of its own. */
  const list = (facet: IssueFacet, options: () => Option[], testID: string, prefix: string, label: string): JSX.Element => (
    <Dimension testID={testID} label={tr(label)} count={filters()[facet]?.length ?? 0}>
      <Options prefix={prefix} options={options()} selected={filters()[facet] ?? []} counts={() => countsFor(facet)} onToggle={(value) => change({ [facet]: toggleStringIn(filters()[facet], value) })} />
    </Dimension>
  );

  return (
    <AppMenu
      testID="team-issues-filter-popover"
      onOpenChange={({ open }) => menuOpen.set(open)}
      trigger={
        <Button
          testID="team-issues-filter-btn"
          accessibilityLabel={tr("team.issues.filter.label")}
          hoverStyle={lit()}
          style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: props.filterCount > 0 ? paint.chip() : "transparent" }}
        >
          <Icon name="filter" size={14} color={paint.primary()} />
          <Text style={{ fontSize: FONT.xs, fontWeight: props.filterCount > 0 ? WEIGHT.medium : WEIGHT.normal, color: paint.primary() }}>
            {props.filterCount > 0 ? `${tr("team.issues.filter.label")} ${props.filterCount}` : tr("team.issues.filter.label")}
          </Text>
        </Button>
      }
    >
      {list("status", statusOptions, "team-filter-dim-status", "team-filter-status", "team.issues.filter.status")}
      {list(
        "priority",
        () => PRIORITIES.map((priority) => ({ value: priority, label: tr(`team.inbox.priority.${priority}`), icon: () => <IssuePrioritySvgIcon priority={priority} size={14} /> })),
        "team-filter-dim-priority",
        "team-filter-prio",
        "team.issues.filter.priority",
      )}
      <If when={props.without !== "assignee"}>{list("assignee", () => actorOptions(true), "team-filter-dim-assignee", "team-filter-assignee", "team.issues.filter.assignee")}</If>
      <If when={props.without !== "creator"}>{list("creator", () => actorOptions(false), "team-filter-dim-creator", "team-filter-creator", "team.issues.filter.creator")}</If>
      <If when={props.without !== "project"}>
        {list(
          "project",
          () => [{ value: "none", label: tr("team.issues.filter.noProject") }, ...spaceProjects().map((project) => ({ value: project.id, label: project.name }))],
          "team-filter-dim-project",
          "team-filter-project",
          "team.issues.filter.project",
        )}
        {list(
          "project_status",
          () => PROJECT_STATUSES.map((status) => ({ value: status, label: tr(`team.org.projects.status.${status}`) })),
          "team-filter-dim-project-status",
          "team-filter-project-status",
          "team.issues.filter.projectStatus",
        )}
      </If>
      {list("label", labelOptions, "team-filter-dim-label", "team-filter-label", "team.issues.filter.labels")}
      <Dimension testID="team-filter-dim-date" label={tr("team.issues.filter.date")} count={hasDateFilter(filters()) ? 1 : 0}>
        <Scroll style={{ width: 268, maxHeight: 520 }}>
          <IssueDateFilterMenu value={filters().date} onChange={(date) => change({ date })} />
        </Scroll>
      </Dimension>
      <Dimension testID="team-filter-dim-property" label={tr("team.issues.filter.property")} count={Object.values(filters().property ?? {}).filter((values) => values.length > 0).length}>
        <Scroll style={{ width: 288, maxHeight: OPTIONS_HEIGHT }}>
          <IssuePropertyFilterMenu value={filters().property} onChange={(property) => change({ property })} />
        </Scroll>
      </Dimension>
      <Dimension testID="team-filter-dim-agent-status" label={tr("team.issues.filter.agentStatus")} count={filters().working || filters().idle ? 1 : 0}>
        <Choice testID="team-filter-agent-working" width={OPTIONS_WIDTH} label={tr("team.issues.filter.working")} on={Boolean(filters().working)} onPress={() => change({ working: !filters().working || undefined, idle: undefined })} />
        <Choice testID="team-filter-agent-idle" width={OPTIONS_WIDTH} label={tr("team.issues.filter.idle")} on={Boolean(filters().idle)} onPress={() => change({ idle: !filters().idle || undefined, working: undefined })} />
      </Dimension>
      <Choice testID="team-filter-dim-subscribed" label={tr("team.issues.filter.subscribed")} on={Boolean(filters().subscribed)} onPress={() => change({ subscribed: !filters().subscribed || undefined })} />
      <Choice testID="team-filter-dim-archived" label={tr("team.issues.filter.archived")} on={Boolean(filters().archived)} onPress={() => change({ archived: !filters().archived || undefined })} />
      <Dimension testID="team-filter-dim-read-state" label={tr("team.issues.filter.readState")} count={filters().read_state?.length ?? 0}>
        <Each of={["unread", "read"] as const} key={(state) => state}>
          {(state) => (
            <Choice
              testID={`team-filter-read-${state()}`}
              width={OPTIONS_WIDTH}
              label={tr(`team.issues.filter.${state()}`)}
              on={(filters().read_state ?? []).includes(state())}
              onPress={() => change({ read_state: toggleStringIn(filters().read_state, state()) })}
            />
          )}
        </Each>
      </Dimension>
    </AppMenu>
  );
}
