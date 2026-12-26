/**
 * [INPUT]:  Execution Node worktree/savepoint/upload RPCs and workspace selection changes.
 * [OUTPUT]: Worktree detection/branch/creation, composer local file upload, and Git savepoint signals & actions for `m3Store.ts`.
 * [POS]:    `src/state/`.
 */
import { Picker, signal } from "nsh";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import type { WorktreeDetectSnapshot } from "./models/worktreeQueueModel";
import { perWindow, thisWindow, windowSignal } from "./windowState";
import { reportSilentError } from "./diagnosticsStore";
import { tr } from "../i18n";
import { messageOf } from "../utils/errors";
import { showToast } from "../utils/toast";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  savepointCapture,
  savepointChangedPaths,
  savepointDeleteAll,
  savepointList,
  savepointRestore,
  worktreeBranches,
  worktreeCreate,
  worktreeDetect,
} from "../transport/nodeM3Client";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  SavepointChangedPaths,
  SavepointEntry,
} from "../transport/types";
import type { PictureFile } from "./models/pictureFileModel";

export const worktreeBranch = windowSignal("main", "");
export const worktreeBranchesList = windowSignal<string[]>(["main"], []);
export const worktreeBranchesCurrent = windowSignal<string | null>("main", null);
export const worktreeBranchesLoading = windowSignal(false);
export const worktreeBranchesFailed = windowSignal(false);
export const worktreeDetectLoading = windowSignal(false);
export const worktreeDetectData = windowSignal<WorktreeDetectSnapshot | null>(null);
export const worktreeCreatingBranch = windowSignal<string | null>(null);
export const worktreeEligible = windowSignal(true);

// --- Savepoints ---
export const savepointsBySession = signal<Record<string, SavepointEntry[]>>({});
export const savepointPreview = windowSignal<{ commit: string; diff: SavepointChangedPaths } | null>(null);
export const savepointStatusMessage = windowSignal<string | null>(null);

/** Counts them, so that a late answer about another folder is known. */
const worktreeReads = perWindow(() => ({ detect: 0, branches: 0 }));

export function resetM3WorktreeSavepointState(): void {
  worktreeReads().detect += 1;
  worktreeReads().branches += 1;
  worktreeBranch.set("");
  worktreeBranchesList.set([]);
  worktreeBranchesCurrent.set(null);
  worktreeBranchesLoading.set(false);
  worktreeBranchesFailed.set(false);
  worktreeDetectLoading.set(false);
  worktreeDetectData.set(null);
  worktreeCreatingBranch.set(null);
  worktreeEligible.set(false);
  savepointsBySession.set({});
  savepointPreview.set(null);
  savepointStatusMessage.set(null);
}

export async function refreshWorktreeBranchesAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const here = thisWindow();
  const reads = worktreeReads();
  const bSeq = ++reads.branches;
  const epoch = getAuthEpoch();
  if (!workdir || workdir.startsWith("ssh://") || workdir === "awb://default") return;
  if (mode === "demo" || !creds) {
    worktreeBranchesLoading.set(false);
    worktreeBranchesFailed.set(false);
    worktreeBranchesList.set(["main", "feat/nsh-parity", "release/v0.2"]);
    worktreeBranchesCurrent.set("main");
    if (!worktreeBranch()) worktreeBranch.set("main");
    return;
  }
  worktreeBranchesLoading.set(true);
  worktreeBranchesFailed.set(false);
  const isCurrent = () => bSeq === reads.branches && isAuthEpochCurrent(epoch);
  try {
    const br = await worktreeBranches(creds, workdir, refreshToken);
    if (!isCurrent()) return;
    here(() => {
      worktreeBranchesList.set(br.branches);
      worktreeBranchesCurrent.set(br.current || null);
      if (!worktreeBranch() && br.current) worktreeBranch.set(br.current);
      worktreeBranchesFailed.set(false);
    });
  } catch (err) {
    if (!isCurrent()) return;
    reportSilentError("m3Store.worktreeBranches", err);
    here(() => worktreeBranchesFailed.set(true));
  } finally {
    if (isCurrent()) here(() => worktreeBranchesLoading.set(false));
  }
}

export async function refreshWorktreeForWorkspace(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  // Render fence (upstream WorktreeChipsRow / useWorktreeQueries): clear previous workspace snapshot
  // before probing the newly selected directory so stale branches/detectData never leak across repos.
  const here = thisWindow();
  const reads = worktreeReads();
  const seq = ++reads.detect;
  const epoch = getAuthEpoch();
  reads.branches += 1;
  worktreeDetectData.set(null);
  worktreeBranch.set("");
  worktreeBranchesList.set([]);
  worktreeBranchesCurrent.set(null);
  worktreeBranchesFailed.set(false);
  worktreeBranchesLoading.set(false);

  if (!workdir || workdir.startsWith("ssh://") || workdir === "awb://default") {
    worktreeDetectLoading.set(false);
    worktreeEligible.set(false);
    return;
  }
  if (mode === "demo" || !creds) {
    worktreeDetectLoading.set(false);
    worktreeDetectData.set({
      gitInstalled: true,
      isGitRepo: true,
      isInsideWorktree: false,
      currentBranch: "main",
      repoRoot: workdir,
    });
    worktreeEligible.set(true);
    worktreeBranchesList.set(["main", "feat/nsh-parity", "release/v0.2"]);
    worktreeBranchesCurrent.set("main");
    worktreeBranch.set("main");
    worktreeBranchesFailed.set(false);
    return;
  }
  worktreeDetectLoading.set(true);
  const isCurrent = () => seq === reads.detect && isAuthEpochCurrent(epoch);
  try {
    const { gitInstalled, isGitRepo, isInsideWorktree, repoRel } = await worktreeDetect(
      creds,
      workdir,
      refreshToken,
    );
    if (!isCurrent()) return;
    const isRepo = gitInstalled && isGitRepo;
    const ok = isRepo && !isInsideWorktree;
    const about = { gitInstalled, isGitRepo, isInsideWorktree };
    here(() => {
      worktreeDetectData.set({
        ...about,
        currentBranch: null,
        repoRoot: repoRel ? `${workdir}/${repoRel}` : ok ? workdir : null,
      });
      worktreeEligible.set(ok);
    });
    if (!isRepo) return;
    await here(() => refreshWorktreeBranchesAction(mode, creds, workdir, refreshToken));
    if (!isCurrent()) return;
    here(() => {
      const currentBranch = worktreeBranchesCurrent();
      if (currentBranch) {
        worktreeDetectData.set({ ...about, currentBranch, repoRoot: repoRel ? `${workdir}/${repoRel}` : workdir });
      }
    });
  } catch {
    if (!isCurrent()) return;
    here(() => {
      worktreeDetectData.set(null);
      worktreeEligible.set(false);
    });
  } finally {
    if (isCurrent()) here(() => worktreeDetectLoading.set(false));
  }
}

export async function createManagedWorktreeForSession(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ branch: string; rel: string }> {
  const source = worktreeBranch() || "main";
  if (mode === "demo" || !creds) {
    const slug = `${source}-${String(Date.now()).slice(-4)}`;
    return { branch: `beatrice/${slug}`, rel: `.beatrice-worktrees/${slug}` };
  }
  const created = await worktreeCreate(creds, workdir, source, refreshToken);
  return { branch: created.branch, rel: created.rel };
}

/** Files the user picks, one after the other as they are read, as long as somebody wants them. */
export async function pickLocalFiles(wanted: () => boolean, take: (file: PictureFile) => void): Promise<void> {
  if (!wanted()) return;
  const picked = await Picker.pickFiles({ multiple: true }).catch((err) => {
    reportSilentError("picker.pickFiles", err);
    showToast({ title: tr("common.pickFilesFailed"), description: messageOf(err), tone: "error" });
    return [];
  });
  for (const { file, status, name, type } of picked) {
    if (!wanted()) return;
    if (!file || status === "tooLarge") continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!wanted()) return;
    take({ name, mime: type, bytes });
  }
}

export async function loadSavepointsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds || !workdir || workdir.startsWith("ssh://")) return;
  try {
    const list = await savepointList(creds, workdir, sessionId, refreshToken);
    savepointsBySession.update((map) => ({ ...map, [sessionId]: list }));
  } catch {
    // Best effort on session switch
  }
}

export async function captureSavepointAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  sessionId: string,
  label: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const cleanLabel = label.trim() || `手动快照 ${new Date().toLocaleTimeString()}`;
  if (mode === "demo" || !creds) {
    const entry: SavepointEntry = {
      commit: `sp-${Math.random().toString(16).slice(2, 9)}`,
      kind: "manual",
      label: cleanLabel,
      created_at: "刚刚",
    };
    savepointsBySession.update((map) => ({
      ...map,
      [sessionId]: [entry, ...(map[sessionId] ?? [])],
    }));
    savepointStatusMessage.set(`已创建快照：${cleanLabel}`);
    return;
  }
  const here = thisWindow();
  await savepointCapture(creds, workdir, sessionId, { kind: "manual", label: cleanLabel }, refreshToken);
  const refreshed = await savepointList(creds, workdir, sessionId, refreshToken);
  savepointsBySession.update((map) => ({ ...map, [sessionId]: refreshed }));
  here(() => savepointStatusMessage.set(`已创建快照：${cleanLabel}`));
}

export async function previewSavepointAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  commit: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) {
    savepointPreview.set({
      commit,
      diff: { paths: ["src/features/solo/SoloWorkspace.tsx", "src/state/m3Store.ts"], insertions: 18, deletions: 4 },
    });
    return;
  }
  const here = thisWindow();
  const diff = await savepointChangedPaths(creds, workdir, commit, refreshToken);
  here(() => savepointPreview.set({ commit, diff }));
}

export async function restoreSavepointAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  sessionId: string,
  commit: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const here = thisWindow();
  if (mode === "real" && creds) {
    await savepointRestore(creds, workdir, sessionId, commit, refreshToken);
  }
  here(() => {
    savepointPreview.set(null);
    savepointStatusMessage.set(`工作区已回退至快照 ${commit}`);
  });
}

export async function deleteSavepointAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  sessionId: string,
  commit: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const here = thisWindow();
  if (mode === "real" && creds) {
    // Server `savepoint_delete` removes the entire session savepoint chain (`delete_session_savepoints`).
    await savepointDeleteAll(creds, workdir, sessionId, refreshToken);
    const remaining = await savepointList(creds, workdir, sessionId, refreshToken).catch((err) => {
      reportSilentError("savepoints.listAfterDelete", err);
      return [];
    });
    savepointsBySession.update((map) => ({
      ...map,
      [sessionId]: remaining,
    }));
    here(() => {
      savepointPreview.set(null);
      savepointStatusMessage.set("已清空本会话快照链");
    });
    return;
  }
  savepointsBySession.update((map) => ({
    ...map,
    [sessionId]: (map[sessionId] ?? []).filter((sp) => sp.commit !== commit),
  }));
  if (savepointPreview()?.commit === commit) {
    savepointPreview.set(null);
  }
  savepointStatusMessage.set(`已删除快照 ${commit}`);
}
