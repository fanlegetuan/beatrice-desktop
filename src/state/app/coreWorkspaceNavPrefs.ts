/**
 * [INPUT]:  Account-scoped workspace/Team nav persistence and UI/right-sidebar preference hydration & toggles.
 * [OUTPUT]: `PersistedWorkspaceNavState`, nav load/save helpers, `applyUiPreference`, right-sidebar visibility & detach toggles.
 * [POS]:    `src/state/app/`, re-exported by `src/state/app/coreSignals.ts`.
 */
import { Storage } from "nsh";
import { isAvailable as isDesktopWindowAvailable, Window } from "nsh/desktop";
import { isAppLocale, setLocalePreference } from "../../i18n";
import {
  BUILTIN_THEME_IDS,
  applyThemeById,
  applyThemeChoice,
  clampWallpaperBlur,
  clampWallpaperVisibility,
  followSystemColorScheme,
  resolveWallpaperId,
  setLocalThemes,
  wallpaperBlur,
  wallpaperId,
  wallpaperMode,
  wallpaperVisibility,
} from "../../theme/themeStore";
import type { AppMode, RightSidebarTab, TeamNavPage } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { LEFT_SIDEBAR_MAX_WIDTH, LEFT_SIDEBAR_MIN_WIDTH } from "../models/railModel";
import { openOrFocusRightSidebarTab } from "../models/rightSidebarChromeModel";
import {
  applyRightSidebarDetachedPref,
  applyRightSidebarLastOpenPref,
  closeWholeSidebarWindowOnly,
  openDetachedWholeSidebarWindow,
  popoutActiveTabId,
  popoutTabIds,
  rightSidebarDetached,
  rightSidebarWindowOpen,
  TAB_SIDEBAR_WINDOW_ID,
  WHOLE_SIDEBAR_WINDOW_ID,
} from "../models/sidebarWindowModel";
import { accountNamespace, scopedStorageKey, type PersistedUiPrefKey } from "../persistence";
import { inMain } from "../windowState";
import { savePreference } from "./coreNativeStore";
import {
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  isRightSidebarTab,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  rightSidebarOpen,
  rightSidebarTab,
  rightSidebarWidth,
  setRightSidebarTab,
  sidebarMainStyle,
  sidebarPinnedStyle,
} from "./coreShellSignals";

const VALID_TEAM_NAV_PAGES = new Set<TeamNavPage>([
  "inbox",
  "my-issues",
  "chat",
  "goals",
  "issues",
  "projects",
  "autopilots",
  "employees",
  "squads",
  "skills",
  "usage",
]);

export interface PersistedWorkspaceNavState {
  appMode: AppMode;
  activeSpaceId: string;
  activeTeamNav: TeamNavPage;
  lastTeamNavBySpace: Record<string, TeamNavPage>;
}

let navPersistenceOwner: string | null = null;
let lastTeamNavBySpaceCache: Record<string, TeamNavPage> = {};

function normalizeTeamNavPage(raw: unknown): TeamNavPage | null {
  return typeof raw === "string" && VALID_TEAM_NAV_PAGES.has(raw as TeamNavPage)
    ? (raw as TeamNavPage)
    : null;
}

export function setActiveNavPersistenceOwner(owner: string | null): void {
  navPersistenceOwner = owner;
  if (!owner) {
    lastTeamNavBySpaceCache = {};
  }
}

export function getSavedTeamNavForSpace(spaceId: string): TeamNavPage | null {
  return spaceId ? (lastTeamNavBySpaceCache[spaceId] ?? null) : null;
}

export async function loadPersistedWorkspaceNavState(
  owner: string,
): Promise<PersistedWorkspaceNavState | null> {
  const key = scopedStorageKey("workspace.navState.v1", owner);
  if (!key) return null;
  try {
    const raw = await Storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const mode: AppMode = parsed.appMode === "team" ? "team" : "solo";
    const sp = typeof parsed.activeSpaceId === "string" ? parsed.activeSpaceId : "";
    const nav = normalizeTeamNavPage(parsed.activeTeamNav) ?? "inbox";
    const bySpace: Record<string, TeamNavPage> = {};
    if (parsed.lastTeamNavBySpace && typeof parsed.lastTeamNavBySpace === "object") {
      for (const [k, v] of Object.entries(parsed.lastTeamNavBySpace as Record<string, unknown>)) {
        const valid = normalizeTeamNavPage(v);
        if (k && valid) bySpace[k] = valid;
      }
    }
    lastTeamNavBySpaceCache = bySpace;
    return { appMode: mode, activeSpaceId: sp, activeTeamNav: nav, lastTeamNavBySpace: bySpace };
  } catch {
    // Corrupt persisted workspace nav JSON falls back to default navigation state.
    return null;
  }
}

export async function saveCurrentWorkspaceNavState(): Promise<void> {
  const owner = navPersistenceOwner;
  const creds = credentials();
  if (!owner || connectionMode() !== "real" || !creds) return;
  if (accountNamespace(creds) !== owner) return;
  const key = scopedStorageKey("workspace.navState.v1", owner);
  if (!key) return;
  const mode = inMain(appMode);
  const sp = activeSpaceId();
  const nav = activeTeamNav();
  if (sp && mode === "team") {
    lastTeamNavBySpaceCache = { ...lastTeamNavBySpaceCache, [sp]: nav };
  }
  const payload: PersistedWorkspaceNavState = {
    appMode: mode,
    activeSpaceId: sp,
    activeTeamNav: nav,
    lastTeamNavBySpace: lastTeamNavBySpaceCache,
  };
  try {
    await Storage.setItem(key, JSON.stringify(payload));
  } catch (err) {
    reportSilentError("persistence.saveWorkspaceNavState", err);
  }
}

/** What was kept is how the main window was left. */
export const applyUiPreference = (key: PersistedUiPrefKey, value: string): void => inMain(() => applyKept(key, value));

function applyKept(key: PersistedUiPrefKey, value: string): void {
  if (key === "themeId") {
    if (value === "system") {
      followSystemColorScheme();
    } else if (BUILTIN_THEME_IDS.includes(value)) {
      applyThemeById(value);
    }
  } else if (key === "localThemes") {
    setLocalThemes(value);
  } else if (key === "themeChoice") {
    const [mode, family] = value.split(":");
    if (family && (mode === "light" || mode === "dark" || mode === "system")) applyThemeChoice(mode, family);
  } else if (key === "wallpaperId") {
    const resolved = resolveWallpaperId(value);
    if (resolved) wallpaperId.set(resolved);
  } else if (key === "wallpaperMode" && (value === "off" || value === "static" || value === "video")) {
    wallpaperMode.set(value);
  } else if (key === "wallpaperVisibility") {
    if (value === "default" || value === "") {
      wallpaperVisibility.set(null);
    } else {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        wallpaperVisibility.set(clampWallpaperVisibility(parsed));
      }
    }
  } else if (key === "wallpaperBlur") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      wallpaperBlur.set(clampWallpaperBlur(parsed));
    }
  } else if (key === "locale" && (value === "system" || isAppLocale(value))) {
    setLocalePreference(value);
  } else if (key === "leftSidebarCollapsed") {
    leftSidebarCollapsed.set(value === "1");
  } else if (key === "sidebarCardMode") {
    if (value === "text" || value === "list" || value === "card") sidebarPinnedStyle.set(value);
  } else if (key === "sidebarMainListMode") {
    if (value === "text" || value === "list") sidebarMainStyle.set(value);
  } else if (key === "leftSidebarWidth") {
    const w = Number(value);
    if (Number.isFinite(w) && w >= LEFT_SIDEBAR_MIN_WIDTH && w <= LEFT_SIDEBAR_MAX_WIDTH) leftSidebarWidth.set(w);
  } else if (key === "leftSidebarRail") {
    leftSidebarRail.set(value === "1");
  } else if (key === "rightSidebarWidth") {
    const w = Number(value);
    if (Number.isFinite(w) && w >= 300 && w <= 640) rightSidebarWidth.set(w);
  } else if (key === "rightSidebarTab") {
    if (isRightSidebarTab(value)) {
      rightSidebarTab.set(value);
    }
  } else if (key === "rightSidebarDetached") {
    applyRightSidebarDetachedPref(value === "1");
  } else if (key === "rightSidebarWindowLastOpen") {
    applyRightSidebarLastOpenPref(value === "1");
  }
}

export function persistRightSidebarWindowPrefs(opts: {
  detached?: boolean;
  lastOpen?: boolean;
}): void {
  if (opts.detached !== undefined) {
    savePreference("rightSidebarDetached", opts.detached ? "1" : "0");
  }
  if (opts.lastOpen !== undefined) {
    savePreference("rightSidebarWindowLastOpen", opts.lastOpen ? "1" : "0");
  }
}

/** True when the right sidebar (inline or detached whole-sidebar window) is currently visible on screen. */
export function isRightSidebarCurrentlyVisible(): boolean {
  return rightSidebarDetached() ? rightSidebarWindowOpen() : rightSidebarOpen();
}

/**
 * Ensures the right sidebar (or the popout tab window hosting `tab`) is visible and switches to `tab`.
 * Automatically re-adds `tab` to `openRightSidebarTabs` if the user had closed it earlier.
 */
export function ensureRightSidebarVisible(
  tab?: RightSidebarTab,
  opts?: { desktopAvailable?: boolean },
): boolean {
  if (tab && popoutTabIds().includes(tab)) {
    popoutActiveTabId.set(tab);
    try {
      Window.get(TAB_SIDEBAR_WINDOW_ID)?.focus();
    } catch {
      // Ignore off-desktop or headless focus errors.
    }
    return true;
  }
  if (tab) {
    openOrFocusRightSidebarTab(tab);
    setRightSidebarTab(tab);
  }
  if (rightSidebarDetached()) {
    const ok = openDetachedWholeSidebarWindow({
      desktopAvailable: opts?.desktopAvailable ?? isDesktopWindowAvailable,
      onPersistLastOpen: (lastOpen) => persistRightSidebarWindowPrefs({ lastOpen }),
    });
    if (ok) {
      try {
        Window.get(WHOLE_SIDEBAR_WINDOW_ID)?.focus();
      } catch {
        // Ignore off-desktop or headless focus errors.
      }
    }
    return ok;
  }
  rightSidebarOpen.set(true);
  return true;
}

/** Toggles inline right sidebar visibility, or opens/closes the detached whole-sidebar window when detached. */
export function toggleRightSidebarOrDetachedWindow(opts?: { desktopAvailable?: boolean }): boolean {
  if (rightSidebarDetached()) {
    if (rightSidebarWindowOpen()) {
      closeWholeSidebarWindowOnly({
        onPersistLastOpen: (lastOpen) => persistRightSidebarWindowPrefs({ lastOpen }),
      });
      return true;
    }
    return openDetachedWholeSidebarWindow({
      desktopAvailable: opts?.desktopAvailable ?? isDesktopWindowAvailable,
      onPersistLastOpen: (lastOpen) => persistRightSidebarWindowPrefs({ lastOpen }),
    });
  }
  rightSidebarOpen.set(!rightSidebarOpen());
  return true;
}
