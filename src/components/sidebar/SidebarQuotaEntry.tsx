/**
 * [INPUT]:  Reactive subscription usage (`claudeSubUsage`, `codexSubUsage`), personal `quotaStatus`,
 *           and shared view-model `buildQuotaHoverState`.
 * [OUTPUT]: Shared `SidebarQuotaEntry` rendered inside wide `QuickChatBar` (`inFooter={true}`)
 *           or narrow `SidebarShell` above `SidebarFooter` (`inFooter={false}`), plus rich
 *           Electron-aligned `QuotaHoverCardContent` popover showing Claude & Codex shared
 *           subscriptions, plan badges, remaining bars, reset timestamps, and pace trends.
 * [POS]:    Shared shell/sidebar quota component (`src/components/sidebar/SidebarQuotaEntry.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { cleanup, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import {
  connectionMode,
  credentials,
  openSettingsAt,
  quotaStatus,
  refreshCurrentCredentials,
} from "../../state/appStore";
import {
  claudeSubUsage,
  codexSubUsage,
  refreshSubscriptionQuotasAction,
} from "../../state/p2NodeStore";
import type { SoloMessageUsage } from "../../transport/types";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import {
  formatCacheHitRate,
  formatCompactTokens,
  formatTurnCostUsd,
  formatTurnDuration,
  formatTurnTokenRate,
  totalUsageTokens,
} from "../chat/messageActionBarModel";
import { AppPopover } from "../ui";
import {
  buildQuotaHoverState,
  quotaSeverity,
  roundRemainingQuotaPercent,
  type QuotaHoverSection,
  type QuotaHoverWindow,
} from "./quotaCardModel";

function severityColor(utilization: number, tokens: ReturnType<typeof activeTheme>["tokens"]): string {
  const severity = quotaSeverity(utilization);
  if (severity === "crit") return themeColor("quota-bar-crit", tokens.destructive);
  if (severity === "warn") return themeColor("quota-bar-warn", tokens.warning);
  return themeColor("sidebar-nav-text", tokens.textSecondary);
}

function windowBarFillColor(
  severity: QuotaHoverWindow["severity"],
  tokens: ReturnType<typeof activeTheme>["tokens"],
): string {
  if (severity === "crit") return themeColor("quota-bar-crit", tokens.destructive);
  if (severity === "warn") return themeColor("quota-bar-warn", tokens.warning);
  return themeColor("quota-bar-fill", tokens.textSecondary);
}

export function buildQuotaSummaryState(): {
  fiveHourUsed: number | null;
  weeklyUsed: number | null;
  personalRatio: string | null;
  sections: QuotaHoverSection[];
} {
  return buildQuotaHoverState({
    claude: claudeSubUsage(),
    codex: codexSubUsage(),
    personalQuota: quotaStatus(),
  });
}

function QuotaDivider() {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        height: 1,
        marginHorizontal: SPACE["4"],
        marginVertical: SPACE["1.5"],
        backgroundColor: themeColor("border-default", tokens().borderDefault),
      }}
    />
  );
}

/** Upstream `QuotaHoverCard.tsx` `TurnUsageSection`: one row per known figure of the turn. */
export function quotaTurnRows(usage: SoloMessageUsage): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  const total = totalUsageTokens(usage);
  if (total > 0) {
    rows.push({
      label: tr("quotaCard.tokenLabel"),
      value: `${formatCompactTokens(total)}${trVars("quotaCard.tokenBreakdown", {
        input: formatCompactTokens(usage.inputTokens ?? 0),
        output: formatCompactTokens(usage.outputTokens ?? 0),
      })}`,
    });
  }
  const hitRate = formatCacheHitRate(usage);
  if (hitRate) {
    rows.push({
      label: tr("quotaCard.cacheLabel"),
      value: trVars("quotaCard.cacheValue", {
        read: formatCompactTokens(usage.cacheReadTokens ?? 0),
        create: formatCompactTokens(usage.cacheCreateTokens ?? 0),
        rate: hitRate,
      }),
    });
  }
  const duration = usage.turnDurationMs ? formatTurnDuration(usage.turnDurationMs, (key, vars) => trVars(key, vars ?? {})) : null;
  if (duration) rows.push({ label: tr("quotaCard.timeLabel"), value: duration });
  const rate = formatTurnTokenRate(usage);
  if (rate) rows.push({ label: tr("quotaCard.speedLabel"), value: trVars("quotaCard.rateValue", { rate }) });
  if (usage.model) rows.push({ label: tr("quotaCard.modelLabel"), value: usage.model });
  return rows;
}

/** Shared Electron-aligned `QuotaHoverCard` body (Claude/Codex headers, plan pills, bars, reset times, pace trends). */
export function QuotaHoverCardContent(props: {
  testID?: string;
  sections: () => QuotaHoverSection[];
  /** What the open task used so far, and where the token figure comes from. */
  sessionLines?: () => { cost: string | null; tokens: string | null; note: string | null };
  /** The newest finished turn of the open task. */
  turnUsage?: () => SoloMessageUsage | undefined;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onOpenUsageHistory?: () => void;
  openUsageTestID?: string;
}) {
  const tokens = () => activeTheme().tokens;
  const session = () => props.sessionLines?.();
  const leadStyle = () => ({
    fontSize: FONT.sm,
    fontWeight: WEIGHT.medium,
    fontVariant: ["tabular-nums" as const],
    color: themeColor("text-primary", tokens().textPrimary),
  });
  const noteStyle = () => ({
    fontSize: FONT.xs,
    fontVariant: ["tabular-nums" as const],
    color: themeColor("text-secondary", tokens().textSecondary),
  });
  return (
    <View
      testID={props.testID ?? "quota-hover-card"}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      style={{ width: "100%", paddingTop: SPACE["1.5"], paddingBottom: SPACE["2"] }}
    >
      <Each
        of={props.sections().map((section, idx) => ({ section, idx }))}
        key={(entry) => entry.section.key}
      >
        {(entry) => (
          <View testID={`quota-account-section-${entry().section.key}`}>
            <If when={entry().idx > 0}>
              <QuotaDivider />
            </If>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                paddingHorizontal: SPACE["4"],
                paddingTop: SPACE["2.5"],
                paddingBottom: SPACE["1.5"],
              }}
            >
              <Text
                style={{
                  fontSize: FONT.xs,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-secondary", tokens().textSecondary),
                  flexShrink: 0,
                }}
              >
                {entry().section.title}
              </Text>
              <If when={Boolean(entry().section.note)}>
                <Text
                  testID={`quota-shared-note-${entry().section.key}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: FONT.xs,
                    color: themeColor("text-secondary", tokens().textSecondary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {entry().section.note ?? ""}
                </Text>
              </If>
              <If when={Boolean(entry().section.planLabel)}>
                <View
                  testID={`quota-plan-badge-${entry().section.key}`}
                  style={{
                    marginLeft: "auto",
                    paddingHorizontal: 8,
                    paddingVertical: 1,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    flexShrink: 0,
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT["11"],
                      fontWeight: WEIGHT.medium,
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {entry().section.planLabel ?? ""}
                  </Text>
                </View>
              </If>
            </View>

            <If when={entry().section.windows.length > 0}>
              <QuotaDivider />
            </If>

            <Each of={entry().section.windows} key={(w) => w.key}>
              {(win) => (
                <View
                  testID={`quota-window-${win().key}`}
                  style={{
                    paddingHorizontal: SPACE["4"],
                    paddingTop: SPACE["2"],
                    paddingBottom: SPACE["1.5"],
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.sm,
                      fontWeight: WEIGHT.medium,
                      color:
                        win().severity === "crit"
                          ? themeColor("quota-bar-crit", tokens().destructive)
                          : themeColor("text-primary", tokens().textPrimary),
                      marginBottom: SPACE["2"],
                    }}
                  >
                    {win().title}
                  </Text>
                  <View
                    style={{
                      height: 6,
                      width: "100%",
                      borderRadius: RADIUS.full,
                      backgroundColor: themeColor("quota-bar-track", tokens().borderDefault),
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        height: "100%",
                        width: `${Math.max(0, Math.min(100, win().remainingPct))}%`,
                        borderRadius: RADIUS.full,
                        backgroundColor: windowBarFillColor(win().severity, tokens()),
                      }}
                    />
                  </View>
                  <View
                    style={{
                      marginTop: 7,
                      flexDirection: "row",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: SPACE["3"],
                    }}
                  >
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        fontWeight: WEIGHT.medium,
                        fontVariant: ["tabular-nums"],
                        color: themeColor("text-primary", tokens().textPrimary),
                      }}
                    >
                      {trVars("sidebar.quota.remaining", { percent: win().remainingPct })}
                    </Text>
                    <If when={Boolean(win().resetLabel)}>
                      <Text
                        testID={`quota-reset-${win().key}`}
                        style={{
                          fontSize: FONT.xs,
                          fontVariant: ["tabular-nums"],
                          color: themeColor("text-secondary", tokens().textSecondary),
                          flexShrink: 0,
                        }}
                      >
                        {win().resetLabel ?? ""}
                      </Text>
                    </If>
                  </View>
                  <If when={Boolean(win().paceLabel)}>
                    <Text
                      testID={`quota-pace-${win().key}`}
                      style={{
                        marginTop: 3,
                        fontSize: FONT.xs,
                        color: themeColor("text-secondary", tokens().textSecondary),
                      }}
                    >
                      {win().paceLabel ?? ""}
                    </Text>
                  </If>
                </View>
              )}
            </Each>

            <Each of={entry().section.notices} key={(n) => n.text}>
              {(notice) => (
                <View>
                  <QuotaDivider />
                  <Text
                    style={{
                      paddingHorizontal: SPACE["4"],
                      paddingVertical: SPACE["1.5"],
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color:
                        notice().tone === "crit"
                          ? themeColor("quota-bar-crit", tokens().destructive)
                          : themeColor("quota-bar-warn", tokens().warning),
                    }}
                  >
                    {notice().text}
                  </Text>
                </View>
              )}
            </Each>

            <If when={entry().section.details.length > 0}>
              <QuotaDivider />
              <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["1.5"], gap: 2 }}>
                <Each of={entry().section.details} key={(d) => d}>
                  {(detail) => (
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {detail()}
                    </Text>
                  )}
                </Each>
              </View>
            </If>
          </View>
        )}
      </Each>

      <If when={Boolean(session()?.cost || session()?.tokens)}>
        <QuotaDivider />
        <View testID="quota-session-usage" style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["1.5"], gap: 4 }}>
          <If when={session()?.cost ?? null}>{(line) => <Text style={leadStyle()}>{line()}</Text>}</If>
          <If when={session()?.tokens ?? null}>
            {(line) => <Text style={session()?.cost ? noteStyle() : leadStyle()}>{line()}</Text>}
          </If>
          <If when={session()?.note ?? null}>{(line) => <Text style={noteStyle()}>{line()}</Text>}</If>
        </View>
      </If>

      <If when={props.turnUsage?.()}>
        {(usage) => (
          <View>
            <QuotaDivider />
            <View testID="quota-turn-usage" style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["1.5"], gap: 5 }}>
              <Text style={leadStyle()}>
                {usage().costUsd
                  ? trVars("quotaCard.costLine", { cost: formatTurnCostUsd(usage().costUsd!) })
                  : tr("quotaCard.turnCostUnavailable")}
              </Text>
              <Each of={quotaTurnRows(usage())} key={(row) => row.label}>
                {(row) => (
                  <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: SPACE["3"] }}>
                    <Text style={{ ...noteStyle(), fontSize: FONT["13"], flexShrink: 0 }}>{row().label}</Text>
                    <Text
                      style={{
                        flexShrink: 1,
                        minWidth: 0,
                        textAlign: "right",
                        fontSize: FONT["13"],
                        fontWeight: WEIGHT.medium,
                        fontVariant: ["tabular-nums"],
                        color: themeColor("text-primary", tokens().textPrimary),
                      }}
                    >
                      {row().value}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </If>

      <If when={Boolean(props.onOpenUsageHistory)}>
        <QuotaDivider />
        <View style={{ paddingHorizontal: SPACE["2"], paddingTop: 2 }}>
          <Button
            testID={props.openUsageTestID ?? "quota-hover-open-usage-btn"}
            onPress={() => props.onOpenUsageHistory?.()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.full,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <Icon name="bar-chart-3" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("sidebar.quota.viewHistory")}
              </Text>
            </View>
            <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
          </Button>
        </View>
      </If>
    </View>
  );
}

export function SidebarQuotaEntry(props: { inFooter?: boolean }) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRefreshAt = 0;

  cleanup(() => {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  });

  function maybeRefreshOnOpen(next: boolean): void {
    if (!next || connectionMode() !== "real") return;
    const now = Date.now();
    if (now - lastRefreshAt < 30_000) return;
    lastRefreshAt = now;
    void refreshSubscriptionQuotasAction("real", credentials(), false, refreshCurrentCredentials);
  }

  function scheduleHover(next: boolean): void {
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      open.set(next);
      maybeRefreshOnOpen(next);
    }, next ? 180 : 220);
  }

  const state = () => buildQuotaSummaryState();
  const hasEntry = () =>
    state().fiveHourUsed !== null || state().weeklyUsed !== null || state().personalRatio !== null;
  const inFooter = () => Boolean(props.inFooter);
  const navText = () =>
    inFooter()
      ? themeColor("text-secondary", tokens().textSecondary)
      : themeColor("sidebar-nav-text", tokens().textPrimary);

  const summarySegments = () => {
    const s = state();
    const segs: Array<{ key: string; text: string; color: string }> = [];
    if (s.fiveHourUsed !== null) {
      segs.push({
        key: "5h",
        text: `5h ${roundRemainingQuotaPercent(100 - s.fiveHourUsed)}%`,
        color: severityColor(s.fiveHourUsed, tokens()),
      });
    }
    if (s.weeklyUsed !== null) {
      segs.push({
        key: "7d",
        text: `${tr("quickChat.weekShort")} ${roundRemainingQuotaPercent(100 - s.weeklyUsed)}%`,
        color: severityColor(s.weeklyUsed, tokens()),
      });
    }
    if (segs.length === 0 && s.personalRatio) {
      segs.push({
        key: "ratio",
        text: s.personalRatio,
        color: quotaStatus()?.exceeded
          ? themeColor("error-fg", tokens().destructive)
          : navText(),
      });
    }
    return segs;
  };

  return (
    <If when={hasEntry()}>
      <View
        style={
          inFooter()
            ? { minWidth: 0 }
            : {
                // As high as its row whatever wraps it, so that the task list above never gets its space.
                height: 32 + SPACE["1"] * 2,
                flexShrink: 0,
                paddingHorizontal: SPACE["3"],
                paddingVertical: SPACE["1"],
              }
        }
      >
        <AppPopover
          testID={inFooter() ? "shell-quota-popover" : "sidebar-quota-popover"}
          open={open()}
          onOpenChange={({ open: next }) => {
            open.set(next);
            maybeRefreshOnOpen(next);
          }}
          placement={inFooter() ? "top" : "right"}
          align={inFooter() ? "start" : "end"}
          offset={8}
          popupStyle={{ width: 332, padding: 0, overflow: "hidden" }}
          trigger={
            <Button
              testID={inFooter() ? "shell-quota-badge" : "sidebar-quota-entry"}
              accessibilityLabel={tr("sidebar.quota")}
              onMouseEnter={() => scheduleHover(true)}
              onMouseLeave={() => scheduleHover(false)}
              hoverStyle={{
                backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover),
              }}
              style={
                inFooter()
                  ? {
                      height: 24,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1.5"],
                    }
                  : {
                      height: 32,
                      width: "100%",
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2.5"],
                    }
              }
            >
              <Icon
                name="gauge"
                size={inFooter() ? 15 : 16}
                strokeWidth={1.75}
                color={
                  quotaStatus()?.exceeded
                    ? themeColor("error-fg", tokens().destructive)
                    : navText()
                }
              />
              <Text
                style={{
                  fontSize: inFooter() ? FONT.xs : FONT.sm,
                  fontWeight: WEIGHT.normal,
                  color: navText(),
                  flexShrink: 0,
                }}
              >
                {tr("sidebar.quota")}
              </Text>
              <View
                style={{
                  marginLeft: inFooter() ? 0 : "auto",
                  minWidth: 0,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Each of={summarySegments()} key={(seg) => seg.key}>
                  {(seg, idx) => (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                      <If when={idx() > 0}>
                        <Text
                          style={{
                            fontSize: FONT.xs,
                            color: themeColor("text-tertiary", tokens().textTertiary),
                          }}
                        >
                          ·
                        </Text>
                      </If>
                      <Text
                        style={{
                          fontSize: FONT.xs,
                          fontWeight: WEIGHT.normal,
                          fontVariant: ["tabular-nums"],
                          color: inFooter()
                            ? quotaStatus()?.exceeded
                              ? themeColor("error-fg", tokens().destructive)
                              : navText()
                            : seg().color,
                          numberOfLines: 1,
                        }}
                      >
                        {seg().text}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </Button>
          }
        >
          <QuotaHoverCardContent
            testID="quota-hover-card"
            sections={() => state().sections}
            onMouseEnter={() => scheduleHover(true)}
            onMouseLeave={() => scheduleHover(false)}
            openUsageTestID="quota-hover-open-usage-btn"
            onOpenUsageHistory={() => {
              open.set(false);
              openSettingsAt("usage");
            }}
          />
        </AppPopover>
      </View>
    </If>
  );
}
