import { assertSameAuthAccount, buildCpFetchTarget } from "../controlPlane";
import type { RefreshTokenFn } from "../nodeClient";
import { teamRequest, unwrapTeamResult } from "../team/core";
import type { AwbSessionCredentials, SourceContextPreview } from "../types";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";

// ---------------------------------------------------------------------------
// Group 2 — Comments, Issues, Inbox, Runs, Blobs & Feedback Updates
// ---------------------------------------------------------------------------

export interface IssuePullRequestDiff {
  files: Array<{
    old_path: string;
    new_path: string;
    status: "added" | "deleted" | "renamed" | "modified";
    diff: string;
    too_large: boolean;
  }>;
  truncated: boolean;
  web_url: string;
}

export interface IssueChildDoneState {
  id: string | null;
  revision: number;
  enabled: boolean;
  space_enabled: boolean;
  instruction: string;
  default_instruction: string;
  customized: boolean;
  paused_reason: string | null;
  blocked: string;
  issue_closed: boolean;
  /** The sub-issues: of all stages, and which stage ends next. */
  observed?: { total: number; closed: number; next_stage?: number };
  target?: { type: string; id: string; name: string } | null;
}

export interface WorkflowHandoffPreview {
  handoff: boolean;
  workflow_name?: string;
  from_status: string;
  to_status: string;
  handler_type?: string;
  handler_id?: string;
  previous_assignee_type?: string | null;
  previous_assignee_id?: string | null;
  /** Runs of the previous assignee that are still queued or running. */
  previous_runs?: Array<{ run_id: string; employee_id: string; status: string; started_at: string | null }>;
  brief?: string;
}

export interface TeamRunMessageEntry {
  run_id: string;
  seq: number;
  type: string;
  tool: string | null;
  call_id: string | null;
  content: string | null;
  input: unknown;
  output: string | null;
  created_at?: string;
  output_truncated?: boolean;
}

export interface FeedbackUpdateEvent {
  id: string;
  number: number;
  kind: "reply" | "closed" | "reopened";
  noteId: number | null;
  occurredAt: string;
}

export async function updateTeamComment(
  creds: AwbSessionCredentials,
  commentId: string,
  body: {
    content: string;
    expected_revision: number;
    attachment_ids?: string[];
    inline_attachment_ids?: string[];
    suppress_employee_ids?: string[];
  },
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest<Record<string, unknown>>(
    creds,
    "PATCH",
    `/team/v1/comments/${encodeURIComponent(commentId)}`,
    {
      content: body.content,
      expected_revision: body.expected_revision,
      attachment_ids: body.attachment_ids ?? [],
      inline_attachment_ids: body.inline_attachment_ids ?? [],
      suppress_employee_ids: body.suppress_employee_ids ?? [],
    },
    refreshToken,
  );
}

export async function deleteTeamComment(
  creds: AwbSessionCredentials,
  commentId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/comments/${encodeURIComponent(commentId)}`, undefined, refreshToken);
}

export async function fetchCommentSubIssuePreview(
  creds: AwbSessionCredentials,
  anchorCommentId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SourceContextPreview> {
  return teamRequest<SourceContextPreview>(
    creds,
    "GET",
    `/team/v1/comments/${encodeURIComponent(anchorCommentId)}/sub-issue-preview`,
    undefined,
    refreshToken,
  );
}

/** What `issues/quick-create` takes: a digital employee or squad writes the issue from `prompt`. */
export interface QuickCreateBody {
  employee_id?: string;
  squad_id?: string;
  prompt: string;
  project_id?: string;
  priority?: string;
  due_date?: string;
  parent_issue_id?: string;
  attachment_ids?: string[];
  inline_attachment_ids?: string[];
}

/**
 * Creates a sub-issue carrying the previewed source context. `manual` returns the issue,
 * `agent` the id of the run that will create it. The parent is always the comment's issue.
 */
export async function createSubIssueFromComment(
  creds: AwbSessionCredentials,
  anchorCommentId: string,
  body: { capture_token: string } & (
    | { mode: "agent"; quick_create: Omit<QuickCreateBody, "parent_issue_id"> }
    | { mode: "manual"; issue: Record<string, unknown> }
  ),
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/comments/${encodeURIComponent(anchorCommentId)}/sub-issues`,
    body,
    refreshToken,
  );
}

export async function fetchIssueChildren(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ issues: Array<Record<string, unknown>>; groups: Array<{ stage: number | null; issue_ids: string[]; total: number; closed: number }> }> {
  const res = await teamRequest<{
    issues?: Array<Record<string, unknown>>;
    groups?: Array<{ stage: number | null; issue_ids: string[]; total: number; closed: number }>;
  }>(creds, "GET", `/team/v1/issues/${encodeURIComponent(issueId)}/children`, undefined, refreshToken);
  return {
    issues: Array.isArray(res?.issues) ? res.issues : [],
    groups: Array.isArray(res?.groups) ? res.groups : [],
  };
}

export async function toggleIssueReaction(
  creds: AwbSessionCredentials,
  issueId: string,
  emoji: string,
  remove = false,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    remove ? "DELETE" : "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/reactions`,
    { emoji },
    refreshToken,
  );
}

export async function markIssueInboxRead(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/issues/${encodeURIComponent(issueId)}/inbox/read`, {}, refreshToken);
}

export async function fetchIssueInboxSnooze(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ eligible: boolean; until: string | null }> {
  return teamRequest<{ eligible: boolean; until: string | null }>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/inbox/snooze`,
    undefined,
    refreshToken,
  );
}

export async function setIssueInboxSnooze(
  creds: AwbSessionCredentials,
  issueId: string,
  until: string | null,
  refreshToken?: RefreshTokenFn,
): Promise<{ previous_until: string | null }> {
  return teamRequest<{ previous_until: string | null }>(
    creds,
    "PUT",
    `/team/v1/issues/${encodeURIComponent(issueId)}/inbox/snooze`,
    { until },
    refreshToken,
  );
}

export async function markIssueUnreadRead(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/issues/${encodeURIComponent(issueId)}/unread/read`, {}, refreshToken);
}

export async function fetchIssuePullRequestDiff(
  creds: AwbSessionCredentials,
  issueId: string,
  prId: string,
  refreshToken?: RefreshTokenFn,
): Promise<IssuePullRequestDiff> {
  const res = await teamRequest<IssuePullRequestDiff>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/pull-requests/${encodeURIComponent(prId)}/diff`,
    undefined,
    refreshToken,
  );
  return {
    files: Array.isArray(res?.files) ? res.files : [],
    truncated: Boolean(res?.truncated),
    web_url: String(res?.web_url ?? ""),
  };
}

export async function fetchIssueChildDoneWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<IssueChildDoneState> {
  return teamRequest<IssueChildDoneState>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/system-wakeups/child_done`,
    undefined,
    refreshToken,
  );
}

export async function saveIssueChildDoneWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  change: { enabled: boolean } | { instruction: string },
  refreshToken?: RefreshTokenFn,
): Promise<IssueChildDoneState> {
  return teamRequest<IssueChildDoneState>(creds, "PUT", `/team/v1/issues/${encodeURIComponent(issueId)}/system-wakeups/child_done`, change, refreshToken);
}

export async function updateIssueChildDoneWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  body: { enabled?: boolean; instruction?: string | null },
  refreshToken?: RefreshTokenFn,
): Promise<IssueChildDoneState> {
  return teamRequest<IssueChildDoneState>(
    creds,
    "PUT",
    `/team/v1/issues/${encodeURIComponent(issueId)}/system-wakeups/child_done`,
    body,
    refreshToken,
  );
}

export async function previewIssueWorkflowHandoff(
  creds: AwbSessionCredentials,
  issueId: string,
  toStatusKey: string,
  refreshToken?: RefreshTokenFn,
): Promise<WorkflowHandoffPreview> {
  return teamRequest<WorkflowHandoffPreview>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/workflow-handoff?status=${encodeURIComponent(toStatusKey)}`,
    undefined,
    refreshToken,
  );
}

export interface UploadedTeamBlob {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
}

/** Control Plane `blobs.py:235`: POST /team/v1/spaces/{space_id}/blobs (raw binary body + X-Filename header). */
export async function uploadTeamSpaceBlob(
  creds: AwbSessionCredentials,
  spaceId: string,
  file: { filename: string; contentType?: string; bytes: Uint8Array },
  refreshToken?: RefreshTokenFn,
): Promise<UploadedTeamBlob> {
  const path = `/team/v1/spaces/${encodeURIComponent(spaceId)}/blobs`;
  const run = async (c: AwbSessionCredentials, allowRetry: boolean): Promise<UploadedTeamBlob> => {
    const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
      const { url, extraHeaders } = buildCpFetchTarget(c.controlPlaneUrl, path);
      const res = await serverFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${c.nodeAccessToken}`,
          "Content-Type": file.contentType || "application/octet-stream",
          "X-Filename": encodeURIComponent(file.filename || "file"),
          ...extraHeaders,
        },
        body: file.bytes as unknown as BodyInit,
        ...(signal ? { signal } : {}),
      });
      if (res.status === 401 && allowRetry && refreshToken) {
        return { unauthorized: true as const };
      }
      if (!res.ok) {
        let detail = `Upload failed: HTTP ${res.status}`;
        try {
          const body = (await res.json()) as { error?: unknown; detail?: unknown } | null;
          if (typeof body?.error === "string") detail = body.error;
          else if (typeof body?.detail === "string") detail = body.detail;
        } catch {
          // keep HTTP message
        }
        throw new Error(detail);
      }
      const data = unwrapTeamResult<Record<string, unknown> | null>(await res.json()) ?? {};
      // Without its id the file cannot be attached to anything: better a failed upload than a lost one.
      if (typeof data.id !== "string" || !data.id) throw new Error("Upload failed: no file id returned");
      return {
        unauthorized: false as const,
        blob: {
          id: data.id,
          filename: String(data.filename ?? file.filename ?? "file"),
          content_type: String(data.content_type ?? file.contentType ?? "application/octet-stream"),
          size_bytes: typeof data.size_bytes === "number" ? data.size_bytes : file.bytes.byteLength,
        },
      };
    });
    if (outcome.unauthorized) {
      return run(assertSameAuthAccount(c, await refreshToken!(c.nodeAccessToken)), false);
    }
    return outcome.blob;
  };
  return run(creds, true);
}

export interface IssueSubscriberEntry {
  user_id: string;
  user_type?: "member" | "employee";
  name?: string;
  reason?: string;
  delivery?: "all" | "key_updates" | "delegated";
}

/** Control Plane `inbox.py:1808`: GET /team/v1/issues/{issue_id}/subscribers */
export async function fetchIssueSubscribers(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<IssueSubscriberEntry[]> {
  const res = await teamRequest<Array<Record<string, unknown>> | { subscribers?: Array<Record<string, unknown>> }>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/subscribers`,
    undefined,
    refreshToken,
  );
  const list = Array.isArray(res) ? res : Array.isArray(res?.subscribers) ? res.subscribers : [];
  return list
    .filter((r) => r && typeof r === "object")
    .map((r) => ({
      user_id: String(r.user_id ?? r.id ?? ""),
      user_type: r.user_type === "employee" ? ("employee" as const) : ("member" as const),
      name: typeof r.name === "string" ? r.name : typeof r.display_name === "string" ? r.display_name : undefined,
      reason: typeof r.reason === "string" ? r.reason : undefined,
      delivery:
        r.delivery === "all" || r.delivery === "key_updates" || r.delivery === "delegated"
          ? (r.delivery as "all" | "key_updates" | "delegated")
          : undefined,
    }))
    .filter((r) => Boolean(r.user_id));
}

/** Control Plane `inbox.py:1814`: POST /team/v1/issues/{issue_id}/subscribe */
export async function subscribeTeamIssue(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
  userId?: string,
): Promise<{ subscribed: boolean }> {
  const res = await teamRequest<{ subscribed?: boolean }>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/subscribe`,
    userId ? { user_id: userId } : {},
    refreshToken,
  );
  return { subscribed: res?.subscribed !== false };
}

/** Control Plane `inbox.py:1830`: POST /team/v1/issues/{issue_id}/unsubscribe */
export async function unsubscribeTeamIssue(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
  userId?: string,
): Promise<{ subscribed: boolean; issue_ids?: string[] }> {
  const res = await teamRequest<{ subscribed?: boolean; issue_ids?: string[] }>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/unsubscribe`,
    userId ? { user_id: userId } : {},
    refreshToken,
  );
  return {
    subscribed: Boolean(res?.subscribed),
    issue_ids: Array.isArray(res?.issue_ids) ? res.issue_ids.map(String) : undefined,
  };
}

/** Control Plane `inbox.py:1835`: POST /team/v1/issues/{issue_id}/unsubscribe/subtree */
export async function unsubscribeTeamIssueSubtree(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ subscribed: boolean; issue_ids?: string[] }> {
  const res = await teamRequest<{ subscribed?: boolean; issue_ids?: string[] }>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/unsubscribe/subtree`,
    {},
    refreshToken,
  );
  return {
    subscribed: Boolean(res?.subscribed),
    issue_ids: Array.isArray(res?.issue_ids) ? res.issue_ids.map(String) : undefined,
  };
}

export async function quickCreateSpaceIssue(
  creds: AwbSessionCredentials,
  spaceId: string,
  body: QuickCreateBody,
  refreshToken?: RefreshTokenFn,
): Promise<{ run_id?: string }> {
  const res = await teamRequest<{ run_id?: string } | null>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues/quick-create`,
    body,
    refreshToken,
  );
  return { run_id: typeof res?.run_id === "string" ? res.run_id : undefined };
}

export async function previewSpaceIssueTriggers(
  creds: AwbSessionCredentials,
  spaceId: string,
  body: {
    is_create: true;
    status: string;
    assignee_type: string | null;
    assignee_id: string | null;
    project_id: string | null;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ total_count: number }> {
  const res = await teamRequest<{ total_count?: number }>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issues/trigger-preview`,
    body,
    refreshToken,
  );
  return { total_count: Number(res?.total_count ?? 0) };
}

export async function unarchiveInboxItem(
  creds: AwbSessionCredentials,
  inboxId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/inbox/${encodeURIComponent(inboxId)}/unarchive`, {}, refreshToken);
}

export async function markInboxUnread(
  creds: AwbSessionCredentials,
  inboxId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/inbox/${encodeURIComponent(inboxId)}/unread`, {}, refreshToken);
}

export async function unsubscribeArchiveInboxItem(
  creds: AwbSessionCredentials,
  inboxId: string,
  scope: "issue" | "subtree" = "issue",
  refreshToken?: RefreshTokenFn,
): Promise<{ unsubscribed_at: string | null }> {
  return teamRequest<{ unsubscribed_at: string | null }>(
    creds,
    "POST",
    `/team/v1/inbox/${encodeURIComponent(inboxId)}/unsubscribe-archive`,
    { scope },
    refreshToken,
  );
}

export async function undoUnsubscribeArchiveInboxItem(
  creds: AwbSessionCredentials,
  inboxId: string,
  unsubscribedAt: string | null,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/inbox/${encodeURIComponent(inboxId)}/unsubscribe-archive/undo`,
    { unsubscribed_at: unsubscribedAt },
    refreshToken,
  );
}

export async function fetchInboxUnreadSummary(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, number>> {
  const res = await teamRequest<Record<string, number>>(
    creds,
    "GET",
    "/team/v1/inbox/unread-summary",
    undefined,
    refreshToken,
  );
  return res && typeof res === "object" ? res : {};
}

export async function fetchArchivedInboxPage(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: {
    cursor?: string;
    limit?: number;
    groupId?: string;
    unreadOnly?: boolean;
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
): Promise<{ items: Array<Record<string, unknown>>; next_cursor: string | null; has_more: boolean }> {
  const params = new URLSearchParams();
  params.set("limit", String(opts?.limit ?? 50));
  if (opts?.cursor) params.set("cursor", opts.cursor);
  if (opts?.groupId) params.set("group_id", opts.groupId);
  if (opts?.unreadOnly) params.set("unread_only", "true");
  if (opts?.actors?.length) params.set("actors", [...opts.actors].sort().join(","));
  if (opts?.statuses?.length) params.set("statuses", [...opts.statuses].sort().join(","));
  if (opts?.priorities?.length) params.set("priorities", [...opts.priorities].sort().join(","));
  if (opts?.types?.length) params.set("types", [...opts.types].sort().join(","));
  if (opts?.receivedDates?.length) params.set("received_dates", [...opts.receivedDates].sort().join(","));
  if (opts?.projects?.length) params.set("projects", [...opts.projects].sort().join(","));
  if (opts?.assignees?.length) params.set("assignees", [...opts.assignees].sort().join(","));
  if (opts?.labels?.length) params.set("labels", [...opts.labels].sort().join(","));
  if (opts?.dueDates?.length) params.set("due_dates", [...opts.dueDates].sort().join(","));
  if (opts?.negated?.length) params.set("negated", [...opts.negated].sort().join(","));
  if (opts?.today) params.set("today", opts.today);
  if (opts?.timeZone) params.set("time_zone", opts.timeZone);
  const res = await teamRequest<{
    items?: Array<Record<string, unknown>>;
    next_cursor?: string | null;
    has_more?: boolean;
  }>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/inbox/archived/page?${params.toString()}`,
    undefined,
    refreshToken,
    opts?.signal ? { signal: opts.signal } : undefined,
  );
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    next_cursor: res?.next_cursor ?? null,
    has_more: Boolean(res?.has_more),
  };
}

/** Upstream `InboxPage.tsx:807-812,1383`: bulk inbox actions on space inbox. */
export async function bulkTeamInboxAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  action: "mark-all-read" | "archive-all" | "archive-all-read" | "archive-completed",
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/inbox/${action}`,
    {},
    refreshToken,
  );
}

/** Upstream `useInboxList.ts:96`: loads snoozed notifications for a team space. */
export async function fetchSnoozedInbox(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  reqOpts?: { signal?: AbortSignal },
): Promise<Array<Record<string, unknown>>> {
  const res = await teamRequest<
    Array<Record<string, unknown>> | { items?: Array<Record<string, unknown>> }
  >(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/inbox/snoozed`,
    undefined,
    refreshToken,
    reqOpts,
  );
  return Array.isArray(res) ? res : (res?.items ?? []);
}

export interface TeamConversationRunMetadata {
  id: string;
  model?: string;
  status?: string;
  started_at?: string | null;
  completed_at?: string | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    cache_creation_tokens?: number;
    cost_usd?: number;
  } | null;
}

export async function fetchRunsBatch(
  creds: AwbSessionCredentials,
  runIds: readonly string[],
  refreshToken?: RefreshTokenFn,
): Promise<TeamConversationRunMetadata[]> {
  const batchIds = [...new Set(runIds.map((id) => id.trim()).filter(Boolean))].slice(0, 100);
  if (batchIds.length === 0) return [];
  const res = await teamRequest<TeamConversationRunMetadata[] | { items?: TeamConversationRunMetadata[] }>(
    creds,
    "GET",
    `/team/v1/runs?ids=${encodeURIComponent(batchIds.join(","))}`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : (res?.items ?? []);
}

export async function fetchRunDetail(
  creds: AwbSessionCredentials,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest<Record<string, unknown>>(
    creds,
    "GET",
    `/team/v1/runs/${encodeURIComponent(runId)}`,
    undefined,
    refreshToken,
  );
}

export async function fetchRunMessages(
  creds: AwbSessionCredentials,
  runId: string,
  after = 0,
  refreshToken?: RefreshTokenFn,
): Promise<TeamRunMessageEntry[]> {
  const res = await teamRequest<TeamRunMessageEntry[]>(
    creds,
    "GET",
    `/team/v1/runs/${encodeURIComponent(runId)}/messages?after=${after}`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function retryRunSourceContext(
  creds: AwbSessionCredentials,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/runs/${encodeURIComponent(runId)}/retry-source-context`, {}, refreshToken);
}

export async function fetchSpaceRuns(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: { status?: string; employeeId?: string; limit?: number; includeChats?: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<Array<Record<string, unknown>>> {
  const qs = new URLSearchParams();
  if (opts?.status) qs.set("status", opts.status);
  if (opts?.employeeId) qs.set("employee_id", opts.employeeId);
  if (opts?.includeChats) qs.set("include_chats", "true");
  qs.set("limit", String(opts?.limit ?? 100));
  const res = await teamRequest<Array<Record<string, unknown>>>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/runs?${qs.toString()}`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function fetchBlobMetadata(
  creds: AwbSessionCredentials,
  blobId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ blob_id: string; filename: string; content_type: string; size_bytes: number; image_width?: number | null; image_height?: number | null }> {
  return teamRequest(
    creds,
    "GET",
    `/team/v1/blobs/${encodeURIComponent(blobId)}/metadata`,
    undefined,
    refreshToken,
  );
}

/** Control Plane `blobs.py`: GET /team/v1/blobs/{id}, the file's bytes. */
export async function fetchTeamBlobBytes(
  creds: AwbSessionCredentials,
  blobId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const run = async (
    current: AwbSessionCredentials,
    allowRetry: boolean,
  ): Promise<{ bytes: Uint8Array; contentType: string }> => {
    const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
      const { url, extraHeaders } = buildCpFetchTarget(
        current.controlPlaneUrl,
        `/team/v1/blobs/${encodeURIComponent(blobId)}`,
      );
      const res = await serverFetch(url, {
        headers: { Authorization: `Bearer ${current.nodeAccessToken}`, ...extraHeaders },
        ...(signal ? { signal } : {}),
      });
      if (res.status === 401 && allowRetry && refreshToken) {
        return { unauthorized: true as const };
      }
      if (!res.ok) throw new Error(`Team HTTP ${res.status}`);
      return {
        unauthorized: false as const,
        bytes: new Uint8Array(await res.arrayBuffer()),
        contentType: res.headers.get("content-type") || "application/octet-stream",
      };
    });
    if (outcome.unauthorized) {
      return run(assertSameAuthAccount(current, await refreshToken!(current.nodeAccessToken)), false);
    }
    return { bytes: outcome.bytes, contentType: outcome.contentType };
  };
  return run(creds, true);
}

export async function fetchFeedbackUpdates(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<{ projectUrl: string; events: FeedbackUpdateEvent[] }> {
  const res = await teamRequest<{ projectUrl?: string; events?: FeedbackUpdateEvent[] }>(
    creds,
    "GET",
    "/team/v1/feedback-updates",
    undefined,
    refreshToken,
  );
  return {
    projectUrl: String(res?.projectUrl ?? ""),
    events: Array.isArray(res?.events) ? res.events : [],
  };
}

export async function markFeedbackUpdatesRead(
  creds: AwbSessionCredentials,
  ids: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) {
    await teamRequest(
      creds,
      "POST",
      "/team/v1/feedback-updates/read",
      { ids: ids.slice(i, i + 100) },
      refreshToken,
    );
  }
}

/** Of an issue or a comment; for whoever uploaded it and those who manage the space. */
export async function deleteTeamAttachment(creds: AwbSessionCredentials, attachmentId: string, refreshToken?: RefreshTokenFn): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/attachments/${encodeURIComponent(attachmentId)}`, undefined, refreshToken);
}
