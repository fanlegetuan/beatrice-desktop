/**
 * [INPUT]:  A text that is about to be shown to others.
 * [OUTPUT]: `redactSensitive`: the same without keys, passwords, mail addresses, home folders and addresses of internal
 *           networks, as far as their form gives them away.
 * [POS]:    `src/utils/`. Upstream: `main/learn-host/redaction.ts`, the same patterns.
 */
const mark = (kind: string): string => `[REDACTED:${kind}]`;

/** Calls, properties and placeholders are code, not a secret. */
function looksLikeCode(value: string): boolean {
  return (
    /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+(?:\([^)]*\))?[,;]?$/.test(value) ||
    /^[A-Za-z_$][A-Za-z0-9_$]*\([^)]*\)[,;]?$/.test(value) ||
    /^(?:\$\{[^}]*\}|\{\{[^}]*\}\}|<[^>]*>|%[^%]+%)[,;]?$/.test(value) ||
    value.startsWith("[REDACTED:")
  );
}

export function redactSensitive(input: string): { text: string; hits: number } {
  let hits = 0;
  const hit = (replacement: string): string => {
    hits += 1;
    return replacement;
  };
  const text = input
    .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|gh[opusr]_[A-Za-z0-9]{20,}|xox[abps]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, () => hit(mark("api-key")))
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/g, (_all, prefix: string) => hit(`${prefix}${mark("bearer")}`))
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => hit(mark("jwt")))
    .replace(
      /\b((?:(?:[A-Za-z0-9]+)[_-])*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret(?:[_-]?(?:access[_-]?key|key))?|password|passwd|token)(?:[_-][A-Za-z0-9]+)*\s*[:=]\s*)(["']?)([^\s"'<>`]{8,})\2/gi,
      (all, prefix: string, quote: string, value: string) => (looksLikeCode(value) ? all : hit(`${prefix}${quote}${mark("generic-secret")}${quote}`)),
    )
    .replace(/(?:\/(?:Users|home)|[A-Za-z]:[\\/]Users)[\\/](?:[A-Za-z0-9._-]+(?: [A-Za-z0-9._-]+)?(?=[\\/])|[A-Za-z0-9._-]+)/g, () => hit("~"))
    .replace(
      /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.(?:internal|corp|intranet))(?::\d+)?\b/g,
      () => hit(mark("internal-address")),
    )
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => hit(mark("email")));
  return { text, hits };
}
