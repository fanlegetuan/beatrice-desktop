/**
 * [INPUT]:  Active Team space context and Control Plane org/chat/employee/inbox APIs.
 * [OUTPUT]: Shell actions for Team goals, projects, autopilots, squads, skills, employee chats,
 *           inbox archiving, and digital employee CRUD.
 * [POS]:    `src/state/app/`, re-exported by `teamShellActions.ts`.
 */
import { currentLocale } from "../../i18n";
import {
  archiveEmployee,
  archiveTeamInboxItem,
  copyEmployee,
  createSpaceEmployee,
  patchTeamEmployee,
  renameTeamChat,
  restoreEmployee,
  updateTeamChatProject,
  type TeamEmployeePatchInput,
} from "../../transport/teamClient";
import type {
  AgentEngine,
  TeamAutopilotItem,
  TeamAutopilotPatchInput,
  TeamAutopilotTriggerCreateInput,
  TeamEmployeeDetail,
  TeamGoalItem,
  TeamProjectDetail,
} from "../../transport/types";
import { messageOf } from "../../utils/errors";
import type { TeamChatWindowId } from "../chatScrollStore";
import { reportSilentError } from "../diagnosticsStore";
import { rememberChatEmployee } from "../models/employeesChatModel";
import { loadChatP2StateAction } from "../teamP2Store";
import { deriveSpaceSlug, validateEmployeeCreateInput } from "../teamSpaceSettingsStore";
import {
  activeChatId,
  captureTeamWriteScope,
  createAutopilotAction,
  createGoalAction,
  createProjectAction,
  createSquadAction,
  createTeamSkillAction,
  isTeamWriteScopeCurrent,
  runAutopilotAction,
  selectOrStartEmployeeChat,
  sendChatMessageAction,
  spaceEmployees,
  spaceSkills,
  teamChats,
  toggleAutopilotAction,
  triggerGoalActionInStore,
  updateAutopilotAction,
} from "../teamStore";
import {
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  resolveTargetSpaceId,
  teamError,
  teamInbox,
} from "./coreSignals";

export async function toggleAutopilotInSpace(autopilotId: string, enabled: boolean): Promise<void> {
  await toggleAutopilotAction({
    creds: credentials(),
    mode: connectionMode(),
    autopilotId,
    enabled,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function toggleGoalInSpace(goalId: string, action: "pause" | "resume"): Promise<void> {
  await triggerGoalActionInStore({
    creds: credentials(),
    mode: connectionMode(),
    goalId,
    action,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function startChatWithEmployee(employee: TeamEmployeeDetail): Promise<void> {
  const spId = resolveTargetSpaceId();
  if (!spId) return;
  const scope = captureTeamWriteScope(spId);
  await selectOrStartEmployeeChat({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    employee,
    refreshToken: refreshCurrentCredentials,
  });
  if (!isTeamWriteScopeCurrent(scope)) return;
  const cid = activeChatId();
  if (cid) {
    void loadChatP2StateAction(
      connectionMode(),
      credentials(),
      spId,
      cid,
      refreshCurrentCredentials,
    );
  }
  activeTeamNav.set("chat");
}

/** Upstream `ChatPage.tsx:79-82,145`: start a brand new 1:1 thread with a digital employee. */
export async function startFreshChatWithEmployee(
  employee: TeamEmployeeDetail,
  projectId?: string | null,
): Promise<string> {
  const spId = resolveTargetSpaceId();
  if (!spId) return "";
  const scope = captureTeamWriteScope(spId);
  const created = await selectOrStartEmployeeChat({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    employee,
    refreshToken: refreshCurrentCredentials,
    forceNew: true,
    projectId,
  });
  if (!isTeamWriteScopeCurrent(scope)) return created.id;
  void loadChatP2StateAction(
    connectionMode(),
    credentials(),
    spId,
    created.id,
    refreshCurrentCredentials,
  );
  activeTeamNav.set("chat");
  return created.id;
}

export async function sendActiveTeamChatMessage(
  chatId: string,
  content: string,
  opts?: { requestId?: string; steer?: boolean; windowId?: TeamChatWindowId; attachmentIds?: string[] },
): Promise<void> {
  const spId = resolveTargetSpaceId();
  const scope = captureTeamWriteScope(spId ?? undefined);
  const chat = teamChats().find((c) => c.id === chatId);
  await sendChatMessageAction({
    creds: credentials(),
    mode: connectionMode(),
    chatId,
    content,
    refreshToken: refreshCurrentCredentials,
    spaceId: spId ?? undefined,
    windowId: opts?.windowId ?? "page",
    locale: currentLocale(),
    requestId: opts?.requestId,
    steer: opts?.steer ?? true,
    attachmentIds: opts?.attachmentIds,
  });
  if (isTeamWriteScopeCurrent(scope) && spId && chat?.employee_id) {
    void rememberChatEmployee(spId, chat.employee_id);
  }
}

/** Upstream `chat/model.ts:131-132`: PATCH /team/v1/chats/{id} `{ title }`. */
export async function renameTeamChatInSpace(chatId: string, title: string): Promise<boolean> {
  const clean = title.trim();
  if (!chatId || !clean) return false;
  const scope = captureTeamWriteScope();
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    try {
      await renameTeamChat(creds, chatId, clean, refreshCurrentCredentials);
    } catch (err) {
      if (isTeamWriteScopeCurrent(scope)) {
        teamError.set(messageOf(err));
      }
      return false;
    }
    if (!isTeamWriteScopeCurrent(scope)) return true;
  }
  teamChats.update((list) =>
    list.map((c) => (c.id === chatId ? { ...c, title: clean } : c)),
  );
  return true;
}

/** Upstream `chat/model.ts:131-132`: PATCH /team/v1/chats/{id} `{ project_id }`. */
export async function setTeamChatProjectInSpace(
  chatId: string,
  projectId: string | null,
): Promise<boolean> {
  if (!chatId) return false;
  const scope = captureTeamWriteScope();
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    try {
      await updateTeamChatProject(creds, chatId, projectId, refreshCurrentCredentials);
    } catch (err) {
      if (isTeamWriteScopeCurrent(scope)) {
        teamError.set(messageOf(err));
      }
      return false;
    }
    if (!isTeamWriteScopeCurrent(scope)) return true;
  }
  teamChats.update((list) =>
    list.map((c) => (c.id === chatId ? { ...c, project_id: projectId } : c)),
  );
  return true;
}

export async function createGoalInSpace(
  titleOrInput:
    | string
    | {
        title: string;
        summary?: string;
        description?: string;
        done_when?: string;
        scope?: string;
        constraints?: string;
        stop_if?: string;
        owner_type?: "member" | "employee" | "squad";
        owner_id?: string;
        owner_name?: string;
        due_date?: string | null;
        token_budget?: number | null;
      },
  summary?: string,
): Promise<TeamGoalItem | null> {
  const spId = resolveTargetSpaceId();
  if (!spId) return null;
  const input = typeof titleOrInput === "string" ? { title: titleOrInput, summary } : titleOrInput;
  return await createGoalAction({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    ...input,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function createProjectInSpace(
  name: string,
  summaryOrOpts?:
    | string
    | {
        icon?: string;
        summary?: string;
        status?: string;
        priority?: TeamProjectDetail["priority"];
        visibility?: "workspace" | "private";
        lead_type?: "member" | "employee" | null;
        lead_id?: string | null;
        lead_name?: string;
        start_date?: string | null;
        due_date?: string | null;
        resources?: Array<Record<string, unknown>>;
      },
): Promise<TeamProjectDetail | null> {
  const spId = resolveTargetSpaceId();
  if (!spId) return null;
  const opts = typeof summaryOrOpts === "string" ? { summary: summaryOrOpts } : (summaryOrOpts ?? {});
  return createProjectAction({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    name,
    ...opts,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function createAutopilotInSpace(
  name: string,
  schedule: string,
  promptOrOpts?:
    | string
    | {
        prompt?: string;
        timezone?: string;
        assignee_type?: "employee" | "squad" | "member";
        assignee_id?: string;
        assignee_name?: string;
        project_id?: string | null;
        execution_mode?: "create_issue" | "run_only";
        issue_title_template?: string;
        trigger_kind?: "schedule" | "webhook";
        triggers?: TeamAutopilotTriggerCreateInput[];
        subscriber_ids?: string[];
      },
): Promise<TeamAutopilotItem | null> {
  const spId = resolveTargetSpaceId();
  if (!spId) return null;
  const opts = typeof promptOrOpts === "string" ? { prompt: promptOrOpts } : (promptOrOpts ?? {});
  return await createAutopilotAction({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    name,
    schedule,
    ...opts,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function updateAutopilotInSpace(
  autopilotId: string,
  patch: TeamAutopilotPatchInput,
  assigneeName?: string,
): Promise<TeamAutopilotItem | null> {
  return await updateAutopilotAction({
    creds: credentials(),
    mode: connectionMode(),
    autopilotId,
    patch,
    assigneeName,
    refreshToken: refreshCurrentCredentials,
  });
}

export async function triggerAutopilotInSpace(autopilotId: string): Promise<void> {
  await runAutopilotAction({
    creds: credentials(),
    mode: connectionMode(),
    autopilotId,
    refreshToken: refreshCurrentCredentials,
  });
}

/** The id of the new squad, unless there is no space for it. */
export async function createSquadInSpace(
  name: string,
  more: Pick<Parameters<typeof createSquadAction>[0], "description" | "leader_id" | "avatar" | "members" | "onMemberFailed"> = {},
): Promise<string | null> {
  const spaceId = resolveTargetSpaceId();
  return spaceId ? createSquadAction({ creds: credentials(), mode: connectionMode(), spaceId, name, ...more, refreshToken: refreshCurrentCredentials }) : null;
}

export async function createSkillInSpace(name: string, description: string, content: string): Promise<void> {
  const spId = resolveTargetSpaceId();
  if (!spId) return;
  await createTeamSkillAction({
    creds: credentials(),
    mode: connectionMode(),
    spaceId: spId,
    name,
    description,
    content,
    refreshToken: refreshCurrentCredentials,
  });
}

export function archiveTeamInbox(inboxId: string): void {
  const prevInbox = teamInbox();
  teamInbox.set(prevInbox.filter((item) => item.id !== inboxId));
  const creds = credentials();
  const spId = resolveTargetSpaceId();
  if (connectionMode() === "real" && creds && spId) {
    const scope = captureTeamWriteScope(spId);
    void archiveTeamInboxItem(creds, spId, inboxId, refreshCurrentCredentials).catch((err) => {
      if (isTeamWriteScopeCurrent(scope) && resolveTargetSpaceId() === spId) {
        teamInbox.set(prevInbox);
      }
      reportSilentError("team.archiveInbox", err);
    });
  }
}

export async function createEmployeeInSpace(input: {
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
}): Promise<{ ok: true; employee: TeamEmployeeDetail } | { ok: false; error: string }> {
  const validation = validateEmployeeCreateInput(input);
  if (!validation.ok) return validation;
  const spId = resolveTargetSpaceId();
  if (!spId) return { ok: false, error: "No active space selected" };
  const scope = captureTeamWriteScope(spId);
  const creds = credentials();
  const nowIso = new Date().toISOString();
  const created =
    connectionMode() === "real" && creds
      ? await createSpaceEmployee(creds, spId, input, refreshCurrentCredentials)
      : {
          id: `emp-${Date.now().toString(36)}`,
          name: deriveSpaceSlug(input.name),
          display_name: input.name.trim(),
          engine: input.engine,
          model: input.model.trim(),
          role: input.description?.trim() || "数字员工",
          status: "online" as const,
          avatar: input.avatar,
          number: spaceEmployees().length + 1,
          owner_id: creds?.userId ?? "usr-demo-1",
          owner_name: creds?.displayName ?? "Allen (Local Demo)",
          is_owner: true,
          can_manage: true,
          can_invoke: true,
          is_space_admin: true,
          description: input.description?.trim() ?? "",
          instructions: input.instructions?.trim() ?? "",
          effort: input.effort ?? "medium",
          access: input.access ?? "private",
          access_members: input.access === "members" ? (input.access_members ?? []) : [],
          max_concurrent: input.max_concurrent ?? 6,
          memory_enabled: input.memory_enabled ?? true,
          ssh_enabled: input.ssh_enabled ?? true,
          docs_enabled: input.docs_enabled ?? true,
          host_enabled: input.host_enabled ?? true,
          allow_manage_employees: false,
          starters: (input.starters ?? []).filter((s) => s.label.trim() && s.prompt.trim()),
          skills: spaceSkills().filter((s) => input.skill_ids?.includes(s.id)).map((s) => ({ id: s.id, name: s.name, enabled: true })),
          mcp_config: {},
          archived_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };
  if (isTeamWriteScopeCurrent(scope)) {
    spaceEmployees.update((list) => [created, ...list]);
  }
  return { ok: true, employee: created };
}

/** Upstream `EmployeeTabs.tsx`: PATCH /team/v1/employees/{id} for general/instructions/access/tools/starters. */
export async function patchEmployeeInSpace(
  employeeId: string,
  patch: TeamEmployeePatchInput,
): Promise<{ ok: true; employee: TeamEmployeeDetail } | { ok: false; error: string; code?: string }> {
  const existing = spaceEmployees().find((e) => e.id === employeeId);
  if (!existing) return { ok: false, error: "Employee not found" };
  const scope = captureTeamWriteScope();
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    try {
      const updated = await patchTeamEmployee(creds, employeeId, patch, refreshCurrentCredentials);
      const merged: TeamEmployeeDetail = { ...existing, ...updated };
      if (isTeamWriteScopeCurrent(scope)) {
        spaceEmployees.update((list) => list.map((e) => (e.id === employeeId ? merged : e)));
      }
      return { ok: true, employee: merged };
    } catch (err) {
      // Said where it was changed, not over the whole window.
      reportSilentError("team.employee.patch", err);
      return { ok: false, error: messageOf(err), code: (err as { code?: string }).code };
    }
  }
  const merged: TeamEmployeeDetail = {
    ...existing,
    ...(patch.name !== undefined ? { display_name: patch.name.trim(), name: patch.name.trim() } : {}),
    ...(patch.description !== undefined ? { description: patch.description.trim(), role: patch.description.trim() || existing.role } : {}),
    ...(patch.instructions !== undefined ? { instructions: patch.instructions.trim() } : {}),
    ...(patch.engine !== undefined ? { engine: patch.engine } : {}),
    ...(patch.model !== undefined ? { model: patch.model.trim() } : {}),
    ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
    ...(patch.access !== undefined
      ? { access: patch.access, access_members: patch.access === "members" ? (patch.access_members ?? existing.access_members ?? []) : [] }
      : {}),
    ...(patch.max_concurrent !== undefined ? { max_concurrent: patch.max_concurrent } : {}),
    ...(patch.memory_enabled !== undefined ? { memory_enabled: patch.memory_enabled } : {}),
    ...(patch.ssh_enabled !== undefined ? { ssh_enabled: patch.ssh_enabled } : {}),
    ...(patch.docs_enabled !== undefined ? { docs_enabled: patch.docs_enabled } : {}),
    ...(patch.host_enabled !== undefined ? { host_enabled: patch.host_enabled } : {}),
    ...(patch.allow_manage_employees !== undefined ? { allow_manage_employees: patch.allow_manage_employees } : {}),
    ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
    ...(patch.starters !== undefined ? { starters: patch.starters } : {}),
    ...(patch.mcp_config !== undefined ? { mcp_config: patch.mcp_config } : {}),
    updated_at: new Date().toISOString(),
  };
  spaceEmployees.update((list) => list.map((e) => (e.id === employeeId ? merged : e)));
  return { ok: true, employee: merged };
}

export async function archiveEmployeeInSpace(employeeId: string): Promise<void> {
  const scope = captureTeamWriteScope();
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    await archiveEmployee(creds, employeeId, refreshCurrentCredentials);
    if (!isTeamWriteScopeCurrent(scope)) return;
  }
  spaceEmployees.update((list) =>
    list.map((e) =>
      e.id === employeeId ? { ...e, status: "archived", archived_at: new Date().toISOString() } : e,
    ),
  );
}

export async function restoreEmployeeInSpace(employeeId: string): Promise<void> {
  const scope = captureTeamWriteScope();
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    await restoreEmployee(creds, employeeId, refreshCurrentCredentials);
    if (!isTeamWriteScopeCurrent(scope)) return;
  }
  spaceEmployees.update((list) =>
    list.map((e) => (e.id === employeeId ? { ...e, status: "online", archived_at: null } : e)),
  );
}

export async function copyEmployeeInSpace(employeeId: string, targetSpaceId?: string): Promise<void> {
  const target = targetSpaceId || resolveTargetSpaceId();
  if (!target) return;
  const scope = captureTeamWriteScope(target);
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    const serverClone = await copyEmployee(creds, employeeId, target, refreshCurrentCredentials);
    if (serverClone && isTeamWriteScopeCurrent(scope) && target === activeSpaceId()) {
      spaceEmployees.update((list) => [serverClone, ...list.filter((e) => e.id !== serverClone.id)]);
    }
    return;
  }
  const src = spaceEmployees().find((e) => e.id === employeeId);
  if (src && target === activeSpaceId()) {
    const clone: TeamEmployeeDetail = {
      ...src,
      id: `emp-${Date.now().toString(36)}`,
      display_name: `${src.display_name} (Copy)`,
      name: `${src.name}-copy`,
      status: "online",
      archived_at: null,
      created_at: new Date().toISOString(),
    };
    spaceEmployees.update((list) => [clone, ...list]);
  }
}
