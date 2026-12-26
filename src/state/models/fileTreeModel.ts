/**
 * Pure model of the project tree beside the file browser (upstream `features/cc-agent/workdir-browse`:
 * `lib/treeRows.ts`, `lib/filterFiles.ts`, `lib/gitDecorations.ts`, `search/SearchResults.tsx`).
 */
import type { ReviewEvidenceResult, WorkspaceFsEntry, WorkspaceGrepMatch } from "../../transport/types";

/** Row height with the gap below it, and how much deeper each level starts. */
export const TREE_ROW_HEIGHT = 28;
export const TREE_INDENT = 16;
export const FILTER_RESULT_LIMIT = 200;

/** Files an operating system leaves behind; nobody looks for them. */
const META_FILES: ReadonlySet<string> = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

export type TreeEntries = Readonly<Record<string, readonly WorkspaceFsEntry[]>>;

export interface FileTreeRow {
  entry: WorkspaceFsEntry;
  depth: number;
  expanded: boolean;
}

export function parentDir(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The file a link in a file of `dir` leads to, "" for none; `null` for an address outside the folder. */
export function linkedPath(url: string, dir: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  const target = decodeURI(url.replace(/[#?].*$/, ""));
  if (!target) return "";
  const parts: string[] = [];
  for (const part of (target.startsWith("/") ? target : `${dir}/${target}`).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The folders above a path, outermost first: `a/b/c.ts` → `a`, `a/b`. */
export function ancestorDirs(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** Folders first, then by name without regard to case, as the original's tree and file managers do. */
export function sortTreeEntries(entries: readonly WorkspaceFsEntry[]): WorkspaceFsEntry[] {
  return entries
    .filter((e) => !META_FILES.has(e.name))
    .sort(
      (a, b) =>
        Number(b.type === "dir") - Number(a.type === "dir") ||
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
        a.name.localeCompare(b.name),
    );
}

export function flattenTree(
  entries: TreeEntries,
  expanded: ReadonlySet<string>,
  /** Only these files, and the folders that lead to them. */
  only?: ReadonlyMap<string, GitMark>,
): FileTreeRow[] {
  const folders = only ? new Set([...only.keys()].flatMap(ancestorDirs)) : null;
  const rows: FileTreeRow[] = [];
  const visit = (dir: string, depth: number): void => {
    for (const entry of sortTreeEntries(entries[dir] ?? [])) {
      const isDir = entry.type === "dir";
      if (only && folders && !(isDir ? folders.has(entry.path) : only.has(entry.path))) continue;
      const open = isDir && expanded.has(entry.path);
      rows.push({ entry, depth, expanded: open });
      if (open) visit(entry.path, depth + 1);
    }
  };
  visit("", 0);
  return rows;
}

/** Hits in the name come before hits in the folders above it. */
export function filterFilePaths(query: string, files: readonly string[], limit = FILTER_RESULT_LIMIT): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byName: string[] = [];
  const byPath: string[] = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    if (!lower.includes(q)) continue;
    (baseName(lower).includes(q) ? byName : byPath).push(file);
    if (byName.length + byPath.length >= limit) break;
  }
  return [...byName, ...byPath];
}

export type GitMark = "M" | "A" | "U" | "D" | "R";

/** One letter per changed file, from the same Git status the review tab reads. */
export function gitMarks(evidence: ReviewEvidenceResult): Map<string, GitMark> {
  const marks = new Map<string, GitMark>();
  const letters: Record<string, GitMark> = { added: "A", deleted: "D", renamed: "R", untracked: "U" };
  for (const path of [...evidence.stagedFiles, ...evidence.unstagedFiles]) marks.set(path, "M");
  for (const entry of [...(evidence.stagedDiffEntries ?? []), ...(evidence.unstagedDiffEntries ?? [])]) {
    marks.set(entry.path, letters[entry.status] ?? "M");
  }
  for (const path of evidence.untrackedFiles) marks.set(path, "U");
  return marks;
}

export interface GrepFileGroup {
  path: string;
  matches: WorkspaceGrepMatch[];
}

export function groupMatchesByFile(matches: readonly WorkspaceGrepMatch[]): GrepFileGroup[] {
  const groups = new Map<string, GrepFileGroup>();
  for (const match of matches) {
    const group = groups.get(match.path) ?? { path: match.path, matches: [] };
    group.matches.push(match);
    groups.set(match.path, group);
  }
  return [...groups.values()];
}
