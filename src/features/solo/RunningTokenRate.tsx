/**
 * [INPUT]:  The active session's speed history (`tokenRateStore`), elapsed time and output so far.
 * [OUTPUT]: The right side of the running status, `7m 34s · 100 tok/s` (or `· ↓ 19.6k tok` before a speed is
 *           known), with a card on hover: latest speed, its chart, average, output, peak and reasoning share.
 * [POS]:    `src/features/solo/`. Upstream: `features/cc-agent/RunningTokenRatePopover.tsx`.
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { traceRateMarks } from "../../agent/usage/generationTrace";
import { RATE_SAMPLE_FRESH_MS } from "../../agent/usage/runningTokenRateHistory";
import { Icon } from "../../components/Icon";
import {
  GenerationTraceChart,
  traceEndMs,
  tracePoints,
  traceThinkingShare,
} from "../../components/chat/GenerationTraceChart";
import { formatCompactTokens, formatTokenRate } from "../../components/chat/messageActionBarModel";
import { AppHoverCard, createPinnableHover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import type { SessionTokenRate } from "../../state/tokenRateStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export interface RunningRateView {
  /** Tokens per second of the last minute's newest reading, or of this turn's last one while a tool runs. */
  rate: string | null;
  average: string | null;
  peak: string | null;
  outputTokens: number;
}

/** What the running status says about speed, from the measured history alone. */
export function resolveRunningRate(
  entry: SessionTokenRate | undefined,
  startedAt: number | undefined,
  now: number,
): RunningRateView | null {
  const speed = entry?.speed;
  if (!entry || !speed || startedAt === undefined || entry.history.startedAt !== startedAt) return null;
  const { history } = entry;
  const fresh = history.latestSampleAt !== undefined && now - history.latestSampleAt < RATE_SAMPLE_FRESH_MS;
  const lastSample = history.samples.at(-1);
  const latest = fresh && history.latestRate !== null
    ? history.latestRate
    : !speed.streaming && lastSample?.turnStartedAt === startedAt
      ? lastSample.rate
      : null;
  return {
    rate: latest === null ? null : formatTokenRate(latest, 1000),
    average: formatTokenRate(speed.tokens, speed.elapsedMs),
    peak: history.peak > 0 ? formatTokenRate(history.peak, 1000) : null,
    outputTokens: speed.totalOutputTokens ?? speed.tokens,
  };
}

export function RunningTokenRate(props: {
  elapsedText: string;
  tokenCount: number;
  entry: SessionTokenRate | undefined;
  startedAt: number | undefined;
  now: number;
}) {
  const tokens = () => activeTheme().tokens;
  const hover = createPinnableHover();
  const view = () => resolveRunningRate(props.entry, props.startedAt, props.now);
  const trace = () => props.entry?.history.trace;
  const samples = () =>
    (props.entry?.history.samples ?? []).filter((s) => s.turnStartedAt === props.startedAt);
  const points = () => {
    const stored = trace();
    return stored?.speed.length ? tracePoints(stored) : samples().map((s) => ({ at: s.durationMs, rate: s.rate }));
  };
  const fromMs = () => (trace()?.speed.length ? 0 : (samples()[0]?.durationMs ?? 0));
  const toMs = () => (trace()?.speed.length ? traceEndMs(trace()!) : (samples().at(-1)?.durationMs ?? 0));

  const metaStyle = () => ({
    fontSize: FONT["13"],
    fontWeight: WEIGHT.medium,
    fontVariant: ["tabular-nums" as const],
    color: hover.open()
      ? themeColor("text-primary", tokens().textPrimary)
      : themeColor("status-bar-meta", tokens().textTertiary),
  });
  const rateText = (value: string | null | undefined) =>
    value ? trVars("chat.runningStatus.tokenRate", { rate: value }) : "—";
  const figures = () => {
    const share = trace() ? traceThinkingShare(trace()!) : null;
    return [
      { key: "average", label: tr("chat.runningStatus.averageRate"), value: rateText(view()?.average) },
      {
        key: "output",
        label: tr("chat.runningStatus.outputTotal"),
        value: trVars("chat.runningStatus.tokenCount", { tokens: formatCompactTokens(view()?.outputTokens ?? 0) }),
      },
      { key: "peak", label: tr("chat.runningStatus.observedPeak"), value: rateText(view()?.peak) },
      ...(share ? [{ key: "thinking", label: tr("chat.runningStatus.thinkingShare"), value: share }] : []),
    ];
  };

  const status = () => (
    <>
      <Text testID="solo-running-elapsed-text" style={metaStyle()}>
        {props.elapsedText}
      </Text>
      <If when={Boolean(view()?.rate) || props.tokenCount > 0}>
        <Text style={metaStyle()}>·</Text>
        <If
          when={view()?.rate ?? null}
          else={
            <>
              <Icon name="arrow-down" size={13} color={metaStyle().color} />
              <Text testID="solo-running-token-count" style={metaStyle()}>
                {trVars("chat.runningStatus.tokenCount", { tokens: formatCompactTokens(props.tokenCount) })}
              </Text>
            </>
          }
        >
          {(rate) => (
            <Text testID="solo-running-token-rate" style={metaStyle()}>
              {rateText(rate())}
            </Text>
          )}
        </If>
      </If>
    </>
  );
  const rowStyle = { flexDirection: "row" as const, alignItems: "center" as const, gap: SPACE["1.5"], flexShrink: 0 };

  return (
    <If when={view() !== null} else={<View style={rowStyle}>{status()}</View>}>
      <AppHoverCard
        testID="solo-running-rate-card"
        hover={hover}
        style={{ flexShrink: 0 }}
        popupStyle={{ width: 320, paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], gap: SPACE["3"] }}
        trigger={
          <Button
            testID="solo-running-rate-trigger"
            accessibilityHint={tr("chat.runningStatus.tokenRateDescription")}
            onPress={() => hover.press()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              ...rowStyle,
              height: 24,
              paddingHorizontal: SPACE["1"],
              borderRadius: RADIUS.full,
            }}
          >
            {status()}
          </Button>
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
          <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
              <Icon name="activity" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("chat.runningStatus.currentRate")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["1.5"] }}>
              <Text
                style={{
                  fontSize: FONT["28"],
                  lineHeight: 32,
                  fontWeight: WEIGHT.medium,
                  fontVariant: ["tabular-nums"],
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {view()?.rate ?? "—"}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("chat.runningStatus.tokenRateUnit")}
              </Text>
            </View>
          </View>
          <GenerationTraceChart
            testID="solo-running-rate-chart"
            points={points()}
            marks={trace() ? traceRateMarks(trace()!) : []}
            fromMs={fromMs()}
            toMs={toMs()}
            width={120}
            speedHeight={44}
            strokeHeight={14}
            keepSpeedHeight
            label={tr("chat.runningStatus.rateHistory")}
          />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["2"], height: 38 }}>
          <Each of={figures()} key={(f) => f.key}>
            {(figure) => (
              <View style={{ gap: SPACE["1"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {figure().label}
                </Text>
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: WEIGHT.medium,
                    fontVariant: ["tabular-nums"],
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                >
                  {figure().value}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </AppHoverCard>
    </If>
  );
}
