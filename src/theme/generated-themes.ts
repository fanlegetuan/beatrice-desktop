/**
 * [INPUT]:  `coreThemes.ts` + `extraBuiltinThemes.ts`.
 * [OUTPUT]: Full 11-theme `BUILTIN_THEMES` / `BUILTIN_THEME_MAP` compatibility barrel (tests & offline tools only;
 *           eager app code imports `coreThemes.ts` and loads `extraBuiltinThemes.ts` lazily).
 * [POS]:    `src/theme/`.
 */
import {
  CORE_BUILTIN_THEMES,
  mergeCustomTheme,
  toNshTheme,
  type BeatriceColorKey,
  type BeatriceThemeDefinition,
  type BeatriceThemeTokens,
  type ThemeAppearance,
} from "./coreThemes";
import { EXTRA_BUILTIN_THEMES } from "./extraBuiltinThemes";

export {
  mergeCustomTheme,
  toNshTheme,
  type BeatriceColorKey,
  type BeatriceThemeDefinition,
  type BeatriceThemeTokens,
  type ThemeAppearance,
};

const ORDER: readonly string[] = ["default-dark","default-light","cindy-dark","cindy-light","atom-one-light","solarized-light","eclipse","one-dark-pro","github-dark","monokai-pro","material-ocean-hc"];
const byId = new Map<string, BeatriceThemeDefinition>([
  ...CORE_BUILTIN_THEMES.map((t) => [t.id, t] as const),
  ...EXTRA_BUILTIN_THEMES.map((t) => [t.id, t] as const),
]);

export const BUILTIN_THEMES: readonly BeatriceThemeDefinition[] = ORDER
  .map((id) => byId.get(id))
  .filter((t): t is BeatriceThemeDefinition => Boolean(t));

export const BUILTIN_THEME_MAP: Record<string, BeatriceThemeDefinition> = Object.fromEntries(
  BUILTIN_THEMES.map((item) => [item.id, item]),
);
