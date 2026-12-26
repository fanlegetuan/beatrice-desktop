/**
 * [INPUT]:  A wakeup rule, and names for the ids in it.
 * [OUTPUT]: `waitingText`: what it waits for in a few words ("waiting for Eve's reply"); `describeTrigger`: when it goes off, as a sentence;
 *           `awaitsReplyFrom`: whether it waits for somebody's own answer.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `wakeups/model.ts`, `wakeups/useConditionNames.ts`.
 */
import { currentLocale, tr, trVars } from "../../i18n";
import type { WakeupCondition, WakeupPreview } from "../../transport/team/wakeupCuesApi";
import { formatHumanCron } from "./orgPagesModel";

/** Those an id is not known to give nothing; it is shown as it is. */
export interface ConditionNames {
  actor: (type: string, id: string) => string | undefined;
  status: (key: string) => string | undefined;
  label: (id: string) => string | undefined;
  property: (id: string, value: unknown) => { name: string; value: string } | undefined;
}

const RUN_END = ["task.completed", "task.failed", "task.cancelled"];
const PULL_REQUEST = { checks_finished: "pr_checks", merged: "pr_merged", conflicts: "pr_conflicts" } as const;

/** `cond` says when a rule goes off, `wait` what is waited for. */
const textOf = (kind: "cond" | "wait", key: string, vars: Record<string, string | number> = {}): string => trVars(kind === "cond" ? `teamWakeups.cond.${key}` : `teamWakeups.wait.${key}`, vars);

/** Today by its time, another day with its date. */
export function timeOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const now = new Date();
  return at.toLocaleString(currentLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    ...(at.toDateString() === now.toDateString() ? {} : { month: "short", day: "numeric" }),
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function conditionText(kind: "cond" | "wait", condition: WakeupCondition, names: ConditionNames): string {
  switch (condition.type) {
    case "children_done":
      return condition.stage ? textOf(kind, "children_stage", { stage: condition.stage }) : textOf(kind, "children_all");
    case "pull_request":
      return textOf(kind, `${PULL_REQUEST[condition.event]}`);
    case "other_issue":
      return textOf(kind, `other_${condition.state}`, { issue: condition.identifier || tr("teamWakeups.cond.another_issue") });
    case "issue_field":
      break;
  }
  if (condition.field === "status") return textOf(kind, "status", { status: names.status(condition.value) ?? condition.value });
  if (condition.field === "assignee") return textOf(kind, "assignee", { name: names.actor(condition.assignee_type, condition.assignee_id) ?? condition.assignee_id });
  if (condition.field === "label") return textOf(kind, "label", { label: names.label(condition.label_id) ?? condition.label_id });
  const property = names.property(condition.property_id, condition.value);
  return textOf(kind, "property", { property: property?.name ?? condition.property_id, value: property?.value ?? String(condition.value) });
}

function eventText(event: string, agent: string): string {
  const key = `teamWakeups.conditions.${event.replace(/^task\./, "run.").replace(".", "_")}`;
  const text = trVars(key, { agent });
  return text === key ? trVars("teamWakeups.unknown_event", { event }) : text;
}

export function describeTrigger(rule: WakeupPreview, names: ConditionNames): string {
  if (rule.condition) return conditionText("cond", rule.condition, names);
  if (rule.kind === "every") {
    const seconds = rule.interval_seconds ?? 0;
    if (seconds === 3600) return tr("teamWakeups.hourly");
    return seconds % 3600 === 0 ? trVars("teamWakeups.every_hours", { hours: seconds / 3600 }) : trVars("teamWakeups.every_minutes", { minutes: Math.round(seconds / 60) });
  }
  if (rule.kind === "cron") {
    if (rule.cron_expression === "0 9 * * *") return tr("teamWakeups.daily");
    if (rule.cron_expression === "0 9 * * 1-5") return tr("teamWakeups.weekdays");
    return formatHumanCron(rule.cron_expression, rule.timezone, { includeTimezone: true });
  }
  if (rule.kind === "at") return rule.next_fire_at ? trVars("teamWakeups.at_time", { time: timeOf(rule.next_fire_at) }) : tr("teamWakeups.scheduled_time");
  const events = rule.event_types ?? [];
  const agent = rule.filter_employee_name || tr("teamWakeups.agent_subject");
  if (events.length === RUN_END.length && RUN_END.every((event) => events.includes(event))) return trVars("teamWakeups.conditions.run_end", { agent });
  const first = events[0] ? eventText(events[0], agent) : "";
  const all = events.length > 1 ? `${first} ${trVars("teamWakeups.more_events", { count: events.length - 1 })}` : first;
  return rule.filter_actor_type ? trVars("teamWakeups.by_actor", { condition: all, agent: rule.filter_actor_name || rule.filter_actor_id || "" }) : all;
}

export function waitingText(rule: WakeupPreview, names: ConditionNames): string {
  if (rule.condition) return conditionText("wait", rule.condition, names);
  if (rule.kind !== "event") return rule.next_fire_at ? trVars("teamWakeups.wait.time", { time: timeOf(rule.next_fire_at), agent: rule.employee_name }) : describeTrigger(rule, names);
  const events = rule.event_types ?? [];
  if (events.length === 1 && events[0] === "comment.created") {
    if (!rule.filter_actor_type) return tr("teamWakeups.wait.reply_any");
    return trVars("teamWakeups.wait.reply_from", { name: rule.filter_actor_name || names.actor(rule.filter_actor_type, rule.filter_actor_id ?? "") || "" });
  }
  if (events.length > 0 && events.every((event) => RUN_END.includes(event))) return rule.filter_employee_name ? trVars("teamWakeups.wait.run_end", { agent: rule.filter_employee_name }) : tr("teamWakeups.wait.run_end_any");
  return tr("teamWakeups.wait.event");
}

export function awaitsReplyFrom(rule: WakeupPreview, userId: string | null | undefined): boolean {
  const events = rule.event_types ?? [];
  return Boolean(userId) && rule.kind === "event" && !rule.condition && events.length === 1 && events[0] === "comment.created" && rule.filter_actor_type === "member" && rule.filter_actor_id === userId;
}
