/**
 * [INPUT]:  The folders on this computer where Claude Code and Codex keep their skills and plugins.
 * [OUTPUT]: `listMachineSkills`, `listMachinePlugins`: what is in them, the first of each name; `machineFolder`: reads the files of one.
 * [POS]:    `src/state/`. Upstream: `main/awb/packageAdd.ts` (`listLocalSkills`, `listLocalPlugins`). `fs/promises` may only read what the
 *           user picked, so the native side reads here. In a browser there are none.
 */
import { platform } from "nsh";
import { HostTools } from "beatrice-native";
import type { AgentEngine } from "../transport/types";
import { LARGEST_FILE, filesInFolder, type FolderFs } from "../utils/folderPicker";
import type { ReadFolder } from "../utils/folderZip";
import { parseSkillFrontmatter } from "./models/skillTreeModel";

export interface MachinePackage {
  name: string;
  description: string;
  path: string;
  /** Where it was found, for the user. */
  source: string;
}

const HOLDER = "machine-packages";
/** No list of plugins and no SKILL.md is larger. */
const MOST_TEXT = 4 * 1024 * 1024;
const separator = platform.os === "windows" ? "\\" : "/";
const under = (folder: string, ...parts: string[]): string => [folder.replace(/[\\/]+$/, ""), ...parts].join(separator);
const inHome = (...parts: string[]): string | null => HostTools.expandPath(under("~", ...parts));
const codexHome = (): string | null => HostTools.expandPath("%CODEX_HOME%") || inHome(".codex");

interface HostEntry {
  name: string;
  type: "dir" | "file" | "link";
  size: number;
}

/** `null` when it cannot be read: most often there is no such folder. */
async function entriesOf(path: string): Promise<HostEntry[] | null> {
  const answer = JSON.parse(await HostTools.callJson(HOLDER, "host_list", JSON.stringify({ path }))) as { ok: boolean; entries?: HostEntry[] };
  return answer.ok ? (answer.entries ?? []) : null;
}

/** `null` when there is no such file. */
async function textOf(path: string): Promise<string | null> {
  try {
    return new TextDecoder().decode(await HostTools.readBytes(path, MOST_TEXT));
  } catch {
    // Package file may not exist or be unreadable on this machine.
    return null;
  }
}

function objectOf(text: string | null): Record<string, unknown> {
  try {
    const value = JSON.parse(text ?? "") as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    // Missing or malformed package JSON falls back to empty metadata.
    return {};
  }
}

const foldersIn = async (path: string): Promise<string[]> =>
  ((await entriesOf(path)) ?? []).filter((entry) => entry.type === "dir" && !entry.name.startsWith(".")).map((entry) => under(path, entry.name));

const nameOfPath = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

/** The first of each name. */
async function gather(look: (add: (found: MachinePackage) => void) => Promise<void>): Promise<MachinePackage[]> {
  if (platform.os === "web") return [];
  const found = new Map<string, MachinePackage>();
  try {
    await look((one) => {
      if (one.name && !found.has(one.name)) found.set(one.name, one);
    });
  } finally {
    HostTools.close(HOLDER);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const listMachineSkills = (): Promise<MachinePackage[]> =>
  gather(async (add) => {
    const codex = codexHome();
    const roots: ReadonlyArray<[place: string | null, source: string]> = [
      [inHome(".claude", "skills"), "~/.claude/skills"],
      [codex && under(codex, "skills"), "Codex skills"],
      [inHome(".agents", "skills"), "~/.agents/skills"],
    ];
    for (const [root, source] of roots) {
      if (!root) continue;
      for (const path of await foldersIn(root)) {
        const text = (await textOf(under(path, "SKILL.md"))) ?? (await textOf(under(path, "skill.md")));
        if (text === null) continue;
        const { name, description } = parseSkillFrontmatter(text);
        add({ name: name || nameOfPath(path), description: description ?? "", path, source });
      }
    }
  });

/** Claude Code writes down where it put them; Codex has them by marketplace, name and version. */
async function pluginFolders(engine: AgentEngine): Promise<Array<[path: string, source: string]>> {
  if (engine !== "codex") {
    const list = inHome(".claude", "plugins", "installed_plugins.json");
    const plugins = objectOf(list && (await textOf(list))).plugins;
    if (!plugins || typeof plugins !== "object") return [];
    return Object.entries(plugins).flatMap(([key, installs]) =>
      (Array.isArray(installs) ? (installs as Array<{ installPath?: unknown }>) : []).flatMap(({ installPath }): Array<[string, string]> =>
        typeof installPath === "string" && installPath ? [[installPath, key.split("@")[1] ?? "Claude Code"]] : [],
      ),
    );
  }
  const codex = codexHome();
  const all: Array<[string, string]> = [];
  for (const market of codex ? await foldersIn(under(codex, "plugins", "cache")) : [])
    for (const plugin of await foldersIn(market)) for (const version of await foldersIn(plugin)) all.push([version, nameOfPath(market)]);
  return all;
}

export const listMachinePlugins = (engine: AgentEngine): Promise<MachinePackage[]> =>
  gather(async (add) => {
    for (const [path, source] of await pluginFolders(engine)) {
      const { name, description } = objectOf(await textOf(under(path, engine === "codex" ? ".codex-plugin" : ".claude-plugin", "plugin.json")));
      if (typeof name === "string") add({ name: name.trim(), description: typeof description === "string" ? description.trim() : "", path, source });
    }
  });

/** Reads the files of a folder that was found; nothing is kept on the native side. */
export function machineFolder(path: string): ReadFolder {
  // The list of a folder says what each of its entries is; `filesInFolder` asks again for each.
  const known = new Map<string, HostEntry>();
  const fs: FolderFs = {
    readdir: async (folder) => {
      const entries = await entriesOf(folder);
      if (!entries) throw new Error(folder);
      return entries.map((entry) => {
        known.set(under(folder, entry.name), entry);
        return { name: entry.name, isDirectory: () => entry.type === "dir" };
      });
    },
    stat: (file) => {
      const entry = known.get(file);
      return Promise.resolve({ size: entry?.size ?? 0, isFile: () => entry?.type === "file" });
    },
    readFile: (file) => HostTools.readBytes(file, LARGEST_FILE),
  };
  return (limit, rules) => filesInFolder(path, limit, fs, rules).finally(() => HostTools.close(HOLDER));
}
