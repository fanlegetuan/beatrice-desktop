/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, `TeamIssue*` / `TeamComment*` types.
 * [OUTPUT]: Core Team issue CRUD, listing, archived/marked queries, patch wire builder, batch updates/deletes,
 *           rich comment posting & trigger preview, and identifier lookup.
 * [POS]:    `src/transport/team/issuesCoreApi.ts`, re-exported by `./issuesApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamCommentEntry,
  TeamCommentTriggerOutcome,
  TeamIssueDetail,
  TeamIssueSourceContext,
  TeamIssueSummary,
} from "../types";
import { extractList, teamRequest } from "./core";

export async function fetchTeamIssueDetail(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
  reqOpts?: { signal?: AbortSignal },
): Promise<TeamIssueDetail> {
  const [issue, commentsRaw] = await Promise.all([
    teamRequest<Record<string, unknown>>(
      creds,
      "GET",
      `/team/v1/issues/${encodeURIComponent(issueId)}`,
      undefined,
      refreshToken,
      reqOpts,
    ),
    teamRequest<{ comments?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      creds,
      "GET",
      `/team/v1/issues/${encodeURIComponent(issueId)}/comments`,
      undefined,
      refreshToken,
      reqOpts,
    ),
  ]);
  const commentsList = Array.isArray(commentsRaw) ? commentsRaw : (commentsRaw?.comments ?? []);
  const comments: TeamCommentEntry[] = commentsList.map((c) => {
    let commentReactions: Record<string, number> | undefined;
    let reactedEmojis: string[] | undefined;
    if (Array.isArray(c.reactions)) {
      const counts: Record<string, number> = {};
      const mine: string[] = [];
      for (const r of c.reactions as Array<Record<string, unknown>>) {
        const emoji = String(r?.emoji ?? "").trim();
        if (!emoji) continue;
        counts[emoji] = typeof r.count === "number" ? r.count : (counts[emoji] ?? 0) + 1;
        const isCurrentUserReaction =
          r.mine === true ||
          r.reacted === true ||
          (r.actor_type === "member" && Boolean(creds.userId) && String(r.actor_id ?? "") === creds.userId);
        if (isCurrentUserReaction) mine.push(emoji);
      }
      if (Object.keys(counts).length > 0) commentReactions = counts;
      if (mine.length > 0) reactedEmojis = [...new Set(mine)];
    } else if (c.reactions && typeof c.reactions === "object") {
      commentReactions = c.reactions as Record<string, number>;
    }
    return {
      id: String(c.id ?? ""),
      issue_id: String(c.issue_id ?? issueId),
      author_id: c.author_id ? String(c.author_id) : undefined,
      author_name: String(c.author_name ?? c.author_id ?? "Member"),
      author_type: (c.author_type as TeamCommentEntry["author_type"]) ?? "member",
      kind: c.type === "system" || c.type === "progress_update" ? c.type : "comment",
      source_run_id: typeof c.source_run_id === "string" ? c.source_run_id : null,
      content: String(c.content ?? ""),
      revision: typeof c.revision === "number" ? c.revision : undefined,
      updated_at: typeof c.updated_at === "string" ? c.updated_at : undefined,
      parent_id: c.parent_id ? String(c.parent_id) : null,
      thread_root_id: c.thread_root_id ? String(c.thread_root_id) : null,
      resolved_at: typeof c.resolved_at === "string" ? c.resolved_at : null,
      resolved_by_type: typeof c.resolved_by_type === "string" ? c.resolved_by_type : null,
      resolved_by_id: typeof c.resolved_by_id === "string" ? c.resolved_by_id : null,
      conclusion_comment_id: typeof c.conclusion_comment_id === "string" ? c.conclusion_comment_id : null,
      deleted_at: typeof c.deleted_at === "string" ? c.deleted_at : null,
      reactions: commentReactions,
      reacted_emojis: reactedEmojis,
      attachments: Array.isArray(c.attachments)
        ? (c.attachments as Array<Record<string, unknown>>)
            .filter((a) => a && typeof a === "object")
            .map((a) => ({
              id: String(a.id ?? ""),
              blob_id: a.blob_id ? String(a.blob_id) : undefined,
              filename: String(a.filename ?? "attachment"),
              content_type: a.content_type ? String(a.content_type) : undefined,
              size_bytes: typeof a.size_bytes === "number" ? a.size_bytes : undefined,
              ...(a.embedded === true ? { embedded: true } : {}),
              ...uploaderOf(a),
            }))
        : undefined,
      created_at: String(c.created_at ?? ""),
    };
  });
  return parseTeamIssueDetail(issue ?? {}, issueId, comments, creds.userId);
}

const uploaderOf = (raw: Record<string, unknown>): { uploader?: string } =>
  typeof raw.uploader_type === "string" && typeof raw.uploader_id === "string"
    ? { uploader: `${raw.uploader_type}:${raw.uploader_id}` }
    : {};

/** One issue row as `GET` / `PATCH /team/v1/issues/{id}` and comment sub-issue creation return it. */
export function parseTeamIssueDetail(
  safeIssue: Record<string, unknown>,
  issueId: string,
  comments: TeamCommentEntry[],
  currentUserId?: string,
): TeamIssueDetail {
  const attachments = Array.isArray(safeIssue.attachments)
    ? (safeIssue.attachments as Array<Record<string, unknown>>)
        .filter((a) => a && typeof a === "object")
        .map((a) => ({
          id: String(a.id ?? ""),
          blob_id: a.blob_id ? String(a.blob_id) : undefined,
          filename: String(a.filename ?? "attachment"),
          content_type: a.content_type ? String(a.content_type) : undefined,
          size_bytes: typeof a.size_bytes === "number" ? a.size_bytes : undefined,
          ...(a.embedded === true ? { embedded: true } : {}),
          ...uploaderOf(a),
        }))
    : undefined;
  let reactions: Record<string, number> | undefined;
  let reactedEmojis: string[] | undefined;
  if (Array.isArray(safeIssue.reactions)) {
    const counts: Record<string, number> = {};
    const mine: string[] = [];
    for (const r of safeIssue.reactions as Array<Record<string, unknown>>) {
      const emoji = String(r?.emoji ?? "").trim();
      if (!emoji) continue;
      counts[emoji] = (counts[emoji] ?? 0) + 1;
      if (
        r?.mine === true ||
        r?.reacted === true ||
        (r?.actor_type === "member" && String(r?.actor_id ?? "") === currentUserId)
      ) {
        mine.push(emoji);
      }
    }
    reactions = counts;
    reactedEmojis = [...new Set(mine)];
  } else if (safeIssue.reactions && typeof safeIssue.reactions === "object") {
    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(safeIssue.reactions as Record<string, unknown>)) {
      if (typeof v === "number") counts[k] = v;
    }
    reactions = counts;
    if (Array.isArray(safeIssue.reacted_emojis)) {
      reactedEmojis = safeIssue.reacted_emojis.map(String);
    }
  }
  const rawMetaObj =
    safeIssue.metadata && typeof safeIssue.metadata === "object" && !Array.isArray(safeIssue.metadata)
      ? (safeIssue.metadata as Record<string, unknown>)
      : safeIssue.meta && typeof safeIssue.meta === "object" && !Array.isArray(safeIssue.meta)
        ? (safeIssue.meta as Record<string, unknown>)
        : null;
  let parsedMeta: Record<string, string> | undefined;
  if (rawMetaObj) {
    parsedMeta = {};
    for (const [k, v] of Object.entries(rawMetaObj)) {
      if (v !== undefined && v !== null) parsedMeta[k] = String(v);
    }
  }
  const rawLabels = Array.isArray(safeIssue.label_ids)
    ? safeIssue.label_ids.map(String)
    : Array.isArray(safeIssue.labels)
      ? (safeIssue.labels as Array<Record<string, unknown>>).map((l) => String(l?.id ?? "")).filter(Boolean)
      : undefined;
  const rawProps =
    safeIssue.properties && typeof safeIssue.properties === "object" && !Array.isArray(safeIssue.properties)
      ? ({ ...(safeIssue.properties as Record<string, unknown>) })
      : undefined;
  return {
    id: String(safeIssue.id ?? issueId),
    space_id: String(safeIssue.space_id ?? ""),
    identifier: String(safeIssue.identifier ?? "TEAM"),
    title: String(safeIssue.title ?? ""),
    description: String(safeIssue.description ?? ""),
    status_id: safeIssue.status_id ? String(safeIssue.status_id) : undefined,
    status_key: typeof safeIssue.status === "string" ? safeIssue.status : undefined,
    status_name: String(safeIssue.status_name ?? safeIssue.status ?? "Open"),
    status_category: typeof safeIssue.status_category === "string" ? safeIssue.status_category : null,
    priority: (safeIssue.priority as TeamIssueDetail["priority"]) ?? "medium",
    assignee_id: safeIssue.assignee_id ? String(safeIssue.assignee_id) : undefined,
    assignee_type: safeIssue.assignee_type as TeamIssueDetail["assignee_type"],
    assignee_name: String(safeIssue.assignee_name ?? safeIssue.assignee_id ?? "Unassigned"),
    creator_id: safeIssue.creator_id ? String(safeIssue.creator_id) : undefined,
    creator_type: safeIssue.creator_type as TeamIssueDetail["creator_type"],
    project_id: safeIssue.project_id ? String(safeIssue.project_id) : null,
    goal_id: safeIssue.goal_id
      ? String(safeIssue.goal_id)
      : safeIssue.goal &&
          typeof safeIssue.goal === "object" &&
          (safeIssue.goal as Record<string, unknown>).id
        ? String((safeIssue.goal as Record<string, unknown>).id)
        : null,
    parent_issue_id: safeIssue.parent_id ? String(safeIssue.parent_id) : safeIssue.parent_issue_id ? String(safeIssue.parent_issue_id) : null,
    stage: typeof safeIssue.stage === "number" ? safeIssue.stage : null,
    start_date: typeof safeIssue.start_date === "string" ? safeIssue.start_date : null,
    due_date: typeof safeIssue.due_date === "string" ? safeIssue.due_date : null,
    label_ids: rawLabels,
    meta: parsedMeta,
    properties: rawProps,
    revision: typeof safeIssue.revision === "number" ? safeIssue.revision : undefined,
    attachments,
    reactions,
    reacted_emojis: reactedEmojis,
    archived_at: typeof safeIssue.archived_at === "string" ? safeIssue.archived_at : null,
    unblock:
      safeIssue.unblock && typeof safeIssue.unblock === "object"
        ? (safeIssue.unblock as TeamIssueDetail["unblock"])
        : null,
    source_context: parseIssueSourceContext(safeIssue.source_context),
    created_at: typeof safeIssue.created_at === "string" ? safeIssue.created_at : undefined,
    updated_at: String(safeIssue.updated_at ?? ""),
    comments,
  };
}

function parseIssueSourceContext(raw: unknown): TeamIssueSourceContext | null {
  const context = raw && typeof raw === "object" ? (raw as TeamIssueSourceContext) : null;
  return context?.snapshot?.source_issue ? context : null;
}

const ISSUE_PAGE_LIMIT = 500;
/** Bounds the work of one refresh; single changes come with their event (`state/team/issueEvents.ts`). */
export const MAX_SPACE_ISSUES = 5000;

/**
 * Reads a whole issue list. Without `limit` the Control Plane returns 100 rows plus `total`
 * (`issues.py:query_issues`), so the remainder is fetched in 500-row pages.
 */
async function fetchAllIssueRows(
  creds: AwbSessionCredentials,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<Record<string, unknown>>> {
  const totalOf = (raw: unknown): number => {
    const total = raw && typeof raw === "object" ? (raw as { total?: unknown }).total : undefined;
    return typeof total === "number" ? total : 0;
  };
  const first = await teamRequest<unknown>(creds, "GET", path, undefined, refreshToken);
  const rows = extractList<Record<string, unknown>>(first, "issues");
  const byId = new Map(rows.map((row) => [String(row.id ?? ""), row]));
  const wanted = Math.min(totalOf(first), MAX_SPACE_ISSUES);
  const separator = path.includes("?") ? "&" : "?";
  let offset = rows.length;
  while (offset > 0 && offset < wanted) {
    const page = extractList<Record<string, unknown>>(
      await teamRequest<unknown>(
        creds,
        "GET",
        `${path}${separator}limit=${ISSUE_PAGE_LIMIT}&offset=${offset}`,
        undefined,
        refreshToken,
      ),
      "issues",
    );
    if (page.length === 0) break;
    // Rows can shift between pages while others edit; keep the first copy of each issue.
    for (const row of page) {
      const id = String(row.id ?? "");
      if (!byId.has(id)) byId.set(id, row);
    }
    offset += page.length;
  }
  return [...byId.values()];
}

const MERGE_REQUEST_STATES = ["open", "draft", "merged", "closed"] as const;

function mergeRequestsOf(row: Record<string, unknown>): Pick<TeamIssueSummary, "merge_requests" | "merge_request_count" | "merge_requests_span_repos"> {
  if (!Array.isArray(row.merge_requests) || row.merge_requests.length === 0) return {};
  const merge_requests = (row.merge_requests as Record<string, unknown>[]).map((one) => ({
    id: String(one.id ?? ""),
    number: Number(one.number ?? 0),
    state: MERGE_REQUEST_STATES.find((state) => state === one.state) ?? "open",
    title: String(one.title ?? ""),
    html_url: String(one.html_url ?? ""),
    repo: String(one.repo ?? ""),
  }));
  return { merge_requests, merge_request_count: Number(row.merge_request_count ?? merge_requests.length), merge_requests_span_repos: row.merge_requests_span_repos === true };
}

/** An issue as lists and events have it. */
export function issueOfRow(it: Record<string, unknown>, spaceId: string): TeamIssueSummary {
  const rawLabels = Array.isArray(it.label_ids)
    ? it.label_ids.map(String)
    : Array.isArray(it.labels)
      ? (it.labels as Array<Record<string, unknown>>).map((l) => String(l?.id ?? "")).filter(Boolean)
      : undefined;
  const rawChildProg =
    it.child_progress && typeof it.child_progress === "object"
      ? {
          done: Number((it.child_progress as Record<string, unknown>).done ?? 0),
          total: Number((it.child_progress as Record<string, unknown>).total ?? 0),
        }
      : null;
  return {
    id: String(it.id ?? ""),
    space_id: String(it.space_id ?? spaceId),
    identifier: String(it.identifier ?? "TEAM"),
    title: String(it.title ?? "Untitled"),
    description: typeof it.description === "string" ? it.description : undefined,
    status_id: it.status_id ? String(it.status_id) : undefined,
    status_key: typeof it.status === "string" ? it.status : undefined,
    status_name: String(it.status_name ?? it.status ?? "Open"),
    status_category: typeof it.status_category === "string" ? it.status_category : null,
    priority: (it.priority as TeamIssueSummary["priority"]) ?? "medium",
    assignee_id: it.assignee_id ? String(it.assignee_id) : undefined,
    assignee_type: it.assignee_type as TeamIssueSummary["assignee_type"],
    assignee_name: String(it.assignee_name ?? "Unassigned"),
    creator_id: it.creator_id ? String(it.creator_id) : undefined,
    creator_type: it.creator_type as TeamIssueSummary["creator_type"],
    ...(it.requester_id ? { requester_id: String(it.requester_id) } : {}),
    project_id: it.project_id ? String(it.project_id) : undefined,
    goal_id: it.goal_id
      ? String(it.goal_id)
      : it.goal && typeof it.goal === "object" && (it.goal as Record<string, unknown>).id
        ? String((it.goal as Record<string, unknown>).id)
        : null,
    parent_issue_id: it.parent_id ? String(it.parent_id) : it.parent_issue_id ? String(it.parent_issue_id) : null,
    stage: typeof it.stage === "number" ? it.stage : null,
    label_ids: rawLabels,
    start_date: typeof it.start_date === "string" ? it.start_date : null,
    due_date: typeof it.due_date === "string" ? it.due_date : null,
    created_at: typeof it.created_at === "string" ? it.created_at : undefined,
    updated_at: String(it.updated_at ?? ""),
    position: typeof it.position === "number" ? it.position : undefined,
    revision: typeof it.revision === "number" ? it.revision : undefined,
    child_progress: rawChildProg,
    ...(it.properties && typeof it.properties === "object" ? { properties: it.properties as Record<string, unknown> } : {}),
    ...mergeRequestsOf(it),
    archived_at: typeof it.archived_at === "string" ? it.archived_at : null,
    ...(typeof it.subscribed === "boolean" ? { subscribed: it.subscribed } : {}),
    ...(typeof it.unread === "boolean" ? { unread: it.unread } : {}),
    ...(it.meta && typeof it.meta === "object"
      ? {
          meta: Object.fromEntries(
            Object.entries(it.meta as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
          ),
        }
      : it.properties && typeof it.properties === "object"
        ? {
            meta: Object.fromEntries(
              Object.entries(it.properties as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
            ),
          }
        : {}),
  };
}

export async function fetchSpaceIssues(
  creds: AwbSessionCredentials,
  spaceId: string,
  mineOnlyOrOpts: boolean | { mineOnly?: boolean; scope?: "all" | "assigned" | "created" | "involved" } = false,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueSummary[]> {
  const sp = encodeURIComponent(spaceId);
  const mineOnly = typeof mineOnlyOrOpts === "boolean" ? mineOnlyOrOpts : Boolean(mineOnlyOrOpts.mineOnly);
  const scope = typeof mineOnlyOrOpts === "object" ? mineOnlyOrOpts.scope : undefined;
  const qs = mineOnly && scope ? `?scope=${encodeURIComponent(scope)}` : "";
  const path = mineOnly ? `/team/v1/spaces/${sp}/my-issues${qs}` : `/team/v1/spaces/${sp}/issues`;
  const rows = await fetchAllIssueRows(creds, path, refreshToken);
  return rows.map((row) => issueOfRow(row, spaceId));
}

/**
 * All archived issues, of the space or of a scope of "My issues". Those changed last come first, so of what is `known` already only the changes are
 * read: up to a page that ends with one that is as it was. If the count is not right then, some are gone, and all are read.
 */
export async function fetchArchivedIssues(
  creds: AwbSessionCredentials,
  spaceId: string,
  scope: "all" | "assigned" | "created" | "involved" | undefined,
  known: readonly TeamIssueSummary[],
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueSummary[]> {
  const path = `/team/v1/spaces/${encodeURIComponent(spaceId)}/${scope ? `my-issues?scope=${scope}&` : "issues?"}archived=only&sort=updated_at&direction=desc&limit=${ISSUE_PAGE_LIMIT}`;
  let before = new Map(known.map((row) => [row.id, row]));
  const read = new Map<string, TeamIssueSummary>();
  for (let offset = 0; ; ) {
    const answer = await teamRequest<unknown>(creds, "GET", offset === 0 ? path : `${path}&offset=${offset}`, undefined, refreshToken);
    const page = extractList<Record<string, unknown>>(answer, "issues").map((row) => issueOfRow(row, spaceId));
    const total = Number((answer as { total?: unknown } | null)?.total ?? 0);
    for (const row of page) if (!read.has(row.id)) read.set(row.id, row);
    offset += page.length;
    const last = page.at(-1);
    if (!last || offset >= total) return [...read.values()];
    if (last.updated_at !== "" && before.get(last.id)?.updated_at === last.updated_at) {
      const all = [...read.values(), ...[...before.values()].filter((row) => !read.has(row.id))];
      if (all.length === total) return all;
      before = new Map();
    }
  }
}

/** The issues, archived ones too, that the user follows or has not read since a digital employee finished with them. Rows do not say so. */
export async function fetchMarkedIssueIds(creds: AwbSessionCredentials, spaceId: string, mark: "subscribed" | "unread", refreshToken?: RefreshTokenFn): Promise<Set<string>> {
  const asked = mark === "subscribed" ? "subscribed=true" : "read_state=unread";
  const rows = await fetchAllIssueRows(creds, `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues?${asked}&archived=include&limit=${ISSUE_PAGE_LIMIT}`, refreshToken);
  return new Set(rows.map((row) => String(row.id ?? "")));
}

export async function createSpaceIssue(
  creds: AwbSessionCredentials,
  spaceId: string,
  body: {
    title: string;
    description?: string;
    priority?: string;
    status?: string;
    status_id?: string;
    project_id?: string | null;
    parent_id?: string | null;
    parent_issue_id?: string;
    stage?: number | null;
    assignee_type?: "member" | "employee" | "squad" | null;
    assignee_id?: string | null;
    goal_id?: string | null;
    start_date?: string | null;
    due_date?: string | null;
    label_ids?: string[];
    attachment_ids?: string[];
    /** Those its description shows. */
    inline_attachment_ids?: string[];
    properties?: Record<string, unknown>;
    allow_duplicate?: boolean;
  },
  refreshToken?: RefreshTokenFn,
  onSaved?: (raw: Record<string, unknown>) => void,
): Promise<TeamIssueSummary> {
  // Match Control Plane `ISSUE_FIELDS` (`issues.py:103-107`): wire key is `parent_id`, not `parent_issue_id`.
  const wireBody: Record<string, unknown> = { title: body.title };
  if (body.description !== undefined) wireBody.description = body.description;
  if (body.priority !== undefined) wireBody.priority = body.priority;
  if (body.allow_duplicate) wireBody.allow_duplicate = true;
  if (body.status !== undefined) wireBody.status = body.status;
  if (body.project_id !== undefined) wireBody.project_id = body.project_id;
  if (body.assignee_type !== undefined) wireBody.assignee_type = body.assignee_type;
  if (body.assignee_id !== undefined) wireBody.assignee_id = body.assignee_id;
  if (body.goal_id !== undefined) wireBody.goal_id = body.goal_id;
  if (body.start_date !== undefined) wireBody.start_date = body.start_date;
  if (body.due_date !== undefined) wireBody.due_date = body.due_date;
  if (body.label_ids !== undefined) wireBody.label_ids = body.label_ids;
  if (body.attachment_ids && body.attachment_ids.length > 0) wireBody.attachment_ids = body.attachment_ids;
  if (body.inline_attachment_ids && body.inline_attachment_ids.length > 0) wireBody.inline_attachment_ids = body.inline_attachment_ids;
  if (body.properties && Object.keys(body.properties).length > 0) wireBody.properties = body.properties;
  const parentId = body.parent_id !== undefined ? body.parent_id : body.parent_issue_id;
  if (parentId !== undefined) wireBody.parent_id = parentId;
  if (parentId && body.stage) wireBody.stage = body.stage;

  const it =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues`,
      wireBody,
      refreshToken,
    )) ?? {};
  onSaved?.(it);
  const resolvedParent = it.parent_id ?? it.parent_issue_id ?? parentId ?? null;
  const rawAssigneeType =
    it.assignee_type === "employee" || it.assignee_type === "squad" || it.assignee_type === "member"
      ? it.assignee_type
      : body.assignee_type ?? undefined;
  return {
    id: String(it.id ?? `iss-${Date.now()}`),
    space_id: String(it.space_id ?? spaceId),
    identifier: String(it.identifier ?? "TEAM"),
    title: String(it.title ?? body.title),
    status_key: typeof it.status === "string" ? it.status : body.status,
    status_id: it.status_id ? String(it.status_id) : body.status_id,
    status_name: String(it.status_name ?? "Open"),
    priority: (it.priority as TeamIssueSummary["priority"]) ?? "medium",
    assignee_type: rawAssigneeType,
    assignee_id: it.assignee_id ? String(it.assignee_id) : body.assignee_id ?? undefined,
    assignee_name: String(it.assignee_name ?? "Unassigned"),
    project_id: it.project_id ? String(it.project_id) : body.project_id ?? undefined,
    goal_id: typeof it.goal_id === "string" ? it.goal_id : body.goal_id ?? null,
    parent_issue_id: resolvedParent ? String(resolvedParent) : null,
    stage: typeof it.stage === "number" ? it.stage : null,
    start_date: typeof it.start_date === "string" ? it.start_date : body.start_date ?? null,
    due_date: typeof it.due_date === "string" ? it.due_date : body.due_date ?? null,
    label_ids: Array.isArray(it.label_ids) ? it.label_ids.map(String) : body.label_ids,
    updated_at: String(it.updated_at ?? "just now"),
  };
}

const BUILTIN_STATUS_KEY_MAP: Record<string, string> = {
  open: "todo",
  todo: "todo",
  待办: "todo",
  待处理: "todo",
  backlog: "backlog",
  待规划: "backlog",
  "in progress": "in_progress",
  in_progress: "in_progress",
  进行中: "in_progress",
  "in review": "in_review",
  in_review: "in_review",
  待验收: "in_review",
  待审核: "in_review",
  blocked: "blocked",
  受阻: "blocked",
  done: "done",
  completed: "done",
  已完成: "done",
  cancelled: "cancelled",
  canceled: "cancelled",
  已取消: "cancelled",
};

/** Resolve a status display label or key to its Control Plane wire status key (e.g. "In Progress" -> "in_progress"). */
export function statusNameToWireKey(
  nameOrKey: string,
  statuses?: Array<{ key?: string; name: string }>,
): string {
  const clean = nameOrKey.trim();
  if (!clean) return "todo";
  const lower = clean.toLowerCase();
  if (statuses && statuses.length > 0) {
    const matched = statuses.find(
      (s) => (s.key && s.key.toLowerCase() === lower) || s.name.toLowerCase() === lower,
    );
    if (matched) {
      return matched.key || matched.name.toLowerCase().replace(/\s+/g, "_");
    }
  }
  return BUILTIN_STATUS_KEY_MAP[lower] ?? lower.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

/** Build Control Plane PATCH /team/v1/issues/{id} wire body matching Beatrice IssueProperties.tsx & RevisionConflict.tsx. */
export interface IssuePatchInput {
  status?: string;
  status_name?: string;
  status_id?: string;
  priority?: string;
  title?: string;
  description?: string;
  /** Its place among those of its status, for the order made by hand. */
  position?: number;
  assignee_type?: string | null;
  assignee_id?: string | null;
  project_id?: string | null;
  goal_id?: string | null;
  parent_id?: string | null;
  parent_issue_id?: string | null;
  stage?: number | null;
  start_date?: string | null;
  due_date?: string | null;
  label_ids?: string[];
  attachment_ids?: string[];
  inline_attachment_ids?: string[];
  archived?: boolean;
  unblock?: Record<string, unknown> | null;
  properties?: Record<string, unknown>;
  meta?: Record<string, string>;
  expected_revision?: number;
  revision?: number;
  /** Save without starting a digital employee's run. */
  suppress_run?: boolean;
  /** Set once a workflow handoff was confirmed; `true` also stops the previous assignee's runs. */
  stop_previous_assignee_runs?: boolean;
}

export function buildIssuePatchWireBody(
  patch: IssuePatchInput,
  statuses?: Array<{ key?: string; name: string }>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const statusVal = patch.status ?? (patch.status_name ? statusNameToWireKey(patch.status_name, statuses) : undefined);
  if (statusVal) body.status = statusVal;
  if (patch.priority !== undefined) body.priority = patch.priority;
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.position !== undefined) body.position = patch.position;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.assignee_type !== undefined) body.assignee_type = patch.assignee_type;
  if (patch.assignee_id !== undefined) body.assignee_id = patch.assignee_id;
  if (patch.project_id !== undefined) body.project_id = patch.project_id;
  if (patch.goal_id !== undefined) body.goal_id = patch.goal_id;
  const parentId = patch.parent_id !== undefined ? patch.parent_id : patch.parent_issue_id;
  if (parentId !== undefined) body.parent_id = parentId;
  if (patch.stage !== undefined) body.stage = patch.stage;
  if (patch.start_date !== undefined) body.start_date = patch.start_date;
  if (patch.due_date !== undefined) body.due_date = patch.due_date;
  if (patch.label_ids !== undefined) body.label_ids = patch.label_ids;
  if (patch.attachment_ids && patch.attachment_ids.length > 0) body.attachment_ids = patch.attachment_ids;
  if (patch.inline_attachment_ids && patch.inline_attachment_ids.length > 0) body.inline_attachment_ids = patch.inline_attachment_ids;
  if (patch.archived !== undefined) body.archived = patch.archived;
  if (patch.unblock !== undefined) body.unblock = patch.unblock;
  if (patch.properties !== undefined) body.properties = patch.properties;
  const expectedRevision = patch.expected_revision ?? patch.revision;
  if (expectedRevision !== undefined) body.expected_revision = expectedRevision;
  if (patch.suppress_run) body.suppress_run = true;
  if (patch.stop_previous_assignee_runs !== undefined) {
    body.stop_previous_assignee_runs = patch.stop_previous_assignee_runs;
  }
  return body;
}

export async function patchTeamIssue(
  creds: AwbSessionCredentials,
  issueId: string,
  patch: IssuePatchInput,
  refreshToken?: RefreshTokenFn,
  statuses?: Array<{ key?: string; name: string }>,
): Promise<Record<string, unknown> | null> {
  const wireBody = buildIssuePatchWireBody(patch, statuses);
  return teamRequest<Record<string, unknown> | null>(
    creds,
    "PATCH",
    `/team/v1/issues/${encodeURIComponent(issueId)}`,
    wireBody,
    refreshToken,
  );
}

/** Upstream `IssueActionsMenu.tsx`: DELETE /team/v1/issues/{id} */
export async function deleteTeamIssue(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/issues/${encodeURIComponent(issueId)}`,
    undefined,
    refreshToken,
  );
}

export interface CommentTriggerPreviewResult {
  employees: Array<{ id: string; name: string; source: string; reason: string }>;
  blocked: Array<{ target_type: string; target_id: string; reason_code: string }>;
}

/** Upstream `CommentComposer.tsx:377`: POST /team/v1/issues/{id}/comments/trigger-preview */
export async function fetchCommentTriggerPreview(
  creds: AwbSessionCredentials,
  issueId: string,
  body: { content: string; parent_id?: string | null; editing_comment_id?: string },
  refreshToken?: RefreshTokenFn,
): Promise<CommentTriggerPreviewResult> {
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/comments/trigger-preview`,
    body,
    refreshToken,
  );
  return {
    employees: Array.isArray(raw?.employees) ? (raw.employees as CommentTriggerPreviewResult["employees"]) : [],
    blocked: Array.isArray(raw?.blocked) ? (raw.blocked as CommentTriggerPreviewResult["blocked"]) : [],
  };
}

const TRIGGER_OUTCOME_STATUSES = ["queued", "coalesced", "deferred", "steered", "blocked"] as const;

/** Parses `trigger_outcomes[]`; rows with an unknown status are dropped rather than reported as queued. */
export function parseTriggerOutcomes(raw: unknown): TeamCommentTriggerOutcome[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamCommentTriggerOutcome[] = [];
  for (const row of raw as Array<Record<string, unknown> | null>) {
    const status = TRIGGER_OUTCOME_STATUSES.find((s) => s === row?.status);
    if (!row || !status || typeof row.target_id !== "string") continue;
    out.push({
      target_type: typeof row.target_type === "string" ? row.target_type : "employee",
      target_id: row.target_id,
      status,
      reason_code: typeof row.reason_code === "string" ? row.reason_code : "",
    });
  }
  return out;
}

/** Upstream `CommentComposer.tsx:545`: POST /team/v1/issues/{id}/comments */
export async function postTeamCommentRich(
  creds: AwbSessionCredentials,
  issueId: string,
  body: {
    content: string;
    parent_id?: string | null;
    attachment_ids?: string[];
    inline_attachment_ids?: string[];
    suppress_employee_ids?: string[];
    steer_run_ids?: string[];
    request_id?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown> | null> {
  return teamRequest<Record<string, unknown> | null>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/comments`,
    body,
    refreshToken,
  );
}

export function resolveIssueStatusFields(
  statusInput: string,
  statuses?: ReadonlyArray<{ key?: string; name: string; category?: string }>,
): { status_key: string; status_name: string; status_category?: string } {
  const wireKey = statusNameToWireKey(statusInput, statuses ? [...statuses] : undefined);
  const low = statusInput.trim().toLowerCase();
  const matched = statuses?.find(
    (s) =>
      (s.key && (s.key === statusInput || s.key.toLowerCase() === wireKey)) ||
      s.name.trim().toLowerCase() === low,
  );
  return {
    status_key: matched?.key ?? wireKey,
    status_name: matched?.name ?? statusInput,
    ...(matched?.category ? { status_category: matched.category } : {}),
  };
}

export interface BatchUpdateIssuesResult {
  updated: number;
  unchanged: number;
  skippedIds: string[];
}

export async function batchUpdateSpaceIssues(
  creds: AwbSessionCredentials,
  spaceId: string,
  issueIds: string[],
  fields: {
    status?: string;
    priority?: string;
    assignee_type?: string | null;
    assignee_id?: string | null;
    project_id?: string | null;
    stage?: number | null;
  },
  refreshToken?: RefreshTokenFn,
  statuses?: Array<{ key?: string; name: string }>,
  suppressRun = false,
): Promise<BatchUpdateIssuesResult> {
  const wireFields: Record<string, unknown> = {
    ...(fields.status ? { status: statusNameToWireKey(fields.status, statuses) } : {}),
    ...(fields.priority ? { priority: fields.priority } : {}),
    ...(fields.assignee_type !== undefined ? { assignee_type: fields.assignee_type } : {}),
    ...(fields.assignee_id !== undefined ? { assignee_id: fields.assignee_id } : {}),
    ...(fields.project_id !== undefined ? { project_id: fields.project_id } : {}),
    ...(fields.stage !== undefined ? { stage: fields.stage } : {}),
  };
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues/batch`,
    { issue_ids: issueIds, fields: wireFields, ...(suppressRun ? { suppress_run: true } : {}) },
    refreshToken,
  );
  const rows = Array.isArray(raw?.results) ? (raw.results as Array<Record<string, unknown>>) : [];
  const skippedIds = rows
    .filter((r) => r?.outcome === "skipped" && typeof r.issue_id === "string")
    .map((r) => String(r.issue_id));
  const updated = typeof raw?.updated === "number" ? raw.updated : Math.max(0, issueIds.length - skippedIds.length);
  const unchanged = typeof raw?.unchanged === "number" ? raw.unchanged : 0;
  return { updated, unchanged, skippedIds };
}

export async function batchDeleteSpaceIssues(
  creds: AwbSessionCredentials,
  spaceId: string,
  issueIds: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues/batch-delete`,
    { issue_ids: issueIds },
    refreshToken,
  );
}

/** Among all issues of the space, archived ones too; `null` if there is none of that number. */
export async function findIssueByIdentifier(
  creds: AwbSessionCredentials,
  spaceId: string,
  identifier: string,
  refreshToken?: RefreshTokenFn,
): Promise<string | null> {
  const found = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues?q=${encodeURIComponent(identifier)}&limit=5`,
    undefined,
    refreshToken,
  );
  const hit = extractList<Record<string, unknown>>(found, "issues").find((issue) => issue.identifier === identifier);
  return hit ? String(hit.id) : null;
}

export const TEAM_ISSUE_FACET_DIMENSIONS = [
  "status",
  "priority",
  "assignee",
  "creator",
  "project",
  "project_status",
  "label",
] as const;

export type TeamIssueFacetDimension = (typeof TEAM_ISSUE_FACET_DIMENSIONS)[number];
export type TeamIssueFacets = Record<TeamIssueFacetDimension, Record<string, number>>;

export interface TeamIssueFacetsQuery {
  scope?: "all" | "assigned" | "created" | "involved";
  status?: readonly string[];
  status_category?: readonly string[];
  priority?: readonly string[];
  assignee?: readonly string[];
  assignee_types?: readonly string[];
  creator?: readonly string[];
  project?: readonly string[];
  project_status?: readonly string[];
  label?: readonly string[];
  parent_id?: string;
  q?: string;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  tz?: string;
  working?: boolean;
  idle?: boolean;
  subscribed?: boolean;
  my_work?: boolean;
  read_state?: readonly string[];
  archived?: "include" | "only";
  property?: readonly string[];
  property_op?: readonly string[];
}

export function buildIssueFacetsQueryString(query: TeamIssueFacetsQuery = {}): string {
  const params = new URLSearchParams();
  const csv = (key: string, values?: readonly string[]) => {
    if (values && values.length > 0) params.set(key, values.join(","));
  };
  const str = (key: string, value?: string) => {
    const clean = value?.trim();
    if (clean) params.set(key, clean);
  };
  str("scope", query.scope);
  csv("status", query.status);
  csv("status_category", query.status_category);
  csv("priority", query.priority);
  csv("assignee", query.assignee);
  csv("assignee_types", query.assignee_types);
  csv("creator", query.creator);
  csv("project", query.project);
  csv("project_status", query.project_status);
  csv("label", query.label);
  str("parent_id", query.parent_id);
  str("q", query.q);
  str("created_from", query.created_from);
  str("created_to", query.created_to);
  str("updated_from", query.updated_from);
  str("updated_to", query.updated_to);
  if (query.created_from || query.created_to || query.updated_from || query.updated_to) {
    str("tz", query.tz);
  }
  if (query.working) params.set("working", "true");
  else if (query.idle) params.set("idle", "true");
  if (query.subscribed) params.set("subscribed", "true");
  if (query.my_work) params.set("my_work", "true");
  csv("read_state", query.read_state);
  str("archived", query.archived);
  for (const item of query.property ?? []) {
    if (item) params.append("property", item);
  }
  for (const item of query.property_op ?? []) {
    if (item) params.append("property_op", item);
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

/**
 * Fetches server-computed per-dimension facet counts (`GET /team/v1/spaces/{spaceId}/issues/facets`),
 * matching `awb_cp/team/issues.py:facet_counts` and upstream `useIssues.ts:useIssueFacets`.
 */
export async function fetchSpaceIssueFacets(
  creds: AwbSessionCredentials,
  spaceId: string,
  query: TeamIssueFacetsQuery = {},
  refreshToken?: RefreshTokenFn,
  reqOpts?: { signal?: AbortSignal },
): Promise<{ total: number; facets: TeamIssueFacets }> {
  const qs = buildIssueFacetsQueryString(query);
  const raw = await teamRequest<{ total?: unknown; facets?: Record<string, unknown> } | null>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues/facets${qs}`,
    undefined,
    refreshToken,
    reqOpts,
  );
  const rawFacets = raw?.facets && typeof raw.facets === "object" ? raw.facets : {};
  const facets = {} as TeamIssueFacets;
  for (const dim of TEAM_ISSUE_FACET_DIMENSIONS) {
    const src = rawFacets[dim];
    const bucket: Record<string, number> = {};
    if (src && typeof src === "object" && !Array.isArray(src)) {
      for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) bucket[k] = Math.trunc(n);
      }
    }
    facets[dim] = bucket;
  }
  const total = typeof raw?.total === "number" && Number.isFinite(raw.total) ? raw.total : 0;
  return { total, facets };
}
