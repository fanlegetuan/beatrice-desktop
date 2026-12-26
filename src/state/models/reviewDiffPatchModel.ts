/**
 * INPUT:  Raw unified git patches, `ReviewWireDiffEntry[]`, and diff types from `reviewDiffRowsModel`
 * OUTPUT: Unified patch parser, partial hunk staging eligibility/patch synthesis, wire entry converter, and whitespace-only diff filter
 * POS:    Pure L4 review patch parsing & transformation module (`src/state/models/`, re-exported by `reviewDiffModel.ts`)
 */
import type { ReviewWireDiffEntry } from "../../transport/types";
import type {
  DiffChangeKind,
  DiffFileKind,
  ReviewDiffHunk,
  ReviewDiffLine,
  ReviewFileDiff,
} from "./reviewDiffRowsModel";

function stripDiffPrefixPath(raw: string): string {
  const clean = raw.trim().replace(/^"(.*)"$/, "$1");
  if (clean.startsWith("a/") || clean.startsWith("b/")) return clean.slice(2);
  return clean;
}

/**
 * Parses a unified git patch (single or multi-file) into upstream-shaped `ReviewFileDiff[]`
 * preserving binary markers, file status, hunks, line numbers, and `\ No newline at end of file`.
 */
export function parseUnifiedPatchToFileDiffs(
  patch: string,
  source: ReviewFileDiff["source"] = "unstaged",
): ReviewFileDiff[] {
  const trimmed = patch.trim();
  if (!trimmed) return [];
  const rawLines = patch.replace(/\r\n/g, "\n").split("\n");

  const sections: string[][] = [];
  let current: string[] = [];
  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      if (current.length > 0) sections.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) sections.push(current);

  const diffs: ReviewFileDiff[] = [];
  sections.forEach((secLines, secIdx) => {
    let oldPath: string | null = null;
    let newPath: string | null = null;
    let status: DiffChangeKind = "modified";
    let isBinary = false;
    let isSubmodule = false;
    let modeOld: string | null = null;
    let modeNew: string | null = null;
    const headerLines: string[] = [];
    const hunks: ReviewDiffHunk[] = [];
    const hunkRawLines: string[][] = [];
    let activeHunk: ReviewDiffHunk | null = null;
    let oldLineNo = 0;
    let newLineNo = 0;
    let additions = 0;
    let deletions = 0;

    for (const line of secLines) {
      if (line.startsWith("diff --git ")) {
        headerLines.push(line);
        const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
        if (match) {
          oldPath = match[1];
          newPath = match[2];
        }
        continue;
      }
      if (line.startsWith("old mode ")) {
        headerLines.push(line);
        modeOld = line.slice("old mode ".length).trim();
        continue;
      }
      if (line.startsWith("new mode ")) {
        headerLines.push(line);
        modeNew = line.slice("new mode ".length).trim();
        continue;
      }
      if (line.startsWith("new file mode ")) {
        headerLines.push(line);
        status = "added";
        modeNew = line.slice("new file mode ".length).trim();
        if (line.includes("160000")) isSubmodule = true;
        continue;
      }
      if (line.startsWith("deleted file mode ")) {
        headerLines.push(line);
        status = "deleted";
        modeOld = line.slice("deleted file mode ".length).trim();
        if (line.includes("160000")) isSubmodule = true;
        continue;
      }
      if (line.startsWith("rename from ")) {
        headerLines.push(line);
        status = "renamed";
        oldPath = line.slice("rename from ".length).trim();
        continue;
      }
      if (line.startsWith("rename to ")) {
        headerLines.push(line);
        status = "renamed";
        newPath = line.slice("rename to ".length).trim();
        continue;
      }
      if (line.startsWith("copy from ")) {
        headerLines.push(line);
        status = "copied";
        oldPath = line.slice("copy from ".length).trim();
        continue;
      }
      if (line.startsWith("copy to ")) {
        headerLines.push(line);
        status = "copied";
        newPath = line.slice("copy to ".length).trim();
        continue;
      }
      if (line.startsWith("Binary files ") || line === "GIT binary patch") {
        headerLines.push(line);
        isBinary = true;
        continue;
      }
      if (line.startsWith("--- ")) {
        headerLines.push(line);
        const p = line.slice(4).trim();
        if (p === "/dev/null") {
          status = "added";
        } else {
          oldPath = stripDiffPrefixPath(p);
        }
        continue;
      }
      if (line.startsWith("+++ ")) {
        headerLines.push(line);
        const p = line.slice(4).trim();
        if (p === "/dev/null") {
          status = "deleted";
        } else {
          newPath = stripDiffPrefixPath(p);
        }
        continue;
      }

      const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
      if (hunkMatch) {
        const oldStart = Number(hunkMatch[1]);
        const oldLines = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
        const newStart = Number(hunkMatch[3]);
        const newLines = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
        activeHunk = {
          index: hunks.length,
          header: line,
          oldStart,
          oldLines,
          newStart,
          newLines,
          section: (hunkMatch[5] ?? "").trim(),
          lines: [],
          selectableLines: [],
          raw: line,
        };
        hunks.push(activeHunk);
        hunkRawLines.push([line]);
        oldLineNo = oldStart;
        newLineNo = newStart;
        continue;
      }

      if (!activeHunk) {
        if (line.trim()) headerLines.push(line);
        continue;
      }

      if (line.startsWith("\\ No newline at end of file")) {
        const prev = activeHunk.lines[activeHunk.lines.length - 1];
        if (prev) prev.noTrailingNewLine = true;
        hunkRawLines[activeHunk.index].push(line);
        continue;
      }

      const marker = line[0];
      if (marker === "+" || marker === "-" || marker === " ") {
        const type: ReviewDiffLine["type"] =
          marker === "+" ? "add" : marker === "-" ? "delete" : "context";
        const idx = activeHunk.lines.length;
        const diffLine: ReviewDiffLine = {
          index: idx,
          type,
          content: line.slice(1),
          raw: line,
          oldLineNumber: type === "add" ? null : oldLineNo,
          newLineNumber: type === "delete" ? null : newLineNo,
          originalLineNumber: type === "add" ? newLineNo : oldLineNo,
          selectable: type !== "context",
          noTrailingNewLine: false,
        };
        if (type === "add") {
          newLineNo += 1;
          additions += 1;
          activeHunk.selectableLines.push(idx);
        } else if (type === "delete") {
          oldLineNo += 1;
          deletions += 1;
          activeHunk.selectableLines.push(idx);
        } else {
          oldLineNo += 1;
          newLineNo += 1;
        }
        activeHunk.lines.push(diffLine);
        hunkRawLines[activeHunk.index].push(line);
      }
    }
    for (let hi = 0; hi < hunks.length; hi += 1) {
      hunks[hi].raw = hunkRawLines[hi].join("\n");
    }

    const resolvedPath = newPath ?? oldPath ?? `patch-${secIdx + 1}`;
    const kind: DiffFileKind = isSubmodule ? "submodule" : isBinary ? "binary" : "text";
    diffs.push({
      id: `${source}:${resolvedPath}:${secIdx}`,
      source,
      path: resolvedPath,
      oldPath: status === "added" ? null : oldPath,
      status,
      kind,
      size: null,
      additions,
      deletions,
      isBinary,
      isSubmodule,
      isTooLarge: false,
      modeOld,
      modeNew,
      rawHeader: headerLines.join("\n"),
      rawPatch: secLines.join("\n"),
      hunks,
      error: null,
    });
  });

  return diffs;
}

/**
 * Upstream `ReviewTabBody.tsx:3054-3065`: whether patch-based hunk stage/unstage/discard actions
 * are supported for this diff. Disables renames, copies, deletions, typechange, and mode changes.
 */
export function partialAllowed(diff: ReviewFileDiff): boolean {
  const hasModeChange = Boolean(diff.modeOld && diff.modeNew && diff.modeOld !== diff.modeNew);
  return (
    diff.kind === "text" &&
    !diff.isBinary &&
    !diff.isSubmodule &&
    diff.status !== "renamed" &&
    diff.status !== "copied" &&
    diff.status !== "deleted" &&
    diff.status !== "typechange" &&
    !hasModeChange
  );
}

/**
 * Synthesizes a minimal single-hunk unified patch usable with `git apply --cached` / `-R`.
 * Matches upstream `stageOps.ts:367-369`: partial unstage of an added file formats headers as
 * a modified file (`--- a/<path>` / `+++ b/<path>`) so `git apply --cached -R` applies cleanly.
 */
export function buildSingleHunkPatch(
  diff: ReviewFileDiff,
  hunkIndex: number,
  action: "stage" | "unstage" | "discard" = "stage",
): string | null {
  const hunk = diff.hunks.find((h) => h.index === hunkIndex);
  if (!hunk) return null;
  const treatAddedAsModified = action === "unstage" && diff.status === "added";
  const oldHeaderPath =
    diff.status === "added" && !treatAddedAsModified
      ? "/dev/null"
      : `a/${diff.oldPath ?? diff.path}`;
  const newHeaderPath = diff.status === "deleted" ? "/dev/null" : `b/${diff.path}`;
  const headerLines = [`diff --git a/${diff.oldPath ?? diff.path} b/${diff.path}`];
  if (diff.status === "added" && !treatAddedAsModified) {
    headerLines.push(`new file mode ${diff.modeNew ?? "100644"}`);
  }
  headerLines.push(`--- ${oldHeaderPath}`, `+++ ${newHeaderPath}`, hunk.raw, "");
  return headerLines.join("\n");
}

/**
 * Converts structured Execution Node `review_evidence` entries (`AwbDiffEntry[]`) into `ReviewFileDiff[]`,
 * preserving server-computed status/binary/submodule/too-large metadata while parsing unified hunks.
 */
export function convertWireDiffEntriesToFileDiffs(
  entries: readonly ReviewWireDiffEntry[],
  source: "staged" | "unstaged",
): ReviewFileDiff[] {
  return entries.map((entry, idx) => {
    const combined =
      entry.rawPatch.trim().startsWith("diff --git ")
        ? entry.rawPatch.trim()
        : [entry.rawHeader.trim(), entry.rawPatch.trim()].filter(Boolean).join("\n");
    const parsed =
      !entry.isBinary && !entry.isTooLarge && combined
        ? parseUnifiedPatchToFileDiffs(combined, source)[0]
        : undefined;
    const kind: DiffFileKind = entry.isSubmodule
      ? "submodule"
      : entry.isBinary
        ? "binary"
        : entry.isTooLarge
          ? "too-large"
          : "text";
    return {
      id: `${source}:${entry.path}:${idx}`,
      source,
      path: entry.path,
      oldPath: entry.oldPath ?? parsed?.oldPath ?? null,
      status: entry.status,
      kind,
      size: null,
      additions: entry.additions || parsed?.additions || 0,
      deletions: entry.deletions || parsed?.deletions || 0,
      isBinary: entry.isBinary || Boolean(parsed?.isBinary),
      isSubmodule: entry.isSubmodule || Boolean(parsed?.isSubmodule),
      isTooLarge: entry.isTooLarge,
      modeOld: parsed?.modeOld ?? null,
      modeNew: parsed?.modeNew ?? null,
      rawHeader: entry.rawHeader || parsed?.rawHeader || "",
      rawPatch: entry.isBinary || entry.isTooLarge ? "" : combined,
      hunks: entry.isBinary || entry.isTooLarge ? [] : (parsed?.hunks ?? []),
      error: null,
    };
  });
}

function normalizeWhitespaceText(text: string): string {
  return text.replace(/\s+/g, "");
}

function hunkHasNonWhitespaceChange(hunk: ReviewDiffHunk): boolean {
  let i = 0;
  const lines = hunk.lines;
  while (i < lines.length) {
    if (lines[i].type === "context") {
      i += 1;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (i < lines.length && lines[i].type !== "context") {
      if (lines[i].type === "delete") dels.push(normalizeWhitespaceText(lines[i].content));
      else if (lines[i].type === "add") adds.push(normalizeWhitespaceText(lines[i].content));
      i += 1;
    }
    const delFiltered = dels.filter((s) => s.length > 0);
    const addFiltered = adds.filter((s) => s.length > 0);
    if (delFiltered.length !== addFiltered.length) return true;
    for (let k = 0; k < delFiltered.length; k += 1) {
      if (delFiltered[k] !== addFiltered[k]) return true;
    }
  }
  return false;
}

/**
 * Filters out whitespace-only hunks/files when `diffIgnoreWhitespace` is enabled.
 * Preserves non-text files (binary/submodule/too-large) and status-only renames/deletes.
 */
export function filterWhitespaceOnlyDiffs(diffs: readonly ReviewFileDiff[]): ReviewFileDiff[] {
  const out: ReviewFileDiff[] = [];
  for (const diff of diffs) {
    if (diff.kind !== "text" || diff.hunks.length === 0) {
      out.push(diff);
      continue;
    }
    const keptHunks = diff.hunks.filter(hunkHasNonWhitespaceChange);
    if (keptHunks.length === 0) continue;
    if (keptHunks.length === diff.hunks.length) {
      out.push(diff);
      continue;
    }
    let additions = 0;
    let deletions = 0;
    for (const h of keptHunks) {
      for (const l of h.lines) {
        if (l.type === "add") additions += 1;
        else if (l.type === "delete") deletions += 1;
      }
    }
    out.push({
      ...diff,
      additions,
      deletions,
      hunks: keptHunks,
    });
  }
  return out;
}
