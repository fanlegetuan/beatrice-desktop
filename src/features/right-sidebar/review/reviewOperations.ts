/**
 * [INPUT]:  The work folder, its review evidence, the commit draft, and what the user asked for.
 * [OUTPUT]: Stage, unstage, discard, commit, push and commit message suggestions, with what is running and what failed.
 * [POS]:    `src/features/right-sidebar/review/`. Upstream: `ReviewTabBody.tsx` (`runWrite` and its callers).
 *           A write belongs to the account, folder and branch it was started in: whatever changes meanwhile, it
 *           reports nowhere else and never pushes another branch.
 */
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import {
  activeSession,
  activeWorkspaceId,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  refreshReviewEvidence,
  reviewEvidence,
  reviewRepoState,
  workFolder,
} from "../../../state/appStore";
import {
  authEpochVersion,
  captureAccountOwnership,
  getAuthEpoch,
  isAccountOwnershipCurrent,
  isAuthEpochCurrent,
  type AccountOwnershipSnapshot,
} from "../../../state/authEpoch";
import {
  beginGitWorkspaceBusy,
  captureGitCommitDraftToken,
  clearGitCommitMessageIfTokenCurrent,
  endGitWorkspaceBusy,
  finishGitReviewOp,
  getGitCommitDraft,
  getGitWorkspaceVisitSeq,
  isGitCommitDraftTokenCurrent,
  isGitWorkspaceBusy,
  recordGitWorkspaceVisit,
  setGitCommitMessageDraft,
  startGitReviewOp,
  type GitCommitDraftToken,
  type GitPushAbortReason,
  type GitReviewOpSnapshot,
} from "../../../state/gitCommitDraftStore";
import {
  applyReviewHunkAction,
  changeReviewFiles,
  commitReviewChangesAction,
  pushReviewBranchAction,
  suggestCommitMessageAction,
  verifyGitPushTarget,
} from "../../../state/gitReviewActions";
import { accountNamespace } from "../../../state/persistence";
import { fetchReviewEvidence } from "../../../transport/nodeClient";
import type { ReviewEvidenceResult } from "../../../transport/types";
import { buildSingleHunkPatch, partialAllowed, type ReviewFileDiff } from "./reviewDiffModel";
import type { ReviewFile } from "./reviewFiles";
import { stay, windowSignal } from "../../../state/windowState";
import { messageOf } from "../../../utils/errors";

export type ReviewAction = "stage" | "unstage" | "discard";

/** What is being written: `stage:<file key>`, `stage:<file key>:<hunk>`, `stage:all`, `commit`, `commit-push`, `push`. */
export const reviewPending = windowSignal<string | null>(null);
export const reviewSuggesting = windowSignal(false);
/** The first line says what went wrong, the rest is Git's own output. */
export const reviewError = windowSignal<string | null>(null);

interface WriteTarget {
  readonly mode: ReturnType<typeof connectionMode>;
  readonly creds: ReturnType<typeof credentials>;
  readonly owner: string;
  readonly authEpoch: number;
  readonly account: AccountOwnershipSnapshot | null;
  readonly workspaceId: string;
  readonly workdir: string;
  readonly branch: string;
  readonly draft: GitCommitDraftToken;
  readonly visit: number;
}

export function reviewOwner(): string {
  authEpochVersion();
  const creds = credentials();
  return connectionMode() === "real" && creds ? accountNamespace(creds) : "demo";
}

export function isReviewBusy(): boolean {
  return isGitWorkspaceBusy(reviewOwner(), workFolder()?.id ?? "");
}

function captureTarget(): WriteTarget | null {
  const folder = workFolder();
  if (!folder) return null;
  const creds = credentials();
  const owner = reviewOwner();
  return {
    mode: connectionMode(),
    creds,
    owner,
    authEpoch: getAuthEpoch(),
    account: creds ? captureAccountOwnership(creds) : null,
    workspaceId: folder.id,
    workdir: folder.rootUri,
    branch: reviewEvidence().branch.trim(),
    draft: captureGitCommitDraftToken(owner, folder.id),
    visit: recordGitWorkspaceVisit(folder.id),
  };
}

function isSameAccount(target: WriteTarget): boolean {
  if (!isAuthEpochCurrent(target.authEpoch) || connectionMode() !== target.mode) return false;
  return target.account ? isAccountOwnershipCurrent(target.account) : credentials() === null;
}

function isOnScreen(target: WriteTarget): boolean {
  return isSameAccount(target) && activeWorkspaceId() === target.workspaceId;
}

function optionsOf(target: WriteTarget) {
  return { mode: target.mode, creds: target.creds, workdir: target.workdir, refreshToken: refreshCurrentCredentials };
}

/** Runs one write and reads the folder again; an error stays in the panel until the next write. */
async function write(
  key: string,
  target: WriteTarget,
  run: (options: ReturnType<typeof optionsOf>) => Promise<{ ok: boolean; message: string }>,
): Promise<void> {
  const busy = beginGitWorkspaceBusy(target.owner, target.workspaceId);
  reviewPending.set(key);
  reviewError.set(null);
  try {
    const result = await stay(run(optionsOf(target)).catch((err: unknown) => ({ ok: false, message: messageOf(err) })));
    if (!isOnScreen(target)) return;
    if (!result.ok) reviewError.set(result.message);
    await stay(refreshReviewEvidence());
  } finally {
    endGitWorkspaceBusy(busy);
    if (reviewPending() === key) reviewPending.set(null);
  }
}

async function confirmDiscard(scope: "file" | "hunk" | "section", count: number, untracked: number): Promise<boolean> {
  const base = `rightSidebar.review.discard.confirm.${scope}`;
  return requestConfirm({
    testID: "confirm-dialog",
    title: tr(`${base}.title`),
    description: trVars(untracked > 0 ? `${base}.descWithUntracked` : `${base}.desc`, { count, untrackedCount: untracked }),
    confirmLabel: tr("rightSidebar.review.discard.confirm.confirm"),
    cancelLabel: tr("rightSidebar.review.discard.confirm.cancel"),
    destructive: true,
  });
}

function isUntracked(file: ReviewFile): boolean {
  return file.status === "untracked" || reviewEvidence().untrackedFiles.includes(file.path);
}

/** `all` names the whole list, for the buttons at the bottom. */
export async function changeFiles(action: ReviewAction, files: readonly ReviewFile[], all = false): Promise<void> {
  const target = captureTarget();
  if (!target || files.length === 0) return;
  const targets = files.map((file) => ({ path: file.path, oldPath: file.oldPath, untracked: isUntracked(file) }));
  if (action === "discard") {
    const untracked = targets.filter((file) => file.untracked).length;
    if (!(await stay(confirmDiscard(all ? "section" : "file", files.length, untracked))) || !isOnScreen(target)) return;
  }
  await stay(write(`${action}:${all ? "all" : files[0]!.key}`, target, (options) => changeReviewFiles(action, targets, options)));
}

export async function changeHunk(action: ReviewAction, file: ReviewFile, diff: ReviewFileDiff, hunk: number): Promise<void> {
  const target = captureTarget();
  if (!target || !partialAllowed(diff)) return;
  if (action === "discard" && (!(await stay(confirmDiscard("hunk", 1, isUntracked(file) ? 1 : 0))) || !isOnScreen(target))) return;
  // The only hunk of a new file is the whole file.
  const whole = diff.hunks.length <= 1 && (diff.status === "added" || isUntracked(file));
  const patch = whole ? null : buildSingleHunkPatch(diff, hunk, action);
  if (!whole && !patch) return;
  await stay(write(`${action}:${file.key}:${hunk}`, target, (options) =>
    patch
      ? applyReviewHunkAction(action, patch, options)
      : changeReviewFiles(action, [{ path: file.path, oldPath: file.oldPath, untracked: isUntracked(file) }], options),
  ));
}

// ---------------------------------------------------------------------------
// Commit and push
// ---------------------------------------------------------------------------

export async function suggestMessage(): Promise<void> {
  const target = captureTarget();
  if (!target || reviewSuggesting()) return;
  const op = startGitReviewOp("suggest", target.owner, target.workspaceId, target.branch);
  const finish = (status: GitReviewOpSnapshot["status"], reason?: GitReviewOpSnapshot["reason"]) =>
    finishGitReviewOp(op, { ...opOf(target, "suggest"), status, reason, committed: false, pushed: false });
  const busy = beginGitWorkspaceBusy(target.owner, target.workspaceId);
  const evidence = reviewEvidence();
  const { includeUnstaged } = getGitCommitDraft(target.owner, target.workspaceId);
  const files = [...evidence.stagedFiles, ...(includeUnstaged ? evidence.unstagedFiles : [])];
  const diff = [evidence.stagedDiff, includeUnstaged ? evidence.unstagedDiff : ""].filter(Boolean).join("\n");
  reviewSuggesting.set(true);
  try {
    const suggestion = await stay(suggestCommitMessageAction(`${files.join("\n")}\n\n${diff}`, {
      mode: target.mode,
      creds: target.creds,
      engine: activeSession()?.engine ?? "claude-code",
      model: activeSession()?.model,
      refreshToken: refreshCurrentCredentials,
    }));
    // What the user typed meanwhile wins over a late answer.
    const wanted =
      isOnScreen(target) && getGitWorkspaceVisitSeq() === target.visit && isGitCommitDraftTokenCurrent(target.draft);
    if (wanted) setGitCommitMessageDraft(target.owner, target.workspaceId, suggestion);
    finish(wanted ? "completed" : "aborted", wanted ? undefined : "stale-discarded");
  } catch (err) {
    if (isOnScreen(target)) {
      showToast({ title: tr("rightSidebar.review.commit.suggestFailed"), description: messageOf(err), tone: "error" });
    }
    finish("failed");
  } finally {
    reviewSuggesting.set(false);
    endGitWorkspaceBusy(busy);
  }
}

function opOf(target: WriteTarget, kind: GitReviewOpSnapshot["kind"]) {
  return { kind, owner: target.owner, workspaceId: target.workspaceId, branch: target.branch };
}

function pushAbortNotice(reason: GitPushAbortReason, branch: string, afterCommit: boolean): string {
  const prefix = afterCommit ? "rsb.diff.committedPushAborted" : "rsb.diff.pushAborted";
  if (reason === "workspace-changed") return tr(`${prefix}Workspace`);
  if (reason === "branch-changed") return trVars(`${prefix}Branch`, { branch });
  if (reason === "missing-branch") return tr(afterCommit ? `${prefix}NoBranch` : "rsb.diff.pushMissingBranch");
  if (reason === "branch-verify-failed") return tr(`${prefix}VerifyFailed`);
  return tr(`${prefix}Invalid`);
}

type PushCheck = { ok: true; branch: string; workdir: string } | { ok: false; reason: GitPushAbortReason };

/** Reads the repository once more right before a push: the branch may have been switched meanwhile. */
async function checkPushTarget(target: WriteTarget): Promise<PushCheck> {
  const verify = (evidence: ReviewEvidenceResult) => {
    const folder = workFolder();
    return verifyGitPushTarget({
      capturedAuthValid: isSameAccount(target),
      capturedWorkspaceId: target.workspaceId,
      capturedWorkdir: target.workdir,
      capturedBranch: target.branch,
      capturedVisitSeq: target.visit,
      liveActiveWorkspaceId: activeWorkspaceId(),
      liveVisitSeq: getGitWorkspaceVisitSeq(),
      liveWorkspace: folder?.id === target.workspaceId ? folder : null,
      liveReviewEvidence: evidence,
    });
  };
  const before = verify(reviewEvidence());
  if (!before.ok || target.mode !== "real" || !target.creds) return before;
  let fresh: ReviewEvidenceResult;
  try {
    fresh = await stay(fetchReviewEvidence(target.creds, target.workdir, refreshCurrentCredentials));
  } catch {
    return { ok: false, reason: isSameAccount(target) ? "branch-verify-failed" : "auth-changed" };
  }
  const live = verify(reviewEvidence());
  if (!live.ok) return live;
  const after = verify(fresh);
  if (!after.ok && after.reason !== "target-invalid" && isOnScreen(target)) reviewEvidence.set(fresh);
  return after;
}

function push(target: WriteTarget, check: { branch: string; workdir: string }) {
  return pushReviewBranchAction(check.branch, {
    ...optionsOf(target),
    workdir: check.workdir,
    confirmDefaultBranch: (name) => {
      const [remote = "", ...branch] = name.split("/");
      return requestConfirm({
        testID: "confirm-dialog",
        title: tr("rightSidebar.review.push.protectedTitle"),
        description: trCount("rightSidebar.review.push.protectedDesc", reviewRepoState()?.ahead ?? 0, {
          branch: branch.join("/"),
          remote,
        }),
        confirmLabel: tr("rightSidebar.review.push.protectedConfirm"),
        cancelLabel: tr("rightSidebar.review.push.forceCancel"),
      });
    },
    confirmForce: (remoteRef, isDefaultBranch) =>
      requestConfirm({
        testID: "confirm-dialog",
        title: tr("rightSidebar.review.push.forceTitle"),
        description: [
          trCount("rightSidebar.review.push.forceDesc", Math.max(1, reviewRepoState()?.behind ?? 1), { remoteRef }),
          ...(isDefaultBranch ? [tr("rightSidebar.review.push.forceProtectedSuffix")] : []),
        ].join("\n"),
        confirmLabel: tr("rightSidebar.review.push.forceConfirm"),
        cancelLabel: tr("rightSidebar.review.push.forceCancel"),
        destructive: true,
      }),
  });
}

/** `committed` also when the push after it did not happen. */
export async function commitOrPush(kind: "commit" | "commit-push" | "push"): Promise<{ committed: boolean; done: boolean }> {
  const target = captureTarget();
  if (!target) return { committed: false, done: false };
  const op = startGitReviewOp(kind, target.owner, target.workspaceId, target.branch);
  const busy = beginGitWorkspaceBusy(target.owner, target.workspaceId);
  const finish = (
    status: GitReviewOpSnapshot["status"],
    result: Partial<Pick<GitReviewOpSnapshot, "reason" | "committed" | "pushed" | "branch">>,
  ) => finishGitReviewOp(op, { ...opOf(target, kind), status, committed: false, pushed: false, ...result });
  let committed = false;
  reviewPending.set(kind);
  reviewError.set(null);
  try {
    if (kind !== "push") {
      const draft = getGitCommitDraft(target.owner, target.workspaceId);
      const result = await stay(commitReviewChangesAction(draft.message, draft.includeUnstaged, optionsOf(target)));
      if (!result.ok) {
        if (isOnScreen(target)) reviewError.set(result.message);
        finish("failed", { reason: "commit-failed" });
        return { committed, done: false };
      }
      committed = true;
      clearGitCommitMessageIfTokenCurrent(target.draft);
      if (kind === "commit") {
        if (isOnScreen(target)) await stay(refreshReviewEvidence());
        finish("completed", { committed });
        return { committed, done: true };
      }
    }

    const check = await stay(checkPushTarget(target));
    if (!check.ok) {
      if (check.reason !== "auth-changed" && isSameAccount(target)) {
        const title = pushAbortNotice(check.reason, target.branch, committed);
        showToast({ title, tone: !committed && check.reason === "missing-branch" ? "error" : "warning" });
        const unreadable = check.reason === "target-invalid" || check.reason === "branch-verify-failed";
        if (committed && !unreadable && isOnScreen(target)) await stay(refreshReviewEvidence());
      }
      finish(committed ? "committed-push-aborted" : "aborted", { reason: check.reason, committed });
      return { committed, done: false };
    }

    const result = await stay(push(target, check));
    if (isSameAccount(target)) {
      if (result.ok) showToast({ title: tr("rightSidebar.review.push.successToast"), tone: "success" });
      else if (!result.cancelled && isOnScreen(target)) reviewError.set(result.message);
      if (isOnScreen(target)) await stay(refreshReviewEvidence());
    }
    finish(result.ok ? "completed" : "failed", {
      branch: check.branch,
      reason: result.ok ? undefined : "push-failed",
      committed,
      pushed: result.ok,
    });
    return { committed, done: result.ok };
  } catch (err) {
    if (isOnScreen(target)) reviewError.set(messageOf(err));
    finish("failed", { reason: committed || kind === "push" ? "push-failed" : "commit-failed", committed });
    return { committed, done: false };
  } finally {
    endGitWorkspaceBusy(busy);
    if (reviewPending() === kind) reviewPending.set(null);
  }
}
