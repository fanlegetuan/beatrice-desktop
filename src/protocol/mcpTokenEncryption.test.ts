/**
 * [INPUT]:  `settingsP1Store`, `mcpTokenCipher`, `persistence`, and native `SecretStore` (Windows DPAPI).
 * [OUTPUT]: Contract, account-isolation, legacy-migration, and fail-closed tests for local custom MCP
 *           `bearerToken` encryption (confirming `headers` and `env` stay untouched).
 * [POS]:    `src/protocol/` (`nsh test`).
 */
import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { SecretStore } from "beatrice-native";
import {
  ENCRYPTED_MCP_TOKEN_PREFIX,
  isMcpTokenEncryptionAvailable,
  setMcpTokenCipherForTesting,
  type McpTokenCipherBackend,
} from "../state/mcpTokenCipher";
import {
  getActivePersistenceOwner,
  scopedStorageKey,
  setActivePersistenceOwner,
} from "../state/persistence";
import {
  buildClaudeCustomMcpWire,
  buildCodexCustomMcpConfigOverrides,
  customMcpServers,
  hydrateSettingsP1ForAccount,
  removeCustomMcpServer,
  resetSettingsP1State,
  saveCustomMcpServer,
  toggleCustomMcpServer,
} from "../state/settingsP1Store";
import { waitUntil } from "./fixtures/waitUntil";

function createFakeDpapiBackend(): {
  backend: McpTokenCipherBackend;
  encryptCalls: () => number;
  decryptCalls: () => number;
} {
  let encryptCount = 0;
  let decryptCount = 0;
  let nonce = 0;
  const map = new Map<string, string>();
  const backend: McpTokenCipherBackend = {
    isAvailable: () => true,
    encryptString(plaintext: string): string {
      encryptCount += 1;
      nonce += 1;
      const cipher = `${ENCRYPTED_MCP_TOKEN_PREFIX}fake-${nonce}-${btoa(unescape(encodeURIComponent(plaintext)))}`;
      map.set(cipher, plaintext);
      return cipher;
    },
    decryptString(ciphertext: string): string {
      decryptCount += 1;
      const plain = map.get(ciphertext);
      if (plain === undefined) {
        throw new Error("CryptUnprotectData: invalid or corrupted blob");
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

test("Custom MCP bearerToken encrypts on save, keeps headers/env untouched, reloads & isolates accounts", async () => {
  const prevOwner = getActivePersistenceOwner();
  const ownerA = "https://cp.test::mcp-enc-alice";
  const ownerB = "https://cp.test::mcp-enc-bob";
  const keyA = scopedStorageKey("customMcpServers.v1", ownerA)!;
  const keyB = scopedStorageKey("customMcpServers.v1", ownerB)!;
  const fake = createFakeDpapiBackend();

  setMcpTokenCipherForTesting(fake.backend);
  try {
    await Storage.removeItem(keyA);
    await Storage.removeItem(keyB);
    setActivePersistenceOwner(ownerA);
    resetSettingsP1State();

    const httpSaved = saveCustomMcpServer({
      name: "Linear Secure",
      transport: "http",
      url: "https://mcp.linear.test/v1",
      headers: { "X-Team": "alpha" },
      bearerToken: "sk-live-secret-42",
    });
    expect(httpSaved.ok).toBe(true);

    const stdioSaved = saveCustomMcpServer({
      name: "Local Runner",
      transport: "stdio",
      command: "uvx mcp-local",
      env: { API_KEY: "plain-env-kept" },
    });
    expect(stdioSaved.ok).toBe(true);

    await waitUntil(async () => {
      const raw = await Storage.getItem(keyA);
      return Boolean(raw && raw.includes("Local Runner"));
    }, { label: "encrypted MCP servers persisted" });

    const rawOnDisk = (await Storage.getItem(keyA))!;
    // Plaintext bearerToken MUST NOT appear on disk; headers and env MUST remain untouched.
    expect(rawOnDisk).not.toContain("sk-live-secret-42");
    const parsedOnDisk = JSON.parse(rawOnDisk) as Array<Record<string, unknown>>;
    expect(parsedOnDisk.length).toBe(2);
    expect(String(parsedOnDisk[0]!.bearerToken ?? "").startsWith(ENCRYPTED_MCP_TOKEN_PREFIX)).toBe(true);
    expect(parsedOnDisk[0]!.headers).toEqual({ "X-Team": "alpha" });
    expect(parsedOnDisk[1]!.env).toEqual({ API_KEY: "plain-env-kept" });
    expect(parsedOnDisk[1]!.bearerToken).toBeUndefined();

    // Account B stays completely isolated.
    resetSettingsP1State();
    setActivePersistenceOwner(ownerB);
    await hydrateSettingsP1ForAccount(ownerB);
    expect(customMcpServers()).toEqual([]);

    // Cold reload for Account A decrypts bearerToken cleanly and builds identical Claude/Codex wire headers.
    setActivePersistenceOwner(ownerA);
    await hydrateSettingsP1ForAccount(ownerA);
    expect(customMcpServers().length).toBe(2);
    expect(customMcpServers()[0]!.bearerToken).toBe("sk-live-secret-42");
    expect(customMcpServers()[0]!.headers).toEqual({ "X-Team": "alpha" });
    expect(customMcpServers()[1]!.env).toEqual({ API_KEY: "plain-env-kept" });

    const claudeWire = buildClaudeCustomMcpWire(customMcpServers());
    const httpId = customMcpServers()[0]!.id;
    expect((claudeWire[httpId]!.headers as Record<string, string>).Authorization).toBe("Bearer sk-live-secret-42");
    expect((claudeWire[httpId]!.headers as Record<string, string>)["X-Team"]).toBe("alpha");

    const codexWire = buildCodexCustomMcpConfigOverrides(customMcpServers());
    expect((codexWire[`mcp_servers.${httpId}.http_headers`] as Record<string, string>).Authorization).toBe(
      "Bearer sk-live-secret-42",
    );
  } finally {
    setMcpTokenCipherForTesting(null);
    resetSettingsP1State();
    await Storage.removeItem(keyA);
    await Storage.removeItem(keyB);
    setActivePersistenceOwner(prevOwner);
  }
});

test("Legacy plaintext MCP bearerToken migrates silently in-place on hydrate without redundant rewrites", async () => {
  const prevOwner = getActivePersistenceOwner();
  const owner = "https://cp.test::mcp-migrate-owner";
  const key = scopedStorageKey("customMcpServers.v1", owner)!;
  const fake = createFakeDpapiBackend();

  setMcpTokenCipherForTesting(fake.backend);
  try {
    setActivePersistenceOwner(owner);
    resetSettingsP1State();

    // Seed legacy plaintext JSON directly on disk.
    await Storage.setItem(
      key,
      JSON.stringify([
        {
          id: "custom_legacy_http",
          name: "Legacy HTTP",
          transport: "http",
          url: "https://legacy.mcp.test/rpc",
          headers: { "X-Custom": "kept" },
          bearerToken: "legacy-plaintext-tok",
          enabled: true,
        },
        {
          id: "custom_legacy_stdio",
          name: "Legacy Stdio",
          transport: "stdio",
          command: "npx",
          args: ["-y", "mcp-demo"],
          env: { FOO: "bar" },
          enabled: true,
        },
      ]),
    );

    await hydrateSettingsP1ForAccount(owner);

    // Memory immediately receives plaintext token with zero user disruption.
    expect(customMcpServers().length).toBe(2);
    expect(customMcpServers()[0]!.bearerToken).toBe("legacy-plaintext-tok");
    expect(customMcpServers()[0]!.headers).toEqual({ "X-Custom": "kept" });
    expect(customMcpServers()[1]!.env).toEqual({ FOO: "bar" });

    // Disk was migrated in-place during hydrate: plaintext gone, encrypted envelope stored, headers/env untouched.
    const migratedRaw = (await Storage.getItem(key))!;
    expect(migratedRaw).not.toContain("legacy-plaintext-tok");
    const migratedParsed = JSON.parse(migratedRaw) as Array<Record<string, unknown>>;
    expect(String(migratedParsed[0]!.bearerToken ?? "").startsWith(ENCRYPTED_MCP_TOKEN_PREFIX)).toBe(true);
    expect(migratedParsed[0]!.headers).toEqual({ "X-Custom": "kept" });
    expect(migratedParsed[1]!.env).toEqual({ FOO: "bar" });
    const encryptsAfterFirstLoad = fake.encryptCalls();
    expect(encryptsAfterFirstLoad).toBe(1);

    // Second hydrate decrypts cleanly and performs zero redundant re-encryption writes.
    await hydrateSettingsP1ForAccount(owner);
    expect(customMcpServers()[0]!.bearerToken).toBe("legacy-plaintext-tok");
    expect(fake.encryptCalls()).toBe(encryptsAfterFirstLoad);
  } finally {
    setMcpTokenCipherForTesting(null);
    resetSettingsP1State();
    await Storage.removeItem(key);
    setActivePersistenceOwner(prevOwner);
  }
});

test("MCP token encryption fails closed on cipher errors and isolates unreadable blobs without leaking headers", async () => {
  const prevOwner = getActivePersistenceOwner();
  const owner = "https://cp.test::mcp-failclosed-owner";
  const key = scopedStorageKey("customMcpServers.v1", owner)!;

  try {
    setActivePersistenceOwner(owner);
    resetSettingsP1State();
    await Storage.removeItem(key);

    // 1) Encrypt failure returns error and never writes plaintext to disk.
    setMcpTokenCipherForTesting({
      isAvailable: () => true,
      encryptString: () => {
        throw new Error("CryptProtectData: simulated failure");
      },
      decryptString: () => {
        throw new Error("CryptUnprotectData: simulated failure");
      },
    });

    const failedSave = saveCustomMcpServer({
      name: "Should Fail",
      transport: "http",
      url: "https://fail.mcp.test/v1",
      bearerToken: "must-never-hit-disk",
    });
    expect(failedSave.ok).toBe(false);
    expect(customMcpServers().length).toBe(0);
    expect(await Storage.getItem(key)).toBeNull();

    // 2) Corrupted encrypted blob on disk never leaks ciphertext into Authorization header and survives unrelated toggles.
    const fake = createFakeDpapiBackend();
    const healthyEncrypted = fake.backend.encryptString("healthy-tok");
    setMcpTokenCipherForTesting(fake.backend);
    await Storage.setItem(
      key,
      JSON.stringify([
        {
          id: "custom_corrupt",
          name: "Corrupt Entry",
          transport: "http",
          url: "https://corrupt.mcp.test/v1",
          bearerToken: `${ENCRYPTED_MCP_TOKEN_PREFIX}corrupted-unreadable-blob`,
          enabled: true,
        },
        {
          id: "custom_healthy",
          name: "Healthy Entry",
          transport: "http",
          url: "https://healthy.mcp.test/v1",
          bearerToken: healthyEncrypted,
          enabled: true,
        },
      ]),
    );

    await hydrateSettingsP1ForAccount(owner);
    const corrupt = customMcpServers().find((s) => s.id === "custom_corrupt")!;
    const healthy = customMcpServers().find((s) => s.id === "custom_healthy")!;
    expect(corrupt.bearerToken).toBeUndefined();
    expect(healthy.bearerToken).toBe("healthy-tok");

    // Wire builder must NEVER emit the raw ciphertext as a Bearer header.
    const wire = buildClaudeCustomMcpWire(customMcpServers());
    expect(wire.custom_corrupt!.headers).toBeUndefined();
    expect((wire.custom_healthy!.headers as Record<string, string>).Authorization).toBe("Bearer healthy-tok");

    // Toggling the healthy server preserves the unreadable ciphertext on disk.
    toggleCustomMcpServer("custom_healthy", false);
    await waitUntil(async () => {
      const raw = await Storage.getItem(key);
      return Boolean(raw && raw.includes('"enabled":false'));
    }, { label: "toggle persisted while preserving corrupt blob" });
    const afterToggle = JSON.parse((await Storage.getItem(key))!) as Array<Record<string, unknown>>;
    expect(afterToggle.find((s) => s.id === "custom_corrupt")!.bearerToken).toBe(
      `${ENCRYPTED_MCP_TOKEN_PREFIX}corrupted-unreadable-blob`,
    );

    // Removing the corrupt entry deletes it cleanly.
    removeCustomMcpServer("custom_corrupt");
    await waitUntil(async () => {
      const raw = await Storage.getItem(key);
      return Boolean(raw && !raw.includes("custom_corrupt"));
    }, { label: "corrupt entry removed" });
  } finally {
    setMcpTokenCipherForTesting(null);
    resetSettingsP1State();
    await Storage.removeItem(key);
    setActivePersistenceOwner(prevOwner);
  }
});

test("Native SecretStore roundtrip on Windows DPAPI and safe unavailable reporting off Windows", async () => {
  const prevOwner = getActivePersistenceOwner();
  const owner = "https://cp.test::mcp-native-owner";
  const key = scopedStorageKey("customMcpServers.v1", owner)!;
  setMcpTokenCipherForTesting(null);

  try {
    if (SecretStore.isAvailable()) {
      expect(isMcpTokenEncryptionAvailable()).toBe(true);
      setActivePersistenceOwner(owner);
      resetSettingsP1State();
      await Storage.removeItem(key);

      const saved = saveCustomMcpServer({
        name: "Native DPAPI",
        transport: "http",
        url: "https://dpapi.mcp.test/v1",
        headers: { "X-Plain": "1" },
        bearerToken: "win-dpapi-测试-token-999",
      });
      expect(saved.ok).toBe(true);

      await waitUntil(async () => Boolean(await Storage.getItem(key)), { label: "native DPAPI persisted" });
      const raw = (await Storage.getItem(key))!;
      expect(raw).not.toContain("win-dpapi-测试-token-999");
      const parsed = JSON.parse(raw) as Array<Record<string, unknown>>;
      expect(String(parsed[0]!.bearerToken ?? "").startsWith(ENCRYPTED_MCP_TOKEN_PREFIX)).toBe(true);
      expect(parsed[0]!.headers).toEqual({ "X-Plain": "1" });

      await hydrateSettingsP1ForAccount(owner);
      expect(customMcpServers()[0]!.bearerToken).toBe("win-dpapi-测试-token-999");
      expect(customMcpServers()[0]!.headers).toEqual({ "X-Plain": "1" });
    } else {
      expect(isMcpTokenEncryptionAvailable()).toBe(false);
      expect(() => SecretStore.encryptString("tok")).toThrow();
    }
  } finally {
    resetSettingsP1State();
    await Storage.removeItem(key);
    setActivePersistenceOwner(prevOwner);
  }
});
