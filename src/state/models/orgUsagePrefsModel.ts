/**
 * INPUT:  Space usage totals, viewer timezone, human cron/wakeup descriptors, and `Storage`
 * OUTPUT: Team usage aggregations/chart scales/formatters, human cron/date formatters, and account-isolated org-page list view persistence
 * POS:    L4 usage & persistence model module (`src/state/models/`, re-exported by `orgPagesModel.ts`)
 */
import { Storage, signal } from "nsh";
import { zhText } from "../../i18n";
import type { SpaceUsageTotalsFields } from "../../transport/teamP1Client";
import { reportSilentError } from "../diagnosticsStore";
import { scopedStorageKey } from "../persistence";
import { effectiveTeamTimezone } from "../teamTimezone";
import {
  DEFAULT_AUTOPILOT_LIST_VIEW,
  DEFAULT_PROJECT_LIST_VIEW,
  DEFAULT_SKILL_LIST_VIEW,
  DEFAULT_SQUAD_LIST_VIEW,
  type AutopilotListViewPrefs,
  type ListFilters,
  type ProjectListViewPrefs,
  type SkillListViewPrefs,
  type SquadListViewPrefs,
} from "./orgDirectoryModel";

// ---------------------------------------------------------------------------
// 1. Usage (`UsagePage.tsx`, `usage/model.ts`)
// ---------------------------------------------------------------------------

export const USAGE_TIME_RANGES = [1, 7, 30, 90, 180] as const;
export type UsageTimeRange = (typeof USAGE_TIME_RANGES)[number];
export type UsageMetric = "cost" | "tokens" | "time" | "runs";
export type UsageGrain = "daily" | "weekly";

export const USAGE_MIN_RATE_SAMPLE = 10;
export const USAGE_RESTRICTED_ID = "__restricted__";
export const USAGE_HIDDEN_CAUSES = [
  "restricted_employee",
  "private_chat",
  "private_project",
  "deleted_chat",
  "limit",
] as const;

/** Upstream `UsagePage.tsx:74-78`. */
export function grainsForDays(days: number): readonly UsageGrain[] {
  if (days <= 7) return ["daily"];
  if (days >= 180) return ["weekly"];
  return ["daily", "weekly"];
}

export function totalUsageTokens(
  u: Pick<SpaceUsageTotalsFields, "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_creation_tokens">,
): number {
  return (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_tokens ?? 0) + (u.cache_creation_tokens ?? 0);
}

export interface NormalizedUsageTotals {
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  total_seconds: number;
  run_count: number;
  failed_count: number;
  cancelled_count: number;
  issue_count: number;
}

export function sumUsageTotals(rows: ReadonlyArray<SpaceUsageTotalsFields>): NormalizedUsageTotals {
  const out: NormalizedUsageTotals = {
    cost_usd: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    total_seconds: 0,
    run_count: 0,
    failed_count: 0,
    cancelled_count: 0,
    issue_count: 0,
  };
  for (const r of rows) {
    out.cost_usd += r.cost_usd ?? 0;
    out.input_tokens += r.input_tokens ?? 0;
    out.output_tokens += r.output_tokens ?? 0;
    out.cache_read_tokens += r.cache_read_tokens ?? 0;
    out.cache_creation_tokens += r.cache_creation_tokens ?? 0;
    out.total_seconds += r.total_seconds ?? 0;
    out.run_count += r.run_count ?? 0;
    out.failed_count += r.failed_count ?? 0;
    out.cancelled_count += r.cancelled_count ?? 0;
    out.issue_count += r.issue_count ?? 0;
  }
  return out;
}

export function usageMetricValue(metric: UsageMetric, u: SpaceUsageTotalsFields | undefined): number {
  if (!u) return 0;
  if (metric === "cost") return u.cost_usd ?? 0;
  if (metric === "tokens") return totalUsageTokens(u);
  if (metric === "time") return u.total_seconds ?? 0;
  return u.run_count ?? 0;
}

/** Upstream `UsagePage.tsx:261,289`: tokens -> cost -> time -> runs. */
export function defaultUsageMetric(totals: NormalizedUsageTotals): UsageMetric {
  const order: UsageMetric[] = ["tokens", "cost", "time", "runs"];
  return order.find((m) => usageMetricValue(m, totals) > 0) ?? "tokens";
}

export function runBreakdownParts(u: SpaceUsageTotalsFields | undefined): [number, number, number] {
  if (!u) return [0, 0, 0];
  const failed = u.failed_count ?? 0;
  const cancelled = u.cancelled_count ?? 0;
  const completed = Math.max(0, (u.run_count ?? 0) - failed - cancelled);
  return [completed, failed, cancelled];
}

export interface UsageBucket {
  key: string;
  label: string;
  value: number;
  parts?: [number, number, number];
}

const FALLBACK_TZ_OFFSET_MINUTES: Record<string, number> = {
  UTC: 0,
  GMT: 0,
  "Asia/Shanghai": 8 * 60,
  "Asia/Hong_Kong": 8 * 60,
  "Asia/Taipei": 8 * 60,
  "Asia/Singapore": 8 * 60,
  "Asia/Tokyo": 9 * 60,
  "Asia/Seoul": 9 * 60,
};

/** Upstream `usage/model.ts:139-144`: calendar day keys in viewer timezone (ascending). */
export function dayKeysWindow(days: number, today = new Date(), tz?: string): string[] {
  let y = today.getFullYear();
  let m = today.getMonth() + 1;
  let d = today.getDate();
  let resolved = false;
  const viewerTz = tz?.trim() || effectiveTeamTimezone();
  if (viewerTz && typeof Intl !== "undefined") {
    try {
      const fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: viewerTz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const resolvedTz = fmt.resolvedOptions?.().timeZone;
      if (!tz || !resolvedTz || resolvedTz === viewerTz || (viewerTz === "UTC" && resolvedTz === "UTC")) {
        const parts = fmt.formatToParts(today);
        const py = Number(parts.find((p) => p.type === "year")?.value);
        const pm = Number(parts.find((p) => p.type === "month")?.value);
        const pd = Number(parts.find((p) => p.type === "day")?.value);
        if (Number.isFinite(py) && Number.isFinite(pm) && Number.isFinite(pd)) {
          y = py;
          m = pm;
          d = pd;
          resolved = true;
        }
      }
    } catch {
      // Fall through to deterministic fallback below
    }
  }
  if (!resolved && tz && Object.prototype.hasOwnProperty.call(FALLBACK_TZ_OFFSET_MINUTES, tz)) {
    const shifted = new Date(today.getTime() + FALLBACK_TZ_OFFSET_MINUTES[tz] * 60_000);
    y = shifted.getUTCFullYear();
    m = shifted.getUTCMonth() + 1;
    d = shifted.getUTCDate();
  }
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    keys.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  }
  return keys;
}

export function bucketizeUsage(
  keys: ReadonlyArray<string>,
  valueOf: (date: string) => number,
  grain: UsageGrain,
  partsOf?: (date: string) => [number, number, number],
): UsageBucket[] {
  const chunks =
    grain === "daily"
      ? keys.map((k) => [k])
      : Array.from({ length: Math.ceil(keys.length / 7) }, (_, i) => keys.slice(i * 7, i * 7 + 7));
  return chunks.map((chunk) => {
    const value = chunk.reduce((sum, k) => sum + valueOf(k), 0);
    if (!partsOf) return { key: chunk[0], label: chunk[0].slice(5), value };
    const parts: [number, number, number] = [0, 0, 0];
    for (const k of chunk) {
      const p = partsOf(k);
      parts[0] += p[0];
      parts[1] += p[1];
      parts[2] += p[2];
    }
    return { key: chunk[0], label: chunk[0].slice(5), value, parts };
  });
}

/** Upstream `usage/model.ts:181-186`: sort by failed count or failure rate (MIN_RATE_SAMPLE = 10 sinks low-sample rows). */
export function sortFailureOffenders<T extends { failed: number; total: number }>(
  rows: ReadonlyArray<T>,
  by: "failed" | "rate",
): T[] {
  const rate = (r: T) => (r.total > 0 ? r.failed / r.total : 0);
  if (by === "failed") return [...rows].sort((a, b) => b.failed - a.failed || rate(b) - rate(a));
  const sample = (r: T) => (r.total >= USAGE_MIN_RATE_SAMPLE ? 0 : 1);
  return [...rows].sort((a, b) => sample(a) - sample(b) || rate(b) - rate(a) || b.failed - a.failed);
}

/** Upstream `usage/model.ts:198-218`. */
export function niceUsageScale(max: number, integer = false): { top: number; ticks: number[] } {
  if (!(max > 0)) return { top: 0, ticks: [] };
  const raw = max / 3;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const steps = (integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).map((m) => m * pow);
  let step = steps.find((v) => v >= raw) ?? 10 * pow;
  if (integer) step = Math.max(1, Math.round(step));
  const n = Math.max(2, Math.ceil(max / step - 1e-9));
  const ticks = Array.from({ length: n }, (_, i) => Number(((i + 1) * step).toPrecision(12)));
  return { top: ticks[n - 1], ticks };
}

export function formatCompactTokens(n: number): string {
  if (!(n > 0)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatUsageUsd(n: number): string {
  if (!(n > 0)) return "—";
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function formatUsageDuration(seconds: number, isZh: boolean): string {
  if (!(seconds > 0)) return "—";
  if (seconds < 60) return isZh ? zhText("<1 分钟") : "<1m";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return isZh ? zhText(`${h} 小时 ${m} 分钟`) : `${h}h ${m}m`;
  return isZh ? zhText(`${m} 分钟`) : `${m}m`;
}

export function formatTeamRunStatus(
  status: string | null | undefined,
  trFn: (k: string, fb?: string) => string,
): string {
  const norm = (status ?? "").trim().toLowerCase();
  if (!norm) return trFn("team.run.status.idle", "—");
  return trFn(`team.run.status.${norm}`, status ?? "—");
}

export function durationScale(
  maxSec: number,
  isZh: boolean,
): { top: number; ticks: number[]; format: (sec: number) => string } {
  if (!(maxSec > 0)) return { top: 0, ticks: [], format: () => "—" };
  const unit = maxSec >= 7200 ? 3600 : maxSec >= 120 ? 60 : 1;
  const suffix = unit === 3600 ? (isZh ? "小时" : "h") : unit === 60 ? (isZh ? "分钟" : "m") : isZh ? "秒" : "s";
  const scaled = niceUsageScale(maxSec / unit, true);
  return {
    top: scaled.top * unit,
    ticks: scaled.ticks.map((t) => t * unit),
    format: (sec: number) => {
      if (!(sec > 0)) return "0";
      const val = Math.round(sec / unit);
      return `${val}${isZh ? " " : ""}${suffix}`;
    },
  };
}

export function formatTeamFailureReason(
  reason: string | null | undefined,
  trFn: (k: string, fb?: string) => string,
): string {
  const norm = (reason ?? "").trim().toLowerCase();
  if (!norm) return trFn("team.run.failure.unknown", "Unknown");
  const stripped = norm.replace(/^agent_error[.:]/, "").replace(/\./g, "_");
  const underscored = norm.replace(/\./g, "_");
  return trFn(
    `team.run.failure.${stripped}`,
    trFn(`team.run.failure.${underscored}`, trFn(`team.run.failure.${norm}`, reason ?? "")),
  );
}

export function formatTeamTimestamp(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Preserve human-friendly relative strings (e.g. "2m ago", "刚刚")
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed.slice(0, 10);
  const d = new Date(parsed);
  const now = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear()) {
    return `${mm}-${dd} ${hh}:${mi}`;
  }
  return `${d.getFullYear()}-${mm}-${dd}`;
}

// ---------------------------------------------------------------------------
// 2. Account-Isolated Persistence (`projects / autopilots / squads / skills`)
// ---------------------------------------------------------------------------

const STORAGE_PROJECTS_VIEW = "team.org.projectsViewBySpace.v1";
const STORAGE_AUTOPILOTS_VIEW = "team.org.autopilotsViewBySpace.v1";
const STORAGE_SQUADS_VIEW = "team.org.squadsViewBySpace.v1";
const STORAGE_SKILLS_VIEW = "team.org.skillsViewBySpace.v1";

export const projectViewBySpace = signal<Record<string, ProjectListViewPrefs>>({});
export const autopilotViewBySpace = signal<Record<string, AutopilotListViewPrefs>>({});
export const squadViewBySpace = signal<Record<string, SquadListViewPrefs>>({});
export const skillViewBySpace = signal<Record<string, SkillListViewPrefs>>({});
let orgPrefsLoadGen = 0;

/** Earlier versions kept one value of each property under a name of its own. */
function readListView<V extends { filters: ListFilters }>(
  standard: V,
  kept: V | undefined,
  before: Readonly<Record<string, string>>,
): V {
  if (!kept || kept.filters) return kept ?? standard;
  const old = kept as unknown as Record<string, unknown>;
  const filters = Object.fromEntries(
    Object.entries(before).flatMap(([name, key]) =>
      typeof old[name] === "string" && old[name] ? [[key, [old[name]]]] : [],
    ),
  );
  return { ...standard, ...kept, filters };
}

export function getProjectListView(spaceId: string): ProjectListViewPrefs {
  return readListView(DEFAULT_PROJECT_LIST_VIEW, projectViewBySpace()[spaceId], {
    statusFilter: "status",
    priorityFilter: "priority",
  });
}

export function getAutopilotListView(spaceId: string): AutopilotListViewPrefs {
  return readListView(DEFAULT_AUTOPILOT_LIST_VIEW, autopilotViewBySpace()[spaceId], {
    modeFilter: "mode",
    triggerFilter: "trigger",
  });
}

export function getSquadListView(spaceId: string): SquadListViewPrefs {
  return readListView(DEFAULT_SQUAD_LIST_VIEW, squadViewBySpace()[spaceId], { leaderFilter: "leader" });
}

export function getSkillListView(spaceId: string): SkillListViewPrefs {
  return readListView(DEFAULT_SKILL_LIST_VIEW, skillViewBySpace()[spaceId], {
    usageFilter: "usage",
    originFilter: "origin",
    creatorFilter: "creator",
    labelFilter: "label",
  });
}

async function persistMap(suffix: string, map: Record<string, unknown>, ownerOverride?: string): Promise<void> {
  const key = scopedStorageKey(suffix, ownerOverride);
  if (!key) return;
  try {
    await Storage.setItem(key, JSON.stringify(map));
  } catch (err) {
    reportSilentError("features.team.orgPagesModel.persist", err);
  }
}

export async function saveProjectListView(
  spaceId: string,
  view: ProjectListViewPrefs,
  ownerOverride?: string,
): Promise<void> {
  if (!spaceId) return;
  const next = { ...projectViewBySpace(), [spaceId]: view };
  projectViewBySpace.set(next);
  await persistMap(STORAGE_PROJECTS_VIEW, next, ownerOverride);
}

export async function saveAutopilotListView(
  spaceId: string,
  view: AutopilotListViewPrefs,
  ownerOverride?: string,
): Promise<void> {
  if (!spaceId) return;
  const next = { ...autopilotViewBySpace(), [spaceId]: view };
  autopilotViewBySpace.set(next);
  await persistMap(STORAGE_AUTOPILOTS_VIEW, next, ownerOverride);
}

export async function saveSquadListView(
  spaceId: string,
  view: SquadListViewPrefs,
  ownerOverride?: string,
): Promise<void> {
  if (!spaceId) return;
  const next = { ...squadViewBySpace(), [spaceId]: view };
  squadViewBySpace.set(next);
  await persistMap(STORAGE_SQUADS_VIEW, next, ownerOverride);
}

export async function saveSkillListView(
  spaceId: string,
  view: SkillListViewPrefs,
  ownerOverride?: string,
): Promise<void> {
  if (!spaceId) return;
  const next = { ...skillViewBySpace(), [spaceId]: view };
  skillViewBySpace.set(next);
  await persistMap(STORAGE_SKILLS_VIEW, next, ownerOverride);
}

export async function loadOrgPagesPrefs(ownerOverride?: string): Promise<void> {
  const gen = ++orgPrefsLoadGen;
  const readObj = async <T,>(suffix: string): Promise<Record<string, T>> => {
    const key = scopedStorageKey(suffix, ownerOverride);
    if (!key) return {};
    try {
      const raw = await Storage.getItem(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, T>)
        : {};
    } catch (err) {
      reportSilentError("features.team.orgPagesModel.load", err);
      return {};
    }
  };
  const [pv, av, sqv, skv] = await Promise.all([
    readObj<ProjectListViewPrefs>(STORAGE_PROJECTS_VIEW),
    readObj<AutopilotListViewPrefs>(STORAGE_AUTOPILOTS_VIEW),
    readObj<SquadListViewPrefs>(STORAGE_SQUADS_VIEW),
    readObj<SkillListViewPrefs>(STORAGE_SKILLS_VIEW),
  ]);
  if (gen !== orgPrefsLoadGen) return;
  projectViewBySpace.set(pv);
  autopilotViewBySpace.set(av);
  squadViewBySpace.set(sqv);
  skillViewBySpace.set(skv);
}

export function resetOrgPagesPrefs(): void {
  orgPrefsLoadGen += 1;
  projectViewBySpace.set({});
  autopilotViewBySpace.set({});
  squadViewBySpace.set({});
  skillViewBySpace.set({});
}

// ---------------------------------------------------------------------------
// 3. Human Date/Time, Timezone City, Cron & Wakeup Formatters
// ---------------------------------------------------------------------------

const TIMEZONE_CITY_ZH: Record<string, string> = {
  "Asia/Shanghai": "上海",
  "Asia/Chongqing": "上海",
  "Asia/Hong_Kong": "香港",
  "Asia/Taipei": "台北",
  "Asia/Tokyo": "东京",
  "Asia/Seoul": "首尔",
  "Asia/Singapore": "新加坡",
  "America/New_York": "纽约",
  "America/Los_Angeles": "洛杉矶",
  "America/Chicago": "芝加哥",
  "Europe/London": "伦敦",
  "Europe/Berlin": "柏林",
  "Europe/Paris": "巴黎",
  UTC: "UTC",
  "Etc/UTC": "UTC",
};

/** Upstream D-375 short date-time format: `1月1日 09:00` (same year) or `2027年1月1日 09:00` (other year). */
export function formatShortDateTime(
  raw: string | null | undefined,
  opts?: { now?: Date; timezone?: string | null },
): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 16);
  const now = opts?.now ?? new Date();
  let year = d.getFullYear();
  let month = d.getMonth() + 1;
  let day = d.getDate();
  let hh = String(d.getHours()).padStart(2, "0");
  let mm = String(d.getMinutes()).padStart(2, "0");

  if (opts?.timezone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: opts.timezone,
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(d);
      const get = (t: string) => parts.find((p) => p.type === t)?.value;
      const py = Number(get("year"));
      const pm = Number(get("month"));
      const pd = Number(get("day"));
      const ph = get("hour");
      const pmi = get("minute");
      if (Number.isFinite(py) && Number.isFinite(pm) && Number.isFinite(pd) && ph && pmi) {
        year = py;
        month = pm;
        day = pd;
        hh = ph.padStart(2, "0");
        mm = pmi.padStart(2, "0");
      }
    } catch {
      // Fallback to local clock if host Intl lacks IANA timezone data
    }
  }

  const sameYear = year === now.getFullYear();
  return sameYear ? `${month}月${day}日 ${hh}:${mm}` : `${year}年${month}月${day}日 ${hh}:${mm}`;
}

export function formatTimezoneCity(tz: string | null | undefined): string {
  const clean = (tz ?? "").trim();
  if (!clean) return "";
  if (TIMEZONE_CITY_ZH[clean]) return TIMEZONE_CITY_ZH[clean];
  const tail = clean.split("/").pop() ?? clean;
  return tail.replace(/_/g, " ");
}

const WEEKDAY_ZH: Record<string, string> = {
  "0": "周日",
  "1": "周一",
  "2": "周二",
  "3": "周三",
  "4": "周四",
  "5": "周五",
  "6": "周六",
  "7": "周日",
};

/** Upstream D-375 human-readable cron + optional timezone label (e.g. `0 9 1 1 *` + `Asia/Shanghai` -> `每年 1 月 1 日 09:00 · 上海`). */
export function formatHumanCron(
  cron: string | null | undefined,
  timezone?: string | null,
  opts?: { includeTimezone?: boolean },
): string {
  const raw = (cron ?? "").trim();
  if (!raw || raw === "manual") return "手动触发";
  const parts = raw.split(/\s+/);
  let base = raw;
  if (parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts;
    const isNum = (s: string) => /^\d+$/.test(s);
    const pad2 = (s: string) => s.padStart(2, "0");
    if (min.startsWith("*/") && hour === "*" && dom === "*" && mon === "*" && dow === "*") {
      const n = Number(min.slice(2));
      base = Number.isFinite(n) && n > 0 ? `每 ${n} 分钟` : raw;
    } else if (min === "0" && hour.startsWith("*/") && dom === "*" && mon === "*" && dow === "*") {
      const n = Number(hour.slice(2));
      base = n === 1 ? "每小时" : Number.isFinite(n) && n > 0 ? `每 ${n} 小时` : raw;
    } else if (isNum(min) && isNum(hour) && isNum(dom) && isNum(mon) && dow === "*") {
      base = `每年 ${Number(mon)} 月 ${Number(dom)} 日 ${pad2(hour)}:${pad2(min)}`;
    } else if (isNum(min) && isNum(hour) && isNum(dom) && mon === "*" && dow === "*") {
      base = `每月 ${Number(dom)} 日 ${pad2(hour)}:${pad2(min)}`;
    } else if (isNum(min) && isNum(hour) && dom === "*" && mon === "*" && dow === "*") {
      base = `每天 ${pad2(hour)}:${pad2(min)}`;
    } else if (isNum(min) && isNum(hour) && dom === "*" && mon === "*" && dow === "1-5") {
      base = `工作日 ${pad2(hour)}:${pad2(min)}`;
    } else if (isNum(min) && isNum(hour) && dom === "*" && mon === "*" && WEEKDAY_ZH[dow]) {
      base = `每${WEEKDAY_ZH[dow]} ${pad2(hour)}:${pad2(min)}`;
    }
  }
  const city = opts?.includeTimezone ? formatTimezoneCity(timezone) : "";
  return city ? `${base} · ${city}` : base;
}

/** Upstream D-375 Wakeup rule summary (e.g. `每年 1 月 1 日 09:00 · 上海` or `每小时唤醒`). */
export function formatWakeupRule(w: {
  kind?: string;
  cron_expression?: string | null;
  timezone?: string | null;
  interval_seconds?: number | null;
  instruction?: string;
}): string {
  if (w.kind === "every" || (typeof w.interval_seconds === "number" && w.interval_seconds > 0)) {
    const secs = w.interval_seconds ?? 3600;
    if (secs === 3600) return "每小时唤醒";
    if (secs % 3600 === 0) return `每 ${secs / 3600} 小时唤醒`;
    if (secs % 60 === 0) return `每 ${secs / 60} 分钟唤醒`;
    return `每 ${secs} 秒唤醒`;
  }
  if (w.cron_expression) {
    return formatHumanCron(w.cron_expression, w.timezone, { includeTimezone: true });
  }
  return w.instruction || w.kind || "—";
}
