/**
 * INPUT: Team space settings signals from `teamSpaceSettingsCore` and Control Plane mutations from `teamClient`
 * OUTPUT: Staleness-guarded CRUD actions for space members, labels, statuses, workflows, quick actions, and MCP servers
 * POS: Team space-level settings mutation actions (re-exported by `teamSpaceSettingsStore.ts`)
 */
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  addSpaceMember,
  createSpaceLabel,
  createSpaceMcpServer,
  createSpaceQuickAction,
  createSpaceStatus,
  createSpaceWorkflow,
  deleteSpaceLabel,
  deleteSpaceMcpServer,
  deleteSpaceQuickAction,
  deleteSpaceStatus,
  deleteSpaceWorkflow,
  fetchSpaceMembers,
  fetchSpaceStatuses,
  removeSpaceMember,
  reorderSpaceStatuses,
  updateSpaceLabel,
  updateSpaceMcpServer,
  updateSpaceMemberRole,
  updateSpaceQuickAction,
  updateSpaceStatus,
  updateSpaceWorkflow,
} from "../transport/teamClient";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  QuickActionTargetType,
  QuickActionVisibility,
  TeamLabelEntry,
  TeamMcpServerItem,
  TeamQuickActionItem,
  TeamSpaceMember,
  TeamStatusEntry,
  TeamWorkflowItem,
} from "../transport/types";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
} from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import {
  deriveSpaceSlug,
  getSpaceSettingsLoadSeq,
  spaceLabels,
  spaceMcpServers,
  spaceMembers,
  spaceQuickActions,
  spaceStatuses,
  spaceWorkflows,
} from "./teamSpaceSettingsCore";

export async function refreshSpaceMembersAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode !== "real" || !params.creds || !params.spaceId) return;
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = captureAccountOwnership(params.creds);
  const refreshed = await fetchSpaceMembers(params.creds, params.spaceId, params.refreshToken);
  if (
    startSeq !== getSpaceSettingsLoadSeq() ||
    !isAccountOwnershipCurrent(authCap) ||
    !isTargetSpaceCurrent(params.spaceId, "any")
  ) {
    return;
  }
  spaceMembers.set(refreshed);
}

export async function addSpaceMemberAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  userIdOrName: string;
  role: "admin" | "member";
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const clean = params.userIdOrName.trim();
  if (!clean) return;
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await addSpaceMember(params.creds, params.spaceId, { user_id: clean, role: params.role }, params.refreshToken);
    const refreshed = await fetchSpaceMembers(params.creds, params.spaceId, params.refreshToken).catch((err) => {
      reportSilentError("team.spaceSettings.refreshMembers", err);
      return null;
    });
    if (
      startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any")
    ) {
      return;
    }
    if (refreshed) {
      spaceMembers.set(refreshed);
      return;
    }
  }
  const entry: TeamSpaceMember = {
    user_id: clean.startsWith("usr-") ? clean : `usr-${Date.now()}`,
    username: clean,
    display_name: clean,
    role: params.role,
    kind: "human",
    created_at: new Date().toISOString(),
  };
  spaceMembers.update((list) => [...list.filter((m) => m.user_id !== entry.user_id), entry]);
}

export async function changeSpaceMemberRoleAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  userId: string;
  role: "owner" | "admin" | "member";
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await updateSpaceMemberRole(params.creds, params.spaceId, params.userId, params.role, params.refreshToken);
    if (
      startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any")
    ) {
      return;
    }
  }
  spaceMembers.update((list) =>
    list.map((m) => (m.user_id === params.userId ? { ...m, role: params.role } : m)),
  );
}

export async function removeSpaceMemberAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  userId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await removeSpaceMember(params.creds, params.spaceId, params.userId, params.refreshToken);
    if (
      startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any")
    ) {
      return;
    }
  }
  spaceMembers.update((list) => list.filter((m) => m.user_id !== params.userId));
}

export async function createSpaceLabelAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  name: string;
  color: string;
  description?: string;
  resource_type?: "issue" | "skill";
  refreshToken: RefreshTokenFn;
}): Promise<TeamLabelEntry | null> {
  const name = params.name.trim();
  if (!name) return null;
  const resourceType = params.resource_type ?? "issue";
  const color = /^#[0-9a-fA-F]{6}$/.test(params.color.trim()) ? params.color.trim() : "#3b82f6";
  const isMutAllowed = (
    startSeq: number,
    authCap: ReturnType<typeof captureAccountOwnership>,
    spId?: string,
  ) =>
    startSeq === getSpaceSettingsLoadSeq() &&
    isAccountOwnershipCurrent(authCap) &&
    (!spId || isTargetSpaceCurrent(spId, "any"));

  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const created =
    params.mode === "real" && params.creds
      ? await createSpaceLabel(
          params.creds,
          params.spaceId,
          { name, color, description: params.description?.trim(), resource_type: resourceType },
          params.refreshToken,
        )
      : {
          id: `lbl-${Date.now()}`,
          name,
          color,
          description: params.description?.trim() ?? "",
          resource_type: resourceType,
          usage_count: 0,
          updated_at: new Date().toISOString(),
        };
  if (authCap && !isMutAllowed(startSeq, authCap, params.spaceId)) return created;
  spaceLabels.update((list) => [...list, created]);
  return created;
}

export async function updateSpaceLabelAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  labelId: string;
  name: string;
  description: string;
  color: string;
  refreshToken: RefreshTokenFn;
}): Promise<boolean> {
  const name = params.name.trim();
  if (!name) return false;
  const color = /^#[0-9a-fA-F]{6}$/.test(params.color.trim()) ? params.color.trim() : "#3b82f6";
  const description = params.description.trim();
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await updateSpaceLabel(params.creds, params.labelId, { name, description, color }, params.refreshToken);
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return true;
  }
  spaceLabels.update((list) =>
    list.map((l) =>
      l.id === params.labelId ? { ...l, name, description, color, updated_at: new Date().toISOString() } : l,
    ),
  );
  return true;
}

export async function deleteSpaceLabelAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  labelId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await deleteSpaceLabel(params.creds, params.labelId, params.refreshToken);
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return;
  }
  spaceLabels.update((list) => list.filter((l) => l.id !== params.labelId));
}

export async function createSpaceStatusAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  name: string;
  category: "unstarted" | "started" | "done" | "closed";
  color?: string;
  description?: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamStatusEntry | null> {
  const name = params.name.trim();
  if (!name) return null;
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const created =
    params.mode === "real" && params.creds
      ? await createSpaceStatus(
          params.creds,
          params.spaceId,
          {
            name,
            category: params.category,
            color: params.color ?? "#0ea5e9",
            description: params.description?.trim() ?? "",
          },
          params.refreshToken,
        )
      : {
          id: `st-${Date.now()}`,
          key: deriveSpaceSlug(name).replace(/-/g, "_"),
          name,
          description: params.description?.trim() ?? "",
          category: params.category,
          color: params.color ?? "#0ea5e9",
          is_system: false,
          position: spaceStatuses().length,
        };
  if (
    authCap &&
    (startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any"))
  ) {
    return created;
  }
  spaceStatuses.update((list) => [...list, created]);
  return created;
}

export async function updateSpaceStatusAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  statusId: string;
  name: string;
  color: string;
  description: string;
  refreshToken: RefreshTokenFn;
}): Promise<boolean> {
  const name = params.name.trim();
  if (!name || !/^#[0-9a-fA-F]{6}$/.test(params.color.trim())) return false;
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await updateSpaceStatus(
      params.creds,
      params.statusId,
      { name, color: params.color.trim(), description: params.description.trim() },
      params.refreshToken,
    );
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return true;
  }
  spaceStatuses.update((list) =>
    list.map((s) =>
      s.id === params.statusId
        ? { ...s, name, color: params.color.trim(), description: params.description.trim() }
        : s,
    ),
  );
  return true;
}

/** Moves a status to another place among those of its category. */
export async function moveSpaceStatusAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  statusId: string;
  to: number;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const prev = spaceStatuses();
  const target = prev.find((s) => s.id === params.statusId);
  if (!target) return;
  const category = target.category ?? "started";
  const rows = prev.filter((s) => (s.category ?? "started") === category);
  const from = rows.indexOf(target);
  if (params.to === from || params.to < 0 || params.to >= rows.length) return;
  rows.splice(params.to, 0, ...rows.splice(from, 1));
  let next = 0;
  const list = prev.map((s) => ((s.category ?? "started") === category ? rows[next++]! : s));
  spaceStatuses.set(list.map((s, i) => ({ ...s, position: i })));
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    const categoryIds = list.filter((s) => (s.category ?? "started") === category).map((s) => s.id);
    try {
      await reorderSpaceStatuses(params.creds, params.spaceId, category, categoryIds, params.refreshToken);
    } catch (err) {
      if (
        startSeq === getSpaceSettingsLoadSeq() &&
        isAccountOwnershipCurrent(authCap) &&
        isTargetSpaceCurrent(params.spaceId, "any")
      ) {
        spaceStatuses.set(prev);
      }
      reportSilentError("state.teamSpaceSettingsStore", err);
      throw err;
    }
  }
}

export async function deleteSpaceStatusAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  statusId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await deleteSpaceStatus(params.creds, params.statusId, params.refreshToken);
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return;
  }
  spaceStatuses.update((list) => list.filter((s) => s.id !== params.statusId));
}

export async function createSpaceWorkflowAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  name: string;
  description?: string;
  steps?: Array<Record<string, unknown>>;
  refreshToken: RefreshTokenFn;
}): Promise<TeamWorkflowItem | null> {
  const name = params.name.trim();
  if (!name) return null;
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const created =
    params.mode === "real" && params.creds
      ? await createSpaceWorkflow(
          params.creds,
          params.spaceId,
          { name, description: params.description?.trim(), ...(params.steps ? { steps: params.steps } : {}) },
          params.refreshToken,
        )
      : {
          id: `wf-${Date.now()}`,
          space_id: params.spaceId,
          name,
          description: params.description?.trim() ?? "",
          is_default: false,
          owner_id: "usr-demo-1",
          project_ids: [],
          steps: params.steps?.length
            ? params.steps.map((st) => {
                const ns =
                  st.new_status && typeof st.new_status === "object"
                    ? (st.new_status as { name?: string })
                    : null;
                const h =
                  st.handler && typeof st.handler === "object"
                    ? (st.handler as { type?: string; id?: string })
                    : null;
                const hType = (h?.type ?? "none") as "none" | "employee" | "member" | "squad" | "project_lead";
                return {
                  status_key: String(
                    st.status_key ??
                      st.status ??
                      ns?.name?.toLowerCase().replace(/\s+/g, "_") ??
                      st.name ??
                      "in_progress",
                  ),
                  handler_type: hType,
                  handler: { type: hType, ...(h?.id ? { id: h.id } : {}) },
                  instructions: typeof st.instructions === "string" ? st.instructions : "",
                  next_status_key: typeof st.next_status_key === "string" ? st.next_status_key : undefined,
                  back_status_key: typeof st.back_status_key === "string" ? st.back_status_key : undefined,
                };
              })
            : [
                { status_key: "backlog", handler_type: "none" },
                { status_key: "todo", handler_type: "none" },
                { status_key: "in_progress", handler_type: "none" },
                { status_key: "in_review", handler_type: "none" },
                { status_key: "blocked", handler_type: "none" },
                { status_key: "done", handler_type: "none" },
                { status_key: "cancelled", handler_type: "none" },
              ],
        };
  if (
    authCap &&
    (startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any"))
  ) {
    return null;
  }
  spaceWorkflows.update((list) => [...list.filter((w) => w.id !== created.id), created]);
  if (params.mode === "real" && params.creds && params.steps?.some((s) => Boolean(s.new_status))) {
    const refreshedStatuses = await fetchSpaceStatuses(
      params.creds,
      params.spaceId,
      params.refreshToken,
    ).catch((err) => {
      reportSilentError("team.spaceSettings.refreshWorkflowStatuses", err);
      return null;
    });
    if (
      refreshedStatuses &&
      startSeq === getSpaceSettingsLoadSeq() &&
      (!authCap || isAccountOwnershipCurrent(authCap))
    ) {
      spaceStatuses.set(refreshedStatuses);
    }
  }
  return created;
}

export async function updateSpaceWorkflowAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  workflowId: string;
  name?: string;
  description: string;
  steps: Array<Record<string, unknown>>;
  status_mapping?: Record<string, string>;
  refreshToken: RefreshTokenFn;
}): Promise<TeamWorkflowItem | null> {
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const existing = spaceWorkflows().find((w) => w.id === params.workflowId) ?? null;
  const updated =
    params.mode === "real" && params.creds
      ? await updateSpaceWorkflow(
          params.creds,
          params.workflowId,
          {
            ...(params.name !== undefined ? { name: params.name.trim() } : {}),
            description: params.description.trim(),
            steps: params.steps,
            ...(params.status_mapping ? { status_mapping: params.status_mapping } : {}),
          },
          params.refreshToken,
        )
      : {
          id: params.workflowId,
          space_id: params.spaceId,
          name: params.name !== undefined ? params.name.trim() : existing?.name ?? "Workflow",
          description: params.description.trim(),
          is_default: existing?.is_default ?? false,
          owner_id: existing?.owner_id ?? "usr-demo-1",
          project_ids: existing?.project_ids ?? [],
          steps: params.steps.map((st) => {
            const ns =
              st.new_status && typeof st.new_status === "object"
                ? (st.new_status as { name?: string })
                : null;
            const h =
              st.handler && typeof st.handler === "object"
                ? (st.handler as { type?: string; id?: string })
                : null;
            const hType = (h?.type ?? "none") as "none" | "employee" | "member" | "squad" | "project_lead";
            return {
              status_key: String(
                st.status_key ?? ns?.name?.toLowerCase().replace(/\s+/g, "_") ?? "in_progress",
              ),
              handler_type: hType,
              handler: { type: hType, ...(h?.id ? { id: h.id } : {}) },
              instructions: typeof st.instructions === "string" ? st.instructions : "",
              next_status_key: typeof st.next_status_key === "string" ? st.next_status_key : undefined,
              back_status_key: typeof st.back_status_key === "string" ? st.back_status_key : undefined,
            };
          }),
        };
  if (
    authCap &&
    (startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any"))
  ) {
    return null;
  }
  const merged: TeamWorkflowItem = {
    ...(existing ?? updated),
    ...updated,
    space_id: updated.space_id || existing?.space_id || params.spaceId,
    is_default: existing?.is_default ?? updated.is_default,
  };
  spaceWorkflows.update((list) => list.map((w) => (w.id === params.workflowId ? merged : w)));
  if (params.mode === "real" && params.creds && params.steps.some((s) => Boolean(s.new_status))) {
    const refreshedStatuses = await fetchSpaceStatuses(
      params.creds,
      params.spaceId,
      params.refreshToken,
    ).catch((err) => {
      reportSilentError("team.spaceSettings.refreshWorkflowStatuses", err);
      return null;
    });
    if (
      refreshedStatuses &&
      startSeq === getSpaceSettingsLoadSeq() &&
      (!authCap || isAccountOwnershipCurrent(authCap))
    ) {
      spaceStatuses.set(refreshedStatuses);
    }
  }
  return merged;
}

export async function deleteSpaceWorkflowAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  workflowId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await deleteSpaceWorkflow(params.creds, params.workflowId, params.refreshToken);
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return;
  }
  spaceWorkflows.update((list) => list.filter((w) => w.id !== params.workflowId));
}

export async function createSpaceQuickActionItem(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  name: string;
  visibility: QuickActionVisibility;
  target_type: QuickActionTargetType;
  target_id: string;
  prompt: string;
  description?: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamQuickActionItem | null> {
  const name = params.name.trim();
  const prompt = params.prompt.trim();
  if (!name || !prompt) return null;
  const payload = {
    name,
    visibility: params.visibility,
    target_type: params.target_type,
    target_id: params.target_id,
    prompt,
    description: params.description?.trim() ?? "",
  };
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const created =
    params.mode === "real" && params.creds
      ? await createSpaceQuickAction(params.creds, params.spaceId, payload, params.refreshToken)
      : {
          id: `qa-${Date.now()}`,
          space_id: params.spaceId,
          ...payload,
          created_by: "usr-demo-1",
          use_count: 0,
          target_public: true,
          updated_at: new Date().toISOString(),
          status: "active" as const,
        };
  if (
    authCap &&
    (startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any"))
  ) {
    return created;
  }
  spaceQuickActions.update((list) => [created, ...list]);
  return created;
}

export async function updateSpaceQuickActionItem(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  quickActionId: string;
  patch: Parameters<typeof updateSpaceQuickAction>[2];
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  // The server's answer names the new target and says whether everyone may call it.
  let saved: Partial<TeamQuickActionItem> = {};
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    saved =
      (await updateSpaceQuickAction(params.creds, params.quickActionId, params.patch, params.refreshToken)) ??
      {};
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return;
  }
  spaceQuickActions.update((list) =>
    list.map((qa) =>
      qa.id === params.quickActionId
        ? { ...qa, ...params.patch, updated_at: new Date().toISOString(), ...saved }
        : qa,
    ),
  );
}

export async function deleteSpaceQuickActionItem(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  quickActionId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await deleteSpaceQuickAction(params.creds, params.quickActionId, params.refreshToken);
    if (startSeq !== getSpaceSettingsLoadSeq() || !isAccountOwnershipCurrent(authCap)) return;
  }
  spaceQuickActions.update((list) => list.filter((qa) => qa.id !== params.quickActionId));
}

export async function createSpaceMcpServerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  name: string;
  configJson: string;
  refreshToken: RefreshTokenFn;
}): Promise<{ ok: true; item: TeamMcpServerItem } | { ok: false; error: string }> {
  const name = params.name.trim();
  if (!name) return { ok: false, error: "MCP 服务名称不能为空" };
  let config: Record<string, unknown>;
  try {
    const parsed = JSON.parse(params.configJson.trim() || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "MCP config 必须是 JSON 对象" };
    }
    config = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, error: "MCP config 不是合法 JSON" };
  }
  const startSeq = getSpaceSettingsLoadSeq();
  const authCap = params.mode === "real" && params.creds ? captureAccountOwnership(params.creds) : null;
  const item =
    params.mode === "real" && params.creds
      ? await createSpaceMcpServer(params.creds, params.spaceId, { name, config }, params.refreshToken)
      : {
          id: `mcp-${Date.now()}`,
          space_id: params.spaceId,
          name,
          transport: config.command ? "stdio" : "http",
          config,
          enabled: true,
          employee_count: 0,
        };
  if (
    authCap &&
    (startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any"))
  ) {
    return { ok: true, item };
  }
  spaceMcpServers.update((list) => [...list, item]);
  return { ok: true, item };
}

export async function updateSpaceMcpServerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  serverId: string;
  name?: string;
  configJson?: string;
  refreshToken: RefreshTokenFn;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const body: { name?: string; config?: Record<string, unknown> } = {};
  if (params.name !== undefined) {
    const clean = params.name.trim();
    if (!clean) return { ok: false, error: "MCP 服务名称不能为空" };
    body.name = clean;
  }
  if (params.configJson !== undefined) {
    try {
      const parsed = JSON.parse(params.configJson.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "MCP config 必须是 JSON 对象" };
      }
      body.config = parsed as Record<string, unknown>;
    } catch {
      return { ok: false, error: "MCP config 不是合法 JSON" };
    }
  }
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    const updated = await updateSpaceMcpServer(
      params.creds,
      params.spaceId,
      params.serverId,
      body,
      params.refreshToken,
    );
    if (
      startSeq === getSpaceSettingsLoadSeq() &&
      isAccountOwnershipCurrent(authCap) &&
      isTargetSpaceCurrent(params.spaceId, "any")
    ) {
      spaceMcpServers.update((list) => list.map((s) => (s.id === params.serverId ? { ...s, ...updated } : s)));
    }
    return { ok: true };
  }
  spaceMcpServers.update((list) =>
    list.map((s) =>
      s.id === params.serverId
        ? {
            ...s,
            ...(body.name ? { name: body.name } : {}),
            ...(body.config
              ? { config: body.config, transport: body.config.command ? "stdio" : "http" }
              : {}),
          }
        : s,
    ),
  );
  return { ok: true };
}

export async function deleteSpaceMcpServerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  serverId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    const startSeq = getSpaceSettingsLoadSeq();
    const authCap = captureAccountOwnership(params.creds);
    await deleteSpaceMcpServer(params.creds, params.spaceId, params.serverId, params.refreshToken);
    if (
      startSeq !== getSpaceSettingsLoadSeq() ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(params.spaceId, "any")
    ) {
      return;
    }
  }
  spaceMcpServers.update((list) => list.filter((s) => s.id !== params.serverId));
}
