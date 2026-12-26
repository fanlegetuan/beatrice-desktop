/**
 * [INPUT]:  Control Plane credentials, spaceId, projectId, and project/member payloads.
 * [OUTPUT]: Team Projects REST API functions (`fetchSpaceProjects`, `createSpaceProject`, `fetchProjectProgress`, `fetchProjectActivityPage`, member CRUD).
 * [POS]:    `src/transport/team/`, re-exported by `src/transport/team/orgApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamProjectActivity,
  TeamProjectDetail,
  TeamProjectProgress,
} from "../types";
import { extractList, teamRequest } from "./core";

export async function fetchSpaceProjects(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  archived = false,
): Promise<TeamProjectDetail[]> {
  const qs = archived ? "?archived=true" : "";
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/projects${qs}`,
    undefined,
    refreshToken,
  );
  // ADR-0039: SVN resources are intentionally omitted.
  return extractList<Record<string, unknown>>(raw, "projects").map((p) => {
    const issueCount = Number(p.issue_count ?? p.open_issues ?? 0);
    const doneCount = Number(p.done_count ?? 0);
    const cancelledCount = Number(p.cancelled_count ?? 0);
    return {
      id: String(p.id ?? ""),
      name: String(p.title ?? p.name ?? ""),
      icon: typeof p.icon === "string" ? p.icon : "",
      status: String(p.status ?? "planned"),
      priority: (p.priority as TeamProjectDetail["priority"]) ?? "none",
      lead_name: typeof p.lead_name === "string" ? p.lead_name.trim() : "",
      lead_type: (p.lead_type as TeamProjectDetail["lead_type"]) ?? null,
      lead_id: typeof p.lead_id === "string" ? p.lead_id : null,
      visibility: p.visibility === "private" ? "private" : "workspace",
      workflow_id: typeof p.workflow_id === "string" ? p.workflow_id : null,
      open_issues: typeof p.open_issues === "number" ? p.open_issues : Math.max(0, issueCount - doneCount - cancelledCount),
      issue_count: issueCount,
      done_count: doneCount,
      cancelled_count: cancelledCount,
      resource_count: typeof p.resource_count === "number" ? p.resource_count : 0,
      start_date: typeof p.start_date === "string" ? p.start_date : null,
      due_date: typeof p.due_date === "string" ? p.due_date : null,
      created_at: typeof p.created_at === "string" ? p.created_at : undefined,
      last_activity_at: typeof p.last_activity_at === "string" ? p.last_activity_at : undefined,
      archived_at: typeof p.archived_at === "string" ? p.archived_at : null,
      summary: String(p.description ?? p.summary ?? ""),
    };
  });
}

/** Upstream `CreateProjectDialog.tsx:113-125`: POST /team/v1/spaces/{id}/projects with `{ title, description, status, priority, visibility }` (zero SVN). */
export async function createSpaceProject(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    icon?: string;
    summary?: string;
    status?: string;
    priority?: TeamProjectDetail["priority"];
    visibility?: "workspace" | "private";
    lead_type?: "member" | "employee" | null;
    lead_id?: string | null;
    member_ids?: string[];
    start_date?: string | null;
    due_date?: string | null;
    resources?: Array<Record<string, unknown>>;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamProjectDetail> {
  // Per ADR-0039: zero SVN resource fields
  const safeResources = Array.isArray(payload.resources)
    ? payload.resources.filter((r) => r && (r.kind === "awb" || r.kind === "ssh"))
    : [];
  const wireBody: Record<string, unknown> = {
    title: payload.name.trim(),
    description: (payload.summary ?? "").trim(),
    ...(payload.icon ? { icon: payload.icon } : {}),
    status: payload.status ?? "planned",
    priority: payload.priority ?? "none",
    visibility: payload.visibility ?? "workspace",
    ...(payload.lead_type ? { lead_type: payload.lead_type } : {}),
    ...(payload.lead_id ? { lead_id: payload.lead_id } : {}),
    ...(payload.visibility === "private" && payload.member_ids ? { member_ids: payload.member_ids } : {}),
    ...(payload.start_date !== undefined ? { start_date: payload.start_date } : {}),
    ...(payload.due_date !== undefined ? { due_date: payload.due_date } : {}),
    ...(safeResources.length > 0 ? { resources: safeResources } : {}),
  };
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/projects`,
      wireBody,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `proj-${Date.now()}`),
    name: String(raw.title ?? raw.name ?? payload.name.trim()),
    icon: typeof raw.icon === "string" ? raw.icon : (payload.icon ?? ""),
    status: String(raw.status ?? payload.status ?? "planned"),
    priority: (raw.priority as TeamProjectDetail["priority"]) ?? payload.priority ?? "none",
    lead_name: "",
    lead_type: (raw.lead_type as TeamProjectDetail["lead_type"]) ?? payload.lead_type ?? null,
    lead_id: typeof raw.lead_id === "string" ? raw.lead_id : (payload.lead_id ?? null),
    start_date: typeof raw.start_date === "string" ? raw.start_date : (payload.start_date ?? null),
    due_date: typeof raw.due_date === "string" ? raw.due_date : (payload.due_date ?? null),
    visibility: raw.visibility === "private" ? "private" : "workspace",
    open_issues: Number(raw.open_issues ?? 0),
    issue_count: Number(raw.issue_count ?? 0),
    done_count: Number(raw.done_count ?? 0),
    cancelled_count: Number(raw.cancelled_count ?? 0),
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    summary: String(raw.description ?? raw.summary ?? payload.summary ?? ""),
  };
}

export async function fetchProjectProgress(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamProjectProgress> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "GET",
      `/team/v1/projects/${encodeURIComponent(projectId)}/progress`,
      undefined,
      refreshToken,
    )) ?? {};
  // Control Plane `projects.py:739`: returns `{ scope, completed, started, cancelled, history, completion_date, assignees, labels }`.
  const scope = Number(raw.scope ?? raw.total ?? raw.total_issues ?? 0);
  const completed = Number(raw.completed ?? raw.done_issues ?? 0);
  const started = Number(raw.started ?? raw.in_progress ?? 0);
  const cancelled = typeof raw.cancelled === "number" ? raw.cancelled : undefined;
  const history = Array.isArray(raw.history)
    ? (raw.history as Array<Record<string, unknown>>)
        .filter((h) => h && typeof h.date === "string")
        .map((h) => ({
          date: String(h.date),
          scope: Number(h.scope ?? 0),
          completed: Number(h.completed ?? 0),
          started: Number(h.started ?? 0),
        }))
    : undefined;
  const assignees = Array.isArray(raw.assignees)
    ? (raw.assignees as Array<Record<string, unknown>>)
        .filter((a) => a && typeof a.key === "string")
        .map((a) => ({
          key: String(a.key),
          count: Number(a.count ?? 0),
          completed: Number(a.completed ?? 0),
        }))
    : undefined;
  const labels = Array.isArray(raw.labels)
    ? (raw.labels as Array<Record<string, unknown>>)
        .filter((l) => l && typeof l.key === "string")
        .map((l) => ({
          key: String(l.key),
          count: Number(l.count ?? 0),
          completed: Number(l.completed ?? 0),
        }))
    : undefined;
  const completionDate =
    typeof raw.completion_date === "string" && raw.completion_date.trim()
      ? raw.completion_date.trim()
      : null;
  return {
    total: scope,
    scope,
    completed,
    in_progress: started,
    started,
    ...(cancelled !== undefined ? { cancelled } : {}),
    percent: scope > 0 ? Math.floor((completed * 100) / scope) : Number(raw.percent ?? 0),
    ...(history ? { history } : {}),
    completion_date: completionDate,
    ...(assignees ? { assignees } : {}),
    ...(labels ? { labels } : {}),
  };
}

function formatProjectActivityFallbackSummary(
  action: string,
  details: Record<string, unknown> | null,
  issue: TeamProjectActivity["issue"],
): string {
  const ref = issue?.identifier ? `${issue.identifier}${issue.title ? ` ${issue.title}` : ""}` : issue?.title || "";
  if (action === "created") return ref ? `created ${ref}` : "created issue";
  if (action === "status_changed") {
    const to = typeof details?.to === "string" ? details.to : "";
    return ref ? `${ref} → ${to || "updated"}` : `status → ${to || "updated"}`;
  }
  if (action === "assignee_changed") return ref ? `reassigned ${ref}` : "reassigned issue";
  if (action === "priority_changed") return ref ? `updated priority on ${ref}` : "updated priority";
  if (action === "commented" || action === "comment_added") return ref ? `commented on ${ref}` : "added a comment";
  if (action === "project_changed") return ref ? `linked ${ref}` : "updated project link";
  return ref ? `${action || "updated"} ${ref}` : action || "updated";
}

export async function fetchProjectActivityPage(
  creds: AwbSessionCredentials,
  projectId: string,
  opts?: { before?: string; limit?: number },
  refreshToken?: RefreshTokenFn,
): Promise<{ entries: TeamProjectActivity[]; next_cursor: string | null }> {
  const qs = new URLSearchParams();
  if (opts?.before) qs.set("before", opts.before);
  if (opts?.limit) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const raw = await teamRequest<Record<string, unknown> | Array<Record<string, unknown>> | null>(
    creds,
    "GET",
    `/team/v1/projects/${encodeURIComponent(projectId)}/activity${suffix}`,
    undefined,
    refreshToken,
  );
  const rawEntries = extractList<Record<string, unknown>>(raw, "entries");
  const nextCursor =
    raw && !Array.isArray(raw) && typeof raw.next_cursor === "string" && raw.next_cursor
      ? raw.next_cursor
      : null;
  const entries: TeamProjectActivity[] = rawEntries.map((a) => {
    const rawIssue = a.issue && typeof a.issue === "object" ? (a.issue as Record<string, unknown>) : null;
    const issue =
      rawIssue && typeof rawIssue.id === "string" && rawIssue.id.trim()
        ? {
            id: rawIssue.id.trim(),
            identifier: typeof rawIssue.identifier === "string" ? rawIssue.identifier : undefined,
            title: typeof rawIssue.title === "string" ? rawIssue.title : undefined,
            status: typeof rawIssue.status === "string" ? rawIssue.status : undefined,
            status_category: typeof rawIssue.status_category === "string" ? rawIssue.status_category : null,
          }
        : null;
    const details = a.details && typeof a.details === "object" ? (a.details as Record<string, unknown>) : null;
    const action = typeof a.action === "string" ? a.action : "";
    const actorType = typeof a.actor_type === "string" ? a.actor_type : null;
    const actorId = typeof a.actor_id === "string" ? a.actor_id : null;
    const actorName =
      typeof a.actor_name === "string" && a.actor_name.trim()
        ? a.actor_name.trim()
        : actorType === "system"
          ? "System"
          : actorId || "Member";
    const explicitSummary = typeof a.summary === "string" && a.summary.trim()
      ? a.summary.trim()
      : typeof a.message === "string" && a.message.trim()
        ? a.message.trim()
        : "";
    return {
      id: String(a.id ?? ""),
      actor_name: actorName,
      actor_id: actorId,
      actor_type: actorType,
      action: action || undefined,
      details,
      issue,
      summary: explicitSummary || formatProjectActivityFallbackSummary(action, details, issue),
      created_at: String(a.created_at ?? ""),
    };
  });
  return { entries, next_cursor: nextCursor };
}

export async function fetchProjectMembers(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<string[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/projects/${encodeURIComponent(projectId)}/members`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "members").map((m) => String(m.user_id ?? m.id ?? ""));
}

export async function addProjectMember(
  creds: AwbSessionCredentials,
  projectId: string,
  userId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  // Match Control Plane `projects.py:632-634`: expects `user_ids: string[]`.
  await teamRequest(
    creds,
    "POST",
    `/team/v1/projects/${encodeURIComponent(projectId)}/members`,
    { user_ids: [userId] },
    refreshToken,
  );
}

export async function removeProjectMember(
  creds: AwbSessionCredentials,
  projectId: string,
  userId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
    undefined,
    refreshToken,
  );
}
