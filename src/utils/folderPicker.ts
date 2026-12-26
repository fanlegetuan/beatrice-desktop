/**
 * [INPUT]:  The folder the user picks in the dialog of the system.
 * [OUTPUT]: `pickFolderFiles`: the files in it and below, each with its path from the folder's own name (`"skills/review/SKILL.md"`), read when
 *           asked for; `[]` when the user cancels. `setFolderPickerForTesting`: headless tests have no such dialog.
 *           `pickFolders`: several folders at once, whose files are read later, one folder after the other.
 * [POS]:    `src/utils/`, a leaf. NSH 0.11 picks a path only (`FileDialog.openFolder`); `Picker.pickFolder` gave the files up to 0.10.
 */
import { appInfo, host } from "nsh";
import { readFile, readdir, stat } from "fs/promises";
import { FileDialog } from "nsh/desktop";
import { tr } from "../i18n";
import { ignoreRules, type IgnoreRules } from "./gitIgnore";

export interface FolderFsEntry {
  name: string;
  isDirectory(): boolean;
}

export interface FolderFs {
  readdir(path: string, opts: { withFileTypes: true }): Promise<readonly FolderFsEntry[]>;
  stat(path: string): Promise<{ size: number; isFile(): boolean }>;
  readFile(path: string): Promise<Uint8Array>;
}

const defaultFolderFs: FolderFs = {
  readdir: (path, opts) => readdir(path, opts) as Promise<readonly FolderFsEntry[]>,
  stat: (path) => stat(path),
  readFile: (path) => readFile(path),
};

/** `fs/promises` reads no larger file. */
export const LARGEST_FILE = 64 * 1024 * 1024;
const MOST_FILES = 100;
/** Nobody wants them along; a folder with either has far more files than may be picked. */
const LEFT_OUT = new Set([".git", "node_modules"]);

/** What stays behind besides what always does; `skipped` gets the folders, for the user. */
export interface FolderRules {
  leaveOut: ReadonlySet<string>;
  /** Names of folders that mostly hold what was built. In a repository they stay behind only if git ignores them, elsewhere always. */
  built?: ReadonlySet<string>;
  skipped: string[];
}

export interface FolderFile {
  name: string;
  relativePath: string;
  type: string;
  size: number;
  status: "read" | "tooLarge";
  /** `null` for one that is too large. */
  file: { arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> } | null;
}

let forTesting: (() => Promise<readonly FolderFile[]>) | null = null;
export const isFolderPickerForTesting = (): boolean => forTesting !== null;

/** `files`: what the user picks from now on, with paths as `relativePath` has them; `null`: the dialog again. */
export function setFolderPickerForTesting(files: ReadonlyArray<{ relativePath: string; data: Uint8Array; type?: string }> | null): void {
  forTesting = files && (() => Promise.resolve(files.map(({ relativePath, data, type }) => fileAt(relativePath, data.byteLength, () => Promise.resolve(data), type))));
}

if (typeof host?.on === "function" && typeof appInfo === "function" && appInfo().development) {
  host.on<Array<{ relativePath: string; data: number[] | Uint8Array; type?: string }> | null>(
    "test:setFolderPicker",
    (files) => {
      setFolderPickerForTesting(
        files
          ? files.map((f) => ({
              relativePath: f.relativePath,
              data: f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data),
              type: f.type,
            }))
          : null,
      );
    },
  );
}

export function fileAt(relativePath: string, size: number, read: () => Promise<Uint8Array>, type = ""): FolderFile {
  const tooLarge = size > LARGEST_FILE;
  return {
    name: relativePath.slice(relativePath.lastIndexOf("/") + 1),
    relativePath,
    type,
    size,
    status: tooLarge ? "tooLarge" : "read",
    file: tooLarge ? null : { arrayBuffer: async () => new Uint8Array(await read()).buffer, text: async () => new TextDecoder().decode(await read()) },
  };
}

/** The names of those that cannot go along, for the user; empty if there are none. */
export const namesTooLarge = (files: readonly FolderFile[]): string => files.filter((file) => file.status === "tooLarge").map((file) => file.name).join(", ");

/** A `.gitignore` and the folder it is in. */
interface IgnoreLayer {
  below: string;
  says: IgnoreRules;
}

/** The deeper file has the last word. */
function isIgnored(folder: string, layers: readonly IgnoreLayer[]): boolean {
  let ignored = false;
  for (const { below, says } of layers) {
    const word = says(below ? folder.slice(below.length + 1) : folder);
    if (word) ignored = word === "ignored";
  }
  return ignored;
}

/** The files below `folder`. A `RangeError` for more than `limit`: nobody gets a part of a folder. */
export async function filesInFolder(folder: string, limit = MOST_FILES, fs: FolderFs = defaultFolderFs, rules?: FolderRules): Promise<FolderFile[]> {
  const separator = folder.includes("\\") ? "\\" : "/";
  const name = folder.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)?.replace(/:$/, "") || "folder";
  const found: FolderFile[] = [];
  const under = (path: string, name: string): string => `${path.replace(/[\\/]+$/, "")}${separator}${name}`;
  /** Without the name of the folder itself. */
  const inside = (relative: string): string => relative.split("/").slice(1).join("/");
  const ignoreFile = async (at: string, relative: string): Promise<IgnoreLayer[]> => {
    const bytes = await fs.readFile(at).catch(() => {
      // Optional .gitignore file is absent in most directories.
      return null;
    });
    return bytes ? [{ below: inside(relative), says: ignoreRules(new TextDecoder().decode(bytes)) }] : [];
  };
  const walk = async (path: string, relative: string, above: readonly IgnoreLayer[] | null): Promise<void> => {
    const entries = await fs.readdir(path, { withFileTypes: true });
    let layers = above;
    if (rules?.built && relative === name && entries.some((entry) => entry.name === ".git")) layers = await ignoreFile(under(path, `.git${separator}info${separator}exclude`), relative);
    if (layers && entries.some((entry) => entry.name === ".gitignore")) layers = [...layers, ...(await ignoreFile(under(path, ".gitignore"), relative))];
    for (const entry of entries) {
      const own = `${relative}/${entry.name}`;
      const built = entry.isDirectory() && rules?.built?.has(entry.name) && (!layers || isIgnored(inside(own), layers));
      if (LEFT_OUT.has(entry.name) || rules?.leaveOut.has(entry.name) || built) {
        if (entry.isDirectory()) rules?.skipped.push(inside(own));
        continue;
      }
      const at = under(path, entry.name);
      if (entry.isDirectory()) {
        await walk(at, own, layers);
        continue;
      }
      // A link to a folder is no file, and may lead back here.
      const about = await fs.stat(at);
      if (!about.isFile()) continue;
      if (found.length >= limit) throw new RangeError(tr("importWs.openFolderLimitErr"));
      found.push(fileAt(own, about.size, () => fs.readFile(at)));
    }
  };
  await walk(folder, name, null);
  return found;
}

export async function pickFolderFiles(): Promise<readonly FolderFile[]> {
  if (forTesting) return forTesting();
  const folder = await FileDialog.openFolder();
  return folder === null ? [] : filesInFolder(folder);
}

export interface PickedFolder {
  /** Its place on this computer. */
  key: string;
  name: string;
  files: (limit: number, rules: FolderRules) => Promise<readonly FolderFile[]>;
}

export async function pickFolders(): Promise<PickedFolder[]> {
  if (forTesting) {
    const all = await forTesting();
    const root = (file: FolderFile): string => file.relativePath.split("/")[0]!;
    return [...new Set(all.map(root))].map((name) => ({ key: name, name, files: () => Promise.resolve(all.filter((file) => root(file) === name)) }));
  }
  const paths = await FileDialog.openFolders();
  return [...new Set(paths)].map((path) => ({
    key: path,
    name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path,
    files: (limit, rules) => filesInFolder(path, limit, defaultFolderFs, rules),
  }));
}
