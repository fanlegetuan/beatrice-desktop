/**
 * Pure logic model for M3 Batch 4a-2:
 *   - FolderPickerPopover (upstream `components/new-chat/FolderPickerPopover.tsx`)
 *   - AddRemoteProjectDialog (upstream `AddRemoteProjectDialog.tsx`, `remoteBrowseAdapters.ts`, `remoteExistingProjects.ts`)
 *   - ExtraDirsButton & AtMentionPanel (upstream `ExtraDirsButton.tsx`, `AtMentionPanel.tsx`)
 *   - SlashCommandPalette (upstream `SlashCommandPalette.tsx`)
 *
 * Strictly enforces AWB product-mode rules (ADR-0039):
 *   - Zero device-link targets, zero `~/.ssh` reads, zero Pi engine options/messages.
 */
import { getAgentBuiltinCommandNames, getDesktopCommandNames } from "./appCommands";
import { parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import type {
  AgentEngine,
  AwbPluginItem,
  AwbSkillItem,
  SoloSessionItem,
  SoloWorkspaceItem,
  WorkspaceFsEntry,
} from "../../transport/types";

// ── FolderPickerPopover (upstream FolderPickerPopover.tsx:78-97) ──

/** Upstream `FolderPickerPopover.tsx:78`: show search pill when >= 5 project rows exist. */
export const PROJECT_SEARCH_MIN_COUNT = 5;

/** Upstream `FolderPickerPopover.tsx:84`: 4.5 rows × 56px = 252px so row 5 peeks to cue scroll. */
export const PROJECT_LIST_MAX_HEIGHT = 252;

export interface FolderPickerOption {
  key: string;
  workspaceId: string;
  path: string;
  name: string;
  description?: string;
  awbWorkspace: boolean;
  sshProject: boolean;
  missing?: boolean;
}

/** Upstream `lib/awbProjectDelete.ts`: `awb://default` is the built-in dialogue workspace and cannot be deleted. */
export function isAwbWorkspaceDeletable(rootUri: string): boolean {
  if (!rootUri.startsWith("awb://")) return false;
  const slug = rootUri.slice("awb://".length).replace(/^\/+|\/+$/g, "");
  return slug.length > 0 && slug !== "default";
}

/** Projects workspaces into FolderPickerOption rows (excludes `awb://default` dialogue slot). */
export function buildFolderPickerOptions(
  workspaces: readonly SoloWorkspaceItem[],
): FolderPickerOption[] {
  const out: FolderPickerOption[] = [];
  for (const ws of workspaces) {
    if (ws.rootUri === "awb://default") continue;
    const ssh = parseSshProjectWorkingDir(ws.rootUri);
    if (ssh) {
      const baseName = ssh.dir.replace(/\/+$/, "").split("/").filter(Boolean).pop() || ssh.dir;
      out.push({
        key: `ssh:${ws.id}`,
        workspaceId: ws.id,
        path: ws.rootUri,
        name: baseName,
        description: `${ssh.host}:${ssh.dir}`,
        awbWorkspace: false,
        sshProject: true,
      });
    } else {
      out.push({
        key: `awb:${ws.id}`,
        workspaceId: ws.id,
        path: ws.rootUri,
        name: ws.name,
        description: ws.rootUri,
        awbWorkspace: true,
        sshProject: false,
      });
    }
  }
  return out;
}

/** Upstream `FolderPickerPopover.tsx:86-97`: case-insensitive match across name, description, and path. */
export function filterFolderPickerOptions(
  options: readonly FolderPickerOption[],
  query: string,
): FolderPickerOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...options];
  return options.filter((opt) =>
    [opt.name, opt.description, opt.path].some((field) => field?.toLowerCase().includes(needle)),
  );
}

// ── AddRemoteProjectDialog (upstream remoteBrowseAdapters.ts & remoteExistingProjects.ts) ──

/** Upstream `remoteBrowseAdapters.ts:16-19`: joins POSIX directory base + child cleanly. */
export function posixJoin(base: string, child: string): string {
  const b = base.replace(/\/+$/, "");
  const c = child.replace(/^\/+/, "");
  if (!c) return b || "/";
  return b === "" ? `/${c}` : `${b}/${c}`;
}

/** Upstream `remoteBrowseAdapters.ts:22-28`: computes POSIX parent or null at root `/`. */
export function posixParent(p: string): string | null {
  const trimmed = p.trim();
  if (!trimmed || trimmed === "/" || trimmed === "~" || trimmed === "~/") return null;
  const clean = trimmed.replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  if (idx <= 0) return "/";
  return clean.slice(0, idx);
}

export interface ExistingSshProject {
  path: string;
  name: string;
}

/** Disambiguates duplicate folder basenames using trailing parent segments (upstream `projectGrouping.extractDisplayName`). */
export function disambiguatePosixNames(paths: readonly string[]): ExistingSshProject[] {
  const normalized = paths.map((p) => p.replace(/\\/g, "/").replace(/\/+$/, "") || "/");
  const segments = normalized.map((p) => p.split("/").filter(Boolean));
  const baseCounts = new Map<string, number>();
  for (const parts of segments) {
    const base = parts[parts.length - 1] ?? "/";
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }
  return paths.map((orig, idx) => {
    const parts = segments[idx];
    const base = parts[parts.length - 1] ?? "/";
    if ((baseCounts.get(base) ?? 0) <= 1 || parts.length <= 1) {
      return { path: orig, name: base };
    }
    const parent = parts[parts.length - 2];
    return { path: orig, name: `${parent}/${base}` };
  });
}

/** Derives unique existing SSH project directories on `hostId` from current workspaces & sessions. */
export function deriveSshExistingProjects(
  workspaces: readonly SoloWorkspaceItem[],
  sessions: readonly SoloSessionItem[],
  hostId: string,
): ExistingSshProject[] {
  if (!hostId) return [];
  const seen = new Set<string>();
  const dirs: string[] = [];
  const wsById = new Map(workspaces.map((w) => [w.id, w]));

  const pushUri = (uri: string | undefined) => {
    if (!uri) return;
    const parsed = parseSshProjectWorkingDir(uri);
    if (!parsed || parsed.host !== hostId) return;
    const dir = parsed.dir.trim();
    if (!dir || seen.has(dir)) return;
    seen.add(dir);
    dirs.push(dir);
  };

  for (const s of sessions) {
    pushUri(wsById.get(s.workspaceId)?.rootUri);
  }
  for (const w of workspaces) {
    pushUri(w.rootUri);
  }
  return disambiguatePosixNames(dirs);
}

// ── ExtraDirsButton & AtMentionPanel (upstream ExtraDirsButton.tsx & AtMentionPanel.tsx) ──

/** Upstream `extraDirsActions.ts:16`: maximum read-only reference directories per workspace. */
import { MAX_EXTRA_DIRS, appendReferenceDirsToSystemPrompt } from "../m3Store";
export { MAX_EXTRA_DIRS, appendReferenceDirsToSystemPrompt };

export function extraDirBasename(path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!clean) return "/";
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

/** Normalizes `ssh://<host>/abs`, `awb://<ws>[/rel]`, or plain POSIX paths for ancestor comparisons. */
function normalizeComparableWorkdirPath(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const ssh = parseSshProjectWorkingDir(trimmed);
  if (ssh) return ssh.dir.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  if (trimmed.startsWith("awb://")) {
    const rest = trimmed.slice("awb://".length).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    return rest ? `/${rest}` : "/";
  }
  const posix = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
  return posix || "/";
}

export type ExtraDirRelation = "strict-ancestor" | "same-or-descendant" | "disjoint";

/**
 * Classifies `candidate` relative to `workingDir` (stripping `ssh://` / `awb://` URI prefixes first):
 *   - `"same-or-descendant"`: already visible inside the active workspace -> silently skip adding.
 *   - `"strict-ancestor"`: widens agent visibility above cwd -> requires user confirmation.
 *   - `"disjoint"`: safe sibling/external reference directory -> add directly.
 */
export function classifyExtraDirRelation(candidate: string, workingDir: string): ExtraDirRelation {
  const c = normalizeComparableWorkdirPath(candidate);
  const w = normalizeComparableWorkdirPath(workingDir);
  if (!c || !w) return "disjoint";
  if (c === w) return "same-or-descendant";
  if (w === "/" ? c.startsWith("/") : c.startsWith(`${w}/`)) return "same-or-descendant";
  if (c === "/" ? w.startsWith("/") : w.startsWith(`${c}/`)) return "strict-ancestor";
  return "disjoint";
}

export type AtMentionEntry =
  | {
      kind: "action";
      id: "add-files" | "add-ref-dir";
      labelKey: "extraDirs.addFiles" | "extraDirs.add";
      disabled?: boolean;
      disabledReason?: string;
    }
  | {
      kind: "plugin";
      id: string;
      name: string;
      enabled: boolean;
      disabled?: boolean;
      disabledReason?: string;
    }
  | {
      kind: "file";
      id: string;
      name: string;
      relPath: string;
      isDir: boolean;
    }
  | {
      kind: "session";
      id: string;
      sessionId: string;
      title: string;
    };

export interface AtMentionFilterResult {
  isEmptyRootQuery: boolean;
  addEntries: AtMentionEntry[];
  pluginEntries: AtMentionEntry[];
  addDirEntry: AtMentionEntry | null;
  searchEntries: AtMentionEntry[];
  flatNavigable: AtMentionEntry[];
  truncated: boolean;
}

export const AT_MENTION_MAX_RESULTS = 24;

export function buildAtMentionView(args: {
  query: string;
  embedded: boolean;
  files: readonly WorkspaceFsEntry[];
  plugins: readonly AwbPluginItem[];
  sessions: readonly SoloSessionItem[];
  activeSessionId?: string | null;
  referenceDirsCount: number;
  disabledPluginsLabel?: string;
  atLimitLabel?: string;
}): AtMentionFilterResult {
  const needle = args.query.trim().toLowerCase();
  const isEmptyRootQuery = needle.length === 0;

  const baseAddEntries: AtMentionEntry[] = [
    {
      kind: "action",
      id: "add-files",
      labelKey: "extraDirs.addFiles",
    },
  ];

  const pluginEntries: AtMentionEntry[] = args.plugins.map((p) => ({
    kind: "plugin",
    id: `plugin:${p.name}`,
    name: p.name,
    enabled: p.enabled,
    disabled: !p.enabled,
    disabledReason: !p.enabled ? args.disabledPluginsLabel : undefined,
  }));

  const atLimit = args.referenceDirsCount >= MAX_EXTRA_DIRS;
  const addDirEntry: AtMentionEntry | null = args.embedded
    ? {
        kind: "action",
        id: "add-ref-dir",
        labelKey: "extraDirs.add",
        disabled: atLimit,
        disabledReason: atLimit ? args.atLimitLabel : undefined,
      }
    : null;

  if (isEmptyRootQuery) {
    const topFiles: AtMentionEntry[] = args.embedded
      ? []
      : args.files.slice(0, 8).map((f) => ({
          kind: "file",
          id: `file:${f.path}`,
          name: f.name,
          relPath: f.path,
          isDir: f.type === "dir",
        }));
    const addEntries = [...baseAddEntries, ...topFiles];
    // Flat order strictly matches rendered section order: addEntries -> pluginEntries -> addDirEntry.
    const flatNavigable = [
      ...addEntries,
      ...pluginEntries,
      ...(addDirEntry ? [addDirEntry] : []),
    ];
    return {
      isEmptyRootQuery: true,
      addEntries,
      pluginEntries,
      addDirEntry,
      searchEntries: [],
      flatNavigable,
      truncated: false,
    };
  }

  const matchedFiles: AtMentionEntry[] = args.files
    .filter(
      (f) => f.path.toLowerCase().includes(needle) || f.name.toLowerCase().includes(needle),
    )
    .map((f) => ({
      kind: "file",
      id: `file:${f.path}`,
      name: f.name,
      relPath: f.path,
      isDir: f.type === "dir",
    }));

  const matchedSessions: AtMentionEntry[] = args.sessions
    .filter(
      (s) =>
        s.id !== args.activeSessionId &&
        !s.archived &&
        s.title.toLowerCase().includes(needle),
    )
    .slice(0, 6)
    .map((s) => ({
      kind: "session",
      id: `session:${s.id}`,
      sessionId: s.id,
      title: s.title,
    }));

  const matchedPlugins: AtMentionEntry[] = pluginEntries.filter((p) =>
    p.kind === "plugin" && p.name.toLowerCase().includes(needle),
  );

  const combined = [...matchedFiles, ...matchedSessions, ...matchedPlugins];
  const truncated = combined.length > AT_MENTION_MAX_RESULTS;
  const searchEntries = combined.slice(0, AT_MENTION_MAX_RESULTS);
  return {
    isEmptyRootQuery: false,
    addEntries: [],
    pluginEntries: [],
    addDirEntry: null,
    searchEntries,
    flatNavigable: searchEntries,
    truncated,
  };
}

export function isAtMentionEntryDisabled(entry: AtMentionEntry | undefined): boolean {
  if (!entry) return true;
  if (entry.kind === "action" || entry.kind === "plugin") return Boolean(entry.disabled);
  return false;
}

/** Circular ArrowUp/ArrowDown navigation skipping disabled rows (upstream `nextEnabledSuggestionIndex`). */
export function nextEnabledMentionIndex(
  entries: readonly AtMentionEntry[],
  currentIndex: number,
  delta: 1 | -1,
): number {
  const n = entries.length;
  if (n === 0) return -1;
  for (let step = 1; step <= n; step += 1) {
    const idx = (((currentIndex < 0 ? (delta > 0 ? -1 : 0) : currentIndex) + delta * step) % n + n) % n;
    if (!isAtMentionEntryDisabled(entries[idx])) return idx;
  }
  return -1;
}

// ── SlashCommandPalette (upstream SlashCommandPalette.tsx:50-130) ──

export type SlashCommandGroupId = "skills" | "plugins" | "app" | "agent";

export interface SlashCommandItem {
  name: string;
  kind: SlashCommandGroupId;
  description: string;
  scope?: "personal" | "project";
  insertText?: string;
}

export interface SlashCommandGroup {
  id: SlashCommandGroupId;
  items: Array<{ command: SlashCommandItem; index: number }>;
}

/** Upstream `SlashCommandPalette.tsx`: panel maxHeight 400px, width 320px, side card 280px. */
export const SLASH_PALETTE_WIDTH = 320;
export const SLASH_PALETTE_MAX_HEIGHT = 400;
export const SLASH_TOOLTIP_WIDTH = 280;

const SLASH_GROUP_ORDER: readonly SlashCommandGroupId[] = ["skills", "plugins", "app", "agent"];

/** All commands, by group; of two with one name the first is the one the agent runs. */
export function buildSlashCommandCatalog(args: {
  skills: readonly AwbSkillItem[];
  plugins: readonly AwbPluginItem[];
  describe: (name: string, kind?: "app" | "agent") => string;
  personalSkillFallback: string;
  engine?: AgentEngine;
  hasSession?: boolean;
  isSideChat?: boolean;
}): SlashCommandItem[] {
  const engine = args.engine ?? "claude-code";
  const hasSession = args.hasSession ?? true;
  const isSideChat = args.isSideChat ?? false;
  const skills: SlashCommandItem[] = args.skills
    .filter((s) => s.enabled)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({
      name: `/${s.name}`,
      kind: "skills",
      description: s.description?.trim() || args.personalSkillFallback,
      scope: s.scope === "project" ? "project" : "personal",
    }));
  // What a plugin is called is no command; an older server names only the plugins.
  const plugins: SlashCommandItem[] = args.plugins
    .filter((p) => p.enabled)
    .flatMap((p) => p.commands ?? [{ name: p.name, description: p.description }])
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((command) => ({
      name: `/${command.name}`,
      kind: "plugins",
      description: command.description?.trim() || command.name,
    }));
  const own = (names: readonly string[], kind: "app" | "agent"): SlashCommandItem[] =>
    names.map((name) => ({ name: `/${name}`, kind, description: args.describe(name, kind) }));
  const seen = new Set<string>();
  return [
    ...skills,
    ...plugins,
    ...own(getDesktopCommandNames({ engine, hasSession, isSideChat }), "app"),
    ...own(getAgentBuiltinCommandNames(engine), "agent"),
  ].filter((command) => {
    const key = command.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Filters commands by name (exact > prefix > substring, case-insensitive, matching upstream `filterSlashCommands`),
 * truncates to `limit` (default 25), and groups strictly in `skills -> plugins -> app -> agent` order.
 */
export function filterAndGroupSlashCommands(
  catalog: readonly SlashCommandItem[],
  query: string,
  limit = 25,
): { flat: SlashCommandItem[]; groups: SlashCommandGroup[] } {
  const needle = query.trim().replace(/^\/+/, "").toLowerCase();
  const filtered = needle
    ? catalog
        .map((command, index) => {
          const cmdName = command.name.replace(/^\/+/, "").toLowerCase();
          const rank =
            cmdName === needle ? 0 : cmdName.startsWith(needle) ? 1 : cmdName.includes(needle) ? 2 : -1;
          return { command, index, rank };
        })
        .filter((entry) => entry.rank >= 0)
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .slice(0, limit)
        .map((entry) => entry.command)
    : [...catalog];

  const buckets: Record<SlashCommandGroupId, SlashCommandItem[]> = {
    skills: [],
    plugins: [],
    app: [],
    agent: [],
  };
  for (const item of filtered) {
    buckets[item.kind].push(item);
  }

  const flat: SlashCommandItem[] = [];
  const groups: SlashCommandGroup[] = [];
  for (const id of SLASH_GROUP_ORDER) {
    const list = buckets[id];
    if (list.length === 0) continue;
    const entries = list.map((command) => {
      const index = flat.length;
      flat.push(command);
      return { command, index };
    });
    groups.push({ id, items: entries });
  }
  return { flat, groups };
}

export function nextSlashCommandIndex(
  currentIndex: number,
  delta: 1 | -1,
  total: number,
): number {
  if (total <= 0) return -1;
  const base = currentIndex < 0 ? (delta > 0 ? -1 : 0) : currentIndex;
  return (((base + delta) % total) + total) % total;
}
