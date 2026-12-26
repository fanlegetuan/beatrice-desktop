/**
 * Standalone `nsh test` verification of the 3-phase A->B->A persistence & colliding-session
 * isolation flow. Real multi-process on-disk SQLite restart verification runs the exact same
 * phase functions across 3 separate OS processes via `scripts/verify-disk-persistence-restart.test.mjs`.
 */
import { expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import {
  runDiskPersistencePhase1,
  runDiskPersistencePhase2,
  runDiskPersistencePhase3,
} from "./fixtures/diskPersistencePhases";

test("Task 4 standalone A->B->A persistence & colliding-session deletion isolation", async () => {
  const store = BeatriceStore.openPath(":memory:");
  expect(store.schemaVersion()).toBe("2");
  await runDiskPersistencePhase1(store);
  await runDiskPersistencePhase2(store);
  await runDiskPersistencePhase3(store);
});
