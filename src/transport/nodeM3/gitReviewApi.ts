/**
 * [INPUT]:  An `awb://` folder and what to compare.
 * [OUTPUT]: The Git facts the review panel shows beyond the node's own evidence: where the branch stands, its commits,
 *           the files a commit or the whole branch changed, one file's patch, and the commits of all branches for the graph.
 * [POS]:    `src/transport/nodeM3/`. Everything is a read-only `git_exec`. Upstream: `main/git-review/`
 *           (`statusReader.ts`, `branchReader.ts`, `commitReader.ts`, `graphReader.ts`).
 */
import type { RefreshTokenFn } from "../nodeClient";
import {
  orderBranchBases,
  parseChangedFiles,
  parseRepoState,
  type BranchBase,
  type GitRepoState,
  type ReviewChangedFile,
} from "../../protocol/gitOutput";
import { GIT_GRAPH_FORMAT, parseGitGraphLog, type GitGraphCommit } from "../../protocol/gitGraph";
import type { AwbSessionCredentials } from "../types";
import { execWorkspaceGitBatch } from "./gitSavepointApi";

const READ_TIMEOUT_SEC = 60;
export const COMMIT_LIST_LIMIT = 100;

export interface GitFolder {
  creds: AwbSessionCredentials;
  workdir: string;
  refreshToken?: RefreshTokenFn;
}

export interface ReviewCommit {
  oid: string;
  title: string;
  /** Epoch ms. */
  at: number;
}

/** Two trees to compare; `from: null` is a first commit, compared with nothing. */
export interface GitRange {
  from: string | null;
  to: string;
}

const OID = /^[0-9a-f]{40,64}$/i;

async function git(folder: GitFolder, commands: string[][]): Promise<Array<{ ok: boolean; out: string; err: string }>> {
  const results = await execWorkspaceGitBatch(
    folder.creds,
    folder.workdir,
    commands.map((argv) => ({ argv, timeout_sec: READ_TIMEOUT_SEC })),
    folder.refreshToken,
  );
  return commands.map((argv, index) => {
    const result = results[index];
    return {
      ok: result?.exitCode === 0,
      out: result?.stdout ?? "",
      err: result?.stderr.trim() || `git ${argv[0]} failed`,
    };
  });
}

export async function readRepoState(folder: GitFolder): Promise<GitRepoState> {
  const [status] = await git(folder, [["status", "--porcelain=2", "-z", "--branch", "--untracked-files=no"]]);
  if (!status!.ok) throw new Error(status!.err);
  return parseRepoState(status!.out);
}

export async function listBranchBases(folder: GitFolder, current: string): Promise<BranchBase[]> {
  const [refs, upstream, remoteDefault, initDefault] = await git(folder, [
    ["for-each-ref", "--format=%(refname)%1f%(objectname)%00", "refs/heads", "refs/remotes"],
    ["rev-parse", "--symbolic-full-name", "@{upstream}"],
    ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    ["config", "--get", "init.defaultBranch"],
  ]);
  if (!refs!.ok) throw new Error(refs!.err);
  return orderBranchBases({
    refs: refs!.out,
    current,
    upstream: upstream!.ok ? upstream!.out : "",
    remoteDefault: remoteDefault!.ok ? remoteDefault!.out : "",
    initDefault: initDefault!.ok ? initDefault!.out : "",
  });
}

/** What the branch adds to `base`, newest first; one more than the limit tells that there are more. */
export async function listBranchCommits(folder: GitFolder, base: BranchBase): Promise<{ commits: ReviewCommit[]; more: boolean }> {
  const [log] = await git(folder, [
    ["log", "--no-decorate", `--max-count=${COMMIT_LIST_LIMIT + 1}`, "--format=%H%x00%cI%x00%s", `${base.oid}..HEAD`],
  ]);
  if (!log!.ok) throw new Error(log!.err);
  const commits = log!.out
    .split("\n")
    .map((line) => line.split("\0"))
    .flatMap(([oid = "", date = "", title = ""]) => (OID.test(oid.trim()) ? [{ oid: oid.trim(), title, at: Date.parse(date) || 0 }] : []));
  return { commits: commits.slice(0, COMMIT_LIST_LIMIT), more: commits.length > COMMIT_LIST_LIMIT };
}

export const GRAPH_PAGE_SIZE = 50;

/** Commits of every branch, tag and remote, newest first; none in a repository without any. */
export async function readGitGraph(folder: GitFolder, skip: number): Promise<{ commits: GitGraphCommit[]; more: boolean }> {
  const [log] = await git(folder, [
    ["log", "HEAD", "--branches", "--tags", "--remotes", "--date-order", "--topo-order", `--skip=${skip}`, `--max-count=${GRAPH_PAGE_SIZE + 1}`, `--format=${GIT_GRAPH_FORMAT}`],
  ]);
  if (!log!.ok) {
    if (/does not have any commits yet|your current branch|ambiguous argument 'head'|bad default revision/i.test(log!.err)) return { commits: [], more: false };
    throw new Error(log!.err);
  }
  const commits = parseGitGraphLog(log!.out);
  return { commits: commits.slice(0, GRAPH_PAGE_SIZE), more: commits.length > GRAPH_PAGE_SIZE };
}

export async function commitRange(folder: GitFolder, oid: string): Promise<GitRange> {
  const [parents] = await git(folder, [["rev-list", "--parents", "-n", "1", oid]]);
  if (!parents!.ok) throw new Error(parents!.err);
  const [to = oid, from] = parents!.out.trim().split(/\s+/);
  return { from: from ?? null, to };
}

/** From where the branch left `base`; `null` when the two have nothing in common. */
export async function branchRange(folder: GitFolder, base: BranchBase): Promise<GitRange | null> {
  const [head] = await git(folder, [["rev-parse", "--verify", "HEAD^{commit}"]]);
  if (!head!.ok) throw new Error(head!.err);
  const to = head!.out.trim();
  const [mergeBase] = await git(folder, [["merge-base", base.oid, to]]);
  const from = mergeBase!.out.trim();
  return mergeBase!.ok && OID.test(from) ? { from, to } : null;
}

function rangeArgs(range: GitRange): string[] {
  return range.from ? ["diff", range.from, range.to] : ["diff-tree", "--root", "--no-commit-id", "-r", range.to];
}

export async function listRangeFiles(folder: GitFolder, range: GitRange): Promise<ReviewChangedFile[]> {
  const [command, ...rest] = rangeArgs(range);
  const [names, counts] = await git(folder, [
    [command!, "--name-status", "-z", "-M", ...rest],
    [command!, "--numstat", "-z", "-M", ...rest],
  ]);
  if (!names!.ok) throw new Error(names!.err);
  return parseChangedFiles(names!.out, counts!.ok ? counts!.out : "");
}

/** One file's patch: of a range, of the index (`"staged"`), or of the working tree (`"unstaged"`). */
export async function readFilePatch(
  folder: GitFolder,
  file: { path: string; oldPath: string | null },
  of: GitRange | "staged" | "unstaged",
  ignoreWhitespace: boolean,
): Promise<string> {
  const [command, ...rest] = of === "staged" ? ["diff", "--cached"] : of === "unstaged" ? ["diff"] : rangeArgs(of);
  const [patch] = await git(folder, [
    [
      command!,
      "-p",
      ...(ignoreWhitespace ? ["-w"] : []),
      "--no-ext-diff",
      "--no-color",
      "-M",
      ...rest,
      "--",
      ...[file.oldPath, file.path].filter((path): path is string => Boolean(path)).map((path) => `:(top,literal)${path}`),
    ],
  ]);
  if (!patch!.ok) throw new Error(patch!.err);
  return patch!.out;
}
