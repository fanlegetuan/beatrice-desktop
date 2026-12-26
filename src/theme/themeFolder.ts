/**
 * [INPUT]:  The folder with theme files in the user's home, the one the Electron client uses.
 * [OUTPUT]: `themesOfFiles`, `freeThemeId`, `bareThemeId`; `readThemeFolder`, `writeThemeFile`, `openThemeFolder`. In a browser there is
 *           no such folder (`hasThemeFolder`).
 * [POS]:    `src/theme/`. Upstream: `main/local-themes/{loader,writer,importer}.ts`, `themes/families.ts`. Pictures a file
 *           names in place of the app's own (`brand`) are not shown.
 */
import { platform } from "nsh";
import { HostTools } from "beatrice-native";
import { MAX_THEME_FILE_BYTES } from "./localThemeFile";
import { themeOfLocal, type LocalTheme } from "./themeFamilies";
import { messageOf } from "../utils/errors";

const HOLDER = "theme-folder";
const SUFFIX = "-local";
const separator = platform.os === "windows" ? "\\" : "/";
let place = ["~", ".cindy", "themes"].join(separator);

export const hasThemeFolder = (): boolean => platform.os !== "web" && Boolean(HostTools.expandPath(place));

export interface ThemeFileText {
  name: string;
  text: string;
}

function themeOfFile({ name: file, text }: ThemeFileText): LocalTheme {
  const { id, name, type, family, colors } = JSON.parse(text) as Partial<Record<"id" | "name" | "type" | "family", unknown>> & { colors?: unknown };
  if (typeof id !== "string" || !id.trim()) throw new Error("Invalid 'id': expected non-empty string.");
  if (typeof name !== "string" || !name.trim()) throw new Error("Invalid 'name': expected non-empty string.");
  if (type !== "light" && type !== "dark") throw new Error("Invalid 'type': expected 'light' or 'dark'.");
  if (!colors || typeof colors !== "object" || Array.isArray(colors)) throw new Error("Invalid 'colors': expected object.");
  const wrong = Object.entries(colors).find(([, value]) => typeof value !== "string");
  if (wrong) throw new Error(`Invalid color '${wrong[0]}': expected string value.`);
  // Two files that name the same family are its light and its dark; any other file is a theme of its own.
  const group = typeof family === "string" && family.trim() ? family.trim() : id;
  const theme: LocalTheme = { id: `${id}${SUFFIX}`, name, type, family: `${group}${SUFFIX}`, colors: colors as Record<string, string>, file };
  themeOfLocal(theme);
  return theme;
}

/** One that cannot be read does not keep the others from being used. */
export function themesOfFiles(files: readonly ThemeFileText[]): { themes: LocalTheme[]; problems: string[] } {
  const themes = new Map<string, LocalTheme>();
  const problems: string[] = [];
  for (const file of files) {
    try {
      const theme = themeOfFile(file);
      if (themes.has(theme.id)) problems.push(`${file.name}: there is already a theme '${theme.id}'`);
      else themes.set(theme.id, theme);
    } catch (err) {
      problems.push(`${file.name}: ${messageOf(err)}`);
    }
  }
  return { themes: [...themes.values()], problems };
}

/** Without what tells it from the built-in ones. */
export const bareThemeId = (id: string): string => (id.endsWith(SUFFIX) ? id.slice(0, -SUFFIX.length) : id);

/** `ocean`, or `ocean-2` when that is taken by a file, a theme or a family. */
export function freeThemeId(wanted: string, themes: readonly LocalTheme[], files: readonly string[]): string {
  const base = wanted.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "theme";
  const taken = new Set(
    [...files.map((file) => file.replace(/\.json$/i, "")), ...themes.flatMap((theme) => [bareThemeId(theme.id), bareThemeId(theme.family)])].flatMap((id) => [
      id.toLowerCase(),
      id.toLowerCase().replace(/-(light|dark)$/, ""),
    ]),
  );
  for (let count = 1; ; count += 1) {
    const id = count === 1 ? base : `${base}-${count}`;
    if (!taken.has(id.toLowerCase())) return id;
  }
}

async function filesOf(folder: string): Promise<string[]> {
  const answer = JSON.parse(await HostTools.callJson(HOLDER, "host_list", JSON.stringify({ path: folder }))) as { ok: boolean; entries?: { name: string; type: string }[] };
  const files = (answer.entries ?? []).filter((entry) => entry.type === "file" && /\.json$/i.test(entry.name));
  return files.map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
}

export async function readThemeFolder(): Promise<{ themes: LocalTheme[]; problems: string[]; files: string[] }> {
  const folder = HostTools.expandPath(place);
  if (!folder) return { themes: [], problems: [], files: [] };
  const files = await filesOf(folder);
  const texts: ThemeFileText[] = [];
  const unread: string[] = [];
  for (const name of files) {
    try {
      texts.push({ name, text: new TextDecoder().decode(await HostTools.readBytes(`${folder}${separator}${name}`, MAX_THEME_FILE_BYTES)) });
    } catch (err) {
      unread.push(`${name}: ${messageOf(err)}`);
    }
  }
  const { themes, problems } = themesOfFiles(texts);
  return { themes, problems: [...unread, ...problems], files };
}

export interface ThemeToWrite {
  id: string;
  name: string;
  type: "light" | "dark";
  family?: string;
  colors: Record<string, string>;
}

/** The name of the file. */
export async function writeThemeFile(theme: ThemeToWrite): Promise<string> {
  const folder = HostTools.expandPath(place);
  if (!folder) throw new Error("there is no folder for themes");
  const file = `${theme.id}.json`;
  await HostTools.writeBytes(HOLDER, `${folder}${separator}${file}`, new TextEncoder().encode(`${JSON.stringify(theme, null, 2)}\n`));
  return file;
}

export function openThemeFolder(): void {
  HostTools.openFolder(place);
}
