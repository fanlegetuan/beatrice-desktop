/**
 * [INPUT]:  Speed readings and finished requests of one turn.
 * [OUTPUT]: `GenerationTraceChart`: speed as a line, the reasoning of each request as strokes below it.
 *           `TurnGenerationTrace`: that chart for a finished turn, with one line that sums it up.
 * [POS]:    `src/components/chat/`. Upstream: `components/status/{GenerationTraceChart,TurnGenerationTrace}.tsx`.
 *           What the pointer picked floats above the chart, over the edge of the card it is in.
 */
import { Canvas, Overlay, Text, View, signal } from "nsh";
import {
  binThinkingMarks,
  formatThinkingShare,
  thinkingStrokeLength,
  traceRateMarks,
  type GenerationTrace,
} from "../../agent/usage/generationTrace";
import type { RateMark } from "../../agent/usage/runningTokenRateHistory";
import { tr, trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { formatCompactTokens } from "./messageActionBarModel";

/** Strokes a turn of any length is drawn with: its requests are grouped into this many time slices. */
const THINKING_COLUMNS = 28;
const PAD_LEFT = 4;
const PAD_RIGHT = 8;
const SPEED_TOP = 8;
const STROKE_GAP = 3;
const STROKE_FLOOR = 1.5;

export interface TraceChartPoint {
  /** Position on the generation-time axis, in ms. */
  at: number;
  rate: number;
  /** The settled average of one request, not a reading of the stream. */
  settled?: boolean;
}

export interface TraceChartGeometry {
  height: number;
  speedHeight: number;
  line: Array<{ x: number; y: number }>;
  strokes: Array<{ column: number; x: number; top: number; bottom: number; thinkingTokens: number }>;
  strokeWidth: number;
}

export function layoutTraceChart(input: {
  points: readonly TraceChartPoint[];
  marks: readonly RateMark[];
  fromMs: number;
  toMs: number;
  width: number;
  speedHeight: number;
  strokeHeight: number;
  /** Hold the curve's room before its first readings arrive. */
  keepSpeedHeight?: boolean;
}): TraceChartGeometry {
  const { points, fromMs, toMs, strokeHeight } = input;
  const plotWidth = input.width - PAD_LEFT - PAD_RIGHT;
  const span = toMs - fromMs;
  const columns = binThinkingMarks(input.marks, fromMs, toMs, THINKING_COLUMNS);
  const showThinking = columns.some((c) => c.thinkingTokens !== null);
  const hasCurve = points.length > 1 || points.some((p) => p.settled);
  const speedHeight = input.keepSpeedHeight || hasCurve || !showThinking ? input.speedHeight : STROKE_GAP;
  const ceiling = Math.max(1, ...points.map((p) => p.rate));
  const maxThinking = Math.max(0, ...columns.map((c) => c.thinkingTokens ?? 0));
  const pitch = plotWidth / THINKING_COLUMNS;
  const top = speedHeight + STROKE_GAP;
  return {
    speedHeight,
    height: speedHeight + (showThinking ? STROKE_GAP + strokeHeight + 1 : 4),
    line: points.map((p) => ({
      x: PAD_LEFT + (span > 0 ? ((p.at - fromMs) / span) * plotWidth : plotWidth),
      y: speedHeight - (p.rate / ceiling) * (speedHeight - SPEED_TOP),
    })),
    strokes: columns.flatMap(({ column, thinkingTokens }) =>
      thinkingTokens === null
        ? []
        : [
            {
              column,
              thinkingTokens,
              x: PAD_LEFT + (column + 0.5) * pitch,
              top,
              bottom: top + thinkingStrokeLength(thinkingTokens, maxThinking, strokeHeight, STROKE_FLOOR),
            },
          ],
    ),
    strokeWidth: Math.max(1.5, Math.min(5, pitch * 0.45)),
  };
}

/** What the pointer is over: the nearest measured reading, never a value read off the line between two. */
export function pickTracePoint(
  points: readonly TraceChartPoint[],
  geometry: TraceChartGeometry,
  x: number,
  width: number,
): { index: number; column: number; thinkingTokens: number | null } | null {
  if (points.length === 0) return null;
  const pitch = (width - PAD_LEFT - PAD_RIGHT) / THINKING_COLUMNS;
  // A single reading is picked wherever the pointer is.
  const at = points.length === 1 ? geometry.line[0]!.x : x;
  const column = Math.min(THINKING_COLUMNS - 1, Math.max(0, Math.floor((at - PAD_LEFT) / pitch)));
  const center = PAD_LEFT + (column + 0.5) * pitch;
  let index = 0;
  geometry.line.forEach((p, i) => {
    if (Math.abs(p.x - center) < Math.abs(geometry.line[index].x - center)) index = i;
  });
  return { index, column, thinkingTokens: geometry.strokes.find((s) => s.column === column)?.thinkingTokens ?? null };
}

function formatClock(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function GenerationTraceChart(props: {
  testID?: string;
  points: readonly TraceChartPoint[];
  marks: readonly RateMark[];
  fromMs: number;
  toMs: number;
  width: number;
  speedHeight: number;
  strokeHeight: number;
  keepSpeedHeight?: boolean;
  label: string;
}) {
  const pointerX = signal<number | null>(null);
  /** Where the chart is in its window. */
  const corner = signal({ x: 0, y: 0 });
  const geometry = () => layoutTraceChart(props);
  const picked = () => {
    const x = pointerX();
    return x === null ? null : pickTracePoint(props.points, geometry(), x, props.width);
  };
  const ink = () => themeColor("text-primary", activeTheme().tokens.textPrimary);

  const readout = () => {
    const pick = picked();
    const point = pick && props.points[pick.index];
    if (!pick || !point) return null;
    const rate = Math.round(point.rate * 10) / 10;
    return {
      speed: point.settled
        ? `${tr("chat.runningStatus.lastRequestRate")} · ${trVars("chat.runningStatus.tokenRate", { rate })}`
        : trVars("usageDetails.performanceRateLine", { rate }),
      clock: formatClock(point.at - (props.toMs > props.fromMs ? props.fromMs : 0)),
      thinking: pick.thinkingTokens ? trVars("usageDetails.traceThinkingTokens", { thinking: formatCompactTokens(pick.thinkingTokens) }) : "",
      x: corner().x + PAD_LEFT + ((pick.column + 0.5) * (props.width - PAD_LEFT - PAD_RIGHT)) / THINKING_COLUMNS,
    };
  };
  const tipText = () => ({ fontSize: FONT.xs, lineHeight: 18, fontVariant: ["tabular-nums" as const], color: themeColor("tooltip-text", activeTheme().tokens.accentFg) });

  return (
    <View
      testID={props.testID}
      role="image"
      accessibilityLabel={props.label}
      onMouseMove={(e) => {
        corner.set({ x: e.pagePosition.x - e.position.x, y: e.pagePosition.y - e.position.y });
        pointerX.set(e.position.x);
      }}
      onMouseLeave={() => {
        pointerX.set(null);
      }}
      style={{ width: props.width, height: geometry().height, flexShrink: 0, cursor: props.points.length > 0 ? "crosshair" : undefined }}
    >
      <Canvas
        style={{ width: props.width, height: geometry().height }}
        draw={(cx) => {
          const { line, strokes, speedHeight, strokeWidth } = geometry();
          const pick = picked();
          cx.strokeStyle = ink();
          cx.fillStyle = ink();
          cx.globalAlpha = 0.12;
          cx.lineWidth = 1;
          cx.beginPath();
          cx.moveTo(PAD_LEFT, speedHeight);
          cx.lineTo(props.width - PAD_RIGHT, speedHeight);
          cx.stroke();
          if (line.length > 1) {
            const trace = () => {
              cx.beginPath();
              line.forEach((p, i) => (i === 0 ? cx.moveTo(p.x, p.y) : cx.lineTo(p.x, p.y)));
            };
            trace();
            cx.lineTo(line[line.length - 1].x, speedHeight);
            cx.lineTo(line[0].x, speedHeight);
            cx.closePath();
            cx.globalAlpha = 0.08;
            cx.fill();
            trace();
            cx.globalAlpha = 1;
            cx.lineWidth = 1.5;
            cx.lineJoin = "round";
            cx.stroke();
          }
          for (const stroke of strokes) {
            cx.globalAlpha = !pick ? 0.45 : pick.column === stroke.column ? 1 : 0.22;
            cx.fillRect(stroke.x - strokeWidth / 2, stroke.top, strokeWidth, stroke.bottom - stroke.top);
          }
          const dot = pick && line[pick.index];
          if (dot) {
            cx.globalAlpha = 1;
            cx.beginPath();
            cx.arc(dot.x, dot.y, 2, 0, Math.PI * 2);
            cx.fill();
          }
        }}
      />
      <If when={readout()}>
        {(shown) => (
          <Overlay
            anchor={{ origin: { x: shown().x, y: corner().y }, size: { width: 1, height: geometry().height } }}
            placement="top"
            offset={6}
            margin={8}
            style={{ pointerEvents: "none" }}
          >
            <View
              testID="trace-readout"
              style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.xl, backgroundColor: themeColor("tooltip-bg", activeTheme().tokens.textPrimary), boxShadow: themeShadow("menu") }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["3"] }}>
                <Text style={tipText()}>{shown().speed}</Text>
                <Text style={{ ...tipText(), opacity: 0.6 }}>{shown().clock}</Text>
              </View>
              <If when={shown().thinking}>
                <Text style={tipText()}>{shown().thinking}</Text>
              </If>
            </View>
          </Overlay>
        )}
      </If>
    </View>
  );
}

/** The chart points of a stored trace. */
export function tracePoints(trace: GenerationTrace): TraceChartPoint[] {
  return trace.speed.map(([at, rate]) => ({ at, rate, settled: trace.requestRateTimes?.includes(at) }));
}

/** Where a trace's time axis ends: the last thing in it, whichever series that is in. */
export function traceEndMs(trace: GenerationTrace): number {
  return Math.max(trace.durationMs, trace.marks.at(-1)?.[0] ?? 0, trace.speed.at(-1)?.[0] ?? 0);
}

/** Reasoning as a share of the output of the requests that reported it; null when none did. */
export function traceThinkingShare(trace: GenerationTrace): string | null {
  const reported = trace.marks.filter((mark) => mark[1] >= 0);
  if (reported.length === 0) return null;
  return formatThinkingShare(reported.reduce((sum, mark) => sum + mark[1], 0), trace.reportedOutputTokens);
}

export function TurnGenerationTrace(props: { testID?: string; trace: GenerationTrace }) {
  const tokens = () => activeTheme().tokens;
  const share = () => traceThinkingShare(props.trace);
  const caption = () => ({
    fontSize: FONT.xs,
    fontVariant: ["tabular-nums" as const],
    color: themeColor("text-secondary", tokens().textSecondary),
  });
  return (
    <View testID={props.testID} style={{ gap: SPACE["1.5"] }}>
      <GenerationTraceChart
        points={tracePoints(props.trace)}
        marks={traceRateMarks(props.trace)}
        fromMs={0}
        toMs={traceEndMs(props.trace)}
        width={288}
        speedHeight={48}
        strokeHeight={22}
        label={tr("usageDetails.traceChartLabel")}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: SPACE["3"] }}>
        <If when={share()}>
          {(value) => <Text style={caption()}>{trVars("usageDetails.traceThinkingShare", { share: value() })}</Text>}
        </If>
        <Text style={caption()}>{trVars("usageDetails.traceRequests", { requests: props.trace.requests })}</Text>
      </View>
    </View>
  );
}
