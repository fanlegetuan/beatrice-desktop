/**
 * [INPUT]:  Mock `BeatriceStore` throwing simulated SQLite errors and `diagnosticsStore` log buffer.
 * [OUTPUT]: Regression tests verifying persistence read/write failures log to `clientLogs`
 *           via `reportSilentError` while preserving fallback paths and non-throwing contracts.
 * [POS]:    `src/protocol/` (`nsh test`).
 */
import type { BeatriceStore } from "beatrice-native";
import { expect, test } from "nsh/test";
import { loadPreference, savePreference, setNativeStoreForTesting } from "../state/app/coreNativeStore";
import { clientLogs, resetDiagnosticsAccountState } from "../state/diagnosticsStore";
import { deletePersistedRealSession } from "../state/persistence";
import {
  hydratePersistedWorkspaces,
  loadPreferencesBatch,
  persistWorkspaceRow,
  persistWorkspacesBatch,
} from "../state/persistenceCodec";
import type { SoloWorkspaceItem } from "../transport/types";

function hasWarningScope(scope: string): boolean {
  return clientLogs().some((entry) => entry.level === "warn" && entry.scope === scope);
}

function makeWorkspace(id: string): SoloWorkspaceItem {
  return {
    id,
    name: `Workspace ${id}`,
    kind: "awb",
    rootUri: `awb://${id}`,
    updatedAt: 1_700_000_000_000,
  };
}

test("persistenceCodec logs SQLite errors and preserves batch-to-row fallback paths", () => {
  const owner = "https://cp.test::persist-err-owner";
  const wsA = makeWorkspace("ws-a");
  const wsB = makeWorkspace("ws-b");

  try {
    // 1) persistWorkspaceRow logs error without throwing
    resetDiagnosticsAccountState();
    const throwingRowStore = {
      upsertWorkspaceJson: () => {
        throw new Error("SQLITE_BUSY: workspace row write failed");
      },
    } as unknown as BeatriceStore;
    persistWorkspaceRow(throwingRowStore, wsA, owner);
    expect(hasWarningScope("persistence.persistWorkspaceRow")).toBe(true);

    // 2) persistWorkspacesBatch logs batch error and falls back to per-row writes (logging per-row error too)
    resetDiagnosticsAccountState();
    let perRowCalls = 0;
    const throwingBatchStore = {
      upsertWorkspacesBatchJson: () => {
        throw new Error("SQLITE_FULL: batch upsert failed");
      },
      upsertWorkspaceJson: () => {
        perRowCalls += 1;
        throw new Error("SQLITE_IOERR: fallback row write failed");
      },
    } as unknown as BeatriceStore;
    persistWorkspacesBatch(throwingBatchStore, [wsA, wsB], owner);
    expect(perRowCalls).toBe(2);
    expect(hasWarningScope("persistence.persistWorkspacesBatch")).toBe(true);
    expect(hasWarningScope("persistence.persistWorkspaceRow")).toBe(true);

    // 3) loadPreferencesBatch logs batch error, falls back to getPreference, returns healthy keys, logs broken key
    resetDiagnosticsAccountState();
    const partialBatchStore = {
      getPreferencesBatchJson: () => {
        throw new Error("SQLITE_CORRUPT: batch read failed");
      },
      getPreference: (key: string) => {
        if (key === "brokenKey") {
          throw new Error("SQLITE_IOERR: single pref read failed");
        }
        return key === "themeId" ? "dark" : null;
      },
    } as unknown as BeatriceStore;
    const prefs = loadPreferencesBatch(partialBatchStore, ["themeId", "brokenKey", "missingKey"]);
    expect(prefs).toEqual({ themeId: "dark" });
    expect(hasWarningScope("persistence.loadPreferencesBatch")).toBe(true);
    expect(hasWarningScope("persistence.getPreference.brokenKey")).toBe(true);
    expect(hasWarningScope("persistence.getPreference.themeId")).toBe(false);

    // 4) hydratePersistedWorkspaces logs error and returns empty array
    resetDiagnosticsAccountState();
    const throwingListStore = {
      listWorkspacesForOwnerJson: () => {
        throw new Error("SQLITE_IOERR: list workspaces failed");
      },
    } as unknown as BeatriceStore;
    const hydrated = hydratePersistedWorkspaces(owner, throwingListStore);
    expect(hydrated).toEqual([]);
    expect(hasWarningScope("persistence.hydratePersistedWorkspaces")).toBe(true);
  } finally {
    setNativeStoreForTesting(undefined);
    resetDiagnosticsAccountState();
  }
});

test("deletePersistedRealSession, savePreference, and loadPreference log native SQLite errors", () => {
  const owner = "https://cp.test::persist-pref-owner";
  try {
    // 1) deletePersistedRealSession logs native delete error
    resetDiagnosticsAccountState();
    const throwingDeleteStore = {
      deleteSessionForOwner: () => {
        throw new Error("SQLITE_BUSY: delete session failed");
      },
      ownerOutlineAsync: async () => "{}",
    } as unknown as BeatriceStore;
    deletePersistedRealSession(owner, throwingDeleteStore, "sess-1", [], {});
    expect(hasWarningScope("persistence.deleteSession")).toBe(true);

    // 2) savePreference & loadPreference log native store errors
    resetDiagnosticsAccountState();
    const throwingPrefStore = {
      setPreference: () => {
        throw new Error("SQLITE_READONLY: setPreference failed");
      },
      getPreference: () => {
        throw new Error("SQLITE_IOERR: getPreference failed");
      },
    } as unknown as BeatriceStore;
    setNativeStoreForTesting(throwingPrefStore);

    savePreference("locale", "zh-CN");
    expect(hasWarningScope("prefs.saveNative.locale")).toBe(true);

    const val = loadPreference("locale");
    expect(val).toBeNull();
    expect(hasWarningScope("prefs.loadNative.locale")).toBe(true);
  } finally {
    setNativeStoreForTesting(undefined);
    resetDiagnosticsAccountState();
  }
});
