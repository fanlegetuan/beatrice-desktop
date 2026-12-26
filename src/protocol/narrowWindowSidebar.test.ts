import { Storage } from "nsh";
import { closeStateWindow, inWindow, openStateWindow } from "../state/windowState";
import { BeatriceStore } from "beatrice-native";
import { expect, open, test } from "nsh/test";
import {
  applyUiPreference,
  leftSidebarCollapsed,
  loadPreference,
  setLeftSidebarCollapsed,
  setNativeStoreForTesting,
} from "../state/app/coreSignals";
import { PERSISTED_UI_PREF_KEYS, hydrateMissingUiPreferences } from "../state/persistence";

test("DIFF-010: narrow window direct startup (820x768 & 800x700) respects persisted expanded/collapsed pref without auto-collapsing", async () => {
  // 1. Direct startup at 820x768 with expanded pref -> left sidebar stays expanded and layout fits cleanly
  {
    await using app = await open("./fixtures/narrowWindowHarness.tsx", {
      width: 820,
      height: 768,
      host: { params: { initialCollapsedPref: "0", mode: "solo" } },
    });
    await app.waitFor("id:solo-workspace");
    await app.setViewport(820, 768);
    expect(app.shows("id:beatrice-sidebar")).toBe(true);
    await app.waitFor("id:quick-chat-narrow-fab");
    expect(app.shows("id:quick-chat-bar")).toBe(false);

    const sidebarBox = app.layout("id:beatrice-sidebar");
    const workspaceBox = app.layout("id:solo-workspace");
    const composerBox = app.layout("id:solo-composer-card");
    expect(sidebarBox && sidebarBox.width >= 240 && sidebarBox.width <= 262).toBe(true);
    expect(workspaceBox && workspaceBox.width >= 500).toBe(true);
    expect(composerBox && composerBox.width > 200 && composerBox.x + composerBox.width <= 822).toBe(true);
  }

  // 2. Direct startup at 800x700 with expanded pref -> left sidebar stays expanded & composer fits
  {
    await using app = await open("./fixtures/narrowWindowHarness.tsx", {
      width: 800,
      height: 700,
      host: { params: { initialCollapsedPref: "0", mode: "solo" } },
    });
    await app.waitFor("id:solo-workspace");
    await app.setViewport(800, 700);
    expect(app.shows("id:beatrice-sidebar")).toBe(true);
    await app.waitFor("id:quick-chat-narrow-fab");
    const sidebarBox = app.layout("id:beatrice-sidebar");
    const composerBox = app.layout("id:solo-composer-card");
    expect(sidebarBox && sidebarBox.width >= 240 && sidebarBox.width <= 262).toBe(true);
    expect(composerBox && composerBox.width > 200 && composerBox.x + composerBox.width <= 802).toBe(true);
  }

  // 3. Direct startup at 820x768 with collapsed pref ("1") -> left sidebar starts collapsed
  {
    await using app = await open("./fixtures/narrowWindowHarness.tsx", {
      width: 820,
      height: 768,
      host: { params: { initialCollapsedPref: "1", mode: "solo" } },
    });
    await app.waitFor("id:solo-workspace");
    await app.setViewport(820, 768);
    expect(app.shows("id:beatrice-sidebar")).toBe(false);
  }
});

test("DIFF-010: continuous resize 1440 -> 901 -> 900 -> 899 -> 820 -> 1440 never auto-collapses left sidebar, and manual toggle persists across widen + restart", async () => {
  await using app = await open("./fixtures/narrowWindowHarness.tsx", {
    width: 1440,
    height: 900,
    host: { params: { initialCollapsedPref: "0", mode: "solo" } },
  });
  await app.waitFor("id:solo-workspace");
  await app.setViewport(1440, 900);
  expect(app.shows("id:beatrice-sidebar")).toBe(true);
  await app.waitFor("id:quick-chat-bar");

  // Continuous resize across the legacy 900px boundary MUST NOT auto-collapse the left sidebar (upstream Electron truth)
  for (const vp of [
    { w: 901, h: 768, narrow: true },
    { w: 900, h: 768, narrow: true },
    { w: 899, h: 768, narrow: true },
    { w: 820, h: 768, narrow: true },
    { w: 1440, h: 900, narrow: false },
  ]) {
    await app.setViewport(vp.w, vp.h);
    expect(app.shows("id:beatrice-sidebar")).toBe(true);
    if (vp.narrow) {
      await app.waitFor("id:quick-chat-narrow-fab");
      expect(app.shows("id:quick-chat-bar")).toBe(false);
    } else {
      await app.waitFor("id:quick-chat-bar");
      expect(app.shows("id:quick-chat-narrow-fab")).toBe(false);
    }
  }

  // Manual collapse in narrow window (820x768) -> stays collapsed when widened -> survives restart hydration
  await app.setViewport(820, 768);
  await app.press("id:toggle-left-sidebar-btn");
  expect(app.shows("id:beatrice-sidebar")).toBe(false);

  // Widening back to 1440x900 must respect user's manual collapsed state
  await app.setViewport(1440, 900);
  expect(app.shows("id:beatrice-sidebar")).toBe(false);

  // Simulated cold restart hydration restores collapsed state ("1")
  await app.host.send("simulateColdRestartHydrate", {});
  expect(app.shows("id:beatrice-sidebar")).toBe(false);

  // Manual expand -> persists "0" -> survives restart hydration
  await app.press("id:toggle-left-sidebar-btn");
  await app.waitFor("id:beatrice-sidebar");
  await app.host.send("simulateColdRestartHydrate", {});
  expect(app.shows("id:beatrice-sidebar")).toBe(true);

  // Team mode at narrow width (820x768) keeps sidebar open and clamps sidebar width <= 240px (upstream TeamLayout.tsx:175)
  await app.host.send("setAppMode", { mode: "team" });
  await app.waitFor("id:team-workspace");
  await app.setViewport(820, 768);
  expect(app.shows("id:beatrice-sidebar")).toBe(true);
  const teamSidebarBox = app.layout("id:beatrice-sidebar");
  expect(teamSidebarBox && teamSidebarBox.width >= 180 && teamSidebarBox.width <= 241).toBe(true);
});

test("DIFF-010 persistence & secondary window: leftSidebarCollapsed is in PERSISTED_UI_PREF_KEYS and secondary window defaults collapsed without mutating global pref", async () => {
  expect((PERSISTED_UI_PREF_KEYS as readonly string[]).includes("leftSidebarCollapsed")).toBe(true);
  openStateWindow("w-1");
  inWindow("w-1", () => {
    expect(leftSidebarCollapsed()).toBe(true);
    setLeftSidebarCollapsed(false);
  });
  expect(leftSidebarCollapsed()).toBe(false);
  closeStateWindow("w-1");

  const db = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(db);
  await Storage.clear();
  try {
    setLeftSidebarCollapsed(false);
    expect(loadPreference("leftSidebarCollapsed")).toBe("0");

    // Secondary window starts collapsed WITHOUT overwriting main window's persisted "0" pref!
    await using secApp = await open("./fixtures/narrowWindowHarness.tsx", {
      width: 1280,
      height: 800,
      host: { params: { initialCollapsedPref: "0", mode: "solo", isSecondaryWindow: true } },
    });
    await secApp.waitFor("id:solo-workspace");
    expect(secApp.shows("id:beatrice-sidebar")).toBe(false);
    expect(loadPreference("leftSidebarCollapsed")).toBe("0");

    await Storage.setItem("beatrice.pref.leftSidebarCollapsed", "1");
    leftSidebarCollapsed.set(false);
    db.setPreference("leftSidebarCollapsed", "");
    await hydrateMissingUiPreferences(
      (key) => {
        const v = loadPreference(key);
        return v !== null && v !== "";
      },
      (key, value) => applyUiPreference(key, value),
    );
    expect(leftSidebarCollapsed()).toBe(true);
  } finally {
    leftSidebarCollapsed.set(false);
    setNativeStoreForTesting(undefined);
    await Storage.clear();
  }
});
