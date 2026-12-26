/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, Team space settings types.
 * [OUTPUT]: Space CRUD/pin/share-link, members/candidates, labels, statuses, workflows,
 *           quick actions, and MCP server REST adapters.
 * [POS]:    `src/transport/team/spacesSettingsApi.ts`, re-exported by `./spacesApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  QuickActionTargetType,
  QuickActionVisibility,
  TeamLabelEntry,
  TeamMcpServerItem,
  TeamQuickActionItem,
  TeamSpaceItem,
  TeamSpaceMember,
  TeamStatusEntry,
  TeamWorkflowItem,
} from "../types";
import { extractList, teamRequest } from "./core";

function normalizeTeamSpace(raw: Record<string, unknown>): TeamSpaceItem {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    slug: String(raw.slug ?? ""),
    role: String(raw.role ?? "member"),
    issue_prefix: String(raw.issue_prefix ?? "TEAM"),
    icon: typeof raw.icon === "string" ? raw.icon : undefined,
    description: typeof raw.description === "string" ? raw.description : undefined,
    context: typeof raw.context === "string" ? raw.context : undefined,
    settings:
      raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)
        ? (raw.settings as Record<string, unknown>)
        : undefined,
    pinned: Boolean(raw.pinned ?? raw.pinned_at),
  };
}

export async function fetchTeamSpaces(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSpaceItem[]> {
  const raw = await teamRequest<
    { spaces?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | null
  >(
    creds,
    "GET",
    "/team/v1/spaces",
    undefined,
    refreshToken,
  );
  const list = Array.isArray(raw) ? raw : (raw?.spaces ?? []);
  return list.map(normalizeTeamSpace);
}

export async function createTeamSpace(
  creds: AwbSessionCredentials,
  payload: { name: string; slug: string; issue_prefix?: string; description?: string },
  refreshToken?: RefreshTokenFn,
): Promise<TeamSpaceItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      "/team/v1/spaces",
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `space-${Date.now()}`),
    name: String(raw.name ?? payload.name),
    slug: String(raw.slug ?? payload.slug),
    role: String(raw.role ?? "owner"),
    issue_prefix: String(raw.issue_prefix ?? payload.issue_prefix ?? "TEAM"),
    description: String(raw.description ?? payload.description ?? ""),
    pinned: Boolean(raw.pinned ?? raw.pinned_at ?? false),
  };
}

export async function updateTeamSpace(
  creds: AwbSessionCredentials,
  spaceId: string,
  patch: {
    icon?: string;
    name?: string;
    description?: string;
    issue_prefix?: string;
    context?: string;
    settings?: Record<string, unknown>;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamSpaceItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}`,
      patch,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? spaceId),
    name: String(raw.name ?? patch.name ?? ""),
    slug: String(raw.slug ?? ""),
    role: String(raw.role ?? "owner"),
    issue_prefix: String(raw.issue_prefix ?? patch.issue_prefix ?? ""),
    icon: typeof raw.icon === "string" ? raw.icon : patch.icon,
    description: String(raw.description ?? patch.description ?? ""),
    context: typeof raw.context === "string" ? raw.context : patch.context,
    settings:
      raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)
        ? (raw.settings as Record<string, unknown>)
        : patch.settings,
    pinned: Boolean(raw.pinned ?? raw.pinned_at ?? false),
  };
}

export async function pinTeamSpace(
  creds: AwbSessionCredentials,
  spaceId: string,
  pinned: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; pinned: boolean; pinned_at: string | null }> {
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "PUT",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/pin`,
    { pinned },
    refreshToken,
  );
  const pinnedAt = typeof raw?.pinned_at === "string" && raw.pinned_at ? raw.pinned_at : null;
  const resolved =
    raw && (Object.prototype.hasOwnProperty.call(raw, "pinned_at") || Object.prototype.hasOwnProperty.call(raw, "pinned"))
      ? Boolean(raw.pinned ?? pinnedAt)
      : pinned;
  return { id: String(raw?.id ?? spaceId), pinned: resolved, pinned_at: pinnedAt };
}

export async function createSpaceShareLink(
  creds: AwbSessionCredentials,
  spaceId: string,
  role: "member" | "admin" = "member",
  expiresInHours: number | null = 168,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; code: string; url: string; role?: string; use_count?: number; expires_at?: string | null }> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/share-links`,
      { role, expires_in: expiresInHours },
      refreshToken,
    )) ?? {};
  const code = String(raw.code ?? "");
  const base = creds.controlPlaneUrl.replace(/\/+$/, "");
  return {
    id: String(raw.id ?? ""),
    code,
    url: String(
      raw.url ??
        (code
          ? `${base}/team/join/${encodeURIComponent(code)}`
          : `${base}/team/spaces/${encodeURIComponent(spaceId)}`),
    ),
    role: typeof raw.role === "string" ? raw.role : role,
    use_count: typeof raw.use_count === "number" ? raw.use_count : 0,
    expires_at: typeof raw.expires_at === "string" ? raw.expires_at : null,
  };
}

export async function fetchSpaceMembers(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSpaceMember[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/members`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "members").map((m) => ({
    user_id: String(m.user_id ?? m.id ?? ""),
    username: String(m.username ?? m.name ?? ""),
    display_name: String(m.display_name ?? m.name ?? m.username ?? ""),
    role: (m.role === "owner" || m.role === "admin" || m.role === "guest"
      ? m.role
      : "member") as TeamSpaceMember["role"],
    kind: m.kind === "ai" ? "ai" : "human",
    avatar: typeof m.avatar === "string" ? m.avatar : null,
    created_at: typeof m.created_at === "string" ? m.created_at : undefined,
  }));
}

export interface TeamMemberCandidate {
  user_id: string;
  username: string;
  display_name: string;
  avatar?: string;
}

export async function fetchSpaceMemberCandidates(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: { q?: string; after?: string; signal?: AbortSignal },
  refreshToken?: RefreshTokenFn,
): Promise<TeamMemberCandidate[]> {
  const params = new URLSearchParams();
  if (opts?.q?.trim()) params.set("q", opts.q.trim());
  if (opts?.after?.trim()) params.set("after", opts.after.trim());
  const qs = params.toString();
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/candidates${qs ? `?${qs}` : ""}`,
    undefined,
    refreshToken,
    opts?.signal ? { signal: opts.signal } : undefined,
  );
  return extractList<Record<string, unknown>>(raw, "candidates").map((c) => {
    const userId = String(c.user_id ?? c.id ?? "");
    const username = String(c.username ?? "");
    const displayName = String(c.display_name ?? username ?? userId);
    return {
      user_id: userId,
      username,
      display_name: displayName,
      avatar: typeof c.avatar === "string" ? c.avatar : "",
    };
  });
}

export async function addSpaceMember(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { user_id: string; role: "admin" | "member" },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/members`,
    payload,
    refreshToken,
  );
}

export async function updateSpaceMemberRole(
  creds: AwbSessionCredentials,
  spaceId: string,
  userId: string,
  role: "owner" | "admin" | "member",
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`,
    { role },
    refreshToken,
  );
}

export async function removeSpaceMember(
  creds: AwbSessionCredentials,
  spaceId: string,
  userId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`,
    undefined,
    refreshToken,
  );
}

export async function fetchSpaceLabels(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  resourceType?: "issue" | "skill",
): Promise<TeamLabelEntry[]> {
  const qs = resourceType ? `?resource_type=${resourceType}` : "";
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/labels${qs}`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "labels").map((l) => ({
    id: String(l.id ?? ""),
    name: String(l.name ?? ""),
    color: String(l.color ?? "#3b82f6"),
    description: l.description ? String(l.description) : "",
    resource_type: l.resource_type === "skill" ? "skill" : (resourceType ?? "issue"),
    usage_count: typeof l.usage_count === "number" ? l.usage_count : undefined,
    updated_at: typeof l.updated_at === "string" ? l.updated_at : undefined,
  }));
}

export async function createSpaceLabel(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { name: string; color: string; description?: string; resource_type?: "issue" | "skill" },
  refreshToken?: RefreshTokenFn,
): Promise<TeamLabelEntry> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/labels`,
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `lbl-${Date.now()}`),
    name: String(raw.name ?? payload.name),
    color: String(raw.color ?? payload.color),
    description: String(raw.description ?? payload.description ?? ""),
    resource_type: payload.resource_type ?? "issue",
  };
}

export async function deleteSpaceLabel(
  creds: AwbSessionCredentials,
  labelId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/labels/${encodeURIComponent(labelId)}`, undefined, refreshToken);
}

export async function fetchSpaceStatuses(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamStatusEntry[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/statuses`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "statuses").map((s, idx) => ({
    id: String(s.id ?? ""),
    key: s.key ? String(s.key) : undefined,
    name: String(s.name ?? ""),
    description: typeof s.description === "string" ? s.description : "",
    category: String(s.category ?? "started"),
    color: String(s.color ?? "#64748b"),
    is_system: Boolean(s.is_system ?? false),
    position: Number(s.position ?? idx),
  }));
}

export async function createSpaceStatus(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { name: string; category: "unstarted" | "started" | "done" | "closed"; color?: string; description?: string },
  refreshToken?: RefreshTokenFn,
): Promise<TeamStatusEntry> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/statuses`,
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `st-${Date.now()}`),
    key: raw.key ? String(raw.key) : undefined,
    name: String(raw.name ?? payload.name),
    description: String(raw.description ?? payload.description ?? ""),
    category: String(raw.category ?? payload.category),
    color: String(raw.color ?? payload.color ?? "#3b82f6"),
    is_system: Boolean(raw.is_system ?? false),
    position: typeof raw.position === "number" ? raw.position : undefined,
  };
}

export async function reorderSpaceStatuses(
  creds: AwbSessionCredentials,
  spaceId: string,
  category: string,
  ids: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/statuses/reorder`,
    { category, ids, include_system: true },
    refreshToken,
  );
}

export async function deleteSpaceStatus(
  creds: AwbSessionCredentials,
  statusId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/statuses/${encodeURIComponent(statusId)}`, undefined, refreshToken);
}

export function parseWorkflowResponse(
  raw: Record<string, unknown>,
  fallbackSpaceId: string,
  fallbackName = "",
  fallbackDesc = "",
): TeamWorkflowItem {
  return {
    id: String(raw.id ?? `wf-${Date.now()}`),
    space_id: String(raw.space_id ?? fallbackSpaceId),
    name: String(raw.name ?? fallbackName),
    description: String(raw.description ?? fallbackDesc),
    is_default: Boolean(raw.is_default ?? false),
    owner_id: typeof raw.owner_id === "string" ? raw.owner_id : null,
    project_ids: Array.isArray(raw.project_ids) ? (raw.project_ids as unknown[]).map(String) : [],
    steps: Array.isArray(raw.steps)
      ? (raw.steps as Array<Record<string, unknown>>).map((st) => {
          const h = st.handler && typeof st.handler === "object" ? (st.handler as Record<string, unknown>) : null;
          const hType = String(h?.type ?? "none") as "none" | "employee" | "member" | "squad" | "project_lead";
          return {
            status_key: String(st.status_key ?? ""),
            handler_type: hType,
            handler: { type: hType, ...(typeof h?.id === "string" ? { id: h.id } : {}) },
            instructions: typeof st.instructions === "string" ? st.instructions : "",
            next_status_key: typeof st.next_status_key === "string" ? st.next_status_key : undefined,
            back_status_key: typeof st.back_status_key === "string" ? st.back_status_key : undefined,
          };
        })
      : [],
  };
}

export async function fetchSpaceWorkflows(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamWorkflowItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/workflows`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "workflows").map((w) => ({
    ...parseWorkflowResponse(w, spaceId),
    id: String(w.id ?? ""),
  }));
}

export async function createSpaceWorkflow(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { name: string; description?: string; steps?: Array<Record<string, unknown>> },
  refreshToken?: RefreshTokenFn,
): Promise<TeamWorkflowItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/workflows`,
      payload,
      refreshToken,
    )) ?? {};
  return parseWorkflowResponse(raw, spaceId, payload.name, payload.description ?? "");
}

/** Updates an existing workspace workflow (`PATCH /team/v1/workflows/{id}`, matching upstream `WorkflowEditor.tsx:249`). */
export async function updateSpaceWorkflow(
  creds: AwbSessionCredentials,
  workflowId: string,
  payload: {
    name?: string;
    description?: string;
    steps: Array<Record<string, unknown>>;
    status_mapping?: Record<string, string>;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamWorkflowItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/workflows/${encodeURIComponent(workflowId)}`,
      payload,
      refreshToken,
    )) ?? {};
  return parseWorkflowResponse(raw, "", payload.name ?? "", payload.description ?? "");
}

export async function deleteSpaceWorkflow(
  creds: AwbSessionCredentials,
  workflowId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/workflows/${encodeURIComponent(workflowId)}`, undefined, refreshToken);
}

export async function fetchSpaceQuickActions(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  includeArchived = true,
): Promise<TeamQuickActionItem[]> {
  const qs = includeArchived ? "?include_archived=true" : "";
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/quick-actions${qs}`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "quick_actions").map((qa) => ({
    id: String(qa.id ?? ""),
    space_id: String(qa.space_id ?? spaceId),
    name: String(qa.name ?? ""),
    description: String(qa.description ?? ""),
    visibility: (qa.visibility === "private" ? "private" : "public") as QuickActionVisibility,
    target_type: (
      qa.target_type === "employee" || qa.target_type === "squad" ? qa.target_type : ""
    ) as QuickActionTargetType,
    target_id: String(qa.target_id ?? ""),
    target_name: qa.target_name ? String(qa.target_name) : undefined,
    target_missing: Boolean(qa.target_missing),
    target_public: typeof qa.target_public === "boolean" ? qa.target_public : true,
    created_by: typeof qa.created_by === "string" ? qa.created_by : undefined,
    use_count: typeof qa.use_count === "number" ? qa.use_count : 0,
    updated_at: typeof qa.updated_at === "string" ? qa.updated_at : undefined,
    prompt: String(qa.prompt ?? ""),
    status: qa.status === "archived" ? "archived" : "active",
  }));
}

export async function createSpaceQuickAction(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    visibility: QuickActionVisibility;
    target_type: QuickActionTargetType;
    target_id: string;
    prompt: string;
    description?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamQuickActionItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/quick-actions`,
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `qa-${Date.now()}`),
    space_id: spaceId,
    name: String(raw.name ?? payload.name),
    description: String(raw.description ?? payload.description ?? ""),
    visibility: payload.visibility,
    target_type: payload.target_type,
    target_id: payload.target_id,
    target_name: typeof raw.target_name === "string" ? raw.target_name : undefined,
    target_missing: Boolean(raw.target_missing),
    target_public: typeof raw.target_public === "boolean" ? raw.target_public : true,
    created_by: typeof raw.created_by === "string" ? raw.created_by : undefined,
    use_count: typeof raw.use_count === "number" ? raw.use_count : 0,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
    prompt: String(raw.prompt ?? payload.prompt),
    status: "active",
  };
}

export async function deleteSpaceQuickAction(
  creds: AwbSessionCredentials,
  quickActionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/quick-actions/${encodeURIComponent(quickActionId)}`,
    undefined,
    refreshToken,
  );
}

export async function fetchSpaceMcpServers(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamMcpServerItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/mcp-servers`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "mcp_servers").map((s) => ({
    id: String(s.id ?? ""),
    space_id: String(s.space_id ?? spaceId),
    name: String(s.name ?? ""),
    transport: String(s.transport ?? "http"),
    enabled: s.enabled !== false,
    employee_count: Number(s.employee_count ?? 0),
  }));
}

export async function createSpaceMcpServer(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: { name: string; config: Record<string, unknown> },
  refreshToken?: RefreshTokenFn,
): Promise<TeamMcpServerItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/mcp-servers`,
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `mcp-${Date.now()}`),
    space_id: spaceId,
    name: String(raw.name ?? payload.name),
    transport: String(raw.transport ?? (payload.config.command ? "stdio" : "http")),
    config: payload.config,
    enabled: true,
    employee_count: 0,
  };
}

export async function deleteSpaceMcpServer(
  creds: AwbSessionCredentials,
  spaceId: string,
  serverId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/mcp-servers/${encodeURIComponent(serverId)}`,
    undefined,
    refreshToken,
  );
}
