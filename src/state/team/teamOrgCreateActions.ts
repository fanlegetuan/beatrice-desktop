/**
 * [INPUT]:  Team organization create/update intents (Goals, Projects, Autopilots, Squads, Skills, Beatrice employee).
 * [OUTPUT]: `toggleAutopilotAction`, `triggerGoalActionInStore`, `enableTeamBeatriceAction`, `CreateGoalFormInput`, `createGoalAction`, `createProjectAction`, `createAutopilotAction`, `updateAutopilotAction`, `runAutopilotAction`, `createSquadAction`, `createTeamSkillAction`.
 * [POS]:    `src/state/team/`, re-exported by `src/state/teamStore.ts`.
 */
import type { RefreshTokenFn } from "../../transport/nodeClient";
import {
  createSpaceAutopilot,
  createSpaceGoal,
  createSpaceProject,
  createSpaceSkill,
  createSpaceSquad,
  enableTeamBeatriceEmployee,
  patchAutopilot,
  triggerGoalAction,
  triggerSpaceAutopilot,
} from "../../transport/teamClient";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  TeamAutopilotItem,
  TeamAutopilotPatchInput,
  TeamAutopilotTrigger,
  TeamAutopilotTriggerCreateInput,
  TeamEmployeeDetail,
  TeamGoalItem,
  TeamProjectDetail,
  TeamSkillItem,
  TeamSquadDetail,
} from "../../transport/types";
import {
  captureTeamWriteScope,
  isTeamWriteScopeCurrent,
  selectedSkillId,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceProjects,
  spaceSkills,
  spaceSquads,
} from "./teamDomainSignals";

export async function toggleAutopilotAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  autopilotId: string;
  enabled: boolean;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const scope = captureTeamWriteScope();
  const prev = spaceAutopilots();
  const nextStatus = params.enabled ? "active" : "paused";
  spaceAutopilots.set(
    prev.map((ap) =>
      ap.id === params.autopilotId ? { ...ap, enabled: params.enabled, status: nextStatus } : ap,
    ),
  );
  if (params.mode === "real" && params.creds) {
    try {
      await patchAutopilot(params.creds, params.autopilotId, { status: nextStatus }, params.refreshToken);
    } catch (err) {
      if (isTeamWriteScopeCurrent(scope)) {
        spaceAutopilots.set(prev);
      }
      throw err;
    }
  }
}

export async function triggerGoalActionInStore(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  goalId: string;
  action: "pause" | "resume";
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const scope = captureTeamWriteScope();
  const prev = spaceGoals();
  spaceGoals.set(
    prev.map((g) =>
      g.id === params.goalId
        ? {
            ...g,
            status: params.action === "pause" ? "paused" : "running",
            paused: params.action === "pause",
            ...(params.action === "resume" ? { situation: null } : {}),
          }
        : g,
    ),
  );
  if (params.mode === "real" && params.creds) {
    try {
      await triggerGoalAction(params.creds, params.goalId, params.action, params.refreshToken);
    } catch (err) {
      if (isTeamWriteScopeCurrent(scope)) {
        spaceGoals.set(prev);
      }
      throw err;
    }
  }
}

export async function enableTeamBeatriceAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  engine: "claude" | "codex";
  language: "zh" | "en";
  refreshToken: RefreshTokenFn;
}): Promise<TeamEmployeeDetail> {
  const scope = captureTeamWriteScope(params.spaceId);
  if (params.mode === "real" && params.creds) {
    const emp = await enableTeamBeatriceEmployee(
      params.creds,
      params.spaceId,
      { engine: params.engine, language: params.language },
      params.refreshToken,
    );
    if (isTeamWriteScopeCurrent(scope)) {
      spaceEmployees.set([emp, ...spaceEmployees().filter((e) => e.id !== emp.id)]);
    }
    return emp;
  }
  const existing = spaceEmployees().find((e) => e.system_key === "beatrice");
  if (existing) return existing;
  const created: TeamEmployeeDetail = {
    id: `emp-amadeus-${Date.now().toString(36)}`,
    name: "Amadeus",
    display_name: "Amadeus",
    engine: params.engine === "codex" ? "codex" : "claude-code",
    model: params.engine === "codex" ? "gpt-5.3-codex" : "claude-sonnet-4-6",
    role: "team-assistant",
    status: "online",
    description: params.language === "zh" ? "团队内置助手，帮你把目标拆成任务并分派。" : "Built-in team assistant.",
    instructions: "",
    effort: "medium",
    access: "space",
    max_concurrent: 6,
    memory_enabled: true,
    ssh_enabled: true,
    docs_enabled: true,
    host_enabled: false,
    allow_manage_employees: false,
    system_key: "beatrice",
    can_invoke: true,
    can_manage: true,
    starters: [],
    archived_at: null,
  };
  spaceEmployees.set([created, ...spaceEmployees()]);
  return created;
}

export interface CreateGoalFormInput {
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
}

export async function createGoalAction(params: CreateGoalFormInput & {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamGoalItem | null> {
  const title = params.title.trim();
  if (!title) return null;
  const writeScope = captureTeamWriteScope(params.spaceId);
  const liveEmp = spaceEmployees().find((e) => e.status !== "archived" && !e.archived_at);
  const liveSquad = spaceSquads().find((s) => !s.archived_at);
  const effectiveOwnerType: "employee" | "squad" | "member" =
    params.owner_type === "employee" || params.owner_type === "squad"
      ? params.owner_type
      : liveEmp
        ? "employee"
        : liveSquad
          ? "squad"
          : "member";
  const effectiveOwnerId =
    params.owner_type === "employee" || params.owner_type === "squad"
      ? params.owner_id
      : liveEmp?.id ?? liveSquad?.id;
  if (params.mode === "real" && params.creds) {
    if ((effectiveOwnerType !== "employee" && effectiveOwnerType !== "squad") || !effectiveOwnerId) {
      throw new Error("请先选择一位数字员工或小队作为目标负责人");
    }
    if (!(params.done_when?.trim() || params.summary?.trim())) {
      throw new Error("请填写目标达成条件");
    }
  }
  const resolvedEmp =
    effectiveOwnerType === "employee" && effectiveOwnerId
      ? spaceEmployees().find((e) => e.id === effectiveOwnerId)
      : undefined;
  const resolvedSquad =
    effectiveOwnerType === "squad" && effectiveOwnerId
      ? spaceSquads().find((s) => s.id === effectiveOwnerId)
      : undefined;
  const ownerName =
    params.owner_name ||
    resolvedEmp?.display_name ||
    resolvedEmp?.name ||
    resolvedSquad?.name ||
    params.creds?.displayName ||
    "Allen (Local Demo)";
  const item: TeamGoalItem =
    params.mode === "real" && params.creds
      ? await createSpaceGoal(
          params.creds,
          params.spaceId,
          {
            title,
            summary: params.summary,
            description: params.description,
            done_when: params.done_when,
            scope: params.scope,
            constraints: params.constraints,
            stop_if: params.stop_if,
            owner_type: effectiveOwnerType === "squad" ? "squad" : "employee",
            owner_id: effectiveOwnerId,
            due_date: params.due_date ?? null,
            token_budget: params.token_budget ?? null,
          },
          params.refreshToken,
        )
      : {
          id: `goal-${Date.now()}`,
          title,
          status: "running",
          progress: 0,
          owner_name: ownerName,
          owner_type: effectiveOwnerType,
          owner_id: effectiveOwnerId ?? params.creds?.userId ?? "usr-demo-1",
          summary: params.done_when?.trim() || params.summary?.trim() || title,
          description: params.description?.trim() || undefined,
          done_when: params.done_when?.trim() || params.summary?.trim() || title,
          scope: params.scope?.trim() || undefined,
          constraints: params.constraints?.trim() || undefined,
          stop_if: params.stop_if?.trim() || undefined,
          token_budget: params.token_budget ?? null,
          paused: false,
          situation: null,
          evaluated: null,
          due_date: params.due_date ?? null,
          updated_at: new Date().toISOString(),
        };
  if (!item.owner_name || item.owner_name === "Team") {
    item.owner_name = ownerName;
  }
  if (isTeamWriteScopeCurrent(writeScope)) {
    spaceGoals.set([item, ...spaceGoals()]);
  }
  return item;
}

export async function createProjectAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  name: string;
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
  refreshToken: RefreshTokenFn;
}): Promise<TeamProjectDetail | null> {
  const name = params.name.trim();
  if (!name) return null;
  const writeScope = captureTeamWriteScope(params.spaceId);
  const item =
    params.mode === "real" && params.creds
      ? await createSpaceProject(
          params.creds,
          params.spaceId,
          {
            name,
            icon: params.icon,
            summary: params.summary,
            status: params.status,
            priority: params.priority,
            visibility: params.visibility,
            lead_type: params.lead_type,
            lead_id: params.lead_id,
            start_date: params.start_date,
            due_date: params.due_date,
            resources: params.resources,
          },
          params.refreshToken,
        )
      : {
          id: `proj-${Date.now()}`,
          name,
          icon: params.icon ?? "",
          status: params.status ?? "planned",
          priority: params.priority ?? "none",
          visibility: params.visibility ?? "workspace",
          lead_type: params.lead_type ?? null,
          lead_id: params.lead_id ?? null,
          lead_name: params.lead_name ?? "",
          start_date: params.start_date ?? null,
          due_date: params.due_date ?? null,
          open_issues: 0,
          issue_count: 0,
          done_count: 0,
          cancelled_count: 0,
          created_at: new Date().toISOString(),
          summary: params.summary ?? "",
        };
  if (isTeamWriteScopeCurrent(writeScope)) {
    spaceProjects.set([item, ...spaceProjects()]);
  }
  return item;
}

export async function createAutopilotAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  name: string;
  schedule: string;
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
  refreshToken: RefreshTokenFn;
}): Promise<TeamAutopilotItem | null> {
  const name = params.name.trim();
  const schedule = params.schedule.trim() || "0 9 * * *";
  const timezone = params.timezone?.trim() || "Asia/Shanghai";
  if (!name) return null;
  const writeScope = captureTeamWriteScope(params.spaceId);
  const defaultEmployee = spaceEmployees().find((e) => e.status !== "archived" && !e.archived_at && e.can_invoke !== false) ?? spaceEmployees()[0];
  const defaultSquad = spaceSquads().find((s) => !s.archived_at);
  const assigneeType: "employee" | "squad" | "member" =
    params.assignee_id && params.assignee_type
      ? params.assignee_type
      : defaultEmployee
        ? "employee"
        : defaultSquad
          ? "squad"
          : "employee";
  const assigneeId =
    params.assignee_id ||
    (assigneeType === "squad" ? defaultSquad?.id : defaultEmployee?.id) ||
    (params.mode === "real" ? "" : "emp-amadeus");
  if (params.mode === "real" && params.creds && !assigneeId) {
    throw new Error("请先选择一位可用的数字员工或小队作为执行者");
  }
  const resolvedName =
    params.assignee_name ||
    spaceEmployees().find((e) => e.id === assigneeId)?.display_name ||
    spaceSquads().find((s) => s.id === assigneeId)?.name ||
    defaultEmployee?.display_name ||
    "Amadeus";
  const demoTriggers: TeamAutopilotTrigger[] =
    params.triggers !== undefined
      ? params.triggers.map((t, idx) =>
          t.kind === "webhook"
            ? (() => {
                const tok = `awt_demo_${Date.now().toString(36)}_${idx}`;
                return {
                  id: `tapt-demo-${Date.now()}-${idx}`,
                  kind: "webhook" as const,
                  enabled: t.enabled !== false,
                  label: t.label ?? null,
                  webhook_token: tok,
                  webhook_token_hint: tok.slice(-4),
                  webhook_path: `/team/hooks/autopilots/${tok}`,
                  webhook_url: `https://cp.demo.local/team/hooks/autopilots/${tok}`,
                  has_signing_secret: Boolean(t.signing_secret?.trim()),
                  signing_secret_hint: t.signing_secret?.trim() ? t.signing_secret.trim().slice(-4) : null,
                  event_filters: t.event_filters ?? [],
                };
              })()
            : {
                id: `tapt-demo-${Date.now()}-${idx}`,
                kind: "schedule" as const,
                enabled: t.enabled !== false,
                label: t.label ?? null,
                cron_expression: t.cron_expression?.trim() || schedule,
                timezone: t.timezone?.trim() || timezone,
              },
        )
      : params.trigger_kind === "webhook"
        ? (() => {
            const tok = `whk_demo_${Date.now().toString(36)}`;
            return [
              {
                id: `tapt-demo-${Date.now()}`,
                kind: "webhook" as const,
                enabled: true,
                webhook_token: tok,
                webhook_token_hint: tok.slice(-4),
                webhook_path: `/team/hooks/autopilots/${tok}`,
                webhook_url: `https://cp.demo.local/team/hooks/autopilots/${tok}`,
                has_signing_secret: false,
                event_filters: [],
              },
            ];
          })()
        : [
            {
              id: `tapt-demo-${Date.now()}`,
              kind: "schedule" as const,
              enabled: true,
              cron_expression: schedule,
              timezone,
            },
          ];
  const firstDemoSchedule = demoTriggers.find((t) => t.kind === "schedule");
  const firstDemoWebhook = demoTriggers.find((t) => t.kind === "webhook" && t.webhook_token);
  const item: TeamAutopilotItem =
    params.mode === "real" && params.creds
      ? await createSpaceAutopilot(
          params.creds,
          params.spaceId,
          {
            name,
            schedule,
            prompt: params.prompt,
            timezone,
            assignee_type: assigneeType,
            assignee_id: assigneeId,
            project_id: params.project_id ?? null,
            execution_mode: params.execution_mode ?? "create_issue",
            issue_title_template: params.issue_title_template,
            trigger_kind: params.trigger_kind,
            triggers: params.triggers,
            subscriber_ids: params.subscriber_ids,
          },
          params.refreshToken,
        )
      : {
          id: `ap-${Date.now()}`,
          name,
          description: params.prompt ?? "",
          schedule: firstDemoSchedule?.cron_expression ?? "",
          timezone: firstDemoSchedule?.timezone ?? timezone,
          enabled: true,
          status: "active" as const,
          execution_mode: params.execution_mode ?? "create_issue",
          assignee_type: assigneeType,
          assignee_id: assigneeId,
          project_id: params.project_id ?? null,
          issue_title_template: params.issue_title_template ?? `${name} - {{date}}`,
          subscribers: (params.subscriber_ids ?? []).map((id) => ({ id, name: id })),
          trigger_kinds: [...new Set(demoTriggers.map((t) => t.kind))],
          triggers: demoTriggers,
          rule_versions: [
            {
              id: `rv-${Date.now()}`,
              created_at: new Date().toISOString(),
              actor_name: "Demo User",
              changed: ["created"],
              config_summary: {
                assignee_type: assigneeType,
                assignee_id: assigneeId,
                status: "active",
                execution_mode: params.execution_mode ?? "create_issue",
              },
            },
          ],
          last_run_status: "ready",
          employee_name: resolvedName,
          created_at: new Date().toISOString(),
          ...(firstDemoWebhook && firstDemoWebhook.webhook_token
            ? {
                created_webhook: {
                  trigger_id: firstDemoWebhook.id,
                  webhook_token: firstDemoWebhook.webhook_token,
                  webhook_path: firstDemoWebhook.webhook_path || `/team/hooks/autopilots/${firstDemoWebhook.webhook_token}`,
                  webhook_url: firstDemoWebhook.webhook_url || `https://cp.demo.local/team/hooks/autopilots/${firstDemoWebhook.webhook_token}`,
                },
              }
            : {}),
        };
  if (isTeamWriteScopeCurrent(writeScope)) {
    spaceAutopilots.set([item, ...spaceAutopilots()]);
  }
  return item;
}

export async function updateAutopilotAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  autopilotId: string;
  patch: TeamAutopilotPatchInput;
  assigneeName?: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamAutopilotItem | null> {
  const writeScope = captureTeamWriteScope();
  let updated: TeamAutopilotItem | null = null;
  if (params.mode === "real" && params.creds) {
    updated = await patchAutopilot(params.creds, params.autopilotId, params.patch, params.refreshToken);
    if (!isTeamWriteScopeCurrent(writeScope)) return updated;
  }
  const changed = Object.keys(params.patch);
  spaceAutopilots.set(
    spaceAutopilots().map((ap) => {
      if (ap.id !== params.autopilotId) return ap;
      if (updated) return { ...ap, ...updated, triggers: updated.triggers?.length ? updated.triggers : ap.triggers };
      const nextStatus = params.patch.status ?? (params.patch.enabled !== undefined ? (params.patch.enabled ? "active" : "paused") : ap.status);
      return {
        ...ap,
        name: params.patch.title?.trim() || ap.name,
        description: params.patch.description !== undefined ? params.patch.description : ap.description,
        assignee_type: params.patch.assignee_type ?? ap.assignee_type,
        assignee_id: params.patch.assignee_id ?? ap.assignee_id,
        employee_name: params.assigneeName ?? ap.employee_name,
        project_id: params.patch.project_id !== undefined ? params.patch.project_id : ap.project_id,
        execution_mode: params.patch.execution_mode ?? ap.execution_mode,
        issue_title_template:
          params.patch.issue_title_template !== undefined ? params.patch.issue_title_template : ap.issue_title_template,
        subscribers:
          params.patch.subscriber_ids !== undefined
            ? params.patch.subscriber_ids.map((id) => ({ id, name: id }))
            : ap.subscribers,
        status: nextStatus,
        enabled: nextStatus === "active",
        rule_versions: [
          {
            id: `rv-${Date.now()}`,
            created_at: new Date().toISOString(),
            actor_name: "You",
            changed,
            config_summary: {
              assignee_type: params.patch.assignee_type ?? ap.assignee_type,
              assignee_id: params.patch.assignee_id ?? ap.assignee_id,
              status: nextStatus,
              execution_mode: params.patch.execution_mode ?? ap.execution_mode,
            },
          },
          ...(ap.rule_versions ?? []),
        ].slice(0, 20),
      };
    }),
  );
  return spaceAutopilots().find((ap) => ap.id === params.autopilotId) ?? updated;
}

export async function runAutopilotAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  autopilotId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const writeScope = captureTeamWriteScope();
  if (params.mode === "real" && params.creds) {
    await triggerSpaceAutopilot(params.creds, params.autopilotId, params.refreshToken);
    if (!isTeamWriteScopeCurrent(writeScope)) return;
  }
  spaceAutopilots.set(
    spaceAutopilots().map((ap) =>
      ap.id === params.autopilotId ? { ...ap, last_run_status: "running" } : ap,
    ),
  );
}

export async function createSquadAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  name: string;
  description?: string;
  leader_id?: string;
  avatar?: string;
  members?: Array<{ member_type: "member" | "employee"; member_id: string }>;
  onMemberFailed?: (memberId: string, err: unknown) => void;
  refreshToken: RefreshTokenFn;
}): Promise<string | null> {
  const name = params.name.trim();
  if (!name) return null;
  const writeScope = captureTeamWriteScope(params.spaceId);
  const defaultMemberIds = spaceEmployees()
    .filter((e) => e.status !== "archived" && !e.archived_at && e.can_invoke !== false)
    .slice(0, 2)
    .map((e) => e.id);
  const leaderId = params.leader_id || defaultMemberIds[0] || (params.mode === "real" ? "" : "emp-amadeus");
  if (params.mode === "real" && params.creds && !leaderId) {
    throw new Error("请先选择一位可用的数字员工担任队长");
  }
  const memberIds =
    params.members && params.members.length > 0
      ? params.members.map((m) => m.member_id)
      : params.leader_id
        ? []
        : defaultMemberIds;
  const leaderEmp = spaceEmployees().find((e) => e.id === leaderId);
  const item: TeamSquadDetail =
    params.mode === "real" && params.creds
      ? await createSpaceSquad(
          params.creds,
          params.spaceId,
          {
            name,
            description: params.description,
            leader_id: leaderId,
            avatar: params.avatar,
            member_ids: memberIds,
            members: params.members,
            onMemberFailed: params.onMemberFailed,
          },
          params.refreshToken,
        )
      : {
          id: `sq-${Date.now()}`,
          name,
          description: params.description?.trim() ?? "",
          member_ids: memberIds,
          leader_id: leaderId,
          leader_name: leaderEmp?.display_name || leaderEmp?.name,
          creator_id: params.creds?.userId ?? "usr-demo-1",
          creator_name: params.creds?.displayName ?? "Allen (Local Demo)",
          avatar: params.avatar,
          created_at: new Date().toISOString(),
        };
  if (isTeamWriteScopeCurrent(writeScope)) {
    spaceSquads.set([item, ...spaceSquads().filter((squad) => squad.id !== item.id)]);
  }
  return item.id;
}

export async function createTeamSkillAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  name: string;
  description: string;
  content: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const name = params.name.trim();
  if (!name) return;
  const writeScope = captureTeamWriteScope(params.spaceId);
  const item =
    params.mode === "real" && params.creds
      ? await createSpaceSkill(
          params.creds,
          params.spaceId,
          { name, description: params.description, content: params.content },
          params.refreshToken,
        )
      : {
          id: `sk-${Date.now()}`,
          name,
          description: params.description || "团队共享技能",
          content: params.content || `# ${name}`,
          updated_at: "刚刚",
        };
  if (isTeamWriteScopeCurrent(writeScope)) {
    spaceSkills.set([item, ...spaceSkills()]);
    selectedSkillId.set(item.id);
  }
}
