/**
 * [INPUT]:  `authCredentialCipher`, `coreSignals`, `authLifecycle`, `SecretStore` (Windows DPAPI), and `Storage`.
 * [OUTPUT]: Contract, fail-closed, corrupted-blob, sign-in/refresh rotation, cold-start legacy plaintext
 *           migration, offline fallback decryption, and native DPAPI tests for `nodeAccessToken` encryption.
 * [POS]:    `src/protocol/` (`nsh test`).
 */
import { SecretStore } from "beatrice-native";
import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import {
  ENCRYPTED_CREDENTIAL_TOKEN_PREFIX,
  deserializeAuthCredentialsFromStorage,
  isAuthCredentialEncryptionAvailable,
  serializeAuthCredentialsForStorage,
  setAuthCredentialCipherForTesting,
  type AuthCredentialCipherBackend,
} from "../state/authCredentialCipher";
import { bootstrapApp, signInReal, signOut } from "../state/app/authLifecycle";
import {
  STORAGE_CP_URL_KEY,
  STORAGE_CREDS_KEY,
  connectionMode,
  credentialStoreUnavailable,
  credentials,
  loginCpUrl,
  loginPassword,
  loginUsername,
  offlineFallbackCreds,
  persistSessionCredentials,
  refreshCurrentCredentials,
  resetAccountScopedStores,
} from "../state/app/coreSignals";
import { getAuthEpoch } from "../state/authEpoch";
import { appBootstrapHydrated, appHasPersistedSessionHint } from "../state/models/splashModel";
import type { AwbSessionCredentials } from "../transport/types";
import { waitUntil } from "./fixtures/waitUntil";

const CP_URL = "https://cp.auth-enc.test";
const NODE_URL = "https://node.auth-enc.test";

function makeCreds(token: string, userId = "u-auth-enc-1"): AwbSessionCredentials {
  return {
    controlPlaneUrl: CP_URL,
    userId,
    username: "encuser",
    displayName: "Enc User",
    nodeId: "node-auth-enc-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: token,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
}

function makeControlEnvelope(creds: AwbSessionCredentials) {
  return {
    result: {
      user: {
        id: creds.userId,
        username: creds.username,
        display_name: creds.displayName,
      },
      node: {
        id: creds.nodeId,
        url: creds.nodeUrl,
      },
      node_token: creds.nodeAccessToken,
      node_token_expires_at: creds.nodeExpiresAt,
    },
  };
}

function createFakeDpapiBackend(): {
  backend: AuthCredentialCipherBackend;
  encryptCalls: () => number;
  decryptCalls: () => number;
} {
  let encryptCount = 0;
  let decryptCount = 0;
  let nonce = 0;
  const map = new Map<string, string>();
  const backend: AuthCredentialCipherBackend = {
    isAvailable: () => true,
    encryptString(plaintext: string): string {
      encryptCount += 1;
      nonce += 1;
      const cipher = `${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}auth-${nonce}-${btoa(unescape(encodeURIComponent(plaintext)))}`;
      map.set(cipher, plaintext);
      return cipher;
    },
    decryptString(ciphertext: string): string {
      decryptCount += 1;
      const plain = map.get(ciphertext);
      if (plain === undefined) {
        throw new Error("CryptUnprotectData: invalid or corrupted auth blob");
      }
      return plain;
    },
  };
  return {
    backend,
    encryptCalls: () => encryptCount,
    decryptCalls: () => decryptCount,
  };
}

test("Cold-start bootstrapApp silently migrates legacy plaintext nodeAccessToken to DPAPI in-place", async () => {
  const fake = createFakeDpapiBackend();
  const origFetch = globalThis.fetch;
  const legacyCreds = makeCreds("legacy-plain-session-tok-1", "u-migrate-1");
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ result: { workspaces: [] }, spaces: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  setAuthCredentialCipherForTesting(fake.backend);
  try {
    appBootstrapHydrated.set(false);
    appHasPersistedSessionHint.set(false);
    await Storage.setItem(STORAGE_CP_URL_KEY, CP_URL);
    await Storage.setItem(STORAGE_CREDS_KEY, JSON.stringify(legacyCreds));

    bootstrapApp();
    await waitUntil(() => appBootstrapHydrated(), {
      timeoutMs: 2000,
      label: "bootstrapApp hydrated with legacy migration",
    });

    // In-memory credentials contain plaintext token for immediate use.
    expect(appHasPersistedSessionHint()).toBe(true);
    expect(credentials()?.nodeAccessToken).toBe("legacy-plain-session-tok-1");
    expect(credentialStoreUnavailable()).toBe(false);

    // Storage was migrated in-place to dpapi:v1: with exactly one encryption call.
    const rawMigrated = (await Storage.getItem(STORAGE_CREDS_KEY))!;
    expect(rawMigrated).not.toContain("legacy-plain-session-tok-1");
    const parsedMigrated = JSON.parse(rawMigrated) as AwbSessionCredentials;
    expect(parsedMigrated.nodeAccessToken.startsWith(ENCRYPTED_CREDENTIAL_TOKEN_PREFIX)).toBe(true);
    expect(fake.encryptCalls()).toBe(1);

    // Re-deserializing decrypts cleanly with zero redundant migration flag.
    const again = deserializeAuthCredentialsFromStorage(rawMigrated);
    expect(again.status).toBe("ok");
    if (again.status === "ok") {
      expect(again.credentials.nodeAccessToken).toBe("legacy-plain-session-tok-1");
      expect(again.needsMigration).toBe(false);
    }
    expect(fake.encryptCalls()).toBe(1);
  } finally {
    setAuthCredentialCipherForTesting(null);
    globalThis.fetch = origFetch;
    await signOut();
    await Storage.removeItem(STORAGE_CREDS_KEY);
    await Storage.removeItem(STORAGE_CP_URL_KEY);
  }
});

test("authCredentialCipher roundtrips token, preserves fields, fails closed, and isolates corrupt blobs", async () => {
  const fake = createFakeDpapiBackend();
  const sample = makeCreds("sess-tok-roundtrip-42", "u-roundtrip-1");

  try {
    // 1) Roundtrip with fake DPAPI
    setAuthCredentialCipherForTesting(fake.backend);
    const encoded = serializeAuthCredentialsForStorage(sample);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.serializedJson).not.toContain("sess-tok-roundtrip-42");

    const diskObj = JSON.parse(encoded.serializedJson) as AwbSessionCredentials;
    expect(diskObj.nodeAccessToken.startsWith(ENCRYPTED_CREDENTIAL_TOKEN_PREFIX)).toBe(true);
    expect(diskObj.controlPlaneUrl).toBe(sample.controlPlaneUrl);
    expect(diskObj.userId).toBe(sample.userId);
    expect(diskObj.username).toBe(sample.username);
    expect(diskObj.displayName).toBe(sample.displayName);
    expect(diskObj.nodeId).toBe(sample.nodeId);
    expect(diskObj.nodeUrl).toBe(sample.nodeUrl);
    expect(diskObj.nodeExpiresAt).toBe(sample.nodeExpiresAt);

    const decoded = deserializeAuthCredentialsFromStorage(encoded.serializedJson);
    expect(decoded.status).toBe("ok");
    if (decoded.status === "ok") {
      expect(decoded.credentials).toEqual(sample);
      expect(decoded.needsMigration).toBe(false);
    }

    // 2) Fail-closed on encryption failure: persistSessionCredentials must NOT write plaintext and must flag banner
    await Storage.removeItem(STORAGE_CREDS_KEY);
    credentialStoreUnavailable.set(false);
    setAuthCredentialCipherForTesting({
      isAvailable: () => true,
      encryptString: () => {
        throw new Error("CryptProtectData: simulated auth failure");
      },
      decryptString: () => {
        throw new Error("CryptUnprotectData: simulated auth failure");
      },
    });
    const failedEnc = serializeAuthCredentialsForStorage(makeCreds("must-not-persist-plain"));
    expect(failedEnc.ok).toBe(false);
    const persisted = await persistSessionCredentials(makeCreds("must-not-persist-plain"), getAuthEpoch());
    expect(persisted).toBe(false);
    expect(await Storage.getItem(STORAGE_CREDS_KEY)).toBeNull();
    expect(credentialStoreUnavailable()).toBe(true);

    // 3) Corrupted encrypted blob returns decrypt_failed without leaking ciphertext
    setAuthCredentialCipherForTesting(fake.backend);
    const corrupt = deserializeAuthCredentialsFromStorage(
      JSON.stringify(makeCreds(`${ENCRYPTED_CREDENTIAL_TOKEN_PREFIX}corrupted-blob`)),
    );
    expect(corrupt.status).toBe("decrypt_failed");

    // 4) Malformed JSON returns malformed (distinct from credential store fault)
    const malformed = deserializeAuthCredentialsFromStorage("{not-json");
    expect(malformed.status).toBe("malformed");

    // 5) Non-Windows fallback passes plaintext through and rejects encrypted blobs
    setAuthCredentialCipherForTesting({
      isAvailable: () => false,
      encryptString: () => {
        throw new Error("unsupported");
      },
      decryptString: () => {
        throw new Error("unsupported");
      },
    });
    const plainFallback = serializeAuthCredentialsForStorage(sample);
    expect(plainFallback.ok).toBe(true);
    if (plainFallback.ok) {
      const parsedPlain = JSON.parse(plainFallback.serializedJson) as AwbSessionCredentials;
      expect(parsedPlain.nodeAccessToken).toBe(sample.nodeAccessToken);
    }
    const encryptedOffWin = deserializeAuthCredentialsFromStorage(encoded.serializedJson);
    expect(encryptedOffWin.status).toBe("decrypt_failed");
  } finally {
    setAuthCredentialCipherForTesting(null);
    credentialStoreUnavailable.set(false);
    await Storage.removeItem(STORAGE_CREDS_KEY);
  }
});

test("signInReal and refreshCurrentCredentials encrypt stored tokens and fail closed on rotation error", async () => {
  const fake = createFakeDpapiBackend();
  const origFetch = globalThis.fetch;
  const loginCreds = makeCreds("initial-login-tok-101", "u-signin-1");
  const rotatedCreds = makeCreds("rotated-node-tok-202", "u-signin-1");
  const rotatedFailCreds = makeCreds("rotated-fail-tok-303", "u-signin-1");
  let tokenRefreshCount = 0;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/auth/login")) {
      return new Response(JSON.stringify(makeControlEnvelope(loginCreds)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/auth/node-token")) {
      tokenRefreshCount += 1;
      const next = tokenRefreshCount === 1 ? rotatedCreds : rotatedFailCreds;
      return new Response(JSON.stringify(makeControlEnvelope(next)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ result: { workspaces: [] }, spaces: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  setAuthCredentialCipherForTesting(fake.backend);
  try {
    await Storage.removeItem(STORAGE_CREDS_KEY);
    loginCpUrl.set(CP_URL);
    loginUsername.set("encuser");
    loginPassword.set("secret-pass");

    const ok = await signInReal();
    expect(ok).toBe(true);
    expect(credentials()?.nodeAccessToken).toBe("initial-login-tok-101");

    const afterLoginRaw = (await Storage.getItem(STORAGE_CREDS_KEY))!;
    expect(afterLoginRaw).not.toContain("initial-login-tok-101");
    expect((JSON.parse(afterLoginRaw) as AwbSessionCredentials).nodeAccessToken.startsWith(ENCRYPTED_CREDENTIAL_TOKEN_PREFIX)).toBe(true);

    // Token rotation encrypts new token on disk
    await refreshCurrentCredentials();
    await waitUntil(async () => {
      const raw = await Storage.getItem(STORAGE_CREDS_KEY);
      return Boolean(raw && raw !== afterLoginRaw);
    }, { label: "rotated encrypted credentials persisted" });

    const afterRotateRaw = (await Storage.getItem(STORAGE_CREDS_KEY))!;
    expect(credentials()?.nodeAccessToken).toBe("rotated-node-tok-202");
    expect(afterRotateRaw).not.toContain("rotated-node-tok-202");
    const decodedRotated = deserializeAuthCredentialsFromStorage(afterRotateRaw);
    expect(decodedRotated.status).toBe("ok");
    if (decodedRotated.status === "ok") {
      expect(decodedRotated.credentials.nodeAccessToken).toBe("rotated-node-tok-202");
    }

    // Encryption failure on rotation fails closed: never writes plaintext and flags credentialStoreUnavailable
    setAuthCredentialCipherForTesting({
      isAvailable: () => true,
      encryptString: () => {
        throw new Error("CryptProtectData: simulated rotation failure");
      },
      decryptString: () => {
        throw new Error("CryptUnprotectData: simulated rotation failure");
      },
    });
    await refreshCurrentCredentials();
    await waitUntil(() => credentialStoreUnavailable(), {
      label: "credentialStoreUnavailable flagged on rotation encrypt failure",
    });
    const afterFailRaw = (await Storage.getItem(STORAGE_CREDS_KEY))!;
    expect(afterFailRaw).not.toContain("rotated-fail-tok-303");
    expect(afterFailRaw).not.toContain("rotated-node-tok-202");
  } finally {
    setAuthCredentialCipherForTesting(null);
    globalThis.fetch = origFetch;
    await signOut();
    await Storage.removeItem(STORAGE_CREDS_KEY);
    await Storage.removeItem(STORAGE_CP_URL_KEY);
  }
});

test("signInReal offline fallback decrypts encrypted saved credentials without leaking ciphertext", async () => {
  const fake = createFakeDpapiBackend();
  const origFetch = globalThis.fetch;
  const savedCreds = makeCreds("offline-saved-plain-777", "u-offline-1");

  setAuthCredentialCipherForTesting(fake.backend);
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;

  try {
    resetAccountScopedStores();
    connectionMode.set("real");
    offlineFallbackCreds.set(null);
    const encoded = serializeAuthCredentialsForStorage(savedCreds);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    await Storage.setItem(STORAGE_CREDS_KEY, encoded.serializedJson);

    loginCpUrl.set(CP_URL);
    loginUsername.set("encuser");
    loginPassword.set("secret-pass");
    const ok = await signInReal();
    expect(ok).toBe(false);
    expect(offlineFallbackCreds()?.nodeAccessToken).toBe("offline-saved-plain-777");
  } finally {
    setAuthCredentialCipherForTesting(null);
    globalThis.fetch = origFetch;
    await signOut();
    await Storage.removeItem(STORAGE_CREDS_KEY);
  }
});

test("Native SecretStore roundtrips session token on Windows DPAPI and reports unavailable off Windows", () => {
  setAuthCredentialCipherForTesting(null);
  const sample = makeCreds("win-dpapi-session-token-测试-888", "u-native-auth");
  if (SecretStore.isAvailable()) {
    expect(isAuthCredentialEncryptionAvailable()).toBe(true);
    const encoded = serializeAuthCredentialsForStorage(sample);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(encoded.serializedJson).not.toContain("win-dpapi-session-token-测试-888");
    const decoded = deserializeAuthCredentialsFromStorage(encoded.serializedJson);
    expect(decoded.status).toBe("ok");
    if (decoded.status === "ok") {
      expect(decoded.credentials.nodeAccessToken).toBe("win-dpapi-session-token-测试-888");
      expect(decoded.needsMigration).toBe(false);
    }
  } else {
    expect(isAuthCredentialEncryptionAvailable()).toBe(false);
  }
});
