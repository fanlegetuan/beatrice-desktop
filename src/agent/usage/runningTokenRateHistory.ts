import { type GenerationTrace } from "./generationTrace";

interface RateCounters {
  durationMs: number;
  outputTokens: number;
}

export interface RateSample extends RateCounters {
  /** Cumulative measured generation time across turns, excluding unmeasured gaps. */
  durationMs: number;
  rate: number;
  turnStartedAt?: number | null;
}

// Millisecond-scale usage batches are not meaningful throughput measurements.
const MIN_SAMPLE_DURATION_MS = 1000;
export const RATE_SAMPLE_FRESH_MS = 60_000;

export interface RateHistory {
  startedAt: number | null;
  baseline: RateCounters | null;
  // Track resets even while the measurement baseline waits for a full window.
  lastReport: RateCounters | null;
  samples: RateSample[];
  peak: number;
  latestRate: number | null;
  latestSampleAt?: number;
  speedOffsetMs?: number;
  speedElapsedMs?: number;
  trace?: GenerationTrace;
  lastHostMeasurement?: Pick<TokenSpeedSnapshot, 'elapsedMs' | 'tokens' | 'rate'>;
}

export function emptyRateHistory(startedAt: number | null): RateHistory {
  return {
    startedAt,
    baseline: null,
    lastReport: null,
    samples: [],
    peak: 0,
    latestRate: null,
  };
}

const MAX_RATE_SAMPLES = 60;

export interface RateMark {
  durationMs: number;
  thinkingTokens: number | null;
  requests: number;
}

export interface TokenSpeedRequestMark {
  index: number;
  atMs: number;
  thinkingTokens?: number;
  outputTokens?: number;
}

/** The calibrated generation measurement used by the footer and its history. */
export interface TokenSpeedSnapshot {
  /** Sliding-window rate while streaming; final average once the turn ended. */
  rate: number;
  /** Tokens / elapsed generation time (snapped to real output at turn end). */
  average: number;
  tokens: number;
  /** Generation time excluding tool pauses. */
  elapsedMs: number;
  streaming: boolean;
  /** Highest measured recent speed in this product turn; old hosts omit it. */
  peak?: number;
  /** Display-only cumulative output when some reported tokens had no matching model time. */
  totalOutputTokens?: number;
  request?: TokenSpeedRequestMark;
  trace?: GenerationTrace;
}

/** Record a host speed snapshot into the same chart model as counter samples. */
export function recordTokenSpeed(
  history: RateHistory,
  input: { startedAt: number | null; speed: TokenSpeedSnapshot; now?: number },
): RateHistory {
  const { speed } = input;
  const startedAt = input.startedAt ?? history.startedAt;
  // A new turn restarts the host clock; keep earlier points and continue the axis after them.
  // Within the same turn, provisional wait credit can be trimmed down once a real speed settles.
  const sameTurn = startedAt !== null && history.startedAt === startedAt;
  const reset = history.startedAt !== startedAt || history.speedOffsetMs === undefined ||
    (!sameTurn && speed.elapsedMs < (history.speedElapsedMs ?? 0));
  const lastSampleDuration = history.samples.at(-1)?.durationMs;
  const baseOffset = reset ? (lastSampleDuration ?? 0) : (history.speedOffsetMs ?? 0);
  // Keep plotted points monotonic when a mid-turn settle rewinds elapsedMs so sampling does not stall.
  const offset = !reset &&
    lastSampleDuration !== undefined &&
    baseOffset + speed.elapsedMs < lastSampleDuration
    ? lastSampleDuration - speed.elapsedMs
    : baseOffset;
  const measured = speed.streaming && speed.rate > 0;
  const previousMeasurement = reset ? undefined : history.lastHostMeasurement;
  const repeatedMeasurement = previousMeasurement?.elapsedMs === speed.elapsedMs &&
    previousMeasurement.tokens === speed.tokens && previousMeasurement.rate === speed.rate;
  const next: RateHistory = {
    ...history,
    startedAt,
    baseline: null,
    lastReport: null,
    speedOffsetMs: offset,
    speedElapsedMs: speed.elapsedMs,
    trace: speed.trace ?? (reset ? undefined : history.trace),
    lastHostMeasurement: measured
      ? { elapsedMs: speed.elapsedMs, tokens: speed.tokens, rate: speed.rate }
      : previousMeasurement,
    peak: Math.max(history.startedAt !== startedAt ? 0 : history.peak, speed.peak ?? 0,
      speed.streaming ? speed.rate : 0),
    // The final average has its own UI field. It is not a new recent-speed sample.
    // While a new request warms up (streaming with rate 0), clear any stale previous-request rate.
    latestRate: speed.streaming
      ? (speed.rate > 0 ? speed.rate : null)
      : (reset ? null : history.latestRate),
    latestSampleAt: measured && !repeatedMeasurement
      ? (input.now ?? Date.now())
      : (reset ? undefined : history.latestSampleAt),
  };
  const at = offset + speed.elapsedMs;
  const lastAt = reset ? offset : (lastSampleDuration ?? offset);
  if (!speed.streaming || speed.rate <= 0 || at - lastAt < MIN_SAMPLE_DURATION_MS) return next;
  const samples = [
    ...history.samples.slice(-(MAX_RATE_SAMPLES - 1)),
    { durationMs: at, outputTokens: speed.tokens, rate: speed.rate, turnStartedAt: startedAt },
  ];
  return { ...next, samples };
}
