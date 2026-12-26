/**
 * [INPUT]:  Workspace/window file browser navigation, savepoint CRUD, Git branch switches, review evidence refreshes, and SSH host management.
 * [OUTPUT]: `workspaceWindowReads`, `emptyReviewEvidence`, `refreshActiveWorktreeInfo`, savepoint/branch/file/review/SSH host actions.
 * [POS]:    `src/state/app/`, leaf slice re-exported by `src/state/app/workspaceActions.ts`.
 */
import { inEveryWindow, perWindow, stay, thisWindow } from "../windowState";
import { isWorktreeSupportedForWorkdir } from "../../protocol/capabilityGates";
import { isChinese, tr } from "../../i18n";
import { showToast } from "../../utils/toast";
import { getDemoSavedFileContent, resolveFileEditorScope, setDemoSavedFileContent, syncLoadedFileContent } from "../fileEditorDraftStore";
import { getDemoFileContents, getDemoFsTree, getDemoReviewEvidence } from "../../transport/demoDefaults";
import {
  addSshHost,
  fetchReviewEvidence,
  listSshHosts,
  listWorkspaceDir,
  removeSshHost,
} from "../../transport/nodeClient";
import { execWorkspaceGit, fetchWorkspaceGitStatus, readRepoState, updateNodeSshHost } from "../../transport/nodeM3Client";
import { readFileToShow } from "./fileToShow";
import { recordClientLog, reportSilentError } from "../diagnosticsStore";
import { recordGitWorkspaceVisit } from "../gitCommitDraftStore";
import {
  captureSavepointAction,
  deleteSavepointAction,
  loadSavepointsAction,
  previewSavepointAction,
  refreshWorktreeForWorkspace,
  restoreSavepointAction,
} from "../m3Store";
import type {
  ReviewEvidenceResult,
  SshHostItem,
  WorkspaceFsEntry,
  WorkspaceGitStatusFile,
} from "../../transport/types";
import type { GitRepoState } from "../../protocol/gitOutput";
import {
  credentials,
  connectionMode,
  sshHosts,
  sessions,
  activeSession,
  activeWorkspace,
  activeWorkspaceId,
  workFolder,
  syncRealPersistence,
  reviewEvidence,
  reviewLoading,
  reviewRepoState,
  gitStatusFiles,
  filesDirPath,
  filesEntries,
  filesLoadError,
  selectedFilePath,
  selectedFileContent,
  selectedFileLoading,
  selectedFileFetchingLarge,
  selectedFileLoadError,
  selectedFileReadOnlyReason,
  getAuthEpoch,
  isAuthEpochCurrent,
  registerAccountResetHook,
  refreshCurrentCredentials,
} from "./coreSignals";
import { messageOf } from "../../utils/errors";

/** Counts what is read, so that a late answer is known; `evidenceOf`: the folder the evidence on screen is about. */
export const workspaceWindowReads = perWindow(() => ({ evidence: 0, evidenceOf: "", dir: 0, file: 0 }));
const reads = workspaceWindowReads;

registerAccountResetHook(() => {
  const own = reads();
  own.evidence += 1;
  own.dir += 1;
  own.file += 1;
});

export function emptyReviewEvidence(disabledReason?: string) {
  return {
    isGitRepo: false,
    dirty: false,
    branch: "",
    stagedFiles: [] as string[],
    unstagedFiles: [] as string[],
    untrackedFiles: [] as string[],
    stagedDiff: "",
    unstagedDiff: "",
    ...(disabledReason ? { disabledReason } : {}),
  };
}

export async function refreshActiveWorktreeInfo(): Promise<void> {
  const ws = activeWorkspace();
  if (!ws) return;
  await stay(refreshWorktreeForWorkspace(connectionMode(), credentials(), ws.rootUri, refreshCurrentCredentials));
}

export async function captureActiveSavepoint(label: string): Promise<void> {
  const ws = workFolder();
  const sess = activeSession();
  if (!ws || !sess) return;
  await stay(captureSavepointAction(
    connectionMode(),
    credentials(),
    ws.rootUri,
    sess.serverSessionId || sess.id,
    label,
    refreshCurrentCredentials,
  ));
}

export async function previewActiveSavepoint(commit: string): Promise<void> {
  const ws = workFolder();
  if (!ws) return;
  await stay(previewSavepointAction(connectionMode(), credentials(), ws.rootUri, commit, refreshCurrentCredentials));
}

export async function deleteActiveSavepoint(commit: string): Promise<void> {
  const ws = workFolder();
  const sess = activeSession();
  if (!ws || !sess) return;
  await stay(deleteSavepointAction(
    connectionMode(),
    credentials(),
    ws.rootUri,
    sess.serverSessionId || sess.id,
    commit,
    refreshCurrentCredentials,
  ));
}

/** Another branch is checked out: reads its files and Git state in every window that shows the folder. */
async function showFolderAgain(rootUri: string): Promise<void> {
  const read: Array<Promise<void>> = [];
  inEveryWindow(() => {
    if (workFolder()?.rootUri !== rootUri) return;
    const here = thisWindow();
    void navigateFilesDir(filesDirPath()).then(() =>
      here(() => {
        // The folder may not exist on this branch.
        if (filesLoadError() && filesDirPath()) void navigateFilesDir("");
      }),
    );
    if (selectedFilePath()) void openWorkspaceFile(selectedFilePath());
    read.push(refreshReviewEvidence());
  });
  await stay(Promise.all(read));
}

/** `create` starts the branch from the commit that is checked out. */
export async function switchWorkspaceGitBranch(
  branch: string,
  create = false,
): Promise<{ ok: boolean; message: string }> {
  const clean = branch.trim();
  const ws = workFolder();
  if (!clean || !ws) return { ok: false, message: "无效分支名" };
  if (ws.kind === "ssh" || ws.rootUri.startsWith("ssh://")) {
    return { ok: false, message: "SSH 远端工作区不支持本地 Git 分支切换" };
  }
  const creds = credentials();
  if (connectionMode() === "demo" || !creds) {
    reviewEvidence.update((ev) => ({ ...ev, branch: clean }));
    return { ok: true, message: `已切换分支至 ${clean}` };
  }
  const epoch = getAuthEpoch();
  const task = activeSession();
  const res = await stay(execWorkspaceGit(
    creds,
    ws.rootUri,
    // `checkout` is refused by the node; `--no-guess` keeps a typo from creating a branch.
    create ? ["switch", "--no-guess", "-c", clean] : ["switch", "--no-guess", "--", clean],
    refreshCurrentCredentials,
  ));
  if (res.exitCode !== 0) {
    return { ok: false, message: res.stderr || `git switch ${clean} 失败 (${res.exitCode})` };
  }
  // The task's own worktree is on this branch from now on.
  if (task?.worktreeBranch && isAuthEpochCurrent(epoch)) {
    sessions.set(sessions().map((s) => (s.id === task.id ? { ...s, worktreeBranch: clean } : s)));
    syncRealPersistence(task.id);
  }
  if (isAuthEpochCurrent(epoch)) await stay(showFolderAgain(ws.rootUri));
  return { ok: true, message: `已切换分支至 ${clean}` };
}

export async function restoreActiveSavepoint(commit: string): Promise<void> {
  const ws = workFolder();
  const sess = activeSession();
  if (!ws || !sess) return;
  await stay(restoreSavepointAction(
    connectionMode(),
    credentials(),
    ws.rootUri,
    sess.serverSessionId || sess.id,
    commit,
    refreshCurrentCredentials,
  ));
}

export async function navigateFilesDir(relPath: string): Promise<void> {
  const own = reads();
  const seq = ++own.dir;
  const clean = relPath.replace(/^\/+|\/+$/g, "");
  filesDirPath.set(clean);
  filesLoadError.set(null);
  if (connectionMode() === "demo") {
    filesEntries.set([...(getDemoFsTree()[clean] ?? [])]);
    return;
  }
  // Clear previous directory/workspace entries immediately so switching workspaces never flashes stale files.
  filesEntries.set([]);
  const creds = credentials();
  const ws = workFolder();
  if (!creds || !ws) return;
  const here = thisWindow();
  const epoch = getAuthEpoch();
  const show = (entries: WorkspaceFsEntry[], error: string | null) =>
    here(() => {
      if (seq !== own.dir || activeWorkspaceId() !== ws.id || !isAuthEpochCurrent(epoch)) return;
      filesEntries.set(entries);
      filesLoadError.set(error);
    });
  try {
    show(await stay(listWorkspaceDir(creds, ws.rootUri, clean, refreshCurrentCredentials)), null);
  } catch (err) {
    show([], messageOf(err));
  }
}

/** Clears the active file preview selection and invalidates any in-flight `openWorkspaceFile` read. */
export function clearSelectedWorkspaceFile(): void {
  reads().file += 1;
  selectedFileLoading.set(false);
  selectedFileFetchingLarge.set(false);
  selectedFileLoadError.set(null);
  selectedFileReadOnlyReason.set(null);
  selectedFilePath.set("");
  selectedFileContent.set("");
}

export async function openWorkspaceFile(relPath: string): Promise<void> {
  const own = reads();
  const seq = ++own.file;
  const here = thisWindow();
  const ws = workFolder();
  const scope = resolveFileEditorScope(ws, relPath);
  selectedFilePath.set(relPath);
  selectedFileContent.set("");
  selectedFileLoadError.set(null);
  selectedFileReadOnlyReason.set(null);
  selectedFileFetchingLarge.set(false);
  if (connectionMode() === "demo") {
    selectedFileLoading.set(false);
    const saved = getDemoSavedFileContent(scope.workspaceId, relPath, scope.rootUri);
    const content =
      saved !== null
        ? saved
        : (getDemoFileContents()[relPath] ?? `// Preview of ${relPath}\n(Simulated workspace file in Demo mode)`);
    syncLoadedFileContent(scope, content);
    selectedFileContent.set(content);
    return;
  }
  const creds = credentials();
  if (!creds || !ws) {
    selectedFileLoading.set(false);
    return;
  }
  const targetWsId = ws.id;
  const targetRootUri = ws.rootUri;
  const epoch = getAuthEpoch();
  /** Only while the same file is still open there. */
  const show = (change: () => void) =>
    here(() => {
      const same = seq === own.file && activeWorkspaceId() === targetWsId && (workFolder()?.rootUri ?? "") === targetRootUri && selectedFilePath() === relPath;
      if (same && isAuthEpochCurrent(epoch)) change();
    });
  selectedFileLoading.set(true);
  try {
    const file = await stay(readFileToShow(creds, targetRootUri, relPath, refreshCurrentCredentials, () => show(() => selectedFileFetchingLarge.set(true))));
    show(() => {
      if (!file.readOnly) syncLoadedFileContent(scope, file.content);
      selectedFileReadOnlyReason.set(file.readOnly);
      selectedFileContent.set(file.content);
    });
  } catch (err) {
    show(() => {
      selectedFileLoadError.set(messageOf(err));
      selectedFileContent.set("");
    });
  }
  show(() => {
    selectedFileFetchingLarge.set(false);
    selectedFileLoading.set(false);
  });
}

export async function refreshReviewEvidence(): Promise<void> {
  if (connectionMode() === "demo") {
    reviewEvidence.set({ ...getDemoReviewEvidence() });
    gitStatusFiles.set([
      { path: "src/agent/codexRuntime.ts", kind: "added" },
      { path: "src/transport/wsAdapter.ts", kind: "modified" },
    ]);
    return;
  }
  const creds = credentials();
  const ws = workFolder();
  const own = reads();
  const seq = ++own.evidence;
  const show = (evidence: ReviewEvidenceResult, repo: GitRepoState | null, files: WorkspaceGitStatusFile[]) => {
    reviewEvidence.set(evidence);
    reviewRepoState.set(repo);
    gitStatusFiles.set(files);
  };
  // Another folder's branch and changes must not show; the same folder's stay until the new ones are read.
  if (own.evidenceOf !== (ws?.rootUri ?? "") || !creds) show(emptyReviewEvidence(), null, []);
  own.evidenceOf = ws?.rootUri ?? "";
  reviewLoading.set(Boolean(creds && ws));
  if (!creds || !ws) return;
  const here = thisWindow();
  const epoch = getAuthEpoch();
  const folder = { creds, workdir: ws.rootUri, refreshToken: refreshCurrentCredentials };
  const [evidence, repo, status] = await stay(Promise.all([
    // What changed is known without it: the file tree goes on when only the diffs cannot be read.
    fetchReviewEvidence(creds, ws.rootUri, refreshCurrentCredentials).catch((err: unknown) => emptyReviewEvidence(messageOf(err))),
    isWorktreeSupportedForWorkdir(ws.rootUri).supported
      ? readRepoState(folder).catch((err) => {
          reportSilentError("review.readRepoState", err);
          return null;
        })
      : null,
    fetchWorkspaceGitStatus(creds, ws.rootUri, refreshCurrentCredentials).catch((err) => {
      reportSilentError("review.gitStatus", err);
      return { isGitRepo: false, files: [], truncated: false };
    }),
  ]));
  here(() => {
    if (seq !== own.evidence) return;
    reviewLoading.set(false);
    if (activeWorkspaceId() === ws.id && isAuthEpochCurrent(epoch)) show(evidence, repo, status.files);
  });
}

/** Something changed files: of whichever project, those on screen are read again. */
export const refreshReviewEverywhere = (): void => inEveryWindow(() => void refreshReviewEvidence());

export async function createSshHost(host: {
  id: string;
  host: string;
  port: number;
  user: string;
  auth: "key" | "password";
  secret: string;
}): Promise<void> {
  if (connectionMode() === "demo") {
    sshHosts.set([...sshHosts().filter((h) => h.id !== host.id), { id: host.id, host: host.host, port: host.port, user: host.user, auth: host.auth }]);
    return;
  }
  const creds = credentials();
  if (!creds) return;
  await stay(addSshHost(creds, host, refreshCurrentCredentials));
  sshHosts.set(await stay(listSshHosts(creds, refreshCurrentCredentials)));
}

export async function refreshSshHosts(): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return;
  const epoch = getAuthEpoch();
  const hosts = await stay(listSshHosts(creds, refreshCurrentCredentials));
  if (isAuthEpochCurrent(epoch)) sshHosts.set(hosts);
}

/** Its name may change too. Without `secret` the stored key or password stays. */
export async function updateSshHost(id: string, host: SshHostItem & { secret?: string }): Promise<void> {
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    await stay(updateNodeSshHost(creds, { ...host, id, new_id: host.id }, refreshCurrentCredentials));
    await stay(refreshSshHosts());
    return;
  }
  const { secret: _secret, ...shown } = host;
  sshHosts.set(sshHosts().map((item) => (item.id === id ? shown : item)));
}

export async function deleteSshHost(id: string): Promise<void> {
  if (connectionMode() === "demo") {
    sshHosts.set(sshHosts().filter((h) => h.id !== id));
    return;
  }
  const creds = credentials();
  if (!creds) return;
  await stay(removeSshHost(creds, id, refreshCurrentCredentials));
  sshHosts.set(await stay(listSshHosts(creds, refreshCurrentCredentials)));
}
