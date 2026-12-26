/**
 * [INPUT]:  Sanitized client runtime logs, HTTP request timing, and silent background errors.
 * [OUTPUT]: Layer-0 diagnostics ring buffer (`clientLogs`, `recordClientLog`, `recordRequest`,
 *           `reportSilentError`, `sanitizeLogText`, `buildDiagnosticsJson`, `resetDiagnosticsAccountState`).
 * [POS]:    Leaf diagnostics utility (`src/utils/diagnostics.ts`) importable from every layer
 *           (transport, agent, desktop-tools, state, UI) with zero upward dependencies.
 */
import { signal } from "nsh";

export type ClientLogLevel = "info" | "warn" | "error";

export interface ClientLogRecord {
  ts: string;
  level: ClientLogLevel;
  scope: string;
  message: string;
}

const MAX_LOG_RECORDS = 200;
const MAX_VERBOSE_RECORDS = 2000;
let verbose = false;

export const clientLogs = signal<ClientLogRecord[]>([
  {
    ts: "2026-01-01T00:00:00.000Z",
    level: "info",
    scope: "app",
    message: "Client runtime initialized",
  },
]);
export const lastUploadCode = signal<string | null>(null);
export const uploadDiagnosticsBusy = signal(false);

const SENSITIVE_FIELD_NAMES =
  "(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|apikey|access[_-]?key(?:[_-]?id)?|secret[_-]?access[_-]?key|refresh[_-]?token|access[_-]?token|id[_-]?token|client[_-]?secret|private[_-]?key|credential|credentials|authorization|cookie|session[_-]?key)";

const SENSITIVE_JSON_ESCAPED_RE = new RegExp(
  `(\\\\"[A-Za-z0-9_-]*${SENSITIVE_FIELD_NAMES}\\\\"\\s*:\\s*\\\\")([^"\\\\]*(?:\\\\.[^"\\\\]*)*)(\\\\")`,
  "gi",
);
const SENSITIVE_KV_RE = new RegExp(
  `(["']?\\b[A-Za-z0-9_-]*${SENSITIVE_FIELD_NAMES}\\b["']?\\s*[:=]\\s*)(?!["']?(?:Bearer|Basic|Digest|Token)\\b)("[^"]*"|'[^']*'|[^\\s,&;}\\]]+)`,
  "gi",
);

/**
 * Full 15-rule reference client log sanitizer (`B14.4`):
 * redacts PEM private keys (complete & truncated), auth headers/schemes, JSON & KV credential fields,
 * JWTs, sk-* / GitHub / Cloud API keys, URL query values, email addresses (`c***@domain`),
 * and OS home user path segments (`/Users/<user>`, `/home/<user>`, `C:\Users\<user>`).
 */
export function sanitizeLogText(input: string): string {
  return input
    // 1. Full & truncated PEM private key blocks
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
      "[REDACTED PRIVATE KEY]",
    )
    // 2. HTTP Cookie / X-Api-Key headers (before generic KV)
    .replace(/((?:Set-)?Cookie\s*:\s*)([^\r\n]+)/gi, "$1[REDACTED]")
    .replace(/(X-Api-Key\s*:\s*)([^\s,;\r\n]+)/gi, "$1[REDACTED]")
    // 3. Bearer / Basic / Digest / Token auth schemes
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{4,}/gi, "Basic [REDACTED]")
    .replace(/\b(Digest|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [REDACTED]")
    // 4. Escaped JSON & standard JSON / quoted / unquoted sensitive fields (20 secret field names)
    .replace(SENSITIVE_JSON_ESCAPED_RE, "$1[REDACTED]$3")
    .replace(SENSITIVE_KV_RE, "$1[REDACTED]")
    // 5. Standalone JWTs
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, "[REDACTED_JWT]")
    // 6. Provider API keys & cloud/bot tokens (sk-*, GitHub, Aliyun/AWS/GCP/Slack)
    .replace(/\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED_GH_TOKEN]")
    .replace(
      /\b(?:LTAI[A-Za-z0-9]{12,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
      "[REDACTED_CLOUD_KEY]",
    )
    // 7. URL query parameter values
    .replace(/([?&][A-Za-z0-9_.-]+=)([^\s&#"'<>]+)/g, "$1[REDACTED]")
    // 8. Email masking: `carol.smith@example.com` -> `c***@example.com`, `a@x.com` -> `***@x.com`
    .replace(
      /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
      (_match, local: string, domain: string) =>
        `${local.length >= 2 ? `${local[0]}***` : "***"}@${domain}`,
    )
    // 9. OS home directory username masking (macOS / Linux / Windows)
    .replace(/(\/(?:Users|home)\/)([^/\s"'<>]+)/g, "$1<user>")
    .replace(/([A-Za-z]:\\Users\\)([^\\\s"'<>]+)/g, "$1<user>");
}

/** Clears account-scoped client logs and upload codes on sign-out or account switch. */
export function resetDiagnosticsAccountState(): void {
  clientLogs.set([
    {
      ts: new Date().toISOString(),
      level: "info",
      scope: "app",
      message: "Client runtime initialized",
    },
  ]);
  lastUploadCode.set(null);
  uploadDiagnosticsBusy.set(false);
}

/** Appends a sanitized client diagnostic event into the bounded in-memory ring buffer. */
export function recordClientLog(level: ClientLogLevel, scope: string, message: string): void {
  const entry: ClientLogRecord = {
    ts: new Date().toISOString(),
    level,
    scope,
    message: sanitizeLogText(message),
  };
  const next = [...clientLogs(), entry];
  const limit = verbose ? MAX_VERBOSE_RECORDS : MAX_LOG_RECORDS;
  clientLogs.set(next.length > limit ? next.slice(next.length - limit) : next);
}

/** Also records every request; more records are kept then. */
export function setVerboseLogs(on: boolean): void {
  verbose = on;
}

/** `result` is the HTTP status, or why there was none. */
export function recordRequest(scope: string, name: string, startedAt: number, result: number | string): void {
  if (verbose) recordClientLog("info", scope, `${name.split("?", 1)[0]} -> ${result} (${Date.now() - startedAt} ms)`);
}

/**
 * Records a non-fatal background error into the sanitized diagnostics ring buffer
 * instead of silently swallowing it with `.catch(() => undefined)`.
 * Ignores benign AbortError cancellations.
 */
export function reportSilentError(scope: string, err?: unknown): void {
  if (!err) return;
  if (typeof err === "object" && err !== null && "name" in err && (err as { name?: unknown }).name === "AbortError") {
    return;
  }
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  if (!msg || msg === "aborted") return;
  recordClientLog("warn", scope, msg);
}

/** Builds formatted JSON diagnostics bundle containing runtime metadata and buffered client logs. */
export function buildDiagnosticsJson(
  meta: Record<string, string | number | boolean | null | undefined>,
): string {
  const sanitizedMeta: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v === "string") {
      sanitizedMeta[k] = sanitizeLogText(v);
    } else if (v === undefined) {
      sanitizedMeta[k] = null;
    } else {
      sanitizedMeta[k] = v;
    }
  }
  const logs = clientLogs();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      meta: sanitizedMeta,
      logCount: logs.length,
      logs,
    },
    null,
    2,
  );
}
