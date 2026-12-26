/**
 * INPUT:  Control Plane credentials and Team issue/project-resource payloads
 * OUTPUT: P1 REST adapters for issue timeline/deliverables/blocked-on/duplicates/saved views and project cloud files/resources
 * POS:    `src/transport/teamP1IssuesFilesApi.ts` (re-exported by `teamP1Client.ts`)
 */
import type { RefreshTokenFn } from "./nodeClient";
import { teamRequest as rawTeamRequest } from "./teamClient";
import type { AwbSessionCredentials } from "./types";

function teamRequest<T>(
  creds: AwbSessionCredentials,
  path: string,
  opts?: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown },
  refreshToken?: RefreshTokenFn,
): Promise<T> {
  return rawTeamRequest<T>(creds, opts?.method ?? "GET", path, opts?.body, refreshToken);
}

// ---------------------------------------------------------------------------
// Item 10: Issue Timeline, Deliverables, Blocked-On, Duplicates, Saved Views
// ---------------------------------------------------------------------------

export interface IssueTimelineEntry {
  type: "activity" | "comment";
  id: string;
  actor_type?: string;
  actor_id?: string;
  action?: string;
  content?: string;
  author_type?: string;
  author_id?: string;
  comment_type?: string;
  thread_root_id?: string | null;
  deleted_at?: string | null;
  resolved_at?: string | null;
  reactions?: Array<{ emoji: string; count: number; reacted?: boolean }>;
  details?: Record<string, unknown>;
  created_at: string;
}

export interface IssueDeliverableFile {
  key: string;
  latest: {
    id: string;
    blob_id?: string;
    filename: string;
    content_type?: string;
    size_bytes?: number;
    comment_id?: string | null;
    created_at?: string;
    uploader_type?: string;
    uploader_id?: string;
  };
  versions: Array<{ id: string; created_at?: string }>;
  has_thumbnail: boolean;
}

export interface IssueUnblockPatch {
  status?: "blocked";
  unblock:
    | { owner_type: "member" | "employee"; owner_id: string; ask: string }
    | { issue_ids: string[] }
    | null;
  expected_revision: number;
}

export interface SavedIssueViewRecord {
  id: string;
  space_id: string;
  user_id?: string;
  name: string;
  shared: boolean;
  config: Record<string, unknown>;
  position: number;
  revision: number;
}

/** Builds verified Beatrice `PATCH /team/v1/issues/{id}` payload for Blocked-On dependencies or owner ask. */
export function buildBlockedOnPatchBody(input: {
  expectedRevision: number;
  mode: "actor" | "issues" | "clear";
  ownerType?: "member" | "employee";
  ownerId?: string;
  ask?: string;
  issueIds?: string[];
}): IssueUnblockPatch {
  if (input.mode === "clear") {
    return { unblock: null, expected_revision: input.expectedRevision };
  }
  if (input.mode === "issues") {
    const ids = (input.issueIds ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 50);
    return {
      status: "blocked",
      unblock: ids.length > 0 ? { issue_ids: ids } : null,
      expected_revision: input.expectedRevision,
    };
  }
  return {
    status: "blocked",
    unblock: {
      owner_type: input.ownerType ?? "member",
      owner_id: (input.ownerId ?? "").trim(),
      ask: (input.ask ?? "").trim(),
    },
    expected_revision: input.expectedRevision,
  };
}

export async function fetchIssueTimeline(
  creds: AwbSessionCredentials,
  issueId: string,
  cursor?: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ entries: IssueTimelineEntry[]; next_cursor: string | null }> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const data = await teamRequest<{ entries?: IssueTimelineEntry[]; next_cursor?: string | null }>(
    creds,
    `/team/v1/issues/${encodeURIComponent(issueId)}/timeline${qs}`,
    {},
    refreshToken,
  );
  return {
    entries: Array.isArray(data?.entries) ? data.entries : [],
    next_cursor: data?.next_cursor ?? null,
  };
}

export async function resolveCommentThread(
  creds: AwbSessionCredentials,
  commentId: string,
  reopen = false,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/comments/${encodeURIComponent(commentId)}/resolve`,
    { method: reopen ? "DELETE" : "POST", ...(reopen ? {} : { body: {} }) },
    refreshToken,
  );
}

export async function toggleCommentReaction(
  creds: AwbSessionCredentials,
  commentId: string,
  emoji: string,
  remove = false,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/comments/${encodeURIComponent(commentId)}/reactions`,
    { method: remove ? "DELETE" : "POST", body: { emoji } },
    refreshToken,
  );
}

export async function fetchIssueDeliverables(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<IssueDeliverableFile[]> {
  const data = await teamRequest<{ files?: IssueDeliverableFile[] }>(
    creds,
    `/team/v1/issues/${encodeURIComponent(issueId)}/deliverables`,
    {},
    refreshToken,
  );
  return Array.isArray(data?.files) ? data.files : [];
}

export async function patchIssueBlockedOn(
  creds: AwbSessionCredentials,
  issueId: string,
  body: IssueUnblockPatch,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/issues/${encodeURIComponent(issueId)}`,
    { method: "PATCH", body },
    refreshToken,
  );
}

export async function fetchIssueDuplicates(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{
  duplicate_of: { id: string; identifier: string; title: string } | null;
  duplicates: Array<{ id: string; identifier: string; title: string }>;
}> {
  const data = await teamRequest<{
    duplicate_of?: { id: string; identifier: string; title: string } | null;
    duplicates?: Array<{ id: string; identifier: string; title: string }>;
  }>(creds, `/team/v1/issues/${encodeURIComponent(issueId)}/duplicates`, {}, refreshToken);
  return {
    duplicate_of: data?.duplicate_of ?? null,
    duplicates: Array.isArray(data?.duplicates) ? data.duplicates : [],
  };
}

export async function markIssueDuplicate(
  creds: AwbSessionCredentials,
  issueId: string,
  duplicateOfIssueId: string | null,
  expectedRevision: number,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/issues/${encodeURIComponent(issueId)}`,
    {
      method: "PATCH",
      body: duplicateOfIssueId
        ? { duplicate_of_issue_id: duplicateOfIssueId, expected_revision: expectedRevision }
        : { status: "todo", expected_revision: expectedRevision },
    },
    refreshToken,
  );
}

export async function fetchSavedIssueViews(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SavedIssueViewRecord[]> {
  const data = await teamRequest<SavedIssueViewRecord[]>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issue-views`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function createSavedIssueView(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { name: string; shared: boolean; config: Record<string, unknown> },
  refreshToken?: RefreshTokenFn,
): Promise<SavedIssueViewRecord> {
  return teamRequest<SavedIssueViewRecord>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/issue-views`,
    { method: "POST", body: payload },
    refreshToken,
  );
}

export async function updateSavedIssueView(
  creds: AwbSessionCredentials,
  viewId: string,
  payload: {
    name?: string;
    shared?: boolean;
    config?: Record<string, unknown>;
    position?: number;
    expected_revision: number;
  },
  refreshToken?: RefreshTokenFn,
): Promise<SavedIssueViewRecord> {
  return teamRequest<SavedIssueViewRecord>(
    creds,
    `/team/v1/issue-views/${encodeURIComponent(viewId)}`,
    { method: "PATCH", body: payload },
    refreshToken,
  );
}

export async function deleteSavedIssueView(
  creds: AwbSessionCredentials,
  viewId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/issue-views/${encodeURIComponent(viewId)}`,
    { method: "DELETE" },
    refreshToken,
  );
}

// ---------------------------------------------------------------------------
// Item 11: Team Project Cloud Files & Resources (Strictly NO SVN per ADR-0039)
// ---------------------------------------------------------------------------

export interface TeamProjectResource {
  id: string;
  project_id: string;
  position: number;
  kind: "awb" | "ssh";
  ref: Record<string, unknown>;
  label?: string;
  has_secret?: boolean;
}

export interface ProjectCloudFileEntry {
  path: string;
  name: string;
  kind: "file" | "dir";
  size_bytes?: number;
  blob_oid?: string;
  item_count?: number;
  conflict_of?: string;
  updated_by_type?: string;
  updated_by_id?: string;
  issue_id?: string | null;
  updated_at?: string;
}

export interface ProjectFileVersionItem {
  id: string;
  path: string;
  action: string;
  size_bytes?: number;
  created_at: string;
  deleted_at?: string;
}

export async function fetchProjectResources(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamProjectResource[]> {
  const data = await teamRequest<TeamProjectResource[]>(
    creds,
    `/team/v1/projects/${encodeURIComponent(projectId)}/resources`,
    {},
    refreshToken,
  );
  // ADR-0039 red line: filter out any legacy read-only non-awb/ssh entries defensively.
  return (Array.isArray(data) ? data : []).filter((r) => r.kind === "awb" || r.kind === "ssh");
}

export async function createProjectResource(
  creds: AwbSessionCredentials,
  projectId: string,
  payload:
    | {
        kind: "awb";
        ref: { source: "shared" | "git" | "new"; git_url?: string; ref?: string; name?: string; blob_id?: string };
        label?: string;
      }
    | {
        kind: "ssh";
        ref: { host?: string; port?: number; user?: string; auth?: "key" | "password"; dir?: string };
        source_host_id?: string;
        secret?: string;
        label?: string;
      },
  refreshToken?: RefreshTokenFn,
): Promise<TeamProjectResource> {
  return teamRequest<TeamProjectResource>(
    creds,
    `/team/v1/projects/${encodeURIComponent(projectId)}/resources`,
    { method: "POST", body: payload },
    refreshToken,
  );
}

export async function updateProjectResource(
  creds: AwbSessionCredentials,
  resourceId: string,
  payload: {
    ref?: Record<string, unknown>;
    label?: string;
    position?: number;
    secret?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamProjectResource> {
  return teamRequest<TeamProjectResource>(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}`,
    { method: "PATCH", body: payload },
    refreshToken,
  );
}

export async function deleteProjectResource(
  creds: AwbSessionCredentials,
  resourceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}`,
    { method: "DELETE" },
    refreshToken,
  );
}

export async function listProjectResourceFiles(
  creds: AwbSessionCredentials,
  resourceId: string,
  sourceKind: "shared" | "git" | "ssh",
  relPath = "",
  refreshToken?: RefreshTokenFn,
): Promise<ProjectCloudFileEntry[]> {
  const seg = sourceKind === "git" ? "git/tree" : sourceKind === "ssh" ? "ssh/tree" : "files";
  // Control Plane `/ssh/tree` requires `path` query param (omitting returns HTTP 422); always send `?path=`.
  const qs = `?path=${encodeURIComponent(relPath)}`;
  const data = await teamRequest<{ entries?: ProjectCloudFileEntry[] }>(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/${seg}${qs}`,
    {},
    refreshToken,
  );
  return Array.isArray(data?.entries) ? data.entries : [];
}

export async function createProjectResourceFolder(
  creds: AwbSessionCredentials,
  resourceId: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/folders`,
    { method: "POST", body: { path } },
    refreshToken,
  );
}

export async function moveProjectResourceFile(
  creds: AwbSessionCredentials,
  resourceId: string,
  from: string,
  to: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/move`,
    { method: "POST", body: { from, to } },
    refreshToken,
  );
}

export async function deleteProjectResourceFile(
  creds: AwbSessionCredentials,
  resourceId: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files?path=${encodeURIComponent(path)}`,
    { method: "DELETE" },
    refreshToken,
  );
}

export async function fetchProjectFileHistory(
  creds: AwbSessionCredentials,
  resourceId: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<ProjectFileVersionItem[]> {
  const data = await teamRequest<ProjectFileVersionItem[]>(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/history?path=${encodeURIComponent(path)}`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function fetchProjectDeletedFiles(
  creds: AwbSessionCredentials,
  resourceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ProjectFileVersionItem[]> {
  const data = await teamRequest<ProjectFileVersionItem[]>(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/deleted`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function restoreProjectFileVersion(
  creds: AwbSessionCredentials,
  resourceId: string,
  versionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/restore`,
    { method: "POST", body: { version_id: versionId } },
    refreshToken,
  );
}
