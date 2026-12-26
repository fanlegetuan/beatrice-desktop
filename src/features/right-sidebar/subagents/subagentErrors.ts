/** What to tell the user about a subagent's failure. Upstream: `subagentFormat.ts` (`classifySubagentError`). */
export type SubagentErrorKind =
  | "providerNotConnected"
  | "credentialInvalid"
  | "modelInvalid"
  | "rateLimited"
  | "serviceUnavailable"
  | "requestInvalid"
  | "unknown";

const STATUS = "(?:status(?:code)?\\s*[:=]?\\s*)?";

const RULES: ReadonlyArray<[SubagentErrorKind, RegExp]> = [
  ["modelInvalid", /invalid model|model[^\n]{0,80}(?:not found|unknown|unsupported|unavailable)|unknown[^\n]{0,40}model/],
  [
    "credentialInvalid",
    new RegExp(
      `${STATUS}401\\b|unauthori[sz]ed|invalid api[- ]?key|invalid[^\\n]{0,40}token|token[^\\n]{0,40}(?:expired|revoked)|credential[^\\n]{0,40}(?:expired|invalid|revoked)`,
    ),
  ],
  [
    "providerNotConnected",
    /provider[^\n]{0,60}(?:not connected|not configured|unavailable)|(?:missing|no)[^\n]{0,40}(?:credential|api[- ]?key|token)|authentication required|sign[- ]?in required|please[^\n]{0,40}(?:connect|sign in)/,
  ],
  ["rateLimited", new RegExp(`${STATUS}429\\b|rate[- ]?limit|too many requests`)],
  [
    "serviceUnavailable",
    new RegExp(`${STATUS}(?:500|502|503|504)\\b|service unavailable|bad gateway|gateway timeout|temporarily unavailable`),
  ],
  ["requestInvalid", new RegExp(`${STATUS}400\\b|bad request|invalid request`)],
];

export function classifySubagentError(raw: string): SubagentErrorKind {
  const text = raw.toLowerCase();
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? "unknown";
}
