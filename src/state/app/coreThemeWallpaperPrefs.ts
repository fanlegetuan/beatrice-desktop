/**
 * [INPUT]:  Theme, wallpaper, custom wallpaper asset, and locale preference changes.
 * [OUTPUT]: Persisted theme/wallpaper/locale actions re-exported by `src/state/app/coreSignals.ts`.
 * [POS]:    `src/state/app/`.
 */
import { Storage } from "nsh";
import { setLocalePreference, type LocalePreference } from "../../i18n";
import type { LocalTheme, ThemeMode } from "../../theme/themeFamilies";
import {
  applyThemeById,
  applyThemeChoice,
  clampWallpaperBlur,
  clampWallpaperVisibility,
  clearCustomWallpaperAsset,
  localThemes,
  setCustomWallpaperAsset,
  themeFamilyId,
  themeId,
  themeMode,
  wallpaperBlur,
  wallpaperId,
  wallpaperMode,
  wallpaperVisibility,
  type WallpaperId,
  type WallpaperMode,
} from "../../theme/themeStore";
import { reportSilentError } from "../diagnosticsStore";
import { getNativeStore, savePreference, savePreferenceDebounced } from "./coreNativeStore";

/** `themeId` is what earlier versions read. */
function saveThemeChoice(): void {
  savePreference("themeId", themeMode() === "system" ? "system" : themeId());
  savePreference("themeChoice", `${themeMode()}:${themeFamilyId()}`);
}

export function chooseTheme(mode: ThemeMode, familyId: string): void {
  applyThemeChoice(mode, familyId);
  saveThemeChoice();
}

export function selectTheme(id: string): void {
  applyThemeById(id);
  saveThemeChoice();
}

/** Adds imported themes, or replaces those of the same family. */
export function addLocalThemes(themes: readonly LocalTheme[]): void {
  const replaced = new Set(themes.map((theme) => theme.family));
  localThemes.set([...localThemes().filter((theme) => !replaced.has(theme.family)), ...themes]);
  savePreference("localThemes", JSON.stringify(localThemes()));
}

export function removeLocalTheme(familyId: string): void {
  localThemes.set(localThemes().filter((theme) => theme.family !== familyId));
  savePreference("localThemes", JSON.stringify(localThemes()));
  if (themeFamilyId() === familyId) chooseTheme(themeMode(), "");
}

const CUSTOM_WALLPAPER_DATA_PREF = "customWallpaperData";
const CUSTOM_WALLPAPER_NAME_PREF = "customWallpaperName";
const CUSTOM_WALLPAPER_KIND_PREF = "customWallpaperKind";
const MAX_STORAGE_CUSTOM_WALLPAPER_CHARS = 2 * 1024 * 1024;
let customWallpaperHydrated = false;

export async function saveCustomWallpaper(
  src: string,
  name: string,
  kind: "image" | "video" = "image",
): Promise<boolean> {
  customWallpaperHydrated = true;
  setCustomWallpaperAsset(src, name, kind);
  const mode: WallpaperMode = kind === "video" ? "video" : "static";
  wallpaperId.set("custom");
  wallpaperMode.set(mode);
  savePreference("wallpaperId", "custom");
  savePreference("wallpaperMode", mode);
  const store = getNativeStore();
  let nativeFailed = false;
  if (store) {
    try {
      store.setPreference(`pref.${CUSTOM_WALLPAPER_NAME_PREF}`, name);
      store.setPreference(`pref.${CUSTOM_WALLPAPER_KIND_PREF}`, kind);
      // Avoid persisting ephemeral blob: URLs across restarts; persist data: URIs into desktop SQLite.
      if (src.startsWith("data:")) {
        store.setPreference(`pref.${CUSTOM_WALLPAPER_DATA_PREF}`, src);
      }
    } catch (err) {
      nativeFailed = true;
      reportSilentError("theme.saveCustomWallpaper.native", err);
    }
  }
  const storageWrites: Promise<unknown>[] = [
    Storage.setItem(`beatrice.pref.${CUSTOM_WALLPAPER_NAME_PREF}`, name),
    Storage.setItem(`beatrice.pref.${CUSTOM_WALLPAPER_KIND_PREF}`, kind),
  ];
  const dataExceedsStorageCap = src.startsWith("data:") && src.length > MAX_STORAGE_CUSTOM_WALLPAPER_CHARS;
  if (src.startsWith("data:") && !dataExceedsStorageCap) {
    storageWrites.push(Storage.setItem(`beatrice.pref.${CUSTOM_WALLPAPER_DATA_PREF}`, src));
  }
  let storageFailed = false;
  const results = await Promise.allSettled(storageWrites);
  for (const res of results) {
    if (res.status === "rejected") {
      storageFailed = true;
      reportSilentError("theme.saveCustomWallpaper.storage", res.reason);
    }
  }
  if (nativeFailed) return false;
  if (!store && (storageFailed || dataExceedsStorageCap)) return false;
  return true;
}

export function hydrateCustomWallpaperFromNative(force = false): void {
  if (!force && (wallpaperId() !== "custom" || wallpaperMode() === "off")) {
    return;
  }
  if (customWallpaperHydrated && !force) return;
  customWallpaperHydrated = true;
  try {
    const store = getNativeStore();
    const data = store?.getPreference(`pref.${CUSTOM_WALLPAPER_DATA_PREF}`) ?? "";
    const name = store?.getPreference(`pref.${CUSTOM_WALLPAPER_NAME_PREF}`) ?? "";
    const rawKind = store?.getPreference(`pref.${CUSTOM_WALLPAPER_KIND_PREF}`) ?? "image";
    const kind: "image" | "video" = rawKind === "video" ? "video" : "image";
    if (data && data.startsWith("data:")) {
      setCustomWallpaperAsset(data, name, kind);
    }
  } catch (err) {
    reportSilentError("theme.hydrateCustomWallpaper", err);
  }
}

export function setWallpaper(id: WallpaperId, mode?: WallpaperMode): void {
  wallpaperId.set(id);
  savePreference("wallpaperId", id);
  if (mode) {
    wallpaperMode.set(mode);
    savePreference("wallpaperMode", mode);
  }
  if (id === "custom" && !customWallpaperHydrated) {
    hydrateCustomWallpaperFromNative(true);
  }
}

export function setWallpaperModePref(mode: WallpaperMode): void {
  wallpaperMode.set(mode);
  savePreference("wallpaperMode", mode);
  if (mode !== "off" && wallpaperId() === "custom" && !customWallpaperHydrated) {
    hydrateCustomWallpaperFromNative(true);
  }
}

export function setWallpaperVisibilityPref(next: number | null, opts?: { debounce?: boolean }): void {
  if (next === null) {
    wallpaperVisibility.set(null);
    savePreference("wallpaperVisibility", "default");
    return;
  }
  const clamped = clampWallpaperVisibility(next);
  wallpaperVisibility.set(clamped);
  if (opts?.debounce) savePreferenceDebounced("wallpaperVisibility", String(clamped));
  else savePreference("wallpaperVisibility", String(clamped));
}

export function setWallpaperBlurPref(px: number, opts?: { debounce?: boolean }): void {
  const clamped = clampWallpaperBlur(px);
  wallpaperBlur.set(clamped);
  if (opts?.debounce) savePreferenceDebounced("wallpaperBlur", String(clamped));
  else savePreference("wallpaperBlur", String(clamped));
}

export async function clearCustomWallpaper(): Promise<boolean> {
  clearCustomWallpaperAsset();
  if (wallpaperId() === "custom") {
    wallpaperId.set("dream");
    wallpaperMode.set("off");
    savePreference("wallpaperId", "dream");
    savePreference("wallpaperMode", "off");
  }
  const store = getNativeStore();
  let nativeFailed = false;
  if (store) {
    try {
      store.setPreference(`pref.${CUSTOM_WALLPAPER_DATA_PREF}`, "");
      store.setPreference(`pref.${CUSTOM_WALLPAPER_NAME_PREF}`, "");
      store.setPreference(`pref.${CUSTOM_WALLPAPER_KIND_PREF}`, "image");
    } catch (err) {
      nativeFailed = true;
      reportSilentError("theme.clearCustomWallpaper.native", err);
    }
  }
  let storageFailed = false;
  const results = await Promise.allSettled([
    Storage.removeItem(`beatrice.pref.${CUSTOM_WALLPAPER_DATA_PREF}`),
    Storage.removeItem(`beatrice.pref.${CUSTOM_WALLPAPER_NAME_PREF}`),
    Storage.removeItem(`beatrice.pref.${CUSTOM_WALLPAPER_KIND_PREF}`),
  ]);
  for (const res of results) {
    if (res.status === "rejected") {
      storageFailed = true;
      reportSilentError("theme.clearCustomWallpaper.storage", res.reason);
    }
  }
  return !nativeFailed && (Boolean(store) || !storageFailed);
}

export function switchLocale(locale: LocalePreference): void {
  setLocalePreference(locale);
  savePreference("locale", locale);
}

