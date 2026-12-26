/**
 * [INPUT]:  The runs of an issue.
 * [OUTPUT]: `buildRunHistory`: each with when it was, what it used and how long it worked, and what they come to together; `sharesOf`, `runDays`,
 *           `chartTop` for the pictures and the list of it; tokens, costs and models in words.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `issues/detail/runTimeline.ts`, `RunHistoryChart.tsx`, `runTime.ts`.
 */
import type { TeamIssueRunItem, TeamRunUsage } from "../../transport/types";

const ACTIVE = new Set(["queued", "dispatched", "waiting_local_directory", "running"]);
const ENDED = new Set(["completed", "failed", "cancelled"]);
/** From this share of all tokens on, the largest run is named. */
const PEAK_MIN_SHARE = 0.15;

export const RUN_METRICS = ["tokens", "cost", "work"] as const;
export type RunMetric = (typeof RUN_METRICS)[number];

/** What tokens are of, in the order of their colours. */
export const TOKEN_PARTS = [
  { key: "input", tokens: "input_tokens", cost: "input_usd" },
  { key: "output", tokens: "output_tokens", cost: "output_usd" },
  { key: "cacheRead", tokens: "cache_read_tokens", cost: "cache_read_usd" },
  { key: "cacheWrite", tokens: "cache_creation_tokens", cost: "cache_write_usd" },
] as const satisfies readonly { key: string; tokens: keyof TeamRunUsage; cost: keyof NonNullable<TeamRunUsage["cost_breakdown"]> }[];

export interface HistoryRun {
  run: TeamIssueRunItem;
  start: number;
  /** Of one under way: now. */
  end: number;
  active: boolean;
  tokens: number;
  cost: number;
  /** A run without a record of its usage did not cost nothing: nobody knows. */
  recorded: boolean;
  priced: boolean;
  /** From beginning to end; `null` while it is under way or if it never began. */
  worked: number | null;
}

export interface RunHistory {
  /** The oldest first. */
  runs: HistoryRun[];
  tokens: number;
  cost: number;
  worked: number;
  /** From the first beginning to the last end. */
  elapsed: number;
  parts: Record<(typeof TOKEN_PARTS)[number]["key"], number>;
  failed: number;
  cancelled: number;
  active: number;
  /** What had been used by the time each of them ended. */
  sums: { at: number; tokens: number; cost: number; work: number }[];
  /** The one that used most, if that is much of all. */
  peak: HistoryRun | null;
}

export function buildRunHistory(all: readonly TeamIssueRunItem[], now: number): RunHistory {
  const runs: HistoryRun[] = [];
  for (const run of all) {
    const active = ACTIVE.has(run.status);
    const start = Date.parse(run.started_at);
    if ((!active && !ENDED.has(run.status)) || !Number.isFinite(start)) continue;
    const done = Date.parse(run.completed_at ?? "");
    const tokens = Math.max(0, run.tokens ?? 0);
    runs.push({
      run,
      start,
      end: Math.max(start, active ? now : Number.isFinite(done) ? done : start),
      active,
      tokens,
      cost: run.cost_usd ?? 0,
      recorded: tokens > 0,
      priced: tokens > 0 && (run.usage ? run.usage.cost_breakdown !== null : run.cost_usd !== undefined),
      worked: active ? null : (run.duration_ms ?? null),
    });
  }
  runs.sort((a, b) => a.start - b.start || a.end - b.end);

  const parts: RunHistory["parts"] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const { run } of runs) for (const part of TOKEN_PARTS) parts[part.key] += run.usage?.[part.tokens] ?? 0;
  const sums: RunHistory["sums"] = [];
  for (const run of runs.filter((one) => !one.active && (one.recorded || one.worked !== null)).sort((a, b) => a.end - b.end || a.start - b.start)) {
    const last = sums.at(-1);
    sums.push({ at: run.end, tokens: (last?.tokens ?? 0) + run.tokens, cost: (last?.cost ?? 0) + run.cost, work: (last?.work ?? 0) + (run.worked ?? 0) });
  }
  const sum = (of: (run: HistoryRun) => number): number => runs.reduce((total, run) => total + of(run), 0);
  const tokens = sum((run) => run.tokens);
  const recorded = runs.filter((run) => run.recorded);
  const most = recorded.reduce<HistoryRun | null>((best, run) => (!best || run.tokens > best.tokens ? run : best), null);
  return {
    runs,
    tokens,
    cost: sum((run) => run.cost),
    worked: sum((run) => run.worked ?? 0),
    elapsed: runs.length > 0 ? Math.max(...runs.map((run) => run.end)) - runs[0]!.start : 0,
    parts,
    failed: runs.filter(({ run }) => run.status === "failed").length,
    cancelled: runs.filter(({ run }) => run.status === "cancelled").length,
    active: runs.filter((run) => run.active).length,
    sums,
    peak: most && recorded.length > 1 && most.tokens / tokens >= PEAK_MIN_SHARE ? most : null,
  };
}

export const valueOf = (run: HistoryRun, metric: RunMetric): number => (metric === "work" ? (run.worked ?? 0) : metric === "cost" ? run.cost : run.tokens);

export interface Share {
  key: string;
  label: string;
  value: number;
}

/** Who or what took how much, the most first. */
export function sharesOf(runs: readonly HistoryRun[], metric: RunMetric, by: "employee" | "model"): Share[] {
  const shares = new Map<string, Share>();
  for (const one of runs) {
    const key = by === "employee" ? employeeKey(one.run) : (one.run.model ?? "");
    const share = shares.get(key) ?? { key, label: by === "employee" ? one.run.employee_name : shortModel(one.run.model), value: 0 };
    share.value += valueOf(one, metric);
    shares.set(key, share);
  }
  return [...shares.values()].sort((a, b) => b.value - a.value);
}

export const employeeKey = (run: TeamIssueRunItem): string => run.employee_id ?? run.employee_name;

/** The top of the axis: four equal steps of a round size above `most`; 0 if there is nothing to show. */
export function chartTop(most: number, metric: RunMetric): number {
  if (!(most > 0)) return 0;
  const size = 10 ** Math.floor(Math.log10(most / 4));
  return Math.max(metric === "tokens" ? 1 : metric === "cost" ? 0.01 : 1000, Math.ceil(most / (size * 4)) * size) * 4;
}

export const dayOf = (at: number): string => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};

export interface RunDay {
  day: string;
  at: number;
  runs: HistoryRun[];
  tokens: number;
  cost: number;
  worked: number;
  priced: boolean;
}

/** By the day they began, the latest first. */
export function runDays(runs: readonly HistoryRun[]): RunDay[] {
  const days = new Map<string, RunDay>();
  for (const run of [...runs].reverse()) {
    const key = dayOf(run.start);
    const day = days.get(key) ?? { day: key, at: run.start, runs: [], tokens: 0, cost: 0, worked: 0, priced: false };
    day.runs.push(run);
    day.tokens += run.tokens;
    day.cost += run.cost;
    day.worked += run.worked ?? 0;
    day.priced ||= run.priced;
    days.set(key, day);
  }
  return [...days.values()];
}

export const percentOf = (value: number, total: number): number => (total > 0 ? Math.round((value / total) * 100) : 0);

/** Without its maker and date: `anthropic/claude-sonnet-4-5-20250929` is `claude-sonnet-4-5`. */
export const shortModel = (model: string | undefined): string => (model ?? "").split("/").at(-1)!.replace(/-\d{8}$/, "");

export function formatRunTokensShort(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "—";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

export function formatRunCostShort(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return "—";
  if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
  return `$${costUsd.toFixed(2)}`;
}

/** Of what has a price: nothing is `$0.00`. */
export const historyCost = (cost: number): string => (cost > 0 && cost < 0.01 ? "<$0.01" : `$${Math.max(0, cost).toFixed(2)}`);
