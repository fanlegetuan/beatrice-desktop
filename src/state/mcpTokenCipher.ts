/**
 * [INPUT]:  Custom MCP server configs (`CustomMcpServerConfig`) and native `SecretStore` (Windows DPAPI).
 * [OUTPUT]: Storage-boundary encryption/decryption & legacy plaintext migration helpers strictly for
 *           `bearerToken` (`serializeCustomMcpServersForStorage`, `deserializeCustomMcpServersFromStorage`);
 *           `headers`, `env`, and all other config fields are preserved verbatim.
 * [POS]:    `src/state/` (L4), consumed by `settingsP1Store.ts` and unit/migration tests.
 */
import { isSafeCustomMcpConfig, type CustomMcpServerConfig } from "../agent/desktop/customMcpWire";
import { reportSilentError } from "./diagnosticsStore";
import {
  DPAPI_SECRET_PREFIX,
  isSecretBackendAvailable,
  resolveNativeSecretStoreBackend,
  type SecretCipherBackend,
} from "./secretStoreBackend";

/** Versioned prefix identifying Windows DPAPI encrypted MCP `bearerToken` values on disk. */
export const ENCRYPTED_MCP_TOKEN_PREFIX = DPAPI_SECRET_PREFIX;
const MCP_TOKEN_PURPOSE = "mcp-bearer-token";

export type McpTokenCipherBackend = SecretCipherBackend;

let testingBackend: McpTokenCipherBackend | null = null;

function resolveBackend(): McpTokenCipherBackend | null {
  if (testingBackend) return testingBackend;
  return resolveNativeSecretStoreBackend();
}

/** Test-only override for simulating Windows DPAPI availability, roundtrip, and failure paths off Windows. */
export function setMcpTokenCipherForTesting(backend: McpTokenCipherBackend | null): void {
  testingBackend = backend;
}

export function isEncryptedMcpToken(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(ENCRYPTED_MCP_TOKEN_PREFIX);
}

export function isMcpTokenEncryptionAvailable(): boolean {
  return isSecretBackendAvailable(resolveBackend(), "settings.mcpTokenCipherAvailable");
}

export type SerializeMcpServersResult =
  | { ok: true; serialized: CustomMcpServerConfig[] }
  | { ok: false; error: unknown };

/**
 * Prepares custom MCP servers for local persistence.
 * Only `bearerToken` is encrypted when native OS encryption is available; `headers` and `env` stay untouched.
 * If encryption fails on a platform where it is available, fails closed (`ok: false`) instead of writing plaintext.
 */
export function serializeCustomMcpServersForStorage(
  servers: readonly CustomMcpServerConfig[],
  preservedEncryptedTokens?: ReadonlyMap<string, string>,
): SerializeMcpServersResult {
  const backend = resolveBackend();
  const canEncrypt = Boolean(backend && isMcpTokenEncryptionAvailable());
  const serialized: CustomMcpServerConfig[] = [];
  for (const server of servers) {
    const plainToken = typeof server.bearerToken === "string" ? server.bearerToken.trim() : "";
    if (!plainToken) {
      const preserved = preservedEncryptedTokens?.get(server.id);
      if (preserved && isEncryptedMcpToken(preserved)) {
        serialized.push({ ...server, bearerToken: preserved });
      } else {
        const { bearerToken: _omitted, ...rest } = server;
        serialized.push(rest);
      }
      continue;
    }
    if (!canEncrypt || !backend) {
      serialized.push({ ...server, bearerToken: plainToken });
      continue;
    }
    try {
      const encrypted = backend.encryptScoped
        ? backend.encryptScoped(plainToken, MCP_TOKEN_PURPOSE)
        : backend.encryptString(plainToken);
      if (!isEncryptedMcpToken(encrypted)) {
        return { ok: false, error: new Error("Encrypted MCP token missing expected prefix") };
      }
      serialized.push({ ...server, bearerToken: encrypted });
    } catch (error) {
      return { ok: false, error };
    }
  }
  return { ok: true, serialized };
}

export interface DeserializedMcpServersResult {
  servers: CustomMcpServerConfig[];
  /** True when at least one legacy plaintext `bearerToken` was loaded on a platform with encryption available. */
  needsMigration: boolean;
  /** Raw encrypted tokens that could not be decrypted, keyed by server `id`, preserved against accidental overwrite. */
  preservedEncryptedTokens: Map<string, string>;
}

/**
 * Hydrates custom MCP servers from local storage, decrypting encrypted `bearerToken` entries and
 * flagging legacy plaintext `bearerToken` entries for silent in-place migration when encryption is available.
 * `headers`, `env`, and all other fields are preserved verbatim.
 */
export function deserializeCustomMcpServersFromStorage(
  rawItems: readonly unknown[],
): DeserializedMcpServersResult {
  const backend = resolveBackend();
  const canEncrypt = Boolean(backend && isMcpTokenEncryptionAvailable());
  const servers: CustomMcpServerConfig[] = [];
  const preservedEncryptedTokens = new Map<string, string>();
  let needsMigration = false;

  for (const raw of rawItems) {
    if (!isSafeCustomMcpConfig(raw)) continue;
    const rawToken = typeof raw.bearerToken === "string" ? raw.bearerToken.trim() : "";
    if (!rawToken) {
      const { bearerToken: _omitted, ...rest } = raw;
      servers.push(rest);
      continue;
    }
    if (isEncryptedMcpToken(rawToken)) {
      if (!canEncrypt || !backend) {
        reportSilentError(
          "settings.decryptMcpToken",
          new Error(`Cannot decrypt encrypted MCP bearerToken for "${raw.id}" on this platform`),
        );
        preservedEncryptedTokens.set(raw.id, rawToken);
        const { bearerToken: _omitted, ...rest } = raw;
        servers.push(rest);
        continue;
      }
      try {
        const plain = (
          backend.decryptScoped
            ? backend.decryptScoped(rawToken, MCP_TOKEN_PURPOSE)
            : backend.decryptString(rawToken)
        ).trim();
        if (plain) {
          servers.push({ ...raw, bearerToken: plain });
        } else {
          const { bearerToken: _omitted, ...rest } = raw;
          servers.push(rest);
        }
      } catch (err) {
        reportSilentError("settings.decryptMcpToken", err);
        preservedEncryptedTokens.set(raw.id, rawToken);
        const { bearerToken: _omitted, ...rest } = raw;
        servers.push(rest);
      }
      continue;
    }
    // Legacy plaintext bearerToken: keep working immediately in memory, and migrate on disk when encryption is available.
    if (canEncrypt) {
      needsMigration = true;
    }
    servers.push({ ...raw, bearerToken: rawToken });
  }

  return { servers, needsMigration, preservedEncryptedTokens };
}
