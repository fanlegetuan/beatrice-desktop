/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, `TeamIssueWakeup` types.
 * [OUTPUT]: Issue wakeup CRUD, enable/disable/trigger, instruction patch, run history, and
 *           issue quick-action run/render APIs.
 * [POS]:    `src/transport/team/issuesWakeupsApi.ts`, re-exported by `./issuesApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials, TeamIssueWakeup } from "../types";
import { extractList, teamRequest } from "./core";

/** Those of `names` the server said something of. */
function present<T>(raw: Record<string, unknown>, names: readonly (keyof T & string)[]): Partial<T> {
  return Object.fromEntries(
    names.flatMap((name) => (raw[name] === undefined || raw[name] === null || raw[name] === "" ? [] : [[name, raw[name]]])),
  ) as Partial<T>;
}

function parseIssueWakeup(w: Record<string, unknown>, issueId: string, fallbackSchedule = "0 9 * * *"): TeamIssueWakeup {
  const condObj = w.condition && typeof w.condition === "object" ? (w.condition as Record<string, unknown>) : null;
  const kind = typeof w.kind === "string" ? w.kind : undefined;
  const nextFireAt = typeof w.next_fire_at === "string" ? w.next_fire_at : null;
  const atVal = typeof w.at === "string" ? w.at : nextFireAt;
  const expirySeconds =
    typeof w.expiry_seconds === "number"
      ? w.expiry_seconds
      : typeof w.expires_in_seconds === "number"
        ? w.expires_in_seconds
        : null;
  const schedLabel =
    typeof w.cron_expression === "string" && w.cron_expression
      ? w.cron_expression
      : atVal
        ? atVal
        : typeof w.schedule === "string" && w.schedule
          ? w.schedule
          : typeof w.interval_seconds === "number"
            ? `every ${w.interval_seconds}s`
            : condObj && typeof condObj.type === "string"
              ? condObj.type
              : Array.isArray(w.event_types) && w.event_types.length > 0
                ? String(w.event_types[0])
                : kind ?? fallbackSchedule;
  return {
    id: String(w.id ?? ""),
    issue_id: issueId,
    schedule: schedLabel,
    instruction: String(w.instruction ?? ""),
    enabled: w.enabled !== false && w.status !== "disabled" && !w.disabled_at,
    kind,
    mode: typeof w.mode === "string" ? w.mode : undefined,
    status: typeof w.status === "string" ? w.status : undefined,
    revision: typeof w.revision === "number" ? w.revision : undefined,
    at: atVal,
    next_fire_at: nextFireAt,
    cron_expression: typeof w.cron_expression === "string" ? w.cron_expression : null,
    timezone: typeof w.timezone === "string" ? w.timezone : null,
    interval_seconds: typeof w.interval_seconds === "number" ? w.interval_seconds : null,
    event_types: Array.isArray(w.event_types) ? w.event_types.map(String) : undefined,
    condition: condObj,
    expires_at: typeof w.expires_at === "string" ? w.expires_at : null,
    expires_in_seconds: expirySeconds,
    expiry_seconds: expirySeconds,
    on_timeout: typeof w.on_timeout === "string" ? w.on_timeout : undefined,
    max_fires: typeof w.max_fires === "number" ? w.max_fires : null,
    fire_count: typeof w.fire_count === "number" ? w.fire_count : undefined,
    employee_id: typeof w.employee_id === "string" ? w.employee_id : null,
    employee_name: typeof w.employee_name === "string" ? w.employee_name : null,
    ...present<TeamIssueWakeup>(w, [
      "filter_actor_type",
      "filter_actor_id",
      "filter_actor_name",
      "filter_employee_id",
      "filter_employee_name",
      "filter_run_id",
      "next_fire_at",
      "disabled_at",
      "timed_out_at",
      "expiry_seconds",
      "paused_reason",
      "last_run_id",
      "last_run_status",
      "last_error",
      "last_checkin_note",
      "created_by",
      "created_by_name",
      "created_by_employee",
      "source",
      "source_employee_name",
    ]),
  };
}

export async function fetchIssueWakeups(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueWakeup[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "wakeups").map((w) => parseIssueWakeup(w, issueId));
}

export type CreateIssueWakeupPayload =
  | {
      schedule: string;
      instruction: string;
      employee_id?: string;
      timezone?: string;
      kind?: undefined;
    }
  | {
      kind: "at" | "cron" | "every" | "event";
      mode: "once" | "continuous";
      employee_id: string;
      instruction: string;
      at?: string;
      cron_expression?: string;
      timezone?: string;
      interval_seconds?: number;
      expires_at?: string;
      expires_in_seconds?: number;
      on_timeout?: "wake" | "end";
      max_fires?: number;
      event_types?: string[];
      filter_actor_type?: "member" | "employee";
      filter_actor_id?: string;
      filter_employee_id?: string;
      condition?: Record<string, unknown>;
    };

export async function createIssueWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  payload: CreateIssueWakeupPayload,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueWakeup> {
  // Match Control Plane `wakeups.py:375-397, 669-671` & upstream `wakeups/model.ts:551-610`.
  const wireBody: Record<string, unknown> =
    payload.kind !== undefined
      ? {
          employee_id: payload.employee_id,
          kind: payload.kind,
          mode: payload.mode,
          instruction: payload.instruction,
          ...(payload.at ? { at: payload.at } : {}),
          ...(payload.cron_expression ? { cron_expression: payload.cron_expression } : {}),
          ...(payload.timezone ? { timezone: payload.timezone } : {}),
          ...(payload.interval_seconds !== undefined ? { interval_seconds: payload.interval_seconds } : {}),
          ...(payload.expires_at ? { expires_at: payload.expires_at } : {}),
          ...(payload.expires_in_seconds !== undefined ? { expires_in_seconds: payload.expires_in_seconds } : {}),
          ...(payload.on_timeout ? { on_timeout: payload.on_timeout } : {}),
          ...(payload.max_fires !== undefined ? { max_fires: payload.max_fires } : {}),
          ...(payload.event_types ? { event_types: payload.event_types } : {}),
          ...(payload.filter_actor_type ? { filter_actor_type: payload.filter_actor_type } : {}),
          ...(payload.filter_actor_id ? { filter_actor_id: payload.filter_actor_id } : {}),
          ...(payload.filter_employee_id ? { filter_employee_id: payload.filter_employee_id } : {}),
          ...(payload.condition ? { condition: payload.condition } : {}),
        }
      : {
          ...(payload.employee_id ? { employee_id: payload.employee_id } : {}),
          kind: "cron",
          mode: "continuous",
          cron_expression: payload.schedule,
          timezone: payload.timezone || "UTC",
          instruction: payload.instruction,
        };
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups`,
      wireBody,
      refreshToken,
    )) ?? {};
  const fallbackSchedule =
    payload.kind !== undefined
      ? payload.cron_expression ?? payload.at ?? (payload.condition?.type as string | undefined) ?? payload.kind
      : payload.schedule;
  return {
    ...parseIssueWakeup(raw, issueId, fallbackSchedule),
    id: String(raw.id ?? `wk-${Date.now()}`),
    instruction: String(raw.instruction ?? payload.instruction),
    enabled: true,
  };
}

export async function disableIssueWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/disable`,
    {},
    refreshToken,
  );
}

export async function enableIssueWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  opts?: { revision?: number; at?: string; rearm?: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (opts?.revision !== undefined) body.revision = opts.revision;
  if (opts?.at) body.at = opts.at;
  if (opts?.rearm !== undefined) body.rearm = opts.rearm;
  await teamRequest(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/enable`,
    body,
    refreshToken,
  );
}

export async function triggerIssueWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/trigger`,
    {},
    refreshToken,
  );
}

export async function deleteIssueWakeup(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}`,
    undefined,
    refreshToken,
  );
}

/** `before`: what the user began with. The server refuses if somebody changed it since. */
export async function saveIssueWakeupInstruction(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  instruction: string,
  before: { instruction: string; revision?: number },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/instruction`,
    { instruction, expected_instruction: before.instruction, ...(before.revision === undefined ? {} : { revision: before.revision }) },
    refreshToken,
  );
}

export async function patchIssueWakeupInstruction(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  body: { instruction: string; expected_instruction?: string; revision?: number },
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueWakeup> {
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "PATCH",
    `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/instruction`,
    body,
    refreshToken,
  );
  return parseIssueWakeup(raw ?? {}, issueId);
}

export interface IssueWakeupRun {
  id: string;
  status: string;
  created_at: string;
  checkin_note?: string;
  commented?: boolean;
  error?: string | null;
}

export async function fetchIssueWakeupRuns(
  creds: AwbSessionCredentials,
  issueId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<IssueWakeupRun[]> {
  return extractList<IssueWakeupRun>(
    await teamRequest<unknown>(
      creds,
      "GET",
      `/team/v1/issues/${encodeURIComponent(issueId)}/wakeups/${encodeURIComponent(wakeupId)}/runs`,
      undefined,
      refreshToken,
    ),
    "runs",
  );
}

export async function runIssueQuickAction(
  creds: AwbSessionCredentials,
  issueId: string,
  quickActionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/quick-actions/${encodeURIComponent(quickActionId)}/run`,
    {},
    refreshToken,
  );
}

/** Upstream `CommentComposer.tsx:355`: POST /team/v1/issues/{issueId}/quick-actions/{actionId}/render -> `{ content }`. */
export async function renderIssueQuickAction(
  creds: AwbSessionCredentials,
  issueId: string,
  quickActionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<string> {
  const raw = await teamRequest<{ content?: string } | null>(
    creds,
    "POST",
    `/team/v1/issues/${encodeURIComponent(issueId)}/quick-actions/${encodeURIComponent(quickActionId)}/render`,
    {},
    refreshToken,
  );
  return typeof raw?.content === "string" ? raw.content : "";
}
