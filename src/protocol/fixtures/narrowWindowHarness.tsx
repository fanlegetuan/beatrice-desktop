import { MAIN_WINDOW } from "../../state/frontWindow";
import { StateWindow, openStateWindow } from "../../state/windowState";
import { Storage, host, mount } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { applyUiPreference, setNativeStoreForTesting } from "../../state/app/coreSignals";
import { appMode, bootstrapApp, leftSidebarCollapsed, rightSidebarOpen } from "../../state/appStore";
import { PERSISTED_UI_PREF_KEYS, hydrateMissingUiPreferences } from "../../state/persistence";
import { applyVisualParityFixture } from "./applyParityFixtures";

bootstrapApp();

const params = (host.params ?? {}) as {
  initialCollapsedPref?: "0" | "1" | null;
  mode?: "solo" | "team";
  isSecondaryWindow?: boolean;
};

const db = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(db);

applyVisualParityFixture("populated", "cindy-light");
rightSidebarOpen.set(false);

if (params.initialCollapsedPref === "1" || params.initialCollapsedPref === "0") {
  db.setPreference("leftSidebarCollapsed", params.initialCollapsedPref);
  void Storage.setItem("beatrice.pref.leftSidebarCollapsed", params.initialCollapsedPref);
  if ((PERSISTED_UI_PREF_KEYS as readonly string[]).includes("leftSidebarCollapsed")) {
    applyUiPreference("leftSidebarCollapsed" as never, params.initialCollapsedPref);
  }
}

if (params.mode === "team") {
  appMode.set("team");
}

host.on<{ mode?: "solo" | "team" }>("setAppMode", (msg) => {
  if (msg?.mode === "solo" || msg?.mode === "team") {
    appMode.set(msg.mode);
  }
});

host.on("simulateColdRestartHydrate", async () => {
  // Reset in-memory signal to opposite default, then hydrate from SQLite/Storage just like bootstrapApp()
  leftSidebarCollapsed.set(false);
  const nativeVal = db.getPreference("leftSidebarCollapsed");
  if (nativeVal !== null && nativeVal !== undefined && (PERSISTED_UI_PREF_KEYS as readonly string[]).includes("leftSidebarCollapsed")) {
    applyUiPreference("leftSidebarCollapsed" as never, nativeVal);
  } else {
    await hydrateMissingUiPreferences(
      (key) => db.getPreference(key) !== null,
      (key, value) => applyUiPreference(key, value),
    );
  }
});

const shown = params.isSecondaryWindow ? "w-1" : MAIN_WINDOW;
if (shown !== MAIN_WINDOW) openStateWindow(shown);
mount(() => (
  <StateWindow.Provider value={shown}>
    <AppShell />
  </StateWindow.Provider>
));
