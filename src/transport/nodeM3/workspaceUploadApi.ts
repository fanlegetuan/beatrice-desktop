/**
 * INPUT: AWB/SSH workspace credentials, file/directory payloads, live directory listing adapters
 * OUTPUT: Upload validation, single/batch upload, archive extraction, and directory import APIs
 * POS: Node M3 filesystem upload & mutation transport module (re-exported by `workspaceFsApi.ts`)
 */
import {
  assertSafeRelativePath,
  joinStrictAwbRelPath,
  joinStrictPosixPath,
  parseAwbWorkdir,
  parseSshProjectWorkingDir,
} from "../../protocol/awbProfile";
import { isSavepointSupportedForWorkdir } from "../../protocol/capabilityGates";
import { bytesToBase64 } from "../../utils/base64";
import { messageOf } from "../../utils/errors";
import { utf8ByteLength } from "../../utils/text";
import { assertSameAuthAccount } from "../controlPlane";
import {
  buildNodeFetchTarget,
  listWorkspaceDir,
  nodeRpc,
  type RefreshTokenFn,
} from "../nodeClient";
import type { AwbSessionCredentials, ComposerAttachment, WorkspaceFsEntry } from "../types";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";

function joinPosixPath(baseDir: string, relPath: string): string {
  return joinStrictPosixPath(baseDir, relPath);
}

function joinAwbRelPath(baseRel: string, childRel: string): string {
  return joinStrictAwbRelPath(baseRel, childRel);
}

const SSH_UPLOAD_CHUNK_BYTES = 1_048_576;
const POSIX_NAME_MAX_UTF8_BYTES = 255;

/**
 * Validates a single file or directory name component without lossy character replacement (`I01`).
 * Preserves Unicode (CJK, Japanese, Korean, accented Latin, etc.), spaces, fullwidth punctuation,
 * hyphens, underscores, and dots verbatim while rejecting separators, traversal names, control
 * characters, empty/whitespace-only names, and names exceeding POSIX `NAME_MAX` (255 UTF-8 bytes).
 */
export function assertSafeUploadFileName(rawName: string): string {
  if (typeof rawName !== "string" || rawName.length === 0 || rawName.trim().length === 0) {
    throw new Error("Invalid file name: name cannot be empty");
  }
  if (rawName === "." || rawName === "..") {
    throw new Error(`Invalid file name: '${rawName}' is reserved`);
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    throw new Error(`Invalid file name '${rawName}': path separators are not allowed`);
  }
  if (/[\x00-\x1f\x7f]/.test(rawName)) {
    throw new Error(`Invalid file name '${rawName}': control characters are not allowed`);
  }
  if (utf8ByteLength(rawName) > POSIX_NAME_MAX_UTF8_BYTES) {
    throw new Error(`Invalid file name '${rawName}': exceeds ${POSIX_NAME_MAX_UTF8_BYTES} UTF-8 bytes`);
  }
  return rawName;
}

/**
 * Validates a relative upload path (directory or multi-segment file path) strictly (`I01` / `I02`):
 * rejects absolute paths (leading `/`), Windows drive prefixes, backslashes, NUL/control chars,
 * empty segments (`a//b`), `.` / `..`, and any segment violating `assertSafeUploadFileName`.
 */
export function assertSafeUploadRelPath(rawRelPath: string, allowEmpty = false): string {
  if (typeof rawRelPath !== "string") {
    if (allowEmpty) return "";
    throw new Error("Invalid relative path: path cannot be empty");
  }
  if (rawRelPath === "") {
    if (allowEmpty) return "";
    throw new Error("Invalid relative path: path cannot be empty");
  }
  if (rawRelPath.startsWith("/")) {
    throw new Error(`Invalid relative path '${rawRelPath}': absolute paths are not allowed`);
  }
  if (rawRelPath.includes("\\") || /[\x00-\x1f\x7f]/.test(rawRelPath)) {
    throw new Error(`Invalid relative path '${rawRelPath}': backslashes and control characters are not allowed`);
  }
  if (/^[A-Za-z]:/.test(rawRelPath.trim())) {
    throw new Error(`Invalid relative path '${rawRelPath}': drive prefixes are not allowed`);
  }
  const normalized = allowEmpty ? rawRelPath.replace(/\/+$/, "") : rawRelPath;
  if (normalized === "") {
    if (allowEmpty) return "";
    throw new Error("Invalid relative path: path cannot be empty");
  }
  const segments = normalized.split("/");
  const validated: string[] = [];
  for (const seg of segments) {
    if (seg === "") {
      throw new Error(`Invalid relative path '${rawRelPath}': empty path segments are not allowed`);
    }
    validated.push(assertSafeUploadFileName(seg));
  }
  return validated.join("/");
}

/**
 * Safe single-component name for timestamped composer attachment uploads (`uploads/<ts>-<name>`).
 * Preserves Unicode, spaces, hyphens, underscores, and punctuation without colliding CJK names.
 */
function sanitizeAttachmentFileName(rawName: string): string {
  const replaced = String(rawName ?? "")
    .replace(/[\\/]/g, "_")
    .replace(/[\x00-\x1f\x7f]/g, "_")
    .trim();
  if (!replaced || replaced === "." || replaced === "..") {
    return "attachment";
  }
  // Keep room for `<timestamp>-` prefix under POSIX 255-byte NAME_MAX.
  const encoder = new TextEncoder();
  if (encoder.encode(replaced).byteLength <= 200) {
    return replaced;
  }
  let out = "";
  let bytes = 0;
  for (const ch of replaced) {
    const chBytes = encoder.encode(ch).byteLength;
    if (bytes + chBytes > 200) break;
    out += ch;
    bytes += chBytes;
  }
  return out || "attachment";
}

let lastStamp = 0;

/** Where a file that goes with a message will lie, seen from the folder of the project. No two get the same place. */
export function attachmentPlace(workdir: string, fileName: string): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  const relPath = `uploads/${lastStamp}-${sanitizeAttachmentFileName(fileName)}`;
  return parseSshProjectWorkingDir(workdir) ? relPath : joinAwbRelPath(parseAwbWorkdir(workdir).rel, relPath);
}

export async function uploadWorkspaceFile(
  creds: AwbSessionCredentials,
  workdir: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType = "application/octet-stream",
  refreshToken?: RefreshTokenFn,
  opts?: { targetDir?: string; exactName?: boolean; preserveRelativePath?: boolean; /** One of `attachmentPlace`. */ place?: string },
): Promise<ComposerAttachment> {
  let cleanIdSegment: string;
  let relPath: string;
  if (opts?.place) {
    relPath = opts.place;
    cleanIdSegment = sanitizeAttachmentFileName(fileName);
  } else if (opts?.preserveRelativePath) {
    const cleanRel = assertSafeUploadRelPath(fileName, false);
    const cleanDir = opts.targetDir ? assertSafeUploadRelPath(opts.targetDir, true) : "";
    relPath = cleanDir ? joinAwbRelPath(cleanDir, cleanRel) : cleanRel;
    cleanIdSegment = cleanRel.split("/").pop() ?? "file";
  } else if (opts?.exactName || opts?.targetDir !== undefined) {
    const cleanName = assertSafeUploadFileName(fileName);
    const cleanDir = opts?.targetDir ? assertSafeUploadRelPath(opts.targetDir, true) : "";
    relPath = cleanDir ? joinAwbRelPath(cleanDir, cleanName) : cleanName;
    cleanIdSegment = cleanName;
  } else {
    const safeAttachName = sanitizeAttachmentFileName(fileName);
    relPath = `uploads/${Date.now()}-${safeAttachName}`;
    cleanIdSegment = safeAttachName;
  }
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    const absPath = joinPosixPath(ssh.dir, relPath);
    if (bytes.byteLength === 0) {
      await nodeRpc(
        creds,
        "ssh_fs_write_chunk",
        { host: ssh.host, path: absPath, offset: 0, data_b64: "", last: true },
        refreshToken,
      );
    } else {
      for (let offset = 0; offset < bytes.byteLength; offset += SSH_UPLOAD_CHUNK_BYTES) {
        const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + SSH_UPLOAD_CHUNK_BYTES));
        const last = offset + slice.byteLength >= bytes.byteLength;
        await nodeRpc(
          creds,
          "ssh_fs_write_chunk",
          {
            host: ssh.host,
            path: absPath,
            offset,
            data_b64: bytesToBase64(slice),
            last,
          },
          refreshToken,
        );
      }
    }
    return {
      id: `att-${Date.now()}-${cleanIdSegment}`,
      name: fileName,
      remotePath: relPath,
      size: bytes.byteLength,
      mimeType,
    };
  }

  const { workspace, rel } = parseAwbWorkdir(workdir);
  const effectiveRel = opts?.place ?? joinAwbRelPath(rel, relPath);
  const qs = new URLSearchParams({ workspace, path: effectiveRel }).toString();
  const { url, extraHeaders } = buildNodeFetchTarget(creds.nodeUrl, `/fs/upload?${qs}`);
  const bodyCopy = new Uint8Array(bytes.byteLength);
  bodyCopy.set(bytes);
  const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
    const res = await serverFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.nodeAccessToken}`,
        "Content-Type": "application/octet-stream",
        ...extraHeaders,
      },
      body: bodyCopy,
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401 && refreshToken) {
      return { unauthorized: true as const };
    }
    const text = await res.text();
    return { unauthorized: false as const, ok: res.ok, status: res.status, text };
  });
  if (outcome.unauthorized) {
    const next = assertSameAuthAccount(creds, await refreshToken!(creds.nodeAccessToken));
    return uploadWorkspaceFile(next, workdir, fileName, bytes, mimeType, undefined, opts);
  }
  const { ok, status, text } = outcome;
  let json: { error?: string } = {};
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") json = parsed as { error?: string };
    } catch {
      json = {};
    }
  }
  if (!ok || json.error) {
    throw new Error(json.error || `Upload failed HTTP ${status}`);
  }
  return {
    id: `att-${Date.now()}-${cleanIdSegment}`,
    name: fileName,
    remotePath: effectiveRel,
    size: bytes.byteLength,
    mimeType,
  };
}

export async function createWorkspaceDir(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    await nodeRpc(
      creds,
      "ssh_fs_mkdir",
      { host: ssh.host, path: joinPosixPath(ssh.dir, relPath) },
      refreshToken,
    );
    return;
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  await nodeRpc(creds, "fs_mkdir", { workspace, path: joinAwbRelPath(rel, relPath) }, refreshToken);
}

export async function deleteWorkspacePath(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    await nodeRpc(
      creds,
      "ssh_fs_delete",
      { host: ssh.host, path: joinPosixPath(ssh.dir, relPath) },
      refreshToken,
    );
    return;
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  await nodeRpc(creds, "fs_delete", { workspace, path: joinAwbRelPath(rel, relPath) }, refreshToken);
}

export async function extractWorkspaceArchive(
  creds: AwbSessionCredentials,
  workdir: string,
  archiveRelPath: string,
  destPrefix = "",
  refreshToken?: RefreshTokenFn,
): Promise<{ files_extracted?: number }> {
  const check = isSavepointSupportedForWorkdir(workdir);
  if (!check.supported) throw new Error(check.reason ?? "Unsupported workspace URI");
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const safeArchive = assertSafeRelativePath(archiveRelPath, false);
  const safeDest = assertSafeRelativePath(destPrefix, true);
  return nodeRpc(
    creds,
    "fs_extract_archive",
    {
      workspace,
      path: joinStrictAwbRelPath(rel, safeArchive),
      dest_prefix: joinStrictAwbRelPath(rel, safeDest),
      delete_archive: false,
    },
    refreshToken,
  );
}

/** Sanitizes a user-supplied workspace or archive folder name into a valid AWB workspace slug. */
export function sanitizeWorkspaceName(rawName: string): string {
  const collapsed = rawName
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._\u4e00-\u9fff-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 64);
  return collapsed || "imported-workspace";
}

/** Allocates a collision-free workspace name against existing workspaces. */
export function allocateUniqueWorkspaceName(
  rawBaseName: string,
  existingNames: ReadonlyArray<string>,
): string {
  const base = sanitizeWorkspaceName(rawBaseName);
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  let idx = 2;
  while (taken.has(`${base}-${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${base}-${idx}`;
}

export interface ImportedFilePayload {
  name: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export interface DirectoryImportEntry {
  relPath: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export interface FailedDirectoryImportEntry extends DirectoryImportEntry {
  error: string;
}

export interface DirectoryImportResult {
  workspace: string;
  uploadedCount: number;
  uploadedPaths: string[];
  failedEntries: FailedDirectoryImportEntry[];
  skippedCount?: number;
  unverifiedCount?: number;
}

export interface BatchUploadCandidate {
  name: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export interface PlannedBatchUploadItem extends BatchUploadCandidate {
  cleanName: string;
  targetRelPath: string;
  existsInTarget: boolean;
}

export interface WorkspaceBatchUploadPlan {
  cleanDir: string;
  accepted: PlannedBatchUploadItem[];
  existingCollisions: Array<{ name: string; targetRelPath: string }>;
  batchCollisions: Array<{ name: string; targetRelPath: string; error: string }>;
  invalid: Array<{ name: string; error: string }>;
}

/**
 * Validates and plans a multi-file upload into `targetDir` (`I01`):
 * - validates `targetDir` and every filename without lossy character replacement;
 * - catches same-batch destination collisions so a later file never silently overwrites an earlier one;
 * - flags targets already present in `existingEntryNames` so UI must explicitly confirm or skip.
 */
export function planWorkspaceBatchUpload(
  candidates: ReadonlyArray<BatchUploadCandidate>,
  targetDir: string,
  existingEntryNames: ReadonlyArray<string>,
): WorkspaceBatchUploadPlan {
  const cleanDir = assertSafeUploadRelPath(targetDir, true);
  // Compare against exact target filesystem entry names verbatim (`C01`): never `.trim()` existing
  // names, otherwise files with leading/trailing spaces (e.g. `" 甲方.txt"`) miss collision detection.
  const existingSet = new Set(existingEntryNames.filter((n) => typeof n === "string" && n.length > 0));
  const seenTargets = new Set<string>();
  const accepted: PlannedBatchUploadItem[] = [];
  const existingCollisions: Array<{ name: string; targetRelPath: string }> = [];
  const batchCollisions: Array<{ name: string; targetRelPath: string; error: string }> = [];
  const invalid: Array<{ name: string; error: string }> = [];

  for (const item of candidates) {
    let cleanName: string;
    try {
      cleanName = assertSafeUploadFileName(item.name);
    } catch (err) {
      invalid.push({
        name: item.name,
        error: messageOf(err),
      });
      continue;
    }
    const targetRelPath = cleanDir ? joinAwbRelPath(cleanDir, cleanName) : cleanName;
    if (seenTargets.has(targetRelPath)) {
      batchCollisions.push({
        name: item.name,
        targetRelPath,
        error: `Duplicate upload target '${targetRelPath}' in the same batch`,
      });
      continue;
    }
    seenTargets.add(targetRelPath);
    const existsInTarget = existingSet.has(cleanName);
    if (existsInTarget) {
      existingCollisions.push({ name: cleanName, targetRelPath });
    }
    accepted.push({
      ...item,
      cleanName,
      targetRelPath,
      existsInTarget,
    });
  }

  return { cleanDir, accepted, existingCollisions, batchCollisions, invalid };
}

export interface VerifiedUploadTarget<T extends { relPath: string }> {
  item: T;
  cleanRelPath: string;
  parentDir: string;
  fileName: string;
}

export interface UploadTargetVerificationResult<T extends { relPath: string }> {
  ready: Array<VerifiedUploadTarget<T>>;
  collisions: Array<VerifiedUploadTarget<T>>;
  unverified: Array<{ item: T; cleanRelPath: string; parentDir: string; error: string }>;
  queriedDirs: string[];
  aborted: boolean;
}

function isExplicitNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\bfs_not_found\b|\bpath not found\b|\bENOENT\b/i.test(msg);
}

/**
 * Shared pre-write target verifier used by both right-sidebar uploads/retries and directory-import
 * retries (`C01` / `C02`):
 * - queries each unique parent directory at most once per call;
 * - compares candidate filenames against exact live `entry.name` values (no `.trim()`), matching
 *   `planWorkspaceBatchUpload`;
 * - fails closed on any listing failure (`unverified`, 0 writes);
 * - when `allowMissingNestedDir` is enabled for nested directory-import subdirs and a subdir returns
 *   explicit `fs_not_found`, verifies a readable ancestor directory confirms the missing subdir does
 *   not exist before treating its children as absent (if ancestor listing fails or finds a conflicting
 *   file at the subdir path, still fails closed).
 *
 * Note: Because Execution Node `/fs/upload` and `ssh_fs_write_chunk` do not expose conditional
 * create-if-absent headers (`If-None-Match` / `O_EXCL`), client-side check-then-write retains an
 * inherent TOCTOU window under concurrent external writers.
 */
export async function inspectUploadTargetPaths<T extends { relPath: string }>(args: {
  creds: AwbSessionCredentials;
  rootUri: string;
  items: ReadonlyArray<T>;
  refreshToken?: RefreshTokenFn;
  shouldContinue?: () => boolean;
  listDirFn?: (
    creds: AwbSessionCredentials,
    workdir: string,
    relDir: string,
    refreshToken?: RefreshTokenFn,
  ) => Promise<WorkspaceFsEntry[]>;
  allowMissingNestedDir?: boolean;
}): Promise<UploadTargetVerificationResult<T>> {
  const listDir = args.listDirFn ?? listWorkspaceDir;
  const queriedDirs: string[] = [];
  const dirCache = new Map<
    string,
    { ok: true; entries: Map<string, WorkspaceFsEntry> } | { ok: false; error: string; notFound?: boolean }
  >();

  const queryDirOnce = async (
    dir: string,
  ): Promise<
    | { ok: true; entries: Map<string, WorkspaceFsEntry> }
    | { ok: false; error: string; notFound?: boolean }
    | { aborted: true }
  > => {
    const cached = dirCache.get(dir);
    if (cached) return cached;
    if (args.shouldContinue && !args.shouldContinue()) {
      return { aborted: true };
    }
    queriedDirs.push(dir);
    try {
      const entries = await listDir(args.creds, args.rootUri, dir, args.refreshToken);
      if (args.shouldContinue && !args.shouldContinue()) {
        return { aborted: true };
      }
      const map = new Map<string, WorkspaceFsEntry>();
      for (const entry of entries) {
        if (typeof entry.name === "string" && entry.name.length > 0) {
          map.set(entry.name, entry);
        }
      }
      const record = { ok: true as const, entries: map };
      dirCache.set(dir, record);
      return record;
    } catch (err) {
      if (args.shouldContinue && !args.shouldContinue()) {
        return { aborted: true };
      }
      const record = {
        ok: false as const,
        error: messageOf(err),
        notFound: isExplicitNotFoundError(err),
      };
      dirCache.set(dir, record);
      return record;
    }
  };

  /**
   * Walks up from a `fs_not_found` nested parentDir to verify an existing readable ancestor confirms
   * the subdir itself genuinely does not exist (and is not blocked by a file of the same name).
   */
  const verifyMissingSubdirViaAncestor = async (
    missingDir: string,
  ): Promise<"proven-absent" | { unverified: string } | "aborted"> => {
    const parts = missingDir.split("/");
    for (let depth = parts.length - 1; depth >= 0; depth -= 1) {
      const ancestor = parts.slice(0, depth).join("/");
      const childSeg = parts[depth];
      const res = await queryDirOnce(ancestor);
      if ("aborted" in res) return "aborted";
      if (res.ok) {
        const existingChild = res.entries.get(childSeg);
        if (!existingChild) return "proven-absent";
        if (existingChild.type !== "dir") {
          return { unverified: `Parent path '${parts.slice(0, depth + 1).join("/")}' already exists as a file` };
        }
        return { unverified: `Directory '${missingDir}' reported not found while parent lists '${childSeg}'` };
      }
      if (!res.notFound || depth === 0) {
        return { unverified: res.error };
      }
    }
    return { unverified: `Could not verify directory '${missingDir}'` };
  };

  const ready: Array<VerifiedUploadTarget<T>> = [];
  const collisions: Array<VerifiedUploadTarget<T>> = [];
  const unverified: Array<{ item: T; cleanRelPath: string; parentDir: string; error: string }> = [];

  for (const item of args.items) {
    if (args.shouldContinue && !args.shouldContinue()) {
      return { ready: [], collisions: [], unverified: [], queriedDirs, aborted: true };
    }
    let cleanRelPath: string;
    try {
      cleanRelPath = assertSafeUploadRelPath(item.relPath, false);
    } catch (err) {
      unverified.push({
        item,
        cleanRelPath: item.relPath,
        parentDir: "",
        error: messageOf(err),
      });
      continue;
    }
    const slashIdx = cleanRelPath.lastIndexOf("/");
    const parentDir = slashIdx > 0 ? cleanRelPath.slice(0, slashIdx) : "";
    const fileName = slashIdx > 0 ? cleanRelPath.slice(slashIdx + 1) : cleanRelPath;

    const dirRes = await queryDirOnce(parentDir);
    if ("aborted" in dirRes) {
      return { ready: [], collisions: [], unverified: [], queriedDirs, aborted: true };
    }
    if (!dirRes.ok) {
      if (args.allowMissingNestedDir && parentDir !== "" && dirRes.notFound) {
        const ancestorCheck = await verifyMissingSubdirViaAncestor(parentDir);
        if (ancestorCheck === "aborted") {
          return { ready: [], collisions: [], unverified: [], queriedDirs, aborted: true };
        }
        if (ancestorCheck === "proven-absent") {
          ready.push({ item, cleanRelPath, parentDir, fileName });
          continue;
        }
        unverified.push({ item, cleanRelPath, parentDir, error: ancestorCheck.unverified });
        continue;
      }
      unverified.push({ item, cleanRelPath, parentDir, error: dirRes.error });
      continue;
    }

    if (dirRes.entries.has(fileName)) {
      collisions.push({ item, cleanRelPath, parentDir, fileName });
    } else {
      ready.push({ item, cleanRelPath, parentDir, fileName });
    }
  }

  return { ready, collisions, unverified, queriedDirs, aborted: false };
}

/**
 * Normalizes files returned by `pickFolderFiles` (or synthetic directory entries) into a folder
 * name and strictly validated workspace-root-relative paths (`I02` / `D-03`).
 */
export function normalizePickedFolderEntries(
  items: ReadonlyArray<{
    name: string;
    relativePath?: string;
    bytes: Uint8Array;
    mimeType?: string;
  }>,
  preferredFolderName?: string,
): { folderName: string; entries: DirectoryImportEntry[] } {
  if (!items.length) {
    throw new Error("No files selected in folder");
  }
  const rawPaths = items.map((item) => {
    const raw = (item.relativePath && item.relativePath.trim()) || item.name;
    return assertSafeUploadRelPath(raw, false);
  });

  // `pickFolderFiles` prefixes each relativePath with the picked folder's own name (`"acc-review/sub/nested.txt"`).
  const firstSegments = rawPaths.map((p) => {
    const idx = p.indexOf("/");
    return idx > 0 ? p.slice(0, idx) : null;
  });
  const sharedRoot =
    firstSegments.every((seg) => seg !== null && seg === firstSegments[0]) ? firstSegments[0] : null;

  const entries: DirectoryImportEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    const stripped = sharedRoot ? rawPaths[i].slice(sharedRoot.length + 1) : rawPaths[i];
    const cleanRel = assertSafeUploadRelPath(stripped, false);
    if (seen.has(cleanRel)) {
      throw new Error(`Duplicate relative path in folder import: '${cleanRel}'`);
    }
    seen.add(cleanRel);
    entries.push({
      relPath: cleanRel,
      bytes: items[i].bytes,
      mimeType: items[i].mimeType,
    });
  }

  const folderName =
    (preferredFolderName && preferredFolderName.trim()) ||
    sharedRoot ||
    "imported-workspace";
  return { folderName, entries };
}

/**
 * Creates a new AWB workspace and uploads a directory tree preserving exact relative paths at the
 * workspace root (`D-03` / `I02`) without flattening into `uploads/<ts>-...`.
 * Pre-validates all paths & collisions fail-closed before creating the workspace, and collects
 * per-file upload failures so callers can retry strictly failed entries without re-uploading others.
 */
export async function importDirectoryIntoNewWorkspace(
  creds: AwbSessionCredentials,
  workspaceName: string,
  entries: ReadonlyArray<DirectoryImportEntry>,
  createWorkspaceFn: (name: string) => Promise<void>,
  refreshToken?: RefreshTokenFn,
  opts?: { shouldContinue?: () => boolean },
): Promise<DirectoryImportResult> {
  const validated: DirectoryImportEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const cleanRel = assertSafeUploadRelPath(entry.relPath, false);
    if (seen.has(cleanRel)) {
      throw new Error(`Duplicate target path '${cleanRel}' in directory import`);
    }
    seen.add(cleanRel);
    validated.push({ ...entry, relPath: cleanRel });
  }

  const safeName = sanitizeWorkspaceName(workspaceName);
  await createWorkspaceFn(safeName);
  if (validated.length === 0 || (opts?.shouldContinue && !opts.shouldContinue())) {
    return { workspace: safeName, uploadedCount: 0, uploadedPaths: [], failedEntries: [] };
  }

  return retryDirectoryImportFiles(creds, safeName, validated, refreshToken, opts);
}

/**
 * Retries uploading strictly the failed entries of a previously created AWB directory import (`I02`),
 * preserving exact relative paths without re-creating the workspace or re-uploading succeeded files.
 */
export async function retryDirectoryImportFiles(
  creds: AwbSessionCredentials,
  workspaceName: string,
  entries: ReadonlyArray<DirectoryImportEntry>,
  refreshToken?: RefreshTokenFn,
  opts?: { shouldContinue?: () => boolean },
): Promise<DirectoryImportResult> {
  const safeName = sanitizeWorkspaceName(workspaceName);
  const rootUri = `awb://${safeName}`;
  const uploadedPaths: string[] = [];
  const failedEntries: FailedDirectoryImportEntry[] = [];

  for (const entry of entries) {
    if (opts?.shouldContinue && !opts.shouldContinue()) break;
    const cleanRel = assertSafeUploadRelPath(entry.relPath, false);
    try {
      const uploaded = await uploadWorkspaceFile(
        creds,
        rootUri,
        cleanRel,
        entry.bytes,
        entry.mimeType ?? "application/octet-stream",
        refreshToken,
        { preserveRelativePath: true },
      );
      uploadedPaths.push(uploaded.remotePath);
    } catch (err) {
      failedEntries.push({
        ...entry,
        relPath: cleanRel,
        error: messageOf(err),
      });
    }
  }

  return {
    workspace: safeName,
    uploadedCount: uploadedPaths.length,
    uploadedPaths,
    failedEntries,
  };
}

/** Creates an AWB workspace, uploads selected files/archives, and extracts `.zip` archives into its root. */
export async function importFilesIntoNewWorkspace(
  creds: AwbSessionCredentials,
  workspaceName: string,
  files: ReadonlyArray<ImportedFilePayload>,
  createWorkspaceFn: (name: string) => Promise<void>,
  refreshToken?: RefreshTokenFn,
): Promise<{ workspace: string; uploadedCount: number; extractedCount: number }> {
  const safeName = sanitizeWorkspaceName(workspaceName);
  await createWorkspaceFn(safeName);
  const rootUri = `awb://${safeName}`;
  let uploadedCount = 0;
  let extractedCount = 0;
  for (const file of files) {
    const uploaded = await uploadWorkspaceFile(
      creds,
      rootUri,
      file.name,
      file.bytes,
      file.mimeType ?? "application/octet-stream",
      refreshToken,
    );
    uploadedCount += 1;
    if (file.name.toLowerCase().endsWith(".zip")) {
      const res = await extractWorkspaceArchive(creds, rootUri, uploaded.remotePath, "", refreshToken);
      extractedCount += Number(res.files_extracted ?? 0);
    }
  }
  return { workspace: safeName, uploadedCount, extractedCount };
}
