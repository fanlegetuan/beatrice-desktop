/**
 * [INPUT]:  The files of the theme folder.
 * [OUTPUT]: `refreshThemeFolder` (at start and on demand), `keepThemesInFolder`, `copyThemeToFolder`.
 * [POS]:    `src/state/`. What was read is kept with the other preferences, so that the next start shows the chosen theme
 *           at once.
 */
import type { BeatriceThemeDefinition } from "../theme/generated-themes";
import type { LocalTheme } from "../theme/themeFamilies";
import { bareThemeId, freeThemeId, hasThemeFolder, readThemeFolder, writeThemeFile } from "../theme/themeFolder";
import { localThemes } from "../theme/themeStore";
import { applyUiPreference, loadPreference, savePreference } from "./app/coreSignals";
import { recordClientLog } from "./diagnosticsStore";

/** What is wrong with files that cannot be used. */
export async function refreshThemeFolder(): Promise<string[]> {
  if (!hasThemeFolder()) return [];
  const { themes, problems } = await readThemeFolder();
  for (const problem of problems) recordClientLog("warn", "themes", problem);
  const before = JSON.stringify(localThemes());
  const after = [...localThemes().filter((theme) => !theme.file), ...themes];
  const afterJson = JSON.stringify(after);
  if (afterJson !== before) {
    localThemes.set(after);
    savePreference("localThemes", afterJson);
    // The chosen one may be new, changed or gone.
    const choice = loadPreference("themeChoice");
    if (choice) applyUiPreference("themeChoice", choice);
  }
  return problems;
}

/** Those of one file; one for light and one for dark stay together. */
export async function keepThemesInFolder(themes: readonly LocalTheme[]): Promise<void> {
  const { files } = await readThemeFolder();
  const id = freeThemeId(themes[0]!.family.replace(/^local-/, ""), localThemes(), files);
  for (const { name, type, colors } of themes) {
    await writeThemeFile(themes.length > 1 ? { id: `${id}-${type}`, name, type, family: id, colors } : { id, name, type, colors });
  }
  await refreshThemeFolder();
}

/** The name of the new file. */
export async function copyThemeToFolder(theme: BeatriceThemeDefinition): Promise<string> {
  const { files } = await readThemeFolder();
  const id = freeThemeId(`${bareThemeId(theme.id)}-copy`, localThemes(), files);
  const file = await writeThemeFile({ id, name: `${theme.name} Copy`, type: theme.type, colors: theme.colors });
  await refreshThemeFolder();
  return file;
}
