/**
 * [INPUT]:  Core startup themes (`coreThemes.ts`), lazily registered extra built-in themes, and user-imported local themes.
 * [OUTPUT]: `ThemeFamily` catalog and helpers (`themeFamilies`, `themeOfLocal`, `onlyVariant`, `variantOf`, `parseLocalThemes`,
 *           `registerExtraBuiltinThemes`, `hasExtraBuiltinThemes`, `lookupBuiltinTheme`, `isKnownBuiltinFamilyId`).
 * [POS]:    `src/theme/`. Upstream: `themes/families.ts`.
 */
import { signal } from "nsh";
import {
  CORE_BUILTIN_THEMES,
  CORE_BUILTIN_THEME_MAP,
  mergeCustomTheme,
  type BeatriceThemeDefinition,
} from "./coreThemes";

export type ThemeType = "light" | "dark";
export type ThemeMode = ThemeType | "system";

export interface ThemeFamily {
  id: string;
  /** Empty for the app's own, which carries its name. */
  name: string;
  light: BeatriceThemeDefinition | null;
  dark: BeatriceThemeDefinition | null;
  local?: boolean;
}

/** An imported theme, as it is stored. */
export interface LocalTheme {
  id: string;
  name: string;
  type: ThemeType;
  /** Two themes of one file stand for light and dark of the same family. */
  family: string;
  colors: Record<string, string>;
  /** Of the theme folder; the others were taken over from a file that is not needed any more. */
  file?: string;
}

export const DEFAULT_FAMILY = "cindy";

interface BuiltinFamilySpec {
  id: string;
  name: string;
  light: string | null;
  dark: string | null;
}

/** In the order they are offered. */
const BUILTIN_FAMILY_SPECS: readonly BuiltinFamilySpec[] = [
  { id: DEFAULT_FAMILY, name: "", light: "cindy-light", dark: "cindy-dark" },
  { id: "default", name: "Classic", light: "default-light", dark: "default-dark" },
  { id: "atom-one", name: "Atom One", light: "atom-one-light", dark: "one-dark-pro" },
  { id: "solarized-light", name: "Solarized Light", light: "solarized-light", dark: null },
  { id: "eclipse", name: "Eclipse", light: null, dark: "eclipse" },
  { id: "monokai-pro", name: "Monokai Pro", light: null, dark: "monokai-pro" },
  { id: "github", name: "GitHub", light: null, dark: "github-dark" },
  { id: "material-ocean-hc", name: "Material Ocean High Contrast", light: null, dark: "material-ocean-hc" },
];

const KNOWN_BUILTIN_FAMILY_IDS = new Set(BUILTIN_FAMILY_SPECS.map((s) => s.id));
const extraThemeMap: Record<string, BeatriceThemeDefinition> = {};
const extraThemesRevision = signal(0);

export function registerExtraBuiltinThemes(themes: readonly BeatriceThemeDefinition[]): void {
  let added = false;
  for (const theme of themes) {
    if (!extraThemeMap[theme.id]) {
      extraThemeMap[theme.id] = theme;
      added = true;
    }
  }
  if (added) extraThemesRevision.set(extraThemesRevision() + 1);
}

export function hasExtraBuiltinThemes(): boolean {
  void extraThemesRevision();
  return Object.keys(extraThemeMap).length > 0;
}

export function isKnownBuiltinFamilyId(id: string): boolean {
  return KNOWN_BUILTIN_FAMILY_IDS.has(id);
}

export function lookupBuiltinTheme(id: string): BeatriceThemeDefinition | undefined {
  const core = CORE_BUILTIN_THEME_MAP[id];
  if (core) return core;
  void extraThemesRevision();
  return extraThemeMap[id];
}

export function themeOfLocal(local: LocalTheme): BeatriceThemeDefinition {
  const preferredId = local.type === "dark" ? "default-dark" : "default-light";
  const fallbackId = local.type === "dark" ? "cindy-dark" : "cindy-light";
  const base = lookupBuiltinTheme(preferredId) ?? CORE_BUILTIN_THEME_MAP[fallbackId] ?? CORE_BUILTIN_THEMES[0]!;
  return mergeCustomTheme(base, JSON.stringify(local));
}

export function themeFamilies(locals: readonly LocalTheme[]): ThemeFamily[] {
  void extraThemesRevision();
  const builtins: ThemeFamily[] = [];
  for (const spec of BUILTIN_FAMILY_SPECS) {
    const light = spec.light ? (lookupBuiltinTheme(spec.light) ?? null) : null;
    const dark = spec.dark ? (lookupBuiltinTheme(spec.dark) ?? null) : null;
    if (light || dark) {
      builtins.push({ id: spec.id, name: spec.name, light, dark });
    }
  }
  const families = new Map<string, ThemeFamily>();
  for (const local of locals) {
    const family = families.get(local.family) ?? { id: local.family, name: local.name, light: null, dark: null, local: true };
    family[local.type] ??= themeOfLocal(local);
    families.set(local.family, family);
  }
  return [...builtins, ...families.values()];
}

/** The only variant a family has; `null` when it has both. */
export function onlyVariant(family: ThemeFamily): ThemeType | null {
  if (family.light && family.dark) return null;
  return family.light ? "light" : "dark";
}

/** The variant to show; a family without the wanted one shows the one it has. */
export function variantOf(family: ThemeFamily, type: ThemeType): BeatriceThemeDefinition {
  return family[type] ?? family.light ?? family.dark ?? CORE_BUILTIN_THEMES[0]!;
}

export function parseLocalThemes(raw: string): LocalTheme[] {
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((item: LocalTheme): item is LocalTheme => {
      if (!item || typeof item.id !== "string" || typeof item.family !== "string" || (item.type !== "light" && item.type !== "dark")) return false;
      try {
        themeOfLocal(item);
        return true;
      } catch {
        // Drop malformed individual custom theme entries without discarding valid ones.
        return false;
      }
    });
  } catch {
    // Corrupt localThemes JSON falls back to empty custom theme list.
    return [];
  }
}
