/**
 * [INPUT]:  Raw subscription usage snapshots (`ClaudeSubscriptionUsageResult`, `CodexSubscriptionUsageResult`),
 *           personal `QuotaStatus`, current epoch ms, and active locale (`zh-CN` / `en-US`).
 * [OUTPUT]: Pure Electron-faithful quota presentation model (`computeQuotaPace`, `formatQuotaResetAt`,
 *           `roundRemainingQuotaPercent`, `formatClaudePlan`, `formatCodexPlanType`, `buildQuotaHoverSections`)
 *           shared by `SidebarQuotaEntry` and `SoloSessionStatusStrip`.
 * [POS]:    Shared quota popover view-model (`src/components/sidebar/quotaCardModel.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { currentLocale, tr, trVars } from "../../i18n";
import type {
  ClaudeSubscriptionUsageResult,
  CodexSubscriptionUsageResult,
} from "../../transport/nodeP2Client";
import type { QuotaStatusInfo } from "../../transport/types";
import { clamp } from "../../utils/values";

const MIN_PREDICTION_PROGRESS = 0.03;
const PACE_TREND_DELTA_PERCENT = 5;
const WEEKLY_WINDOW_MINUTES = 10_080;

const CODEX_PLAN_LABELS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro (More)",
  prolite: "Pro",
  promax: "Pro (Max)",
  chatgpt_pro: "Pro",
  chatgpt_plus: "Plus",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
  unknown: "Unknown",
  self_serve_business_usage_based: "Self Serve Business Usage Based",
  enterprise_cbp_usage_based: "Enterprise CBP Usage Based",
};

export interface QuotaPaceResult {
  deltaPercent: number;
  expectedUsedPercent: number;
  actualUsedPercent: number;
}

export interface QuotaHoverWindow {
  key: string;
  title: string;
  utilization: number;
  remainingPct: number;
  resetLabel: string | null;
  paceLabel: string | null;
  /** What even use would have come to by now. */
  expectedPct: number | null;
  severity: "normal" | "warn" | "crit";
}

export interface QuotaHoverSection {
  key: string;
  title: string;
  note: string | null;
  planLabel: string | null;
  windows: QuotaHoverWindow[];
  notices: Array<{ text: string; tone: "warn" | "crit" }>;
  details: string[];
}

function normalizeEpochSec(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : value;
}

/** Matches Electron `roundRemainingQuotaPercent`: only 0% when depleted and 100% when untouched. */
export function roundRemainingQuotaPercent(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  if (percent >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(percent)));
}

/** Upstream `QuotaBar.tsx` `quotaSeverity`: from 90% used it is critical, above 70% a warning. */
export function quotaSeverity(utilization: number): "normal" | "warn" | "crit" {
  if (utilization >= 90) return "crit";
  return utilization > 70 ? "warn" : "normal";
}

/** The worse of what the numbers and the provider say; a level nobody knows yet is a warning. */
export function effectiveQuotaSeverity(utilization: number, rawSeverity?: string | null): "normal" | "warn" | "crit" {
  const local = quotaSeverity(utilization);
  const level = typeof rawSeverity === "string" ? rawSeverity.trim().toLowerCase() : "";
  if (!level || level === "normal" || local === "crit") return local;
  const parts = level.split(/[^a-z]+/);
  return parts.some((part) => ["exceeded", "critical", "crit", "rejected"].includes(part)) ? "crit" : "warn";
}

/** Matches Electron `computeQuotaPace` (`lib/quotaPace.ts`): skips prediction before 3% elapsed progress. */
export function computeQuotaPace(input: {
  utilization: number;
  resetsAt: number | null | undefined;
  windowMinutes: number;
  nowMs: number;
}): QuotaPaceResult | null {
  const resetsAt = normalizeEpochSec(input.resetsAt);
  if (resetsAt === null) return null;
  if (!Number.isFinite(input.windowMinutes) || input.windowMinutes <= 0) return null;

  const durationMs = input.windowMinutes * 60 * 1000;
  const timeUntilReset = resetsAt * 1000 - input.nowMs;
  if (timeUntilReset <= 0 || timeUntilReset > durationMs) return null;

  const elapsed = clamp(durationMs - timeUntilReset, 0, durationMs);
  const actual = Number.isFinite(input.utilization) ? clamp(input.utilization, 0, 100) : 0;
  if (elapsed === 0 && actual > 0) return null;
  if (elapsed / durationMs < MIN_PREDICTION_PROGRESS) return null;

  const expected = clamp((elapsed / durationMs) * 100, 0, 100);
  return {
    deltaPercent: actual - expected,
    expectedUsedPercent: expected,
    actualUsedPercent: actual,
  };
}

export function formatQuotaPaceLabel(pace: QuotaPaceResult | null): string | null {
  if (!pace) return null;
  if (pace.deltaPercent > PACE_TREND_DELTA_PERCENT) return tr("sidebar.quota.paceTrendFast");
  if (pace.deltaPercent < -PACE_TREND_DELTA_PERCENT) return tr("sidebar.quota.paceTrendSlow");
  return tr("sidebar.quota.paceTrendNormal");
}

/** Formats reset time matching Electron (`22:50 重置` on same day, `12月23日 04:00 重置` / `Dec 23 04:00` otherwise). */
export function formatQuotaResetAt(
  resetsAtRaw: number | null | undefined,
  nowMs: number,
  locale: string = currentLocale(),
): string | null {
  const resetsAt = normalizeEpochSec(resetsAtRaw);
  if (resetsAt === null) return null;
  const date = new Date(resetsAt * 1000);
  if (!Number.isFinite(date.getTime())) return null;

  const now = new Date(nowMs);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const time = `${hh}:${mm}`;
  if (sameDay) return time;

  if (locale.startsWith("zh")) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
  }
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[date.getMonth()]} ${date.getDate()} ${time}`;
}

export function formatClaudePlan(snapshot: ClaudeSubscriptionUsageResult): string | null {
  const name = typeof snapshot.planDisplayName === "string" ? snapshot.planDisplayName.trim() : "";
  const type = typeof snapshot.subscriptionType === "string" ? snapshot.subscriptionType.trim() : "";
  if (name && name.toLowerCase() !== "max") {
    return name.replace(/^claude\s+/i, "").trim() || name;
  }
  if (type.toLowerCase() === "max") {
    if (snapshot.planTier === "max_5x") return "Max 5×";
    if (snapshot.planTier === "max_20x") return "Max 20×";
    return "Max";
  }
  if (name) return name;
  if (!type) return null;
  return type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
}

export function formatCodexPlanType(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  const mapped = CODEX_PLAN_LABELS[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return trimmed
    .replace(/^chatgpt[_-]/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatCompactCount(total: number): string {
  const n = Math.max(0, Math.floor(total));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function quotaWindowTitleFromMinutes(minutes: number | null | undefined, fallbackKey: string): string {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) {
    return tr(fallbackKey);
  }
  if (minutes === WEEKLY_WINDOW_MINUTES) return tr("sidebar.quota.weeklyWindow");
  if (minutes === 300) return tr("sidebar.quota.fiveHourWindow");
  if (minutes % 1440 === 0) return trVars("sidebar.quota.daysWindow", { days: minutes / 1440 });
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.round(minutes)}m`;
}

function buildWindowItem(args: {
  key: string;
  title: string;
  utilization: number;
  resetsAt?: number | null;
  rawSeverity?: string | null;
  paceWindowMinutes?: number;
  nowMs: number;
  paceNowMs: number | null;
  locale: string;
}): QuotaHoverWindow {
  const used = clamp(Number.isFinite(args.utilization) ? args.utilization : 0, 0, 100);
  const resetAtText = formatQuotaResetAt(args.resetsAt, args.nowMs, args.locale);
  const resetsAtSec = normalizeEpochSec(args.resetsAt);
  const resetPassed = resetsAtSec !== null && args.nowMs > resetsAtSec * 1000;
  const pace =
    args.paceWindowMinutes === undefined || args.paceNowMs === null || resetPassed
      ? null
      : computeQuotaPace({
          utilization: used,
          resetsAt: resetsAtSec,
          windowMinutes: args.paceWindowMinutes,
          nowMs: args.paceNowMs,
        });

  return {
    key: args.key,
    title: args.title,
    utilization: used,
    remainingPct: roundRemainingQuotaPercent(100 - used),
    resetLabel: resetAtText ? trVars("sidebar.quota.resetAt", { at: resetAtText }) : null,
    paceLabel: formatQuotaPaceLabel(pace),
    expectedPct: pace ? Math.round(pace.expectedUsedPercent) : null,
    severity: effectiveQuotaSeverity(used, args.rawSeverity),
  };
}

export function buildQuotaHoverState(input: {
  claude: ClaudeSubscriptionUsageResult | null;
  codex: CodexSubscriptionUsageResult | null;
  personalQuota: QuotaStatusInfo | null;
  nowMs?: number;
  locale?: string;
}): {
  fiveHourUsed: number | null;
  weeklyUsed: number | null;
  personalRatio: string | null;
  sections: QuotaHoverSection[];
} {
  const nowMs = input.nowMs ?? Date.now();
  const locale = input.locale ?? currentLocale();
  const sharedNote = tr("sidebar.quota.sharedNodeNote");
  const sections: QuotaHoverSection[] = [];

  let personalUsedPct: number | null = null;
  let personalRatio: string | null = null;
  const q = input.personalQuota;
  if (q && q.limit !== null && Number.isFinite(q.limit) && q.limit > 0) {
    personalUsedPct = clamp((q.used / q.limit) * 100, 0, 100);
    personalRatio = `${q.used.toFixed(1)} / ${q.limit}`;
    sections.push({
      key: "personal",
      title: tr("sidebar.quota.title"),
      note: null,
      planLabel: null,
      windows: [
        buildWindowItem({
          key: "my-quota",
          title: trVars("sidebar.quota.myQuotaLabel", {
            remaining: formatCompactCount(Math.max(0, q.limit - q.used)),
            limit: formatCompactCount(q.limit),
          }),
          utilization: personalUsedPct,
          resetsAt: q.resetsAt,
          rawSeverity: q.exceeded ? "crit" : undefined,
          nowMs,
          paceNowMs: null,
          locale,
        }),
      ],
      notices: [],
      details: [],
    });
  }

  const cc = input.claude;
  if (cc?.available) {
    const paceNowMs = typeof cc.updatedAt === "number" && Number.isFinite(cc.updatedAt) ? cc.updatedAt : nowMs;
    const windows: QuotaHoverWindow[] = [];
    if (typeof cc.fiveHour?.utilization === "number" && Number.isFinite(cc.fiveHour.utilization)) {
      windows.push(
        buildWindowItem({
          key: "cc-5h",
          title: tr("sidebar.quota.fiveHourWindow"),
          utilization: cc.fiveHour.utilization,
          resetsAt: cc.fiveHour.resetsAt,
          rawSeverity: cc.fiveHour.severity,
          nowMs,
          paceNowMs,
          locale,
        }),
      );
    }
    if (typeof cc.sevenDay?.utilization === "number" && Number.isFinite(cc.sevenDay.utilization)) {
      windows.push(
        buildWindowItem({
          key: "cc-7d",
          title: tr("sidebar.quota.weeklyWindow"),
          utilization: cc.sevenDay.utilization,
          resetsAt: cc.sevenDay.resetsAt,
          rawSeverity: cc.sevenDay.severity,
          paceWindowMinutes: WEEKLY_WINDOW_MINUTES,
          nowMs,
          paceNowMs,
          locale,
        }),
      );
    }
    for (const [idx, scoped] of (Array.isArray(cc.scoped) ? cc.scoped : []).entries()) {
      if (!scoped || typeof scoped.utilization !== "number" || !Number.isFinite(scoped.utilization)) continue;
      windows.push(
        buildWindowItem({
          key: `cc-scoped-${idx}`,
          title: trVars("sidebar.quota.modelWeeklyWindow", { model: scoped.modelDisplayName }),
          utilization: scoped.utilization,
          resetsAt: scoped.resetsAt,
          rawSeverity: scoped.severity,
          nowMs,
          paceNowMs,
          locale,
        }),
      );
    }
    if (windows.length > 0) {
      const details: string[] = [];
      if (cc.extraUsage?.isEnabled) details.push(tr("sidebar.quota.extraUsageEnabled"));
      sections.push({
        key: "claude",
        title: "Claude",
        note: sharedNote,
        planLabel: formatClaudePlan(cc),
        windows,
        notices: [],
        details,
      });
    }
  }

  const cx = input.codex;
  if (cx && cx.available !== false) {
    const windows: QuotaHoverWindow[] = [];
    const primary = cx.rate_limit?.primary_window;
    const secondary = cx.rate_limit?.secondary_window;

    const addCodexWindow = (
      key: string,
      w: typeof primary,
      fallbackKey: string,
      defaultMinutes: number,
    ) => {
      if (!w || typeof w.used_percent !== "number" || !Number.isFinite(w.used_percent)) return;
      const minutes =
        typeof w.limit_window_seconds === "number" && w.limit_window_seconds > 0
          ? Math.round(w.limit_window_seconds / 60)
          : defaultMinutes;
      const resetsAt =
        typeof w.reset_at === "number" && Number.isFinite(w.reset_at)
          ? w.reset_at
          : typeof w.reset_after_seconds === "number" && Number.isFinite(w.reset_after_seconds)
            ? Math.floor(nowMs / 1000) + w.reset_after_seconds
            : null;
      windows.push(
        buildWindowItem({
          key,
          title: quotaWindowTitleFromMinutes(minutes, fallbackKey),
          utilization: w.used_percent,
          resetsAt,
          paceWindowMinutes: minutes === WEEKLY_WINDOW_MINUTES ? WEEKLY_WINDOW_MINUTES : undefined,
          nowMs,
          paceNowMs: nowMs,
          locale,
        }),
      );
    };

    addCodexWindow("cx-5h", primary, "sidebar.quota.fiveHourWindow", 300);
    addCodexWindow("cx-7d", secondary, "sidebar.quota.weeklyWindow", WEEKLY_WINDOW_MINUTES);

    if (windows.length > 0) {
      sections.push({
        key: "codex",
        title: "Codex",
        note: sharedNote,
        planLabel: formatCodexPlanType(cx.plan_type),
        windows,
        notices: cx.rate_limit?.limit_reached
          ? [{ text: tr("sidebar.quota.limitRejected"), tone: "crit" }]
          : [],
        details: [],
      });
    }
  }

  const fiveHUtils = [
    cc?.available ? cc.fiveHour?.utilization : undefined,
    cx?.available !== false ? cx?.rate_limit?.primary_window?.used_percent : undefined,
  ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const sevenDUtils = [
    cc?.available ? cc.sevenDay?.utilization : undefined,
    cx?.available !== false ? cx?.rate_limit?.secondary_window?.used_percent : undefined,
  ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const hasSubWindows = fiveHUtils.length > 0 || sevenDUtils.length > 0;
  const fiveHourUsed = hasSubWindows
    ? personalUsedPct !== null
      ? personalUsedPct
      : fiveHUtils.length > 0
        ? Math.max(...fiveHUtils)
        : null
    : null;
  const weeklyUsed = sevenDUtils.length > 0 ? Math.max(...sevenDUtils) : null;

  return { fiveHourUsed, weeklyUsed, personalRatio, sections };
}
