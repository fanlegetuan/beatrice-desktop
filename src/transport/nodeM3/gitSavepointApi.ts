import { assertSafeRelativePath, parseAwbWorkdir, parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import { isSavepointSupportedForWorkdir, isWorktreeSupportedForWorkdir } from "../../protocol/capabilityGates";
import { reportSilentError } from "../../utils/diagnostics";
import { nodeRpc, type RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials, SavepointChangedPaths, SavepointEntry, WorkflowFileSnapshot, WorktreeDetectResult } from "../types";

function assertAwbWorkdirParts(
  rootUri: string,
  gateFn: (u: string) => { supported: boolean; reason?: string },
): { workspace: string; cwd?: string } {
  const check = gateFn(rootUri);
  if (!check.supported) {
    throw new Error(check.reason ?? "Unsupported workspace URI");
  }
  const { workspace, rel } = parseAwbWorkdir(rootUri);
  const safeRel = assertSafeRelativePath(rel, true);
  return safeRel ? { workspace, cwd: safeRel } : { workspace };
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

// --- Managed Worktrees (awb:// only, explicitly gated on ssh://) ---

export async function worktreeDetect(
  creds: AwbSessionCredentials,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<WorktreeDetectResult> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isWorktreeSupportedForWorkdir);
  const raw = await nodeRpc<Record<string, unknown>>(
    creds,
    "worktree_detect",
    { workspace, ...(cwd ? { cwd } : {}) },
    refreshToken,
  );
  return {
    gitInstalled: Boolean(raw.gitInstalled ?? raw.git_installed ?? true),
    isGitRepo: Boolean(raw.isGitRepo ?? raw.is_git_repo),
    isInsideWorktree: Boolean(raw.isInsideWorktree ?? raw.is_inside_worktree),
    repoRel: typeof raw.repo_rel === "string" ? raw.repo_rel : undefined,
  };
}

export async function worktreeBranches(
  creds: AwbSessionCredentials,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ current: string; branches: string[] }> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isWorktreeSupportedForWorkdir);
  const raw = await nodeRpc<{ current?: string; branches?: string[] }>(
    creds,
    "worktree_branches",
    { workspace, ...(cwd ? { cwd } : {}) },
    refreshToken,
  );
  const branches = Array.isArray(raw.branches) ? raw.branches : ["main"];
  return { current: raw.current || branches[0] || "main", branches };
}

export async function worktreeCreate(
  creds: AwbSessionCredentials,
  workdir: string,
  sourceBranch: string,
  refreshToken?: RefreshTokenFn,
  wantedName?: string,
): Promise<{ name: string; branch: string; rel: string }> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isWorktreeSupportedForWorkdir);
  const suggested = wantedName ? { name: wantedName } : await nodeRpc<{ name?: string }>(
    creds,
    "worktree_suggest_name",
    { workspace, ...(cwd ? { cwd } : {}) },
    refreshToken,
  ).catch((err) => {
    reportSilentError("git.suggestWorktreeName", err);
    return { name: `wt-${Date.now()}` };
  });
  const name = suggested.name || `wt-${Date.now()}`;
  const res = await nodeRpc<{ branch?: string; rel?: string }>(
    creds,
    "worktree_create",
    { workspace, ...(cwd ? { cwd } : {}), name, source_branch: sourceBranch },
    refreshToken,
  );
  return {
    name,
    branch: res.branch || `beatrice/${name}`,
    rel: res.rel || `.beatrice-worktrees/${name}`,
  };
}

// --- Savepoints / Rewind (awb:// only, explicitly gated on ssh://) ---

export async function savepointList(
  creds: AwbSessionCredentials,
  workdir: string,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<SavepointEntry[]> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  const raw = await nodeRpc<{ entries?: SavepointEntry[] }>(
    creds,
    "savepoint_list",
    { workspace, ...(cwd ? { cwd } : {}), session_id: sessionId },
    refreshToken,
  );
  return Array.isArray(raw.entries) ? raw.entries : [];
}

export type SavepointKind =
  | "turn-start"
  | "after-edit"
  | "manual"
  | "pre-rollback"
  | "rewind-blocked"
  | "rollback";

/** Records the workspace as it is now. `commit` is `null` when it equals `skipIfTreeEquals`. */
export async function savepointCapture(
  creds: AwbSessionCredentials,
  workdir: string,
  sessionId: string,
  input: { kind: SavepointKind; label: string; anchor?: string; baselineCommit?: string; skipIfTreeEquals?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ commit: string | null }> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  const res = await nodeRpc<{ commit?: string | null }>(
    creds,
    "savepoint_capture",
    {
      workspace,
      ...(cwd ? { cwd } : {}),
      session_id: sessionId,
      kind: input.kind,
      label: input.label,
      ...(input.anchor ? { anchor: input.anchor } : {}),
      ...(input.baselineCommit ? { baseline_commit: input.baselineCommit } : {}),
      ...(input.skipIfTreeEquals ? { skip_if_tree_equals: input.skipIfTreeEquals } : {}),
    },
    refreshToken,
  );
  return { commit: res.commit ?? null };
}

export async function savepointChangedPaths(
  creds: AwbSessionCredentials,
  workdir: string,
  targetCommit: string,
  refreshToken?: RefreshTokenFn,
): Promise<SavepointChangedPaths> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  return nodeRpc<SavepointChangedPaths>(
    creds,
    "savepoint_changed_paths",
    { workspace, ...(cwd ? { cwd } : {}), target_commit: targetCommit },
    refreshToken,
  );
}

export async function savepointRestore(
  creds: AwbSessionCredentials,
  workdir: string,
  sessionId: string,
  targetCommit: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  await nodeRpc(
    creds,
    "savepoint_restore",
    { workspace, ...(cwd ? { cwd } : {}), session_id: sessionId, target_commit: targetCommit },
    refreshToken,
  );
}

export async function fetchWorkspaceGitStatus(
  creds: AwbSessionCredentials,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<{
  isGitRepo: boolean;
  files: Array<{ path: string; kind: "untracked" | "added" | "modified" | "deleted" | "renamed" }>;
  truncated: boolean;
}> {
  const check = isWorktreeSupportedForWorkdir(workdir);
  if (!check.supported) {
    return { isGitRepo: false, files: [], truncated: false };
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const raw = await nodeRpc<{
    is_git_repo?: boolean;
    files?: Array<{ path?: string; kind?: string }>;
    truncated?: boolean;
  }>(creds, "git_status", { workspace, ...(rel ? { cwd: rel } : {}) }, refreshToken);
  const validKinds = new Set(["untracked", "added", "modified", "deleted", "renamed"]);
  const files = (raw.files ?? [])
    .filter((f) => typeof f.path === "string" && f.path && validKinds.has(String(f.kind)))
    .map((f) => ({
      path: String(f.path),
      kind: f.kind as "untracked" | "added" | "modified" | "deleted" | "renamed",
    }));
  return {
    isGitRepo: Boolean(raw.is_git_repo),
    files,
    truncated: Boolean(raw.truncated),
  };
}

/** Runs a positional `git` command on the Execution Node (`git_exec` RPC, gated on `awb://`). */
export async function execWorkspaceGit(
  creds: AwbSessionCredentials,
  workdir: string,
  argv: ReadonlyArray<string>,
  refreshToken?: RefreshTokenFn,
  options?: { stdin?: string; timeoutSec?: number },
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isWorktreeSupportedForWorkdir);
  const res = await nodeRpc<{ exitCode?: number; stdoutBase64?: string; stderr?: string }>(
    creds,
    "git_exec",
    {
      workspace,
      ...(cwd ? { cwd } : {}),
      argv: [...argv],
      ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
      ...(options?.timeoutSec ? { timeout_sec: options.timeoutSec } : {}),
    },
    refreshToken,
  );
  let stdout = "";
  if (typeof res.stdoutBase64 === "string" && res.stdoutBase64.trim()) {
    try {
      stdout = decodeBase64Utf8(res.stdoutBase64);
    } catch {
      stdout = res.stdoutBase64;
    }
  }
  return {
    exitCode: typeof res.exitCode === "number" ? res.exitCode : 128,
    stdout,
    stderr: String(res.stderr ?? ""),
  };
}

/** Runs batched `git` commands on the Execution Node (`git_exec` RPC `commands[]`, gated on `awb://`). */
export async function execWorkspaceGitBatch(
  creds: AwbSessionCredentials,
  workdir: string,
  commands: ReadonlyArray<{ argv: ReadonlyArray<string>; stdin?: string; timeout_sec?: number }>,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ exitCode: number; stdout: string; stderr: string }>> {
  // The server answers a single command without the list around it (`git_exec.py` `run_git_exec`).
  if (commands.length === 1) {
    const [{ argv, stdin, timeout_sec }] = commands as [(typeof commands)[0]];
    return [await execWorkspaceGit(creds, workdir, argv, refreshToken, { stdin, timeoutSec: timeout_sec })];
  }
  if (commands.length === 0) return [];
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isWorktreeSupportedForWorkdir);
  const res = await nodeRpc<{
    results?: Array<{ exitCode?: number; stdoutBase64?: string; stderr?: string }>;
  }>(
    creds,
    "git_exec",
    {
      workspace,
      commands: commands.map((cmd) => ({
        ...(cwd ? { cwd } : {}),
        argv: [...cmd.argv],
        ...(cmd.stdin !== undefined ? { stdin: cmd.stdin } : {}),
        ...(cmd.timeout_sec ? { timeout_sec: cmd.timeout_sec } : {}),
      })),
    },
    refreshToken,
  );
  // Without an answer to each nobody knows which of them ran.
  if (res.results?.length !== commands.length) throw new Error("the server answered another number of git commands");
  return res.results.map((item) => {
    let stdout = "";
    if (typeof item.stdoutBase64 === "string" && item.stdoutBase64.trim()) {
      try {
        stdout = decodeBase64Utf8(item.stdoutBase64);
      } catch {
        stdout = item.stdoutBase64;
      }
    }
    return {
      exitCode: typeof item.exitCode === "number" ? item.exitCode : 128,
      stdout,
      stderr: String(item.stderr ?? ""),
    };
  });
}

/** Adds a note without files to the session's chain (`savepoint_marker` RPC, gated on `awb://`). */
export async function savepointMarker(
  creds: AwbSessionCredentials,
  workdir: string,
  sessionId: string,
  input: { kind: SavepointKind; label: string; anchor?: string; extraMeta?: Record<string, unknown> },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  await nodeRpc(
    creds,
    "savepoint_marker",
    {
      workspace,
      ...(cwd ? { cwd } : {}),
      session_id: sessionId,
      kind: input.kind,
      label: input.label,
      ...(input.anchor ? { anchor: input.anchor } : {}),
      ...(input.extraMeta ? { extra_meta: input.extraMeta } : {}),
    },
    refreshToken,
  );
}

/** Deletes ALL savepoints of the session: the node has no way to remove a single one (`savepoint_delete`). */
export async function savepointDeleteAll(
  creds: AwbSessionCredentials,
  workdir: string,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const { workspace, cwd } = assertAwbWorkdirParts(workdir, isSavepointSupportedForWorkdir);
  await nodeRpc(creds, "savepoint_delete", { workspace, ...(cwd ? { cwd } : {}), session_id: sessionId }, refreshToken);
}

/** Fetches interrupted session IDs eligible for one-click resume (`session_interrupted_resume_candidates` RPC). */

// --- P1-Wave 2 & 3 Node RPCs (Scheduler Host, Task Output, Workflow Progress, FS Tree/Stat) ---

/** Checks shell syntax (`shell -n`) on an `awb://` workspace (`workspace_exec_syntax` RPC; strictly rejects `ssh://`). */
export async function execWorkspaceShellSyntax(
  creds: AwbSessionCredentials,
  workdir: string,
  cmd: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ exitCode: number; stderr: string; timedOut: boolean; spawnError?: string }> {
  if (parseSshProjectWorkingDir(workdir)) {
    throw new Error("pre-run hook is not supported for SSH projects yet");
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const res = await nodeRpc<{
    exitCode?: number;
    stderr?: string;
    timedOut?: boolean;
    spawnError?: string;
  }>(
    creds,
    "workspace_exec_syntax",
    { workspace, cmd, ...(rel ? { cwd: rel } : {}) },
    refreshToken,
  );
  return {
    exitCode: typeof res.exitCode === "number" ? res.exitCode : 128,
    stderr: String(res.stderr ?? ""),
    timedOut: Boolean(res.timedOut),
    spawnError: typeof res.spawnError === "string" && res.spawnError ? res.spawnError : undefined,
  };
}

/** Runs a single-shot shell script or pre-run hook on an `awb://` workspace (`workspace_exec` RPC; strictly rejects `ssh://`). */
export async function execWorkspaceShell(
  creds: AwbSessionCredentials,
  workdir: string,
  cmd: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ exitCode: number; stdout: string; stderr: string; stderrTail: string; timedOut: boolean; error?: string }> {
  if (parseSshProjectWorkingDir(workdir)) {
    throw new Error("script execution is not supported for SSH projects yet");
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const res = await nodeRpc<Record<string, unknown>>(
    creds,
    "workspace_exec",
    { workspace, cmd, ...(rel ? { cwd: rel } : {}), stderr_tail_bytes: 4096 },
    refreshToken,
  );
  const spawnError = res.spawnError ? String(res.spawnError) : undefined;
  return {
    exitCode: typeof res.exitCode === "number" ? res.exitCode : spawnError ? 1 : 0,
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
    stderrTail: String(res.stderrTail ?? res.stderr ?? spawnError ?? ""),
    timedOut: Boolean(res.timedOut),
    error: spawnError ?? (res.error ? String(res.error) : undefined),
  };
}

/** Fetches live background bash output tail (`task_output_get` RPC, default 64 KiB). */
export async function fetchTaskOutput(
  creds: AwbSessionCredentials,
  taskId: string,
  path: string,
  tailBytes = 65536,
  refreshToken?: RefreshTokenFn,
): Promise<{ path: string; size: number; truncated: boolean; content: string } | null> {
  const res = await nodeRpc<{
    output?: { path?: string; size?: number; truncated?: boolean; content?: string } | null;
  }>(
    creds,
    "task_output_get",
    { task_id: taskId, path, tail_bytes: tailBytes },
    refreshToken,
  );
  if (!res.output) return null;
  return {
    path: String(res.output.path ?? path),
    size: typeof res.output.size === "number" ? res.output.size : 0,
    truncated: Boolean(res.output.truncated),
    content: String(res.output.content ?? ""),
  };
}

/** The engine's own record of a workflow (`workflow_progress_get` RPC); `null` while there is none. */
export async function fetchWorkflowProgress(
  creds: AwbSessionCredentials,
  sessionId: string,
  taskId: string,
  sdkSessionId?: string,
  refreshToken?: RefreshTokenFn,
): Promise<WorkflowFileSnapshot | null> {
  const res = await nodeRpc<{ progress?: WorkflowFileSnapshot | null }>(
    creds,
    "workflow_progress_get",
    {
      session_id: sessionId,
      task_id: taskId,
      ...(sdkSessionId ? { sdk_session_id: sdkSessionId } : {}),
    },
    refreshToken,
  );
  const progress = res.progress;
  if (!progress || typeof progress !== "object") return null;
  // Written by the engine while it runs: a half-written record may lack its lists.
  return {
    ...progress,
    agents: Array.isArray(progress.agents) ? progress.agents : [],
    phases: Array.isArray(progress.phases) ? progress.phases.filter((phase) => Boolean(phase?.title)) : [],
  };
}
