/**
 * INPUT:  Active Solo engine, session token/cost totals, context watermark, and reactive subscription
 *         usage (`claudeSubUsage`, `codexSubUsage`).
 * OUTPUT: Session bottom-right metadata strip mirroring Electron `TodaySpendChip` + `ContextCapacityHover`:
 *         - Window quota segments (`5小时 剩余 100% | 3天 剩余 94%`) + session segment (`本任务 28.1k tokens` or `本任务 $23.23`)
 *         - Hairline `1x10` vertical dividers and `AppHoverCard` usage card (hover, or press to keep it) linking to Settings -> Usage
 *         - `20x20` SVG circular context capacity ring + `%` with an `AppHoverCard` breakdown
 * POS:    Solo chat footer right-side status strip (`src/features/solo/SoloSessionStatusStrip.tsx`).
 */
import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { QuotaHoverCardContent } from "../../components/sidebar/SidebarQuotaEntry";
import { buildQuotaHoverState } from "../../components/sidebar/quotaCardModel";
import { formatCompactTokens } from "../../components/chat/messageActionBarModel";
import { AppHoverCard, createPinnableHover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { openSettingsAt, quotaStatus } from "../../state/appStore";
import { claudeSubUsage, codexSubUsage } from "../../state/p2NodeStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, SoloMessageUsage } from "../../transport/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const FIVE_HOUR_WINDOW_MINUTES = 5 * 60;
const WEEKLY_WINDOW_MINUTES = 7 * 24 * 60;

/** Formats USD currency matching Electron `TodaySpendChip` (`$23.23`). */
export function formatSessionUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0.00";
  if (amount >= 100) return `$${amount.toFixed(0)}`;
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  if (amount >= 0.01) return `$${amount.toFixed(2)}`;
  return `$${amount.toFixed(3)}`;
}

/** Mirrors Electron `formatCompactTimeUntilReset` (`TodaySpendChip.tsx:251-275`), tolerating both epoch seconds and ms. */
export function formatCompactTimeUntilReset(
  epochValue: number | null | undefined,
  nowMs: number,
  windowMinutes?: number | null,
): string | null {
  if (typeof epochValue !== "number" || !Number.isFinite(epochValue) || epochValue <= 0) {
    return null;
  }
  const resetMs = epochValue > 1e12 ? epochValue : epochValue * 1000;
  let remainMs = resetMs - nowMs;
  if (remainMs <= 0) return null;
  if (typeof windowMinutes === "number" && Number.isFinite(windowMinutes) && windowMinutes > 0) {
    remainMs = Math.min(remainMs, windowMinutes * MINUTE_MS);
  }
  if (remainMs >= DAY_MS) {
    return `${Math.ceil(remainMs / DAY_MS)}${tr("solo.meta.dayUnit")}`;
  }
  if (remainMs >= HOUR_MS) {
    return `${Math.ceil(remainMs / HOUR_MS)}${tr("solo.meta.hourUnit")}`;
  }
  if (remainMs >= MINUTE_MS) {
    return `${Math.ceil(remainMs / MINUTE_MS)}${tr("solo.meta.minuteUnit")}`;
  }
  return `${Math.max(1, Math.ceil(remainMs / 1000))}${tr("solo.meta.secondUnit")}`;
}

export interface SessionQuotaSegment {
  key: string;
  label: string;
  remainingPct: number;
  usedPct: number;
  text: string;
  alerting: boolean;
}

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function resolveQuotaSegments(engine: AgentEngine, nowMs: number): SessionQuotaSegment[] {
  const out: SessionQuotaSegment[] = [];
  if (engine === "codex") {
    const codex = codexSubUsage();
    const primary = codex?.rate_limit?.primary_window;
    if (codex?.available !== false && typeof primary?.used_percent === "number") {
      const used = clampPct(primary.used_percent);
      const rem = Math.round(100 - used);
      const winMin = primary.limit_window_seconds ? Math.round(primary.limit_window_seconds / 60) : FIVE_HOUR_WINDOW_MINUTES;
      const resetSec =
        primary.reset_at ??
        (typeof primary.reset_after_seconds === "number"
          ? Math.floor(nowMs / 1000) + primary.reset_after_seconds
          : null);
      const label = formatCompactTimeUntilReset(resetSec, nowMs, winMin) ?? tr("solo.meta.fiveHourLabel");
      out.push({
        key: "codex-primary",
        label,
        remainingPct: rem,
        usedPct: used,
        text: trVars("solo.meta.windowRemaining", { label, percent: rem }),
        alerting: rem <= 15,
      });
    }
    const secondary = codex?.rate_limit?.secondary_window;
    if (codex?.available !== false && typeof secondary?.used_percent === "number") {
      const used = clampPct(secondary.used_percent);
      const rem = Math.round(100 - used);
      const winMin = secondary.limit_window_seconds ? Math.round(secondary.limit_window_seconds / 60) : WEEKLY_WINDOW_MINUTES;
      const resetSec =
        secondary.reset_at ??
        (typeof secondary.reset_after_seconds === "number"
          ? Math.floor(nowMs / 1000) + secondary.reset_after_seconds
          : null);
      const label = formatCompactTimeUntilReset(resetSec, nowMs, winMin) ?? tr("solo.meta.weeklyLabel");
      out.push({
        key: "codex-secondary",
        label,
        remainingPct: rem,
        usedPct: used,
        text: trVars("solo.meta.windowRemaining", { label, percent: rem }),
        alerting: rem <= 15,
      });
    }
    return out;
  }

  const claude = claudeSubUsage();
  if (!claude || claude.available === false) return out;
  if (typeof claude.fiveHour?.utilization === "number" && Number.isFinite(claude.fiveHour.utilization)) {
    const used = clampPct(claude.fiveHour.utilization);
    const rem = Math.round(100 - used);
    const label =
      formatCompactTimeUntilReset(claude.fiveHour.resetsAt, nowMs, FIVE_HOUR_WINDOW_MINUTES) ??
      tr("solo.meta.fiveHourLabel");
    out.push({
      key: "claude-5h",
      label,
      remainingPct: rem,
      usedPct: used,
      text: trVars("solo.meta.windowRemaining", { label, percent: rem }),
      alerting: rem <= 15,
    });
  }
  if (typeof claude.sevenDay?.utilization === "number" && Number.isFinite(claude.sevenDay.utilization)) {
    const used = clampPct(claude.sevenDay.utilization);
    const rem = Math.round(100 - used);
    const label =
      formatCompactTimeUntilReset(claude.sevenDay.resetsAt, nowMs, WEEKLY_WINDOW_MINUTES) ??
      tr("solo.meta.weeklyLabel");
    out.push({
      key: "claude-7d",
      label,
      remainingPct: rem,
      usedPct: used,
      text: trVars("solo.meta.windowRemaining", { label, percent: rem }),
      alerting: rem <= 15,
    });
  }
  return out;
}

export interface SoloSessionStatusStripProps {
  engine: () => AgentEngine;
  sessionTokenTotal: () => number;
  sessionCostUsd: () => number;
  contextTokens: () => number;
  contextWindow: () => number;
  contextUsagePct: () => number;
  /** The token total is the server's 30-day ledger, not a sum of the messages at hand. */
  sessionTokensFromLedger?: () => boolean;
  latestTurnUsage?: () => SoloMessageUsage | undefined;
  compacting?: () => boolean;
  onCompact?: () => void;
}

export function SoloSessionStatusStrip(props: SoloSessionStatusStripProps) {
  const tokens = () => activeTheme().tokens;
  const quotaHover = createPinnableHover();
  const contextHover = createPinnableHover();

  const quotaSegments = () => resolveQuotaSegments(props.engine(), Date.now());

  // Mirrors Electron TodaySpendChip.tsx:1252-1262:
  // primary slot shows token count when positive, falling back to USD cost when token count is absent.
  const sessionSegment = () => {
    const toks = props.sessionTokenTotal();
    if (toks > 0) {
      return trVars("solo.meta.taskTokens", { tokens: formatCompactTokens(toks) });
    }
    const usd = props.sessionCostUsd();
    if (usd > 0) {
      return trVars("solo.meta.taskCost", { cost: formatSessionUsd(usd) });
    }
    return null;
  };

  const sessionLines = () => {
    const usd = props.sessionCostUsd();
    const toks = props.sessionTokenTotal();
    return {
      cost: usd > 0 ? trVars("quotaCard.sessionCost", { cost: formatSessionUsd(usd) }) : null,
      tokens: toks > 0 ? trVars("quotaCard.sessionTokens", { tokens: formatCompactTokens(toks) }) : null,
      note: toks > 0 && props.sessionTokensFromLedger?.() ? tr("quotaCard.taskTokensCoverage") : null,
    };
  };

  const allSegments = () => {
    const list: Array<{ key: string; text: string; alerting?: boolean }> = quotaSegments().map(
      (s) => ({ key: s.key, text: s.text, alerting: s.alerting }),
    );
    const sess = sessionSegment();
    if (sess) list.push({ key: "session", text: sess });
    return list;
  };

  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["3"], flexShrink: 1, minWidth: 0, maxWidth: "100%" }}>
      <If when={allSegments().length > 0}>
        <AppHoverCard
          testID="solo-meta-quota-popover"
          hover={quotaHover}
          style={{ flexShrink: 1, minWidth: 0 }}
          trigger={
            <Button
              testID="solo-meta-quota-strip"
              onPress={() => quotaHover.press()}
              hoverStyle={{ opacity: 0.8 }}
              style={{
                flexDirection: "row",
                // What does not fit goes on in the next line; cut off, a number would be a wrong one.
                flexWrap: "wrap",
                justifyContent: "flex-end",
                alignItems: "center",
                gap: SPACE["2"],
                rowGap: 0,
                minHeight: 20,
                minWidth: 0,
              }}
            >
              <Each of={allSegments().map((seg, idx) => ({ seg, idx }))} key={(item) => item.seg.key}>
                {(item) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], height: 20, flexShrink: 0 }}>
                    <If when={item().idx > 0}>
                      <View
                        style={{
                          width: 1,
                          height: 10,
                          backgroundColor: themeColor("border-default", tokens().borderDefault),
                        }}
                      />
                    </If>
                    <Text
                      style={{
                        numberOfLines: 1,
                        fontSize: FONT.xs,
                        lineHeight: 14,
                        fontWeight: WEIGHT.normal,
                        fontVariant: ["tabular-nums"],
                        color: item().seg.alerting
                          ? themeColor("warning-fg", tokens().warning)
                          : themeColor("text-secondary", tokens().textSecondary),
                      }}
                    >
                      {item().seg.text}
                    </Text>
                  </View>
                )}
              </Each>
            </Button>
          }
          popupStyle={{ width: 340, padding: 0, overflow: "hidden" }}
        >
          <QuotaHoverCardContent
            testID="solo-meta-quota-card"
            sections={() =>
              buildQuotaHoverState({
                claude: props.engine() === "claude-code" ? claudeSubUsage() : null,
                codex: props.engine() === "codex" ? codexSubUsage() : null,
                personalQuota: quotaStatus(),
              }).sections
            }
            sessionLines={sessionLines}
            turnUsage={props.latestTurnUsage}
            openUsageTestID="solo-meta-open-usage-btn"
            onOpenUsageHistory={() => {
              quotaHover.close();
              openSettingsAt("usage");
            }}
          />
        </AppHoverCard>
      </If>

      {/* Upstream `ContextCapacityHover.tsx:115-148`: 20x20 ring (strokeWidth 2.5) + gap-1 + 12px tabular-nums */}
      <AppHoverCard
        testID="solo-context-capacity-popover"
        hover={contextHover}
        style={{ flexShrink: 0 }}
        trigger={
          <Button
            testID="solo-context-capacity-chip"
            onPress={() => contextHover.press()}
            hoverStyle={{ opacity: 0.75 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              height: 20,
            }}
          >
            <Image
              src={(() => {
                const pct = Math.max(0, Math.min(100, props.contextUsagePct()));
                const size = 20;
                const sw = 2.5;
                const r = (size - sw) / 2;
                const c = 2 * Math.PI * r;
                const filled = (Math.round(pct) / 100) * c;
                const track = themeColor("quota-bar-track", tokens().borderDefault);
                const stroke =
                  pct > 90
                    ? themeColor("quota-bar-crit", tokens().destructive)
                    : pct > 70
                      ? themeColor("quota-bar-warn", tokens().warning)
                      : themeColor("quota-bar-fill", tokens().textSecondary);
                const progressCircle =
                  filled > 0.01
                    ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${filled.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`
                    : "";
                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${sw}"/>${progressCircle}</svg>`;
                return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
              })()}
              style={{ width: 20, height: 20, flexShrink: 0 }}
            />
            <Text
              style={{
                fontSize: FONT.xs,
                lineHeight: 12,
                fontWeight: WEIGHT.medium,
                fontVariant: ["tabular-nums"],
                color: themeColor("quota-bar-fill", tokens().textSecondary),
              }}
            >
              {`${Math.round(props.contextUsagePct())}%`}
            </Text>
          </Button>
        }
        popupStyle={{ width: 288, gap: SPACE["2.5"] }}
      >
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          >
            {tr("solo.meta.contextCapacity")}
          </Text>
          <Text
            testID="solo-context-capacity-detail"
            style={{
              fontSize: FONT.xs,
              lineHeight: 16,
              fontVariant: ["tabular-nums"],
              color: themeColor("text-secondary", tokens().textSecondary),
            }}
          >
            {props.contextTokens() > 0 && props.contextWindow() > 0
              ? trVars("solo.meta.contextSummary", {
                  used: formatCompactTokens(props.contextTokens()),
                  total: formatCompactTokens(props.contextWindow()),
                  percent: Math.round(props.contextUsagePct()),
                })
              : tr("solo.meta.contextNoData")}
          </Text>
        </View>
        <View
          style={{
            height: 6,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("quota-bar-track", tokens().borderDefault),
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: "100%",
              width: `${Math.max(0, Math.min(100, Math.round(props.contextUsagePct())))}%`,
              borderRadius: RADIUS.full,
              backgroundColor:
                props.contextUsagePct() > 90
                  ? themeColor("quota-bar-crit", tokens().destructive)
                  : props.contextUsagePct() > 70
                    ? themeColor("quota-bar-warn", tokens().warning)
                    : themeColor("quota-bar-fill", tokens().textSecondary),
            }}
          />
        </View>
        <If when={Boolean(props.onCompact)}>
          <View
            style={{
              paddingTop: SPACE["2"],
              borderTopWidth: 1,
              borderColor: themeColor("border-default", tokens().borderSubtle),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("solo.meta.compactHint")}
            </Text>
            <Button
              testID="solo-context-compact-btn"
              disabled={Boolean(props.compacting?.())}
              onPress={() => {
                contextHover.close();
                props.onCompact?.();
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 26,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface", tokens().surface),
                opacity: props.compacting?.() ? 0.5 : 1,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {props.compacting?.() ? tr("solo.menu.compacting") : tr("solo.menu.compact")}
              </Text>
            </Button>
          </View>
        </If>
      </AppHoverCard>
    </View>
  );
}
