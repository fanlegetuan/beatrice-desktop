/**
 * [INPUT]:  The node's review evidence, a list of changed files, a unified patch.
 * [OUTPUT]: The files the review panel lists, wherever they come from, and the tree and search over them.
 * [POS]:    `src/features/right-sidebar/review/`. Upstream: `plugins/review/{fileTree,gitApplyCommand}.ts`.
 */
import type { ReviewChangedFile } from "../../protocol/gitOutput";
import type { GitRange } from "../../transport/nodeM3/gitReviewApi";
import type { ReviewEvidenceResult } from "../../transport/types";
import {
  convertWireDiffEntriesToFileDiffs,
  filterWhitespaceOnlyDiffs,
  parseUnifiedPatchToFileDiffs,
  type DiffChangeKind,
  type DiffFileKind,
  type ReviewFileDiff,
} from "./reviewDiffModel";

export interface ReviewFile {
  /** Stays the same across refreshes, so an opened file stays open. */
  key: string;
  source: "unstaged" | "staged" | "commit" | "branch";
  path: string;
  oldPath: string | null;
  status: DiffChangeKind;
  kind: DiffFileKind;
  additions: number;
  deletions: number;
  /** The patch, where the list came with it; otherwise it is read when the file is opened. */
  diff: ReviewFileDiff | null;
  range?: GitRange;
}

/** Beyond these a single file is not drawn, as upstream. */
const MAX_LINES = 15_000;
const MAX_PATCH_CHARS = 3 * 1024 * 1024;

export function fileOfDiff(diff: ReviewFileDiff, source: ReviewFile["source"]): ReviewFile {
  const { path, oldPath, status, kind, additions, deletions } = diff;
  return { key: `${source}:${path}`, source, path, oldPath, status, kind, additions, deletions, diff };
}

export function fileOfSummary(entry: ReviewChangedFile, source: ReviewFile["source"], range?: GitRange): ReviewFile {
  return {
    key: `${range?.to ?? ""}${source}:${entry.path}`,
    source,
    path: entry.path,
    oldPath: entry.oldPath,
    status: entry.status as DiffChangeKind,
    kind: entry.isSubmodule ? "submodule" : entry.isBinary ? "binary" : "text",
    additions: entry.additions,
    deletions: entry.deletions,
    diff: null,
    ...(range ? { range } : {}),
  };
}

/** The changed files of the index or the working tree. */
export function worktreeFiles(
  evidence: ReviewEvidenceResult,
  source: "unstaged" | "staged",
  hideWhitespace: boolean,
): ReviewFile[] {
  const staged = source === "staged";
  const capped = staged ? evidence.cappedStaged : evidence.cappedUnstaged;
  const entries = staged ? evidence.stagedDiffEntries : evidence.unstagedDiffEntries;
  const diffs = entries
    ? convertWireDiffEntriesToFileDiffs(entries, source)
    : parseUnifiedPatchToFileDiffs(staged ? evidence.stagedDiff : evidence.unstagedDiff, source);
  const files = (hideWhitespace ? filterWhitespaceOnlyDiffs(diffs) : diffs).map((diff) => fileOfDiff(diff, source));
  const listed = new Set(files.map((file) => file.key));
  // Too many changes at once: the node only names the files.
  for (const entry of capped?.files ?? []) {
    const file = fileOfSummary(entry, source);
    if (!listed.has(file.key)) files.push(file);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** The patch of one file, for display. */
export function diffOfPatch(file: ReviewFile, patch: string): ReviewFileDiff {
  const parsed = parseUnifiedPatchToFileDiffs(patch, file.source)[0];
  const base: ReviewFileDiff = {
    id: file.key,
    source: file.source,
    path: file.path,
    oldPath: file.oldPath,
    status: file.status,
    kind: file.kind,
    size: null,
    additions: file.additions,
    deletions: file.deletions,
    isBinary: file.kind === "binary",
    isSubmodule: file.kind === "submodule",
    isTooLarge: false,
    rawHeader: "",
    rawPatch: "",
    hunks: [],
    error: null,
  };
  if (!parsed) return base;
  const tooLarge = parsed.additions + parsed.deletions > MAX_LINES || patch.length > MAX_PATCH_CHARS;
  if (tooLarge) return { ...base, kind: "too-large", isTooLarge: true };
  return { ...parsed, id: file.key, path: file.path, oldPath: file.oldPath ?? parsed.oldPath, status: file.status };
}

/** The patch of a file Git does not know yet. */
export function patchOfNewFile(path: string, content: string): string {
  const lines = content.split("\n");
  const closed = lines.at(-1) === "";
  if (closed) lines.pop();
  if (lines.length === 0) return `diff --git a/${path} b/${path}\nnew file mode 100644\n`;
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    ...(closed ? [] : ["\\ No newline at end of file"]),
  ].join("\n");
}

/** Tools name files by their full path on the server, Git by their path in the repository. */
export function filesNamedBy(files: readonly ReviewFile[], paths: ReadonlySet<string>): ReviewFile[] {
  const named = [...paths].map((path) => path.replace(/\\/g, "/").replace(/^\.\//, ""));
  const touched = (path: string | null) => path !== null && named.some((name) => name === path || name.endsWith(`/${path}`));
  return files.filter((file) => touched(file.path) || touched(file.oldPath));
}

// ---------------------------------------------------------------------------
// Tree and search
// ---------------------------------------------------------------------------

export type ReviewTreeRow =
  | { type: "dir"; id: string; name: string; depth: number }
  | { type: "file"; id: string; name: string; depth: number; file: ReviewFile };

export function filterFiles(files: readonly ReviewFile[], query: string): ReviewFile[] {
  const wanted = query.trim().toLowerCase();
  return wanted ? files.filter((file) => file.path.toLowerCase().includes(wanted)) : [...files];
}

/** Folders first, then files, each by name; a folder in `collapsed` hides what is in it. */
export function treeRows(files: readonly ReviewFile[], collapsed: ReadonlySet<string>): ReviewTreeRow[] {
  interface Dir {
    dirs: Map<string, Dir>;
    files: ReviewFile[];
  }
  const root: Dir = { dirs: new Map(), files: [] };
  for (const file of files) {
    let dir = root;
    for (const part of file.path.split("/").slice(0, -1)) {
      let next = dir.dirs.get(part);
      if (!next) dir.dirs.set(part, (next = { dirs: new Map(), files: [] }));
      dir = next;
    }
    dir.files.push(file);
  }
  const rows: ReviewTreeRow[] = [];
  const walk = (dir: Dir, path: string, depth: number) => {
    for (const [name, child] of [...dir.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      const id = path ? `${path}/${name}` : name;
      rows.push({ type: "dir", id, name, depth });
      if (!collapsed.has(id)) walk(child, id, depth + 1);
    }
    for (const file of dir.files) {
      rows.push({ type: "file", id: file.key, name: file.path.split("/").at(-1)!, depth, file });
    }
  };
  walk(root, "", 0);
  return rows;
}

/** A command that applies the shown patches elsewhere; `null` when none of them is text. */
export function gitApplyCommand(diffs: readonly ReviewFileDiff[], windows: boolean): string | null {
  // Only line breaks are cut at the end: a trailing space belongs to the last line.
  const patches = diffs.filter((d) => d.kind === "text" && d.rawPatch.trim()).map((d) => d.rawPatch.replace(/\n+$/, ""));
  if (patches.length === 0) return null;
  const patch = patches.join("\n");
  if (!windows) return `git apply <<'EOF'\n${patch}\nEOF\n`;
  return [
    "$patch = @'",
    patch,
    "'@",
    '$patchFile = Join-Path $env:TEMP ("review-" + [Guid]::NewGuid().ToString("N") + ".patch")',
    "[IO.File]::WriteAllText($patchFile, $patch, [System.Text.UTF8Encoding]::new($false))",
    'git apply "$patchFile"',
    'Remove-Item "$patchFile" -ErrorAction SilentlyContinue',
    "",
  ].join("\n");
}
