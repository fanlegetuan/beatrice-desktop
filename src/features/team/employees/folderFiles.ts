/**
 * [INPUT]:  A folder of a digital employee's workspace and what the user does with its files.
 * [OUTPUT]: The open file or folder, the text being changed, and opening, saving, making, renaming, deleting, copying
 *           files here and there. What is not saved is kept while the app runs, also when the page is left.
 * [POS]:    `src/features/team/employees/`, no parts of the interface. Upstream: `right-sidebar/plugins/file-browser`.
 */
import { Picker, signal } from "nsh";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { assertSafeRelativePath } from "../../../protocol/awbProfile";
import { connectionMode } from "../../../state/appStore";
import { readFileToShow, type ReadOnlyReason } from "../../../state/app/fileToShow";
import { getAuthEpoch, isAuthEpochCurrent } from "../../../state/authEpoch";
import {
  discardFileEditorDraft,
  enqueueFileSave,
  getDemoSavedFileContent,
  getFileEditorViewState,
  isFileScopeSaving,
  recordFileEditorInput,
  renameFileEditorScope,
  resolveFileConflictReload,
  resolveFileEditorScope,
  setDemoSavedFileContent,
  syncLoadedFileContent,
  tombstoneFileScope,
  type FileEditorScope,
} from "../../../state/fileEditorDraftStore";
import { accessTo, readTreeDir, refreshTree, revealInTree, treeOf, type TreeFolder } from "../../../state/filesTreeStore";
import { getDemoFileContents } from "../../../transport/demoDefaults";
import { listWorkspaceDir, readWorkspaceFile, writeWorkspaceFile, type RefreshTokenFn } from "../../../transport/nodeClient";
import {
  createWorkspaceDir,
  deleteWorkspacePath,
  downloadWorkspaceFile,
  grepWorkspaceFiles,
  inspectUploadTargetPaths,
  planWorkspaceBatchUpload,
  renameWorkspacePath,
  uploadWorkspaceFile,
  type BatchUploadCandidate,
} from "../../../transport/nodeM3Client";
import type { AwbSessionCredentials } from "../../../transport/types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { saveBytesLocally } from "../../../utils/desktopDownload";
import { classifyFileKind } from "../../right-sidebar/FilePreviewPane";
import type { NewEntryKind, TreeSearch } from "../../right-sidebar/files/FileTreePane";
import { baseName, parentDir } from "../../right-sidebar/files/fileTreeModel";
import { messageOf } from "../../../utils/errors";
import { reportSilentError } from "../../../utils/diagnostics";

const complain = (err: unknown): void => void showToast({ title: messageOf(err), tone: "error" });

export class FolderFiles {
  /** The folder shown while no file is open; new entries go there. */
  readonly dir = signal("");
  readonly path = signal("");
  readonly loading = signal(false);
  readonly loadingLarge = signal(false);
  readonly problem = signal<string | null>(null);
  readonly readOnly = signal<ReadOnlyReason | null>(null);
  /** Shown as it reads, not as text to change. */
  readonly rendered = signal(false);
  /** What was open last, marked in its folder. */
  readonly last = signal("");

  readonly creating = signal<NewEntryKind | null>(null);
  readonly renaming = signal<string | null>(null);
  readonly typedName = signal("");
  readonly search = signal<TreeSearch | null>(null);
  readonly uploading = signal(false);

  private readonly content = signal("");
  private readonly epoch = getAuthEpoch();
  private openSeq = 0;
  private searchSeq = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  readonly folder: TreeFolder;

  constructor(folder: TreeFolder) {
    this.folder = folder;
  }

  /** The page is left: answers that come later are of no use. */
  close(): void {
    this.closed = true;
    clearTimeout(this.searchTimer);
  }
  private readonly current = (): boolean => !this.closed && isAuthEpochCurrent(this.epoch);

  private access(): { creds: AwbSessionCredentials; refresh: RefreshTokenFn } {
    const { creds, refresh } = accessTo(this.folder);
    if (!creds) throw new Error(tr("teamEmployees.workspace.loadFailed"));
    return { creds, refresh };
  }
  private readonly demo = (): boolean => connectionMode() === "demo";
  private readonly scopeOf = (path: string): FileEditorScope => resolveFileEditorScope(this.folder, path, "employee");

  /** The open file with its changes. */
  readonly editor = () => getFileEditorViewState(this.path() ? this.scopeOf(this.path()) : null, this.content());
  readonly dirty = (): boolean => this.path() !== "" && this.editor().dirty;
  readonly entries = () => treeOf(this.folder).entries[this.dir()] ?? [];

  // Going around ------------------------------------------------------------

  async start(reveal: string): Promise<void> {
    // The employee may have worked here since the tree was read.
    if (treeOf(this.folder).entries[""]) void refreshTree(this.folder);
    if (reveal && reveal !== ".") await this.showDir(reveal);
  }

  async showDir(dir: string): Promise<void> {
    if (!(await this.leaveFile())) return;
    this.dir.set(dir);
    await revealInTree(dir, true, this.folder);
  }

  async refresh(): Promise<void> {
    if (this.dir() && !treeOf(this.folder).expanded.includes(this.dir())) await readTreeDir(this.dir(), this.folder);
    // An open file without changes shows what is there now.
    if (this.path() && !this.dirty()) await this.read(this.path());
  }

  async open(path: string): Promise<void> {
    if (path === this.path() && !this.problem()) return;
    if (!(await this.leaveFile())) return;
    this.path.set(path);
    this.last.set(path);
    this.dir.set(parentDir(path));
    this.rendered.set(["markdown", "html", "svg", "image", "pdf", "drawio"].includes(classifyFileKind(path)));
    await Promise.all([this.read(path), revealInTree(path, false, this.folder)]);
  }

  async read(path: string): Promise<void> {
    const seq = ++this.openSeq;
    const current = () => this.current() && seq === this.openSeq;
    this.problem.set(null);
    this.readOnly.set(null);
    this.loading.set(true);
    try {
      const file = this.demo()
        ? { content: getDemoSavedFileContent(this.folder.id, path, this.folder.rootUri) ?? getDemoFileContents()[path] ?? "", readOnly: null }
        : await (async () => {
            const { creds, refresh } = this.access();
            return readFileToShow(creds, this.folder.rootUri, path, refresh, () => current() && this.loadingLarge.set(true));
          })();
      if (!current()) return;
      if (!file.readOnly) syncLoadedFileContent(this.scopeOf(path), file.content);
      this.readOnly.set(file.readOnly);
      this.content.set(file.content);
      // Changes from an earlier visit are shown as such.
      if (this.dirty()) this.rendered.set(false);
    } catch (err) {
      if (!current()) return;
      this.content.set("");
      this.problem.set(messageOf(err));
    }
    this.loading.set(false);
    this.loadingLarge.set(false);
  }

  /** False when the user stays with a file for its changes. */
  async leaveFile(): Promise<boolean> {
    const path = this.path();
    if (!path) return true;
    if (this.dirty()) {
      const leave = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("browse.unsavedTitle"),
        description: `${path} — ${tr("browse.unsavedDesc")}`,
        destructive: true,
      });
      if (!leave || !this.current()) return false;
    }
    this.forget();
    return true;
  }

  /** Closes the open file without its changes. */
  forget(): void {
    const path = this.path();
    if (path) discardFileEditorDraft(this.scopeOf(path));
    this.openSeq += 1;
    this.path.set("");
    this.content.set("");
    this.problem.set(null);
    this.readOnly.set(null);
    this.loading.set(false);
    this.loadingLarge.set(false);
  }

  // Changing a file ---------------------------------------------------------

  type(text: string): void {
    if (this.path() && !this.problem() && !this.readOnly() && !this.loading()) recordFileEditorInput(this.scopeOf(this.path()), text, this.content());
  }

  async save(overwrite = false): Promise<void> {
    const path = this.path();
    if (!path || this.problem() || this.readOnly()) return;
    const { dirty, saveDisabled, conflict } = this.editor();
    if (!overwrite && (!dirty || saveDisabled)) return;
    const scope = this.scopeOf(path);
    const { rootUri, id } = this.folder;
    const shown = (isCurrentInstance: boolean) => isCurrentInstance && this.current() && this.path() === path;
    await enqueueFileSave({
      scope,
      forceOverwrite: overwrite,
      expectedConflictDetectedAt: overwrite ? conflict?.detectedAt : undefined,
      conflictMessage: tr("rsb.files.conflictDesc"),
      verifyReadFailedMessage: tr("rsb.files.verifyReadFailed"),
      isAuthValid: () => isAuthEpochCurrent(this.epoch),
      readRemote: this.demo()
        ? undefined
        : async () => {
            const { creds, refresh } = this.access();
            return (await readWorkspaceFile(creds, rootUri, path, refresh)).content;
          },
      write: async (text) => {
        if (this.demo()) return setDemoSavedFileContent(id, path, text, rootUri);
        const { creds, refresh } = this.access();
        await writeWorkspaceFile(creds, rootUri, path, text, refresh);
      },
      onCommitted: ({ submittedContent, isCurrentInstance }) => {
        if (!shown(isCurrentInstance)) return;
        this.content.set(submittedContent);
        showToast({ title: `${tr("browse.saved")}: ${path}`, tone: "success" });
      },
      onConflict: ({ isCurrentInstance }) => {
        if (shown(isCurrentInstance)) showToast({ title: tr("rsb.files.conflictDesc"), tone: "warning" });
      },
      onFailed: ({ message, isCurrentInstance }) => {
        if (shown(isCurrentInstance)) showToast({ title: message, tone: "error" });
      },
    });
  }

  /** Takes what somebody else saved meanwhile. */
  takeRemote(): void {
    const remote = resolveFileConflictReload(this.scopeOf(this.path()));
    if (remote !== null) this.content.set(remote);
  }

  // Files and folders -------------------------------------------------------

  /** Does something on the server and reads the tree again. */
  private async change(action: (creds: AwbSessionCredentials, refresh: RefreshTokenFn) => Promise<unknown>, done: string): Promise<boolean> {
    if (this.demo()) {
      showToast({ title: tr("team.emp.ws.demo"), tone: "info" });
      return false;
    }
    try {
      const { creds, refresh } = this.access();
      await action(creds, refresh);
      if (!this.current()) return false;
      showToast({ title: done, tone: "success" });
      await Promise.all([refreshTree(this.folder), this.refreshShownDir()]);
      return this.current();
    } catch (err) {
      if (this.current()) complain(err);
      return false;
    }
  }
  private async refreshShownDir(): Promise<void> {
    if (this.dir() && !treeOf(this.folder).expanded.includes(this.dir())) await readTreeDir(this.dir(), this.folder);
  }

  startCreate(kind: NewEntryKind | null): void {
    this.renaming.set(null);
    this.typedName.set("");
    this.creating.set(kind);
  }
  startRename(path: string | null): void {
    this.creating.set(null);
    this.typedName.set(path ?? "");
    this.renaming.set(path);
  }

  /** The typed name as a path inside the folder; says why when it cannot be one. */
  private typedPath(): string | null {
    if (!this.typedName().trim()) return null;
    try {
      return assertSafeRelativePath(this.typedName().trim(), false);
    } catch (err) {
      complain(err);
      return null;
    }
  }

  async create(): Promise<void> {
    const kind = this.creating();
    const name = this.typedPath();
    if (!kind || !name) return;
    const path = this.dir() ? `${this.dir()}/${name}` : name;
    const { rootUri } = this.folder;
    const made = await this.change(async (creds, refresh) => {
      if (kind === "dir") {
        await createWorkspaceDir(creds, rootUri, path, refresh);
      } else {
        // Writing would empty a file of this name. In a folder that is new too there is nothing to lose.
        const there = await listWorkspaceDir(creds, rootUri, parentDir(path), refresh).catch((err) => {
          if (/not_found/.test(String((err as { code?: unknown }).code))) return [];
          throw err;
        });
        if (there.some((entry) => entry.name === baseName(path))) throw new Error(`${baseName(path)} already exists`);
        await writeWorkspaceFile(creds, rootUri, path, "", refresh);
      }
      this.creating.set(null);
    }, `${tr(kind === "dir" ? "rsb.mkdir" : "rsb.newFile")}: ${name}`);
    if (!made || kind === "dir") return;
    await this.open(path);
    if (this.path() === path) this.rendered.set(false);
  }

  async rename(): Promise<void> {
    const from = this.renaming();
    const to = this.typedPath();
    if (!from || !to) return;
    this.renaming.set(null);
    if (from === to) return;
    // The path of an open file inside a renamed folder is about to go.
    if (this.path().startsWith(`${from}/`) && !(await this.leaveFile())) return;
    if (isFileScopeSaving(this.scopeOf(from))) {
      showToast({ title: tr("rsb.files.renameBlockedWhileSaving"), tone: "warning" });
      return;
    }
    await this.change(async (creds, refresh) => {
      await renameWorkspacePath(creds, this.folder.rootUri, from, to, refresh);
      renameFileEditorScope(this.scopeOf(from), to);
      if (this.path() === from) this.path.set(to);
      this.leaveDir(from);
    }, `${tr("rsb.files.renamed")}: ${to}`);
  }

  async remove(path: string, isDir: boolean): Promise<void> {
    const yes = await requestConfirm({
      testID: "confirm-dialog",
      title: tr(isDir ? "ccAgent.workdirBrowse.deleteFolder.title" : "dialog.deleteFileTitle"),
      description: `${path} — ${tr(isDir ? "ccAgent.workdirBrowse.deleteFolder.description" : "dialog.deleteFileDesc")}`,
      destructive: true,
    });
    if (!yes || !this.current()) return;
    await this.change(async (creds, refresh) => {
      await deleteWorkspacePath(creds, this.folder.rootUri, path, refresh);
      tombstoneFileScope(this.scopeOf(path));
      if (this.path() === path || this.path().startsWith(`${path}/`)) {
        tombstoneFileScope(this.scopeOf(this.path()));
        this.forget();
      }
      this.leaveDir(path);
    }, `${tr("rsb.files.deleted")}: ${path}`);
  }

  /** A folder that is gone gives way to the one above it. */
  private leaveDir(gone: string): void {
    if (this.dir() === gone || this.dir().startsWith(`${gone}/`)) this.dir.set(parentDir(gone));
  }

  async download(path: string): Promise<void> {
    try {
      const file = this.demo()
        ? { filename: baseName(path), bytes: new TextEncoder().encode(getDemoFileContents()[path] ?? ""), contentType: "text/plain" }
        : await (async () => {
            const { creds, refresh } = this.access();
            return downloadWorkspaceFile(creds, this.folder.rootUri, path, refresh);
          })();
      const saved = await saveBytesLocally(file.filename, file.bytes, file.contentType);
      showToast({ title: `${tr("rsb.files.downloaded")}: ${saved.path}`, tone: "success" });
    } catch (err) {
      complain(err);
    }
  }

  async copyPath(path: string, absolute: boolean): Promise<void> {
    const { ok } = await copyTextToClipboard(absolute ? `${this.folder.rootUri.replace(/\/+$/, "")}/${path}` : path);
    showToast(ok ? { title: tr("ccAgent.workdirBrowse.pathCopied"), tone: "success" } : { title: tr("chat.messageActionBar.copyLinkFailed"), tone: "warning" });
  }

  /** Copies chosen files of this computer into the shown folder; asks before it replaces any. */
  async upload(): Promise<void> {
    if (this.uploading()) return;
    const dir = this.dir();
    const picked = await Picker.pickFiles({ multiple: true }).catch((err) => {
      reportSilentError("employee.folderFiles.pickFiles", err);
      showToast({ title: tr("common.pickFilesFailed"), description: messageOf(err), tone: "error" });
      return [];
    });
    const files: BatchUploadCandidate[] = [];
    for (const item of picked) {
      if (item.status === "tooLarge" || !item.file) showToast({ title: `${tr("rsb.upload")} ${item.name}`, description: "File too large", tone: "error" });
      else files.push({ name: item.name, bytes: new Uint8Array(await item.file.arrayBuffer()), mimeType: item.type || undefined });
    }
    if (files.length === 0 || !this.current()) return;
    this.uploading.set(true);
    try {
      await this.sendFiles(files, dir);
    } catch (err) {
      if (this.current()) complain(err);
    } finally {
      this.uploading.set(false);
    }
  }

  private async sendFiles(files: BatchUploadCandidate[], dir: string): Promise<void> {
    const plan = planWorkspaceBatchUpload(files, dir, []);
    for (const bad of plan.invalid) showToast({ title: `${tr("rsb.upload")} ${bad.name}`, description: bad.error, tone: "error" });
    if (plan.batchCollisions.length > 0) {
      showToast({ title: tr("rsb.files.uploadBatchCollision"), description: plan.batchCollisions.map((hit) => hit.targetRelPath).join(", "), tone: "error" });
    }
    if (plan.accepted.length === 0) return;
    const { rootUri } = this.folder;
    await this.changeQuietly(async (creds, refresh) => {
      const found = await inspectUploadTargetPaths({
        creds,
        rootUri,
        items: plan.accepted.map((file) => ({ file, relPath: file.targetRelPath })),
        refreshToken: refresh,
        shouldContinue: this.current,
      });
      if (found.aborted) return;
      if (found.unverified.length > 0) {
        // Without the list nothing says what would be replaced.
        showToast({ title: tr("rsb.files.uploadVerifyFailed"), description: found.unverified[0].error, tone: "error" });
        return;
      }
      const replace =
        found.collisions.length > 0 &&
        (await requestConfirm({
          testID: "team-emp-ws-overwrite-confirm",
          title: tr("rsb.files.uploadOverwriteTitle"),
          description: `${tr("rsb.files.uploadOverwriteDesc")}\n${found.collisions.map((hit) => hit.cleanRelPath).join(", ")}`,
          confirmLabel: tr("rsb.files.uploadOverwriteConfirm"),
          cancelLabel: tr("rsb.files.uploadOverwriteSkip"),
          destructive: true,
        }));
      const todo = [...found.ready, ...(replace ? found.collisions : [])].map((hit) => hit.item.file);
      let sent = 0;
      for (const file of todo) {
        if (!this.current()) return;
        try {
          await uploadWorkspaceFile(creds, rootUri, file.name, file.bytes, file.mimeType, refresh, { targetDir: plan.cleanDir, exactName: true });
          sent += 1;
        } catch (err) {
          showToast({ title: `${tr("rsb.upload")} ${file.name}`, description: messageOf(err), tone: "error" });
        }
      }
      if (sent > 0) showToast({ title: `${tr("rsb.upload")} (${sent})`, tone: "success" });
    });
  }

  private async changeQuietly(action: (creds: AwbSessionCredentials, refresh: RefreshTokenFn) => Promise<void>): Promise<void> {
    if (this.demo()) {
      showToast({ title: tr("team.emp.ws.demo"), tone: "info" });
      return;
    }
    const { creds, refresh } = this.access();
    await action(creds, refresh);
    if (this.current()) await Promise.all([refreshTree(this.folder), this.refreshShownDir()]);
  }

  // Searching in files ------------------------------------------------------

  toggleSearch(): void {
    this.searchSeq += 1;
    clearTimeout(this.searchTimer);
    this.search.set(this.search() ? null : { query: "", status: "idle", matches: [] });
  }

  changeSearch(query: string): void {
    this.searchSeq += 1;
    clearTimeout(this.searchTimer);
    const asked = query.trim() !== "";
    this.search.set({ query, status: asked ? "searching" : "idle", matches: asked ? (this.search()?.matches ?? []) : [] });
    if (asked) this.searchTimer = setTimeout(() => void this.runSearch(), 300);
  }

  async runSearch(): Promise<void> {
    clearTimeout(this.searchTimer);
    const query = this.search()?.query.trim();
    if (!query) return;
    const seq = ++this.searchSeq;
    const finish = (status: "done" | "error", matches: TreeSearch["matches"]) => {
      const now = this.search();
      if (now && seq === this.searchSeq && this.current()) this.search.set({ ...now, status, matches });
    };
    if (this.demo()) return finish("done", []);
    try {
      const { creds, refresh } = this.access();
      finish("done", await grepWorkspaceFiles(creds, this.folder.rootUri, query, { maxMatches: 400 }, refresh));
    } catch (err) {
      if (seq === this.searchSeq && this.current()) complain(err);
      finish("error", []);
    }
  }
}
