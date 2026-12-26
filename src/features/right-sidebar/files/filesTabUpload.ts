/**
 * [INPUT]:  `Picker`, `inspectUploadTargetPaths`, `planWorkspaceBatchUpload`, `uploadWorkspaceFile`,
 *           `workFolder`, `filesDirPath`, `filesEntries`, `authEpochVersion`, `stay`.
 * [OUTPUT]: `createFilesTabUploadController` owning `failedUploadBatch`, auth-epoch/workspace
 *           invalidation `effect()`, fail-closed pre-flight target verification (`C01`/`C02`),
 *           collision confirmation, partial-failure retention, and failed-only retry.
 * [POS]:    Batch upload & retry coordinator extracted from `FilesTab.tsx` (`src/features/right-sidebar/files/filesTabUpload.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Picker, effect, signal } from "nsh";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import {
  connectionMode,
  credentials,
  filesDirPath,
  filesEntries,
  getAuthEpoch,
  isAuthEpochCurrent,
  refreshCurrentCredentials,
  workFolder,
} from "../../../state/appStore";
import { authEpochVersion } from "../../../state/authEpoch";
import { stay } from "../../../state/windowState";
import {
  assertSafeUploadFileName,
  inspectUploadTargetPaths,
  planWorkspaceBatchUpload,
  uploadWorkspaceFile,
  type BatchUploadCandidate,
} from "../../../transport/nodeM3Client";
import { messageOf } from "../../../utils/errors";
import { reportSilentError } from "../../../utils/diagnostics";

export interface FailedUploadBatch {
  wsId: string;
  rootUri: string;
  targetDir: string;
  authEpoch: number;
  reason?: string;
  items: Array<BatchUploadCandidate & { error: string }>;
}

export function createFilesTabUploadController(options: {
  navigateDirWithLoading: (targetDir: string) => Promise<void>;
}) {
  const failedUploadBatch = signal<FailedUploadBatch | null>(null);
  let retryingFailedUploads = false;

  effect(() => {
    void authEpochVersion();
    const wsId = workFolder()?.id ?? "";
    const cur = failedUploadBatch();
    if (cur && (cur.wsId !== wsId || !isAuthEpochCurrent(cur.authEpoch))) {
      failedUploadBatch.set(null);
    }
  });

  async function executeBatchUploadItems(
    origin: {
      mode: "demo" | "real";
      epoch: number;
      creds: ReturnType<typeof credentials>;
      wsId: string;
      rootUri: string;
      targetDir: string;
    },
    items: ReadonlyArray<BatchUploadCandidate>,
    skippedCount: number,
  ): Promise<void> {
    let uploaded = 0;
    const failed: Array<BatchUploadCandidate & { error: string }> = [];

    for (const item of items) {
      if (!isAuthEpochCurrent(origin.epoch)) {
        return;
      }
      if (origin.mode === "demo") {
        const cleanName = assertSafeUploadFileName(item.name);
        const dest = origin.targetDir ? `${origin.targetDir}/${cleanName}` : cleanName;
        if (workFolder()?.id === origin.wsId && filesDirPath() === origin.targetDir) {
          filesEntries.update((list) => [
            { name: cleanName, path: dest, type: "file", size: item.bytes.byteLength },
            ...list.filter((e) => e.name !== cleanName),
          ]);
        }
        uploaded += 1;
        continue;
      }
      if (!origin.creds) continue;
      try {
        await stay(uploadWorkspaceFile(
          origin.creds,
          origin.rootUri,
          item.name,
          item.bytes,
          item.mimeType ?? "application/octet-stream",
          refreshCurrentCredentials,
          { targetDir: origin.targetDir, exactName: true },
        ));
        uploaded += 1;
      } catch (err) {
        const msg = messageOf(err);
        failed.push({ ...item, error: msg });
        if (isAuthEpochCurrent(origin.epoch)) {
          showToast({
            title: `${tr("rsb.upload")} ${item.name}`,
            description: msg,
            tone: "error",
          });
        }
      }
    }

    if (!isAuthEpochCurrent(origin.epoch)) return;

    if (failed.length > 0) {
      if (workFolder()?.id === origin.wsId) {
        failedUploadBatch.set({
          wsId: origin.wsId,
          rootUri: origin.rootUri,
          targetDir: origin.targetDir,
          authEpoch: origin.epoch,
          items: failed,
        });
      }
    } else if (failedUploadBatch()?.wsId === origin.wsId) {
      failedUploadBatch.set(null);
    }

    if (uploaded > 0) {
      showToast({ title: `${tr("rsb.upload")} (${uploaded})`, tone: "success" });
    } else if (skippedCount > 0 && failed.length === 0) {
      showToast({ title: `${tr("rsb.files.uploadSkipped")} (${skippedCount})`, tone: "info" });
    }

    // Never refresh another workspace's file list if the user switched workspaces mid-upload (`I01`).
    if (
      origin.mode === "real" &&
      workFolder()?.id === origin.wsId &&
      filesDirPath() === origin.targetDir
    ) {
      await stay(options.navigateDirWithLoading(origin.targetDir));
    }
  }

  async function handleUploadToWorkspace(): Promise<void> {
    const originEpoch = getAuthEpoch();
    const originMode = connectionMode();
    const originCreds = credentials();
    const originWs = workFolder();
    const originDir = filesDirPath();
    if (originMode === "real" && (!originCreds || !originWs)) return;

    const picked = await stay(
      Picker.pickFiles({ multiple: true }).catch((err) => {
        reportSilentError("filesTab.pickFiles", err);
        showToast({ title: tr("common.pickFilesFailed"), description: messageOf(err), tone: "error" });
        return [];
      }),
    );
    if (!picked.length || !isAuthEpochCurrent(originEpoch)) return;
    if (originWs && workFolder()?.id !== originWs.id) return;

    const candidates: BatchUploadCandidate[] = [];
    for (const item of picked) {
      if (!item.file || item.status === "tooLarge") {
        if (item.status === "tooLarge") {
          showToast({ title: `${tr("rsb.upload")} ${item.name}`, description: "File too large", tone: "error" });
        }
        continue;
      }
      const buf = new Uint8Array(await stay(item.file.arrayBuffer()));
      candidates.push({ name: item.name, bytes: buf, mimeType: item.type || undefined });
    }
    if (!candidates.length || !isAuthEpochCurrent(originEpoch)) return;
    if (originWs && workFolder()?.id !== originWs.id) return;

    // Validate path/name safety and same-batch collisions before any remote directory query (`C01`).
    let prePlan: ReturnType<typeof planWorkspaceBatchUpload>;
    try {
      const demoExisting = originMode === "demo" ? filesEntries().map((e) => e.name) : [];
      prePlan = planWorkspaceBatchUpload(candidates, originDir, demoExisting);
    } catch (err) {
      showToast({
        title: tr("rsb.upload"),
        description: messageOf(err),
        tone: "error",
      });
      return;
    }

    for (const bad of prePlan.invalid) {
      showToast({ title: `${tr("rsb.upload")} ${bad.name}`, description: bad.error, tone: "error" });
    }
    if (prePlan.batchCollisions.length > 0) {
      showToast({
        title: tr("rsb.files.uploadBatchCollision"),
        description: prePlan.batchCollisions.map((c) => c.targetRelPath).join(", "),
        tone: "error",
      });
    }
    if (prePlan.accepted.length === 0) return;

    let readyItems: BatchUploadCandidate[] = [];
    let collidingItems: Array<{ item: BatchUploadCandidate; targetRelPath: string }> = [];

    if (originMode === "real" && originCreds && originWs) {
      // Fail closed (`C01`): NEVER fall back to cached `filesEntries()` when live directory listing
      // fails. Preserve existing files and keep validated candidates in `failedUploadBatch` for retry.
      const verification = await stay(inspectUploadTargetPaths({
        creds: originCreds,
        rootUri: originWs.rootUri,
        items: prePlan.accepted.map((it) => ({ candidate: it, relPath: it.targetRelPath })),
        refreshToken: refreshCurrentCredentials,
        shouldContinue: () => isAuthEpochCurrent(originEpoch),
      }));
      if (verification.aborted || !isAuthEpochCurrent(originEpoch)) return;
      if (workFolder()?.id !== originWs.id) return;

      if (verification.unverified.length > 0) {
        const firstErr = verification.unverified[0].error;
        showToast({
          title: tr("rsb.files.uploadVerifyFailed"),
          description: firstErr,
          tone: "error",
        });
        failedUploadBatch.set({
          wsId: originWs.id,
          rootUri: originWs.rootUri,
          targetDir: prePlan.cleanDir,
          authEpoch: originEpoch,
          reason: firstErr,
          items: verification.unverified.map((u) => ({
            name: u.item.candidate.name,
            bytes: u.item.candidate.bytes,
            mimeType: u.item.candidate.mimeType,
            error: u.error,
          })),
        });
        return;
      }

      readyItems = verification.ready.map((r) => r.item.candidate);
      collidingItems = verification.collisions.map((c) => ({
        item: c.item.candidate,
        targetRelPath: c.cleanRelPath,
      }));
    } else {
      readyItems = prePlan.accepted.filter((it) => !it.existsInTarget);
      collidingItems = prePlan.accepted
        .filter((it) => it.existsInTarget)
        .map((it) => ({ item: it, targetRelPath: it.targetRelPath }));
    }

    let allowOverwriteExisting = false;
    if (collidingItems.length > 0) {
      allowOverwriteExisting = await stay(requestConfirm({
        testID: "rsb-upload-overwrite-confirm",
        title: tr("rsb.files.uploadOverwriteTitle"),
        description: `${tr("rsb.files.uploadOverwriteDesc")}\n${collidingItems.map((c) => c.targetRelPath).join(", ")}`,
        confirmLabel: tr("rsb.files.uploadOverwriteConfirm"),
        cancelLabel: tr("rsb.files.uploadOverwriteSkip"),
        destructive: true,
      }));
      if (!isAuthEpochCurrent(originEpoch)) return;
    }

    const toUpload = allowOverwriteExisting
      ? [...readyItems, ...collidingItems.map((c) => c.item)]
      : readyItems;
    const skippedCount = allowOverwriteExisting ? 0 : collidingItems.length;

    await stay(executeBatchUploadItems(
      {
        mode: originMode,
        epoch: originEpoch,
        creds: originCreds,
        wsId: originWs?.id ?? "default",
        rootUri: originWs?.rootUri ?? "awb://default",
        targetDir: prePlan.cleanDir,
      },
      toUpload,
      skippedCount,
    ));
  }

  async function handleRetryFailedUploads(): Promise<void> {
    if (retryingFailedUploads) return;
    const batch = failedUploadBatch();
    if (!batch || !isAuthEpochCurrent(batch.authEpoch) || batch.items.length === 0) {
      failedUploadBatch.set(null);
      return;
    }
    const mode = connectionMode();
    const creds = credentials();
    if (mode === "real" && !creds) {
      failedUploadBatch.set(null);
      return;
    }

    retryingFailedUploads = true;
    try {
      let readyItems: BatchUploadCandidate[] = [];
      let collidingItems: Array<{ item: BatchUploadCandidate; targetRelPath: string }> = [];

      if (mode === "real" && creds) {
        // Re-verify live target directory before retrying (`C02`): another writer may have created
        // the file after the initial failure, or listing may still be unavailable.
        const verification = await stay(inspectUploadTargetPaths({
          creds,
          rootUri: batch.rootUri,
          items: batch.items.map((it) => {
            const cleanName = assertSafeUploadFileName(it.name);
            const relPath = batch.targetDir ? `${batch.targetDir}/${cleanName}` : cleanName;
            return { candidate: it, relPath };
          }),
          refreshToken: refreshCurrentCredentials,
          shouldContinue: () => isAuthEpochCurrent(batch.authEpoch),
        }));
        if (verification.aborted || !isAuthEpochCurrent(batch.authEpoch)) return;

        if (verification.unverified.length > 0) {
          const firstErr = verification.unverified[0].error;
          showToast({
            title: tr("rsb.files.uploadVerifyFailed"),
            description: firstErr,
            tone: "error",
          });
          if (workFolder()?.id === batch.wsId) {
            failedUploadBatch.set({
              ...batch,
              reason: firstErr,
              items: verification.unverified.map((u) => ({
                ...u.item.candidate,
                error: u.error,
              })),
            });
          }
          return;
        }

        readyItems = verification.ready.map((r) => r.item.candidate);
        collidingItems = verification.collisions.map((c) => ({
          item: c.item.candidate,
          targetRelPath: c.cleanRelPath,
        }));
      } else {
        const demoExisting =
          workFolder()?.id === batch.wsId && filesDirPath() === batch.targetDir
            ? filesEntries().map((e) => e.name)
            : [];
        const plan = planWorkspaceBatchUpload(batch.items, batch.targetDir, demoExisting);
        readyItems = plan.accepted.filter((it) => !it.existsInTarget);
        collidingItems = plan.accepted
          .filter((it) => it.existsInTarget)
          .map((it) => ({ item: it, targetRelPath: it.targetRelPath }));
      }

      let allowOverwriteExisting = false;
      if (collidingItems.length > 0) {
        allowOverwriteExisting = await stay(requestConfirm({
          testID: "rsb-upload-overwrite-confirm",
          title: tr("rsb.files.uploadOverwriteTitle"),
          description: `${tr("rsb.files.uploadOverwriteDesc")}\n${collidingItems.map((c) => c.targetRelPath).join(", ")}`,
          confirmLabel: tr("rsb.files.uploadOverwriteConfirm"),
          cancelLabel: tr("rsb.files.uploadOverwriteSkip"),
          destructive: true,
        }));
        if (!isAuthEpochCurrent(batch.authEpoch)) return;
      }

      const toUpload = allowOverwriteExisting
        ? [...readyItems, ...collidingItems.map((c) => c.item)]
        : readyItems;
      const skippedCount = allowOverwriteExisting ? 0 : collidingItems.length;

      failedUploadBatch.set(null);
      await stay(executeBatchUploadItems(
        {
          mode,
          epoch: batch.authEpoch,
          creds,
          wsId: batch.wsId,
          rootUri: batch.rootUri,
          targetDir: batch.targetDir,
        },
        toUpload,
        skippedCount,
      ));
    } finally {
      retryingFailedUploads = false;
    }
  }

  return {
    failedUploadBatch,
    handleUploadToWorkspace,
    handleRetryFailedUploads,
  };
}
