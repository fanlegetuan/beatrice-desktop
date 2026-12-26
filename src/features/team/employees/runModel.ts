/**
 * [INPUT]:  The runs of a digital employee as the server lists them.
 * [OUTPUT]: Which are under way and which ended, their names, times and states in words.
 * [POS]:    `src/features/team/employees/`, no parts of the interface. Upstream: `employees/EmployeeRuns.tsx`.
 */
import { isChinese, tr, trVars, zhText } from "../../../i18n";
import { localizedDuration } from "../../solo/workGroupModel";

export interface EmployeeRun {
  id: string;
  employee_id: string;
  status: string;
  kind: string;
  trigger_source: string;
  trigger_summary: string;
  issue_id: string | null;
  issue_identifier: string;
  issue_title: string;
  chat_id: string | null;
  chat_title: string;
  /** In a project this user may not see: only that it ran. */
  restricted: boolean;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  tokens: number;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const orNull = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export function readRun(raw: Record<string, unknown>): EmployeeRun {
  const usage = (raw.usage && typeof raw.usage === "object" ? raw.usage : {}) as Record<string, unknown>;
  return {
    id: text(raw.id),
    employee_id: text(raw.employee_id),
    status: text(raw.status),
    kind: text(raw.kind) || "issue",
    trigger_source: text(raw.trigger_source),
    trigger_summary: text(raw.trigger_summary),
    issue_id: orNull(raw.issue_id),
    issue_identifier: text(raw.issue_identifier),
    issue_title: text(raw.issue_title),
    chat_id: orNull(raw.chat_id),
    chat_title: text(raw.chat_title),
    restricted: raw.restricted === true,
    created_at: text(raw.created_at),
    started_at: orNull(raw.started_at),
    completed_at: orNull(raw.completed_at),
    tokens: ["input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens"].reduce((sum, key) => sum + (Number(usage[key]) || 0), 0),
  };
}

/** Upstream `issues/types.ts` `ACTIVE_RUN_STATUSES`. */
const ACTIVE = new Set(["deferred", "queued", "dispatched", "waiting_local_directory", "running"]);
export const isActive = (run: Pick<EmployeeRun, "status">): boolean => ACTIVE.has(run.status);

const rank = (run: EmployeeRun): number => (run.status === "running" ? 0 : run.status === "dispatched" || run.status === "waiting_local_directory" ? 1 : 2);

/** Under way: those that work first, then the oldest. Ended: the latest first. */
export function splitRuns(runs: readonly EmployeeRun[]): { active: EmployeeRun[]; done: EmployeeRun[] } {
  return {
    active: runs.filter(isActive).sort((a, b) => rank(a) - rank(b) || a.created_at.localeCompare(b.created_at)),
    done: runs.filter((run) => !isActive(run)).sort((a, b) => (b.completed_at ?? b.created_at).localeCompare(a.completed_at ?? a.created_at)),
  };
}

export const RUN_FILTERS = ["all", "active", "failed", "completed"] as const;
export type RunFilter = (typeof RUN_FILTERS)[number];
export const runsFor = (runs: readonly EmployeeRun[], filter: RunFilter): EmployeeRun[] =>
  runs.filter((run) => (filter === "all" ? true : filter === "active" ? isActive(run) : run.status === filter));

/** Mentions read as the names they stand for. */
const plain = (summary: string): string =>
  summary
    .replace(/\[((?:[^\]\\]|\\.)+)\]\((?:mention|slash):\/\/[^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

export function runTitle(run: EmployeeRun): string {
  if (run.restricted) return tr("teamEmployees.runs.privateProject");
  return run.issue_title || run.chat_title || plain(run.trigger_summary) || tr(`teamEmployees.runKind.${run.kind}`, run.kind);
}

export const runTrigger = (run: EmployeeRun): string => tr(`teamRuns.trigger.${run.trigger_source}`, run.trigger_source);
export const runStatus = (status: string): string => tr(`teamRuns.status.${status}`, status);

export function runDuration(run: Pick<EmployeeRun, "started_at" | "completed_at">, now: number): string {
  const start = Date.parse(run.started_at ?? "");
  const end = run.completed_at ? Date.parse(run.completed_at) : now;
  return Number.isNaN(start) || Number.isNaN(end) ? "—" : localizedDuration(Math.max(0, end - start));
}

const two = (value: number): string => String(value).padStart(2, "0");

/** "12月22日 14:42" */
export function shortTime(raw: string | null | undefined): string {
  const at = new Date(raw ?? "");
  if (Number.isNaN(at.getTime())) return "";
  const clock = `${two(at.getHours())}:${two(at.getMinutes())}`;
  if (isChinese()) return `${zhText(`${at.getMonth() + 1}月${at.getDate()}日`)} ${clock}`;
  return `${at.toLocaleString("en-US", { month: "short" })} ${at.getDate()}, ${clock}`;
}

export const runTime = (run: EmployeeRun): string => shortTime(run.completed_at ?? run.started_at ?? run.created_at);

export type Tone = "orange" | "green" | "red" | "gray";
export const runTone = (status: string): Tone =>
  status === "running" || status === "dispatched" ? "orange" : status === "completed" ? "green" : status === "failed" ? "red" : "gray";

export interface Workload {
  state: "working" | "queued" | "idle";
  running: number;
  queued: number;
}

/** `limit` tells how many it may do at once. */
export function workloadText(load: Workload, limit?: number): string {
  if (load.state === "working") {
    return limit ? trVars("teamEmployees.workload.runningOf", { n: load.running, max: limit }) : trVars("teamEmployees.workload.working", { n: load.running });
  }
  return load.state === "queued" ? trVars("teamEmployees.workload.queued", { n: load.queued }) : tr("teamEmployees.workload.idle");
}
