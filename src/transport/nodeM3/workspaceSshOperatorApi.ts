/**
 * INPUT: AWB credentials, SSH host aliases/paths, and operator transcript paths
 * OUTPUT: Remote SSH directory browsing/stat/mkdir and Execution Node operator get/put APIs
 * POS: Node M3 SSH browse & operator filesystem transport module (re-exported by `workspaceFsApi.ts`)
 */
import { assertSameAuthAccount } from "../controlPlane";
import { buildNodeFetchTarget, nodeRpc, type RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials } from "../types";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";

export interface SshBrowseEntry {
  name: string;
  kind: "dir" | "symlink";
  childPath: string;
}

/**
 * Lists directory children on a Server-managed SSH host (`ssh_fs_list`), returning the expanded
 * `resolvedPath` (e.g. `~` -> `/home/user`) and directory/symlink entries for `AddRemoteProjectDialog`.
 */
export async function browseSshRemoteDir(
  creds: AwbSessionCredentials,
  host: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ resolvedPath: string; entries: SshBrowseEntry[] }> {
  const res = await nodeRpc<{
    path?: string;
    entries?: Array<{ name?: string; type?: string }>;
  }>(creds, "ssh_fs_list", { host, path }, refreshToken);
  const resolvedPath =
    typeof res.path === "string" && res.path.trim() ? res.path.trim() : path.trim() || "/";
  const base = resolvedPath.replace(/\/+$/, "");
  const entries: SshBrowseEntry[] = [];
  for (const row of res.entries ?? []) {
    const name = String(row?.name ?? "").trim();
    if (!name || name === "." || name === "..") continue;
    const isLink = row?.type === "link" || row?.type === "symlink";
    const isDir = row?.type === "dir" || row?.type === "directory";
    if (!isDir && !isLink) continue;
    entries.push({
      name,
      kind: isLink ? "symlink" : "dir",
      childPath: base === "" ? `/${name}` : `${base}/${name}`,
    });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { resolvedPath, entries };
}

/** Stats an arbitrary path on a Server-managed SSH host (`ssh_fs_stat`), classifying ENOENT as `missing`. */
export async function statSshRemotePath(
  creds: AwbSessionCredentials,
  host: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ kind: "dir" | "file" | "missing"; resolvedPath: string }> {
  try {
    const res = await nodeRpc<{ type?: string; path?: string }>(
      creds,
      "ssh_fs_stat",
      { host, path },
      refreshToken,
    );
    const resolvedPath =
      typeof res.path === "string" && res.path.trim() ? res.path.trim() : path.trim();
    return {
      kind: res.type === "dir" || res.type === "directory" ? "dir" : "file",
      resolvedPath,
    };
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
    if (
      msg.includes("enoent") ||
      msg.includes("no such file") ||
      msg.includes("not found") ||
      msg.includes("does not exist")
    ) {
      return { kind: "missing", resolvedPath: path.trim() };
    }
    throw err;
  }
}

/** Creates a remote directory (`mkdir -p`) on a Server-managed SSH host (`ssh_fs_mkdir`). */
export async function mkdirSshRemotePath(
  creds: AwbSessionCredentials,
  host: string,
  path: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ resolvedPath: string }> {
  const res = await nodeRpc<{ path?: string }>(creds, "ssh_fs_mkdir", { host, path }, refreshToken);
  return {
    resolvedPath: typeof res?.path === "string" && res.path.trim() ? res.path.trim() : path.trim(),
  };
}

const OPERATOR_ENGINE_HOME: Record<"claude" | "codex", string> = {
  codex: "home/.xdt-server/v1/codex-home",
  claude: "home/.xdt-server/v1/claude-home",
};
const CODEX_ROLLOUT_DATE_RE = /^rollout-(\d{4})-(\d{2})-(\d{2})T/;

/**
 * Exact upstream `importedSessionResume.ts:32-52`: computes the operator-side transcript path on AWB Server.
 */
export function buildServerTranscriptPath(args: {
  engine: "claude" | "codex";
  personalRoot: string;
  workspacePath: string;
  nativeId: string;
  localPath: string;
}): string {
  const root = args.personalRoot.replace(/\/+$/, "");
  const home = `${root}/${OPERATOR_ENGINE_HOME[args.engine]}`;
  if (args.engine === "codex") {
    const baseName = args.localPath.split(/[\\/]/).pop() ?? "";
    const date = CODEX_ROLLOUT_DATE_RE.exec(baseName);
    if (!date || !baseName.endsWith(`-${args.nativeId}.jsonl`)) {
      throw new Error(`unexpected Codex rollout file name: ${baseName}`);
    }
    return `${home}/sessions/${date[1]}/${date[2]}/${date[3]}/${baseName}`;
  }
  const slug = args.workspacePath.replace(/\/+$/, "").replace(/[^a-zA-Z0-9]/g, "-");
  return `${home}/projects/${slug}/${args.nativeId}.jsonl`;
}

/** Reads any file the account may read on the node (`GET /fs/operator/get`). */
export async function operatorGetFile(
  creds: AwbSessionCredentials,
  absPath: string,
  maxBytes: number,
  refreshToken?: RefreshTokenFn,
): Promise<Uint8Array> {
  const { url, extraHeaders } = buildNodeFetchTarget(
    creds.nodeUrl,
    `/fs/operator/get?${new URLSearchParams({ path: absPath }).toString()}`,
  );
  const outcome = await withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
    const res = await serverFetch(url, {
      headers: { Authorization: `Bearer ${creds.nodeAccessToken}`, ...extraHeaders },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401 && refreshToken) {
      return { unauthorized: true as const };
    }
    if (!res.ok) {
      const answer = (await res.json().catch(() => {
        // Error response may be plain text or empty; fall back to HTTP status message below.
        return null;
      })) as { error?: string } | null;
      throw new Error(answer?.error || `fs_operator_get failed (${res.status})`);
    }
    const size = Number(res.headers.get("content-length") ?? 0);
    if (size > maxBytes) throw new Error(`file is ${size} bytes (> ${maxBytes}), too large to transfer`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error(`file is ${bytes.byteLength} bytes (> ${maxBytes}), too large to transfer`);
    }
    return { unauthorized: false as const, bytes };
  });
  if (outcome.unauthorized) {
    return operatorGetFile(assertSameAuthAccount(creds, await refreshToken!(creds.nodeAccessToken)), absPath, maxBytes);
  }
  return outcome.bytes;
}

/**
 * Uploads raw bytes directly to the AWB Execution Node operator filesystem (`POST /fs/operator/put`),
 * matching upstream Electron `httpClient.ts:490-525` & `importedSessionResume.ts:72-76`.
 * When `overwrite === false` and the server returns `fs_exists`, resolves cleanly with `{ alreadyExists: true }`.
 */
export async function operatorPutFile(
  creds: AwbSessionCredentials,
  absPath: string,
  bytes: Uint8Array,
  overwrite: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<{ path: string; size: number; written: boolean; alreadyExists?: boolean }> {
  const qs = new URLSearchParams({
    path: absPath,
    overwrite: overwrite ? "true" : "false",
  }).toString();
  const { url, extraHeaders } = buildNodeFetchTarget(creds.nodeUrl, `/fs/operator/put?${qs}`);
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
    return operatorPutFile(next, absPath, bytes, overwrite, undefined);
  }
  const { ok, status, text } = outcome;
  let json: {
    result?: { path?: string; size?: number; written?: boolean };
    error?: string;
    code?: string;
  } = {};
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") json = parsed as typeof json;
    } catch {
      json = {};
    }
  }
  if (!ok) {
    if (!overwrite && json.code === "fs_exists") {
      return { path: absPath, size: bytes.byteLength, written: false, alreadyExists: true };
    }
    throw new Error(json.error || `Operator upload failed HTTP ${status}`);
  }
  return {
    path: typeof json.result?.path === "string" ? json.result.path : absPath,
    size: typeof json.result?.size === "number" ? json.result.size : bytes.byteLength,
    written: json.result?.written !== false,
  };
}
