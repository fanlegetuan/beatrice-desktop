/**
 * INPUT:  Filtered Team issues and view configuration types from `issueViewConfigModel`
 * OUTPUT: Pure Board, List, Table hierarchy, Swimlane, Gantt, and Batch common-field builders
 * POS:    L4 Issue view geometry & grouping builder module (`src/state/models/`, re-exported by `issueViewsModel.ts`)
 */
import { tr } from "../../i18n";
import { statusNameToWireKey } from "../../transport/teamClient";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { isPropertyKey, propertyGroups } from "./issuePropertyViews";
import {
  GANTT_DAY_MS,
  GANTT_MAX_DAY,
  GANTT_MIN_DAY,
  TABLE_DEFAULT_COLUMN_WIDTHS,
  issueStatusKeyOf,
  type BoardGrouping,
  type GanttZoom,
  type IssueTableColumn,
  type IssueViewConfig,
  type SwimlaneGrouping,
} from "./issueViewConfigModel";

const ASSIGNEE_GROUP_ORDER: Record<string, number> = { member: 0, employee: 1, squad: 2 };

export interface IssueGroupBucket {
  key: string;
  label: string;
  statusKey?: string;
  statusCategory?: string | null;
  statusColor?: string;
  /** Of an option of a property. */
  dotColor?: string;
  issues: TeamIssueSummary[];
}

const SYSTEM_STATUS_I18N_KEYS = new Set([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "cancelled",
]);

/** Upstream `teamIssues.json` `statusName.*`: localize built-in system statuses, preserve custom user status names. */
export function localizeSystemStatusLabel(st: {
  key?: string;
  name: string;
  is_system?: boolean;
}): string {
  const k = st.key ?? statusNameToWireKey(st.name);
  if (st.is_system !== false && SYSTEM_STATUS_I18N_KEYS.has(k)) {
    return tr(`team.issues.status.${k}`);
  }
  return st.name;
}

export function buildIssueGroups(
  issues: readonly TeamIssueSummary[],
  grouping: BoardGrouping,
  ctx: {
    statuses: readonly TeamStatusEntry[];
    projectTitle: (id: string) => string;
    actorName: (issue: TeamIssueSummary) => string;
    labels: { noAssignee: string; noProject: string };
    hiddenStatuses?: readonly string[];
    explicitStatusFilter?: readonly string[];
    /** Those that have a group though nothing is in it, in their order; else all. Others appear when an issue has them. */
    columns?: readonly TeamStatusEntry[];
    /** The one to group by, if it is a property; without it by status. */
    property?: SpaceCustomProperty;
    noValue?: string;
    /** No groups with nothing in them, as while searching. */
    onlyFilled?: boolean;
  },
): IssueGroupBucket[] {
  if (isPropertyKey(grouping) && ctx.property) {
    const groups = propertyGroups(issues, ctx.property, ctx.noValue ?? "").map(({ color, ...group }) => ({
      ...group,
      dotColor: color,
    }));
    return ctx.onlyFilled ? groups.filter((group) => group.issues.length > 0) : groups;
  }
  if (grouping === "status" || isPropertyKey(grouping)) {
    const hiddenSet = new Set(ctx.hiddenStatuses ?? []);
    const explicit = ctx.explicitStatusFilter ?? [];
    const cols: IssueGroupBucket[] = [];
    const seen = new Set<string>();
    const statusList =
      ctx.columns?.length
        ? ctx.columns
        : ctx.statuses.length > 0
          ? ctx.statuses
          : [
              { id: "todo", key: "todo", name: "Open", category: "unstarted" },
              { id: "in_progress", key: "in_progress", name: "In Progress", category: "started" },
              { id: "in_review", key: "in_review", name: "In Review", category: "started" },
              { id: "done", key: "done", name: "Done", category: "done" },
            ];
    for (const st of statusList) {
      const k = st.key ?? statusNameToWireKey(st.name);
      if (explicit.length > 0) {
        if (!explicit.includes(k) && !explicit.includes(st.name)) continue;
      } else if (hiddenSet.has(k) || hiddenSet.has(st.name)) {
        continue;
      }
      if (seen.has(k)) continue;
      seen.add(k);
      cols.push({
        key: k,
        label: localizeSystemStatusLabel(st),
        statusKey: k,
        statusCategory: st.category ?? null,
        statusColor: st.color,
        issues: [],
      });
    }
    for (const it of issues) {
      const k = issueStatusKeyOf(it, ctx.statuses);
      let col = cols.find((c) => c.key === k || c.label === it.status_name);
      if (!col) {
        const status = ctx.statuses.find((other) => other.key === k);
        col = {
          key: k,
          label: status ? localizeSystemStatusLabel(status) : it.status_name,
          statusKey: k,
          statusCategory: status?.category ?? it.status_category ?? null,
          statusColor: status?.color,
          issues: [],
        };
        cols.push(col);
      }
      col.issues.push(it);
    }
    return ctx.onlyFilled && cols.some((col) => col.issues.length > 0)
      ? cols.filter((col) => col.issues.length > 0)
      : cols;
  }

  if (grouping === "assignee") {
    const map = new Map<string, IssueGroupBucket & { order: number }>();
    for (const it of issues) {
      const hasActor = Boolean(it.assignee_id && it.assignee_type);
      const key = hasActor ? `${it.assignee_type}:${it.assignee_id}` : "none";
      const existing = map.get(key);
      if (existing) {
        existing.issues.push(it);
      } else {
        const label = hasActor ? ctx.actorName(it) : ctx.labels.noAssignee;
        map.set(key, {
          key,
          label,
          order: hasActor ? (ASSIGNEE_GROUP_ORDER[it.assignee_type!] ?? 3) : 3,
          issues: [it],
        });
      }
    }
    return [...map.values()]
      .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
      .map(({ key, label, issues: list }) => ({ key, label, issues: list }));
  }

  // grouping === "project": upstream places "No project" first, then alphabetical
  const byProj = new Map<string, IssueGroupBucket>();
  for (const it of issues) {
    const key = it.project_id ?? "none";
    const existing = byProj.get(key);
    if (existing) {
      existing.issues.push(it);
    } else {
      byProj.set(key, {
        key,
        label: key === "none" ? ctx.labels.noProject : ctx.projectTitle(key),
        issues: [it],
      });
    }
  }
  const rest = [...byProj.values()]
    .filter((b) => b.key !== "none")
    .sort((a, b) => a.label.localeCompare(b.label));
  const noneBucket = byProj.get("none");
  return noneBucket ? [noneBucket, ...rest] : rest;
}

export function getTableColumnWidth(config: IssueViewConfig, col: IssueTableColumn): number {
  return config.column_widths[col] ?? TABLE_DEFAULT_COLUMN_WIDTHS[col] ?? 150;
}

export function moveTableColumn(
  cols: readonly IssueTableColumn[],
  from: IssueTableColumn,
  to: IssueTableColumn,
): IssueTableColumn[] {
  if (from === "title" || to === "title" || from === to) return [...cols];
  const i = cols.indexOf(from);
  const j = cols.indexOf(to);
  if (i < 0 || j < 0) return [...cols];
  const next = [...cols];
  next.splice(i, 1);
  next.splice(j, 0, from);
  return next;
}

export interface IssueHierarchyRow {
  issue: TeamIssueSummary;
  depth: number;
  hasChildren: boolean;
}

/** Upstream `IssueTableView.tsx:141-161`: indents children under visible parents, hiding collapsed subtrees. */
export function buildHierarchyRows(
  issues: readonly TeamIssueSummary[],
  collapsedParents: ReadonlySet<string>,
): IssueHierarchyRow[] {
  const ids = new Set(issues.map((i) => i.id));
  const kids = new Map<string, TeamIssueSummary[]>();
  for (const i of issues) {
    if (i.parent_issue_id && ids.has(i.parent_issue_id)) {
      const list = kids.get(i.parent_issue_id);
      if (list) list.push(i);
      else kids.set(i.parent_issue_id, [i]);
    }
  }
  const out: IssueHierarchyRow[] = [];
  const seen = new Set<string>();
  const walk = (issue: TeamIssueSummary, depth: number) => {
    if (seen.has(issue.id)) return;
    seen.add(issue.id);
    const children = kids.get(issue.id) ?? [];
    out.push({ issue, depth, hasChildren: children.length > 0 });
    if (!collapsedParents.has(issue.id)) {
      for (const c of children) walk(c, depth + 1);
    }
  };
  for (const i of issues) {
    if (!i.parent_issue_id || !ids.has(i.parent_issue_id)) walk(i, 0);
  }
  return out;
}

/** Upstream `IssueSwimlaneView.tsx:41-83`: lane keys, pinned-last "none" lane, and visibility-preserving order merge. */
export function swimlaneKeyOf(issue: TeamIssueSummary, by: SwimlaneGrouping): string {
  if (by === "assignee") {
    return issue.assignee_type && issue.assignee_id ? `${issue.assignee_type}:${issue.assignee_id}` : "none";
  }
  if (by === "project") return issue.project_id ?? "none";
  return issue.parent_issue_id ?? "none";
}

export function buildSwimlanes(
  issues: readonly TeamIssueSummary[],
  by: SwimlaneGrouping,
  order: readonly string[] = [],
): Array<{ key: string; issues: TeamIssueSummary[] }> {
  const map = new Map<string, TeamIssueSummary[]>();
  for (const it of issues) {
    const k = swimlaneKeyOf(it, by);
    const list = map.get(k);
    if (list) list.push(it);
    else map.set(k, [it]);
  }
  const out = [...map.entries()]
    .filter(([k]) => k !== "none")
    .map(([key, list]) => ({ key, issues: list }));
  if (order.length > 0) {
    const at = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
    out.sort((a, b) => at(a.key) - at(b.key));
  }
  if (map.has("none")) out.push({ key: "none", issues: map.get("none") ?? [] });
  return out;
}

export function mergeLaneOrder(
  visible: readonly string[],
  stored: readonly string[],
  from: string,
  to: string,
): string[] | null {
  const a = visible.indexOf(from);
  const b = visible.indexOf(to);
  if (a < 0 || b < 0 || a === b) return null;
  const next = [...visible];
  const [moved] = next.splice(a, 1);
  next.splice(b, 0, moved);
  const seen = new Set(visible);
  let cursor = 0;
  const merged = stored.map((k) => (seen.has(k) ? next[cursor++] : k));
  return [...merged, ...next.slice(cursor)];
}

/** Upstream `IssueGanttView.tsx:28-80`: 1900–2200 day clamping, bar range normalization, and zoom ticks. */
export function clampGanttDay(day: number): number {
  return Math.min(GANTT_MAX_DAY, Math.max(GANTT_MIN_DAY, day));
}

export function ganttDayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return Number.NaN;
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return Math.floor(dt.getTime() / GANTT_DAY_MS);
}

export function ganttIsoOfDay(day: number): string {
  return new Date(day * GANTT_DAY_MS).toISOString().slice(0, 10);
}

export interface IssueGanttBar {
  issue: TeamIssueSummary;
  start: number;
  end: number;
}

export function buildGanttBars(
  issues: readonly TeamIssueSummary[],
): { bars: IssueGanttBar[]; undated: TeamIssueSummary[] } {
  const bars: IssueGanttBar[] = [];
  const undated: TeamIssueSummary[] = [];
  for (const issue of issues) {
    const a = issue.start_date ?? issue.due_date;
    const b = issue.due_date ?? issue.start_date;
    if (!a || !b) {
      undated.push(issue);
      continue;
    }
    const da = ganttDayNumber(a);
    const db = ganttDayNumber(b);
    if (!Number.isFinite(da) || !Number.isFinite(db)) {
      undated.push(issue);
      continue;
    }
    const [start, end] = [clampGanttDay(da), clampGanttDay(db)].sort((x, y) => x - y);
    bars.push({ issue, start, end });
  }
  return { bars, undated };
}

export function buildGanttTicks(
  from: number,
  to: number,
  zoom: GanttZoom,
): Array<{ day: number; label: string }> {
  const out: Array<{ day: number; label: string }> = [];
  const span = Math.max(0, to - from);
  const step = zoom === "day" ? (span > 120 ? Math.ceil(span / 100) : 1) : 1;
  const monthStride = zoom === "month" && span > 3650 ? Math.ceil(span / 3650) : 1;
  let monthIdx = 0;
  for (let d = from; d <= to; d += step) {
    const iso = ganttIsoOfDay(d);
    const weekday = new Date(d * GANTT_DAY_MS).getUTCDay();
    if (zoom === "day") {
      out.push({ day: d, label: iso.slice(8) === "01" || d === from ? iso.slice(5) : iso.slice(8) });
    } else if (zoom === "week" && (weekday === 1 || d === from)) {
      if (span <= 730 || out.length === 0 || d - out[out.length - 1].day >= Math.ceil(span / 100)) {
        out.push({ day: d, label: iso.slice(5) });
      }
    } else if (zoom === "month" && (iso.slice(8) === "01" || d === from)) {
      if (monthIdx++ % monthStride === 0) out.push({ day: d, label: iso.slice(0, 7) });
    }
  }
  return out;
}

/** Upstream `BatchToolbar.tsx:45-60`: computes fields shared identically across all selected issues. */
export interface CommonBatchIssueFields {
  status: string | null;
  priority: TeamIssueSummary["priority"] | null;
  assignee: { type: "member" | "employee" | "squad"; id: string } | "none" | null;
  projectId: string | null;
}

export function computeCommonIssueFields(
  selectedIds: readonly string[],
  issues: readonly TeamIssueSummary[],
): CommonBatchIssueFields {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const rows = selectedIds.map((id) => byId.get(id));
  if (rows.length === 0 || rows.some((r) => !r)) {
    return { status: null, priority: null, assignee: null, projectId: null };
  }
  const all = rows as TeamIssueSummary[];
  const same = <T,>(pick: (i: TeamIssueSummary) => T): T | null =>
    all.every((i) => pick(i) === pick(all[0])) ? pick(all[0]) : null;
  const who = (i: TeamIssueSummary) =>
    i.assignee_type && i.assignee_id ? `${i.assignee_type}:${i.assignee_id}` : "";
  const a = same(who);
  return {
    status: same((i) => i.status_name),
    priority: same((i) => i.priority),
    assignee:
      a === null
        ? null
        : a === ""
          ? "none"
          : { type: all[0].assignee_type!, id: all[0].assignee_id! },
    projectId: same((i) => i.project_id ?? ""),
  };
}
