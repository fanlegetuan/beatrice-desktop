/**
 * INPUT:  Control Plane credentials, space settings/onboarding payloads, and employee workspace/skills/usage parameters
 * OUTPUT: P1 REST adapters for space settings (wakeups, properties, notifications, VCS, me/onboarding/share links) and employee skills/workspace/usage overview
 * POS:    `src/transport/teamP1SettingsUsageApi.ts` (re-exported by `teamP1Client.ts`)
 */
import { reportSilentError } from "../utils/diagnostics";
import { effectiveTeamTimezone } from "../utils/teamTimezone";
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
// Item 12: Remaining Space Settings Tabs & Guest / Share-Link Onboarding
// ---------------------------------------------------------------------------

export interface SpaceCustomProperty {
  id: string;
  name: string;
  description?: string;
  type:
    | "text"
    | "number"
    | "select"
    | "multi_select"
    | "date"
    | "checkbox"
    | "url"
    | "actor"
    | "multi_actor"
    | "multi_text"
    | "multi_url";
  archived?: boolean;
  archived_at?: string | null;
  config?: { options?: Array<{ id?: string; name: string; color?: string }> };
}

export interface SpaceVcsConnection {
  id: string;
  instance_url: string;
  account_login?: string;
  repo_namespace?: string;
  webhook_url?: string;
  webhook_secret?: string;
}

export interface SpaceWakeupChildDoneConfig {
  builtin_instruction: string;
  /** Number of in-progress issues currently overriding the space default wakeup instruction. */
  customized: number;
  instruction_max_bytes: number;
}

export async function fetchSpaceSystemWakeupConfig(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SpaceWakeupChildDoneConfig> {
  const data = await teamRequest<Partial<SpaceWakeupChildDoneConfig>>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/system-wakeups/child_done`,
    {},
    refreshToken,
  );
  return {
    builtin_instruction: String(data?.builtin_instruction ?? "Notify parent issue when all child issues complete."),
    customized: typeof data?.customized === "number" ? data.customized : Number(data?.customized ?? 0) || 0,
    instruction_max_bytes: typeof data?.instruction_max_bytes === "number" ? data.instruction_max_bytes : 4000,
  };
}

export async function saveSpaceSystemWakeupConfig(
  creds: AwbSessionCredentials,
  spaceId: string,
  enabled: boolean | undefined,
  customInstruction: string | null | undefined,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const settings: Record<string, unknown> = {};
  if (enabled !== undefined) settings.system_wakeup_child_done = enabled ? null : false;
  if (customInstruction !== undefined) {
    settings.system_wakeup_child_done_instruction = customInstruction?.trim() || null;
  }
  await teamRequest(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}`,
    { method: "PATCH", body: { settings } },
    refreshToken,
  );
}

export async function fetchSpaceProperties(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SpaceCustomProperty[]> {
  const data = await teamRequest<Array<SpaceCustomProperty & { archived_at?: string | null }>>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/properties?include_archived=true`,
    {},
    refreshToken,
  );
  if (!Array.isArray(data)) return [];
  return data.map((p) => ({
    ...p,
    archived: Boolean(p.archived_at ?? p.archived),
  }));
}

export async function createSpaceProperty(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    description?: string;
    type: SpaceCustomProperty["type"];
    config?: SpaceCustomProperty["config"];
  },
  refreshToken?: RefreshTokenFn,
): Promise<SpaceCustomProperty> {
  return teamRequest<SpaceCustomProperty>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/properties`,
    { method: "POST", body: payload },
    refreshToken,
  );
}

export async function archiveSpaceProperty(
  creds: AwbSessionCredentials,
  propertyId: string,
  archived: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/properties/${encodeURIComponent(propertyId)}`,
    { method: "PATCH", body: { archived } },
    refreshToken,
  );
}

export async function deleteSpaceProperty(
  creds: AwbSessionCredentials,
  propertyId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/properties/${encodeURIComponent(propertyId)}`,
    { method: "DELETE" },
    refreshToken,
  );
}

export async function fetchSpaceNotificationPrefs(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, "all" | "muted" | "key_updates">> {
  const data = await teamRequest<{ preferences?: Record<string, "all" | "muted" | "key_updates"> }>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/notification-preferences`,
    {},
    refreshToken,
  );
  return data?.preferences ?? {};
}

export async function saveSpaceNotificationPrefs(
  creds: AwbSessionCredentials,
  spaceId: string,
  preferences: Record<string, "all" | "muted" | "key_updates">,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/notification-preferences`,
    { method: "PUT", body: { preferences } },
    refreshToken,
  );
}

export async function fetchSpaceVcsConnections(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SpaceVcsConnection[]> {
  const data = await teamRequest<SpaceVcsConnection[]>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/vcs/connections`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function createSpaceVcsConnection(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { instance_url: string; access_token: string },
  refreshToken?: RefreshTokenFn,
): Promise<SpaceVcsConnection> {
  return teamRequest<SpaceVcsConnection>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/vcs/connections`,
    { method: "POST", body: payload },
    refreshToken,
  );
}

export async function deleteSpaceVcsConnection(
  creds: AwbSessionCredentials,
  connId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/vcs/connections/${encodeURIComponent(connId)}`,
    { method: "DELETE" },
    refreshToken,
  );
}

export interface TeamMeSettings {
  id: string;
  username?: string;
  display_name?: string;
  profile_description?: string;
  timezone?: string;
  onboarded_at?: string | null;
  solo_team_tools?: boolean;
  solo_quota_auto_resume?: boolean;
  team_quota_auto_retry?: boolean;
}

export async function fetchTeamMeSettings(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<TeamMeSettings> {
  return teamRequest<TeamMeSettings>(creds, "/team/v1/me", { method: "GET" }, refreshToken);
}

export async function patchTeamMeSettings(
  creds: AwbSessionCredentials,
  patch: {
    solo_team_tools?: boolean;
    solo_quota_auto_resume?: boolean;
    team_quota_auto_retry?: boolean;
    profile_description?: string;
    timezone?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamMeSettings | undefined> {
  return teamRequest<TeamMeSettings | undefined>(
    creds,
    "/team/v1/me",
    { method: "PATCH", body: patch },
    refreshToken,
  );
}

export async function previewShareLinkJoin(
  creds: AwbSessionCredentials,
  code: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ space_name: string; role: string; creator_name?: string; already_member?: boolean; space_id?: string }> {
  return teamRequest(creds, `/team/v1/share-links/${encodeURIComponent(code)}`, {}, refreshToken);
}

export async function acceptShareLinkJoin(
  creds: AwbSessionCredentials,
  code: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ space?: { id: string; name: string } }> {
  return teamRequest(creds, "/team/v1/share-links/join", { method: "POST", body: { code } }, refreshToken);
}

export async function updateSpaceGuestProjects(
  creds: AwbSessionCredentials,
  spaceId: string,
  userId: string,
  projectIds: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/guests/${encodeURIComponent(userId)}`,
    { method: "PUT", body: { project_ids: projectIds.slice(0, 100) } },
    refreshToken,
  );
}

export async function completeTeamOnboarding(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "/team/v1/me/onboarding/complete", { method: "POST", body: {} }, refreshToken);
}

// ---------------------------------------------------------------------------
// Item 13: Employee Workspace Access, Skills Binding, Usage Overview & Errors
// ---------------------------------------------------------------------------

export interface EmployeeWorkspaceAccessTicket {
  node: { id: string; url: string };
  token: string;
  workspaces: Array<{
    name: string;
    kind: "issue" | "goal" | "project" | "other";
    title: string | null;
    identifier: string | null;
    running: boolean;
    last_run_at: string | null;
    /** When the node is expected to remove it; `null` when it stays. */
    cleanup_at: string | null;
    ssh: { host: string; dir: string } | null;
    /** Whether it has a folder on the server. */
    scratch: boolean;
  }>;
  ssh_hosts: Array<{ id: string; user: string; host: string }>;
  /** Where the run that was named worked. */
  focus: { workspace: string; path: string } | null;
}

export interface EmployeeBoundSkill {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  origin?: { type?: string; source_url?: string; source_path?: string; ref?: string } | string | null;
}

export interface EmployeeLocalSkill {
  name: string;
  description?: string;
  provider?: string;
  path?: string;
  disabled: boolean;
}

export interface SpaceUsageTotalsFields {
  run_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  cost_usd?: number;
  total_seconds?: number;
  duration_count?: number;
  failed_count?: number;
  cancelled_count?: number;
  issue_count?: number;
}

export interface SpaceUsageOverviewPayload {
  daily: Array<SpaceUsageTotalsFields & { date: string }>;
  by_employee: Array<SpaceUsageTotalsFields & { employee_id: string; name: string; archived?: boolean }>;
  by_squad?: Array<
    SpaceUsageTotalsFields & {
      squad_id: string;
      members?: Array<SpaceUsageTotalsFields & { employee_id: string }>;
    }
  >;
  failures_daily: Array<{ date: string; status: string; failure_reason: string; run_count: number }>;
  failures_by_employee: Array<{
    employee_id: string;
    name: string;
    status: string;
    failure_reason: string;
    run_count: number;
  }>;
  failed_runs: {
    runs: Array<{
      id: string;
      employee_id?: string;
      employee_name?: string | null;
      status: string;
      reason: string;
      error?: string | null;
      issue_id?: string | null;
      issue_identifier: string | null;
      issue_title: string | null;
      issue_deleted?: boolean;
      chat_id?: string | null;
      chat_title?: string | null;
      completed_at?: string | null;
      created_at?: string;
    }>;
    hidden: Array<{ employee_id: string; reason: string; cause: string; run_count: number }>;
  };
}

export async function requestEmployeeWorkspaceAccess(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
  runId: string | null = null,
): Promise<EmployeeWorkspaceAccessTicket> {
  return teamRequest<EmployeeWorkspaceAccessTicket>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/workspace-access`,
    { method: "POST", body: runId ? { run_id: runId } : {} },
    refreshToken,
  );
}

export async function auditEmployeeWorkspaceEvent(
  creds: AwbSessionCredentials,
  employeeId: string,
  payload: { action: "dir" | "terminal"; workspace?: string; ssh?: { host: string; dir: string } },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/workspace-events`,
    { method: "POST", body: payload },
    refreshToken,
  ).catch((err) => reportSilentError("transport.teamP1Client", err));
}

export async function fetchEmployeeBoundSkills(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeBoundSkill[]> {
  const data = await teamRequest<EmployeeBoundSkill[]>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/skills`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function fetchEmployeeLocalSkills(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeLocalSkill[]> {
  const data = await teamRequest<EmployeeLocalSkill[]>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/local-skills`,
    {},
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function bindEmployeeSkills(
  creds: AwbSessionCredentials,
  employeeId: string,
  skillIds: string[],
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeBoundSkill[]> {
  const data = await teamRequest<EmployeeBoundSkill[]>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/skills/add`,
    { method: "POST", body: { skill_ids: skillIds } },
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function setEmployeeBoundSkillEnabled(
  creds: AwbSessionCredentials,
  employeeId: string,
  skillId: string,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeBoundSkill[]> {
  const data = await teamRequest<EmployeeBoundSkill[]>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/skills/${encodeURIComponent(skillId)}/enabled`,
    { method: "PUT", body: { enabled } },
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function unbindEmployeeSkill(
  creds: AwbSessionCredentials,
  employeeId: string,
  skillId: string,
  refreshToken?: RefreshTokenFn,
): Promise<EmployeeBoundSkill[]> {
  const data = await teamRequest<EmployeeBoundSkill[]>(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/skills/${encodeURIComponent(skillId)}`,
    { method: "DELETE" },
    refreshToken,
  );
  return Array.isArray(data) ? data : [];
}

export async function setEmployeeLocalSkillEnabled(
  creds: AwbSessionCredentials,
  employeeId: string,
  name: string,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    `/team/v1/employees/${encodeURIComponent(employeeId)}/runtime-skills/enabled`,
    { method: "PUT", body: { name, enabled } },
    refreshToken,
  );
}

export async function fetchSpaceUsageOverview(
  creds: AwbSessionCredentials,
  spaceId: string,
  days = 30,
  tz?: string,
  refreshToken?: RefreshTokenFn,
  projectId?: string,
): Promise<SpaceUsageOverviewPayload> {
  const viewerTz = tz?.trim() || effectiveTeamTimezone();
  const params = new URLSearchParams({ days: String(days), tz: viewerTz });
  if (projectId?.trim()) params.set("project_id", projectId.trim());
  const data = await teamRequest<Partial<SpaceUsageOverviewPayload>>(
    creds,
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/usage/overview?${params.toString()}`,
    {},
    refreshToken,
  );
  return {
    daily: Array.isArray(data?.daily) ? data.daily : [],
    by_employee: Array.isArray(data?.by_employee) ? data.by_employee : [],
    by_squad: Array.isArray(data?.by_squad) ? data.by_squad : [],
    failures_daily: Array.isArray(data?.failures_daily) ? data.failures_daily : [],
    failures_by_employee: Array.isArray(data?.failures_by_employee) ? data.failures_by_employee : [],
    failed_runs: {
      runs: Array.isArray(data?.failed_runs?.runs) ? data.failed_runs.runs : [],
      hidden: Array.isArray(data?.failed_runs?.hidden) ? data.failed_runs.hidden : [],
    },
  };
}
