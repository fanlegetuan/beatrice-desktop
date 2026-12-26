/**
 * [INPUT]:  `token_speed` events of the running turns.
 * [OUTPUT]: Per-session speed history for the running status and its card, kept while the app runs so that
 *           switching tasks does not empty the chart.
 * [POS]:    `src/state/tokenRateStore.ts`; the calculation is `src/agent/usage/runningTokenRateHistory.ts`.
 */
import { signal } from "nsh";
import {
  emptyRateHistory,
  recordTokenSpeed,
  type RateHistory,
  type TokenSpeedSnapshot,
} from "../agent/usage/runningTokenRateHistory";

const MAX_SESSIONS = 20;

export interface SessionTokenRate {
  history: RateHistory;
  speed: TokenSpeedSnapshot | null;
}

export const rateHistoryBySession = signal<Record<string, SessionTokenRate>>({});

export function recordSessionTokenSpeed(
  sessionId: string,
  startedAt: number | null,
  speed: TokenSpeedSnapshot,
  now = Date.now(),
): void {
  const { [sessionId]: previous, ...others } = rateHistoryBySession();
  const history = recordTokenSpeed(previous?.history ?? emptyRateHistory(null), { startedAt, speed, now });
  // The session just measured goes last, so the oldest ones drop out first.
  const kept = Object.entries(others).slice(-(MAX_SESSIONS - 1));
  rateHistoryBySession.set({ ...Object.fromEntries(kept), [sessionId]: { history, speed } });
}

export function resetTokenRateStore(): void {
  rateHistoryBySession.set({});
}
