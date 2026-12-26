/**
 * [INPUT]:  What Git prints with `-z` and the review panel's formats.
 * [OUTPUT]: Where the branch stands, the branches to compare with, the files two trees differ in.
 * [POS]:    `src/protocol/`. The commands are in `transport/nodeM3/gitReviewApi.ts`.
 */
import type { ReviewCappedSummary } from "../transport/types";

/** Where the checked-out branch stands. */
export interface GitRepoState {
  detached: boolean;
  unborn: boolean;
  unmerged: number;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface BranchBase {
  /** `main` or `origin/main`. */
  name: string;
  oid: string;
  /** It is behind the remote branch of the same name. */
  local: boolean;
}

export type ReviewChangedFile = ReviewCappedSummary["files"][number];

/** Reads `git status --porcelain=2 -z --branch`. */
export function parseRepoState(status: string): GitRepoState {
  const state: GitRepoState = { detached: false, unborn: false, unmerged: 0, upstream: null, ahead: 0, behind: 0 };
  for (const record of status.split("\0")) {
    if (record.startsWith("u ")) state.unmerged += 1;
    else if (record === "# branch.oid (initial)") state.unborn = true;
    else if (record === "# branch.head (detached)") state.detached = true;
    else if (record.startsWith("# branch.upstream ")) state.upstream = record.slice("# branch.upstream ".length).trim() || null;
    else if (record.startsWith("# branch.ab ")) {
      const counts = /\+(\d+)\s+-(\d+)/.exec(record);
      if (counts) [state.ahead, state.behind] = [Number(counts[1]), Number(counts[2])];
    }
  }
  return state;
}

const DEFAULT_NAMES = ["main", "master"];

/**
 * Branches to compare with, the likeliest first: the remote's default, then `origin/main` and `origin/master`,
 * then the local ones. The checked-out branch and its own upstream are not what one compares with by default.
 */
export function orderBranchBases(input: {
  refs: string;
  current: string;
  upstream: string;
  remoteDefault: string;
  initDefault: string;
}): BranchBase[] {
  const remoteDefault = input.remoteDefault.trim().replace(/^refs\/remotes\//, "");
  const upstream = input.upstream.trim().replace(/^refs\/remotes\//, "");
  const names = [...DEFAULT_NAMES, input.initDefault.trim()].filter(Boolean);
  const rank = (base: BranchBase): number => {
    if (base.name === remoteDefault) return 0;
    const remoteRank = names.findIndex((name) => base.name === `origin/${name}`);
    if (remoteRank >= 0) return 1 + remoteRank;
    const localRank = names.indexOf(base.name);
    if (localRank >= 0) return 4 + localRank;
    if (base.name === upstream) return 9;
    return base.local ? 7 : 8;
  };
  return input.refs
    .split("\0")
    .map((record) => record.trim().split("\x1f"))
    .flatMap(([ref = "", oid = ""]): BranchBase[] => {
      const local = ref.startsWith("refs/heads/");
      const name = ref.replace(/^refs\/(heads|remotes)\//, "");
      if (!name || !oid || name.endsWith("/HEAD") || (local && name === input.current)) return [];
      return [{ name, oid, local }];
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

const STATUS_BY_LETTER: Record<string, string> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typechange",
};

/** Joins `--name-status -z` with `--numstat -z`; both list a renamed file as old then new path. */
export function parseChangedFiles(nameStatus: string, numstat: string): ReviewChangedFile[] {
  const stats = new Map<string, { additions: number; deletions: number; isBinary: boolean }>();
  const counts = numstat.split("\0");
  for (let i = 0; i < counts.length; i += 1) {
    const [added, deleted, path] = counts[i]!.split("\t");
    if (deleted === undefined) continue;
    const target = path || counts[i + 2];
    if (!path) i += 2;
    if (!target) continue;
    stats.set(target, {
      additions: Number(added) || 0,
      deletions: Number(deleted) || 0,
      isBinary: added === "-" && deleted === "-",
    });
  }
  const files: ReviewChangedFile[] = [];
  const names = nameStatus.split("\0");
  for (let i = 0; i < names.length - 1; ) {
    const letter = names[i]!.trim()[0] ?? "";
    const moved = letter === "R" || letter === "C";
    const oldPath = moved ? names[i + 1]! : null;
    const path = names[i + (moved ? 2 : 1)];
    i += moved ? 3 : 2;
    if (!path) continue;
    files.push({
      path,
      oldPath,
      status: STATUS_BY_LETTER[letter] ?? "unknown",
      isSubmodule: false,
      ...(stats.get(path) ?? { additions: 0, deletions: 0, isBinary: false }),
    });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
