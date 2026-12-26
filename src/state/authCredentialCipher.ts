/**
 * [INPUT]:  `AwbSessionCredentials` and shared L4 native `SecretStore` backend (Windows DPAPI).
 * [OUTPUT]: Storage-boundary encryption/decryption & legacy plaintext migration helpers strictly for
 *           `nodeAccessToken` (`serializeAuthCredentialsForStorage`, `deserializeAuthCredentialsFromStorage`).
 * [POS]:    `src/state/` (L4), consumed by `coreSignals.ts` and `authLifecycle.ts` (zero `customMcpWire` pull-in).
 */
import type { AwbSessionCredentials } from "../transport/types";
import {
  DPAPI_SECRET_PREFIX,
  isEncryptedSecretValue,
  isSecretBackendAvailable,
  resolveNativeSecretStoreBackend,
  type SecretCipherBackend,
} from "./secretStoreBackend";

/** Versioned prefix identifying Windows DPAPI encrypted session `nodeAccessToken` values on disk. */
export const ENCRYPTED_CREDENTIAL_TOKEN_PREFIX = DPAPI_SECRET_PREFIX;
const AUTH_TOKEN_PURPOSE = "auth-node-token";

export type AuthCredentialCipherBackend = SecretCipherBackend;

let testingBackend: AuthCredentialCipherBackend | null = null;

function resolveBackend(): AuthCredentialCipherBackend | null {
  if (testingBackend) return testingBackend;
  return resolveNativeSecretStoreBackend();
}

/** Test-only override for simulating Windows DPAPI availability, roundtrip, and failure paths off Windows. */
export function setAuthCredentialCipherForTesting(backend: AuthCredentialCipherBackend | null): void {
  testingBackend = backend;
}

export function isEncryptedAuthToken(value: unknown): value is string {
  return isEncryptedSecretValue(value);
}

export function isAuthCredentialEncryptionAvailable(): boolean {
  return isSecretBackendAvailable(resolveBackend(), "auth.credentialCipherAvailable");
}

export type SerializeAuthCredentialsResult =
  | { ok: true; serializedJson: string }
  | { ok: false; error: unknown };

/**
 * Prepares `AwbSessionCredentials` for local Storage persistence.
 * Encrypts `nodeAccessToken` when OS-native encryption is available; non-Windows falls back to plaintext JSON.
 * If encryption fails on a platform where it is available, fails closed (`ok: false`) instead of writing plaintext.
 */
export function serializeAuthCredentialsForStorage(
  creds: AwbSessionCredentials,
): SerializeAuthCredentialsResult {
  const token = typeof creds.nodeAccessToken === "string" ? creds.nodeAccessToken.trim() : "";
  if (!token) {
    return { ok: false, error: new Error("Missing nodeAccessToken") };
  }
  const backend = resolveBackend();
  const canEncrypt = Boolean(backend && isAuthCredentialEncryptionAvailable());
  if (!canEncrypt || !backend) {
    return { ok: true, serializedJson: JSON.stringify({ ...creds, nodeAccessToken: token }) };
  }
  try {
    const encrypted = backend.encryptScoped
      ? backend.encryptScoped(token, AUTH_TOKEN_PURPOSE)
      : backend.encryptString(token);
    if (!isEncryptedAuthToken(encrypted)) {
      return { ok: false, error: new Error("Encrypted session token missing expected prefix") };
    }
    return { ok: true, serializedJson: JSON.stringify({ ...creds, nodeAccessToken: encrypted }) };
  } catch (error) {
    return { ok: false, error };
  }
}

export type DeserializeAuthCredentialsResult =
  | { status: "ok"; credentials: AwbSessionCredentials; needsMigration: boolean }
  | { status: "malformed"; error?: unknown }
  | { status: "decrypt_failed"; error: unknown };

/**
 * Hydrates `AwbSessionCredentials` from local Storage, decrypting encrypted `nodeAccessToken` values
 * and flagging legacy plaintext entries for silent in-place migration when encryption is available.
 * Never leaks raw `dpapi:v1:...` ciphertext into in-memory `credentials.nodeAccessToken`.
 */
export function deserializeAuthCredentialsFromStorage(
  rawJson: string,
): DeserializeAuthCredentialsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    return { status: "malformed", error };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { status: "malformed" };
  }
  const rec = parsed as Record<string, unknown>;
  if (
    typeof rec.controlPlaneUrl !== "string" ||
    !rec.controlPlaneUrl.trim() ||
    typeof rec.nodeAccessToken !== "string" ||
    !rec.nodeAccessToken.trim()
  ) {
    return { status: "malformed" };
  }
  const rawToken = rec.nodeAccessToken.trim();
  const backend = resolveBackend();
  const canEncrypt = Boolean(backend && isAuthCredentialEncryptionAvailable());

  if (rawToken.startsWith(ENCRYPTED_CREDENTIAL_TOKEN_PREFIX)) {
    if (!isEncryptedAuthToken(rawToken)) {
      return { status: "decrypt_failed", error: new Error("Encrypted session token payload is empty") };
    }
    if (!canEncrypt || !backend) {
      return {
        status: "decrypt_failed",
        error: new Error("Cannot decrypt encrypted session credentials on this platform"),
      };
    }
    try {
      let plain = "";
      let migratedFromLegacyPurpose = false;
      if (backend.decryptScoped) {
        try {
          plain = backend.decryptScoped(rawToken, AUTH_TOKEN_PURPOSE).trim();
        } catch (scopedErr) {
          // Backwards-compatible fallback for auth blobs encrypted under legacy default entropy;
          // flag `needsMigration: true` so boot re-encrypts them under `auth-node-token`.
          try {
            plain = backend.decryptString(rawToken).trim();
            migratedFromLegacyPurpose = true;
          } catch {
            throw scopedErr;
          }
        }
      } else {
        plain = backend.decryptString(rawToken).trim();
      }
      if (!plain) {
        return { status: "decrypt_failed", error: new Error("Decrypted session token is empty") };
      }
      return {
        status: "ok",
        credentials: { ...(parsed as AwbSessionCredentials), nodeAccessToken: plain },
        needsMigration: migratedFromLegacyPurpose,
      };
    } catch (error) {
      return { status: "decrypt_failed", error };
    }
  }

  return {
    status: "ok",
    credentials: { ...(parsed as AwbSessionCredentials), nodeAccessToken: rawToken },
    needsMigration: canEncrypt,
  };
}
