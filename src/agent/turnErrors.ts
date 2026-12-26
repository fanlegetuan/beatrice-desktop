/**
 * [INPUT]:  What an engine says about a turn that failed.
 * [OUTPUT]: `causeOfTurnError`: whether going on by itself could help, and when; `null` for what only the user can put right.
 * [POS]:    `src/agent/`, a leaf. Upstream: `maker-ipc/interruptedTurnAutoResume.ts` (`isInterruptedTurnError`),
 *           `agents/shared/{network-error,overload-error}.ts`, `goal-host/usageLimit.ts`.
 */
import { classifyTurnOverload, classifyTurnUsageLimit } from "./upstream/goalLimits";

/**
 * - `interrupted`: the connection to the model broke, or it answered nothing: it goes on after a moment.
 * - `overload`: the model had no room.
 * - `usage-limit`: the subscription is used up until a certain time.
 */
export type TurnErrorCause = "interrupted" | "overload" | "usage-limit";

export interface TurnErrorSigns {
  message: string;
  /** Claude's own name for it, as `rate_limit`; Codex' `codexErrorInfo`. */
  tag?: string;
  status?: number;
}

const REFUSED = /^(authentication_failed|authentication_error|billing_error|invalid_request|permission_error|insufficient_quota|context_length_exceeded)$/;
const NETWORK =
  /\b50[234]\b|Bad Gateway|\bService(?:\s+is)?(?:\s+temporarily)?\s+Unavailable\b|\bmodel(?:'s)?\s+availability\s+is\s+(?:currently\s+)?degraded\b|Gateway Time-?out|upstream unreachable|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|EAI_AGAIN|fetch failed|network error|socket hang up|AggregateError|Request timed out|^API Error:\s*The operation timed out|Connection error|upstream stream error|\bReconnecting(?:\.{3}|…)\s*\d+\s*\/\s*\d+\b/i;
const CUT_OFF = /connection closed mid-response|response above may be incomplete|stream (?:closed|ended|interrupted) (?:unexpectedly|mid-response)/i;

export function causeOfTurnError({ message, tag, status }: TurnErrorSigns): TurnErrorCause | null {
  const data = { message, sdkError: tag, codexErrorInfo: tag, errorStatus: status };
  if (classifyTurnOverload(data)) return "overload";
  if (tag === "rate_limit" || tag === "usageLimitExceeded" || status === 429 || (!REFUSED.test(tag ?? "") && classifyTurnUsageLimit({ message }))) return "usage-limit";
  if (REFUSED.test(tag ?? "") || (status !== undefined && status >= 400 && status < 500)) return null;
  if (status === 502 || status === 503 || status === 504) return "interrupted";
  return CUT_OFF.test(message) || NETWORK.test(message) ? "interrupted" : null;
}
