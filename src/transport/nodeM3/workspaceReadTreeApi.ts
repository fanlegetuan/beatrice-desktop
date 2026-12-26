/**
 * INPUT: AWB/SSH workspace credentials and relative paths
 * OUTPUT: Grep, rename, download, large-file preview fallback, tree walk, and stat APIs
 * POS: Node M3 filesystem read/tree/search transport module (re-exported by `workspaceFsApi.ts`)
 */
import {
  assertSafeRelativePath,
  joinStrictAwbRelPath,
  joinStrictPosixPath,
  parseAwbWorkdir,
  parseSshProjectWorkingDir,
} from "../../protocol/awbProfile";
import { assertSameAuthAccount } from "../controlPlane";
import {
  buildNodeFetchTarget,
  nodeRpc,
  readWorkspaceFile,
  type RefreshTokenFn,
} from "../nodeClient";
import type { AwbSessionCredentials } from "../types";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";

const SSH_DOWNLOAD_CHUNK_BYTES = 1_048_576;

/** Searches file contents inside an `awb://` workspace via `fs_grep` RPC. */
export async function grepWorkspaceFiles(
  creds: AwbSessionCredentials,
  workdir: string,
  pattern: string,
  opts?: { caseSensitive?: boolean; maxMatches?: number },
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ path: string; line: number; text: string }>> {
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    throw new Error("SSH 远端工作区暂不支持服务端 fs_grep，请改用终端或 awb:// 工作区");
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const raw = await nodeRpc<{
    matches?: Array<{ relPath?: string; lineNumber?: number; lineText?: string }>;
  }>(
    creds,
    "fs_grep",
    {
      workspace,
      path: rel,
      pattern,
      case_sensitive: Boolean(opts?.caseSensitive),
      max_matches: opts?.maxMatches ?? 50,
    },
    refreshToken,
  );
  // The node answers with paths from the workspace root; callers work below `workdir`.
  const prefix = rel ? `${rel}/` : "";
  return (raw.matches ?? []).flatMap((m) =>
    m.relPath
      ? [
          {
            path: prefix && m.relPath.startsWith(prefix) ? m.relPath.slice(prefix.length) : m.relPath,
            line: m.lineNumber ?? 1,
            text: m.lineText ?? "",
          },
        ]
      : [],
  );
}

/** Renames a file or folder inside an `awb://` or `ssh://` workspace. */
export async function renameWorkspacePath(
  creds: AwbSessionCredentials,
  workdir: string,
  fromRelPath: string,
  toRelPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const safeFrom = assertSafeRelativePath(fromRelPath, false);
  const safeTo = assertSafeRelativePath(toRelPath, false);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    await nodeRpc(
      creds,
      "ssh_fs_rename",
      {
        host: ssh.host,
        path: joinStrictPosixPath(ssh.dir, safeFrom),
        to: joinStrictPosixPath(ssh.dir, safeTo),
      },
      refreshToken,
    );
    return;
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  await nodeRpc(
    creds,
    "fs_rename",
    {
      workspace,
      from_path: joinStrictAwbRelPath(rel, safeFrom),
      to_path: joinStrictAwbRelPath(rel, safeTo),
    },
    refreshToken,
  );
}

/** Downloads a file from an `awb://` workspace (`GET /fs/download`) or `ssh://` workspace (`ssh_fs_read_chunk`). */
export async function downloadWorkspaceFile(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ filename: string; bytes: Uint8Array; contentType: string; content: string; size: number }> {
  const safeRel = assertSafeRelativePath(relPath, false);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    const absPath = joinStrictPosixPath(ssh.dir, safeRel);
    const chunks: Uint8Array[] = [];
    let offset = 0;
    const maxBytes = 16 * 1024 * 1024;
    let reachedEof = false;
    while (offset < maxBytes) {
      const chunkRes = await nodeRpc<{ data_b64?: string; eof?: boolean; size?: number }>(
        creds,
        "ssh_fs_read_chunk",
        { host: ssh.host, path: absPath, offset, length: SSH_DOWNLOAD_CHUNK_BYTES },
        refreshToken,
      );
      if (typeof chunkRes?.size === "number" && chunkRes.size > maxBytes) {
        throw new Error(`File exceeds maximum SSH download size (${maxBytes} bytes)`);
      }
      if (!chunkRes?.data_b64) {
        reachedEof = true;
        break;
      }
      const bin = atob(chunkRes.data_b64);
      const part = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) part[i] = bin.charCodeAt(i);
      if (part.length === 0) {
        reachedEof = true;
        break;
      }
      chunks.push(part);
      offset += part.length;
      if (chunkRes.eof) {
        reachedEof = true;
        break;
      }
    }
    if (!reachedEof && offset >= maxBytes) {
      throw new Error(`File exceeds maximum SSH download size (${maxBytes} bytes)`);
    }
    const bytes = new Uint8Array(offset);
    let pos = 0;
    for (const part of chunks) {
      bytes.set(part, pos);
      pos += part.length;
    }
    const parts = absPath.split("/");
    return {
      filename: parts[parts.length - 1] || "download.bin",
      bytes,
      contentType: "application/octet-stream",
      content: new TextDecoder().decode(bytes),
      size: bytes.byteLength,
    };
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const fullRel = joinStrictAwbRelPath(rel, safeRel);
  const qs = new URLSearchParams({ workspace, path: fullRel }).toString();
  const { url, extraHeaders } = buildNodeFetchTarget(creds.nodeUrl, `/fs/download?${qs}`);
  const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
    const res = await serverFetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${creds.nodeAccessToken}`,
        ...extraHeaders,
      },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401) {
      return { unauthorized: true as const };
    }
    if (!res.ok) {
      throw new Error(`Download failed HTTP ${res.status}`);
    }
    const contentType = res.headers.get("content-type") || "application/octet-stream";
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { unauthorized: false as const, contentType, bytes };
  });
  if (outcome.unauthorized) {
    if (refreshToken) {
      const next = assertSameAuthAccount(creds, await refreshToken(creds.nodeAccessToken));
      return downloadWorkspaceFile(next, workdir, relPath);
    }
    throw new Error("Download failed HTTP 401");
  }
  const { contentType, bytes } = outcome;
  const content = new TextDecoder().decode(bytes);
  const parts = fullRel.split("/");
  return {
    filename: parts[parts.length - 1] || "download.bin",
    bytes,
    contentType,
    content,
    size: bytes.byteLength,
  };
}

/** Default safe character cap for read-only large-file head previews (`D-2216` / `F02`). */
export const LARGE_FILE_PREVIEW_MAX_CHARS = 256 * 1024;

/** Matches Execution Node `fs_too_large` read error (files exceeding 2 MiB inline `fs_read` cap). */
function isFileTooLargeReadError(err: unknown): boolean {
  if (!err) return false;
  const rec = err as { code?: unknown; message?: unknown };
  const code = typeof rec.code === "string" ? rec.code.toLowerCase() : "";
  if (code === "fs_too_large" || code === "oversize") return true;
  const msg = err instanceof Error ? err.message : String(rec.message ?? err);
  return /fs_too_large|file too large/i.test(msg);
}

export type WorkspaceFilePreviewReadResult =
  | { kind: "text"; content: string; size: number }
  | { kind: "truncated"; content: string; totalBytes: number; shownChars: number }
  | { kind: "binary"; size: number };

function looksBinaryBytes(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

/**
 * Reads a workspace text file for editor/preview (`D-2216` / `F02`):
 * - Uses inline `fs_read` / `ssh_fs_read` first.
 * - On `fs_too_large` (> 2 MiB), falls back to `downloadWorkspaceFile` (`GET /fs/download` or
 *   chunked `ssh_fs_read_chunk`) and returns a read-only `kind: "truncated"` head preview so
 *   callers display the file start without error banners and NEVER save truncated text back.
 * - Rethrows genuine I/O/network errors cleanly so callers show load-error + retry without
 *   injecting error text into editor buffers.
 */
export async function readWorkspaceFileWithLargeFallback(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
  opts?: {
    maxInlineEditChars?: number;
    maxPreviewChars?: number;
    onLargeFetchStart?: () => void;
  },
): Promise<WorkspaceFilePreviewReadResult> {
  const maxInlineEditChars = opts?.maxInlineEditChars ?? 2 * 1024 * 1024;
  const maxPreviewChars = opts?.maxPreviewChars ?? LARGE_FILE_PREVIEW_MAX_CHARS;

  try {
    const file = await readWorkspaceFile(creds, workdir, relPath, refreshToken);
    if (file.content.includes("\u0000")) {
      return { kind: "binary", size: file.size };
    }
    if (file.content.length > maxInlineEditChars) {
      const head = file.content.slice(0, maxPreviewChars);
      return {
        kind: "truncated",
        content: head,
        totalBytes: Math.max(file.size, new TextEncoder().encode(file.content).byteLength),
        shownChars: head.length,
      };
    }
    return { kind: "text", content: file.content, size: file.size };
  } catch (err) {
    // The node only reads UTF-8 text; anything else is refused by code, without its size.
    if ((err as { code?: unknown } | null)?.code === "fs_binary") return { kind: "binary", size: 0 };
    if (!isFileTooLargeReadError(err)) {
      throw err;
    }
    opts?.onLargeFetchStart?.();
    const dl = await downloadWorkspaceFile(creds, workdir, relPath, refreshToken);
    if (looksBinaryBytes(dl.bytes)) {
      return { kind: "binary", size: dl.size };
    }
    // Decode only the leading slice needed for head preview (avoids multi-MB string allocation spikes).
    const maxDecodeBytes = Math.min(dl.bytes.byteLength, maxPreviewChars * 4);
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(
      dl.bytes.subarray(0, maxDecodeBytes),
    );
    const head = decoded.slice(0, maxPreviewChars);
    return {
      kind: "truncated",
      content: head,
      totalBytes: dl.size,
      shownChars: head.length,
    };
  }
}

export interface WorkspaceTreeItem {
  type: "dir" | "file";
  name: string;
  relPath: string;
}

/** Walks workspace file tree via `fs_tree` (`awb://`) or `ssh_fs_tree` (`ssh://`). */
export async function fetchWorkspaceTree(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath = "",
  cap = 400,
  refreshToken?: RefreshTokenFn,
): Promise<{ items: WorkspaceTreeItem[]; truncated: boolean }> {
  const safeRel = assertSafeRelativePath(relPath, true);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    const targetPath = joinStrictPosixPath(ssh.dir, safeRel);
    const res = await nodeRpc<{
      items?: Array<{ type?: string; name?: string; relPath?: string }>;
      truncated?: boolean;
    }>(
      creds,
      "ssh_fs_tree",
      { host: ssh.host, path: targetPath, cap },
      refreshToken,
    );
    return {
      items: (res.items ?? []).map((it) => ({
        type: it.type === "dir" || it.type === "directory" ? "dir" : "file",
        name: String(it.name ?? ""),
        relPath: String(it.relPath ?? it.name ?? ""),
      })),
      truncated: Boolean(res.truncated),
    };
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const scopedPath = joinStrictAwbRelPath(rel, safeRel);
  const res = await nodeRpc<{
    items?: Array<{ type?: string; name?: string; relPath?: string }>;
    truncated?: boolean;
  }>(
    creds,
    "fs_tree",
    { workspace, path: scopedPath, cap, max_depth: 12, max_bytes: 16711680 },
    refreshToken,
  );
  // Paths come back from the workspace's root, also when the project is a folder (or a worktree) inside it.
  const prefix = rel ? `${rel}/` : "";
  const withoutPrefix = (path: string) => (prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path);
  return {
    items: (res.items ?? []).map((it) => ({
      type: it.type === "dir" || it.type === "directory" ? "dir" : "file",
      name: String(it.name ?? ""),
      relPath: withoutPrefix(String(it.relPath ?? it.name ?? "")),
    })),
    truncated: Boolean(res.truncated),
  };
}

/** Fetches remote entry stat (`ssh_fs_stat` for `ssh://`; `fs_list` parent lookup for `awb://`). */
export async function fetchWorkspaceStat(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ type: "dir" | "file"; size: number; mtime: number } | null> {
  const ssh = parseSshProjectWorkingDir(workdir);
  const cleanRel = assertSafeRelativePath(relPath, true);
  if (ssh) {
    const absPath = joinStrictPosixPath(ssh.dir, cleanRel);
    const res = await nodeRpc<{ type?: string; size?: number; mtime?: number }>(
      creds,
      "ssh_fs_stat",
      { host: ssh.host, path: absPath },
      refreshToken,
    );
    return {
      type: res.type === "dir" || res.type === "directory" ? "dir" : "file",
      size: typeof res.size === "number" ? res.size : 0,
      mtime: typeof res.mtime === "number" ? res.mtime : 0,
    };
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const parts = cleanRel.split("/").filter(Boolean);
  const targetName = parts.pop() ?? "";
  const parentRel = joinStrictAwbRelPath(rel, parts.join("/"));
  const res = await nodeRpc<{ entries?: Array<{ name?: string; type?: string; size?: number; mtime?: number }> }>(
    creds,
    "fs_list",
    { workspace, path: parentRel },
    refreshToken,
  );
  const hit = (res.entries ?? []).find((e) => e.name === targetName);
  if (!hit) return null;
  return {
    type: hit.type === "dir" || hit.type === "directory" ? "dir" : "file",
    size: typeof hit.size === "number" ? hit.size : 0,
    mtime: typeof hit.mtime === "number" ? hit.mtime : 0,
  };
}
