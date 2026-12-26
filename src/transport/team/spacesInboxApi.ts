/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, space catalog & inbox types.
 * [OUTPUT]: Space catalog dictionary loader, Team Inbox paginated/faceted queries & mutations,
 *           and Space usage overview adapter.
 * [POS]:    `src/transport/team/spacesInboxApi.ts`, re-exported by `./spacesApi.ts`.
 */
import type { SpaceCatalogPayload } from "../../team/spaceCatalog";
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamActorEntry,
  TeamInboxEntry,
  TeamLabelEntry,
  TeamProjectEntry,
  TeamSquadEntry,
  TeamStatusEntry,
  TeamUsageOverview,
} from "../types";
import { extractList, teamRequest } from "./core";

function normalizeCatalogActor(raw: Record<string, unknown>): TeamActorEntry | null {
  const id = String(raw.id ?? raw.user_id ?? "").trim();
  if (!id) return null;
  const displayName =
    typeof raw.display_name === "string" && raw.display_name.trim()
      ? raw.display_name.trim()
      : undefined;
  const rawName =
    typeof raw.name === "string" && raw.name.trim()
      ? raw.name.trim()
      : typeof raw.username === "string" && raw.username.trim()
        ? raw.username.trim()
        : typeof raw.email === "string" && raw.email.trim()
          ? raw.email.trim()
          : "";
  const avatarUrl =
    typeof raw.avatar_url === "string" && raw.avatar_url.trim()
      ? raw.avatar_url.trim()
      : typeof raw.avatar === "string" && raw.avatar.trim()
        ? raw.avatar.trim()
        : null;
  return {
    id,
    name: displayName || rawName || id,
    ...(displayName ? { display_name: displayName } : {}),
    avatar_url: avatarUrl,
    ...(typeof raw.role === "string" ? { role: raw.role } : {}),
    ...(typeof raw.status === "string" ? { status: raw.status } : {}),
    ...(raw.archived_at || raw.deleted_at ? { former: true } : {}),
  };
}

/** The names behind the ids of a space. What could not be read is missing, with the reason in `failed`. */
export async function fetchSpaceCatalog(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ catalog: Partial<SpaceCatalogPayload>; failed: unknown[] }> {
  const failed: unknown[] = [];
  const read = async <T>(path: string, key: string): Promise<T[] | undefined> => {
    try {
      return extractList<T>(await teamRequest(creds, "GET", `/team/v1/spaces/${encodeURIComponent(spaceId)}/${path}`, undefined, refreshToken), key);
    } catch (err) {
      failed.push(err);
      return undefined;
    }
  };
  const [members, employees, squads, statuses, labels, projects] = await Promise.all([
    read<Record<string, unknown>>("members", "members"),
    // Upstream `query/queries.ts` `employeeDictionaryOptions`.
    read<Record<string, unknown>>("employees?include_archived=true&include_deleted=true", "employees"),
    read<TeamSquadEntry>("squads", "squads"),
    read<TeamStatusEntry>("statuses", "statuses"),
    read<TeamLabelEntry>("labels", "labels"),
    read<TeamProjectEntry>("projects", "projects"),
  ]);
  const actors = (rows: Record<string, unknown>[] | undefined) =>
    rows?.map(normalizeCatalogActor).filter((row): row is TeamActorEntry => row !== null);
  return { catalog: { members: actors(members), employees: actors(employees), squads, statuses, labels, projects }, failed };
}

function parseFailedQuickCreate(raw: unknown): TeamInboxEntry["quick_create"] {
  if (!raw || typeof raw !== "object") return null;
  const details = raw as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    prompt: text(details.original_prompt),
    run_id: text(details.run_id),
    employee_id: text(details.employee_id),
    has_source_context: Boolean(details.source_context_id),
  };
}

function mapRawTeamInboxItem(item: Record<string, unknown>): TeamInboxEntry {
  const rawIssueObj =
    item.issue && typeof item.issue === "object" ? (item.issue as Record<string, unknown>) : null;
  const issue = rawIssueObj ?? item;
  const resolvedIssueId =
    typeof item.issue_id === "string" && item.issue_id.trim()
      ? item.issue_id.trim()
      : typeof rawIssueObj?.id === "string" && rawIssueObj.id.trim()
        ? rawIssueObj.id.trim()
        : "";
  const readField = typeof item.read === "boolean" ? !item.read : undefined;
  const unreadVal =
    typeof item.unread === "boolean" ? item.unread : readField !== undefined ? readField : true;
  const statusKey =
    typeof item.issue_status === "string" && item.issue_status.trim()
      ? item.issue_status.trim()
      : typeof rawIssueObj?.status === "string" && rawIssueObj.status.trim()
        ? rawIssueObj.status.trim()
        : undefined;
  const rawLanding =
    item.landing && typeof item.landing === "object"
      ? (item.landing as Record<string, unknown>)
      : null;
  const landing: TeamInboxEntry["landing"] =
    rawLanding &&
    (rawLanding.kind === "comment" || rawLanding.kind === "run") &&
    typeof rawLanding.id === "string" &&
    rawLanding.id.trim()
      ? { kind: rawLanding.kind, id: rawLanding.id.trim() }
      : null;
  return {
    id: String(item.id ?? rawIssueObj?.id ?? ""),
    issue_id: resolvedIssueId,
    title: String(item.issue_title ?? rawIssueObj?.title ?? item.goal_title ?? item.title ?? "Untitled Issue"),
    identifier: String(item.issue_identifier ?? rawIssueObj?.identifier ?? item.identifier ?? (item.goal_id ? "GOAL" : "TEAM")),
    status_name: String(rawIssueObj?.status_name ?? item.status_name ?? statusKey ?? "Open"),
    status_key: statusKey,
    status_category: typeof item.issue_status_category === "string" ? item.issue_status_category : null,
    priority: ((item.issue_priority ?? issue.priority) as TeamInboxEntry["priority"]) ?? "medium",
    unread: unreadVal,
    summary: String(item.summary ?? item.body ?? rawIssueObj?.description ?? ""),
    updated_at: String(item.created_at ?? item.updated_at ?? rawIssueObj?.updated_at ?? ""),
    created_at: typeof item.created_at === "string" ? item.created_at : undefined,
    type: typeof item.type === "string" ? item.type : undefined,
    actor_type: typeof item.actor_type === "string" ? item.actor_type : null,
    actor_id: typeof item.actor_id === "string" ? item.actor_id : null,
    actor_name: typeof item.actor_name === "string" ? item.actor_name : undefined,
    failed: Boolean(item.failed),
    failure_text: typeof item.failure_text === "string" ? item.failure_text : undefined,
    snoozed_until: typeof item.snoozed_until === "string" ? item.snoozed_until : null,
    can_unsubscribe_archive: Boolean(item.can_unsubscribe_archive),
    goal_id:
      typeof item.goal_id === "string" && item.goal_id.trim()
        ? item.goal_id.trim()
        : item.details && typeof (item.details as Record<string, unknown>).goal_id === "string"
          ? String((item.details as Record<string, unknown>).goal_id).trim() || null
          : null,
    goal_title: typeof item.goal_title === "string" ? item.goal_title : null,
    goal_status: typeof item.goal_status === "string" ? item.goal_status : null,
    details: item.details && typeof item.details === "object" ? (item.details as Record<string, unknown>) : null,
    ...(item.type === "quick_create_failed" ? { quick_create: parseFailedQuickCreate(item.details) } : {}),
    landing,
  };
}

export interface TeamInboxPageResult {
  items: TeamInboxEntry[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface TeamInboxFacets {
  actors: Record<string, number>;
  actor_names: Record<string, string>;
  statuses?: Record<string, number>;
  priorities?: Record<string, number>;
  types?: Record<string, number>;
  projects?: Record<string, number>;
  assignees?: Record<string, number>;
  labels?: Record<string, number>;
  due_dates?: Record<string, number>;
  received_dates?: Record<string, number>;
  idle_count?: number;
  running_count?: number;
  unread_count?: number;
}

function parseFacetNumMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "number") out[k] = v;
    }
  }
  return out;
}

export async function fetchTeamInboxFacets(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: {
    archived?: boolean;
    unreadOnly?: boolean;
    today?: string;
    timeZone?: string;
    signal?: AbortSignal;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamInboxFacets> {
  const params = new URLSearchParams();
  if (opts?.unreadOnly) params.set("unread_only", "true");
  if (opts?.today) params.set("today", opts.today);
  if (opts?.timeZone) params.set("time_zone", opts.timeZone);
  const qs = params.toString();
  const suffix = opts?.archived ? "inbox/archived/facets" : "inbox/facets";
  const path = `/team/v1/spaces/${encodeURIComponent(spaceId)}/${suffix}${qs ? `?${qs}` : ""}`;
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "GET",
    path,
    undefined,
    refreshToken,
    opts?.signal ? { signal: opts.signal } : undefined,
  );
  const actor_names: Record<string, string> = {};
  if (raw?.actor_names && typeof raw.actor_names === "object") {
    for (const [k, v] of Object.entries(raw.actor_names as Record<string, unknown>)) {
      if (typeof v === "string") actor_names[k] = v;
    }
  }
  return {
    actors: parseFacetNumMap(raw?.actors),
    actor_names,
    statuses: parseFacetNumMap(raw?.statuses),
    priorities: parseFacetNumMap(raw?.priorities),
    types: parseFacetNumMap(raw?.types),
    projects: parseFacetNumMap(raw?.projects),
    assignees: parseFacetNumMap(raw?.assignees),
    labels: parseFacetNumMap(raw?.labels),
    due_dates: parseFacetNumMap(raw?.due_dates),
    received_dates: parseFacetNumMap(raw?.received_dates),
    idle_count: typeof raw?.idle_count === "number" ? raw.idle_count : undefined,
    running_count: typeof raw?.running_count === "number" ? raw.running_count : undefined,
    unread_count: typeof raw?.unread_count === "number" ? raw.unread_count : undefined,
  };
}

export async function fetchTeamInboxPage(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: {
    cursor?: string;
    limit?: number;
    unreadOnly?: boolean;
    idleOnly?: boolean;
    runningOnly?: boolean;
    pinnedGroupId?: string;
    groupId?: string;
    actors?: string[];
    statuses?: string[];
    priorities?: string[];
    types?: string[];
    receivedDates?: string[];
    projects?: string[];
    assignees?: string[];
    labels?: string[];
    dueDates?: string[];
    negated?: string[];
    today?: string;
    timeZone?: string;
    signal?: AbortSignal;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamInboxPageResult> {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);
  if (opts?.unreadOnly) params.set("unread_only", "true");
  if (opts?.idleOnly) params.set("idle_only", "true");
  if (opts?.runningOnly) params.set("running_only", "true");
  if (opts?.pinnedGroupId) params.set("pinned_group_id", opts.pinnedGroupId);
  if (opts?.groupId) params.set("group_id", opts.groupId);
  if (opts?.actors && opts.actors.length > 0) params.set("actors", [...opts.actors].sort().join(","));
  if (opts?.statuses && opts.statuses.length > 0) params.set("statuses", [...opts.statuses].sort().join(","));
  if (opts?.priorities && opts.priorities.length > 0) params.set("priorities", [...opts.priorities].sort().join(","));
  if (opts?.types && opts.types.length > 0) params.set("types", [...opts.types].sort().join(","));
  if (opts?.receivedDates && opts.receivedDates.length > 0) params.set("received_dates", [...opts.receivedDates].sort().join(","));
  if (opts?.projects && opts.projects.length > 0) params.set("projects", [...opts.projects].sort().join(","));
  if (opts?.assignees && opts.assignees.length > 0) params.set("assignees", [...opts.assignees].sort().join(","));
  if (opts?.labels && opts.labels.length > 0) params.set("labels", [...opts.labels].sort().join(","));
  if (opts?.dueDates && opts.dueDates.length > 0) params.set("due_dates", [...opts.dueDates].sort().join(","));
  if (opts?.negated && opts.negated.length > 0) params.set("negated", [...opts.negated].sort().join(","));
  if (opts?.today) params.set("today", opts.today);
  if (opts?.timeZone) params.set("time_zone", opts.timeZone);
  const qs = params.toString();
  const path = `/team/v1/spaces/${encodeURIComponent(spaceId)}/inbox${qs ? `?${qs}` : ""}`;
  const raw = await teamRequest<
    | { items?: Array<Record<string, unknown>>; next_cursor?: string | null; has_more?: boolean }
    | Array<Record<string, unknown>>
    | null
  >(creds, "GET", path, undefined, refreshToken, opts?.signal ? { signal: opts.signal } : undefined);
  const list = Array.isArray(raw) ? raw : (raw?.items ?? []);
  const nextCursor = !Array.isArray(raw) && typeof raw?.next_cursor === "string" && raw.next_cursor ? raw.next_cursor : null;
  const hasMore = !Array.isArray(raw) && typeof raw?.has_more === "boolean" ? raw.has_more : Boolean(nextCursor);
  return {
    items: list.map(mapRawTeamInboxItem),
    next_cursor: nextCursor,
    has_more: hasMore,
  };
}

export async function fetchSpaceUsageOverview(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamUsageOverview | null> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "GET",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/usage/overview`,
      undefined,
      refreshToken,
    )) ?? {};
  // Match Control Plane `usage.py:412-416` (`daily`, `by_employee`, `failed_runs`) with fallback for legacy shape.
  const byEmp = Array.isArray(raw.by_employee)
    ? raw.by_employee
    : Array.isArray(raw.employee_activity)
      ? raw.employee_activity
      : [];
  const employeeActivity = byEmp.map((item) => {
    const obj = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return {
      employeeId: String(obj.employee_id ?? obj.id ?? ""),
      employeeName: String(obj.employee_name ?? obj.name ?? obj.employee_id ?? "Employee"),
      runs: Number(obj.runs ?? obj.run_count ?? obj.total_runs ?? 0),
    };
  });
  const dailyRows = Array.isArray(raw.daily) ? raw.daily : [];
  const dailyTotalRuns = dailyRows.reduce((acc, row) => {
    const obj = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    return acc + Number(obj.run_count ?? obj.runs ?? obj.total_runs ?? 0);
  }, 0);
  const failedRunsRaw = raw.failed_runs;
  const failedCount = Array.isArray(failedRunsRaw)
    ? failedRunsRaw.length
    : failedRunsRaw && typeof failedRunsRaw === "object"
      ? (Array.isArray((failedRunsRaw as Record<string, unknown>).runs)
          ? ((failedRunsRaw as Record<string, unknown>).runs as unknown[]).length
          : 0)
      : Number(failedRunsRaw ?? 0);
  const empTotalRuns = employeeActivity.reduce((acc, e) => acc + e.runs, 0);
  const totalRuns = Number(raw.total_runs ?? (dailyTotalRuns || empTotalRuns));
  const completedRuns = Number(
    raw.completed_runs ?? Math.max(0, totalRuns - (Number.isFinite(failedCount) ? failedCount : 0)),
  );
  return {
    totalRuns,
    completedRuns,
    activeEmployees: Number(raw.active_employees ?? employeeActivity.filter((e) => e.runs > 0).length),
    avgDurationSec: Number(raw.avg_duration_sec ?? 0),
    employeeActivity,
  };
}

export async function archiveTeamInboxItem(
  creds: AwbSessionCredentials,
  _spaceId: string,
  inboxId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/inbox/${encodeURIComponent(inboxId)}/archive`,
    {},
    refreshToken,
  );
}

export async function markTeamInboxRead(
  creds: AwbSessionCredentials,
  _spaceId: string,
  inboxId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/inbox/${encodeURIComponent(inboxId)}/read`,
    {},
    refreshToken,
  );
}
