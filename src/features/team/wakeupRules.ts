/**
 * [INPUT]:  A wakeup rule of an issue.
 * [OUTPUT]: How it stands (`wakeupState`), whether it still counts (`isCurrentWakeup`), what can be done with it (`controlOf`), and the line
 *           below its name (`ruleSummary`).
 * [POS]:    `src/features/team/`, no parts of the interface; for `IssueWakeupsSection.tsx`. Upstream: `wakeups/model.ts`.
 */
import { currentLocale, tr, trVars } from "../../i18n";
import type { TeamIssueWakeup } from "../../transport/types";
import { timeOf } from "./wakeupText";

const UNDER_WAY = new Set(["queued", "deferred", "dispatched", "running", "waiting_local_directory"]);
export const isRunGoing = (status: string | null | undefined): boolean => UNDER_WAY.has(status ?? "");
export const isCurrentWakeup = (rule: TeamIssueWakeup): boolean => rule.enabled || isRunGoing(rule.last_run_status);

const isOver = (iso: string | null | undefined, now: number): boolean => !iso || Date.parse(iso) <= now;

export type WakeupState = "issue_closed" | "waiting" | "scheduled" | "paused" | "timed_out" | "disabled" | "triggered" | "expired" | "inactive";

export function wakeupState(rule: TeamIssueWakeup, closed: boolean, now = Date.now()): WakeupState {
  if (closed) return "issue_closed";
  if (rule.enabled) return rule.kind === "event" ? "waiting" : "scheduled";
  if (rule.paused_reason) return "paused";
  if (rule.timed_out_at) return "timed_out";
  if (rule.disabled_at) return "disabled";
  if (rule.last_run_id) return "triggered";
  return rule.kind === "at" && rule.next_fire_at && isOver(rule.next_fire_at, now) ? "expired" : "inactive";
}

/** A rule that has had its turn cannot simply be turned on: it gets another one, a rule of time with a new time. */
export function controlOf(rule: TeamIssueWakeup, closed: boolean, now = Date.now()): "switch" | "withdraw" | "reschedule" | "resubscribe" {
  if (rule.enabled || closed) return "switch";
  if (!rule.disabled_at && ["queued", "deferred"].includes(rule.last_run_status ?? "")) return "withdraw";
  const used = rule.mode === "once" && (!rule.disabled_at || Boolean(rule.last_run_id));
  if (!used && !(rule.kind === "at" && isOver(rule.next_fire_at, now))) return "switch";
  return rule.kind === "at" ? "reschedule" : "resubscribe";
}

/** `null` once it is over. */
export function remaining(iso: string, now = Date.now()): string | null {
  const minutes = Math.ceil((Date.parse(iso) - now) / 60_000);
  if (!(minutes > 0)) return null;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 3) return trVars("teamWakeups.remaining_days", { days });
  if (days >= 1) return trVars("teamWakeups.remaining_days_hours", { days, hours: hours % 24 });
  return hours >= 1 ? trVars("teamWakeups.remaining_hours", { hours }) : trVars("teamWakeups.remaining_minutes", { minutes });
}

function ending(rule: TeamIssueWakeup, now: number): string | null {
  if (!rule.enabled || !rule.expires_at) return null;
  if (rule.kind === "event" || rule.expiry_seconds) return remaining(rule.expires_at, now);
  return trVars("teamWakeups.until_date", { date: new Date(rule.expires_at).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" }) });
}

/** Whom it wakes, once or again and again or when next, and how long it still lasts. */
export function ruleSummary(rule: TeamIssueWakeup, closed: boolean, now = Date.now()): string {
  const state = wakeupState(rule, closed, now);
  const told = state === "scheduled" && rule.next_fire_at ? trVars("teamWakeups.next_at", { time: timeOf(rule.next_fire_at) }) : tr(`teamWakeups.rule_states.${state}`);
  const happens = rule.kind === "event" || rule.kind === "at";
  return [
    trVars("teamWakeups.wake_agent", { agent: rule.employee_name ?? "" }),
    happens ? tr(rule.mode === "once" ? "teamWakeups.once" : "teamWakeups.continuous") : told,
    !rule.enabled && happens && told,
    !closed && ending(rule, now),
  ]
    .filter(Boolean)
    .join(" · ");
}
