/**
 * [INPUT]:  Control Plane credentials, spaceId, autopilotId, trigger/run/wakeup queries and payloads.
 * [OUTPUT]: Team Autopilots & Wakeups REST API functions (`fetchSpaceAutopilots`, `fetchAutopilotDetail`, trigger CRUD, `fetchSpaceWakeups`, `fetchAutopilotRuns`, cron preview).
 * [POS]:    `src/transport/team/`, re-exported by `src/transport/team/orgApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamAutopilotItem,
  TeamAutopilotPatchInput,
  TeamAutopilotRuleVersion,
  TeamAutopilotRun,
  TeamAutopilotRunAttempt,
  TeamAutopilotTrigger,
  TeamAutopilotTriggerCreateInput,
  TeamAutopilotWebhookEventFilter,
} from "../types";
import { extractList, teamRequest } from "./core";

function parseAutopilotTrigger(t: Record<string, unknown>, baseUrl: string): TeamAutopilotTrigger {
  const kind: "schedule" | "webhook" = t.kind === "webhook" ? "webhook" : "schedule";
  const webhookToken = typeof t.webhook_token === "string" && t.webhook_token.trim() ? t.webhook_token.trim() : null;
  const webhookPath = typeof t.webhook_path === "string" && t.webhook_path.trim() ? t.webhook_path.trim() : null;
  const webhookUrl =
    webhookPath
      ? webhookPath.startsWith("http")
        ? webhookPath
        : `${baseUrl}${webhookPath.startsWith("/") ? "" : "/"}${webhookPath}`
      : webhookToken
        ? `${baseUrl}/team/hooks/autopilots/${webhookToken}`
        : null;
  const rawFilters = Array.isArray(t.event_filters) ? (t.event_filters as Array<Record<string, unknown>>) : [];
  const eventFilters: TeamAutopilotWebhookEventFilter[] = rawFilters
    .filter((f) => typeof f.event === "string" && f.event.trim())
    .map((f) => ({
      event: String(f.event),
      ...(Array.isArray(f.actions) ? { actions: f.actions.map(String).filter(Boolean) } : {}),
      ...(Array.isArray(f.conditions)
        ? {
            conditions: (f.conditions as Array<Record<string, unknown>>)
              .filter((c) => typeof c.path === "string" && c.path.trim())
              .map((c) => ({
                path: String(c.path),
                op: (c.op === "not_equals" || c.op === "contains" || c.op === "in" || c.op === "exists"
                  ? c.op
                  : "equals") as "equals" | "not_equals" | "contains" | "in" | "exists",
                ...(c.value !== undefined ? { value: c.value as string | number | boolean } : {}),
                ...(Array.isArray(c.values) ? { values: c.values as Array<string | number | boolean> } : {}),
                ...(typeof c.ignore_case === "boolean" ? { ignore_case: c.ignore_case } : {}),
              })),
          }
        : {}),
    }));
  return {
    id: String(t.id ?? ""),
    kind,
    enabled: t.enabled !== false,
    label: typeof t.label === "string" ? t.label : null,
    cron_expression: typeof t.cron_expression === "string" ? t.cron_expression : null,
    timezone: typeof t.timezone === "string" ? t.timezone : null,
    next_run_at: typeof t.next_run_at === "string" ? t.next_run_at : null,
    webhook_token_hint: typeof t.webhook_token_hint === "string" ? t.webhook_token_hint : null,
    webhook_token: webhookToken,
    webhook_path: webhookPath,
    webhook_url: webhookUrl,
    has_signing_secret: Boolean(t.has_signing_secret),
    signing_secret_hint: typeof t.signing_secret_hint === "string" ? t.signing_secret_hint : null,
    event_filters: eventFilters,
  };
}

function parseAutopilotRecord(a: Record<string, unknown>, baseUrl: string): TeamAutopilotItem {
  const rawTriggers = Array.isArray(a.triggers) ? (a.triggers as Array<Record<string, unknown>>) : [];
  const parsedTriggers = rawTriggers.map((t) => parseAutopilotTrigger(t, baseUrl));
  const firstScheduleTrigger = parsedTriggers.find((t) => t.kind === "schedule" && typeof t.cron_expression === "string");
  const firstCron = firstScheduleTrigger?.cron_expression ?? undefined;
  const firstTz =
    firstScheduleTrigger?.timezone ??
    (typeof a.timezone === "string" ? a.timezone : null);
  const triggerKinds = [...new Set(parsedTriggers.map((t) => t.kind))];
  const statusStr =
    a.status === "paused" || a.status === "archived" || a.status === "active"
      ? a.status
      : a.enabled === false
        ? "paused"
        : "active";
  const secretTrigger = parsedTriggers.find((t) => t.webhook_token);
  const createdWebhook =
    secretTrigger && secretTrigger.webhook_token
      ? {
          trigger_id: secretTrigger.id,
          webhook_token: secretTrigger.webhook_token,
          webhook_path: secretTrigger.webhook_path || `/team/hooks/autopilots/${secretTrigger.webhook_token}`,
          webhook_url: secretTrigger.webhook_url || `${baseUrl}/team/hooks/autopilots/${secretTrigger.webhook_token}`,
        }
      : null;
  const ruleVersions: TeamAutopilotRuleVersion[] | undefined = Array.isArray(a.rule_versions)
    ? (a.rule_versions as Array<Record<string, unknown>>).map((rv) => ({
        id: String(rv.id ?? ""),
        created_at: String(rv.created_at ?? ""),
        actor_type: typeof rv.actor_type === "string" ? rv.actor_type : undefined,
        actor_id: typeof rv.actor_id === "string" ? rv.actor_id : undefined,
        actor_name: String(rv.actor_name ?? rv.actor_id ?? "System"),
        on_behalf_of_name: typeof rv.on_behalf_of_name === "string" ? rv.on_behalf_of_name : null,
        changed: Array.isArray(rv.changed) ? rv.changed.map(String) : [],
        config_summary:
          rv.config_summary && typeof rv.config_summary === "object"
            ? (rv.config_summary as TeamAutopilotRuleVersion["config_summary"])
            : undefined,
      }))
    : undefined;
  const parseUsers = (val: unknown): Array<{ id: string; name: string }> | undefined =>
    Array.isArray(val)
      ? (val as Array<Record<string, unknown>>)
          .filter((u) => typeof u.id === "string" || typeof u.user_id === "string")
          .map((u) => ({
            id: String(u.id ?? u.user_id ?? ""),
            name: String(u.display_name ?? u.name ?? u.username ?? u.id ?? ""),
          }))
      : undefined;
  return {
    id: String(a.id ?? ""),
    name: String(a.title ?? a.name ?? "Autopilot"),
    description: typeof a.description === "string" ? a.description : undefined,
    schedule: String(firstCron ?? a.cron ?? a.schedule ?? ""),
    timezone: firstTz,
    enabled: statusStr === "active",
    status: statusStr,
    execution_mode: a.execution_mode === "run_only" ? "run_only" : "create_issue",
    assignee_type: (a.assignee_type as TeamAutopilotItem["assignee_type"]) ?? "employee",
    assignee_id: typeof a.assignee_id === "string" ? a.assignee_id : undefined,
    project_id: typeof a.project_id === "string" ? a.project_id : null,
    project_title: typeof a.project_title === "string" ? a.project_title : null,
    issue_title_template: typeof a.issue_title_template === "string" ? a.issue_title_template : null,
    subscribers: parseUsers(a.subscribers),
    collaborators: parseUsers(a.collaborators),
    pause_reason: typeof a.pause_reason === "string" ? a.pause_reason : null,
    creator_id: typeof a.created_by === "string" ? a.created_by : undefined,
    creator_name: typeof a.creator_name === "string" ? a.creator_name : undefined,
    trigger_kinds: triggerKinds,
    triggers: parsedTriggers,
    ...(ruleVersions ? { rule_versions: ruleVersions } : {}),
    last_run_at: typeof a.last_run_at === "string" ? a.last_run_at : null,
    next_run_at: typeof a.next_run_at === "string" ? a.next_run_at : null,
    last_run_status: String(a.last_run_status ?? "idle"),
    last_run_issue_id: typeof a.last_run_issue_id === "string" ? a.last_run_issue_id : null,
    last_run_failure_reason: typeof a.last_run_failure_reason === "string" ? a.last_run_failure_reason : null,
    last_run_failure_code: typeof a.last_run_failure_code === "string" ? a.last_run_failure_code : null,
    last_run_active: Boolean(a.last_run_active),
    created_at: typeof a.created_at === "string" ? a.created_at : undefined,
    can_write: a.can_write !== false,
    employee_name: String(a.assignee_name ?? a.employee_name ?? "Employee"),
    ...(createdWebhook ? { created_webhook: createdWebhook } : {}),
  };
}

export async function fetchSpaceAutopilots(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/autopilots`,
    undefined,
    refreshToken,
  );
  const baseUrl = creds.controlPlaneUrl.replace(/\/+$/, "");
  return extractList<Record<string, unknown>>(raw, "autopilots").map((a) => parseAutopilotRecord(a, baseUrl));
}

/** Upstream `AutopilotDetailPage.tsx`: GET /team/v1/autopilots/{id} returning full triggers & rule_versions. */
export async function fetchAutopilotDetail(
  creds: AwbSessionCredentials,
  autopilotId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotItem | null> {
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "GET",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}`,
    undefined,
    refreshToken,
  );
  if (!raw || typeof raw !== "object") return null;
  return parseAutopilotRecord(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `AutopilotDialog.tsx:333` / `AutopilotsPage.tsx:238`: PATCH /team/v1/autopilots/{id}. */
export async function patchAutopilot(
  creds: AwbSessionCredentials,
  autopilotId: string,
  patch: TeamAutopilotPatchInput,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotItem | null> {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.title = patch.title.trim();
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.assignee_type !== undefined) body.assignee_type = patch.assignee_type;
  if (patch.assignee_id !== undefined) body.assignee_id = patch.assignee_id;
  if (patch.project_id !== undefined) body.project_id = patch.project_id;
  if (patch.execution_mode !== undefined) body.execution_mode = patch.execution_mode;
  if (patch.issue_title_template !== undefined) body.issue_title_template = patch.issue_title_template;
  if (patch.subscriber_ids !== undefined) body.subscriber_ids = patch.subscriber_ids;
  if (patch.status !== undefined) body.status = patch.status;
  else if (patch.enabled !== undefined) body.status = patch.enabled ? "active" : "paused";
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "PATCH",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}`,
    body,
    refreshToken,
  );
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return parseAutopilotRecord(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `TriggersSection.tsx:374`: POST /team/v1/autopilots/{id}/triggers. */
export async function createAutopilotTrigger(
  creds: AwbSessionCredentials,
  autopilotId: string,
  input: TeamAutopilotTriggerCreateInput,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotTrigger> {
  const body: Record<string, unknown> = { kind: input.kind };
  if (input.enabled !== undefined) body.enabled = input.enabled;
  if (input.label?.trim()) body.label = input.label.trim();
  if (input.kind === "schedule") {
    body.cron_expression = input.cron_expression?.trim() || "0 9 * * *";
    body.timezone = input.timezone?.trim() || "Asia/Shanghai";
  } else {
    if (input.event_filters && input.event_filters.length > 0) body.event_filters = input.event_filters;
    if (input.signing_secret?.trim()) body.signing_secret = input.signing_secret.trim();
  }
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/triggers`,
      body,
      refreshToken,
    )) ?? {};
  return parseAutopilotTrigger(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `TriggersSection.tsx:410`: PATCH /team/v1/autopilots/{id}/triggers/{tid}. */
export async function patchAutopilotTrigger(
  creds: AwbSessionCredentials,
  autopilotId: string,
  triggerId: string,
  patch: {
    enabled?: boolean;
    label?: string;
    cron_expression?: string;
    timezone?: string;
    event_filters?: TeamAutopilotWebhookEventFilter[];
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotTrigger> {
  const body: Record<string, unknown> = {};
  if (patch.enabled !== undefined) body.enabled = patch.enabled;
  if (patch.label !== undefined) body.label = patch.label;
  if (patch.cron_expression !== undefined) body.cron_expression = patch.cron_expression;
  if (patch.timezone !== undefined) body.timezone = patch.timezone;
  if (patch.event_filters !== undefined) body.event_filters = patch.event_filters;
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PATCH",
      `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/triggers/${encodeURIComponent(triggerId)}`,
      body,
      refreshToken,
    )) ?? {};
  return parseAutopilotTrigger(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `TriggersSection.tsx:435`: DELETE /team/v1/autopilots/{id}/triggers/{tid}. */
export async function deleteAutopilotTrigger(
  creds: AwbSessionCredentials,
  autopilotId: string,
  triggerId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/triggers/${encodeURIComponent(triggerId)}`,
    undefined,
    refreshToken,
  );
}

/** Upstream `TriggersSection.tsx:389`: POST /team/v1/autopilots/{id}/triggers/{tid}/rotate-webhook-token. */
export async function rotateAutopilotWebhookToken(
  creds: AwbSessionCredentials,
  autopilotId: string,
  triggerId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotTrigger> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/triggers/${encodeURIComponent(triggerId)}/rotate-webhook-token`,
      {},
      refreshToken,
    )) ?? {};
  return parseAutopilotTrigger(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `TriggersSection.tsx:483`: PUT /team/v1/autopilots/{id}/triggers/{tid}/signing-secret `{ signing_secret }`. */
export async function setAutopilotWebhookSigningSecret(
  creds: AwbSessionCredentials,
  autopilotId: string,
  triggerId: string,
  signingSecret: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotTrigger> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "PUT",
      `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/triggers/${encodeURIComponent(triggerId)}/signing-secret`,
      { signing_secret: signingSecret },
      refreshToken,
    )) ?? {};
  return parseAutopilotTrigger(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
}

/** Upstream `AutopilotsPage.tsx:265,281`: DELETE /team/v1/autopilots/{id}. */
export async function deleteSpaceAutopilot(
  creds: AwbSessionCredentials,
  autopilotId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(creds, "DELETE", `/team/v1/autopilots/${encodeURIComponent(autopilotId)}`, undefined, refreshToken);
}

export type TeamWakeupScope = "active" | "paused" | "ended";

export interface TeamSpaceWakeupRow {
  id: string;
  issue_id: string;
  issue_identifier?: string;
  issue_title?: string;
  issue_open?: boolean;
  issue_status?: string;
  employee_id?: string | null;
  employee_name?: string;
  kind?: string;
  mode?: string;
  source?: string;
  cron_expression?: string | null;
  timezone?: string | null;
  interval_seconds?: number | null;
  event_types?: string[];
  condition?: Record<string, unknown> | null;
  system_rule?: string | null;
  /** Upstream `wakeups/model.ts:81`: `group` is `"active" | "paused" | "ended"`. */
  group: TeamWakeupScope;
  run_id?: string | null;
  run_status?: string | null;
  runs_7d?: number;
  enabled?: boolean;
  disabled_at?: string | null;
  paused_reason?: string | null;
  timed_out_at?: string | null;
  revision?: number;
  last_run_id?: string | null;
  last_run_status?: string | null;
  last_error?: string | null;
  filter_actor_type?: string | null;
  filter_actor_id?: string | null;
  filter_employee_id?: string | null;
  next_fire_at?: string | null;
  instruction?: string;
}

/** Upstream `pageQueries.ts:646-664` & `wakeups.py:2238`: GET /team/v1/spaces/{spaceId}/wakeups?scope=active|paused|ended. */
export async function fetchSpaceWakeups(
  creds: AwbSessionCredentials,
  spaceId: string,
  opts?: {
    scope?: TeamWakeupScope;
    offset?: number;
    limit?: number;
    search?: string;
    kind?: "all" | "event" | "at" | "recurring" | string;
    source?: "" | "member" | "employee" | "system" | string;
    employee_id?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{
  items: TeamSpaceWakeupRow[];
  total: number;
  counts: Record<TeamWakeupScope, number>;
  employees: Array<{ id: string; name: string }>;
}> {
  const p = new URLSearchParams();
  if (opts?.scope) p.set("scope", opts.scope);
  if (opts?.offset !== undefined) p.set("offset", String(opts.offset));
  if (opts?.limit !== undefined) p.set("limit", String(opts.limit));
  if (opts?.search?.trim()) p.set("search", opts.search.trim());
  if (opts?.kind && opts.kind !== "all") p.set("kind", opts.kind);
  if (opts?.source && opts.source !== "all") p.set("source", opts.source);
  if (opts?.employee_id?.trim()) p.set("employee_id", opts.employee_id.trim());
  const qs = p.toString() ? `?${p.toString()}` : "";
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/wakeups${qs}`,
    undefined,
    refreshToken,
  );
  const rows = extractList<Record<string, unknown>>(raw, "wakeups").length > 0
    ? extractList<Record<string, unknown>>(raw, "wakeups")
    : extractList<Record<string, unknown>>(raw, "items");
  const parseGroup = (v: unknown, enabled: unknown): TeamWakeupScope => {
    if (v === "active" || v === "paused" || v === "ended") return v;
    return enabled === false ? "paused" : "active";
  };
  const items: TeamSpaceWakeupRow[] = rows.map((w) => ({
    id: String(w.id ?? ""),
    issue_id: String(w.issue_id ?? ""),
    issue_identifier: typeof w.issue_identifier === "string" ? w.issue_identifier : undefined,
    issue_title: typeof w.issue_title === "string" ? w.issue_title : undefined,
    issue_open: typeof w.issue_open === "boolean" ? w.issue_open : undefined,
    issue_status: typeof w.issue_status === "string" ? w.issue_status : undefined,
    employee_id: typeof w.employee_id === "string" ? w.employee_id : null,
    employee_name: typeof w.employee_name === "string" ? w.employee_name : undefined,
    kind: typeof w.kind === "string" ? w.kind : undefined,
    mode: typeof w.mode === "string" ? w.mode : undefined,
    source: typeof w.source === "string" ? w.source : undefined,
    cron_expression: typeof w.cron_expression === "string" ? w.cron_expression : null,
    timezone: typeof w.timezone === "string" ? w.timezone : null,
    interval_seconds: typeof w.interval_seconds === "number" ? w.interval_seconds : null,
    event_types: Array.isArray(w.event_types) ? w.event_types.map(String) : undefined,
    condition: w.condition && typeof w.condition === "object" ? (w.condition as Record<string, unknown>) : null,
    system_rule: typeof w.system_rule === "string" ? w.system_rule : null,
    group: parseGroup(w.group, w.enabled),
    run_id: typeof w.run_id === "string" ? w.run_id : null,
    run_status: typeof w.run_status === "string" ? w.run_status : null,
    runs_7d: typeof w.runs_7d === "number" ? w.runs_7d : undefined,
    enabled: w.enabled !== false,
    disabled_at: typeof w.disabled_at === "string" ? w.disabled_at : null,
    paused_reason: typeof w.paused_reason === "string" ? w.paused_reason : null,
    timed_out_at: typeof w.timed_out_at === "string" ? w.timed_out_at : null,
    revision: typeof w.revision === "number" ? w.revision : undefined,
    last_run_id: typeof w.last_run_id === "string" ? w.last_run_id : null,
    last_run_status: typeof w.last_run_status === "string" ? w.last_run_status : null,
    last_error: typeof w.last_error === "string" ? w.last_error : null,
    filter_actor_type: typeof w.filter_actor_type === "string" ? w.filter_actor_type : null,
    filter_actor_id: typeof w.filter_actor_id === "string" ? w.filter_actor_id : null,
    filter_employee_id: typeof w.filter_employee_id === "string" ? w.filter_employee_id : null,
    next_fire_at: typeof w.next_fire_at === "string" ? w.next_fire_at : null,
    instruction: typeof w.instruction === "string" ? w.instruction : undefined,
  }));
  const rawCounts = raw?.counts && typeof raw.counts === "object" ? (raw.counts as Record<string, unknown>) : null;
  const counts: Record<TeamWakeupScope, number> = {
    active: Number(rawCounts?.active ?? items.filter((x) => x.group === "active").length),
    paused: Number(rawCounts?.paused ?? items.filter((x) => x.group === "paused").length),
    ended: Number(rawCounts?.ended ?? items.filter((x) => x.group === "ended").length),
  };
  const employees = Array.isArray(raw?.employees)
    ? (raw.employees as Array<Record<string, unknown>>)
        .map((e) => ({ id: String(e.id ?? ""), name: String(e.name ?? e.id ?? "") }))
        .filter((e) => e.id)
    : [];
  const total = typeof raw?.total === "number" ? raw.total : items.length;
  return { items, total, counts, employees };
}

/** Build Control Plane POST /team/v1/spaces/{id}/autopilots wire body matching Beatrice AutopilotDialog.tsx. */
export function buildAutopilotCreateWireBody(
  payload: {
    name: string;
    schedule: string;
    prompt?: string;
    timezone?: string;
    assignee_type?: "employee" | "squad" | "member";
    assignee_id?: string;
    project_id?: string | null;
    execution_mode?: "create_issue" | "run_only";
    issue_title_template?: string;
    trigger_kind?: "schedule" | "webhook";
    triggers?: TeamAutopilotTriggerCreateInput[];
    subscriber_ids?: string[];
  },
  defaultAssigneeId: string,
): Record<string, unknown> {
  const title = payload.name.trim();
  const cron = payload.schedule.trim() || "0 9 * * *";
  const timezone = payload.timezone?.trim() || "Asia/Shanghai";
  const triggers =
    payload.triggers !== undefined
      ? payload.triggers.map((t) =>
          t.kind === "webhook"
            ? {
                kind: "webhook",
                ...(t.enabled !== undefined ? { enabled: t.enabled } : {}),
                ...(t.label?.trim() ? { label: t.label.trim() } : {}),
                ...(t.event_filters && t.event_filters.length > 0 ? { event_filters: t.event_filters } : {}),
                ...(t.signing_secret?.trim() ? { signing_secret: t.signing_secret.trim() } : {}),
              }
            : {
                kind: "schedule",
                cron_expression: t.cron_expression?.trim() || cron,
                timezone: t.timezone?.trim() || timezone,
                ...(t.enabled !== undefined ? { enabled: t.enabled } : {}),
                ...(t.label?.trim() ? { label: t.label.trim() } : {}),
              },
        )
      : payload.trigger_kind === "webhook"
        ? [{ kind: "webhook" }]
        : [
            {
              kind: "schedule",
              cron_expression: cron,
              timezone,
            },
          ];
  return {
    title,
    description: (payload.prompt ?? "").trim(),
    assignee_type: payload.assignee_type ?? "employee",
    assignee_id: payload.assignee_id || defaultAssigneeId,
    project_id: payload.project_id ?? null,
    execution_mode: payload.execution_mode ?? "create_issue",
    issue_title_template:
      payload.issue_title_template !== undefined
        ? payload.issue_title_template.trim()
        : `${title} - {{date}}`,
    ...(payload.subscriber_ids && payload.subscriber_ids.length > 0
      ? { subscriber_ids: payload.subscriber_ids }
      : {}),
    triggers,
  };
}

export async function createSpaceAutopilot(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    schedule: string;
    prompt?: string;
    timezone?: string;
    assignee_type?: "employee" | "squad" | "member";
    assignee_id?: string;
    project_id?: string | null;
    execution_mode?: "create_issue" | "run_only";
    issue_title_template?: string;
    trigger_kind?: "schedule" | "webhook";
    triggers?: TeamAutopilotTriggerCreateInput[];
    subscriber_ids?: string[];
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotItem> {
  const wireBody = buildAutopilotCreateWireBody(payload, creds.userId || creds.username);
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/autopilots`,
      wireBody,
      refreshToken,
    )) ?? {};
  const parsed = parseAutopilotRecord(raw, creds.controlPlaneUrl.replace(/\/+$/, ""));
  const fallbackTriggerKinds =
    payload.triggers !== undefined
      ? [...new Set(payload.triggers.map((t) => t.kind))]
      : payload.trigger_kind === "webhook"
        ? (["webhook"] as Array<"schedule" | "webhook">)
        : (["schedule"] as Array<"schedule" | "webhook">);
  return {
    ...parsed,
    id: parsed.id || `ap-${Date.now()}`,
    name: parsed.name === "Autopilot" && payload.name ? payload.name : parsed.name,
    trigger_kinds: (parsed.triggers?.length ?? 0) > 0 ? parsed.trigger_kinds : fallbackTriggerKinds,
    last_run_status: raw.last_run_status ? parsed.last_run_status : "pending",
    employee_name: raw.assignee_name || raw.employee_name ? parsed.employee_name : "Amadeus",
  };
}

export async function triggerSpaceAutopilot(
  creds: AwbSessionCredentials,
  autopilotId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/trigger`,
    {},
    refreshToken,
  );
}

export async function fetchAutopilotRuns(
  creds: AwbSessionCredentials,
  autopilotId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamAutopilotRun[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/runs`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "runs").map((r) => {
    const issueRef =
      typeof r.issue_identifier === "string" && r.issue_identifier
        ? `${r.issue_identifier}${typeof r.issue_title === "string" && r.issue_title ? ` · ${r.issue_title}` : ""}`
        : "";
    const failureReason = typeof r.failure_reason === "string" && r.failure_reason.trim() ? r.failure_reason.trim() : null;
    const resultText = typeof r.result === "string" && r.result.trim() ? r.result.trim() : null;
    const summaryText =
      failureReason ??
      resultText ??
      (issueRef || undefined) ??
      (typeof r.summary === "string" && r.summary ? r.summary : undefined) ??
      (typeof r.output === "string" && r.output ? r.output : undefined) ??
      "";
    const status = String(r.status ?? r.run_status ?? "succeeded");
    const attempts: TeamAutopilotRunAttempt[] = Array.isArray(r.attempts)
      ? (r.attempts as Array<Record<string, unknown>>)
          .filter((a) => a && typeof a === "object")
          .map((a) => ({
            run_id: String(a.run_id ?? ""),
            status: String(a.status ?? ""),
            at: String(a.at ?? ""),
            completed_at: typeof a.completed_at === "string" ? a.completed_at : null,
            failure_code: typeof a.failure_code === "string" ? a.failure_code : null,
            failure_reason: typeof a.failure_reason === "string" ? a.failure_reason : null,
          }))
      : [];
    const sig = r.signature_status;
    const signatureStatus: TeamAutopilotRun["signature_status"] =
      sig === "not_required" || sig === "valid" || sig === "invalid" || sig === "missing" ? sig : null;
    return {
      id: String(r.id ?? ""),
      status,
      started_at: String(r.last_attempt_at ?? r.triggered_at ?? r.started_at ?? r.created_at ?? ""),
      summary: summaryText,
      source: typeof r.source === "string" ? r.source : undefined,
      run_id: typeof r.run_id === "string" ? r.run_id : null,
      run_status: typeof r.run_status === "string" ? r.run_status : null,
      issue_id: typeof r.issue_id === "string" ? r.issue_id : null,
      issue_identifier: typeof r.issue_identifier === "string" ? r.issue_identifier : null,
      issue_title: typeof r.issue_title === "string" ? r.issue_title : null,
      retry_run_id: typeof r.retry_run_id === "string" ? r.retry_run_id : null,
      failure_code: typeof r.failure_code === "string" ? r.failure_code : null,
      failure_reason: failureReason,
      reason_code: typeof r.reason_code === "string" ? r.reason_code : null,
      result: resultText,
      event: typeof r.event === "string" ? r.event : null,
      dedupe_key: typeof r.dedupe_key === "string" ? r.dedupe_key : null,
      replayed_from: typeof r.replayed_from === "string" ? r.replayed_from : null,
      triggered_at: typeof r.triggered_at === "string" ? r.triggered_at : null,
      completed_at: typeof r.completed_at === "string" ? r.completed_at : null,
      last_attempt_at: typeof r.last_attempt_at === "string" ? r.last_attempt_at : null,
      attempts,
      trigger_payload: r.trigger_payload,
      signature_status: signatureStatus,
      response_status: typeof r.response_status === "number" ? r.response_status : null,
      attempt_count: typeof r.attempt_count === "number" ? r.attempt_count : null,
      last_received_at: typeof r.last_received_at === "string" ? r.last_received_at : null,
      active: typeof r.active === "boolean" ? r.active : status === "running",
    };
  });
}

export async function stopAutopilotRun(
  creds: AwbSessionCredentials,
  autopilotId: string,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/runs/${encodeURIComponent(runId)}/stop`,
    {},
    refreshToken,
  );
}

export async function replayAutopilotRun(
  creds: AwbSessionCredentials,
  autopilotId: string,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/autopilots/${encodeURIComponent(autopilotId)}/runs/${encodeURIComponent(runId)}/replay`,
    {},
    refreshToken,
  );
}

/** Upstream `ScheduleEditor.tsx:269`: POST /team/v1/spaces/{id}/autopilots/cron-preview `{ cron_expression, timezone, count }`. */
export async function previewAutopilotCron(
  creds: AwbSessionCredentials,
  spaceId: string,
  cron: string,
  count = 3,
  refreshToken?: RefreshTokenFn,
  timezone?: string,
): Promise<string[]> {
  let tz = timezone;
  if (!tz) {
    try {
      tz = new Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
    } catch {
      tz = "Asia/Shanghai";
    }
  }
  const raw = await teamRequest<{ next_runs?: string[] }>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/autopilots/cron-preview`,
    { cron_expression: cron, timezone: tz, count },
    refreshToken,
  );
  return Array.isArray(raw?.next_runs) ? raw.next_runs : [];
}
