/**
 * messageActionBarModel — pure formatting & threshold helpers for MessageActionBar and UserMessageBubble.
 *
 * Upstream sources of truth:
 *   - client/apps/desktop/src/renderer/components/chat/MessageActionBar.tsx (`LEAVE_DEBOUNCE_MS = 250`)
 *   - client/apps/desktop/src/renderer/hooks/useRelativeTime.ts (`formatRelative`, `formatAbsolute`, `tickMs = 30_000`)
 *   - client/packages/maker-shared/src/usageFormat.ts (`formatCompactTokens`, `UNIT_CARRY_THRESHOLD = 999.95`)
 *   - client/apps/desktop/src/renderer/lib/usageFormat.ts (`formatTurnCostUsd`)
 *   - client/apps/desktop/src/renderer/lib/turnUsageTooltip.ts (`buildTurnUsageTooltipLines`)
 *   - client/apps/desktop/src/renderer/lib/deepLink.ts (`buildSessionMessageDeepLink`)
 *   - client/apps/desktop/src/renderer/components/chat/userMessageCollapse.ts (`LONG_USER_MESSAGE_VISUAL_LINE_THRESHOLD = 14`)
 */
import { totalUsageTokens } from "../../agent/usage/turnUsage";
import type { SoloMessageUsage } from "../../transport/types";
import { pad2 } from "../../utils/values";

/** Upstream `MessageActionBar.tsx:129`: trailing debounce before hover-leave hides the bar. */
export const LEAVE_DEBOUNCE_MS = 250;

/** Upstream `useRelativeTime.ts:93`: relative timestamp refresh interval while hovered (zero timers when unhovered). */
export const RELATIVE_TIME_TICK_MS = 30_000;

const ONE_MINUTE_MS = 60_000;
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;

const TOKEN_UNITS: ReadonlyArray<{ divisor: number; suffix: string }> = [
  { divisor: 1_000, suffix: "k" },
  { divisor: 1_000_000, suffix: "M" },
  { divisor: 1_000_000_000, suffix: "B" },
];

/** Upstream `packages/maker-shared/src/usageFormat.ts:19`: promote unit when `toFixed(1)` would round to `"1000.0"`. */
export const UNIT_CARRY_THRESHOLD = 999.95;

/** Upstream `userMessageCollapse.ts:19,22`: visual line thresholds for auto-collapsing long user bubbles. */
export const LONG_USER_MESSAGE_VISUAL_LINE_THRESHOLD = 14;
export const LONG_USER_MESSAGE_COLLAPSED_LINES = 10;

const HALF_WIDTH_UNITS_PER_VISUAL_LINE = 60;
const WIDE_CHAR_RE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/g;
const LINE_BREAK_RE = /\r\n|\r|\n/;

export type RelativeTranslateFn = (key: string, vars?: Record<string, string | number>) => string;

/** Parse epoch ms or ISO string into finite ms, or null if invalid. */
export function parseCreatedAtMs(createdAt: number | string | undefined): number | null {
  if (createdAt === undefined || createdAt === null || createdAt === "") return null;
  if (typeof createdAt === "number") {
    return Number.isFinite(createdAt) && createdAt > 0 ? createdAt : null;
  }
  const ms = new Date(createdAt).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** Format relative time matching upstream `useRelativeTime.ts:39-68`. */
export function formatRelativeTime(
  createdAtMs: number,
  nowMs: number,
  translate: RelativeTranslateFn,
): string {
  const delta = nowMs - createdAtMs;
  if (delta < ONE_MINUTE_MS) {
    return translate("chat.messageActionBar.relative.justNow");
  }
  if (delta < ONE_HOUR_MS) {
    const count = Math.floor(delta / ONE_MINUTE_MS);
    return translate(
      count === 1
        ? "chat.messageActionBar.relative.minutesAgoOne"
        : "chat.messageActionBar.relative.minutesAgoOther",
      { count },
    );
  }
  if (delta < ONE_DAY_MS) {
    const count = Math.floor(delta / ONE_HOUR_MS);
    return translate(
      count === 1
        ? "chat.messageActionBar.relative.hoursAgoOne"
        : "chat.messageActionBar.relative.hoursAgoOther",
      { count },
    );
  }
  if (delta < SEVEN_DAYS_MS) {
    const count = Math.floor(delta / ONE_DAY_MS);
    return translate(
      count === 1
        ? "chat.messageActionBar.relative.daysAgoOne"
        : "chat.messageActionBar.relative.daysAgoOther",
      { count },
    );
  }

  const d = new Date(createdAtMs);
  const now = new Date(nowMs);
  const sameYear = d.getFullYear() === now.getFullYear();
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  return sameYear
    ? `${mm}-${dd} ${hh}:${mi}`
    : `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

/** Absolute `YYYY-MM-DD HH:mm:ss` timestamp shown in `<time>` tooltip (`useRelativeTime.ts:71-77`). */
export function formatAbsoluteTime(createdAt: number | string | undefined): string {
  const ms = parseCreatedAtMs(createdAt);
  if (ms === null) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Compact token formatter matching upstream `packages/maker-shared/src/usageFormat.ts:22-31`. */
export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n < TOKEN_UNITS[0].divisor) return String(Math.floor(n));
  for (const { divisor, suffix } of TOKEN_UNITS) {
    const scaled = n / divisor;
    if (scaled < UNIT_CARRY_THRESHOLD) return `${scaled.toFixed(1)}${suffix}`;
  }
  const largest = TOKEN_UNITS[TOKEN_UNITS.length - 1];
  return `${(n / largest.divisor).toFixed(1)}${largest.suffix}`;
}

/** Per-turn USD cost formatter matching upstream `usageFormat.ts:41-44`. */
export function formatTurnCostUsd(n: number): string {
  if (n >= 0.01) return `$${n.toFixed(2)}`;
  return "<$0.01";
}

/** Build anchored session message deep link matching upstream `deepLink.ts:50-56`. */
export function buildMessageDeepLink(sessionId: string, messageId: string): string {
  return `beatrice://session/${encodeURIComponent(sessionId)}?message=${encodeURIComponent(messageId)}`;
}

export { totalUsageTokens };

/** Tokens per second as shown beside a duration; null when there is nothing to divide. */
export function formatTokenRate(tokens: number, durationMs: number): string | null {
  if (!(tokens > 0) || !(durationMs > 0)) return null;
  const rate = (tokens * 1000) / durationMs;
  if (!Number.isFinite(rate)) return null;
  if (rate < 0.1) return "<0.1";
  return rate >= 100 ? rate.toFixed(0) : rate.toFixed(1).replace(/\.0$/, "");
}

/** The turn's output speed. Parallel requests can add up to more model time than the turn took. */
export function formatTurnTokenRate(usage: SoloMessageUsage): string | null {
  if (!usage.durationMs) return null;
  return formatTokenRate(
    usage.outputTokens ?? 0,
    usage.turnDurationMs ? Math.min(usage.durationMs, usage.turnDurationMs) : usage.durationMs,
  );
}

/** Upstream `turnUsageTooltip.ts` `formatTurnDuration`. */
export function formatTurnDuration(durationMs: number, translate: RelativeTranslateFn): string | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const exact = durationMs / 1000;
  if (exact < 60) {
    const value = Number(exact.toFixed(exact >= 10 ? 1 : 2));
    if (value < 60) return translate("usageDetails.durationSeconds", { value: String(value) });
  }
  const total = Math.round(exact);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (days > 0) return translate("usageDetails.durationDaysHoursMinutes", { days, hours, minutes });
  if (hours > 0) return translate("usageDetails.durationHoursMinutes", { hours, minutes });
  return translate("usageDetails.durationMinutesSeconds", { minutes, seconds: pad2(total % 60) });
}

/** Share of the turn's input that came from the prompt cache, e.g. `94.8%`; null for messages without cache figures. */
export function formatCacheHitRate(usage: SoloMessageUsage): string | null {
  if (usage.cacheReadTokens === undefined && usage.cacheCreateTokens === undefined) return null;
  const read = usage.cacheReadTokens ?? 0;
  const input = (usage.inputTokens ?? 0) + read + (usage.cacheCreateTokens ?? 0);
  if (input <= 0) return null;
  return `${((read / input) * 100).toFixed(1).replace(/\.0$/, "")}%`;
}

/** Build multi-line tooltip breakdown matching upstream `turnUsageTooltip.ts:133-205`. */
export function buildUsageTooltipLines(
  usage: SoloMessageUsage,
  translate: RelativeTranslateFn,
): string[] {
  const lines: string[] = [];
  const hasCost = typeof usage.costUsd === "number" && Number.isFinite(usage.costUsd) && usage.costUsd > 0;
  if (hasCost) {
    lines.push(
      translate(usage.costIsEstimate ? "usageDetails.valueLine" : "usageDetails.costLine", {
        cost: formatTurnCostUsd(usage.costUsd!),
      }),
    );
  }
  const total = totalUsageTokens(usage);
  if (total > 0) {
    lines.push(
      translate("usageDetails.tokenLine", {
        total: formatCompactTokens(total),
        input: formatCompactTokens(usage.inputTokens ?? 0),
        output: formatCompactTokens(usage.outputTokens ?? 0),
      }),
    );
  }
  const hitRate = formatCacheHitRate(usage);
  if (hitRate) {
    lines.push(
      translate("usageDetails.cacheLine", {
        read: formatCompactTokens(usage.cacheReadTokens ?? 0),
        create: formatCompactTokens(usage.cacheCreateTokens ?? 0),
        rate: hitRate,
      }),
    );
  }
  const rate = formatTurnTokenRate(usage);
  const duration = usage.turnDurationMs ? formatTurnDuration(usage.turnDurationMs, translate) : null;
  if (rate && duration) lines.push(translate("usageDetails.performanceLine", { rate, duration }));
  else if (rate) lines.push(translate("usageDetails.performanceRateLine", { rate }));
  else if (duration) lines.push(translate("usageDetails.timeLine", { duration }));
  if (usage.model) lines.push(translate("usageDetails.modelLine", { model: usage.model }));
  if (!hasCost) {
    lines.push(translate("usageDetails.noBilledCost"));
  }
  return lines;
}

function estimateVisualLineCount(line: string): number {
  if (!line) return 1;
  const wideCount = line.match(WIDE_CHAR_RE)?.length ?? 0;
  const units = line.length + wideCount;
  return Math.max(1, Math.ceil(units / HALF_WIDTH_UNITS_PER_VISUAL_LINE));
}

/** Estimate whether a user message exceeds the visual line collapse threshold (`userMessageCollapse.ts:54-67`). */
export function shouldAutoCollapseUserMessageContent(
  content: string,
  threshold: number = LONG_USER_MESSAGE_VISUAL_LINE_THRESHOLD,
): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;

  let visualLines = 0;
  for (const line of trimmed.split(LINE_BREAK_RE)) {
    visualLines += estimateVisualLineCount(line);
    if (visualLines > threshold) return true;
  }
  return false;
}
