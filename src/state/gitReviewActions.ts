import { Storage, signal } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import { tr, trVars } from "../i18n";
import { parseSshProjectWorkingDir } from "../protocol/awbProfile";
import { isWorktreeSupportedForWorkdir } from "../protocol/capabilityGates";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { execWorkspaceGit, execWorkspaceGitBatch, runModelOneshot } from "../transport/nodeM3Client";
import type { AgentEngine, AwbSessionCredentials, ConnectionMode, ReviewEvidenceResult, SoloWorkspaceItem } from "../transport/types";
import type { GitPushAbortReason } from "./gitCommitDraftStore";

const DIFF_VIEW_MODE_KEY = "beatrice.review.diffViewMode";

export type DiffViewMode = "unified" | "split";

export const diffViewMode = signal<DiffViewMode>("unified");
export const diffIgnoreWhitespace = signal(false);
export const diffWordWrap = signal(false);
/** Upstream `ReviewTabBody.tsx:578`: `wordDiff = state.wordDiff ?? false`. */
export const diffWordDiff = signal(false);

void Storage.getItem(DIFF_VIEW_MODE_KEY)
  .then((saved) => {
    if (saved === "split" || saved === "unified") diffViewMode.set(saved);
  })
  .catch((err) => reportSilentError("state.gitReviewActions", err));

export function setDiffViewMode(mode: DiffViewMode): void {
  diffViewMode.set(mode);
  void Storage.setItem(DIFF_VIEW_MODE_KEY, mode).catch((err) => reportSilentError("state.gitReviewActions#2", err));
}

/** Verified Beatrice `stageOps.ts:378-381` argv for single-hunk stage / unstage / discard via `git apply`. */
export function buildGitApplyHunkArgv(action: "stage" | "unstage" | "discard"): string[] {
  const args = ["apply"];
  if (action !== "discard") args.push("--cached");
  if (action === "unstage" || action === "discard") args.push("-R");
  args.push("--unidiff-zero", "--whitespace=nowarn", "-");
  return args;
}

/** Applies a single-hunk unified patch (`git_exec` RPC, strictly gated off on `ssh://`). */
export async function applyReviewHunkAction(
  action: "stage" | "unstage" | "discard",
  patch: string,
  opts: { mode: ConnectionMode; creds: AwbSessionCredentials | null; workdir: string; refreshToken?: RefreshTokenFn },
): Promise<{ ok: boolean; message: string }> {
  if (parseSshProjectWorkingDir(opts.workdir)) {
    return { ok: false, message: "Git write actions are disabled on ssh:// workspaces" };
  }
  if (!patch.trim()) return { ok: false, message: "Empty hunk patch" };
  if (opts.mode === "real" && opts.creds) {
    const res = await execWorkspaceGit(
      opts.creds,
      opts.workdir,
      buildGitApplyHunkArgv(action),
      opts.refreshToken,
      { stdin: patch, timeoutSec: 120 },
    );
    if (res.exitCode !== 0) {
      return { ok: false, message: res.stderr || `git apply exited ${res.exitCode}` };
    }
  }
  return { ok: true, message: `Hunk ${action} succeeded` };
}

type GitWriteOptions = {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  workdir: string;
  refreshToken?: RefreshTokenFn;
};

/** The node takes 256 arguments per command and 32 commands per request. */
const PATHS_PER_COMMAND = 100;
const COMMANDS_PER_BATCH = 32;

function inChunks(command: readonly string[], paths: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < paths.length; i += PATHS_PER_COMMAND) {
    out.push([...command, "--", ...paths.slice(i, i + PATHS_PER_COMMAND).map((path) => `:(top,literal)${path}`)]);
  }
  return out;
}

export interface ReviewFileTarget {
  path: string;
  /** The former path of a renamed file. */
  oldPath: string | null;
  untracked: boolean;
}

/** Git commands that stage, unstage or discard whole files. */
export function buildReviewFileCommands(
  action: "stage" | "unstage" | "discard",
  files: readonly ReviewFileTarget[],
): string[][] {
  const oldPaths = files.flatMap((file) => (file.oldPath && file.oldPath !== file.path ? [file.oldPath] : []));
  const paths = files.map((file) => file.path);
  if (action === "unstage") return inChunks(["restore", "--staged"], [...oldPaths, ...paths]);
  if (action === "stage") {
    return [...inChunks(["rm", "--cached", "--ignore-unmatch", "-q"], oldPaths), ...inChunks(["add"], paths)];
  }
  return [
    ...inChunks(["clean", "-fdq"], files.filter((file) => file.untracked).map((file) => file.path)),
    ...inChunks(["restore"], files.filter((file) => !file.untracked).map((file) => file.path)),
  ];
}

export async function changeReviewFiles(
  action: "stage" | "unstage" | "discard",
  files: readonly ReviewFileTarget[],
  opts: GitWriteOptions,
): Promise<{ ok: boolean; message: string }> {
  if (parseSshProjectWorkingDir(opts.workdir)) {
    return { ok: false, message: tr("rightSidebar.review.writeDisabledReasons.remote-ssh") };
  }
  if (opts.mode !== "real" || !opts.creds) return { ok: true, message: "" };
  const commands = buildReviewFileCommands(action, files);
  for (let i = 0; i < commands.length; i += COMMANDS_PER_BATCH) {
    const batch = commands.slice(i, i + COMMANDS_PER_BATCH);
    const results = await execWorkspaceGitBatch(
      opts.creds,
      opts.workdir,
      batch.map((argv) => ({ argv, timeout_sec: 120 })),
      opts.refreshToken,
    );
    for (const [index, result] of results.entries()) {
      if (result.exitCode === 0) continue;
      // A repository without commits has nothing to restore from.
      if (action === "unstage") {
        const retry = await execWorkspaceGit(
          opts.creds,
          opts.workdir,
          ["rm", "--cached", "-q", ...batch[index]!.slice(2)],
          opts.refreshToken,
          { timeoutSec: 120 },
        );
        if (retry.exitCode === 0) continue;
      }
      return { ok: false, message: result.stderr.trim() || `git ${batch[index]![0]} exited ${result.exitCode}` };
    }
  }
  return { ok: true, message: "" };
}

/** Verified Beatrice `commitOps.ts` batched `git_exec` commands (`add -A` optional + `commit -F -` + `rev-parse HEAD`). */
export function buildGitCommitCommands(
  message: string,
  includeUnstaged: boolean,
): Array<{ argv: string[]; stdin?: string; timeout_sec: number }> {
  const cmds: Array<{ argv: string[]; stdin?: string; timeout_sec: number }> = [];
  if (includeUnstaged) {
    cmds.push({ argv: ["add", "-A", "--", ":/"], timeout_sec: 120 });
  }
  cmds.push({ argv: ["commit", "-F", "-"], stdin: message, timeout_sec: 120 });
  cmds.push({ argv: ["rev-parse", "HEAD"], timeout_sec: 30 });
  return cmds;
}

/** Verified Beatrice `pushOps.ts` argv for pushing current branch via `git_exec`. */
export function buildGitPushArgv(
  remote: string,
  branch: string,
  hasUpstream: boolean,
  forceLeaseRefAndOid?: { remoteRef: string; expectedOid: string },
  remoteBranch: string = branch,
): string[] {
  const refspec = `refs/heads/${branch}:refs/heads/${remoteBranch}`;
  if (forceLeaseRefAndOid) {
    return [
      "push",
      "--porcelain",
      `--force-with-lease=${forceLeaseRefAndOid.remoteRef}:${forceLeaseRefAndOid.expectedOid}`,
      remote,
      refspec,
    ];
  }
  return hasUpstream
    ? ["push", "--porcelain", remote, refspec]
    : ["push", "--porcelain", "--set-upstream", remote, refspec];
}

export async function commitReviewChangesAction(
  message: string,
  includeUnstaged: boolean,
  opts: { mode: ConnectionMode; creds: AwbSessionCredentials | null; workdir: string; refreshToken?: RefreshTokenFn },
): Promise<{ ok: boolean; oid?: string; message: string }> {
  const clean = message.trim();
  if (!clean) return { ok: false, message: "Commit message is required" };
  if (parseSshProjectWorkingDir(opts.workdir)) {
    return { ok: false, message: "Git commit is disabled on ssh:// workspaces" };
  }
  if (opts.mode === "real" && opts.creds) {
    const results = await execWorkspaceGitBatch(
      opts.creds,
      opts.workdir,
      buildGitCommitCommands(clean, includeUnstaged),
      opts.refreshToken,
    );
    const failed = results.find((r) => r.exitCode !== 0);
    if (failed) {
      return { ok: false, message: failed.stderr || `git commit exited ${failed.exitCode}` };
    }
    const oid = results[results.length - 1]?.stdout.trim().slice(0, 8);
    return { ok: true, oid, message: oid ? `Committed ${oid}` : "Committed changes" };
  }
  return { ok: true, oid: "demo8f2c", message: "Committed changes (demo8f2c)" };
}

export type VerifyGitPushTargetResult =
  | { readonly ok: true; readonly branch: string; readonly workdir: string }
  | { readonly ok: false; readonly reason: GitPushAbortReason };

/**
 * Pure pre-push ownership & target verification gate.
 * Rejects pushing whenever auth/account changed, user switched workspaces (`A -> B` or `A -> B -> A`),
 * target workspace became invalid/unsupported, captured branch was missing (never guesses `"main"`),
 * or live branch changed / became uncertain while commit was in flight.
 */
export function verifyGitPushTarget(args: {
  capturedAuthValid: boolean;
  capturedWorkspaceId: string;
  capturedWorkdir: string;
  capturedBranch: string;
  capturedVisitSeq: number;
  liveActiveWorkspaceId: string;
  liveVisitSeq: number;
  liveWorkspace: Pick<SoloWorkspaceItem, "id" | "rootUri"> | null;
  liveReviewEvidence: Pick<ReviewEvidenceResult, "isGitRepo" | "branch" | "disabledReason">;
}): VerifyGitPushTargetResult {
  if (!args.capturedAuthValid) {
    return { ok: false, reason: "auth-changed" };
  }
  if (
    !args.capturedWorkspaceId ||
    args.liveActiveWorkspaceId !== args.capturedWorkspaceId ||
    args.liveVisitSeq !== args.capturedVisitSeq
  ) {
    return { ok: false, reason: "workspace-changed" };
  }
  if (
    !args.liveWorkspace ||
    args.liveWorkspace.id !== args.capturedWorkspaceId ||
    !args.capturedWorkdir ||
    args.liveWorkspace.rootUri !== args.capturedWorkdir ||
    !isWorktreeSupportedForWorkdir(args.capturedWorkdir).supported
  ) {
    return { ok: false, reason: "target-invalid" };
  }
  const capturedBranch = args.capturedBranch.trim();
  if (!capturedBranch) {
    return { ok: false, reason: "missing-branch" };
  }
  if (!args.liveReviewEvidence.isGitRepo || Boolean(args.liveReviewEvidence.disabledReason)) {
    return { ok: false, reason: "target-invalid" };
  }
  const liveBranch = (args.liveReviewEvidence.branch ?? "").trim();
  if (!liveBranch) {
    return { ok: false, reason: "missing-branch" };
  }
  if (liveBranch !== capturedBranch) {
    return { ok: false, reason: "branch-changed" };
  }
  return { ok: true, branch: capturedBranch, workdir: args.capturedWorkdir };
}

interface GitPushTarget {
  remote: string;
  remoteBranch: string;
  hasUpstream: boolean;
  /** The branch everyone else builds on. */
  isDefaultBranch: boolean;
}

/** Where a push of `branch` goes: its upstream, else the configured push remote, else `origin`. */
async function resolvePushTarget(
  branch: string,
  creds: AwbSessionCredentials,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<GitPushTarget | { error: string }> {
  const results = await execWorkspaceGitBatch(
    creds,
    workdir,
    [
      ["config", "--get", `branch.${branch}.remote`],
      ["config", "--get", `branch.${branch}.merge`],
      ["config", "--get", `branch.${branch}.pushRemote`],
      ["config", "--get", "remote.pushDefault"],
      ["remote"],
      ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
      ["config", "--get", "init.defaultBranch"],
    ].map((argv) => ({ argv, timeout_sec: 30 })),
    refreshToken,
  );
  const [upstreamRemote, merge, pushRemote, pushDefault, remoteList, originHead, initDefault] = results.map((r) =>
    r.exitCode === 0 ? r.stdout.trim() : "",
  );
  const hasUpstream = Boolean(upstreamRemote && merge);
  const remote = hasUpstream ? upstreamRemote! : pushRemote || pushDefault || "origin";
  if (remote === ".") return { error: tr("rsb.diff.pushLocalUpstream") };
  if (!(remoteList ?? "").split(/\r?\n/).includes(remote)) return { error: trVars("rsb.diff.pushNoRemote", { remote }) };
  const remoteBranch = hasUpstream ? merge!.replace(/^refs\/heads\//, "") : branch;
  const isDefaultBranch =
    ["main", "master", initDefault].includes(remoteBranch) ||
    originHead === `refs/remotes/${remote}/${remoteBranch}`;
  return { remote, remoteBranch, hasUpstream, isDefaultBranch };
}

export async function pushReviewBranchAction(
  branch: string,
  opts: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    workdir: string;
    refreshToken?: RefreshTokenFn;
    /** Asked before a push to the repository's default branch. */
    confirmDefaultBranch?: (target: string) => Promise<boolean>;
    /** Asked when the remote has commits this branch has not: the push would drop them. */
    confirmForce?: (remoteRef: string, isDefaultBranch: boolean) => Promise<boolean>;
  },
): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
  if (parseSshProjectWorkingDir(opts.workdir)) {
    return { ok: false, message: "Git push is disabled on ssh:// workspaces" };
  }
  const cleanBranch = branch.trim();
  if (!cleanBranch) {
    return { ok: false, message: "Unable to determine target branch; push cancelled" };
  }
  if (opts.mode === "real" && opts.creds) {
    const target = await resolvePushTarget(cleanBranch, opts.creds, opts.workdir, opts.refreshToken);
    if ("error" in target) return { ok: false, message: target.error };
    const name = `${target.remote}/${target.remoteBranch}`;
    if (target.isDefaultBranch && opts.confirmDefaultBranch && !(await opts.confirmDefaultBranch(name))) {
      return { ok: false, cancelled: true, message: tr("rsb.diff.pushCancelled") };
    }
    const creds = opts.creds;
    const push = (lease?: { remoteRef: string; expectedOid: string }) =>
      execWorkspaceGit(
        creds,
        opts.workdir,
        buildGitPushArgv(target.remote, cleanBranch, target.hasUpstream, lease, target.remoteBranch),
        opts.refreshToken,
        { timeoutSec: 120 },
      );
    let res = await push();
    const behind = res.exitCode !== 0 && /non-fast-forward|fetch first/i.test(`${res.stdout}\n${res.stderr}`);
    if (behind && opts.confirmForce) {
      // The lease names the remote state known here: a push made by someone else meanwhile is never dropped.
      const tracking = await execWorkspaceGit(
        creds,
        opts.workdir,
        ["rev-parse", "--verify", `refs/remotes/${name}^{commit}`],
        opts.refreshToken,
      );
      const expectedOid = tracking.stdout.trim();
      if (tracking.exitCode === 0 && expectedOid) {
        if (!(await opts.confirmForce(name, target.isDefaultBranch))) {
          return { ok: false, cancelled: true, message: tr("rsb.diff.pushCancelled") };
        }
        res = await push({ remoteRef: `refs/heads/${target.remoteBranch}`, expectedOid });
        if (res.exitCode !== 0 && /stale info/i.test(`${res.stdout}\n${res.stderr}`)) {
          return { ok: false, message: tr("rightSidebar.review.push.leaseExpired") };
        }
      }
    }
    if (res.exitCode !== 0) {
      return { ok: false, message: `${tr("rightSidebar.review.push.failedTitle")}\n${res.stderr || `git push exited ${res.exitCode}`}` };
    }
    return { ok: true, message: `Pushed ${name}` };
  }
  return { ok: true, message: `Pushed origin/${cleanBranch} (Demo)` };
}

export async function suggestCommitMessageAction(
  diffSummary: string,
  opts: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    engine: AgentEngine;
    model?: string;
    refreshToken?: RefreshTokenFn;
  },
): Promise<string> {
  if (opts.mode === "real" && opts.creds) {
    const prompt = `Write a concise Conventional Commit message (type(scope): summary <= 72 chars, optional short bullet body) for this diff:\n\n${diffSummary.slice(0, 6000)}`;
    const res = await runModelOneshot(
      opts.creds,
      prompt,
      opts.engine,
      { model: opts.model },
      opts.refreshToken,
    );
    return (res.text || "").trim().slice(0, 1000) || "chore: update workspace changes";
  }
  return "feat(review): refine workspace diff & staging controls";
}
