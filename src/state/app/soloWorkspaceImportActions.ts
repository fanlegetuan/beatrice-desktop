/**
 * [INPUT]:  Local folder/file import triggers and client diagnostics log upload requests.
 * [OUTPUT]: `pendingDirectoryImportRetry`, `importWorkspaceFromDirectoryAction`, `retryImportWorkspaceDirectoryFilesAction`, `pickAndImportLocalFolderAction`, `importWorkspaceFromFilesAction`, `generateDiagnosticsUploadCode`, `uploadDiagnosticsLogsAction`.
 * [POS]:    `src/state/app/`, re-exported by `src/state/app/workspaceActions.ts`.
 */
import { DesktopFiles, SessionImport } from "beatrice-native";
import { signal } from "nsh";
import { base64ToBytes } from "../../utils/base64";
import { getAppVersionSummary } from "../../utils/updaterModel";
import { currentLocale, isChinese, tr } from "../../i18n";
import { stay } from "../windowState";
import { setDemoSavedFileContent } from "../fileEditorDraftStore";
import { showToast } from "../../utils/toast";
import { awbServerWorkdir } from "../../protocol/awbProfile";
import {
  allocateUniqueWorkspaceName,
  assertSafeUploadRelPath,
  importDirectoryIntoNewWorkspace,
  importFilesIntoNewWorkspace,
  inspectUploadTargetPaths,
  normalizePickedFolderEntries,
  retryDirectoryImportFiles,
  sanitizeWorkspaceName,
  uploadClientLogs,
  type DirectoryImportEntry,
  type DirectoryImportResult,
  type FailedDirectoryImportEntry,
  type ImportedFilePayload,
} from "../../transport/nodeM3Client";
import {
  clientLogs,
  lastUploadCode,
  recordClientLog,
  sanitizeLogText,
  uploadDiagnosticsBusy,
} from "../diagnosticsStore";
import { accountNamespace } from "../persistence";
import type { SoloWorkspaceItem } from "../../transport/types";
import {
  credentials,
  connectionMode,
  workspaces,
  activeWorkspace,
  activeWorkspaceId,
  filesDirPath,
  filesEntries,
  getAuthEpoch,
  isAuthEpochCurrent,
  registerAccountResetHook,
  syncRealPersistence,
  refreshCurrentCredentials,
} from "./coreSignals";
import { messageOf } from "../../utils/errors";
import { isFolderPickerForTesting, pickFolderFiles, type FolderFile } from "../../utils/folderPicker";
import { navigateFilesDir } from "./soloSavepointFileActions";
import { createSoloSession, createSoloSessionInWorkspace, createWorkspace } from "./soloWorkspaceCoreActions";

export const pendingDirectoryImportRetry = signal<{
  workspace: string;
  authEpoch: number;
  reason?: string;
  entries: FailedDirectoryImportEntry[];
} | null>(null);
let retryingDirectoryImport = false;

registerAccountResetHook(() => {
  pendingDirectoryImportRetry.set(null);
});

/**
 * Creates a uniquely named AWB workspace from a picked local directory, preserving exact relative
 * hierarchy at the workspace root (`D-03` / `I02`) without flattening into `uploads/<ts>-...`.
 */
export async function importWorkspaceFromDirectoryAction(
  rawName: string,
  entries: ReadonlyArray<DirectoryImportEntry>,
): Promise<DirectoryImportResult> {
  const epoch = getAuthEpoch();
  const existing = workspaces().map((w) => w.name);
  const uniqueName = allocateUniqueWorkspaceName(rawName, existing);
  const creds = credentials();

  if (connectionMode() === "real" && creds) {
    const res = await stay(importDirectoryIntoNewWorkspace(
      creds,
      uniqueName,
      entries,
      createWorkspace,
      refreshCurrentCredentials,
      { shouldContinue: () => isAuthEpochCurrent(epoch) },
    ));
    if (!isAuthEpochCurrent(epoch)) return res;
    createSoloSessionInWorkspace(res.workspace);
    syncRealPersistence();
    void navigateFilesDir("");
    if (res.failedEntries.length > 0) {
      pendingDirectoryImportRetry.set({
        workspace: res.workspace,
        authEpoch: epoch,
        entries: res.failedEntries,
      });
    } else {
      pendingDirectoryImportRetry.set(null);
    }
    recordClientLog(
      "info",
      "workspace-folder-import",
      `Imported folder workspace=${res.workspace} uploaded=${res.uploadedCount} failed=${res.failedEntries.length}`,
    );
    return res;
  }

  // Demo mode: preserve root & top-level entries cleanly in memory
  await stay(createWorkspace(uniqueName));
  createSoloSessionInWorkspace(uniqueName);
  const rootUri = `awb://${uniqueName}`;
  const decoder = new TextDecoder();
  const rootNames = new Map<string, { type: "file" | "dir"; size: number }>();
  const uploadedPaths: string[] = [];
  for (const entry of entries) {
    const cleanRel = assertSafeUploadRelPath(entry.relPath, false);
    uploadedPaths.push(cleanRel);
    const parts = cleanRel.split("/");
    if (parts.length > 1) {
      rootNames.set(parts[0], { type: "dir", size: 0 });
    } else if (!rootNames.has(parts[0])) {
      rootNames.set(parts[0], { type: "file", size: entry.bytes.byteLength });
    }
    setDemoSavedFileContent(uniqueName, cleanRel, decoder.decode(entry.bytes), rootUri);
  }
  filesDirPath.set("");
  filesEntries.set(
    Array.from(rootNames.entries()).map(([name, info]) => ({
      name,
      path: name,
      type: info.type,
      size: info.size,
    })),
  );
  pendingDirectoryImportRetry.set(null);
  return {
    workspace: uniqueName,
    uploadedCount: uploadedPaths.length,
    uploadedPaths,
    failedEntries: [],
  };
}

/**
 * Retries strictly the failed entries from the latest partial folder import (`I02` / `C02`).
 * Re-verifies every entry's parent directory via shared `inspectUploadTargetPaths` before writing
 * so externally created files or unreadable directories are never silently overwritten.
 */
export async function retryImportWorkspaceDirectoryFilesAction(opts?: {
  confirmOverwrite?: (collisionPaths: string[]) => Promise<boolean>;
}): Promise<DirectoryImportResult | null> {
  if (retryingDirectoryImport) return null;
  const pending = pendingDirectoryImportRetry();
  if (!pending || !isAuthEpochCurrent(pending.authEpoch) || pending.entries.length === 0) {
    pendingDirectoryImportRetry.set(null);
    return null;
  }
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) {
    pendingDirectoryImportRetry.set(null);
    return null;
  }
  const epoch = pending.authEpoch;
  const safeWs = sanitizeWorkspaceName(pending.workspace);
  const rootUri = `awb://${safeWs}`;

  retryingDirectoryImport = true;
  try {
    const verification = await stay(inspectUploadTargetPaths({
      creds,
      rootUri,
      items: pending.entries,
      refreshToken: refreshCurrentCredentials,
      shouldContinue: () => isAuthEpochCurrent(epoch),
      allowMissingNestedDir: true,
    }));
    if (verification.aborted || !isAuthEpochCurrent(epoch)) return null;

    const unverifiedFailed: FailedDirectoryImportEntry[] = verification.unverified.map((u) => ({
      ...u.item,
      relPath: u.cleanRelPath,
      error: u.error,
    }));
    if (unverifiedFailed.length > 0) {
      showToast({
        id: "ws-imported",
        title: tr("rsb.files.uploadVerifyFailed"),
        description: unverifiedFailed[0].error,
        tone: "error",
      });
    }

    let allowOverwrite = false;
    const collisionPaths = verification.collisions.map((c) => c.cleanRelPath);
    if (verification.collisions.length > 0) {
      allowOverwrite = opts?.confirmOverwrite ? await stay(opts.confirmOverwrite(collisionPaths)) : false;
      if (!isAuthEpochCurrent(epoch)) return null;
    }

    const toUpload: DirectoryImportEntry[] = allowOverwrite
      ? [
          ...verification.ready.map((r) => r.item),
          ...verification.collisions.map((c) => c.item),
        ]
      : verification.ready.map((r) => r.item);
    const skippedCount = allowOverwrite ? 0 : verification.collisions.length;

    const uploadRes: DirectoryImportResult =
      toUpload.length > 0
        ? await stay(retryDirectoryImportFiles(
            creds,
            safeWs,
            toUpload,
            refreshCurrentCredentials,
            { shouldContinue: () => isAuthEpochCurrent(epoch) },
          ))
        : { workspace: safeWs, uploadedCount: 0, uploadedPaths: [], failedEntries: [] };

    if (!isAuthEpochCurrent(epoch)) return null;

    const remainingFailed: FailedDirectoryImportEntry[] = [
      ...unverifiedFailed,
      ...uploadRes.failedEntries,
    ];
    if (remainingFailed.length > 0) {
      pendingDirectoryImportRetry.set({
        workspace: safeWs,
        authEpoch: epoch,
        reason: unverifiedFailed[0]?.error ?? uploadRes.failedEntries[0]?.error,
        entries: remainingFailed,
      });
    } else {
      pendingDirectoryImportRetry.set(null);
    }

    if (skippedCount > 0 && uploadRes.uploadedCount === 0 && remainingFailed.length === 0) {
      showToast({
        id: "ws-imported",
        title: `${tr("rsb.files.uploadSkipped")} (${skippedCount})`,
        description: collisionPaths.join(", "),
        tone: "info",
      });
    } else if (skippedCount > 0 && uploadRes.uploadedCount > 0) {
      showToast({
        id: "ws-imported",
        title: `${tr("rsb.upload")} (${uploadRes.uploadedCount}), ${tr("rsb.files.uploadSkipped")} (${skippedCount})`,
        tone: "info",
      });
    }

    if (activeWorkspace()?.name === safeWs) {
      void navigateFilesDir(filesDirPath());
    }
    return {
      workspace: safeWs,
      uploadedCount: uploadRes.uploadedCount,
      uploadedPaths: uploadRes.uploadedPaths,
      failedEntries: remainingFailed,
      skippedCount,
      unverifiedCount: unverifiedFailed.length,
    };
  } finally {
    retryingDirectoryImport = false;
  }
}

/** Shared native OS folder picker + D-03 directory-preserving workspace import entry (`I02`, `#10`). */
export async function pickAndImportLocalFolderAction(
  preferredWorkspaceName?: string,
): Promise<DirectoryImportResult | null> {
  const epoch = getAuthEpoch();

  // Prefer native `DesktopFiles.pickFolderPath()` so empty local directories return their real path
  // instead of an ambiguous `[]`, and skip `.git`/`node_modules` without a 100-file cap.
  let nativePickerHandled = false;
  if (typeof DesktopFiles?.pickFolderPath === "function" && !isFolderPickerForTesting()) {
    try {
      const pickedDirPath = await stay(DesktopFiles.pickFolderPath());
      nativePickerHandled = true;
      if (!pickedDirPath || !isAuthEpochCurrent(epoch)) return null;
      const sessionImportApi = SessionImport as typeof SessionImport & {
        collectLocalProjectFilesAsync?: (dirPath: string) => Promise<string>;
      };
      const rawJson =
        typeof sessionImportApi.collectLocalProjectFilesAsync === "function"
          ? await stay(sessionImportApi.collectLocalProjectFilesAsync(pickedDirPath))
          : SessionImport.collectLocalProjectFilesJson(pickedDirPath);
      if (!isAuthEpochCurrent(epoch)) return null;
      const parsed = JSON.parse(rawJson) as {
        uploadable?: boolean;
        dirName?: string;
        dir_name?: string;
        files?: Array<{
          relPath?: string;
          rel_path?: string;
          dataB64?: string;
          data_b64?: string;
          size?: number;
        }>;
      };
      const cleanPath = pickedDirPath.replace(/[\\/]+$/, "");
      const fallbackLeaf = cleanPath.split(/[\\/]/).filter(Boolean).pop() ?? "";
      const dirName = (parsed.dirName ?? parsed.dir_name ?? "").trim();
      if (!dirName && !fallbackLeaf) {
        throw new Error(tr("importWs.openFolderLimitErr"));
      }
      if (!dirName && (!parsed.files || parsed.files.length === 0)) {
        // `collect_local_project_files` returns empty `dirName` for home/root or non-directory paths.
        throw new Error(tr("importWs.emptyDirOrRestricted"));
      }
      const entries: DirectoryImportEntry[] = (parsed.files ?? [])
        .map((f) => ({
          rel: f.relPath ?? f.rel_path,
          b64: f.dataB64 ?? f.data_b64,
        }))
        .filter((f): f is { rel: string; b64: string } => typeof f.rel === "string" && typeof f.b64 === "string")
        .map((f) => ({
          relPath: assertSafeUploadRelPath(f.rel, false),
          bytes: base64ToBytes(f.b64),
        }));
      const folderName = (preferredWorkspaceName && preferredWorkspaceName.trim()) || dirName || fallbackLeaf;
      const res = await stay(importWorkspaceFromDirectoryAction(folderName, entries));
      if (!isAuthEpochCurrent(epoch)) return res;
      if (res.failedEntries.length > 0) {
        showToast({
          id: "ws-imported",
          title: `${tr("importWs.openFolderPartial")} (${res.failedEntries.length})`,
          description: res.failedEntries.map((f) => f.relPath).join(", "),
          tone: "error",
        });
      } else {
        showToast({
          id: "ws-imported",
          title: `${tr("importWs.openFolderSuccess")}: ${res.workspace}`,
          tone: "success",
        });
      }
      return res;
    } catch (err) {
      if (!isAuthEpochCurrent(epoch)) return null;
      const msg = messageOf(err);
      const isUnavailable =
        !nativePickerHandled &&
        /not available|unsupported|file dialog|no file chooser|portal|wasm|unavailable|unimplemented/i.test(msg);
      if (!isUnavailable) {
        showToast({
          id: "ws-imported",
          title: msg,
          tone: "error",
        });
        return null;
      }
      // The dialog of NSH itself, where the extension has none.
    }
  }

  let picked: readonly FolderFile[];
  try {
    picked = await stay(pickFolderFiles());
  } catch (err) {
    if (!isAuthEpochCurrent(epoch)) return null;
    const isRange = err instanceof RangeError || /limit|100/i.test(String(err));
    showToast({
      id: "ws-imported",
      title: isRange ? tr("importWs.openFolderLimitErr") : messageOf(err),
      tone: "error",
    });
    return null;
  }
  if (!picked.length || !isAuthEpochCurrent(epoch)) return null;

  const rawItems: Array<{ name: string; relativePath?: string; bytes: Uint8Array; mimeType?: string }> = [];
  for (const item of picked) {
    if (!item.file || item.status === "tooLarge") {
      if (item.status === "tooLarge") {
        showToast({ title: `${tr("rsb.upload")} ${item.name}`, description: "File too large", tone: "error" });
      }
      continue;
    }
    rawItems.push({
      name: item.name,
      relativePath: item.relativePath || undefined,
      bytes: new Uint8Array(await stay(item.file.arrayBuffer())),
      mimeType: item.type || undefined,
    });
  }
  if (!rawItems.length || !isAuthEpochCurrent(epoch)) return null;

  try {
    const { folderName, entries } = normalizePickedFolderEntries(rawItems, preferredWorkspaceName);
    const res = await stay(importWorkspaceFromDirectoryAction(folderName, entries));
    if (!isAuthEpochCurrent(epoch)) return res;
    if (res.failedEntries.length > 0) {
      showToast({
        id: "ws-imported",
        title: `${tr("importWs.openFolderPartial")} (${res.failedEntries.length})`,
        description: res.failedEntries.map((f) => f.relPath).join(", "),
        tone: "error",
      });
    } else {
      showToast({
        id: "ws-imported",
        title: `${tr("importWs.openFolderSuccess")}: ${res.workspace}`,
        tone: "success",
      });
    }
    return res;
  } catch (err) {
    if (isAuthEpochCurrent(epoch)) {
      showToast({
        id: "ws-imported",
        title: messageOf(err),
        tone: "error",
      });
    }
    return null;
  }
}

/** Creates a uniquely named workspace from selected archive/files (extracting `.zip` on Execution Node). */
export async function importWorkspaceFromFilesAction(
  rawName: string,
  files: ReadonlyArray<ImportedFilePayload>,
): Promise<{ workspace: string; uploadedCount: number; extractedCount: number }> {
  const existing = workspaces().map((w) => w.name);
  const uniqueName = allocateUniqueWorkspaceName(rawName, existing);
  const creds = credentials();

  if (connectionMode() === "real" && creds) {
    const res = await stay(importFilesIntoNewWorkspace(
      creds,
      uniqueName,
      files,
      createWorkspace,
      refreshCurrentCredentials,
    ));
    createSoloSessionInWorkspace(res.workspace);
    recordClientLog(
      "info",
      "workspace-import",
      `Imported workspace=${res.workspace} files=${res.uploadedCount} extracted=${res.extractedCount}`,
    );
    return res;
  }

  await stay(createWorkspace(uniqueName));
  createSoloSessionInWorkspace(uniqueName);
  const extractedCount = files.some((f) => f.name.toLowerCase().endsWith(".zip")) ? Math.max(files.length, 3) : files.length;
  recordClientLog(
    "info",
    "workspace-import",
    `Demo imported workspace=${uniqueName} files=${files.length}`,
  );
  return {
    workspace: uniqueName,
    uploadedCount: files.length,
    extractedCount,
  };
}

const UPLOAD_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Generates a Crockford-safe `XXXX-XXXX` upload tracking code matching
 * `server/shared/awb_common/admin/client_logs.py` `_UPLOAD_CODE_RE`.
 */
export function generateDiagnosticsUploadCode(): string {
  const pick = () => UPLOAD_CODE_ALPHABET[Math.floor(Math.random() * UPLOAD_CODE_ALPHABET.length)] ?? "A";
  let left = "";
  let right = "";
  for (let i = 0; i < 4; i++) {
    left += pick();
    right += pick();
  }
  return `${left}-${right}`;
}

/** Uploads sanitized client diagnostics logs and returns the tracking code. */
export async function uploadDiagnosticsLogsAction(): Promise<{
  uploadCode: string;
  records: number;
  day: string;
}> {
  uploadDiagnosticsBusy.set(true);
  try {
    recordClientLog("info", "diagnostics", "Uploading sanitized diagnostics bundle");
    const uploadCode = generateDiagnosticsUploadCode();
    const creds = credentials();
    // Exact `_LOG_FIELDS = ("ts", "level", "src", "scope", "msg")` in `awb_common/admin/client_logs.py`.
    // Defense-in-depth (`B14.4`): re-sanitize scope, msg, and meta string fields right before upload.
    const logs = clientLogs().map((entry) => ({
      ts: entry.ts,
      level: entry.level,
      src: "renderer",
      scope: sanitizeLogText(entry.scope),
      msg: sanitizeLogText(entry.message),
    }));
    // Exact `_META_FIELDS` in `awb_common/admin/client_logs.py`.
    const platform =
      typeof process !== "undefined" && typeof process.platform === "string" && process.platform
        ? process.platform
        : "desktop";
    const meta: Record<string, string | number> = {
      uploadCode,
      userId: sanitizeLogText(creds?.userId || "anonymous"),
      appVersion: sanitizeLogText(getAppVersionSummary().version),
      platform: sanitizeLogText(platform),
      uiLanguage: sanitizeLogText(currentLocale()),
      reason: "manual",
    };
    const day = new Date().toISOString().slice(0, 10);
    if (connectionMode() === "real" && creds) {
      const res = await stay(uploadClientLogs(creds, { meta, logs }, refreshCurrentCredentials));
      const finalCode = res?.uploadCode || uploadCode;
      lastUploadCode.set(finalCode);
      return {
        uploadCode: finalCode,
        records: typeof res?.records === "number" ? res.records : logs.length,
        day: res?.day || day,
      };
    }
    lastUploadCode.set(uploadCode);
    return { uploadCode, records: logs.length, day };
  } catch (err) {
    const msg = messageOf(err);
    recordClientLog("error", "diagnostics", `Upload failed: ${msg}`);
    throw err;
  } finally {
    uploadDiagnosticsBusy.set(false);
  }
}
