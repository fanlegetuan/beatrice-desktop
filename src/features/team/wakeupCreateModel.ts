/**
 * [INPUT]:  User wakeup draft fields (`condition`, `atPreset`, `recurrence`, `until`, `employeeId`,
 *           `instruction`, event mode `once`/`continuous`, `maxFires`, `waitDays`, `onTimeout`,
 *           `fieldKind`/`fieldValue`, `prEvent`, `otherIssueId`/`otherIssueState`, `customEvents`, `now`).
 * [OUTPUT]: Pure types, grouped condition catalogs (Time / Collab / Runs / Code & Linked Issue),
 *           and Control Plane `buildTeamWakeupPayload` matching Electron `wakeups/model.ts:551-610`
 *           (`at`, `every`, `cron`, `event` with `issue_field`, `children_done`, `pull_request`
 *           [checks_finished / merged / conflicts], `other_issue` [done / ended / in_review / blocked]).
 * [POS]:    Pure wakeup creation model (`src/features/team/wakeupCreateModel.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effectiveTeamTimezone } from "../../state/teamTimezone";
import type { CreateIssueWakeupPayload } from "../../transport/teamClient";
import { localDateTime, localDay } from "./dateTimeValue";

export const WAKEUP_INSTRUCTION_MAX_BYTES = 12_000;

export function utf8ByteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length;
  }
}

export type WakeupConditionKey =
  | ""
  | "at"
  | "recurring"
  | "reply"
  | "field"
  | "run_end"
  | "children"
  | "pull_request"
  | "other_issue"
  | "custom";

export type AtPresetKey = "10m" | "1h" | "tomorrow" | "custom";
export type RecurrenceKey = "hourly" | "daily" | "weekdays";
export type WakeupEventMode = "once" | "continuous";
export type WakeupPrEvent = "checks_finished" | "merged" | "conflicts";
export type WakeupOtherIssueState = "done" | "ended" | "in_review" | "blocked";
export type WakeupFieldTarget = "status" | "assignee" | "label" | "property";

export const WAKEUP_COND_GROUPS: ReadonlyArray<{
  groupKey: string;
  items: ReadonlyArray<{ id: Exclude<WakeupConditionKey, "">; labelKey: string }>;
}> = [
  {
    groupKey: "team.wakeups.groupTime",
    items: [
      { id: "at", labelKey: "team.wakeups.condAt" },
      { id: "recurring", labelKey: "team.wakeups.condRecurring" },
    ],
  },
  {
    groupKey: "team.wakeups.groupCollab",
    items: [
      { id: "reply", labelKey: "team.wakeups.condReply" },
      { id: "field", labelKey: "team.wakeups.condField" },
    ],
  },
  {
    groupKey: "team.wakeups.groupRuns",
    items: [
      { id: "run_end", labelKey: "team.wakeups.condRunEnd" },
      { id: "children", labelKey: "team.wakeups.condChildren" },
    ],
  },
  {
    groupKey: "team.wakeups.groupCodeLinks",
    items: [
      { id: "pull_request", labelKey: "team.wakeups.condPullRequest" },
      { id: "other_issue", labelKey: "team.wakeups.condOtherIssue" },
      { id: "custom", labelKey: "team.wakeups.condCustom" },
    ],
  },
];

export const AT_PRESETS: readonly AtPresetKey[] = ["10m", "1h", "tomorrow", "custom"];
export const RECURRENCE_OPTIONS: readonly RecurrenceKey[] = ["hourly", "daily", "weekdays"];
export const PR_EVENT_OPTIONS: readonly WakeupPrEvent[] = ["checks_finished", "merged", "conflicts"];
export const OTHER_ISSUE_STATE_OPTIONS: readonly WakeupOtherIssueState[] = ["done", "ended", "in_review", "blocked"];
export const WAKEUP_WAIT_DAYS_OPTIONS = [1, 3, 7, 30] as const;
export const WAKEUP_MAX_FIRES_OPTIONS = [5, 10, 20, 50] as const;

export const defaultWakeupUntilDate = (nowMs = Date.now()): string => localDay(new Date(nowMs + 7 * 86400_000));

/** Tomorrow at nine. */
export function defaultCustomWakeupAt(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return localDateTime(d);
}

export function parseCustomWakeupAt(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\//g, "-").replace(" ", "T");
  const parsed = new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed;
}

export function isEventWakeupCondition(cond: WakeupConditionKey): boolean {
  return (
    cond === "reply" ||
    cond === "field" ||
    cond === "run_end" ||
    cond === "children" ||
    cond === "pull_request" ||
    cond === "other_issue" ||
    cond === "custom"
  );
}

export function buildTeamWakeupPayload(draft: {
  condition: WakeupConditionKey;
  atPreset: AtPresetKey;
  customAt?: string;
  recurrence: RecurrenceKey;
  until: string;
  employeeId: string;
  instruction: string;
  eventMode?: WakeupEventMode;
  maxFires?: number;
  waitDays?: number;
  onTimeout?: "wake" | "end";
  fieldTarget?: WakeupFieldTarget;
  fieldValue?: string;
  fieldAssigneeType?: "member" | "employee" | "squad";
  fieldPropertyId?: string;
  fieldPropertyType?: string;
  childrenStage?: number | null;
  filterActorType?: "member" | "employee";
  filterActorId?: string;
  filterEmployeeId?: string;
  prEvent?: WakeupPrEvent;
  otherIssueId?: string;
  otherIssueState?: WakeupOtherIssueState;
  customEventTypes?: string[];
  timezone?: string;
  now?: Date;
}): CreateIssueWakeupPayload | null {
  const instruction = draft.instruction.trim();
  if (!draft.condition || !draft.employeeId || !instruction) return null;
  if (utf8ByteLength(instruction) > WAKEUP_INSTRUCTION_MAX_BYTES) return null;
  const now = draft.now ?? new Date();
  if (draft.condition === "at") {
    let at: Date;
    if (draft.atPreset === "10m") at = new Date(now.getTime() + 10 * 60_000);
    else if (draft.atPreset === "1h") at = new Date(now.getTime() + 60 * 60_000);
    else if (draft.atPreset === "custom") {
      if (draft.customAt !== undefined) {
        const parsed = parseCustomWakeupAt(draft.customAt);
        if (!parsed || parsed.getTime() <= now.getTime()) return null;
        at = parsed;
      } else {
        at = new Date(now);
        at.setDate(at.getDate() + 1);
        at.setHours(9, 0, 0, 0);
      }
    } else {
      at = new Date(now);
      at.setDate(at.getDate() + 1);
      at.setHours(9, 0, 0, 0);
    }
    return {
      kind: "at",
      mode: "once",
      employee_id: draft.employeeId,
      instruction,
      at: at.toISOString(),
    };
  }
  if (draft.condition === "recurring") {
    const isoDate = draft.until.replace(/\//g, "-").trim();
    const end = new Date(`${isoDate}T23:59:59`);
    if (!Number.isFinite(end.getTime()) || end.getTime() <= now.getTime()) return null;
    const expires_at = end.toISOString();
    if (draft.recurrence === "hourly") {
      return {
        kind: "every",
        mode: "continuous",
        employee_id: draft.employeeId,
        instruction,
        interval_seconds: 3600,
        expires_at,
      };
    }
    return {
      kind: "cron",
      mode: "continuous",
      employee_id: draft.employeeId,
      instruction,
      cron_expression: draft.recurrence === "weekdays" ? "0 9 * * 1-5" : "0 9 * * *",
      timezone: draft.timezone?.trim() || effectiveTeamTimezone(),
      expires_at,
    };
  }

  const mode: WakeupEventMode = draft.eventMode ?? "once";
  const waitDays = draft.waitDays && draft.waitDays > 0 ? draft.waitDays : 7;
  const baseEvent = {
    kind: "event" as const,
    mode,
    employee_id: draft.employeeId,
    instruction,
    expires_in_seconds: waitDays * 86400,
    on_timeout: draft.onTimeout ?? ("wake" as const),
    ...(mode === "continuous" ? { max_fires: draft.maxFires ?? 20 } : {}),
  };

  if (draft.condition === "children") {
    const stage = draft.childrenStage;
    return {
      ...baseEvent,
      condition:
        typeof stage === "number" && Number.isFinite(stage) && stage >= 1
          ? { type: "children_done", stage }
          : { type: "children_done" },
    };
  }
  if (draft.condition === "pull_request") {
    return {
      ...baseEvent,
      condition: { type: "pull_request", event: draft.prEvent ?? "checks_finished" },
    };
  }
  if (draft.condition === "other_issue") {
    const targetId = draft.otherIssueId?.trim();
    if (!targetId) return null;
    return {
      ...baseEvent,
      condition: {
        type: "other_issue",
        issue_id: targetId,
        state: draft.otherIssueState ?? "done",
      },
    };
  }
  if (draft.condition === "field") {
    const target = draft.fieldTarget ?? "status";
    if (target === "assignee" && draft.fieldValue) {
      return {
        ...baseEvent,
        condition: {
          type: "issue_field",
          field: "assignee",
          assignee_type: draft.fieldAssigneeType ?? "employee",
          assignee_id: draft.fieldValue,
        },
      };
    }
    if (target === "label" && draft.fieldValue) {
      return {
        ...baseEvent,
        condition: { type: "issue_field", field: "label", label_id: draft.fieldValue },
      };
    }
    if (target === "property" && draft.fieldPropertyId) {
      let coerced: string | number | boolean = draft.fieldValue ?? "";
      if (draft.fieldPropertyType === "checkbox") {
        coerced = coerced === "true" || coerced === "1";
      } else if (draft.fieldPropertyType === "number") {
        const n = Number(coerced);
        coerced = Number.isFinite(n) ? n : 0;
      }
      return {
        ...baseEvent,
        condition: {
          type: "issue_field",
          field: "property",
          property_id: draft.fieldPropertyId,
          value: coerced,
        },
      };
    }
    return {
      ...baseEvent,
      condition: {
        type: "issue_field",
        field: "status",
        value: draft.fieldValue?.trim() || "done",
      },
    };
  }
  if (draft.condition === "custom") {
    const events = (draft.customEventTypes ?? []).filter(Boolean);
    return { ...baseEvent, event_types: events.length > 0 ? events : ["comment.created"] };
  }
  if (draft.condition === "reply") {
    return {
      ...baseEvent,
      event_types: ["comment.created"],
      ...(draft.filterActorType && draft.filterActorId
        ? { filter_actor_type: draft.filterActorType, filter_actor_id: draft.filterActorId }
        : {}),
    };
  }
  return {
    ...baseEvent,
    event_types: ["task.completed", "task.failed", "task.cancelled"],
    ...(draft.filterEmployeeId ? { filter_employee_id: draft.filterEmployeeId } : {}),
  };
}
