/**
 * [INPUT]:  Usage rows of the servers, one per day, engine and model.
 * [OUTPUT]: The numbers of the usage page for the chosen days, and how tasks, models and shares are written.
 * [POS]:    `src/features/settings/usage/`. Upstream: `settings/usage/{usageHistoryStats,usageHistoryColors}.ts`,
 *           `hooks/useAwbUsageHistory.ts`.
 */
import { usageContextTokens } from "../../agent/usage/turnUsage";
import { tr } from "../../i18n";
import { fromOklab, toOklab } from "../../theme/oklch";
import type { PersonalUsageTaskRow, UsageHistoryRow } from "../../transport/nodeP2Client";
import type { SoloMessage, SoloSessionItem } from "../../transport/types";

export type UsageRange = "all" | "30d" | "7d" | "today" | `day:${string}`;
export type UsageAgent = "claude-code" | "codex";

export const NO_VALUE = "—";

const USAGE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalizes server engine identifiers (`"claude"` / `"claude-code"` / `"codex"`) to upstream harness keys. */
export function normalizeUsageEngine(engine?: string | null): "claude-code" | "codex" {
  return (engine ?? "").trim().toLowerCase() === "codex" ? "codex" : "claude-code";
}

/** Upstream `formatUsagePercent`: integer when within 0.05 of a whole number, otherwise 1 decimal. */
export function formatUsagePercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  const percent = Math.min(100, Math.max(0, ratio * 100));
  if (Math.abs(percent - Math.round(percent)) < 0.05) return `${Math.round(percent)}%`;
  return `${percent.toFixed(1).replace(/\.0$/, "")}%`;
}

/** Upstream `formatModelShort`: renders human-readable short model names (`Opus 5.5`, `GPT-6-LUNA`, `Haiku 5.5`). */
export function formatShortModel(model: string): string {
  const clean = (model ?? "").trim();
  if (!clean) return "—";
  const s = clean
    .replace(/\[[^\]]*\]\s*$/, "")
    .replace(/-\d{6,8}$/, "")
    .replace(/^codex\//i, "");
  const claudePrefixed = s.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/i);
  const claudeBare = claudePrefixed ?? s.match(/^(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?$/i);
  if (claudeBare) {
    const family = claudeBare[1][0].toUpperCase() + claudeBare[1].slice(1).toLowerCase();
    return claudeBare[3] ? `${family} ${claudeBare[2]}.${claudeBare[3]}` : `${family} ${claudeBare[2]}`;
  }
  if (/^gpt-/i.test(s)) return s.toUpperCase();
  return s || clean;
}

/** Upstream `usageTaskProvider`: maps server `(engine, auth_mode)` to provider display label. */
export function formatProviderName(authMode?: string | null, engine?: string | null): string {
  const raw = (authMode ?? "").trim().toLowerCase();
  const normEngine = normalizeUsageEngine(engine);
  if (raw === "claude_subscription") {
    return normEngine === "codex" ? "ChatGPT" : "Anthropic";
  }
  if (raw === "gateway" || raw.includes("gateway")) return tr("app.title");
  if (raw.includes("anthropic")) return "Anthropic";
  if (raw.includes("chatgpt") || raw.includes("openai")) return "ChatGPT";
  return "—";
}

/** Upstream `findLocalSession`: matches server usage task rows against local sessions by id, serverSessionId, or resumeId. */
export function findLocalSessionForUsageTask(
  row: Pick<PersonalUsageTaskRow, "session_id" | "title" | "resume_id">,
  localSessions: readonly SoloSessionItem[],
): SoloSessionItem | null {
  const sid = (row.session_id ?? "").trim();
  const serverTitle = (row.title ?? "").trim();
  const resumeId = (row.resume_id ?? "").trim();
  const awbMarker = sid ? `awb:${sid}` : "";
  return (
    localSessions.find(
      (s) =>
        (Boolean(sid) && (s.id === sid || s.serverSessionId === sid || s.serverSessionId === awbMarker)) ||
        (Boolean(serverTitle) && s.id === serverTitle) ||
        (Boolean(resumeId) && (s.resumeId === resumeId || s.serverSessionId === resumeId || s.id === resumeId)),
    ) ?? null
  );
}

export interface ResolvedUsageTaskDisplay {
  localSession: SoloSessionItem | null;
  title: string;
  model: string;
  provider: string;
  contextRatio: number | null;
}

/** Resolves a server usage-task row into display fields matching Electron `useAwbUsageHistory` + `UsageTaskTable`. */
export function resolveUsageTaskDisplay(
  row: PersonalUsageTaskRow,
  localSessions: readonly SoloSessionItem[],
  messagesMap?: Record<string, SoloMessage[]>,
  capabilitiesMap?: Partial<
    Record<"claude-code" | "codex", { availableModels?: ReadonlyArray<{ id: string; contextWindow?: number }> } | null>
  >,
): ResolvedUsageTaskDisplay {
  const localSession = findLocalSessionForUsageTask(row, localSessions);
  const rawServerTitle = (row.title ?? "").trim();
  const safeServerTitle = rawServerTitle && !USAGE_UUID_RE.test(rawServerTitle) ? rawServerTitle : "";
  const title = localSession?.title?.trim() || safeServerTitle || tr("usageHistory.historicalSession");
  const model = formatShortModel(localSession?.model || row.model || "");
  const provider = formatProviderName(row.auth_mode, row.engine);

  let contextRatio: number | null = null;
  if (localSession && messagesMap) {
    const msgs = messagesMap[localSession.id] ?? [];
    let latestInput = 0;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const inp = usageContextTokens(msgs[i].usage);
      if (inp > 0) {
        latestInput = inp;
        break;
      }
    }
    if (latestInput > 0) {
      const capModels = capabilitiesMap?.[localSession.engine]?.availableModels ?? [];
      const found = capModels.find(
        (m) => m.id === localSession.model || m.id.endsWith(`/${localSession.model}`),
      );
      const contextWindow = found?.contextWindow && found.contextWindow > 0 ? found.contextWindow : 200_000;
      contextRatio = Math.min(1, latestInput / contextWindow);
    }
  }

  return { localSession, title, model, provider, contextRatio };
}

export function shiftDay(day: string, by: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const shifted = new Date(year!, (month ?? 1) - 1, (date ?? 1) + by);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}-${String(shifted.getDate()).padStart(2, "0")}`;
}

/** The single day a range stands for, if it is one. */
export function rangeDay(range: UsageRange, today: string): string | null {
  if (range === "today") return today;
  return range.startsWith("day:") ? range.slice(4) : null;
}

export function rangeBounds(range: UsageRange, today: string, historyDays: number): { start: string; end: string } {
  const day = rangeDay(range, today);
  if (day) return { start: day, end: day };
  return { start: shiftDay(today, 1 - (range === "all" ? historyDays : range === "7d" ? 7 : 30)), end: today };
}

export function inRange(day: string, today: string, range: UsageRange): boolean {
  const single = rangeDay(range, today);
  if (single) return day === single;
  return range === "all" || (day >= shiftDay(today, range === "7d" ? -6 : -29) && day <= today);
}

export interface UsageAmount {
  tokens: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

const none = (): UsageAmount => ({ tokens: 0, input: 0, output: 0, cacheRead: 0, cacheCreate: 0 });

function add(sum: UsageAmount, row: UsageHistoryRow): UsageAmount {
  const input = row.input_tokens ?? 0;
  const output = row.output_tokens ?? 0;
  const cacheRead = row.cache_read_tokens ?? 0;
  const cacheCreate = row.cache_creation_tokens ?? 0;
  sum.input += input;
  sum.output += output;
  sum.cacheRead += cacheRead;
  sum.cacheCreate += cacheCreate;
  sum.tokens += input + output + cacheRead + cacheCreate;
  return sum;
}

export const rowTokens = (row: UsageHistoryRow): number => add(none(), row).tokens;

/** Read from the cache out of everything sent; summed first, as an average over models would mislead. */
export function cacheHitRate(amount: UsageAmount): number | null {
  const sent = amount.input + amount.cacheRead + amount.cacheCreate;
  return sent > 0 ? amount.cacheRead / sent : null;
}

export const modelKey = (row: Pick<UsageHistoryRow, "engine" | "model">): string => `${normalizeUsageEngine(row.engine)} ${row.model || "unknown"}`;

export interface ModelUsage extends UsageAmount {
  key: string;
  agent: UsageAgent;
  model: string;
  share: number;
}

export function usageByModel(rows: readonly UsageHistoryRow[]): ModelUsage[] {
  const models = new Map<string, ModelUsage>();
  for (const row of rows) {
    if (rowTokens(row) <= 0) continue;
    const key = modelKey(row);
    const model = models.get(key) ?? { ...none(), key, agent: normalizeUsageEngine(row.engine), model: row.model || "unknown", share: 0 };
    add(model, row);
    models.set(key, model);
  }
  const list = [...models.values()].sort((a, b) => b.tokens - a.tokens);
  const total = list.reduce((sum, model) => sum + model.tokens, 0);
  return list.map((model) => ({ ...model, share: model.tokens / total }));
}

export interface AgentUsage extends UsageAmount {
  agent: UsageAgent;
  todayTokens: number;
  modelCount: number;
  share: number;
}

export function usageByAgent(rows: readonly UsageHistoryRow[], today: string): AgentUsage[] {
  const agents = new Map<UsageAgent, AgentUsage & { models: Set<string> }>();
  for (const row of rows) {
    const tokens = rowTokens(row);
    if (tokens <= 0) continue;
    const agent = normalizeUsageEngine(row.engine);
    const usage = agents.get(agent) ?? { ...none(), agent, todayTokens: 0, modelCount: 0, share: 0, models: new Set<string>() };
    add(usage, row);
    if (row.day === today) usage.todayTokens += tokens;
    usage.models.add(row.model);
    agents.set(agent, usage);
  }
  const list = [...agents.values()].sort((a, b) => b.tokens - a.tokens);
  const total = list.reduce((sum, usage) => sum + usage.tokens, 0);
  return list.map(({ models, ...usage }) => ({ ...usage, modelCount: models.size, share: usage.tokens / total }));
}

/** Days in a row with usage; a day that has only begun does not break the row. */
export function usageStreak(activeDays: ReadonlySet<string>, today: string): { current: number; longest: number } {
  let current = 0;
  for (let day = activeDays.has(today) ? today : shiftDay(today, -1); activeDays.has(day); day = shiftDay(day, -1)) current += 1;
  let longest = 0;
  let run = 0;
  let previous = "";
  for (const day of [...activeDays].sort()) {
    run = previous && shiftDay(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { current, longest };
}

export interface UsageSummary {
  todayTokens: number;
  tokens: number;
  streak: { current: number; longest: number };
  hitRate: number | null;
  modelCount: number;
}

export function summarizeUsage(rows: readonly UsageHistoryRow[], today: string): UsageSummary {
  const total = none();
  let todayTokens = 0;
  const active = new Set<string>();
  const models = new Set<string>();
  for (const row of rows) {
    const tokens = rowTokens(row);
    if (tokens <= 0) continue;
    add(total, row);
    active.add(row.day);
    models.add(modelKey(row));
    if (row.day === today) todayTokens += tokens;
  }
  return { todayTokens, tokens: total.tokens, streak: usageStreak(active, today), hitRate: cacheHitRate(total), modelCount: models.size };
}

export interface UsageBar {
  day: string;
  tokens: number;
  /** The most used model of the whole history first; it stands at the bottom of the bar. */
  parts: ReadonlyArray<{ rank: number; label: string; tokens: number }>;
}

export function usageBars(rows: readonly UsageHistoryRow[], order: readonly string[], today: string): UsageBar[] {
  const ranks = new Map(order.map((key, rank) => [key, rank]));
  const days = new Map<string, Map<number, { rank: number; label: string; tokens: number }>>();
  for (const row of rows) {
    const tokens = rowTokens(row);
    if (tokens <= 0) continue;
    const rank = ranks.get(modelKey(row)) ?? order.length;
    const day = days.get(row.day) ?? new Map<number, { rank: number; label: string; tokens: number }>();
    const part = day.get(rank) ?? { rank, label: row.model || "unknown", tokens: 0 };
    part.tokens += tokens;
    day.set(rank, part);
    days.set(row.day, day);
  }
  return Array.from({ length: 30 }, (_, index) => {
    const day = shiftDay(today, index - 29);
    const parts = [...(days.get(day)?.values() ?? [])].sort((a, b) => a.rank - b.rank);
    return { day, tokens: parts.reduce((sum, part) => sum + part.tokens, 0), parts };
  });
}

/** Up to three round numbers for the axis. */
export function axisTicks(max: number): number[] {
  if (!(max > 0)) return [];
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((size) => size >= raw) ?? 10 * power;
  const ticks: number[] = [];
  for (let value = step; value <= max * 0.95 && ticks.length < 3; value += step) ticks.push(value);
  return ticks;
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

const MODEL_COLORS = {
  light: ["#14b8a6", "#f43f5e", "#8b5cf6", "#6366f1", "#f59e0b"],
  dark: ["#2dd4bf", "#fb7185", "#a78bfa", "#818cf8", "#fbbf24"],
} as const;

export const AGENT_COLORS: Record<UsageAgent, string> = { "claude-code": "#d97757", codex: "#7a9dff" };

/** Turns the hue, keeping lightness and strength as the eye sees them (OKLCH). */
function rotateHue(hex: string, degrees: number): string {
  const [light, a, b] = toOklab(hex);
  const angle = (degrees * Math.PI) / 180;
  return fromOklab([light, a * Math.cos(angle) - b * Math.sin(angle), a * Math.sin(angle) + b * Math.cos(angle)]);
}

/** Colours go by the rank in the whole history, so a filter does not repaint the models. */
export function modelColor(rank: number, dark: boolean): string {
  const base = MODEL_COLORS[dark ? "dark" : "light"][rank % 5]!;
  const round = Math.floor(rank / 5);
  return round === 0 ? base : rotateHue(base, (round * 137.50776405) % 360);
}
