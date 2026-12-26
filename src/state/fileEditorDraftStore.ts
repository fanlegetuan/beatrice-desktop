/**
 * [INPUT]:  Canonical file scope `(workspaceId, rootUri, relPath, surfaceId?)`, loaded baseline content,
 *           user inline edits, serialized save callbacks, remote conflict signals, rename/delete
 *           lifecycle events, and account reset triggers.
 * [OUTPUT]: Zero-cycle leaf store managing per-(file, surface) versioned editor state (`FileEditorRecord`)
 *           with shared per-physical-file serialized write coordination (`enqueueFileSave`), CRLF-preserving
 *           serialization (`normalizeFileLineEndings`, `serializeFileContentForBaseline`), fail-closed pre-write
 *           baseline verification (`null`/error vs valid empty `""` vs Demo `undefined`), post-write unverified
 *           no-duplicate-write differentiation, unresolved-conflict normal & queued write blocking with
 *           stamped explicit overwrite (`expectedConflictDetectedAt`), cross-entry sibling conflict/refresh
 *           propagation (`B01`–`B03`), remote-conflict resolution (`resolveFileConflictReload`,
 *           `notifyExternalFileContent`), physical-file lifecycle tombstoning (`tombstoneFileScope`,
 *           `renameFileEditorScope`, `discardFileEditorDraft`), demo-saved overlay, and `filesDirGridMode`
 *           across tab switches, workspace switches, detach/merge, close/reopen, and account resets.
 * [POS]:    Domain leaf store (`src/state/fileEditorDraftStore.ts`), zero upward imports into
 *           `src/state/app/*` or `src/features/*` to preserve an acyclic DAG.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { signal } from "nsh";
import { messageOf } from "../utils/errors";
import { reportSilentError } from "./diagnosticsStore";

export interface FileEditorScope {
  workspaceId: string;
  rootUri: string;
  relPath: string;
  /** Optional editor surface discriminator (e.g. `""` for right sidebar, `"browse"` for fullscreen). */
  surfaceId?: string;
}

export interface FileEditorConflict {
  remoteContent: string;
  expectedBaseline: string;
  message: string;
  detectedAt: number;
}

export interface FileEditorViewState {
  baseline: string;
  draft: string;
  dirty: boolean;
  saving: boolean;
  saveDisabled: boolean;
  saveError: string | null;
  conflict: FileEditorConflict | null;
  editVersion: number;
  instanceId: number;
  hasRecord: boolean;
}

export interface EnqueueFileSaveArgs {
  scope: FileEditorScope;
  forceOverwrite?: boolean;
  /** For explicit overwrite, pins the specific conflict timestamp confirmed by the user. */
  expectedConflictDetectedAt?: number;
  conflictMessage?: string;
  verifyReadFailedMessage?: string;
  /** Must return true while the originating account/auth epoch is still active. */
  isAuthValid: () => boolean;
  /** Optional optimistic-concurrency remote reader (used pre-write & post-write when !forceOverwrite). */
  readRemote?: () => Promise<string | null>;
  /** Performs the actual write for `submittedContent` to the originating workspace/path. */
  write: (submittedContent: string) => Promise<void>;
  /** Invoked when write commits on a still-valid lifecycle (even if user switched away). */
  onCommitted?: (info: {
    scope: FileEditorScope;
    submittedContent: string;
    stillDirty: boolean;
    isCurrentInstance: boolean;
    postWriteUnverified?: boolean;
    verifyError?: string;
  }) => void;
  /** Invoked when a remote divergence is detected before or after write. */
  onConflict?: (info: {
    scope: FileEditorScope;
    conflict: FileEditorConflict;
    isCurrentInstance: boolean;
  }) => void;
  /** Invoked when write or pre-write verification fails on a still-valid instance and is not superseded by a newer save. */
  onFailed?: (info: {
    scope: FileEditorScope;
    message: string;
    isCurrentInstance: boolean;
  }) => void;
}

export interface EnqueueFileSaveResult {
  status: "saved" | "skipped" | "stale" | "conflict" | "failed";
  submittedContent?: string;
  stillDirty?: boolean;
  remoteContent?: string;
  message?: string;
  postWriteUnverified?: boolean;
  verifyError?: string;
}

interface FileEditorRecord {
  workspaceId: string;
  rootUri: string;
  relPath: string;
  surfaceId: string;
  physicalKey: string;
  /** Raw server/disk baseline (preserves CRLF if present). */
  baseline: string;
  /** Current editor draft (LF-normalized when synced from disk, exact Editor string on edits). */
  draft: string;
  editVersion: number;
  instanceId: number;
  pendingSaves: number;
  inFlightSubmittedContent: string | null;
  nextSaveSeq: number;
  latestSettledSaveSeq: number;
  saveError: string | null;
  conflict: FileEditorConflict | null;
}

const DEFAULT_CONFLICT_MESSAGE =
  "远端文件内容已变更，已保留你的未保存草稿。请选择加载最新内容或覆盖保存。";
const DEFAULT_VERIFY_READ_FAILED_MESSAGE = "无法核对远端文件内容，已暂停保存，请重试。";

const recordsByKey = new Map<string, FileEditorRecord>();
/** Per-physical-file FIFO serialization queue shared across all editor surfaces (`FilesTab` & `WorkdirBrowseView`). */
const saveTailByPhysicalKey = new Map<string, Promise<unknown>>();
const lifecycleEpochsByKey = new Map<string, number>();
const demoSavedFilesByKey = new Map<string, string>();
let storeEpoch = 0;
let lastConflictStamp = 0;

function nextConflictStamp(): number {
  const now = Date.now();
  lastConflictStamp = now > lastConflictStamp ? now : lastConflictStamp + 1;
  return lastConflictStamp;
}

/** Shared FilesTab directory view mode (false = list, true = thumbnail grid), preserved across detach/merge. */
export const filesDirGridMode = signal(false);

/** Reactive tick bumped whenever records, drafts, saving flags, conflicts, or errors change. */
export const fileEditorDraftVersion = signal(0);

function bumpVersion(): void {
  fileEditorDraftVersion.update((n) => n + 1);
}

/**
 * Normalizes `\r\n` to `\n` for dirty comparison, matching upstream Electron
 * `workdir-browse/lib/markdownAutosave.ts:81` (`normalizeBaseline`).
 */
export function normalizeFileLineEndings(raw: string): string {
  return raw.includes("\r") ? raw.replace(/\r\n/g, "\n") : raw;
}

/**
 * Restores CRLF line endings on write when the file's baseline originally used `\r\n`,
 * matching upstream Electron `workdir-browse/lib/fileSaveCoordinator.ts:32`.
 */
export function serializeFileContentForBaseline(baseline: string, draft: string): string {
  return baseline.includes("\r\n") ? draft.replace(/\r?\n/g, "\r\n") : draft;
}

export function resolveFileEditorScope(
  workspace: { id?: string | null; rootUri?: string | null } | null | undefined,
  relPath: string,
  surfaceId?: string,
): FileEditorScope {
  const cleanSurface = (surfaceId ?? "").trim();
  return {
    workspaceId: (workspace?.id ?? "").trim() || "default",
    rootUri: (workspace?.rootUri ?? "").trim(),
    relPath,
    ...(cleanSurface ? { surfaceId: cleanSurface } : {}),
  };
}

/** Canonical physical-file key shared across all editor surfaces (used for FIFO write lock, delete, rename, demo overlay). */
export function makePhysicalFileKey(scope: FileEditorScope): string {
  return `${scope.workspaceId || "default"}\0${scope.rootUri || ""}\0${scope.relPath}`;
}

/** Canonical per-surface editor record key (keeps right-sidebar and fullscreen drafts independent without silent merge). */
export function makeFileScopeKey(scope: FileEditorScope): string {
  const physical = makePhysicalFileKey(scope);
  const surface = (scope.surfaceId ?? "").trim();
  return surface ? `${physical}\0${surface}` : physical;
}

function coerceScope(
  scopeOrWsId: FileEditorScope | string,
  relPath?: string,
  rootUri?: string,
): FileEditorScope {
  if (typeof scopeOrWsId !== "string") {
    const cleanSurface = (scopeOrWsId.surfaceId ?? "").trim();
    return {
      workspaceId: scopeOrWsId.workspaceId || "default",
      rootUri: scopeOrWsId.rootUri || "",
      relPath: scopeOrWsId.relPath,
      ...(cleanSurface ? { surfaceId: cleanSurface } : {}),
    };
  }
  return {
    workspaceId: scopeOrWsId || "default",
    rootUri: rootUri || "",
    relPath: relPath || "",
  };
}

function getLifecycleEpoch(physicalKey: string): number {
  return lifecycleEpochsByKey.get(physicalKey) ?? 0;
}

function bumpLifecycleEpoch(physicalKey: string): number {
  const next = getLifecycleEpoch(physicalKey) + 1;
  lifecycleEpochsByKey.set(physicalKey, next);
  return next;
}

function createRecord(scope: FileEditorScope, baseline: string, draft?: string): FileEditorRecord {
  const normalizedDraft = draft !== undefined ? draft : normalizeFileLineEndings(baseline);
  const surfaceId = (scope.surfaceId ?? "").trim();
  const physicalKey = makePhysicalFileKey(scope);
  return {
    workspaceId: scope.workspaceId || "default",
    rootUri: scope.rootUri || "",
    relPath: scope.relPath,
    surfaceId,
    physicalKey,
    baseline,
    draft: normalizedDraft,
    editVersion: 0,
    instanceId: 1,
    pendingSaves: 0,
    inFlightSubmittedContent: null,
    nextSaveSeq: 0,
    latestSettledSaveSeq: 0,
    saveError: null,
    conflict: null,
  };
}

function isRecordDirty(record: FileEditorRecord): boolean {
  const normDraft = normalizeFileLineEndings(record.draft);
  const normBaseline = normalizeFileLineEndings(record.baseline);
  if (normDraft !== normBaseline) return true;
  if (
    record.pendingSaves > 0 &&
    record.inFlightSubmittedContent !== null &&
    normDraft !== normalizeFileLineEndings(record.inFlightSubmittedContent)
  ) {
    return true;
  }
  return false;
}

function toViewState(record: FileEditorRecord): FileEditorViewState {
  const normDraft = normalizeFileLineEndings(record.draft);
  const normBaseline = normalizeFileLineEndings(record.baseline);
  const differsFromBaseline = normDraft !== normBaseline;
  const differsFromInFlight =
    record.pendingSaves > 0 &&
    record.inFlightSubmittedContent !== null &&
    normDraft !== normalizeFileLineEndings(record.inFlightSubmittedContent);
  const dirty = differsFromBaseline || differsFromInFlight;
  const saving = record.pendingSaves > 0;
  const saveDisabled = !dirty || (saving && !differsFromInFlight);
  return {
    baseline: record.baseline,
    draft: record.draft,
    dirty,
    saving,
    saveDisabled,
    saveError: record.saveError,
    conflict: record.conflict,
    editVersion: record.editVersion,
    instanceId: record.instanceId,
    hasRecord: true,
  };
}

/**
 * Synchronizes freshly loaded server/disk content into the per-file record.
 * - Clean idle files update baseline & draft cleanly and start a new open instance.
 * - Dirty or saving files preserve the user's draft; if remote diverged from BOTH
 *   the draft's baseline and any in-flight save payload, raises an explicit conflict
 *   instead of silently discarding the draft or overwriting remote.
 */
export function syncLoadedFileContent(
  scope: FileEditorScope,
  loadedContent: string,
  opts?: { conflictMessage?: string },
): FileEditorViewState {
  if (!scope.relPath) {
    return {
      baseline: loadedContent,
      draft: normalizeFileLineEndings(loadedContent),
      dirty: false,
      saving: false,
      saveDisabled: true,
      saveError: null,
      conflict: null,
      editVersion: 0,
      instanceId: 0,
      hasRecord: false,
    };
  }
  const key = makeFileScopeKey(scope);
  const existing = recordsByKey.get(key);
  if (!existing) {
    const rec = createRecord(scope, loadedContent);
    recordsByKey.set(key, rec);
    bumpVersion();
    return toViewState(rec);
  }

  const normLoaded = normalizeFileLineEndings(loadedContent);
  const normBaseline = normalizeFileLineEndings(existing.baseline);
  const normInFlight =
    existing.inFlightSubmittedContent !== null
      ? normalizeFileLineEndings(existing.inFlightSubmittedContent)
      : null;

  if (!isRecordDirty(existing) && existing.pendingSaves === 0 && !existing.conflict) {
    existing.baseline = loadedContent;
    existing.draft = normLoaded;
    existing.saveError = null;
    existing.conflict = null;
    existing.instanceId += 1;
    bumpVersion();
    return toViewState(existing);
  }

  // Dirty or saving: preserve the user's draft!
  if (normLoaded === normBaseline || (normInFlight !== null && normLoaded === normInFlight)) {
    return toViewState(existing);
  }

  // Remote diverged from both baseline and our in-flight write -> explicit conflict!
  existing.conflict = {
    remoteContent: loadedContent,
    expectedBaseline: existing.baseline,
    message: opts?.conflictMessage || DEFAULT_CONFLICT_MESSAGE,
    detectedAt: nextConflictStamp(),
  };
  bumpVersion();
  return toViewState(existing);
}

/**
 * Records an external content update observed for a file (e.g., from another tool/agent
 * or file reload). Clean idle files update smoothly; dirty or saving files preserve the
 * user's draft and surface an explicit conflict banner.
 */
function applyExternalContentToRecord(
  existing: FileEditorRecord,
  remoteContent: string,
  conflictMessage?: string,
): boolean {
  const normRemote = normalizeFileLineEndings(remoteContent);
  const normBaseline = normalizeFileLineEndings(existing.baseline);
  const normInFlight =
    existing.inFlightSubmittedContent !== null
      ? normalizeFileLineEndings(existing.inFlightSubmittedContent)
      : null;

  if (normRemote === normBaseline || (normInFlight !== null && normRemote === normInFlight)) {
    return false;
  }
  if (!isRecordDirty(existing) && existing.pendingSaves === 0 && !existing.conflict) {
    existing.baseline = remoteContent;
    existing.draft = normRemote;
    existing.conflict = null;
    return true;
  }
  existing.conflict = {
    remoteContent,
    expectedBaseline: existing.baseline,
    message: conflictMessage || DEFAULT_CONFLICT_MESSAGE,
    detectedAt: nextConflictStamp(),
  };
  return true;
}

export function notifyExternalFileContent(
  scope: FileEditorScope,
  remoteContent: string,
  conflictMessage?: string,
): void {
  if (!scope.relPath) return;
  let changed = false;
  if ((scope.surfaceId ?? "").trim()) {
    const existing = recordsByKey.get(makeFileScopeKey(scope));
    if (existing) {
      changed = applyExternalContentToRecord(existing, remoteContent, conflictMessage);
    }
  } else {
    const physicalKey = makePhysicalFileKey(scope);
    for (const rec of recordsByKey.values()) {
      if (rec.physicalKey === physicalKey) {
        if (applyExternalContentToRecord(rec, remoteContent, conflictMessage)) {
          changed = true;
        }
      }
    }
  }
  if (changed) {
    bumpVersion();
  }
}

/** Reactive read of the current UI view state for a file scope. */
export function getFileEditorViewState(
  scope: FileEditorScope | null,
  fallbackContent = "",
): FileEditorViewState {
  void fileEditorDraftVersion();
  if (!scope || !scope.relPath) {
    const norm = normalizeFileLineEndings(fallbackContent);
    return {
      baseline: fallbackContent,
      draft: norm,
      dirty: false,
      saving: false,
      saveDisabled: true,
      saveError: null,
      conflict: null,
      editVersion: 0,
      instanceId: 0,
      hasRecord: false,
    };
  }
  const existing = recordsByKey.get(makeFileScopeKey(scope));
  if (!existing) {
    const norm = normalizeFileLineEndings(fallbackContent);
    return {
      baseline: fallbackContent,
      draft: norm,
      dirty: false,
      saving: false,
      saveDisabled: true,
      saveError: null,
      conflict: null,
      editVersion: 0,
      instanceId: 0,
      hasRecord: false,
    };
  }
  return toViewState(existing);
}

/**
 * Records a user edit in the editor for `scope`. Always increments `editVersion` and
 * updates `draft`, even when the user reverts back to the pre-save baseline while a save
 * is in flight (F08), so the completed save accurately detects the undo as dirty!
 */
export function recordFileEditorInput(
  scope: FileEditorScope,
  nextDraft: string,
  fallbackBaseline = "",
): void {
  if (!scope.relPath) return;
  const key = makeFileScopeKey(scope);
  let rec = recordsByKey.get(key);
  if (!rec) {
    rec = createRecord(scope, fallbackBaseline, nextDraft);
    recordsByKey.set(key, rec);
  } else {
    rec.draft = nextDraft;
  }
  rec.editVersion += 1;
  rec.saveError = null;
  bumpVersion();
}

/** Returns true if ANY editor surface for the given physical file currently has a pending or in-flight save. */
export function isFileScopeSaving(scope: FileEditorScope | null): boolean {
  void fileEditorDraftVersion();
  if (!scope || !scope.relPath) return false;
  const physicalKey = makePhysicalFileKey(scope);
  for (const rec of recordsByKey.values()) {
    if (rec.physicalKey === physicalKey && rec.pendingSaves > 0) {
      return true;
    }
  }
  return false;
}

/** Resolves a remote conflict by adopting the remote content as the new clean baseline & draft. */
export function resolveFileConflictReload(scope: FileEditorScope): string | null {
  if (!scope.relPath) return null;
  const rec = recordsByKey.get(makeFileScopeKey(scope));
  if (!rec || !rec.conflict) return null;
  const remote = rec.conflict.remoteContent;
  rec.baseline = remote;
  rec.draft = normalizeFileLineEndings(remote);
  rec.conflict = null;
  rec.saveError = null;
  rec.editVersion += 1;
  bumpVersion();
  return remote;
}

/**
 * Discards local unsaved draft/error/conflict when the user explicitly closes an editor
 * and confirms discarding edits. Preserves any in-flight `saveTail` queue on the canonical
 * key while bumping `instanceId` so late callbacks from the closed instance cannot pollute
 * a subsequent reopen of the same path (F06).
 */
export function discardFileEditorDraft(scope: FileEditorScope): void {
  if (!scope.relPath) return;
  const key = makeFileScopeKey(scope);
  const rec = recordsByKey.get(key);
  if (!rec) return;
  if (rec.pendingSaves > 0) {
    rec.draft = normalizeFileLineEndings(rec.baseline);
    rec.saveError = null;
    rec.conflict = null;
    rec.instanceId += 1;
    bumpVersion();
    return;
  }
  recordsByKey.delete(key);
  bumpVersion();
}

/**
 * Tombstones a deleted file path: bumps its lifecycle epoch so no in-flight slow save
 * (success or failure) can recreate a draft, error, conflict, or demo overlay for this path,
 * even if a new file is later created at the same path (F07).
 */
export function tombstoneFileScope(scope: FileEditorScope): void {
  if (!scope.relPath) return;
  const physicalKey = makePhysicalFileKey(scope);
  bumpLifecycleEpoch(physicalKey);
  saveTailByPhysicalKey.delete(physicalKey);
  for (const [k, rec] of [...recordsByKey.entries()]) {
    if (rec.physicalKey === physicalKey) {
      recordsByKey.delete(k);
    }
  }
  demoSavedFilesByKey.delete(physicalKey);
  bumpVersion();
}

/**
 * Migrates idle editor draft/error/demo overlay from `fromScope` to `toRelPath` on rename
 * across all open surfaces for the physical file, and bumps `fromScope`'s physical lifecycle epoch
 * so any stale callbacks targeting `fromScope` can never recreate old drafts or pollute `toRelPath` (F07/B03).
 */
export function renameFileEditorScope(fromScope: FileEditorScope, toRelPath: string): void {
  if (!fromScope.relPath || !toRelPath || fromScope.relPath === toRelPath) return;
  const fromPhysical = makePhysicalFileKey(fromScope);
  const toBaseScope: FileEditorScope = {
    workspaceId: fromScope.workspaceId,
    rootUri: fromScope.rootUri,
    relPath: toRelPath,
  };
  const toPhysical = makePhysicalFileKey(toBaseScope);
  bumpLifecycleEpoch(fromPhysical);
  bumpLifecycleEpoch(toPhysical);
  saveTailByPhysicalKey.delete(fromPhysical);
  saveTailByPhysicalKey.delete(toPhysical);

  let changed = false;
  const matching = [...recordsByKey.entries()].filter(([, rec]) => rec.physicalKey === fromPhysical);
  for (const [fromKey, existing] of matching) {
    recordsByKey.delete(fromKey);
    const toScope: FileEditorScope = {
      ...toBaseScope,
      ...(existing.surfaceId ? { surfaceId: existing.surfaceId } : {}),
    };
    const toKey = makeFileScopeKey(toScope);
    const migrated: FileEditorRecord = {
      ...existing,
      relPath: toRelPath,
      physicalKey: toPhysical,
      instanceId: existing.instanceId + 1,
      pendingSaves: 0,
      inFlightSubmittedContent: null,
    };
    recordsByKey.set(toKey, migrated);
    changed = true;
  }
  const saved = demoSavedFilesByKey.get(fromPhysical);
  if (saved !== undefined) {
    demoSavedFilesByKey.delete(fromPhysical);
    demoSavedFilesByKey.set(toPhysical, saved);
    changed = true;
  }
  if (changed) {
    bumpVersion();
  }
}

/**
 * Per-file serialized save coordinator (modeled on upstream Electron `fileSaveCoordinator.ts`).
 *
 * Guarantees:
 * - Writes to the SAME `(workspaceId, rootUri, relPath)` are strictly serialized via `saveTail`,
 *   even across tab switches, detach/merge, or close/reopen, while writes to different files
 *   proceed independently and foreground typing is never blocked.
 * - Captures `storeEpoch`, `authEpoch` (via `isAuthValid`), `scope`, `lifecycleEpoch`,
 *   `instanceId`, and `saveSeq`; stale callbacks after sign-out, delete, rename, or reopen
 *   never clobber unrelated files or resurrect cleared state.
 * - Reads the latest draft at execution time so queued trailing edits or reverts to the
 *   pre-save baseline are written faithfully in order.
 * - Preserves CRLF line endings when the file baseline originally used `\r\n`.
 * - Detects remote external changes before and after write (unless `forceOverwrite` is set),
 *   preserving the user's draft and raising an explicit conflict for user resolution.
 */
export function enqueueFileSave(args: EnqueueFileSaveArgs): Promise<EnqueueFileSaveResult> {
  const scope = coerceScope(args.scope);
  if (!scope.relPath) return Promise.resolve({ status: "skipped" });
  const key = makeFileScopeKey(scope);
  const physicalKey = makePhysicalFileKey(scope);
  const record = recordsByKey.get(key);
  if (!record) return Promise.resolve({ status: "skipped" });

  const capturedStoreEpoch = storeEpoch;
  const capturedLifecycleEpoch = getLifecycleEpoch(physicalKey);
  const capturedInstanceId = record.instanceId;
  const saveSeq = ++record.nextSaveSeq;
  const forceOverwrite = Boolean(args.forceOverwrite);
  const conflictMessage = args.conflictMessage || DEFAULT_CONFLICT_MESSAGE;
  const verifyReadFailedMessage =
    args.verifyReadFailedMessage || DEFAULT_VERIFY_READ_FAILED_MESSAGE;

  const isLifecycleStillValid = (): boolean =>
    capturedStoreEpoch === storeEpoch &&
    args.isAuthValid() &&
    getLifecycleEpoch(physicalKey) === capturedLifecycleEpoch &&
    recordsByKey.get(key) === record;

  record.pendingSaves += 1;
  record.saveError = null;
  bumpVersion();

  const priorTail = saveTailByPhysicalKey.get(physicalKey) ?? Promise.resolve();
  const run = priorTail.then(async (): Promise<EnqueueFileSaveResult> => {
    if (!isLifecycleStillValid()) {
      return { status: "stale" };
    }
    const isCurrentInstance = record.instanceId === capturedInstanceId;
    if (!isCurrentInstance) {
      // Closed & reopened before this queued save even started executing -> skip stale queued write.
      return { status: "stale" };
    }

    // Both direct normal saves AND already-queued normal saves MUST halt if an unresolved conflict exists (C02/C03).
    if (!forceOverwrite && record.conflict) {
      return {
        status: "conflict",
        remoteContent: record.conflict.remoteContent,
        stillDirty: true,
      };
    }

    // Explicit overwrite applies strictly to the conflict the user actually confirmed (C02/C03).
    if (
      forceOverwrite &&
      args.expectedConflictDetectedAt !== undefined &&
      record.conflict &&
      record.conflict.detectedAt !== args.expectedConflictDetectedAt
    ) {
      return {
        status: "conflict",
        remoteContent: record.conflict.remoteContent,
        stillDirty: true,
      };
    }

    const currentDraft = record.draft;
    const expectedBaseline = record.baseline;
    const lineEndingSource =
      forceOverwrite && record.conflict ? record.conflict.remoteContent : expectedBaseline;
    const submittedContent = serializeFileContentForBaseline(lineEndingSource, currentDraft);

    if (
      !forceOverwrite &&
      !record.conflict &&
      normalizeFileLineEndings(submittedContent) === normalizeFileLineEndings(expectedBaseline)
    ) {
      return { status: "skipped", submittedContent, stillDirty: false };
    }

    // Pre-write optimistic concurrency check (C01/F08): fail CLOSED when baseline cannot be verified!
    // Distinguish: `args.readRemote === undefined` (demo / local-only) vs read failure/null (fail closed) vs `""` (valid empty file).
    if (!forceOverwrite && args.readRemote) {
      let remoteBefore: string | null;
      try {
        remoteBefore = await args.readRemote();
        if (remoteBefore === null || remoteBefore === undefined) {
          throw new Error(verifyReadFailedMessage);
        }
      } catch (err) {
        const message = messageOf(err);
        if (!isLifecycleStillValid() || record.instanceId !== capturedInstanceId) {
          return { status: "stale", message };
        }
        if (saveSeq >= record.latestSettledSaveSeq) {
          record.latestSettledSaveSeq = saveSeq;
          record.saveError = message;
          bumpVersion();
          args.onFailed?.({ scope, message, isCurrentInstance: true });
        }
        return { status: "failed", submittedContent, message, stillDirty: isRecordDirty(record) };
      }
      if (!isLifecycleStillValid() || record.instanceId !== capturedInstanceId) {
        return { status: "stale" };
      }
      // Conflict may also have arrived via reload / external notification while readRemote was awaiting.
      if (record.conflict) {
        return {
          status: "conflict",
          submittedContent,
          remoteContent: record.conflict.remoteContent,
          stillDirty: true,
        };
      }
      if (normalizeFileLineEndings(remoteBefore) !== normalizeFileLineEndings(expectedBaseline)) {
        const conflict: FileEditorConflict = {
          remoteContent: remoteBefore,
          expectedBaseline,
          message: conflictMessage,
          detectedAt: nextConflictStamp(),
        };
        record.conflict = conflict;
        record.latestSettledSaveSeq = Math.max(record.latestSettledSaveSeq, saveSeq);
        bumpVersion();
        args.onConflict?.({
          scope,
          conflict,
          isCurrentInstance: record.instanceId === capturedInstanceId,
        });
        return {
          status: "conflict",
          submittedContent,
          remoteContent: remoteBefore,
          stillDirty: true,
        };
      }
    }

    record.inFlightSubmittedContent = submittedContent;
    bumpVersion();

    try {
      await args.write(submittedContent);
    } catch (err) {
      const message = messageOf(err);
      if (!isLifecycleStillValid()) {
        return { status: "stale", message };
      }
      if (record.inFlightSubmittedContent === submittedContent) {
        record.inFlightSubmittedContent = null;
      }
      const sameInstance = record.instanceId === capturedInstanceId;
      if (sameInstance && saveSeq >= record.latestSettledSaveSeq) {
        record.latestSettledSaveSeq = saveSeq;
        record.saveError = message;
        bumpVersion();
        args.onFailed?.({ scope, message, isCurrentInstance: true });
      } else {
        bumpVersion();
      }
      return { status: "failed", submittedContent, message, stillDirty: isRecordDirty(record) };
    }

    if (!isLifecycleStillValid()) {
      return { status: "stale", submittedContent };
    }

    if (record.inFlightSubmittedContent === submittedContent) {
      record.inFlightSubmittedContent = null;
    }

    // Post-write verification (C01/F08): detect mid-flight external modification; distinguish post-write read
    // inability from pre-write failure so a write that ALREADY succeeded on disk is never auto-retried!
    let postWriteUnverified = false;
    let verifyError: string | undefined;
    if (!forceOverwrite && args.readRemote) {
      let remoteAfter: string | null = null;
      try {
        remoteAfter = await args.readRemote();
        if (remoteAfter === null || remoteAfter === undefined) {
          postWriteUnverified = true;
          verifyError = verifyReadFailedMessage;
        }
      } catch (err) {
        postWriteUnverified = true;
        verifyError = messageOf(err);
      }
      if (!isLifecycleStillValid()) return { status: "stale", submittedContent };
      if (
        !postWriteUnverified &&
        remoteAfter !== null &&
        normalizeFileLineEndings(remoteAfter) !== normalizeFileLineEndings(submittedContent)
      ) {
        const conflict: FileEditorConflict = {
          remoteContent: remoteAfter,
          expectedBaseline: submittedContent,
          message: conflictMessage,
          detectedAt: nextConflictStamp(),
        };
        record.baseline = remoteAfter;
        record.conflict = conflict;
        record.latestSettledSaveSeq = Math.max(record.latestSettledSaveSeq, saveSeq);
        bumpVersion();
        args.onConflict?.({
          scope,
          conflict,
          isCurrentInstance: record.instanceId === capturedInstanceId,
        });
        return {
          status: "conflict",
          submittedContent,
          remoteContent: remoteAfter,
          stillDirty: true,
        };
      }
    }

    // Also respect any external update that arrived via `syncLoadedFileContent` / `notifyExternalFileContent` during flight.
    if (
      !forceOverwrite &&
      record.conflict &&
      normalizeFileLineEndings(record.conflict.remoteContent) !==
        normalizeFileLineEndings(submittedContent)
    ) {
      record.baseline = record.conflict.remoteContent;
      record.latestSettledSaveSeq = Math.max(record.latestSettledSaveSeq, saveSeq);
      bumpVersion();
      args.onConflict?.({
        scope,
        conflict: record.conflict,
        isCurrentInstance: record.instanceId === capturedInstanceId,
      });
      return {
        status: "conflict",
        submittedContent,
        remoteContent: record.conflict.remoteContent,
        stillDirty: true,
      };
    }

    const sameInstance = record.instanceId === capturedInstanceId;
    if (saveSeq >= record.latestSettledSaveSeq) {
      record.latestSettledSaveSeq = saveSeq;
      record.baseline = submittedContent;
      if (sameInstance) {
        record.saveError = null;
        record.conflict = null;
      }
    }
    // Notify any sibling open editor surfaces on the same physical file (e.g. right sidebar <-> fullscreen browse)
    // so clean siblings adopt the newly saved content while dirty siblings detect conflict instead of clobbering (B03).
    for (const [otherKey, otherRec] of recordsByKey.entries()) {
      if (otherKey !== key && otherRec.physicalKey === physicalKey) {
        applyExternalContentToRecord(otherRec, submittedContent, conflictMessage);
      }
    }
    const stillDirty =
      normalizeFileLineEndings(record.draft) !== normalizeFileLineEndings(record.baseline);
    bumpVersion();
    args.onCommitted?.({
      scope,
      submittedContent,
      stillDirty,
      isCurrentInstance: sameInstance,
      ...(postWriteUnverified ? { postWriteUnverified: true, verifyError } : {}),
    });
    return {
      status: "saved",
      submittedContent,
      stillDirty,
      ...(postWriteUnverified ? { postWriteUnverified: true, verifyError } : {}),
    };
  });

  const nextTail = run.then(
    () => undefined,
    (err) => {
      reportSilentError("state.fileEditorDraftStore.saveTail", err);
    },
  );
  saveTailByPhysicalKey.set(physicalKey, nextTail);
  return run.finally(() => {
    if (capturedStoreEpoch === storeEpoch && recordsByKey.get(key) === record) {
      record.pendingSaves = Math.max(0, record.pendingSaves - 1);
      if (record.pendingSaves === 0) {
        record.inFlightSubmittedContent = null;
      }
      bumpVersion();
    }
  });
}

// ── Backward-compatible wrappers (existing callers & tests) ─────────────────

export function setFileSaveError(
  workspaceId: string,
  relPath: string,
  message: string | null,
  rootUri = "",
): void {
  if (!relPath) return;
  const scope = coerceScope(workspaceId, relPath, rootUri);
  const key = makeFileScopeKey(scope);
  const existing = recordsByKey.get(key);
  if (!message) {
    if (existing && existing.saveError !== null) {
      existing.saveError = null;
      bumpVersion();
    }
    return;
  }
  if (existing) {
    existing.saveError = message;
  } else {
    const rec = createRecord(scope, "");
    rec.saveError = message;
    recordsByKey.set(key, rec);
  }
  bumpVersion();
}

export function getDemoSavedFileContent(
  workspaceId: string,
  relPath: string,
  rootUri = "",
): string | null {
  if (!relPath) return null;
  const key = makePhysicalFileKey(coerceScope(workspaceId, relPath, rootUri));
  return demoSavedFilesByKey.has(key) ? (demoSavedFilesByKey.get(key) ?? "") : null;
}

export function setDemoSavedFileContent(
  workspaceId: string,
  relPath: string,
  content: string,
  rootUri = "",
): void {
  if (!relPath) return;
  demoSavedFilesByKey.set(makePhysicalFileKey(coerceScope(workspaceId, relPath, rootUri)), content);
}

export function resetFileEditorDraftStore(): void {
  storeEpoch += 1;
  recordsByKey.clear();
  saveTailByPhysicalKey.clear();
  lifecycleEpochsByKey.clear();
  demoSavedFilesByKey.clear();
  filesDirGridMode.set(false);
  bumpVersion();
}
