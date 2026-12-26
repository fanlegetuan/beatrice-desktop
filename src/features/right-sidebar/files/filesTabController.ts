/**
 * [INPUT]:  Work folder files/tree/editor stores, `createFilesTabUploadController`, Node file RPCs.
 * [OUTPUT]: `createFilesTabController`, `FilesTabController`, `DIR_WINDOW_PAGE_SIZE`, `entryTime`
 *           owning all signals, save/search/tree effects, CRUD/save/conflict/grep/archive handlers,
 *           and upload delegation for `FilesTab.tsx`.
 * [POS]:    State/action controller for Right Sidebar Files tab (`src/features/right-sidebar/files/filesTabController.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, computed, effect, linkedSignal, signal, untracked, type ViewRef } from "nsh";
import { handleChatDeepLinkPress } from "../../../components/chat/InlineLinkChips";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { reportSilentError } from "../../../utils/diagnostics";
import { assertSafeRelativePath } from "../../../protocol/awbProfile";
import { isSavepointSupportedForWorkdir } from "../../../protocol/capabilityGates";
import {
  clearSelectedWorkspaceFile,
  connectionMode,
  credentials,
  filesDirPath,
  filesEntries,
  filesLoadError,
  getAuthEpoch,
  isAuthEpochCurrent,
  navigateFilesDir,
  openWorkspaceFile,
  refreshCurrentCredentials,
  rightSidebarOpen,
  rightSidebarTab,
  selectedFileContent,
  selectedFileLoadError,
  selectedFileLoading,
  selectedFilePath,
  selectedFileReadOnlyReason,
  workFolder,
} from "../../../state/appStore";
import {
  discardFileEditorDraft,
  enqueueFileSave,
  filesDirGridMode,
  getFileEditorViewState,
  isFileScopeSaving,
  recordFileEditorInput,
  renameFileEditorScope,
  resolveFileConflictReload,
  resolveFileEditorScope,
  setDemoSavedFileContent,
  setFileSaveError,
  syncLoadedFileContent,
  tombstoneFileScope,
  type FileEditorScope,
} from "../../../state/fileEditorDraftStore";
import { adoptTreeDir, filesTreeOpen, refreshTree, revealInTree } from "../../../state/filesTreeStore";
import { soloView } from "../../../state/m3Store";
import { activeFileSaveNonce, projectSearchFocusNonce } from "../../../state/teamChatWindowStore";
import { bindWindow, stay } from "../../../state/windowState";
import { getDemoFileContents } from "../../../transport/demoDefaults";
import { listWorkspaceDir, readWorkspaceFile, writeWorkspaceFile } from "../../../transport/nodeClient";
import {
  createWorkspaceDir,
  deleteWorkspacePath,
  downloadWorkspaceFile,
  extractWorkspaceArchive,
  grepWorkspaceFiles,
  renameWorkspacePath,
} from "../../../transport/nodeM3Client";
import type { WorkspaceGrepMatch } from "../../../transport/types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { saveBytesLocally } from "../../../utils/desktopDownload";
import { messageOf } from "../../../utils/errors";
import { classifyFileKind } from "../FilePreviewPane";
import type { NewEntryKind, TreeSearch } from "./FileTreePane";
import { baseName, linkedPath, parentDir } from "./fileTreeModel";
import { createFilesTabUploadController } from "./filesTabUpload";

export const DIR_WINDOW_PAGE_SIZE = 120;

/** Modification time for sorting only: the node sends seconds, a remote host may send a date. */
export function entryTime(mtime: string | number | undefined): number {
  const value = typeof mtime === "string" ? (Number(mtime) || Date.parse(mtime)) : mtime;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function createFilesTabController() {
  const own = bindWindow();
  const creating = signal<NewEntryKind | null>(null);
  const newDirDraft = signal("");
  const archiveMsg = signal<string | null>(null);
  const search = signal<TreeSearch | null>(null);
  const renamingPath = signal<string | null>(null);
  const renameDraft = signal("");
  const entryWindowLimit = linkedSignal(() => {
    void filesDirPath();
    return DIR_WINDOW_PAGE_SIZE;
  });
  const dirGrid = filesDirGridMode;
  const dirFilter = linkedSignal(() => {
    void filesDirPath();
    return "";
  });
  const dirLoading = signal(false);
  const paneWidth = signal(0);
  /** What was open last: marked in the folder it was opened from. */
  let prevLastEntry = "";
  const lastEntry = linkedSignal<string>(() => {
    const path = selectedFilePath();
    if (path) prevLastEntry = path;
    return prevLastEntry;
  });
  let grepInputRef: ViewRef | null = null;
  let lastSaveNonce = activeFileSaveNonce();
  effect(() => {
    const n = activeFileSaveNonce();
    if (n === lastSaveNonce) return;
    lastSaveNonce = n;
    if (soloView() !== "workdir-browse" && rightSidebarOpen() && rightSidebarTab() === "files") {
      void handleSaveEditor();
    }
  });
  let lastProjectSearchNonce = projectSearchFocusNonce();
  effect(() => {
    const n = projectSearchFocusNonce();
    if (n === lastProjectSearchNonce) return;
    lastProjectSearchNonce = n;
    setTimeout(() => {
      filesTreeOpen.set(true);
      if (!untracked(search)) search.set({ query: "", status: "idle", matches: [] });
      try {
        grepInputRef?.focus();
      } catch {
        // Headless / unfocused environment
      }
    }, 0);
  });

  function setGrepInputRef(node: ViewRef | null): void {
    grepInputRef = node;
  }

  async function navigateDirWithLoading(targetDir: string): Promise<void> {
    dirLoading.set(true);
    try {
      await stay(navigateFilesDir(targetDir));
    } finally {
      dirLoading.set(false);
    }
  }

  const upload = createFilesTabUploadController({ navigateDirWithLoading });

  const activeScope = (): FileEditorScope | null => {
    const path = selectedFilePath();
    if (!path) return null;
    return resolveFileEditorScope(workFolder(), path);
  };
  const editorView = () => getFileEditorViewState(activeScope(), selectedFileContent());
  const editorDraft = () => editorView().draft;
  const isDirty = () => Boolean(selectedFilePath()) && editorView().dirty;
  const savingFile = () => editorView().saving;
  const saveDisabled = () => editorView().saveDisabled;
  const saveError = () => editorView().saveError;
  const fileConflict = () => editorView().conflict;

  const previewKey = computed(() => {
    const ws = workFolder();
    return `${ws?.id ?? "default"}\0${ws?.rootUri ?? ""}\0${selectedFilePath()}`;
  });
  // Upstream FileBrowserBody.tsx:287: HTML files open in inline preview by default (user can toggle back to edit).
  const renderPreviewMode = linkedSignal<boolean>(() => {
    void previewKey();
    const kind = classifyFileKind(untracked(selectedFilePath));
    // The original edits Markdown in its rendered form; here reading comes first and editing is one press away.
    return (
      (kind === "markdown" && !untracked(isDirty)) ||
      kind === "html" || kind === "svg" || kind === "image" || kind === "pdf" || kind === "drawio"
    );
  });

  // The tree shows the same folders; it takes over what an upload, a rename or a refresh made this list read again.
  effect(() => {
    const entries = filesEntries();
    if (entries.length > 0) untracked(() => adoptTreeDir(filesDirPath(), entries));
  });

  function handleChangeEditorDraft(next: string): void {
    if (selectedFileLoadError() || selectedFileReadOnlyReason()) return;
    const scope = activeScope();
    if (!scope) return;
    const view = getFileEditorViewState(scope, selectedFileContent());
    if (selectedFileLoading() && !view.hasRecord) return;
    recordFileEditorInput(scope, next, selectedFileContent());
  }

  async function safeOpenFile(relPath: string): Promise<void> {
    if (isDirty() && selectedFilePath() !== relPath) {
      const ok = await stay(requestConfirm({
        testID: "confirm-dialog",
        title: tr("browse.unsavedTitle"),
        description: `${selectedFilePath()} — ${tr("browse.unsavedDesc")}`,
        destructive: true,
      }));
      if (!ok) return;
    }
    await stay(openWorkspaceFile(relPath));
  }

  async function handleSaveEditor(opts?: {
    forceOverwrite?: boolean;
    expectedConflictDetectedAt?: number;
  }): Promise<void> {
    if (selectedFileLoadError() || selectedFileReadOnlyReason()) return;
    const scope = activeScope();
    if (!scope) return;
    const view = getFileEditorViewState(scope, selectedFileContent());
    if (!opts?.forceOverwrite && (!view.dirty || view.saveDisabled)) return;

    const mode = connectionMode();
    const authEpoch = getAuthEpoch();
    const creds = credentials();
    const targetWsId = scope.workspaceId;
    const targetRootUri = scope.rootUri;
    const targetPath = scope.relPath;

    if (mode === "real" && (!creds || !workFolder())) {
      const msg = "未连接到有效工作区，无法保存文件";
      setFileSaveError(targetWsId, targetPath, msg, targetRootUri);
      showToast({ title: msg, tone: "error" });
      return;
    }

    const isSelectedInUi = () => {
      const ws = workFolder();
      return (
        isAuthEpochCurrent(authEpoch) &&
        selectedFilePath() === targetPath &&
        (ws?.id ?? "default") === targetWsId &&
        (ws?.rootUri ?? "") === targetRootUri
      );
    };

    await stay(enqueueFileSave({
      scope,
      forceOverwrite: opts?.forceOverwrite,
      expectedConflictDetectedAt: opts?.expectedConflictDetectedAt,
      conflictMessage: tr("rsb.files.conflictDesc"),
      verifyReadFailedMessage: tr("rsb.files.verifyReadFailed"),
      isAuthValid: () => isAuthEpochCurrent(authEpoch),
      readRemote:
        mode === "real" && creds
          ? async () => {
              const file = await readWorkspaceFile(
                creds,
                targetRootUri,
                targetPath,
                refreshCurrentCredentials,
              );
              return file.content;
            }
          : undefined,
      write: async (submittedContent) => {
        if (mode === "real") {
          if (!creds) throw new Error("未连接到有效工作区，无法保存文件");
          await writeWorkspaceFile(
            creds,
            targetRootUri,
            targetPath,
            submittedContent,
            refreshCurrentCredentials,
          );
        } else {
          setDemoSavedFileContent(targetWsId, targetPath, submittedContent, targetRootUri);
        }
      },
      onCommitted: ({ submittedContent, isCurrentInstance }) => {
        if (isCurrentInstance && isSelectedInUi()) {
          selectedFileContent.set(submittedContent);
          showToast({ title: `${tr("browse.saved")}: ${targetPath}`, tone: "success" });
        }
      },
      onConflict: ({ isCurrentInstance }) => {
        if (isCurrentInstance && isSelectedInUi()) {
          showToast({ title: tr("rsb.files.conflictDesc"), tone: "warning" });
        }
      },
      onFailed: ({ message, isCurrentInstance }) => {
        if (isCurrentInstance && isSelectedInUi()) {
          showToast({ title: message, tone: "error" });
        }
      },
    }));
  }

  function handleReloadRemoteConflict(): void {
    const scope = activeScope();
    if (!scope) return;
    const remote = resolveFileConflictReload(scope);
    if (remote !== null) {
      selectedFileContent.set(remote);
    }
  }

  const shownDir = () => (selectedFilePath() ? parentDir(selectedFilePath()) : filesDirPath());

  /** Leaves the open file; false when the user keeps it for its unsaved changes. */
  async function closeFile(): Promise<boolean> {
    const targetScope = activeScope();
    if (!targetScope) return true;
    const authEpoch = getAuthEpoch();
    if (isDirty()) {
      const ok = await stay(requestConfirm({
        testID: "confirm-dialog",
        title: tr("browse.unsavedTitle"),
        description: `${targetScope.relPath} — ${tr("browse.unsavedDesc")}`,
        destructive: true,
      }));
      if (!ok || !isAuthEpochCurrent(authEpoch)) return false;
    }
    discardFileEditorDraft(targetScope);
    if (selectedFilePath() === targetScope.relPath) clearSelectedWorkspaceFile();
    return true;
  }

  /** Shows a folder, leaving the open file (after asking, when it has changes). */
  async function browseDir(dir: string): Promise<void> {
    const from = selectedFilePath() || filesDirPath();
    if (selectedFilePath() && !(await stay(closeFile()))) return;
    // Mark the way the user came from: the file, or the folder that leads down to it.
    if (from.startsWith(dir ? `${dir}/` : "") && from !== dir) {
      lastEntry.set((dir ? `${dir}/` : "") + from.slice(dir ? dir.length + 1 : 0).split("/")[0]);
    }
    if (dir !== filesDirPath() || filesLoadError()) await stay(navigateDirWithLoading(dir));
    if (filesTreeOpen()) await stay(revealInTree(dir, true));
  }

  function goBack(): void {
    void browseDir(selectedFilePath() ? shownDir() : parentDir(filesDirPath()));
  }

  function toggleTree(): void {
    const open = !filesTreeOpen();
    filesTreeOpen.set(open);
    if (open) void revealInTree(selectedFilePath() || filesDirPath(), !selectedFilePath());
  }

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;
  cleanup(() => {
    if (searchTimer !== null) clearTimeout(searchTimer);
  });

  function toggleSearch(): void {
    searchSeq += 1;
    search.set(search() ? null : { query: "", status: "idle", matches: [] });
  }

  function changeSearch(query: string): void {
    searchSeq += 1;
    if (searchTimer !== null) clearTimeout(searchTimer);
    search.set({ query, status: query.trim() ? "searching" : "idle", matches: query.trim() ? (search()?.matches ?? []) : [] });
    if (query.trim()) searchTimer = setTimeout(own(() => void runSearch()), 300);
  }

  async function runSearch(): Promise<void> {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    const query = search()?.query.trim() ?? "";
    if (!query) return;
    const seq = ++searchSeq;
    const finish = (status: "done" | "error", matches: WorkspaceGrepMatch[]) => {
      const current = search();
      if (seq === searchSeq && current) search.set({ ...current, status, matches });
    };
    if (connectionMode() === "demo") {
      const needle = query.toLowerCase();
      finish(
        "done",
        Object.entries(getDemoFileContents()).flatMap(([path, content]) =>
          content
            .split("\n")
            .flatMap((text, i) => (text.toLowerCase().includes(needle) ? [{ path, line: i + 1, text: text.trim() }] : [])),
        ),
      );
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws) return;
    try {
      finish("done", await stay(grepWorkspaceFiles(creds, ws.rootUri, query, { maxMatches: 400 }, refreshCurrentCredentials)));
    } catch (err) {
      finish("error", []);
      if (seq === searchSeq) showToast({ title: messageOf(err), tone: "error" });
    }
  }

  function startRename(path: string | null): void {
    renamingPath.set(path);
    renameDraft.set(path ?? "");
    if (path) filesTreeOpen.set(true);
  }

  async function copyPath(path: string, absolute: boolean): Promise<void> {
    const root = (workFolder()?.rootUri ?? "").replace(/\/+$/, "");
    const res = await stay(copyTextToClipboard(absolute && root ? `${root}/${path}` : path));
    showToast(
      res.ok
        ? { title: tr("ccAgent.workdirBrowse.pathCopied"), tone: "success" }
        : { title: tr("chat.messageActionBar.copyLinkFailed"), tone: "warning" },
    );
  }

  /** A link in a rendered file: another file of the project, or an address. */
  function openLink(url: string): void {
    const path = linkedPath(url, shownDir());
    if (path === null) handleChatDeepLinkPress(url);
    else if (path) void safeOpenFile(path);
  }

  /** Reads the lists again once `path` moved or went; a folder that is gone gives way to the one above it. */
  async function reloadAfterChange(path: string): Promise<void> {
    const dir = filesDirPath();
    await stay(Promise.all([
      navigateFilesDir(dir === path || dir.startsWith(`${path}/`) ? parentDir(path) : dir),
      refreshTree(),
    ]));
  }

  async function commitRename(): Promise<void> {
    const from = renamingPath();
    const rawTo = renameDraft().trim();
    renamingPath.set(null);
    if (!from || !rawTo) return;
    let to: string;
    try {
      to = assertSafeRelativePath(rawTo, false);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
      return;
    }
    if (from === to) return;
    const ws = workFolder();
    const fromScope = resolveFileEditorScope(ws, from);
    // An open file inside a renamed folder closes first (asking when it has changes): its path is about to go.
    if (selectedFilePath().startsWith(`${from}/`) && !(await stay(closeFile()))) return;
    // Explicit rename-while-saving policy (F07): block rename while a write to `from` is still in flight
    // so the server never moves the pre-save file and recreates a ghost file at `from`.
    if (isFileScopeSaving(fromScope)) {
      showToast({ title: tr("rsb.files.renameBlockedWhileSaving"), tone: "warning" });
      return;
    }
    if (connectionMode() === "demo") {
      const nextName = to.split("/").pop() || to;
      filesEntries.update((list) =>
        list.map((e) => (e.path === from ? { ...e, path: to, name: nextName } : e)),
      );
      renameFileEditorScope(fromScope, to);
      if (selectedFilePath() === from) {
        selectedFilePath.set(to);
      }
      showToast({ title: `${tr("rsb.files.renamed")}: ${nextName}`, tone: "success" });
      return;
    }
    const creds = credentials();
    if (!creds || !ws) return;
    const authEpoch = getAuthEpoch();
    try {
      await stay(renameWorkspacePath(creds, ws.rootUri, from, to, refreshCurrentCredentials));
      if (!isAuthEpochCurrent(authEpoch)) return;
      renameFileEditorScope(fromScope, to);
      if (
        selectedFilePath() === from &&
        workFolder()?.id === ws.id &&
        workFolder()?.rootUri === ws.rootUri
      ) {
        selectedFilePath.set(to);
      }
      showToast({ title: `${tr("rsb.files.renamed")}: ${to}`, tone: "success" });
      if (workFolder()?.id === ws.id && workFolder()?.rootUri === ws.rootUri) await stay(reloadAfterChange(from));
    } catch (err) {
      if (!isAuthEpochCurrent(authEpoch)) return;
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleDelete(target: string, isDir = false): Promise<void> {
    const targetScope = resolveFileEditorScope(workFolder(), target);
    const authEpoch = getAuthEpoch();
    const isOpen = () =>
      (selectedFilePath() === target || selectedFilePath().startsWith(`${target}/`)) &&
      (workFolder()?.id ?? "default") === targetScope.workspaceId &&
      (workFolder()?.rootUri ?? "") === targetScope.rootUri;
    const ok = await stay(requestConfirm({
      testID: "confirm-dialog",
      title: tr(isDir ? "ccAgent.workdirBrowse.deleteFolder.title" : "dialog.deleteFileTitle"),
      description: `${target} — ${tr(isDir ? "ccAgent.workdirBrowse.deleteFolder.description" : "dialog.deleteFileDesc")}`,
      destructive: true,
    }));
    if (!ok || !isAuthEpochCurrent(authEpoch)) return;
    if (connectionMode() === "demo") {
      filesEntries.update((list) => list.filter((e) => e.path !== target));
      tombstoneFileScope(targetScope);
      if (isOpen()) clearSelectedWorkspaceFile();
      showToast({ title: `${tr("rsb.files.deleted")}: ${target}`, tone: "info" });
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws || ws.id !== targetScope.workspaceId || ws.rootUri !== targetScope.rootUri) {
      return;
    }
    try {
      await stay(deleteWorkspacePath(creds, targetScope.rootUri, target, refreshCurrentCredentials));
      if (!isAuthEpochCurrent(authEpoch)) return;
      tombstoneFileScope(targetScope);
      if (isOpen()) {
        const openScope = activeScope();
        if (openScope) tombstoneFileScope(openScope);
        clearSelectedWorkspaceFile();
      }
      showToast({ title: `${tr("rsb.files.deleted")}: ${target}`, tone: "info" });
      if (
        workFolder()?.id === targetScope.workspaceId &&
        workFolder()?.rootUri === targetScope.rootUri
      ) {
        await stay(reloadAfterChange(target));
      }
    } catch (err) {
      if (!isAuthEpochCurrent(authEpoch)) return;
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleDownload(target: string): Promise<void> {
    if (!target) return;
    if (connectionMode() === "demo") {
      const text = target === selectedFilePath() ? editorDraft() : (getDemoFileContents()[target] ?? "");
      const parts = target.split("/");
      const filename = parts[parts.length - 1] || "download.txt";
      try {
        const saved = await stay(saveBytesLocally(
          filename,
          new TextEncoder().encode(text),
          "text/plain;charset=utf-8",
        ));
        showToast({ title: `${tr("rsb.files.downloaded")}: ${saved.path}`, tone: "success" });
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws) return;
    try {
      const res = await stay(downloadWorkspaceFile(creds, ws.rootUri, target, refreshCurrentCredentials));
      const saved = await stay(saveBytesLocally(res.filename, res.bytes, res.contentType));
      showToast({
        title: `${tr("rsb.files.downloaded")}: ${saved.path} (${res.size} B)`,
        tone: "success",
      });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleMkdir(): Promise<void> {
    const raw = newDirDraft().trim();
    if (!raw) return;
    let clean: string;
    try {
      clean = assertSafeRelativePath(raw, false);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
      return;
    }
    const target = filesDirPath() ? `${filesDirPath()}/${clean}` : clean;
    creating.set(null);
    newDirDraft.set("");
    if (connectionMode() === "demo") {
      filesEntries.update((list) => [
        { name: clean, path: target, type: "dir", size: 0 },
        ...list.filter((e) => e.path !== target),
      ]);
      showToast({ title: `${tr("rsb.mkdir")}: ${clean}`, tone: "success" });
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws) return;
    try {
      await stay(createWorkspaceDir(creds, ws.rootUri, target, refreshCurrentCredentials));
      showToast({ title: `${tr("rsb.mkdir")}: ${clean}`, tone: "success" });
      await stay(navigateFilesDir(filesDirPath()));
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleNewFile(): Promise<void> {
    const rawInput = newDirDraft().trim();
    if (!rawInput) return;
    let raw: string;
    try {
      raw = assertSafeRelativePath(rawInput, false);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
      return;
    }
    const rel = filesDirPath() ? `${filesDirPath()}/${raw}` : raw;
    if (connectionMode() === "demo") {
      if (filesEntries().some((e) => e.path === rel || e.name === raw)) {
        showToast({ title: `${raw} already exists`, tone: "error" });
        return;
      }
      creating.set(null);
      newDirDraft.set("");
      filesEntries.update((list) => [
        { name: raw, path: rel, type: "file", size: 0 },
        ...list,
      ]);
      syncLoadedFileContent(resolveFileEditorScope(workFolder(), rel), "");
      selectedFilePath.set(rel);
      selectedFileContent.set("");
      showToast({ title: `${tr("rsb.newFile")}: ${raw}`, tone: "success" });
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws) return;
    try {
      const fileName = baseName(rel);
      const existingEntries = await stay(
        listWorkspaceDir(creds, ws.rootUri, parentDir(rel), refreshCurrentCredentials).catch((err) => {
          reportSilentError("filesTab.listParentForCreate", err);
          return filesEntries();
        }),
      );
      if (existingEntries.some((e) => e.name === fileName || e.path === rel)) {
        showToast({ title: `${fileName} already exists`, tone: "error" });
        return;
      }
      creating.set(null);
      newDirDraft.set("");
      await stay(writeWorkspaceFile(creds, ws.rootUri, rel, "", refreshCurrentCredentials));
      showToast({ title: `${tr("rsb.newFile")}: ${raw}`, tone: "success" });
      await stay(navigateDirWithLoading(filesDirPath()));
      await stay(safeOpenFile(rel));
      // There is nothing to read in it yet.
      if (classifyFileKind(rel) === "markdown") renderPreviewMode.set(false);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  const canExtractZip = () => {
    const ws = workFolder();
    if (!ws) return false;
    return isSavepointSupportedForWorkdir(ws.rootUri).supported;
  };

  async function handleExtractSelected(): Promise<void> {
    const rel = selectedFilePath();
    if (!rel.toLowerCase().endsWith(".zip") || !canExtractZip()) return;
    if (connectionMode() === "demo") {
      archiveMsg.set(`已模拟解压 ${rel}`);
      showToast({ title: `已模拟解压 ${rel}`, tone: "info" });
      return;
    }
    const creds = credentials();
    const ws = workFolder();
    if (!creds || !ws) return;
    try {
      const res = await stay(extractWorkspaceArchive(creds, ws.rootUri, rel, "", refreshCurrentCredentials));
      const msg = `已解压 ${res.files_extracted ?? 0} 个文件`;
      archiveMsg.set(msg);
      showToast({ title: msg, tone: "success" });
      await stay(navigateFilesDir(filesDirPath()));
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  return {
    creating,
    newDirDraft,
    archiveMsg,
    search,
    renamingPath,
    renameDraft,
    entryWindowLimit,
    dirGrid,
    dirFilter,
    dirLoading,
    paneWidth,
    lastEntry,
    renderPreviewMode,
    setGrepInputRef,
    editorDraft,
    isDirty,
    savingFile,
    saveDisabled,
    saveError,
    fileConflict,
    shownDir,
    canExtractZip,
    navigateDirWithLoading,
    handleChangeEditorDraft,
    safeOpenFile,
    handleSaveEditor,
    handleReloadRemoteConflict,
    browseDir,
    goBack,
    toggleTree,
    toggleSearch,
    changeSearch,
    runSearch,
    startRename,
    copyPath,
    openLink,
    commitRename,
    handleDelete,
    handleDownload,
    handleMkdir,
    handleNewFile,
    handleExtractSelected,
    failedUploadBatch: upload.failedUploadBatch,
    handleUploadToWorkspace: upload.handleUploadToWorkspace,
    handleRetryFailedUploads: upload.handleRetryFailedUploads,
  };
}

export type FilesTabController = ReturnType<typeof createFilesTabController>;
