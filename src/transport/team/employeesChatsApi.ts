import type { RefreshTokenFn } from "../nodeClient";
import type {
  AgentEngine,
  AwbSessionCredentials,
  SshHostItem,
  TeamChatMessage,
  TeamChatSession,
  TeamEmployeeDetail,
  TeamMcpServerItem,
} from "../types";
import { extractList, fromTeamEmployeeWireEngine, teamRequest, toTeamEmployeeWireEngine } from "./core";

export function parseEmployeeDetail(e: Record<string, unknown>): TeamEmployeeDetail {
  const startersRaw = Array.isArray(e.starters) ? e.starters : [];
  const starters = startersRaw
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .map((s) => ({ label: String(s.label ?? "").trim(), prompt: String(s.prompt ?? "").trim() }))
    .filter((s) => s.label && s.prompt);
  const accessMembers = Array.isArray(e.access_members)
    ? e.access_members.map((m) => String(m)).filter(Boolean)
    : undefined;
  return {
    id: String(e.id ?? ""),
    name: String(e.name ?? ""),
    display_name: String(e.display_name ?? e.name ?? ""),
    avatar: typeof e.avatar === "string" ? e.avatar : null,
    engine: fromTeamEmployeeWireEngine(e.engine),
    model: String(e.model ?? ""),
    role: String(e.role ?? e.description ?? "employee"),
    status: e.archived_at ? "archived" : ((e.status as TeamEmployeeDetail["status"]) ?? "online"),
    number: typeof e.number === "number" ? e.number : undefined,
    owner_id: typeof e.owner_id === "string" ? e.owner_id : undefined,
    owner_name: typeof e.owner_name === "string" ? e.owner_name : undefined,
    is_owner: typeof e.is_owner === "boolean" ? e.is_owner : undefined,
    can_manage: typeof e.can_manage === "boolean" ? e.can_manage : undefined,
    can_invoke: typeof e.can_invoke === "boolean" ? e.can_invoke : undefined,
    is_space_admin: typeof e.is_space_admin === "boolean" ? e.is_space_admin : undefined,
    description: e.description ? String(e.description) : "",
    instructions: e.instructions ? String(e.instructions) : "",
    effort: e.effort ? String(e.effort) : "",
    access: (e.access as TeamEmployeeDetail["access"]) ?? "space",
    access_members: accessMembers,
    max_concurrent: typeof e.max_concurrent === "number" ? e.max_concurrent : 6,
    memory_enabled: typeof e.memory_enabled === "boolean" ? e.memory_enabled : true,
    ssh_enabled: typeof e.ssh_enabled === "boolean" ? e.ssh_enabled : true,
    docs_enabled: typeof e.docs_enabled === "boolean" ? e.docs_enabled : true,
    host_enabled: typeof e.host_enabled === "boolean" ? e.host_enabled : false,
    allow_manage_employees: typeof e.allow_manage_employees === "boolean" ? e.allow_manage_employees : false,
    system_key: e.system_key === "beatrice" ? "beatrice" : null,
    starters,
    skills: Array.isArray(e.skills)
      ? e.skills
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
          .map((s) => ({ id: String(s.id ?? ""), name: String(s.name ?? ""), enabled: s.enabled !== false }))
      : undefined,
    mcp_config: e.mcp_config && typeof e.mcp_config === "object" ? (e.mcp_config as Record<string, unknown>) : null,
    mcp_config_redacted: e.mcp_config_redacted === true,
    archived_at: e.archived_at ? String(e.archived_at) : null,
    created_at: typeof e.created_at === "string" ? e.created_at : undefined,
    updated_at: typeof e.updated_at === "string" ? e.updated_at : undefined,
  };
}

function parseChatSession(c: Record<string, unknown>, fallbackEmployeeId = ""): TeamChatSession {
  const status: "active" | "archived" = c.status === "archived" || c.archived === true ? "archived" : "active";
  const lastRaw = c.last_message && typeof c.last_message === "object"
    ? (c.last_message as Record<string, unknown>)
    : null;
  const unreadCount = Number(c.unread_count ?? 0);
  return {
    id: String(c.id ?? ""),
    employee_id: String(c.employee_id ?? fallbackEmployeeId),
    employee_name: String(c.employee_name ?? "Employee"),
    employee_archived: Boolean(c.employee_archived),
    can_invoke: typeof c.can_invoke === "boolean" ? c.can_invoke : true,
    title: String(c.title ?? c.employee_name ?? ""),
    project_id: typeof c.project_id === "string" ? c.project_id : null,
    issue_id: typeof c.issue_id === "string" ? c.issue_id : null,
    status,
    archived: status === "archived",
    pinned: Boolean(c.pinned),
    pinned_at: typeof c.pinned_at === "string" ? c.pinned_at : null,
    unread_count: unreadCount,
    has_unread: typeof c.has_unread === "boolean" ? c.has_unread : unreadCount > 0,
    last_message: lastRaw
      ? {
          role: String(lastRaw.role ?? "assistant"),
          content: String(lastRaw.content ?? ""),
          failure_reason: typeof lastRaw.failure_reason === "string" ? lastRaw.failure_reason : null,
          created_at: typeof lastRaw.created_at === "string" ? lastRaw.created_at : undefined,
        }
      : null,
    created_at: typeof c.created_at === "string" ? c.created_at : undefined,
    updated_at: String(c.updated_at ?? ""),
  };
}

export async function fetchSpaceEmployees(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeDetail[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees?include_archived=true`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "employees").map(parseEmployeeDetail);
}

/**
 * Upstream `employees/types.ts:236-240`: POST /team/v1/spaces/{spaceId}/employees/beatrice
 * Enables built-in Amadeus assistant on demand with wire engine `"claude" | "codex"` and language `"zh" | "en"`.
 */
export async function enableTeamBeatriceEmployee(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts: { engine: "claude" | "codex"; language: "zh" | "en" },
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeDetail> {
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees/beatrice`,
    { engine: opts.engine, language: opts.language },
    refreshToken,
  );
  return parseEmployeeDetail(raw ?? {});
}

export interface TeamEmployeePatchInput {
  name?: string;
  description?: string;
  instructions?: string;
  engine?: AgentEngine;
  model?: string;
  effort?: string;
  access?: "private" | "space" | "members";
  access_members?: string[];
  max_concurrent?: number;
  memory_enabled?: boolean;
  ssh_enabled?: boolean;
  docs_enabled?: boolean;
  host_enabled?: boolean;
  allow_manage_employees?: boolean;
  avatar?: string;
  starters?: Array<{ label: string; prompt: string }>;
  mcp_config?: Record<string, unknown>;
}

/** Upstream `employees/types.ts:243`: PATCH /team/v1/employees/{id} with wire engine (`"claude" | "codex"`). */
export async function patchTeamEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  patch: TeamEmployeePatchInput,
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeDetail> {
  const wireBody: Record<string, unknown> = {};
  if (patch.name !== undefined) wireBody.name = patch.name.trim();
  if (patch.description !== undefined) wireBody.description = patch.description.trim();
  if (patch.instructions !== undefined) wireBody.instructions = patch.instructions;
  if (patch.engine !== undefined) wireBody.engine = toTeamEmployeeWireEngine(patch.engine);
  if (patch.model !== undefined) wireBody.model = patch.model.trim();
  if (patch.effort !== undefined) wireBody.effort = patch.effort;
  if (patch.access !== undefined) {
    wireBody.access = patch.access;
    wireBody.access_members = patch.access === "members" ? (patch.access_members ?? []) : [];
  } else if (patch.access_members !== undefined) {
    wireBody.access_members = patch.access_members;
  }
  if (patch.max_concurrent !== undefined) wireBody.max_concurrent = patch.max_concurrent;
  if (patch.memory_enabled !== undefined) wireBody.memory_enabled = patch.memory_enabled;
  if (patch.ssh_enabled !== undefined) wireBody.ssh_enabled = patch.ssh_enabled;
  if (patch.docs_enabled !== undefined) wireBody.docs_enabled = patch.docs_enabled;
  if (patch.host_enabled !== undefined) wireBody.host_enabled = patch.host_enabled;
  if (patch.allow_manage_employees !== undefined) {
    wireBody.allow_manage_employees = patch.allow_manage_employees;
  }
  if (patch.avatar !== undefined) {
    wireBody.avatar = patch.avatar;
  }
  if (patch.mcp_config !== undefined) wireBody.mcp_config = patch.mcp_config;
  if (patch.starters !== undefined) {
    wireBody.starters = patch.starters
      .map((s) => ({ label: s.label.trim(), prompt: s.prompt.trim() }))
      .filter((s) => s.label && s.prompt);
  }
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/employees/${encodeURIComponent(employeeId)}`,
      wireBody,
      refreshToken,
    )) ?? {};
  return parseEmployeeDetail({ ...raw, id: raw.id ?? employeeId });
}

export async function fetchTeamChats(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  status: "active" | "archived" | "all" = "active",
): Promise<TeamChatSession[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/chats?status=${encodeURIComponent(status)}`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "chats").map((c) => parseChatSession(c));
}

export async function createTeamChat(
  creds: AwbSessionCredentials,
  spaceId: string,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
  projectId?: string | null,
): Promise<TeamChatSession> {
  const body: Record<string, unknown> = { employee_id: employeeId };
  if (projectId !== undefined) body.project_id = projectId;
  const c =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/chats`,
      body,
      refreshToken,
    )) ?? {};
  const parsed = parseChatSession(c, employeeId);
  return {
    ...parsed,
    id: parsed.id || `chat-${Date.now()}`,
    title: parsed.title || "New Chat",
    updated_at: parsed.updated_at || new Date().toISOString(),
  };
}

/** Upstream `chat/model.ts:131-132`: PATCH /team/v1/chats/{id} with `{ title }`. */
export async function renameTeamChat(
  creds: AwbSessionCredentials,
  chatId: string,
  title: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChatSession> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/chats/${encodeURIComponent(chatId)}`,
      { title: title.trim() },
      refreshToken,
    )) ?? {};
  return parseChatSession({ ...raw, id: raw.id ?? chatId, title: raw.title ?? title.trim() });
}

/** Upstream `chat/model.ts:131-132`: PATCH /team/v1/chats/{id} with `{ project_id }`. */
export async function updateTeamChatProject(
  creds: AwbSessionCredentials,
  chatId: string,
  projectId: string | null,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChatSession> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/chats/${encodeURIComponent(chatId)}`,
      { project_id: projectId },
      refreshToken,
    )) ?? {};
  return parseChatSession({ ...raw, id: raw.id ?? chatId, project_id: raw.project_id ?? projectId });
}

export interface TeamChatMessagesPage {
  messages: TeamChatMessage[];
  has_more: boolean;
  next_cursor: string | null;
}

function parseTeamChatMessageRow(chatId: string, m: Record<string, unknown>): TeamChatMessage {
  return {
    id: String(m.id ?? ""),
    chat_id: chatId,
    role: m.role === "user" ? "user" : "assistant",
    author_name: String(m.author_name ?? (m.role === "user" ? "Operator" : "Employee")),
    content: String(m.content ?? ""),
    run_id: typeof m.run_id === "string" ? m.run_id : null,
    wakeup_id: typeof m.wakeup_id === "string" ? m.wakeup_id : null,
    file_snapshot: typeof m.file_snapshot === "string" ? m.file_snapshot : null,
    file_snapshot_end: typeof m.file_snapshot_end === "string" ? m.file_snapshot_end : null,
    native_output: typeof m.native_output === "boolean" ? m.native_output : undefined,
    failure_reason: typeof m.failure_reason === "string" ? m.failure_reason : null,
    failure_dismissed: Boolean(m.failure_dismissed),
    elapsed_ms: typeof m.elapsed_ms === "number" ? m.elapsed_ms : null,
    quick_actions: Array.isArray(m.quick_actions)
      ? m.quick_actions
          .filter((qa): qa is Record<string, unknown> => Boolean(qa && typeof qa === "object"))
          .map((qa) => ({
            label: String(qa.label ?? qa.prompt ?? ""),
            prompt: String(qa.prompt ?? qa.label ?? ""),
            primary: Boolean(qa.primary),
          }))
          .filter((qa) => qa.prompt)
      : undefined,
    attachments: Array.isArray(m.attachments)
      ? (m.attachments as Array<Record<string, unknown>>)
          .filter((a) => a && typeof a === "object")
          .map((a) => ({
            id: String(a.id ?? ""),
            blob_id: a.blob_id ? String(a.blob_id) : undefined,
            filename: String(a.filename ?? "attachment"),
            content_type: a.content_type ? String(a.content_type) : undefined,
            size_bytes: typeof a.size_bytes === "number" ? a.size_bytes : undefined,
          }))
      : undefined,
    created_at: String(m.created_at ?? ""),
  };
}

/** Upstream `chat/model.ts:136-137`: GET /team/v1/chats/{id}/messages?before=...&limit=50 with cursor pagination. */
export async function fetchTeamChatMessagesPage(
  creds: AwbSessionCredentials,
  chatId: string,
  opts?: { before?: string; limit?: number },
  refreshToken?: RefreshTokenFn,
): Promise<TeamChatMessagesPage> {
  const params: string[] = [];
  if (opts?.before) params.push(`before=${encodeURIComponent(opts.before)}`);
  params.push(`limit=${opts?.limit ?? 50}`);
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/messages?${params.join("&")}`,
    undefined,
    refreshToken,
  );
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const messages = extractList<Record<string, unknown>>(raw, "messages").map((m) =>
    parseTeamChatMessageRow(chatId, m),
  );
  const nextCursor =
    typeof rec.next_cursor === "string" && rec.next_cursor.trim() ? rec.next_cursor.trim() : null;
  return {
    messages,
    has_more: Boolean(rec.has_more && nextCursor),
    next_cursor: nextCursor,
  };
}

/** Upstream `chat/model.ts:138-145`: POST /team/v1/chats/{id}/messages with attachment_ids, locale, request_id, steer. */
export async function sendTeamChatMessage(
  creds: AwbSessionCredentials,
  chatId: string,
  content: string,
  refreshToken?: RefreshTokenFn,
  opts?: {
    attachmentIds?: string[];
    locale?: string;
    requestId?: string;
    steer?: boolean;
  },
): Promise<{ run_id?: string; queued?: boolean; steered?: boolean }> {
  const wireBody: Record<string, unknown> = {
    content,
    attachment_ids: opts?.attachmentIds ?? [],
    locale: opts?.locale ?? "zh-CN",
    request_id: opts?.requestId ?? `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    steer: opts?.steer ?? true,
  };
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/messages`,
    wireBody,
    refreshToken,
  );
  return {
    run_id: typeof raw?.run_id === "string" ? raw.run_id : undefined,
    queued: typeof raw?.queued === "boolean" ? raw.queued : undefined,
    steered: typeof raw?.steered === "boolean" ? raw.steered : undefined,
  };
}

export async function createSpaceEmployee(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    engine: AgentEngine;
    model: string;
    description?: string;
    instructions?: string;
    effort?: string;
    access?: "private" | "space" | "members";
    access_members?: string[];
    max_concurrent?: number;
    memory_enabled?: boolean;
    ssh_enabled?: boolean;
    docs_enabled?: boolean;
    host_enabled?: boolean;
    avatar?: string;
    starters?: Array<{ label: string; prompt: string }>;
    skill_ids?: string[];
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeDetail> {
  const wireBody: Record<string, unknown> = {
    name: payload.name.trim(),
    engine: toTeamEmployeeWireEngine(payload.engine),
    model: payload.model.trim(),
    description: payload.description?.trim() ?? "",
    instructions: payload.instructions?.trim() ?? "",
    effort: payload.effort ?? "medium",
    access: payload.access ?? "space",
  };
  if (payload.access === "members" || payload.access_members !== undefined) {
    wireBody.access_members = payload.access === "members" ? (payload.access_members ?? []) : [];
  }
  if (payload.max_concurrent !== undefined) {
    wireBody.max_concurrent = payload.max_concurrent;
  }
  for (const tool of ["memory_enabled", "ssh_enabled", "docs_enabled", "host_enabled"] as const) {
    if (payload[tool] !== undefined) wireBody[tool] = payload[tool];
  }
  if (payload.avatar) {
    wireBody.avatar = payload.avatar;
  }
  if (payload.starters && payload.starters.length > 0) {
    wireBody.starters = payload.starters
      .map((s) => ({ label: s.label.trim(), prompt: s.prompt.trim() }))
      .filter((s) => s.label && s.prompt);
  }
  if (payload.skill_ids && payload.skill_ids.length > 0) {
    wireBody.skill_ids = payload.skill_ids;
  }
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/employees`,
      wireBody,
      refreshToken,
    )) ?? {};
  return parseEmployeeDetail({
    ...wireBody,
    ...raw,
    id: raw.id ?? `emp-${Date.now()}`,
    engine: raw.engine ?? wireBody.engine,
    display_name: raw.display_name ?? raw.name ?? wireBody.name,
  });
}

export async function archiveEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/employees/${encodeURIComponent(employeeId)}/archive`, {}, refreshToken);
}

export async function restoreEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/employees/${encodeURIComponent(employeeId)}/restore`, {}, refreshToken);
}

export async function copyEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  targetSpaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeDetail | null> {
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/copy`,
    { target_space_id: targetSpaceId },
    refreshToken,
  );
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return parseEmployeeDetail(raw);
}

export async function fetchEmployeeEnv(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, string>> {
  const raw = await teamRequest<{ env?: Record<string, string> }>(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/env`,
    undefined,
    refreshToken,
  );
  return raw?.env ?? {};
}

export async function putEmployeeEnv(
  creds: AwbSessionCredentials,
  employeeId: string,
  env: Record<string, string>,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, string>> {
  const raw = await teamRequest<{ env?: Record<string, string> }>(
    creds,
    "PUT",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/env`,
    { env },
    refreshToken,
  );
  return raw?.env ?? env;
}

export async function fetchEmployeeSshHosts(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SshHostItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/ssh-hosts`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "hosts").map((h) => ({
    id: String(h.id ?? ""),
    host: String(h.host ?? ""),
    port: Number(h.port ?? 22),
    user: String(h.user ?? "root"),
    auth: h.auth === "password" ? "password" : "key",
  }));
}

export async function addEmployeeSshHost(
  creds: AwbSessionCredentials,
  employeeId: string,
  payload: SshHostItem & { secret?: string },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/ssh-hosts`,
    payload,
    refreshToken,
  );
}

export async function copySoloSshHostToEmployee(
  creds: AwbSessionCredentials,
  employeeId: string,
  sourceHostId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/ssh-hosts`,
    { source_host_id: sourceHostId },
    refreshToken,
  );
}

export async function testEmployeeSshHost(
  creds: AwbSessionCredentials,
  employeeId: string,
  hostId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/ssh-hosts/test`,
    { id: hostId },
    refreshToken,
  );
}

export async function removeEmployeeSshHost(
  creds: AwbSessionCredentials,
  employeeId: string,
  hostId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/ssh-hosts/${encodeURIComponent(hostId)}`,
    undefined,
    refreshToken,
  );
}

export async function fetchEmployeeMcpServers(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamMcpServerItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/mcp-servers`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "mcp_servers").map((s) => ({
    id: String(s.id ?? ""),
    space_id: String(s.space_id ?? ""),
    name: String(s.name ?? ""),
    transport: String(s.transport ?? "http"),
    enabled: s.enabled !== false,
  }));
}

export async function assignEmployeeMcpServer(
  creds: AwbSessionCredentials,
  employeeId: string,
  serverId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/mcp-servers`,
    { server_id: serverId },
    refreshToken,
  );
}

/** Switches a server of the space off for one employee without taking it away. */
export async function setEmployeeMcpServerEnabled(
  creds: AwbSessionCredentials,
  employeeId: string,
  serverId: string,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PUT",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/mcp-servers/${encodeURIComponent(serverId)}/enabled`,
    { enabled },
    refreshToken,
  );
}

/** What the employee installed itself in its workspace: names only. */
export async function fetchEmployeeLocalMcpServers(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ name: string; transport: string; enabled: boolean }>> {
  const raw = await teamRequest<unknown>(creds, "GET", `/team/v1/employees/${encodeURIComponent(employeeId)}/local-mcp-servers`, undefined, refreshToken);
  return extractList<Record<string, unknown>>(raw, "mcp_servers").map((s) => ({
    name: String(s.name ?? ""),
    transport: String(s.transport ?? "unknown"),
    enabled: s.enabled !== false,
  }));
}

export async function unassignEmployeeMcpServer(
  creds: AwbSessionCredentials,
  employeeId: string,
  serverId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/mcp-servers/${encodeURIComponent(serverId)}`,
    undefined,
    refreshToken,
  );
}

// --- Wave C: Team Chat management & Space Templates ---

export async function pinTeamChat(
  creds: AwbSessionCredentials,
  chatId: string,
  pinned: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/chats/${encodeURIComponent(chatId)}/pin`,
    { pinned },
    refreshToken,
  );
}

export async function archiveTeamChat(
  creds: AwbSessionCredentials,
  chatId: string,
  archived: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/chats/${encodeURIComponent(chatId)}/archive`,
    { archived },
    refreshToken,
  );
}

export async function deleteTeamChat(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/chats/${encodeURIComponent(chatId)}`, undefined, refreshToken);
}

export async function markTeamChatRead(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "POST", `/team/v1/chats/${encodeURIComponent(chatId)}/read`, {}, refreshToken);
}

export async function regenerateTeamChatTitle(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
  locale = "zh-CN",
): Promise<string> {
  const raw = await teamRequest<{ title?: string }>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/title/regenerate`,
    { locale },
    refreshToken,
  );
  return String(raw?.title ?? "");
}

export interface TeamEmployeeActivityWireRow {
  employee_id: string;
  date: string;
  run_count: number;
  failed_count: number;
  cancelled_count: number;
  total_seconds: number;
  duration_count: number;
}

/** Upstream `pageQueries.ts:541-546`: GET /team/v1/spaces/{spaceId}/usage/employee-activity?days=30&tz=... */
export async function fetchEmployeeActivity(
  creds: AwbSessionCredentials,
  spaceId: string,
  days = 30,
  refreshToken?: RefreshTokenFn,
): Promise<TeamEmployeeActivityWireRow[]> {
  let tz = "UTC";
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    tz = "UTC";
  }
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/usage/employee-activity?days=${encodeURIComponent(String(days))}&tz=${encodeURIComponent(tz)}`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "rows").map((r) => ({
    employee_id: String(r.employee_id ?? ""),
    date: String(r.date ?? ""),
    run_count: Number(r.run_count ?? 0),
    failed_count: Number(r.failed_count ?? 0),
    cancelled_count: Number(r.cancelled_count ?? 0),
    total_seconds: Number(r.total_seconds ?? 0),
    duration_count: Number(r.duration_count ?? 0),
  }));
}

export async function fetchEmployeeRunCounts(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ employee_id: string; run_count: number }>> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/usage/employee-run-counts`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "counts").map((r) => ({
    employee_id: String(r.employee_id ?? ""),
    run_count: Number(r.run_count ?? r.runs ?? 0),
  }));
}

/** Upstream `query/queries.ts:211-216`: GET /team/v1/spaces/{spaceId}/runs?status=active&limit=500. */
export interface ActiveRunItem {
  id: string;
  employee_id: string;
  status: string;
  issue_id?: string;
  issue_title?: string;
  employee_name?: string;
  /** When it began, or was asked for if it has not. */
  started_at?: string;
}

export async function fetchSpaceActiveRuns(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ActiveRunItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/runs?status=active&limit=500`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "runs").map((r) => ({
    id: String(r.id ?? ""),
    employee_id: String(r.employee_id ?? ""),
    status: String(r.status ?? ""),
    ...(r.issue_id ? { issue_id: String(r.issue_id) } : {}),
    ...(r.issue_title ? { issue_title: String(r.issue_title) } : {}),
    ...(r.employee_name ? { employee_name: String(r.employee_name) } : {}),
    ...(r.started_at || r.created_at ? { started_at: String(r.started_at ?? r.created_at) } : {}),
  }));
}
