import { colorScheme, computed, setColorScheme, setTheme, signal } from "nsh";
import type { ImageAsset } from "nsh";
import type { WallpaperAssetMap } from "./wallpaperAssets";

import {
  BUILTIN_THEME_IDS,
  CORE_BUILTIN_THEMES,
  toNshTheme as toNshThemeBase,
  type BeatriceColorKey,
  type BeatriceThemeDefinition,
} from "./coreThemes";
import { FONT_CODE, FONT_UI } from "./scale";
import { reportSilentError } from "../utils/diagnostics";
import {
  DEFAULT_FAMILY,
  hasExtraBuiltinThemes,
  isKnownBuiltinFamilyId,
  lookupBuiltinTheme,
  parseLocalThemes,
  registerExtraBuiltinThemes,
  themeFamilies,
  variantOf,
  type LocalTheme,
  type ThemeFamily,
  type ThemeMode,
} from "./themeFamilies";
import { buildPreviewFontFamily, codeFontFamily, uiFontFamily } from "./fontPreferences";

/** Generated nsh theme + upstream UI/code font stacks (`--app-font-ui-default` / `--app-font-code-default`). */
function toNshTheme(def: BeatriceThemeDefinition) {
  const base = toNshThemeBase(def);
  const resolvedUi = buildPreviewFontFamily(uiFontFamily(), FONT_UI);
  const resolvedCode = buildPreviewFontFamily(codeFontFamily(), FONT_CODE);
  return {
    cssVars: {
      ...base.cssVars,
      theme: { ...base.cssVars.theme, "font-sans": resolvedUi, "font-mono": resolvedCode },
    },
  };
}

export type WallpaperId =
  | "custom"
  | "window"
  | "studio"
  | "dream"
  | "wheatfield-watch"
  | "teacup-cat"
  | "moon-solitude"
  | "night-launch"
  | "stardust-vortex"
  | "silent-orbits"
  | "dune-dawn"
  | "planet-dawn"
  | "neon-valley"
  | "silent-circuit"
  | "indigo-folds"
  | "cloud-roaming"
  | "dune-sphere"
  | "ocean-clouds"
  | "blush-leaves"
  | "white-wilderness"
  | "rose-quartz"
  | "silver-veins"
  | "dawn-arc"
  | "tidal-lines";
export type WallpaperMode = "off" | "static" | "video";

export interface WallpaperEntry {
  id: WallpaperId;
  /** Upstream Electron `WALLPAPER_IDS` canonical id (e.g. `cindy-window` -> `window`). */
  upstreamId: string;
  labelZh: string;
  labelEn: string;
  /** When true, prepends `${tr("app.title")} · ` to `labelZh`/`labelEn` (matches Electron `{{appName}} · ...`). */
  prefixAppTitle?: boolean;
  /** True for the 3 animated scene wallpapers that ship an `.mp4` loop. */
  hasVideo?: boolean;
  /** Lightweight thumbnail loaded lazily when WallpaperSection or WallpaperBackdrop mounts. */
  thumbnailAsset?: ImageAsset;
  staticAsset?: ImageAsset;
  videoSrc?: string;
}

/**
 * Exact 23 built-in wallpapers in Electron `WALLPAPER_IDS` order (`shared/appearanceSettings.ts:77-103`),
 * paired with `"none"` (tile 0) and `"custom"` (tile 24) to form the full 25-tile Appearance grid.
 * Media bytes live in `wallpaperAssets.ts` and load on demand via dynamic `import()`.
 */
export const WALLPAPERS: readonly WallpaperEntry[] = [
  { id: "window", upstreamId: "cindy-window", labelZh: "蔷薇庭园", labelEn: "Rose Garden", prefixAppTitle: true, hasVideo: true },
  { id: "studio", upstreamId: "cindy-studio", labelZh: "肖像大厅", labelEn: "Portrait Hall", prefixAppTitle: true, hasVideo: true },
  { id: "dream", upstreamId: "cindy-dream", labelZh: "黄金乡", labelEn: "Golden Land", prefixAppTitle: true, hasVideo: true },
  { id: "wheatfield-watch", upstreamId: "wheatfield-watch", labelZh: "麦田守望", labelEn: "Wheatfield Watch" },
  { id: "teacup-cat", upstreamId: "teacup-cat", labelZh: "杯中黑猫", labelEn: "Teacup Cat" },
  { id: "moon-solitude", upstreamId: "moon-solitude", labelZh: "孤影望月", labelEn: "Moon Gazer" },
  { id: "night-launch", upstreamId: "night-launch", labelZh: "夜航流光", labelEn: "Night Launch" },
  { id: "stardust-vortex", upstreamId: "stardust-vortex", labelZh: "星尘漩涡", labelEn: "Stardust Vortex" },
  { id: "silent-orbits", upstreamId: "silent-orbits", labelZh: "静谧星轨", labelEn: "Silent Orbits" },
  { id: "dune-dawn", upstreamId: "dune-dawn", labelZh: "沙海晨光", labelEn: "Dune Dawn" },
  { id: "planet-dawn", upstreamId: "planet-dawn", labelZh: "星海晨曦", labelEn: "Planet Dawn" },
  { id: "neon-valley", upstreamId: "neon-valley", labelZh: "霓虹峡谷", labelEn: "Neon Valley" },
  { id: "silent-circuit", upstreamId: "silent-circuit", labelZh: "静默电路", labelEn: "Silent Circuit" },
  { id: "indigo-folds", upstreamId: "indigo-folds", labelZh: "靛蓝层叠", labelEn: "Indigo Folds" },
  { id: "cloud-roaming", upstreamId: "cloud-roaming", labelZh: "云下远行", labelEn: "Under the Clouds" },
  { id: "dune-sphere", upstreamId: "dune-sphere", labelZh: "沙丘圆石", labelEn: "Dune Sphere" },
  { id: "ocean-clouds", upstreamId: "ocean-clouds", labelZh: "沧海流云", labelEn: "Ocean Clouds" },
  { id: "blush-leaves", upstreamId: "blush-leaves", labelZh: "浅绛疏影", labelEn: "Blush Leaves" },
  { id: "white-wilderness", upstreamId: "white-wilderness", labelZh: "白原孤旅", labelEn: "White Wilderness" },
  { id: "rose-quartz", upstreamId: "rose-quartz", labelZh: "蔷薇晶矿", labelEn: "Rose Quartz" },
  { id: "silver-veins", upstreamId: "silver-veins", labelZh: "黛岩银脉", labelEn: "Silver Veins" },
  { id: "dawn-arc", upstreamId: "dawn-arc", labelZh: "暗界晨弧", labelEn: "Dawn Arc" },
  { id: "tidal-lines", upstreamId: "tidal-lines", labelZh: "潮汐流线", labelEn: "Tidal Lines" },
];

export const wallpaperAssets = signal<WallpaperAssetMap | null>(null);
let wallpaperAssetsPromise: Promise<WallpaperAssetMap> | null = null;

/** Lazily loads the split wallpaper media chunk on first wallpaper display or Appearance settings visit. */
export function ensureWallpaperAssetsLoaded(): Promise<WallpaperAssetMap> {
  const existing = wallpaperAssets();
  if (existing) return Promise.resolve(existing);
  wallpaperAssetsPromise ??= import("./wallpaperAssets")
    .then((mod) => {
      wallpaperAssets.set(mod.WALLPAPER_ASSETS);
      return mod.WALLPAPER_ASSETS;
    })
    .catch((err) => {
      wallpaperAssetsPromise = null;
      throw err;
    });
  return wallpaperAssetsPromise;
}

const WALLPAPER_ID_MAP = new Map<string, WallpaperId>(
  WALLPAPERS.flatMap((w) => [
    [w.id, w.id],
    [w.upstreamId, w.id],
  ]),
);

/** Normalizes both NSH (`window`/`studio`/`dream`/`custom`) and upstream (`cindy-*`) wallpaper IDs. */
export function resolveWallpaperId(raw: string): WallpaperId | null {
  if (raw === "custom") return "custom";
  return WALLPAPER_ID_MAP.get(raw) ?? null;
}

function initialDefaultThemeId(): string {
  try {
    return colorScheme() === "dark" ? "cindy-dark" : "cindy-light";
  } catch {
    return "cindy-light";
  }
}

export const themeId = signal<string>(initialDefaultThemeId());
/** Which theme was picked, and whether in light, in dark or as the system is. */
export const themeFamilyId = signal<string>(DEFAULT_FAMILY);
export const themeMode = signal<ThemeMode>("system");
export const localThemes = signal<readonly LocalTheme[]>([]);
const families = computed<readonly ThemeFamily[]>(() => themeFamilies(localThemes()));
export const wallpaperId = signal<WallpaperId>("dream");
export const wallpaperMode = signal<WallpaperMode>("off");
/** Optional user override for wallpaper visibility (0..1); null uses Electron's default theme veil (63% light / 73% dark). */
export const wallpaperVisibility = signal<number | null>(null);
/** Optional wallpaper blur / frosted haze softening (0..20 px, default 0 keeps default veil untouched). */
export const wallpaperBlur = signal<number>(0);
export const customWallpaperSrc = signal<string>("");
export const customWallpaperName = signal<string>("");
export const customWallpaperKind = signal<"image" | "video">("image");
export const followSystemTheme = signal<boolean>(true);

export function setCustomWallpaperAsset(
  src: string,
  name: string,
  kind: "image" | "video" = "image",
): void {
  customWallpaperSrc.set(src);
  customWallpaperName.set(name);
  customWallpaperKind.set(kind);
}

export function clearCustomWallpaperAsset(): void {
  customWallpaperSrc.set("");
  customWallpaperName.set("");
  customWallpaperKind.set("image");
}

let extraThemesPromise: Promise<void> | null = null;
let pendingThemeChoice: { mode: ThemeMode; familyId: string } | null = null;
let pendingThemeId: string | null = null;

/** Lazily loads the 9 non-default built-in themes when opening Appearance settings or restoring a non-default theme. */
export function ensureExtraThemesLoaded(): Promise<void> {
  if (hasExtraBuiltinThemes()) return Promise.resolve();
  extraThemesPromise ??= import("./extraBuiltinThemes")
    .then((mod) => {
      registerExtraBuiltinThemes(mod.EXTRA_BUILTIN_THEMES);
    })
    .catch((err) => {
      extraThemesPromise = null;
      throw err;
    });
  return extraThemesPromise;
}

function themeById(id: string): BeatriceThemeDefinition | undefined {
  return lookupBuiltinTheme(id) ?? families().flatMap((family) => [family.light, family.dark]).find((theme) => theme?.id === id) ?? undefined;
}

export const activeTheme = computed<BeatriceThemeDefinition>(() => themeById(themeId()) ?? CORE_BUILTIN_THEMES[0]);

/**
 * Reactive lookup of any upstream color token (`themes/colors.ts` key) for the active theme,
 * e.g. `themeColor("msg-user-bg")`. Falls back to `fallback`, then to the theme's text color.
 */
export function themeColor(key: BeatriceColorKey, fallback?: string): string {
  const def = activeTheme();
  return def.colors[key] ?? fallback ?? def.tokens.textPrimary;
}

export const activeWallpaper = computed<WallpaperEntry>(() => {
  const meta = WALLPAPERS.find((w) => w.id === wallpaperId()) ?? WALLPAPERS[0];
  const assets = wallpaperAssets()?.[meta.id];
  return assets ? { ...meta, ...assets } : meta;
});

function syncNativeColorScheme(scheme: "light" | "dark" | "system"): void {
  try {
    setColorScheme(scheme);
  } catch {
    // Headless or test host without native color-scheme bridge
  }
}

let lastAppliedThemeKey = "";

function pushNshThemeIfChanged(theme: BeatriceThemeDefinition, force = false): void {
  const nshTheme = toNshTheme(theme);
  const key = `${theme.id}|${nshTheme.cssVars.theme["font-sans"] ?? ""}|${nshTheme.cssVars.theme["font-mono"] ?? ""}`;
  if (!force && key === lastAppliedThemeKey) return;
  lastAppliedThemeKey = key;
  setTheme(nshTheme);
}

function show(theme: BeatriceThemeDefinition): void {
  followSystemTheme.set(themeMode() === "system");
  themeId.set(theme.id);
  const resolved = activeTheme();
  syncNativeColorScheme(followSystemTheme() ? "system" : resolved.type);
  pushNshThemeIfChanged(resolved);
}

export function allThemeFamilies(): readonly ThemeFamily[] {
  return families();
}

export function activeThemeFamily(): ThemeFamily {
  return families().find((family) => family.id === themeFamilyId()) ?? families()[0]!;
}

export function applyThemeChoice(mode: ThemeMode, familyId: string): void {
  const loaded = families().some((family) => family.id === familyId);
  if (!loaded && isKnownBuiltinFamilyId(familyId) && !hasExtraBuiltinThemes()) {
    themeFamilyId.set(familyId);
    themeMode.set(mode);
    followSystemTheme.set(mode === "system");
    pendingThemeChoice = { mode, familyId };
    pendingThemeId = null;
    void ensureExtraThemesLoaded()
      .then(() => {
        if (pendingThemeChoice?.familyId === familyId && pendingThemeChoice.mode === mode) {
          const next = pendingThemeChoice;
          pendingThemeChoice = null;
          applyThemeChoice(next.mode, next.familyId);
        }
      })
      .catch((err) => reportSilentError("theme.loadExtraThemesForChoice", err));
    return;
  }
  pendingThemeChoice = null;
  pendingThemeId = null;
  themeFamilyId.set(loaded ? familyId : DEFAULT_FAMILY);
  themeMode.set(mode);
  show(variantOf(activeThemeFamily(), mode === "system" ? (colorScheme() === "dark" ? "dark" : "light") : mode));
}

/** Pins one built-in or imported theme, whichever family it belongs to. */
export function applyThemeById(id: string): void {
  const theme = themeById(id);
  const family = families().find((item) => item.light?.id === id || item.dark?.id === id);
  if (theme && family) {
    applyThemeChoice(theme.type, family.id);
    return;
  }
  if (BUILTIN_THEME_IDS.includes(id) && !hasExtraBuiltinThemes()) {
    pendingThemeId = id;
    pendingThemeChoice = null;
    void ensureExtraThemesLoaded()
      .then(() => {
        if (pendingThemeId === id) {
          pendingThemeId = null;
          applyThemeById(id);
        }
      })
      .catch((err) => reportSilentError("theme.loadExtraThemesForId", err));
  }
}

export function setLocalThemes(raw: string): void {
  const parsed = parseLocalThemes(raw);
  localThemes.set(parsed);
  if (parsed.length > 0 && !hasExtraBuiltinThemes()) {
    void ensureExtraThemesLoaded().catch((err) => reportSilentError("theme.preloadExtraThemes", err));
  }
}

/** Switches back to following the OS light/dark appearance (DIFF-008). */
export function followSystemColorScheme(): void {
  applyThemeChoice("system", DEFAULT_FAMILY);
}

/** The system changed between light and dark. */
export function syncSystemColorScheme(): void {
  const type = colorScheme() === "dark" ? "dark" : "light";
  if (!followSystemTheme()) return;
  const theme = variantOf(activeThemeFamily(), type);
  if (themeId() !== theme.id) {
    queueMicrotask(() => {
      if (followSystemTheme() && themeId() !== theme.id) show(theme);
    });
  }
}

export function initThemeSystem(): void {
  const cur = activeTheme();
  syncNativeColorScheme(followSystemTheme() ? "system" : cur.type);
  pushNshThemeIfChanged(cur);
}

/** Re-applies active NSH theme & font stacks (called when Appearance font family overrides change). */
export function syncThemeFonts(): void {
  pushNshThemeIfChanged(activeTheme());
}

/** Upstream `shared/appearanceSettings.ts:61,118-124` default overlay & glass contrast floor (`useWallpaperBackground.ts:6`). */
export const DEFAULT_WALLPAPER_OVERLAY = 0.2;
const WALLPAPER_GLASS_MAX_SHARE = 0.16;

export function clampWallpaperVisibility(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

export function clampWallpaperBlur(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(20, Math.max(0, value)));
}

/** Exact upstream `getWallpaperVeil(overlay, isDark)` percentage (`55 + 0.2*40 = 63%` Light, `65 + 0.2*40 = 73%` Dark). */
export function getDefaultWallpaperVeilPct(isDark: boolean, overlay = DEFAULT_WALLPAPER_OVERLAY): number {
  const strength = Math.min(1, Math.max(0, overlay));
  const base = isDark ? 65 : 55;
  if (strength <= 0.6) return base + strength * 40;
  const previousMax = base + 24;
  return previousMax + ((strength - 0.6) / 0.4) * (100 - previousMax);
}

/** Effective wallpaper visibility in `[0, 1]` (default `0.37` Light / `0.27` Dark). */
export function getEffectiveWallpaperVisibility(themeType?: "light" | "dark"): number {
  const override = wallpaperVisibility();
  if (typeof override === "number" && Number.isFinite(override)) {
    return clampWallpaperVisibility(override);
  }
  const isDark = (themeType ?? activeTheme().type) === "dark";
  return Math.round((100 - getDefaultWallpaperVeilPct(isDark)) * 1) / 100;
}

function ratioToAlphaHex(ratio: number): string {
  const clamped = Math.min(1, Math.max(0, ratio));
  return Math.round(clamped * 255)
    .toString(16)
    .padStart(2, "0");
}

/** 2-digit hex alpha for the full-window `var(--surface)` wallpaper veil (`a1` Light / `ba` Dark at default). */
export function getWallpaperVeilAlphaHex(themeType?: "light" | "dark"): string {
  const visibility = getEffectiveWallpaperVisibility(themeType);
  const blur = clampWallpaperBlur(wallpaperBlur());
  const baseVeil = 1 - visibility;
  if (blur <= 0) {
    return ratioToAlphaHex(baseVeil);
  }
  const frostedBoost = (blur / 24) * 0.24;
  return ratioToAlphaHex(Math.min(0.94, baseVeil + frostedBoost));
}

/** Returns a semi-transparent surface color when a wallpaper is visible behind the shell. */
export function withBackdropAlpha(hex: string, mode: WallpaperMode, alphaHex = "dc"): string {
  if (mode === "off") return hex;
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return `${hex}${alphaHex}`;
  }
  return hex;
}

/**
 * Upstream `globals.css:2499-2504` raised-surface wallpaper glass fill:
 *   - Light: `max(72%, glassFloor)`
 *   - Dark:  `max(64%, glassFloor)`
 * Returns `hex` untouched when `mode === "off"` (zero impact on non-wallpaper baselines).
 */
export function withWallpaperGlass(hex: string, mode: WallpaperMode = wallpaperMode()): string {
  if (mode === "off") return hex;
  const isDark = activeTheme().type === "dark";
  const visibility = getEffectiveWallpaperVisibility(isDark ? "dark" : "light");
  const glassFloor = visibility > 0 ? Math.max(0, 1 - WALLPAPER_GLASS_MAX_SHARE / visibility) : 0;
  const baseOpacity = isDark ? 0.64 : 0.72;
  return withBackdropAlpha(hex, mode, ratioToAlphaHex(Math.max(baseOpacity, glassFloor)));
}

export { BUILTIN_THEME_IDS };
