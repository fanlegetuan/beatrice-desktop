/**
 * [INPUT]:  A theme file the user picked: a VSCode colour theme, an Obsidian `theme.css`, or a copy saved here.
 * [OUTPUT]: The themes to keep and what the conversion could not carry over; or why the file cannot be used.
 *           Also the text of such a copy.
 * [POS]:    `src/theme/`. Upstream: `main/local-themes/importer.ts`, `themes/local-themes.ts`.
 */
import type { BeatriceThemeDefinition } from "./generated-themes";
import {
  convertObsidianTheme,
  convertVsCodeTheme,
  detectImportSource,
  themeFamilyId,
  UnsupportedThemePaletteError,
  type ConvertedTheme,
} from "./import";
import { themeOfLocal, type LocalTheme } from "./themeFamilies";

export const MAX_THEME_FILE_BYTES = 4 * 1024 * 1024;

export type ThemeFileProblem = "importUnsupported" | "importUsesInclude" | "importContrastUnsupported" | "importTooLarge";

export type ThemeFileResult =
  | { ok: true; themes: LocalTheme[]; skipped: number; unresolved: number; derived: number }
  | { ok: false; problem: ThemeFileProblem };

/** A saved copy names our own colours, which a VSCode theme never does. */
function readOwnCopy(text: string): ConvertedTheme | null {
  try {
    const parsed = JSON.parse(text) as Partial<ConvertedTheme> | null;
    if (!parsed || (parsed.type !== "light" && parsed.type !== "dark") || !parsed.colors || !("text-primary" in parsed.colors)) return null;
    return { name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name : "Theme", type: parsed.type, colors: parsed.colors };
  } catch {
    // Invalid local theme JSON; caller falls back to VSCode theme converter or rejects file.
    return null;
  }
}

export function readThemeFile(fileName: string, text: string): ThemeFileResult {
  const source = detectImportSource(fileName);
  if (!source) return { ok: false, problem: "importUnsupported" };
  const baseName = fileName.replace(/\.[^.]+$/, "");
  let themes: ConvertedTheme[];
  let report = { skipped: 0, unresolved: 0, derived: 0 };
  const own = source === "vscode" ? readOwnCopy(text) : null;
  if (own) {
    themes = [own];
  } else {
    try {
      const converted = source === "vscode" ? convertVsCodeTheme(text, baseName) : convertObsidianTheme(text, baseName);
      if (!converted) return { ok: false, problem: "importUnsupported" };
      if (converted.themes.length === 0) {
        return { ok: false, problem: converted.report.unresolved.some((item) => item.startsWith("include:")) ? "importUsesInclude" : "importUnsupported" };
      }
      themes = converted.themes;
      report = {
        skipped: converted.report.skippedProtected,
        unresolved: converted.report.unresolved.length,
        derived: converted.report.derivedRoles.length,
      };
    } catch (err) {
      if (err instanceof UnsupportedThemePaletteError) return { ok: false, problem: "importContrastUnsupported" };
      throw err;
    }
  }
  const family = `local-${themeFamilyId(themes[0]!.name)}`;
  const locals = themes.map(
    (theme): LocalTheme => ({ id: `${family}-${theme.type}`, name: theme.name.trim().slice(0, 100), type: theme.type, family, colors: theme.colors }),
  );
  try {
    locals.forEach(themeOfLocal);
  } catch {
    return { ok: false, problem: "importUnsupported" };
  }
  return { ok: true, themes: locals, ...report };
}

export function copyOfTheme(theme: BeatriceThemeDefinition): { fileName: string; text: string } {
  const id = `${theme.id}-copy`;
  return { fileName: `${id}.json`, text: JSON.stringify({ id, name: `${theme.name} Copy`, type: theme.type, colors: theme.colors }, null, 2) };
}
