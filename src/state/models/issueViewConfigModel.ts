/**
 * INPUT:  Team issues, custom properties, statuses, and `Storage`
 * OUTPUT: Issue view constants/types, config normalization, filtering/sorting/facets, and account-scoped persistence
 * POS:    L4 Issue view config & filtering module (`src/state/models/`, re-exported by `issueViewsModel.ts`)
 */
import { Storage, signal } from "nsh";
import { statusNameToWireKey } from "../../transport/teamClient";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueSummary, TeamIssueViewMode, TeamStatusEntry } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { myIssuesActiveScope, type MyIssuesScope } from "../myIssuesScope";
import { scopedStorageKey } from "../persistence";
import {
  compareByProperty,
  fitsProperties,
  isPropertyKey,
  propertyFiltersOf,
  propertyIdOf,
  type PropertyFilters,
  type PropertyKey,
} from "./issuePropertyViews";
import { dayOf } from "./runHistoryModel";

// ---------------------------------------------------------------------------
// 1. Upstream Constants & Types
// ---------------------------------------------------------------------------

/** Upstream `IssueViews.tsx:1029,1036`: board column bounds and collapsed empty strip width. */
export const BOARD_COL_MIN_WIDTH = 220;
export const BOARD_COL_MAX_WIDTH = 300;
export const BOARD_COLLAPSED_STRIP_WIDTH = 44;

/** Upstream `IssueViews.tsx:501,778` & `IssueTableView.tsx:278-279`. */
export const LIST_GROUP_HEADER_HEIGHT = 40; // h-10
export const LIST_ROW_HEIGHT = 36; // h-9
export const TABLE_GROUP_ROW_HEIGHT = 32; // h-8
export const TABLE_ROW_HEIGHT = 36; // h-9

/** Upstream `IssueGanttView.tsx:20-26,155-157`. */
export const GANTT_DAY_MS = 86_400_000;
export const GANTT_DAY_WIDTH = { day: 32, week: 12, month: 4 } as const;
export const GANTT_PAD_DAYS = { day: 3, week: 7, month: 15 } as const;
export const GANTT_MIN_DAY = -25567; // 1900-01-01
export const GANTT_MAX_DAY = 84370; // 2200-12-31
export const GANTT_LABEL_COL_WIDTH = 260;

/** Upstream `IssueTableView.tsx:37-49`. */
export const TABLE_DEFAULT_COLUMN_WIDTHS: Readonly<Record<string, number>> = {
  title: 360,
  status: 150,
  priority: 130,
  assignee: 180,
  due_date: 140,
  labels: 220,
  identifier: 96,
  project: 150,
  start_date: 130,
  created_at: 130,
  updated_at: 130,
  child_progress: 110,
  pull_requests: 200,
  creator: 150,
};

export type IssueScopeTab = "all" | "members" | "employees";
/** Of properties only those with one choice of several. */
export type BoardGrouping = "status" | "assignee" | "project" | PropertyKey;
/** Of properties also those that are ticked or not. */
export type TableGrouping = "none" | BoardGrouping;
export type SwimlaneGrouping = "assignee" | "project" | "parent";
export type GanttZoom = "day" | "week" | "month";
export type IssueSortField =
  | "position"
  | "priority"
  | "status"
  | "created_at"
  | "updated_at"
  | "due_date"
  | "start_date"
  | "title"
  | PropertyKey;
export type IssueCardProp =
  | "priority"
  | "description"
  | "assignee"
  | "startDate"
  | "dueDate"
  | "project"
  | "labels"
  | "childProgress"
  | "pullRequests";
export type IssueTableColumn = SystemColumn | PropertyKey;
export type SystemColumn =
  | "title"
  | "identifier"
  | "status"
  | "priority"
  | "assignee"
  | "labels"
  | "project"
  | "start_date"
  | "due_date"
  | "created_at"
  | "updated_at"
  | "child_progress"
  | "pull_requests"
  | "creator";

export const ISSUE_VIEW_MODES: readonly TeamIssueViewMode[] = ["board", "list", "table", "swimlanes", "gantt"];
export const ISSUE_SCOPE_TABS: readonly IssueScopeTab[] = ["all", "members", "employees"];
export const MY_ISSUES_SCOPES: readonly MyIssuesScope[] = ["all", "assigned", "created", "involved"];
export const BOARD_GROUPINGS: readonly BoardGrouping[] = ["status", "assignee", "project"];
export const TABLE_GROUPINGS: readonly TableGrouping[] = ["none", "status", "assignee", "project"];
export const SWIMLANE_GROUPINGS: readonly SwimlaneGrouping[] = ["assignee", "project", "parent"];
export const GANTT_ZOOMS: readonly GanttZoom[] = ["day", "week", "month"];
export const ISSUE_SORTS: readonly IssueSortField[] = [
  "position",
  "priority",
  "status",
  "created_at",
  "updated_at",
  "due_date",
  "start_date",
  "title",
];
export const ISSUE_CARD_PROPS: readonly IssueCardProp[] = [
  "priority",
  "description",
  "assignee",
  "startDate",
  "dueDate",
  "project",
  "labels",
  "childProgress",
  "pullRequests",
];
export const ISSUE_TABLE_COLUMNS: readonly SystemColumn[] = [
  "title",
  "identifier",
  "status",
  "priority",
  "assignee",
  "labels",
  "project",
  "start_date",
  "due_date",
  "created_at",
  "updated_at",
  "child_progress",
  "pull_requests",
  "creator",
];

export const TABLE_SORTABLE_COLUMNS: Readonly<Partial<Record<IssueTableColumn, IssueSortField>>> = {
  title: "title",
  status: "status",
  priority: "priority",
  start_date: "start_date",
  due_date: "due_date",
  created_at: "created_at",
  updated_at: "updated_at",
};

/** Days as they are here, both included. */
export interface IssueDateFilter {
  field: "created" | "updated";
  from?: string;
  to?: string;
}

export interface IssueViewFilters {
  status?: string[];
  priority?: string[];
  assignee?: string[];
  creator?: string[];
  project?: string[];
  project_status?: string[];
  label?: string[];
  property?: PropertyFilters;
  date?: IssueDateFilter;
  subscribed?: boolean;
  archived?: boolean;
  read_state?: string[];
  working?: boolean;
  idle?: boolean;
}

export interface IssueViewConfig {
  mode: TeamIssueViewMode;
  tab: IssueScopeTab;
  filters: IssueViewFilters;
  sort: IssueSortField;
  direction: "asc" | "desc";
  grouping: BoardGrouping;
  swimlane: SwimlaneGrouping;
  swimlane_order?: Partial<Record<SwimlaneGrouping, string[]>>;
  columns: IssueTableColumn[];
  column_widths: Record<string, number>;
  table_grouping: TableGrouping;
  table_hierarchy: boolean;
  card: Record<IssueCardProp, boolean>;
  card_version: number;
  /** The custom properties cards show. */
  card_property_ids: string[];
  show_sub_issues: boolean;
  hidden_statuses: string[];
  collapse_empty: boolean;
  gantt_zoom: GanttZoom;
}

export const DEFAULT_ISSUE_VIEW_CONFIG: IssueViewConfig = {
  mode: "board",
  tab: "all",
  filters: {},
  sort: "position",
  direction: "asc",
  grouping: "status",
  swimlane: "assignee",
  columns: ["title", "status", "priority", "assignee", "due_date", "labels"],
  column_widths: {},
  table_grouping: "none",
  table_hierarchy: true,
  card: {
    priority: true,
    description: false,
    assignee: true,
    startDate: false,
    dueDate: true,
    project: false,
    labels: false,
    childProgress: true,
    pullRequests: false,
  },
  card_version: 4,
  card_property_ids: [],
  show_sub_issues: true,
  hidden_statuses: ["cancelled"],
  collapse_empty: false,
  gantt_zoom: "week",
};

// ---------------------------------------------------------------------------
// 2. Normalization, Sort & Filtering Helpers
// ---------------------------------------------------------------------------

/** Upstream `viewConfig.ts:183-190`: manual sort only applies to status-grouped list/board. */
export function isManualSortIgnored(
  c: Pick<IssueViewConfig, "mode" | "grouping" | "sort">,
): boolean {
  return c.sort === "position" && c.grouping !== "status" && (c.mode === "list" || c.mode === "board");
}

export function effectiveIssueSort(
  c: Pick<IssueViewConfig, "mode" | "grouping" | "sort" | "direction">,
): { sort: IssueSortField; direction: "asc" | "desc" } {
  return isManualSortIgnored(c)
    ? { sort: "created_at", direction: "desc" }
    : { sort: c.sort, direction: c.direction };
}

/** The property a view is grouped by, if it still is one that can be: else it is grouped by status. */
export function groupingProperty(
  grouping: BoardGrouping | TableGrouping,
  properties: readonly SpaceCustomProperty[],
  ticked = false,
): SpaceCustomProperty | undefined {
  const id = propertyIdOf(grouping);
  return id === null
    ? undefined
    : properties.find(
        (one) =>
          one.id === id &&
          !one.archived &&
          !one.archived_at &&
          (one.type === "select" || (ticked && one.type === "checkbox")),
      );
}

export function toggleStringIn(list: readonly string[] | undefined, value: string): string[] {
  const cur = list ?? [];
  return cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
}

function dateFilterOf(raw: unknown): Pick<IssueViewFilters, "date"> {
  const { field, from, to } = (raw && typeof raw === "object" ? raw : {}) as Partial<IssueDateFilter>;
  if (field !== "created" && field !== "updated") return {};
  return field === "updated" || from || to
    ? { date: { field, ...(from ? { from: String(from) } : {}), ...(to ? { to: String(to) } : {}) } }
    : {};
}

export const hasDateFilter = ({ date }: IssueViewFilters): boolean => Boolean(date?.from || date?.to);

export function normalizeIssueViewConfig(raw: unknown): IssueViewConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  // Upstream wire uses "swimlane" while local TeamIssueViewMode uses "swimlanes".
  const rawMode = obj.mode === "swimlane" ? "swimlanes" : obj.mode;
  const mode = ISSUE_VIEW_MODES.includes(rawMode as TeamIssueViewMode)
    ? (rawMode as TeamIssueViewMode)
    : DEFAULT_ISSUE_VIEW_CONFIG.mode;
  const tab = ISSUE_SCOPE_TABS.includes(obj.tab as IssueScopeTab)
    ? (obj.tab as IssueScopeTab)
    : "all";
  const grouping =
    BOARD_GROUPINGS.includes(obj.grouping as BoardGrouping) || isPropertyKey(obj.grouping)
      ? (obj.grouping as BoardGrouping)
      : "status";
  const tableGrouping =
    TABLE_GROUPINGS.includes(obj.table_grouping as TableGrouping) || isPropertyKey(obj.table_grouping)
      ? (obj.table_grouping as TableGrouping)
      : "none";
  const swimlane = SWIMLANE_GROUPINGS.includes(obj.swimlane as SwimlaneGrouping)
    ? (obj.swimlane as SwimlaneGrouping)
    : "assignee";
  const sort =
    ISSUE_SORTS.includes(obj.sort as IssueSortField) || isPropertyKey(obj.sort)
      ? (obj.sort as IssueSortField)
      : DEFAULT_ISSUE_VIEW_CONFIG.sort;
  const direction = obj.direction === "desc" ? "desc" : "asc";
  const ganttZoom = GANTT_ZOOMS.includes(obj.gantt_zoom as GanttZoom)
    ? (obj.gantt_zoom as GanttZoom)
    : DEFAULT_ISSUE_VIEW_CONFIG.gantt_zoom;

  const rawCols = Array.isArray(obj.columns)
    ? obj.columns.filter(
        (c): c is IssueTableColumn => ISSUE_TABLE_COLUMNS.includes(c as SystemColumn) || isPropertyKey(c),
      )
    : DEFAULT_ISSUE_VIEW_CONFIG.columns;
  const columns: IssueTableColumn[] = ["title", ...rawCols.filter((c) => c !== "title")];

  const rawWidths =
    obj.column_widths && typeof obj.column_widths === "object"
      ? (obj.column_widths as Record<string, unknown>)
      : {};
  const column_widths: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawWidths)) {
    if (typeof v === "number" && Number.isFinite(v)) column_widths[k] = v;
  }

  const rawCard =
    obj.card && typeof obj.card === "object" ? (obj.card as Partial<Record<IssueCardProp, boolean>>) : {};
  const cardVersion = typeof obj.card_version === "number" ? obj.card_version : 1;
  const card: Record<IssueCardProp, boolean> = {
    ...DEFAULT_ISSUE_VIEW_CONFIG.card,
    ...rawCard,
    ...(cardVersion < 2 ? { project: false } : {}),
    ...(cardVersion < 4 ? { description: false } : {}),
  };

  const rawFilters = obj.filters && typeof obj.filters === "object" ? (obj.filters as IssueViewFilters) : {};
  const property = propertyFiltersOf(rawFilters.property);
  const filters: IssueViewFilters = {
    ...(Array.isArray(rawFilters.status) && rawFilters.status.length ? { status: rawFilters.status.map(String) } : {}),
    ...(Array.isArray(rawFilters.priority) && rawFilters.priority.length ? { priority: rawFilters.priority.map(String) } : {}),
    ...(Array.isArray(rawFilters.assignee) && rawFilters.assignee.length ? { assignee: rawFilters.assignee.map(String) } : {}),
    ...(Array.isArray(rawFilters.creator) && rawFilters.creator.length ? { creator: rawFilters.creator.map(String) } : {}),
    ...(Array.isArray(rawFilters.project) && rawFilters.project.length ? { project: rawFilters.project.map(String) } : {}),
    ...(Array.isArray(rawFilters.project_status) && rawFilters.project_status.length
      ? { project_status: rawFilters.project_status.map(String) }
      : {}),
    ...(Array.isArray(rawFilters.label) && rawFilters.label.length ? { label: rawFilters.label.map(String) } : {}),
    ...(Object.keys(property).length > 0 ? { property } : {}),
    ...dateFilterOf(rawFilters.date),
    ...(rawFilters.subscribed ? { subscribed: true } : {}),
    ...(rawFilters.archived ? { archived: true } : {}),
    ...(Array.isArray(rawFilters.read_state) && rawFilters.read_state.length
      ? { read_state: rawFilters.read_state.map(String) }
      : {}),
    ...(rawFilters.working ? { working: true } : {}),
    ...(!rawFilters.working && rawFilters.idle ? { idle: true } : {}),
  };

  let swimlane_order: Partial<Record<SwimlaneGrouping, string[]>> | undefined;
  if (obj.swimlane_order && typeof obj.swimlane_order === "object") {
    const rawOrder = obj.swimlane_order as Record<string, unknown>;
    const parsed: Partial<Record<SwimlaneGrouping, string[]>> = {};
    for (const g of SWIMLANE_GROUPINGS) {
      if (Array.isArray(rawOrder[g]) && (rawOrder[g] as unknown[]).every((k) => typeof k === "string")) {
        parsed[g] = rawOrder[g] as string[];
      }
    }
    if (Object.keys(parsed).length > 0) swimlane_order = parsed;
  }

  return {
    mode,
    tab,
    filters,
    sort,
    direction,
    grouping,
    swimlane,
    ...(swimlane_order ? { swimlane_order } : {}),
    columns,
    column_widths,
    table_grouping: tableGrouping,
    table_hierarchy: obj.table_hierarchy !== false,
    card,
    card_version: 4,
    card_property_ids: Array.isArray(obj.card_property_ids) ? obj.card_property_ids.map(String) : [],
    show_sub_issues: obj.show_sub_issues !== false,
    hidden_statuses: Array.isArray(obj.hidden_statuses)
      ? obj.hidden_statuses.map(String)
      : [...DEFAULT_ISSUE_VIEW_CONFIG.hidden_statuses],
    collapse_empty: Boolean(obj.collapse_empty),
    gantt_zoom: ganttZoom,
  };
}

/** Converts normalized view config to upstream wire format (`swimlane` instead of `swimlanes`) for Saved Views. */
export function toWireSavedViewConfig(
  config: IssueViewConfig,
  extra?: { scope?: "issues" | "my"; my_scope?: MyIssuesScope },
): Record<string, unknown> {
  return {
    ...config,
    mode: config.mode === "swimlanes" ? "swimlane" : config.mode,
    ...(extra?.scope ? { scope: extra.scope } : {}),
    ...(extra?.my_scope ? { my_scope: extra.my_scope } : {}),
  };
}

export function sameIssueViewConfig(a: IssueViewConfig, b: IssueViewConfig): boolean {
  return JSON.stringify(normalizeIssueViewConfig(a)) === JSON.stringify(normalizeIssueViewConfig(b));
}

export function countActiveIssueFilters(filters: IssueViewFilters): number {
  return (
    (filters.status?.length ? 1 : 0) +
    (filters.priority?.length ? 1 : 0) +
    (filters.assignee?.length ? 1 : 0) +
    (filters.creator?.length ? 1 : 0) +
    (filters.project?.length ? 1 : 0) +
    (filters.project_status?.length ? 1 : 0) +
    (filters.label?.length ? 1 : 0) +
    Object.values(filters.property ?? {}).filter((values) => values.length > 0).length +
    (hasDateFilter(filters) ? 1 : 0) +
    (filters.subscribed ? 1 : 0) +
    (filters.archived ? 1 : 0) +
    (filters.read_state?.length ? 1 : 0) +
    (filters.working || filters.idle ? 1 : 0)
  );
}

/** Upstream `IssueViews.tsx:873-882`: compresses Markdown description into a clean one-line card summary. */
export function descriptionPreview(md?: string): string {
  if (!md) return "";
  return md
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/^\s*(?:[>#]+|[-+]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function issueStatusKeyOf(
  issue: Pick<TeamIssueSummary, "status_key" | "status_name">,
  statuses?: readonly TeamStatusEntry[],
): string {
  if (issue.status_key) return issue.status_key;
  return statusNameToWireKey(issue.status_name, statuses ? [...statuses] : undefined);
}

export function isIssueOverdue(
  dueDate: string | null | undefined,
  statusCategory?: string | null,
  todayIso?: string,
): boolean {
  if (!dueDate) return false;
  const cat = (statusCategory ?? "").toLowerCase();
  if (cat === "done" || cat === "closed" || cat === "completed") return false;
  const today = todayIso ?? new Date().toISOString().slice(0, 10);
  return dueDate.slice(0, 10) < today;
}

const PRIORITY_WEIGHT: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
};

/** What is known about the issues beside themselves, and what is looked for. */
export interface IssueFilterFacts {
  query?: string;
  statuses?: readonly TeamStatusEntry[];
  activeRunIssueIds?: ReadonlySet<string>;
  /** Someone works on them or is about to. */
  busyIssueIds?: ReadonlySet<string>;
  failedRunIssueIds?: ReadonlySet<string>;
  failedOnly?: boolean;
  myScope?: MyIssuesScope;
  viewerUserId?: string | null;
  myEmployeeIds?: ReadonlySet<string>;
  mySquadIds?: ReadonlySet<string>;
  projectsById?: Readonly<Record<string, { status?: string }>>;
  /** These two filter nothing until they are known. */
  unreadIssueIds?: ReadonlySet<string>;
  subscribedIssueIds?: ReadonlySet<string>;
  customProperties?: readonly SpaceCustomProperty[];
}

/** Every word is in the title, or it is the number (`12`, `#12`, `ABC-12`), as the server searches. */
export function fitsSearch(issue: Pick<TeamIssueSummary, "title" | "identifier">, query: string): boolean {
  const title = issue.title.toLowerCase();
  if (query.toLowerCase().split(/\s+/).every((word) => title.includes(word))) return true;
  const number = /^(?:[a-z0-9]+-|#)?(\d{1,9})$/i.exec(query)?.[1];
  return number !== undefined && Number(/\d+$/.exec(issue.identifier)?.[0]) === Number(number);
}

export function filterIssuesForView(
  issues: readonly TeamIssueSummary[],
  config: IssueViewConfig,
  opts: IssueFilterFacts = {},
): { visible: TeamIssueSummary[]; hiddenCount: number; hiddenStatusKeys: string[] } {
  const q = (opts.query ?? "").trim();
  const f = config.filters;
  const statusFilter = f.status ?? [];

  const matched = issues.filter((it) => {
    if (!config.show_sub_issues && it.parent_issue_id) return false;

    // My Issues scope client-side filtering (in Demo or when local store holds combined issues)
    if (opts.myScope && opts.myScope !== "all") {
      if (opts.myScope === "assigned") {
        if (opts.viewerUserId && it.assignee_id && it.assignee_type === "member" && it.assignee_id !== opts.viewerUserId) {
          return false;
        }
        if (!it.assignee_id || it.assignee_type !== "member") return false;
      } else if (opts.myScope === "created") {
        // Also those a digital employee created for the user.
        if (opts.viewerUserId && it.creator_id && it.creator_id !== opts.viewerUserId && it.requester_id !== opts.viewerUserId) {
          return false;
        }
      } else if (opts.myScope === "involved") {
        const isEmp =
          it.assignee_type === "employee" &&
          (!opts.myEmployeeIds || opts.myEmployeeIds.size === 0 || (it.assignee_id ? opts.myEmployeeIds.has(it.assignee_id) : false));
        const isSquad =
          it.assignee_type === "squad" &&
          (!opts.mySquadIds || opts.mySquadIds.size === 0 || (it.assignee_id ? opts.mySquadIds.has(it.assignee_id) : false));
        if (!isEmp && !isSquad) return false;
      }
    }

    // Scope tab (All / Members / Digital employees)
    if (!opts.myScope) {
      if (config.tab === "members" && it.assignee_type !== "member") return false;
      if (config.tab === "employees" && it.assignee_type !== "employee" && it.assignee_type !== "squad") return false;
    }

    if (q && !fitsSearch(it, q)) return false;

    const stKey = issueStatusKeyOf(it, opts.statuses);
    if (statusFilter.length > 0 && !statusFilter.includes(stKey) && !statusFilter.includes(it.status_name)) {
      return false;
    }

    if (f.priority?.length && !f.priority.includes(it.priority)) return false;

    if (f.assignee?.length) {
      const token = it.assignee_type && it.assignee_id ? `${it.assignee_type}:${it.assignee_id}` : "none";
      const hit = f.assignee.includes(token) || (it.assignee_id ? f.assignee.includes(it.assignee_id) : false);
      if (!hit) return false;
    }

    if (f.project?.length) {
      const pToken = it.project_id ?? "none";
      if (!f.project.includes(pToken)) return false;
    }

    if (f.project_status?.length) {
      const proj = it.project_id ? opts.projectsById?.[it.project_id] : undefined;
      const pStatus = (proj?.status ?? "").trim().toLowerCase().replace(/\s+/g, "_");
      if (!pStatus || !f.project_status.includes(pStatus)) return false;
    }

    if (f.label?.length) {
      const labels = it.label_ids ?? [];
      const hit = labels.length === 0 ? f.label.includes("none") : labels.some((id) => f.label!.includes(id));
      if (!hit) return false;
    }

    if (f.property && !fitsProperties(it, f.property)) return false;

    if (f.subscribed) {
      const isSub = it.subscribed ?? opts.subscribedIssueIds?.has(it.id) ?? true;
      if (!isSub) return false;
    }

    if (f.read_state?.length) {
      const wantUnread = f.read_state.includes("unread");
      const wantRead = f.read_state.includes("read");
      const isUnread = it.unread ?? opts.unreadIssueIds?.has(it.id);
      if (wantUnread !== wantRead && isUnread !== undefined && isUnread !== wantUnread) return false;
    }

    if (!f.archived && it.archived_at) return false;

    if (f.creator?.length) {
      const cToken = it.creator_type && it.creator_id ? `${it.creator_type}:${it.creator_id}` : "none";
      const hit = f.creator.includes(cToken) || (it.creator_id ? f.creator.includes(it.creator_id) : false);
      if (!hit) return false;
    }

    if (f.date && hasDateFilter(f)) {
      const at = Date.parse((f.date.field === "created" ? it.created_at : it.updated_at) ?? "");
      if (!Number.isFinite(at)) return false;
      const day = dayOf(at);
      if ((f.date.from && day < f.date.from) || (f.date.to && day > f.date.to)) return false;
    }

    if (f.working && !opts.activeRunIssueIds?.has(it.id)) return false;
    if (!f.working && f.idle && (opts.busyIssueIds ?? opts.activeRunIssueIds)?.has(it.id)) return false;
    if (opts.failedOnly && !opts.failedRunIssueIds?.has(it.id)) return false;

    return true;
  });

  // Upstream `IssuesView.tsx:564-582`: hide statuses unless Gantt or explicitly filtered by status
  const hidesStatuses = config.mode !== "gantt" && statusFilter.length === 0 && config.hidden_statuses.length > 0;
  const hiddenSet = new Set(config.hidden_statuses);
  const visible: TeamIssueSummary[] = [];
  const hiddenKeys = new Set<string>();
  let hiddenCount = 0;

  for (const it of matched) {
    const stKey = issueStatusKeyOf(it, opts.statuses);
    if (hidesStatuses && (hiddenSet.has(stKey) || hiddenSet.has(it.status_name))) {
      hiddenCount += 1;
      hiddenKeys.add(stKey);
    } else {
      visible.push(it);
    }
  }

  return {
    visible: sortIssuesByViewConfig(visible, config, opts.statuses, opts.customProperties),
    hiddenCount,
    hiddenStatusKeys: [...hiddenKeys],
  };
}

/** What a filter calls the issue, one value for each option it stands under. */
const FACETS = {
  status: (it, opts) => [issueStatusKeyOf(it, opts.statuses)],
  priority: (it) => [it.priority],
  assignee: (it) => [it.assignee_type && it.assignee_id ? `${it.assignee_type}:${it.assignee_id}` : "none"],
  creator: (it) => [it.creator_type && it.creator_id ? `${it.creator_type}:${it.creator_id}` : "none"],
  project: (it) => [it.project_id ?? "none"],
  project_status: (it, opts) => [
    (opts.projectsById?.[it.project_id ?? ""]?.status ?? "").trim().toLowerCase().replace(/\s+/g, "_"),
  ],
  label: (it) => (it.label_ids?.length ? it.label_ids : ["none"]),
} satisfies Record<string, (issue: TeamIssueSummary, opts: IssueFilterFacts) => readonly string[]>;

export type IssueFacet = keyof typeof FACETS;
export const isIssueFacet = (name: string | null): name is IssueFacet => name !== null && name in FACETS;

/** How many issues each option of a filter would show, with all other filters as they are. Hidden statuses count too. */
export function countIssueFacet(
  issues: readonly TeamIssueSummary[],
  config: IssueViewConfig,
  facet: IssueFacet,
  opts: IssueFilterFacts = {},
): Map<string, number> {
  const others = filterIssuesForView(
    issues,
    { ...config, hidden_statuses: [], filters: { ...config.filters, [facet]: undefined } },
    opts,
  ).visible;
  const counts = new Map<string, number>();
  for (const issue of others) {
    for (const value of FACETS[facet](issue, opts)) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

export function sortIssuesByViewConfig(
  issues: readonly TeamIssueSummary[],
  config: Pick<IssueViewConfig, "mode" | "grouping" | "sort" | "direction">,
  statuses?: readonly TeamStatusEntry[],
  properties: readonly SpaceCustomProperty[] = [],
): TeamIssueSummary[] {
  const { sort, direction } = effectiveIssueSort(config);
  const dir = direction === "desc" ? -1 : 1;
  const statusRank = new Map((statuses ?? []).map((s, idx) => [s.key ?? statusNameToWireKey(s.name), idx]));

  const propertyId = propertyIdOf(sort);
  const property = properties.find((one) => one.id === propertyId);

  return [...issues].sort((a, b) => {
    if (propertyId !== null) return compareByProperty(property, a, b, dir) || a.identifier.localeCompare(b.identifier);
    // Those without a date come last in both directions.
    if ((sort === "due_date" || sort === "start_date") && Boolean(a[sort]) !== Boolean(b[sort])) return a[sort] ? -1 : 1;
    let cmp = 0;
    switch (sort) {
      case "position":
        cmp = (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER);
        break;
      case "priority":
        cmp = (PRIORITY_WEIGHT[a.priority] ?? 9) - (PRIORITY_WEIGHT[b.priority] ?? 9);
        break;
      case "status": {
        const ra = statusRank.get(issueStatusKeyOf(a, statuses)) ?? 999;
        const rb = statusRank.get(issueStatusKeyOf(b, statuses)) ?? 999;
        cmp = ra - rb;
        break;
      }
      case "title":
        cmp = a.title.localeCompare(b.title);
        break;
      case "due_date":
        cmp = (a.due_date ?? "9999-99-99").localeCompare(b.due_date ?? "9999-99-99");
        break;
      case "start_date":
        cmp = (a.start_date ?? "9999-99-99").localeCompare(b.start_date ?? "9999-99-99");
        break;
      case "created_at":
        cmp = (a.created_at ?? "").localeCompare(b.created_at ?? "");
        break;
      case "updated_at":
      default:
        cmp = (a.updated_at ?? "").localeCompare(b.updated_at ?? "");
        break;
    }
    return cmp !== 0 ? cmp * dir : a.identifier.localeCompare(b.identifier);
  });
}

// ---------------------------------------------------------------------------
// 3. Account-Scoped Persistence (Generation-Guarded)
// ---------------------------------------------------------------------------

const VIEW_CONFIGS_SUFFIX = "team.issues.viewConfigs.v1";
const LIST_OPEN_SUFFIX = "team.issues.listOpen.v1";

export const issueViewConfigsByKey = signal<Record<string, IssueViewConfig>>({});
export const issueListGroupOpenByKey = signal<Record<string, Record<string, boolean>>>({});

let issueViewsPrefGen = 0;

function viewConfigsKey(explicitOwner?: string): string {
  return scopedStorageKey(VIEW_CONFIGS_SUFFIX, explicitOwner) ?? `beatrice.${VIEW_CONFIGS_SUFFIX}`;
}

function listOpenKey(explicitOwner?: string): string {
  return scopedStorageKey(LIST_OPEN_SUFFIX, explicitOwner) ?? `beatrice.${LIST_OPEN_SUFFIX}`;
}

export function getIssueViewConfig(viewKey: string): IssueViewConfig {
  return issueViewConfigsByKey()[viewKey] ?? DEFAULT_ISSUE_VIEW_CONFIG;
}

export async function saveIssueViewConfigPref(
  viewKey: string,
  config: IssueViewConfig,
  explicitOwner?: string,
): Promise<void> {
  const gen = issueViewsPrefGen;
  const normalized = normalizeIssueViewConfig(config);
  const next = { ...issueViewConfigsByKey(), [viewKey]: normalized };
  issueViewConfigsByKey.set(next);
  try {
    await Storage.setItem(viewConfigsKey(explicitOwner), JSON.stringify(next));
  } catch (err) {
    reportSilentError("team.issues.viewConfig.save", err);
  }
  if (gen !== issueViewsPrefGen) return;
}

export async function setIssueListGroupOpenPref(
  viewKey: string,
  groupKey: string,
  open: boolean,
  explicitOwner?: string,
): Promise<void> {
  const prevMap = issueListGroupOpenByKey();
  const next = { ...prevMap, [viewKey]: { ...(prevMap[viewKey] ?? {}), [groupKey]: open } };
  issueListGroupOpenByKey.set(next);
  try {
    await Storage.setItem(listOpenKey(explicitOwner), JSON.stringify(next));
  } catch (err) {
    reportSilentError("team.issues.listOpen.save", err);
  }
}

export function resetIssueViewsPrefs(): void {
  issueViewsPrefGen += 1;
  issueViewConfigsByKey.set({});
  issueListGroupOpenByKey.set({});
  myIssuesActiveScope.set("assigned");
}

export async function loadIssueViewsPrefs(explicitOwner?: string): Promise<void> {
  const gen = ++issueViewsPrefGen;
  try {
    const [rawConfigs, rawOpen] = await Promise.all([
      Storage.getItem(viewConfigsKey(explicitOwner)),
      Storage.getItem(listOpenKey(explicitOwner)),
    ]);
    if (gen !== issueViewsPrefGen) return;
    if (rawConfigs) {
      const parsed = JSON.parse(rawConfigs) as Record<string, unknown>;
      const hydrated: Record<string, IssueViewConfig> = {};
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          hydrated[k] = normalizeIssueViewConfig(v);
        }
      }
      issueViewConfigsByKey.set(hydrated);
    } else {
      issueViewConfigsByKey.set({});
    }
    if (rawOpen) {
      const parsed = JSON.parse(rawOpen) as Record<string, Record<string, boolean>>;
      issueListGroupOpenByKey.set(parsed && typeof parsed === "object" ? parsed : {});
    } else {
      issueListGroupOpenByKey.set({});
    }
  } catch (err) {
    reportSilentError("team.issues.prefs.load", err);
  }
}
