/**
 * INPUT:  Account owner namespace, workspace ID, user edits to Git commit messages &
 *         include-unstaged flags, workspace navigation events, and async Git review op lifecycles.
 * OUTPUT: Zero-cycle leaf store (`getGitCommitDraft`, `setGitCommitMessageDraft`,
 *         `setGitCommitIncludeUnstaged`, `captureGitCommitDraftToken`,
 *         `isGitCommitDraftTokenCurrent`, `clearGitCommitMessageIfTokenCurrent`,
 *         `clearGitCommitDraftForWorkspace`, `resetAllGitCommitDrafts`,
 *         `beginGitWorkspaceBusy` / `endGitWorkspaceBusy` / `isGitWorkspaceBusy`,
 *         `recordGitWorkspaceVisit` / `getGitWorkspaceVisitSeq`, `lastGitReviewOp`).
 * POS:    Domain leaf store (`src/state/gitCommitDraftStore.ts`), zero upward imports into
 *         `src/state/app/*` or `src/features/*` to preserve an acyclic DAG.
 */
import { signal } from "nsh";
import { perWindow } from "./windowState";

export interface GitCommitDraftEntry {
  message: string;
  includeUnstaged: boolean;
}

export interface GitCommitDraftToken {
  readonly scopeKey: string;
  readonly storeEpoch: number;
  readonly generation: number;
}

export type GitPushAbortReason =
  | "auth-changed"
  | "workspace-changed"
  | "target-invalid"
  | "missing-branch"
  | "branch-changed"
  | "branch-verify-failed";

export interface GitReviewOpSnapshot {
  readonly seq: number;
  readonly kind: "commit" | "commit-push" | "push" | "suggest";
  readonly owner: string;
  readonly workspaceId: string;
  readonly branch: string;
  readonly status: "in-flight" | "completed" | "committed-push-aborted" | "failed" | "aborted";
  readonly reason?: GitPushAbortReason | "commit-failed" | "push-failed" | "stale-discarded";
  readonly committed: boolean;
  readonly pushed: boolean;
}

const draftsByScope = new Map<string, GitCommitDraftEntry>();
const generationsByScope = new Map<string, number>();
const busyCountByScope = new Map<string, number>();

let storeEpoch = 0;
const visits = perWindow(() => ({ workspaceId: "", count: 0 }));
let reviewOpSeq = 0;

/** Reactive tick bumped whenever any draft or per-workspace busy count changes. */
export const gitCommitDraftVersion = signal(0);

/** Deterministic latest Git review write/suggest operation status for UI & formal regression assertions. */
export const lastGitReviewOp = signal<GitReviewOpSnapshot | null>(null);

function bumpVersion(): void {
  gitCommitDraftVersion.set(gitCommitDraftVersion() + 1);
}

export function makeGitCommitDraftScopeKey(owner: string, workspaceId: string): string {
  return `${owner || "anon"}::${workspaceId || ""}`;
}

export function getGitCommitDraft(owner: string, workspaceId: string): GitCommitDraftEntry {
  gitCommitDraftVersion();
  if (!workspaceId) return { message: "", includeUnstaged: true };
  const entry = draftsByScope.get(makeGitCommitDraftScopeKey(owner, workspaceId));
  return entry
    ? { message: entry.message, includeUnstaged: entry.includeUnstaged }
    : { message: "", includeUnstaged: true };
}

export function setGitCommitMessageDraft(
  owner: string,
  workspaceId: string,
  message: string,
): void {
  if (!workspaceId) return;
  const key = makeGitCommitDraftScopeKey(owner, workspaceId);
  const prev = draftsByScope.get(key);
  const includeUnstaged = prev?.includeUnstaged ?? true;
  if (message.length === 0 && includeUnstaged === true) {
    draftsByScope.delete(key);
  } else {
    draftsByScope.set(key, { message, includeUnstaged });
  }
  generationsByScope.set(key, (generationsByScope.get(key) ?? 0) + 1);
  bumpVersion();
}

export function setGitCommitIncludeUnstaged(
  owner: string,
  workspaceId: string,
  includeUnstaged: boolean,
): void {
  if (!workspaceId) return;
  const key = makeGitCommitDraftScopeKey(owner, workspaceId);
  const prev = draftsByScope.get(key);
  const message = prev?.message ?? "";
  if (message.length === 0 && includeUnstaged === true) {
    draftsByScope.delete(key);
  } else {
    draftsByScope.set(key, { message, includeUnstaged });
  }
  bumpVersion();
}

export function captureGitCommitDraftToken(
  owner: string,
  workspaceId: string,
): GitCommitDraftToken {
  const scopeKey = makeGitCommitDraftScopeKey(owner, workspaceId);
  return {
    scopeKey,
    storeEpoch,
    generation: generationsByScope.get(scopeKey) ?? 0,
  };
}

export function isGitCommitDraftTokenCurrent(token: GitCommitDraftToken): boolean {
  if (!token.scopeKey || token.scopeKey.endsWith("::")) return false;
  if (token.storeEpoch !== storeEpoch) return false;
  return (generationsByScope.get(token.scopeKey) ?? 0) === token.generation;
}

/**
 * Clears ONLY the originating scope's commit message when its draft token is still current
 * (same account epoch and no newer manual edit on that workspace). Preserves `includeUnstaged`
 * preference and NEVER touches any other workspace's or account's draft.
 */
export function clearGitCommitMessageIfTokenCurrent(token: GitCommitDraftToken): boolean {
  if (!isGitCommitDraftTokenCurrent(token)) return false;
  const prev = draftsByScope.get(token.scopeKey);
  if (!prev) return false;
  if (prev.includeUnstaged === true) {
    draftsByScope.delete(token.scopeKey);
  } else {
    draftsByScope.set(token.scopeKey, { message: "", includeUnstaged: prev.includeUnstaged });
  }
  generationsByScope.set(token.scopeKey, (generationsByScope.get(token.scopeKey) ?? 0) + 1);
  bumpVersion();
  return true;
}

export function clearGitCommitDraftForWorkspace(owner: string, workspaceId: string): void {
  if (!workspaceId) return;
  const key = makeGitCommitDraftScopeKey(owner, workspaceId);
  draftsByScope.delete(key);
  generationsByScope.set(key, (generationsByScope.get(key) ?? 0) + 1);
  busyCountByScope.delete(key);
  bumpVersion();
}

export function beginGitWorkspaceBusy(owner: string, workspaceId: string): string {
  const key = makeGitCommitDraftScopeKey(owner, workspaceId);
  busyCountByScope.set(key, (busyCountByScope.get(key) ?? 0) + 1);
  bumpVersion();
  return key;
}

export function endGitWorkspaceBusy(scopeKey: string): void {
  const prev = busyCountByScope.get(scopeKey) ?? 0;
  if (prev <= 1) {
    busyCountByScope.delete(scopeKey);
  } else {
    busyCountByScope.set(scopeKey, prev - 1);
  }
  bumpVersion();
}

export function isGitWorkspaceBusy(owner: string, workspaceId: string): boolean {
  gitCommitDraftVersion();
  if (!workspaceId) return false;
  return (busyCountByScope.get(makeGitCommitDraftScopeKey(owner, workspaceId)) ?? 0) > 0;
}

/**
 * Records a workspace transition so in-flight `commit-push` flows detect BOTH `A -> B`
 * AND `A -> B -> A` (switching away and returning before the commit settled).
 */
export function recordGitWorkspaceVisit(workspaceId: string): number {
  const at = visits();
  if (workspaceId !== at.workspaceId) {
    at.workspaceId = workspaceId;
    at.count += 1;
  }
  return at.count;
}

/** Each window goes its own way. */
export const getGitWorkspaceVisitSeq = (): number => visits().count;

export function startGitReviewOp(
  kind: GitReviewOpSnapshot["kind"],
  owner: string,
  workspaceId: string,
  branch: string,
): number {
  const seq = ++reviewOpSeq;
  lastGitReviewOp.set({
    seq,
    kind,
    owner,
    workspaceId,
    branch,
    status: "in-flight",
    committed: false,
    pushed: false,
  });
  return seq;
}

export function finishGitReviewOp(
  seq: number,
  snapshot: Omit<GitReviewOpSnapshot, "seq">,
): void {
  const current = lastGitReviewOp();
  if (current && current.seq > seq) return;
  lastGitReviewOp.set({ seq, ...snapshot });
}

export function resetAllGitCommitDrafts(): void {
  storeEpoch += 1;
  const at = visits();
  at.workspaceId = "";
  at.count += 1;
  draftsByScope.clear();
  generationsByScope.clear();
  busyCountByScope.clear();
  lastGitReviewOp.set(null);
  bumpVersion();
}
