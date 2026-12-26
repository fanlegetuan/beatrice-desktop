/**
 * [INPUT]:  Custom MCP server configs and built-in tool state types.
 * [OUTPUT]: Pure MCP wire builders (`buildClaudeCustomMcpWire`, `localMcpPrograms`,
 *           `buildCodexCustomMcpConfigOverrides`, `sanitizeCustomMcpId`, `parseStdioCommandLine`, `isSafeCustomMcpConfig`).
 * [POS]:    `src/agent/desktop/` (L5), shared by `agentManager.ts` and `state/settingsP1Store.ts`.
 */
import type { LocalProgram } from "./desktopSession";
import { PROXY_COMMAND, proxyArgs } from "./toolServer";

export interface CustomMcpServerConfig {
  id: string;
  name: string;
  transport: "http" | "sse" | "stdio";
  url?: string;
  headers?: Record<string, string>;
  bearerToken?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  enabled: boolean;
}

const SAFE_MCP_ID_RE = /^[a-z0-9_-]{1,40}$/i;

const FORBIDDEN_MCP_IDS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "beatrice_orca",
  "beatrice_ssh",
  "beatrice_docs",
  "beatrice_browser",
  "beatrice_computer",
  "beatrice_team",
  "beatrice_helper",
  "beatrice_issue",
  "beatrice_memory",
  "beatrice_host",
  "beatrice_scheduler",
  "beatrice_mcp",
  "orca_worker_bridge",
  "cindy",
  "cindy_lsp",
  "cindy_ssh",
  "cindy_contacts",
  "cindy_feishu_bot",
  "cindy_slack",
]);

export function hasSameHttpOrigin(prevUrl: string | undefined, nextUrl: string | undefined): boolean {
  if (!prevUrl || !nextUrl) return false;
  try {
    const a = new URL(prevUrl.trim());
    const b = new URL(nextUrl.trim());
    if (a.protocol !== "http:" && a.protocol !== "https:") return false;
    if (b.protocol !== "http:" && b.protocol !== "https:") return false;
    return a.origin !== "null" && a.origin === b.origin;
  } catch {
    // Malformed URL cannot match origin; refuse to inherit bearer token.
    return false;
  }
}

export function sanitizeCustomMcpId(rawName: string): string {
  const slug = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  const candidate = slug.startsWith("custom_") ? slug : `custom_${slug || "server"}`;
  if (FORBIDDEN_MCP_IDS.has(candidate)) return `custom_${Date.now().toString(36)}`;
  return candidate.slice(0, 40);
}

/** Parses a shell-style stdio command string (`npx -y @org/pkg --flag "a b"`) into executable + args. */
export function parseStdioCommandLine(raw: string): { command: string; args: string[] } {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        cur += raw[i + 1];
        i += 1;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return { command: tokens[0] ?? "", args: tokens.slice(1) };
}

export function isSafeCustomMcpConfig(item: unknown): item is CustomMcpServerConfig {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const obj = item as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const idLower = id.toLowerCase();
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const transport = obj.transport;
  if (
    !id ||
    !name ||
    !SAFE_MCP_ID_RE.test(id) ||
    FORBIDDEN_MCP_IDS.has(idLower) ||
    idLower === "__proto__" ||
    idLower === "constructor" ||
    idLower === "prototype"
  ) {
    return false;
  }
  if (transport !== "http" && transport !== "sse" && transport !== "stdio") return false;
  if (transport === "http" || transport === "sse") {
    if (typeof obj.url !== "string" || !/^https?:\/\//i.test(obj.url.trim())) return false;
  }
  if (transport === "stdio") {
    if (typeof obj.command !== "string" || !obj.command.trim()) return false;
  }
  return true;
}

/** Builds Claude `/cc-mgr` `query/start` `mcpServers` map from enabled Personal Custom MCP servers. */
export function buildClaudeCustomMcpWire(
  servers: readonly CustomMcpServerConfig[],
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = Object.create(null);
  for (const s of servers) {
    if (!s.enabled || !isSafeCustomMcpConfig(s)) continue;
    if (s.transport === "http" || s.transport === "sse") {
      if (!s.url?.trim()) continue;
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      if (s.bearerToken?.trim() && !Object.keys(headers).some((k) => k.toLowerCase() === "authorization")) {
        headers.Authorization = `Bearer ${s.bearerToken.trim()}`;
      }
      out[s.id] = {
        type: s.transport,
        url: s.url.trim(),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      };
    } else if (s.transport === "stdio" && s.command?.trim()) {
      // A program of this computer: the server gets one that passes everything on (`localMcpPrograms`).
      out[s.id] = { type: "stdio", command: PROXY_COMMAND, args: proxyArgs(s.id) };
    }
  }
  return { ...out };
}

/** The programs of this computer the user configured as MCP servers, by id. */
export function localMcpPrograms(servers: readonly CustomMcpServerConfig[]): Map<string, LocalProgram> {
  const programs = new Map<string, LocalProgram>();
  for (const server of servers) {
    if (!server.enabled || server.transport !== "stdio" || !isSafeCustomMcpConfig(server)) continue;
    const env = Object.fromEntries(
      Object.entries(server.env ?? {}).flatMap(([name, value]) => (name.trim() ? [[name.trim(), String(value)]] : [])),
    );
    programs.set(server.id, { command: server.command!.trim(), args: server.args ?? [], env });
  }
  return programs;
}

/** Builds Codex `/codex-app-server` HTTP-only `mcp_servers.<id>.*` config overrides (skips `sse`/`stdio`). */
export function buildCodexCustomMcpConfigOverrides(
  servers: readonly CustomMcpServerConfig[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of servers) {
    if (!s.enabled || s.transport !== "http" || !s.url?.trim() || !isSafeCustomMcpConfig(s)) continue;
    const httpHeaders: Record<string, string> = { ...(s.headers ?? {}) };
    if (s.bearerToken?.trim() && !Object.keys(httpHeaders).some((k) => k.toLowerCase() === "authorization")) {
      httpHeaders.Authorization = `Bearer ${s.bearerToken.trim()}`;
    }
    out[`mcp_servers.${s.id}.url`] = s.url.trim();
    if (Object.keys(httpHeaders).length > 0) {
      out[`mcp_servers.${s.id}.http_headers`] = httpHeaders;
    }
    out[`mcp_servers.${s.id}.startup_timeout_sec`] = 600;
    out[`mcp_servers.${s.id}.tool_timeout_sec`] = 600;
  }
  return out;
}
