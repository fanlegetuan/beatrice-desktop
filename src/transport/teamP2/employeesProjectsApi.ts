import { assertSameAuthAccount, buildCpFetchTarget } from "../controlPlane";
import { effectiveTeamTimezone } from "../../utils/teamTimezone";
import type { RefreshTokenFn } from "../nodeClient";
import { teamRequest } from "../team/core";
import type { SpaceUsageTotalsFields } from "../teamP1Client";
import type { AwbSessionCredentials } from "../types";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";

export interface EmployeeDraftSessionSummary {
  id: string;
  engine: "claude" | "codex";
  name: string;
  last_message: string;
  updated_at: string;
}

// --- Employees ---

export async function fetchEmployeeDetailById(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest(creds, "GET", `/team/v1/employees/${encodeURIComponent(employeeId)}`, undefined, refreshToken);
}

export async function deleteTeamEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; deleted: boolean }> {
  return teamRequest(creds, "DELETE", `/team/v1/employees/${encodeURIComponent(employeeId)}`, undefined, refreshToken);
}

export async function cancelEmployeeTasks(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ cancelled: number }> {
  return teamRequest(creds, "POST", `/team/v1/employees/${encodeURIComponent(employeeId)}/cancel-tasks`, {}, refreshToken);
}

export async function fetchEmployeeDiskUsage(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ bytes: number | null }> {
  return teamRequest(creds, "GET", `/team/v1/employees/${encodeURIComponent(employeeId)}/disk-usage`, undefined, refreshToken);
}

/** Fifty changes of an employee's settings, the newest first; `before` is the `next` of the page above. */
export async function fetchEmployeeRevisions(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
  before: string | null = null,
): Promise<{ rows: Array<Record<string, unknown>>; next: string | null }> {
  const res = await teamRequest<{ revisions?: Array<Record<string, unknown>>; has_more?: boolean; next_cursor?: string | null }>(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/revisions?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`,
    undefined,
    refreshToken,
  );
  return { rows: res?.revisions ?? [], next: (res?.has_more && res.next_cursor) || null };
}

export async function fetchEmployeeUsage(
  creds: AwbSessionCredentials,
  employeeId: string,
  days = 30,
  refreshToken?: RefreshTokenFn,
  tz?: string,
): Promise<{ totals?: SpaceUsageTotalsFields; daily?: Array<{ date: string; run_count: number }> }> {
  const viewerTz = tz?.trim() || effectiveTeamTimezone();
  const qs = new URLSearchParams({ days: String(days) });
  if (viewerTz) qs.set("tz", viewerTz);
  return teamRequest(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/usage?${qs.toString()}`,
    undefined,
    refreshToken,
  );
}

export async function transferEmployeeOwnership(
  creds: AwbSessionCredentials,
  employeeId: string,
  ownerId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/transfer`,
    { owner_id: ownerId },
    refreshToken,
  );
}

export async function ensureBeatriceEmployee(
  creds: AwbSessionCredentials,
  spaceId: string,
  body: { engine: "claude" | "codex"; language: "zh" | "en"; model?: string; effort?: string },
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown> & { created: boolean }> {
  const wireBody: Record<string, unknown> = { engine: body.engine, language: body.language };
  const cleanModel = body.model?.trim();
  if (cleanModel) {
    wireBody.model = cleanModel;
    wireBody.effort = body.effort ?? "";
  }
  return teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees/beatrice`,
    wireBody,
    refreshToken,
  );
}

export async function sendEmployeeDraftTurn(
  creds: AwbSessionCredentials,
  spaceId: string,
  body: {
    message: string;
    engine: "claude" | "codex";
    model: string;
    session_id?: string;
    draft?: Record<string, unknown>;
    turn_id?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ session_id: string; reply: string; patch: Record<string, unknown>; messages: Array<Record<string, unknown>> }> {
  return teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees/draft`,
    body,
    refreshToken,
  );
}

export async function cancelEmployeeDraftTurn(
  creds: AwbSessionCredentials,
  spaceId: string,
  turnId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ cancelled: boolean }> {
  return teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees/draft/cancel`,
    { turn_id: turnId },
    refreshToken,
  );
}

export async function listEmployeeDraftSessions(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeDraftSessionSummary[]> {
  const res = await teamRequest<EmployeeDraftSessionSummary[]>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees/draft-sessions`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function fetchEmployeeDraftSession(
  creds: AwbSessionCredentials,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; space_id: string; engine: "claude" | "codex"; messages: Array<Record<string, unknown>>; draft: Record<string, unknown> }> {
  return teamRequest(
    creds,
    "GET",
    `/team/v1/employee-draft-sessions/${encodeURIComponent(sessionId)}`,
    undefined,
    refreshToken,
  );
}

export async function saveEmployeeDraftSession(
  creds: AwbSessionCredentials,
  sessionId: string,
  draft: Record<string, unknown>,
  refreshToken?: RefreshTokenFn,
): Promise<{ saved: boolean }> {
  return teamRequest(
    creds,
    "PUT",
    `/team/v1/employee-draft-sessions/${encodeURIComponent(sessionId)}/draft`,
    { draft },
    refreshToken,
  );
}

export async function deleteEmployeeDraftSession(
  creds: AwbSessionCredentials,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ deleted: boolean }> {
  return teamRequest(
    creds,
    "DELETE",
    `/team/v1/employee-draft-sessions/${encodeURIComponent(sessionId)}`,
    undefined,
    refreshToken,
  );
}

// --- Goals & Projects ---

export async function patchTeamGoal(
  creds: AwbSessionCredentials,
  goalId: string,
  patch: {
    title?: string;
    description?: string;
    scope?: string;
    constraints?: string;
    done_when?: string;
    stop_if?: string;
    token_budget?: number | null;
    due_date?: string | null;
  },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "PATCH", `/team/v1/goals/${encodeURIComponent(goalId)}`, patch, refreshToken);
}

export async function patchTeamProject(
  creds: AwbSessionCredentials,
  projectId: string,
  patch: Record<string, unknown>,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown>> {
  return teamRequest(creds, "PATCH", `/team/v1/projects/${encodeURIComponent(projectId)}`, patch, refreshToken);
}

export async function deleteTeamProject(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/projects/${encodeURIComponent(projectId)}`, undefined, refreshToken);
}

export async function archiveTeamProject(
  creds: AwbSessionCredentials,
  projectId: string,
  archived: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<{ paused_autopilot_ids?: string[] }> {
  return teamRequest(
    creds,
    "PUT",
    `/team/v1/projects/${encodeURIComponent(projectId)}/archive`,
    { archived },
    refreshToken,
  );
}

export async function fetchProjectSubscription(
  creds: AwbSessionCredentials,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ subscribed: boolean }> {
  return teamRequest(
    creds,
    "GET",
    `/team/v1/projects/${encodeURIComponent(projectId)}/subscription`,
    undefined,
    refreshToken,
  );
}

export async function setProjectSubscription(
  creds: AwbSessionCredentials,
  projectId: string,
  subscribed: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<{ subscribed: boolean }> {
  return teamRequest(
    creds,
    "PUT",
    `/team/v1/projects/${encodeURIComponent(projectId)}/subscription`,
    { subscribed },
    refreshToken,
  );
}

export async function assignProjectWorkflow(
  creds: AwbSessionCredentials,
  projectId: string,
  body: { workflow_id: string | null; dry_run?: true; status_mapping?: Record<string, string> },
  refreshToken?: RefreshTokenFn,
): Promise<{ plan?: Record<string, unknown>; updated_issues?: number }> {
  return teamRequest(
    creds,
    "POST",
    `/team/v1/projects/${encodeURIComponent(projectId)}/workflow`,
    body,
    refreshToken,
  );
}

export async function fetchProjectResourceFileContent(
  creds: AwbSessionCredentials,
  resourceId: string,
  query: { path?: string; versionId?: string; kind?: "shared" | "git" | "ssh" | string },
  refreshToken?: RefreshTokenFn,
): Promise<string> {
  const qs = query.versionId
    ? `version_id=${encodeURIComponent(query.versionId)}`
    : `path=${encodeURIComponent(query.path ?? "")}`;
  // Match upstream `features/team/projects/model.ts:115-118`: shared -> `files`, git -> `git`, ssh -> `ssh`.
  const kindSeg = query.kind === "git" ? "git" : query.kind === "ssh" ? "ssh" : "files";
  const path = `/team/v1/project-resources/${encodeURIComponent(resourceId)}/${kindSeg}/content?${qs}`;
  const run = async (c: AwbSessionCredentials, allowRetry: boolean): Promise<string> => {
    const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
      const { url, extraHeaders } = buildCpFetchTarget(c.controlPlaneUrl, path);
      const res = await serverFetch(url, {
        headers: { Authorization: `Bearer ${c.nodeAccessToken}`, ...extraHeaders },
        ...(signal ? { signal } : {}),
      });
      if (res.status === 401 && allowRetry && refreshToken) {
        return { unauthorized: true as const };
      }
      if (!res.ok) throw new Error(`Download resource content failed: HTTP ${res.status}`);
      return { unauthorized: false as const, text: await res.text() };
    });
    if (outcome.unauthorized) {
      return run(assertSameAuthAccount(c, await refreshToken!(c.nodeAccessToken)), false);
    }
    return outcome.text;
  };
  return run(creds, true);
}

/** A file; with `folder`, all that is in a folder as a ZIP, which the server makes of a shared one and one in Git. */
export async function fetchProjectResourceFileBytes(
  creds: AwbSessionCredentials,
  resourceId: string,
  query: { path?: string; versionId?: string; kind?: "shared" | "git" | "ssh" | string; folder?: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const qs = query.versionId
    ? `version_id=${encodeURIComponent(query.versionId)}`
    : `path=${encodeURIComponent(query.path ?? "")}`;
  const kindSeg = query.kind === "git" ? "git" : query.kind === "ssh" ? "ssh" : "files";
  const path = `/team/v1/project-resources/${encodeURIComponent(resourceId)}/${kindSeg}/${query.folder ? "archive" : "content"}?${qs}`;
  const run = async (
    c: AwbSessionCredentials,
    allowRetry: boolean,
  ): Promise<{ bytes: Uint8Array; contentType: string }> => {
    const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
      const { url, extraHeaders } = buildCpFetchTarget(c.controlPlaneUrl, path);
      const res = await serverFetch(url, {
        headers: { Authorization: `Bearer ${c.nodeAccessToken}`, ...extraHeaders },
        ...(signal ? { signal } : {}),
      });
      if (res.status === 401 && allowRetry && refreshToken) {
        return { unauthorized: true as const };
      }
      if (!res.ok) throw new Error(`Download resource content failed: HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      return {
        unauthorized: false as const,
        bytes: new Uint8Array(buf),
        contentType: res.headers.get("content-type") || "application/octet-stream",
      };
    });
    if (outcome.unauthorized) {
      return run(assertSameAuthAccount(c, await refreshToken!(c.nodeAccessToken)), false);
    }
    return { bytes: outcome.bytes, contentType: outcome.contentType };
  };
  return run(creds, true);
}

export async function uploadProjectResourceFileContent(
  creds: AwbSessionCredentials,
  resourceId: string,
  relPath: string,
  bytes: Uint8Array,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const path = `/team/v1/project-resources/${encodeURIComponent(resourceId)}/files/content?path=${encodeURIComponent(relPath)}`;
  const run = async (c: AwbSessionCredentials, allowRetry: boolean): Promise<void> => {
    const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
      const { url, extraHeaders } = buildCpFetchTarget(c.controlPlaneUrl, path);
      const res = await serverFetch(url, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${c.nodeAccessToken}`,
          "Content-Type": "application/octet-stream",
          ...extraHeaders,
        },
        body: bytes as unknown as BodyInit,
        ...(signal ? { signal } : {}),
      });
      if (res.status === 401 && allowRetry && refreshToken) {
        return { unauthorized: true as const };
      }
      if (!res.ok) throw new Error(`Upload resource content failed: HTTP ${res.status}`);
      return { unauthorized: false as const };
    });
    if (outcome.unauthorized) {
      return run(assertSameAuthAccount(c, await refreshToken!(c.nodeAccessToken)), false);
    }
  };
  return run(creds, true);
}

export async function fetchProjectResourceGitSizes(
  creds: AwbSessionCredentials,
  resourceId: string,
  paths: string[],
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let i = 0; i < paths.length; i += 50) {
    const res = await teamRequest<{ sizes?: Record<string, number> }>(
      creds,
      "POST",
      `/team/v1/project-resources/${encodeURIComponent(resourceId)}/git/sizes`,
      { paths: paths.slice(i, i + 50) },
      refreshToken,
    );
    if (res?.sizes) Object.assign(out, res.sizes);
  }
  return out;
}

export async function fetchOwnerPrivateProjects(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ id: string; title: string; icon: string; member_ids: string[]; is_member: boolean }>> {
  const res = await teamRequest<Array<{ id: string; title: string; icon: string; member_ids: string[]; is_member: boolean }>>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/private-projects`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function joinOwnerPrivateProject(
  creds: AwbSessionCredentials,
  spaceId: string,
  projectId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/private-projects/${encodeURIComponent(projectId)}/join`,
    {},
    refreshToken,
  );
}

export async function browseProjectSshDirectories(
  creds: AwbSessionCredentials,
  spaceId: string,
  body:
    | { project_id?: string; resource_id?: string; path: string; source_host_id: string }
    | {
        project_id?: string;
        resource_id?: string;
        path: string;
        ref: { host: string; port: number; user: string; auth: "password" | "key" };
        secret?: string;
      },
  refreshToken?: RefreshTokenFn,
): Promise<{ path: string; entries: Array<{ name?: string; type?: string }> }> {
  const res = await teamRequest<{ path?: string; entries?: Array<{ name?: string; type?: string }> }>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/project-ssh-directories`,
    body,
    refreshToken,
  );
  return {
    path: String(res?.path ?? body.path),
    entries: Array.isArray(res?.entries) ? res.entries : [],
  };
}

/** `null` while the user has not changed anything. */
export function fetchProjectPreferences(creds: AwbSessionCredentials, spaceId: string, refreshToken?: RefreshTokenFn): Promise<Record<string, unknown> | null> {
  return teamRequest(creds, "GET", `/team/v1/spaces/${encodeURIComponent(spaceId)}/projects/preferences`, undefined, refreshToken);
}

export async function putProjectPreferences(creds: AwbSessionCredentials, spaceId: string, view: Record<string, unknown>, refreshToken?: RefreshTokenFn): Promise<void> {
  await teamRequest(creds, "PUT", `/team/v1/spaces/${encodeURIComponent(spaceId)}/projects/preferences`, view, refreshToken);
}
