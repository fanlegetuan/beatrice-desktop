/**
 * Pure models and account-isolated persistence for M6 Batch 1 Team Inbox:
 *   - `InboxPage` (`features/team/pages/InboxPage.tsx`)
 *   - `inboxModel` (`features/team/inbox/inboxModel.ts`)
 *   - `InboxSnooze` (`features/team/inbox/InboxSnooze.tsx`)
 *   - `useListColumnWidth` (`features/team/useListColumnWidth.ts`)
 *   - `listRow` (`features/team/components/listRow.ts`)
 */
import { Storage, signal } from "nsh";
import { tr, trVars } from "../i18n";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";
import type { TeamInboxEntry } from "../transport/types";

// ---------------------------------------------------------------------------
// 1. Upstream Constants (`InboxPage.tsx`, `useListColumnWidth.ts`, `InboxSnooze.tsx`)
// ---------------------------------------------------------------------------

/** Upstream `InboxPage.tsx:136-137` & `listRow.ts:13-16`. */
export const INBOX_ROW_HEIGHT = 56; // h-14
export const INBOX_COMPACT_ROW_HEIGHT = 40; // h-10

/** Upstream `InboxPage.tsx:140`: hide split list pane below 1000px when detail is open. */
export const INBOX_NARROW_BREAKPOINT = 1000;

/** Upstream `useListColumnWidth.ts:11`: shared Team list column width bounds. */
export const INBOX_LIST_DEFAULT_WIDTH = 320;
export const INBOX_LIST_MIN_WIDTH = 280;
export const INBOX_LIST_MAX_WIDTH = 480;

/** Upstream `listRow.ts:60`: 46px pane header. */
export const INBOX_LIST_HEADER_HEIGHT = 46;

/** Upstream `InboxSnooze.tsx:17-24`. */
export const INBOX_SNOOZE_PRESETS = [
  { key: "oneHour", hours: 1, days: 0 },
  { key: "threeHours", hours: 3, days: 0 },
  { key: "oneDay", hours: 0, days: 1 },
  { key: "threeDays", hours: 0, days: 3 },
  { key: "oneWeek", hours: 0, days: 7 },
] as const;

export const INBOX_MAX_SNOOZE_DELAY_MS = 366 * 24 * 60 * 60 * 1000;

export type InboxViewTab = "inbox" | "snoozed" | "archived";
export type InboxBulkAction = "mark-all-read" | "archive-all" | "archive-all-read" | "archive-completed";
export type InboxFailureKind =
  | "window"
  | "model_api"
  | "rate_limit"
  | "quota"
  | "auth"
  | "repo"
  | "timeout"
  | "generic";

export const GOAL_CONTRACT_TYPES = new Set([
  "goal_paused",
  "goal_digest",
  "goal_budget_warning",
  "goal_achieved",
]);

export function inboxGroupKey(item: Pick<TeamInboxEntry, "id" | "issue_id" | "type">): string {
  if (item.type && GOAL_CONTRACT_TYPES.has(item.type)) return item.id;
  return item.issue_id || item.id;
}

export interface InboxFilterState {
  unreadOnly: boolean;
  idleOnly: boolean;
  runningOnly: boolean;
  priorities: string[];
  statuses: string[];
  types: string[];
  actors?: string[];
  receivedDates?: string[];
  projects?: string[];
  assignees?: string[];
  labels?: string[];
  dueDates?: string[];
  negated: string[];
}

export const EMPTY_INBOX_FILTERS: InboxFilterState = {
  unreadOnly: false,
  idleOnly: false,
  runningOnly: false,
  priorities: [],
  statuses: [],
  types: [],
  actors: [],
  receivedDates: [],
  projects: [],
  assignees: [],
  labels: [],
  dueDates: [],
  negated: [],
};

/** Upstream `inboxModel.ts:88-89`: canonical actor filter token `<actor_type>:<actor_id>`. */
export function inboxActorFilterKey(item: Pick<TeamInboxEntry, "actor_type" | "actor_id" | "actor_name">): string | null {
  if (item.actor_id && item.actor_id.trim()) {
    return `${item.actor_type?.trim() || "member"}:${item.actor_id.trim()}`;
  }
  if (item.actor_name && item.actor_name.trim()) {
    return `${item.actor_type?.trim() || "member"}:${item.actor_name.trim()}`;
  }
  return null;
}

/** Validates custom snooze datetime against Control Plane rules: `now + 60s <= until <= now + 366d`. */
export function validateCustomSnoozeUntil(
  raw: string | Date,
  nowMs = Date.now(),
): { ok: true; iso: string } | { ok: false; reason: "invalid" | "too_soon" | "too_far" } {
  let parsed: Date;
  if (raw instanceof Date) {
    parsed = raw;
  } else {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: false, reason: "invalid" };
    const normalized = trimmed.replace(/\//g, "-").replace(" ", "T");
    parsed = new Date(normalized);
  }
  const ms = parsed.getTime();
  if (!Number.isFinite(ms)) return { ok: false, reason: "invalid" };
  if (ms < nowMs + 60_000) return { ok: false, reason: "too_soon" };
  if (ms > nowMs + INBOX_MAX_SNOOZE_DELAY_MS) return { ok: false, reason: "too_far" };
  return { ok: true, iso: parsed.toISOString() };
}

const TYPE_GROUP_MAP: Record<string, string> = {
  mentioned: "mention",
  new_comment: "comment",
  reaction_added: "comment",
  issue_assigned: "assign",
  unassigned: "assign",
  assignee_changed: "assign",
  issue_subscribed: "assign",
  review_requested: "review",
  issue_created: "change",
  status_changed: "change",
  priority_changed: "change",
  start_date_changed: "change",
  due_date_changed: "change",
  children_done: "change",
  unblock_resolved: "change",
  task_completed: "run",
  task_failed: "run",
  agent_blocked: "run",
  agent_completed: "run",
};

// ---------------------------------------------------------------------------
// 2. Pure Functions (Exact Upstream Semantics)
// ---------------------------------------------------------------------------

/** Upstream `useListColumnWidth.ts:11`: clamps shared list column width into [280, 480]. */
export function clampInboxListWidth(width: number): number {
  if (!Number.isFinite(width)) return INBOX_LIST_DEFAULT_WIDTH;
  return Math.min(INBOX_LIST_MAX_WIDTH, Math.max(INBOX_LIST_MIN_WIDTH, Math.round(width)));
}

/**
 * Upstream `InboxSnooze.tsx:26-35`:
 * Hours add exact ms; day presets snap late-night/early-morning hours (>=22 or <6) to 09:00 local time.
 */
export function presetSnoozeTime(now: Date, hours: number, days: number): string {
  const time = new Date(now.getTime());
  if (hours > 0) {
    return new Date(time.getTime() + hours * 60 * 60 * 1000).toISOString();
  }
  const hour = time.getHours();
  time.setDate(time.getDate() + days);
  if (hour >= 22 || hour < 6) {
    time.setHours(9, 0, 0, 0);
  }
  return time.toISOString();
}

/** Upstream `inboxModel.ts:175-185`: classifies raw agent failure text into a human-friendly bucket. */
export function classifyInboxFailure(text = ""): InboxFailureKind {
  if (/\[quota\.window_exhausted[\] ]/.test(text)) return "window";
  if (/quota|\b402\b|account balance|insufficient balance|credit balance|余额|额度/i.test(text)) return "quota";
  if (/\b429\b|rate.?limit|too many requests/i.test(text)) return "rate_limit";
  if (/cloning into|fatal: |repository .*not found|could not read from remote|git clone/i.test(text)) return "repo";
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|authentication|invalid.{0,10}(api.?key|token)/i.test(text)) return "auth";
  if (/api error|\b5\d\d\b|overloaded|invalid character '<'/i.test(text)) return "model_api";
  if (/timed? ?out|timeout|inactivity/i.test(text)) return "timeout";
  return "generic";
}

/** Translates a failure kind into upstream human-readable label (uses `{appTitle}` for window quota). */
export function formatInboxFailureLabel(failureText?: string): string {
  const kind = classifyInboxFailure(failureText ?? "");
  switch (kind) {
    case "window":
      return tr("team.inbox.failure.window");
    case "model_api":
      return tr("team.inbox.failure.modelApi");
    case "rate_limit":
      return tr("team.inbox.failure.rateLimit");
    case "quota":
      return tr("team.inbox.failure.quota");
    case "auth":
      return tr("team.inbox.failure.auth");
    case "repo":
      return tr("team.inbox.failure.repo");
    case "timeout":
      return tr("team.inbox.failure.timeout");
    default:
      return tr("team.inbox.failure.generic");
  }
}

const KNOWN_INBOX_TYPE_KEYS = new Set([
  "issue_assigned",
  "issue_subscribed",
  "unassigned",
  "assignee_changed",
  "status_changed",
  "priority_changed",
  "start_date_changed",
  "due_date_changed",
  "mentioned",
  "new_comment",
  "review_requested",
  "task_completed",
  "task_failed",
  "agent_blocked",
  "agent_completed",
  "reaction_added",
  "quick_create_done",
  "quick_create_failed",
  "quick_create_unconfirmed",
  "autopilot_paused",
  "autopilot_quota_exceeded",
  "children_done",
  "unblock_resolved",
  "unblock_request",
  "quota_warning",
  "quota_exhausted",
  "handoff_stalled",
  "goal_paused",
  "goal_achieved",
  "goal_digest",
  "goal_budget_warning",
  "agent_hop_limit",
  "issue_created",
  "snooze_due",
]);

/**
 * Upstream `InboxPage.tsx:183-243` (`detailLabel`):
 * Formats the secondary line of an inbox row from notification type & body.
 *   - `failed`: human-friendly failure label
 *   - `new_comment` / `mentioned`: normalized body text (fallback to type label)
 *   - `goal_digest` / `goal_budget_warning`: first line of body (fallback to type label)
 *   - known typed events: localized `team.inbox.types.<type>`
 *   - unmapped typed events (e.g. `mention`): raw `entry.type` (matches Electron `t('types.'+type)` fallback)
 *   - untyped legacy/demo entries: `entry.summary`
 */
export function formatInboxDetailLabel(entry: TeamInboxEntry): string {
  if (entry.failed) return formatInboxFailureLabel(entry.failure_text);
  const kind = (entry.type ?? "").trim();
  if (!kind) return entry.summary ?? "";
  const d = entry.details ?? null;
  if (kind === "new_comment" || kind === "mentioned") {
    const body = (entry.summary ?? "").replace(/\s+/g, " ").trim();
    if (body) return body;
  } else if (kind === "goal_digest" || kind === "goal_budget_warning") {
    const firstLine = (entry.summary ?? "").split("\n")[0]?.trim();
    if (firstLine) return firstLine;
  } else if (kind === "status_changed" && d && typeof d.to === "string" && d.to.trim()) {
    return `${tr("team.inbox.types.status_changed")} · ${d.to.trim()}`;
  } else if (kind === "priority_changed" && d && typeof d.to === "string" && d.to.trim()) {
    return `${tr("team.inbox.types.priority_changed")} · ${d.to.trim()}`;
  } else if (kind === "snooze_due" && d && typeof d.updates === "number" && d.updates > 0) {
    return `${tr("team.inbox.types.snooze_due")} (${d.updates})`;
  } else if (kind === "reaction_added" && d && typeof d.emoji === "string" && d.emoji.trim()) {
    return `${tr("team.inbox.types.reaction_added")} ${d.emoji.trim()}`;
  } else if (kind === "goal_paused" && d && typeof d.reason === "string" && d.reason.trim()) {
    return `${tr("team.inbox.types.goal_paused")} · ${d.reason.trim()}`;
  } else if (kind === "unblock_request" && d && typeof d.ask === "string" && d.ask.trim()) {
    return d.ask.trim();
  } else if (
    (kind === "quota_warning" || kind === "quota_exhausted") &&
    d &&
    typeof d.used_pct === "number"
  ) {
    return `${tr(`team.inbox.types.${kind}`)} (${Math.round(d.used_pct)}%)`;
  } else if (kind === "children_done" && d && typeof d.total === "number") {
    const stagePart = typeof d.stage === "number" ? `S${d.stage} · ` : "";
    return `${tr("team.inbox.types.children_done")} (${stagePart}${d.total})`;
  } else if ((kind === "start_date_changed" || kind === "due_date_changed") && d && typeof d.to === "string" && d.to.trim()) {
    return `${tr(`team.inbox.types.${kind}`)} · ${d.to.trim().slice(0, 10)}`;
  } else if (
    (kind === "issue_assigned" || kind === "assignee_changed" || kind === "unassigned") &&
    d &&
    typeof d.new_assignee_name === "string" &&
    d.new_assignee_name.trim()
  ) {
    return `${tr(`team.inbox.types.${kind}`)} · ${d.new_assignee_name.trim()}`;
  }
  return KNOWN_INBOX_TYPE_KEYS.has(kind) ? tr(`team.inbox.types.${kind}`) : kind;
}

/** Upstream `InboxPage.tsx:245-254`: relative timestamp formatting with graceful passthrough for non-ISO demo labels. */
export function formatInboxRelativeTime(value: string | undefined, nowMs = Date.now()): string {
  if (!value || !value.trim()) return "";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  const minutes = Math.floor((nowMs - parsed) / 60_000);
  if (minutes < 1) return tr("team.inbox.list.time.justNow");
  if (minutes < 60) return trVars("team.inbox.list.time.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return trVars("team.inbox.list.time.hours", { count: hours });
  return trVars("team.inbox.list.time.days", { count: Math.floor(hours / 24) });
}

/** Upstream `InboxPage.tsx:392`: formats future `snoozed_until` timestamps as local short date+time, never relative ago. */
export function formatInboxSnoozeTime(iso: string | null | undefined, locale = "zh-CN"): string {
  if (!iso || !iso.trim()) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return parsed.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  } catch {
    return parsed.toISOString().slice(0, 16).replace("T", " ");
  }
}

/** Upstream `InboxPage.tsx:1111-1118`: picks next (or previous) visible issue_id when removing the currently open row. */
export function selectAdjacentInboxIssueId(
  visible: readonly TeamInboxEntry[],
  removedIssueId: string,
  currentIssueId: string,
): string {
  if (!removedIssueId || currentIssueId !== removedIssueId) return currentIssueId;
  const idx = visible.findIndex((it) => it.issue_id === removedIssueId);
  if (idx < 0) return "";
  const next = visible[idx + 1] ?? visible[idx - 1];
  return next ? next.issue_id : "";
}

export function toggleFilterToken(list: readonly string[], token: string): string[] {
  return list.includes(token) ? list.filter((v) => v !== token) : [...list, token];
}

export function inboxTypeGroupOf(type?: string): string {
  if (!type) return "system";
  return TYPE_GROUP_MAP[type] ?? "system";
}

/** Upstream `inboxModel.ts:91-97`: counts active filters, ignoring idle/running in archived view. */
export function countInboxFilters(f: InboxFilterState, archived = false): number {
  const activeRunFlags = archived ? 0 : (f.idleOnly ? 1 : 0) + (f.runningOnly ? 1 : 0);
  return (
    (f.unreadOnly ? 1 : 0) +
    activeRunFlags +
    f.priorities.length +
    f.statuses.length +
    f.types.length +
    (f.actors?.length ?? 0) +
    (f.receivedDates?.length ?? 0) +
    (f.projects?.length ?? 0) +
    (f.assignees?.length ?? 0) +
    (f.labels?.length ?? 0) +
    (f.dueDates?.length ?? 0)
  );
}

/**
 * Upstream `inboxModel.ts:140-162`:
 * Filters inbox items with exact `openGroupKey` retention, `pinnedIdleKey` retention, and `negated` exclusion.
 */
export function filterInboxEntries(
  items: readonly TeamInboxEntry[],
  f: InboxFilterState,
  opts: {
    archived?: boolean;
    activeIssueIds?: ReadonlySet<string>;
    pinnedIdleKey?: string | null;
    openGroupKey?: string | null;
  } = {},
): TeamInboxEntry[] {
  const effective: InboxFilterState = opts.archived ? { ...f, idleOnly: false, runningOnly: false } : f;
  const matchDim = (key: string, selected: readonly string[], values: readonly string[]): boolean => {
    if (selected.length === 0) return true;
    const hit = values.some((v) => selected.includes(v));
    return effective.negated.includes(key) ? !hit : hit;
  };
  return items.filter((item) => {
    const gKey = inboxGroupKey(item);
    if (opts.openGroupKey && gKey === opts.openGroupKey) return true;
    if (effective.unreadOnly && !item.unread) return false;
    if (effective.idleOnly) {
      const isIdle = Boolean(item.issue_id) && !opts.activeIssueIds?.has(item.issue_id);
      const isPinned = Boolean(opts.pinnedIdleKey) && gKey === opts.pinnedIdleKey;
      if (!isIdle && !isPinned) return false;
    }
    if (effective.runningOnly) {
      if (!item.issue_id || !opts.activeIssueIds?.has(item.issue_id)) return false;
    }
    const statusValues = [item.status_key, item.status_name]
      .filter((s): s is string => Boolean(s && s.trim()))
      .flatMap((s) => {
        const trimmed = s.trim();
        const lower = trimmed.toLowerCase();
        return lower !== trimmed ? [trimmed, lower] : [trimmed];
      });
    const normalizedSelectedStatuses = effective.statuses.flatMap((s) => {
      const trimmed = s.trim();
      const lower = trimmed.toLowerCase();
      return lower !== trimmed ? [trimmed, lower] : [trimmed];
    });
    if (!matchDim("statuses", normalizedSelectedStatuses, statusValues)) return false;
    if (!matchDim("priorities", effective.priorities, item.priority ? [item.priority] : [])) return false;
    const typeValues = item.type ? [item.type, `group:${inboxTypeGroupOf(item.type)}`] : ["group:system"];
    if (!matchDim("types", effective.types, typeValues)) return false;
    const actorKey = inboxActorFilterKey(item);
    if (!matchDim("actors", effective.actors ?? [], actorKey ? [actorKey] : [])) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// 3. Account-Scoped Persistence (Generation-Guarded)
// ---------------------------------------------------------------------------

const INBOX_COMPACT_SUFFIX = "team.inbox.compact";
const TEAM_LIST_WIDTH_SUFFIX = "team.listWidth";

export const inboxCompactMode = signal<boolean>(false);
export const inboxListWidth = signal<number>(INBOX_LIST_DEFAULT_WIDTH);

let inboxPrefGen = 0;

function compactKey(explicitOwner?: string): string {
  return scopedStorageKey(INBOX_COMPACT_SUFFIX, explicitOwner) ?? `beatrice.${INBOX_COMPACT_SUFFIX}`;
}

function listWidthKey(explicitOwner?: string): string {
  return scopedStorageKey(TEAM_LIST_WIDTH_SUFFIX, explicitOwner) ?? `beatrice.${TEAM_LIST_WIDTH_SUFFIX}`;
}

export async function setInboxCompactPref(compact: boolean, explicitOwner?: string): Promise<boolean> {
  const gen = inboxPrefGen;
  const key = compactKey(explicitOwner);
  inboxCompactMode.set(compact);
  try {
    await Storage.setItem(key, compact ? "1" : "0");
  } catch (err) {
    reportSilentError("team.inbox.compact.save", err);
  }
  return gen === inboxPrefGen ? compact : inboxCompactMode();
}

let inboxListWidthTimer: ReturnType<typeof setTimeout> | null = null;

export async function setInboxListWidthPref(
  width: number,
  explicitOwner?: string,
  opts?: { debounce?: boolean },
): Promise<number> {
  const gen = inboxPrefGen;
  const clamped = clampInboxListWidth(width);
  const key = listWidthKey(explicitOwner);
  inboxListWidth.set(clamped);
  if (opts?.debounce) {
    if (inboxListWidthTimer !== null) clearTimeout(inboxListWidthTimer);
    inboxListWidthTimer = setTimeout(() => {
      inboxListWidthTimer = null;
      if (gen !== inboxPrefGen) return;
      void Storage.setItem(key, String(clamped)).catch((err) =>
        reportSilentError("team.inbox.listWidth.save", err),
      );
    }, 200);
    return clamped;
  }
  if (inboxListWidthTimer !== null) {
    clearTimeout(inboxListWidthTimer);
    inboxListWidthTimer = null;
  }
  try {
    await Storage.setItem(key, String(clamped));
  } catch (err) {
    reportSilentError("team.inbox.listWidth.save", err);
  }
  return gen === inboxPrefGen ? clamped : inboxListWidth();
}

export function mapRawToInboxEntry(raw: Record<string, unknown>): TeamInboxEntry {
  const rawIssueObj =
    raw.issue && typeof raw.issue === "object" ? (raw.issue as Record<string, unknown>) : null;
  const resolvedIssueId =
    typeof raw.issue_id === "string" && raw.issue_id.trim()
      ? raw.issue_id.trim()
      : typeof rawIssueObj?.id === "string" && rawIssueObj.id.trim()
        ? rawIssueObj.id.trim()
        : "";
  const statusKey =
    typeof raw.issue_status === "string" && raw.issue_status.trim()
      ? raw.issue_status.trim()
      : typeof rawIssueObj?.status === "string" && rawIssueObj.status.trim()
        ? rawIssueObj.status.trim()
        : undefined;
  const rawLanding =
    raw.landing && typeof raw.landing === "object"
      ? (raw.landing as Record<string, unknown>)
      : null;
  const landing: TeamInboxEntry["landing"] =
    rawLanding &&
    (rawLanding.kind === "comment" || rawLanding.kind === "run") &&
    typeof rawLanding.id === "string" &&
    rawLanding.id.trim()
      ? { kind: rawLanding.kind, id: rawLanding.id.trim() }
      : null;
  return {
    id: String(raw.id ?? ""),
    issue_id: resolvedIssueId,
    title: String(raw.issue_title ?? raw.goal_title ?? raw.title ?? raw.id ?? "Notification"),
    identifier: String(raw.issue_identifier ?? raw.identifier ?? (raw.goal_id ? "GOAL" : "TEAM")),
    status_name: String(raw.status_name ?? statusKey ?? "Archived"),
    status_key: statusKey,
    status_category: typeof raw.issue_status_category === "string" ? raw.issue_status_category : null,
    priority: (raw.issue_priority as TeamInboxEntry["priority"]) ?? "medium",
    unread: raw.read === false || raw.unread === true,
    summary: String(raw.body ?? raw.summary ?? raw.archived_at ?? ""),
    updated_at: String(raw.snoozed_until ?? raw.created_at ?? raw.archived_at ?? ""),
    type: typeof raw.type === "string" ? raw.type : undefined,
    actor_type: typeof raw.actor_type === "string" ? raw.actor_type : null,
    actor_id: typeof raw.actor_id === "string" ? raw.actor_id : null,
    actor_name: typeof raw.actor_name === "string" ? raw.actor_name : undefined,
    failed: Boolean(raw.failed),
    failure_text: typeof raw.failure_text === "string" ? raw.failure_text : undefined,
    snoozed_until: typeof raw.snoozed_until === "string" ? raw.snoozed_until : null,
    can_unsubscribe_archive: Boolean(raw.can_unsubscribe_archive),
    goal_id:
      typeof raw.goal_id === "string" && raw.goal_id.trim()
        ? raw.goal_id.trim()
        : raw.details && typeof (raw.details as Record<string, unknown>).goal_id === "string"
          ? String((raw.details as Record<string, unknown>).goal_id).trim() || null
          : null,
    goal_title: typeof raw.goal_title === "string" ? raw.goal_title : null,
    goal_status: typeof raw.goal_status === "string" ? raw.goal_status : null,
    details: raw.details && typeof raw.details === "object" ? (raw.details as Record<string, unknown>) : null,
    landing,
  };
}

export function resetTeamInboxPrefs(): void {
  inboxPrefGen += 1;
  inboxCompactMode.set(false);
  inboxListWidth.set(INBOX_LIST_DEFAULT_WIDTH);
}

export async function loadTeamInboxPrefs(explicitOwner?: string): Promise<void> {
  const gen = ++inboxPrefGen;
  const cKey = compactKey(explicitOwner);
  const wKey = listWidthKey(explicitOwner);
  try {
    const [rawCompact, rawWidth] = await Promise.all([Storage.getItem(cKey), Storage.getItem(wKey)]);
    if (gen !== inboxPrefGen) return;
    inboxCompactMode.set(rawCompact === "1");
    inboxListWidth.set(rawWidth ? clampInboxListWidth(Number(rawWidth)) : INBOX_LIST_DEFAULT_WIDTH);
  } catch (err) {
    reportSilentError("team.inbox.prefs.load", err);
  }
}
