/**
 * [INPUT]:  Native `SecretStore` module (`beatrice-native`, Windows DPAPI) and diagnostics reporter.
 * [OUTPUT]: Shared L4 secret cipher backend contract, versioned prefix constant, resolver, and availability check.
 * [POS]:    `src/state/` (L4 leaf), shared by `mcpTokenCipher.ts` and `authCredentialCipher.ts`.
 */
import * as BeatriceNative from "beatrice-native";
import { reportSilentError } from "./diagnosticsStore";

/** Versioned prefix identifying Windows DPAPI encrypted secret values on disk. */
export const DPAPI_SECRET_PREFIX = "dpapi:v1:";

export interface SecretCipherBackend {
  isAvailable(): boolean;
  encryptString(plaintext: string): string;
  decryptString(ciphertext: string): string;
  encryptScoped?(plaintext: string, purpose: string): string;
  decryptScoped?(ciphertext: string, purpose: string): string;
}

interface NativeSecretStoreApi {
  isAvailable?: () => boolean;
  encryptString?: (plaintext: string) => string;
  decryptString?: (ciphertext: string) => string;
  encryptScoped?: (plaintext: string, purpose: string) => string;
  decryptScoped?: (ciphertext: string, purpose: string) => string;
}

export function isEncryptedSecretValue(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith(DPAPI_SECRET_PREFIX) &&
    value.length > DPAPI_SECRET_PREFIX.length
  );
}

export function resolveNativeSecretStoreBackend(): SecretCipherBackend | null {
  const nativeStore = (BeatriceNative as unknown as { SecretStore?: NativeSecretStoreApi }).SecretStore;
  if (
    !nativeStore ||
    typeof nativeStore.isAvailable !== "function" ||
    typeof nativeStore.encryptString !== "function" ||
    typeof nativeStore.decryptString !== "function"
  ) {
    return null;
  }
  return {
    isAvailable: () => nativeStore.isAvailable!(),
    encryptString: (plaintext) => nativeStore.encryptString!(plaintext),
    decryptString: (ciphertext) => nativeStore.decryptString!(ciphertext),
    ...(typeof nativeStore.encryptScoped === "function"
      ? { encryptScoped: (plaintext, purpose) => nativeStore.encryptScoped!(plaintext, purpose) }
      : {}),
    ...(typeof nativeStore.decryptScoped === "function"
      ? { decryptScoped: (ciphertext, purpose) => nativeStore.decryptScoped!(ciphertext, purpose) }
      : {}),
  };
}

export function isSecretBackendAvailable(
  backend: SecretCipherBackend | null,
  errorScope: string,
): boolean {
  if (!backend) return false;
  try {
    return Boolean(backend.isAvailable());
  } catch (err) {
    reportSilentError(errorScope, err);
    return false;
  }
}
