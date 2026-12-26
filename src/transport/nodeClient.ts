import { recordRequest } from "../utils/diagnostics";
import { platform } from "nsh";
import { Protocol } from "beatrice-native";
import { assertSameAuthAccount } from "./controlPlane";
import {
  assertSafeRelativePath,
  joinStrictAwbRelPath,
  joinStrictPosixPath,
  parseAwbWorkdir,
  parseSshProjectWorkingDir,
} from "../protocol/awbProfile";
import type {
  AgentCapabilitiesSummary,
  AgentEngine,
  AwbSessionCredentials,
  PermissionMode,
  QuotaStatusInfo,
  ReviewCappedSummary,
  ReviewEvidenceResult,
  ReviewWireDiffEntry,
  ServerModelInfo,
  SoloWorkspaceItem,
  SshHostItem,
  WorkspaceFsEntry,
} from "./types";
import {
  openBeatriceSocket,
  UnauthorizedNodeSocketError,
  type BeatriceSocketHandle,
} from "./wsAdapter";
import { serverFetch } from "./reachability";

export function buildNodeFetchTarget(
  nodeUrl: string,
  path: string,
): { url: string; extraHeaders: Record<string, string> } {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (platform.os === "web") {
    return {
      url: `/_node${cleanPath}`,
      extraHeaders: { "X-Target-Node": nodeUrl },
    };
  }
  return {
    url: `${nodeUrl.replace(/\/+$/, "")}${cleanPath}`,
    extraHeaders: {},
  };
}

const NODE_RPC_TIMEOUT_MS = 60_000;

export async function nodeRpc<T = unknown>(
  creds: AwbSessionCredentials,
  method: string,
  params: Record<string, unknown> = {},
  refreshToken?: RefreshTokenFn,
): Promise<T> {
  const { url, extraHeaders } = buildNodeFetchTarget(creds.nodeUrl, "/rpc");
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timeoutId: ReturnType<typeof setTimeout> | null = controller
    ? setTimeout(() => {
        controller.abort();
      }, NODE_RPC_TIMEOUT_MS)
    : null;
  const clearTimer = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };
  const startedAt = Date.now();
  let res: Response;
  let text = "";
  let gotResponse = false;
  try {
    res = await serverFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.nodeAccessToken}`,
        ...extraHeaders,
      },
      body: JSON.stringify({ method, params }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    gotResponse = true;
    recordRequest("node", method, startedAt, res.status);
    if (res.status === 401 && refreshToken) {
      clearTimer();
      const next = assertSameAuthAccount(creds, await refreshToken(creds.nodeAccessToken));
      return nodeRpc<T>(next, method, params);
    }
    text = await res.text();
  } catch (err) {
    if (!gotResponse) recordRequest("node", method, startedAt, "failed");
    if (controller?.signal.aborted) {
      const timeoutErr = new Error(`Node RPC timed out: ${method}`) as Error & {
        code?: string;
        status?: number;
      };
      timeoutErr.code = "request_timeout";
      timeoutErr.status = 0;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimer();
  }
  let json: { result?: T; error?: string | { code?: number | string; message?: string }; code?: string } = {};
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        json = parsed as { result?: T; error?: string | { code?: number | string; message?: string }; code?: string };
      }
    } catch {
      json = {};
    }
  }
  if (!res.ok || json.error) {
    const errMsg =
      typeof json.error === "string"
        ? json.error
        : json.error && typeof json.error === "object" && typeof json.error.message === "string"
          ? json.error.message
          : `Node RPC HTTP ${res.status}`;
    const errCode =
      json.code ??
      (json.error && typeof json.error === "object" && json.error.code !== undefined
        ? String(json.error.code)
        : undefined);
    const err = new Error(errMsg) as Error & {
      code?: string;
      status?: number;
    };
    err.code = errCode;
    err.status = res.status;
    throw err;
  }
  return ("result" in json ? json.result : json) as T;
}

export type RefreshTokenFn = (failedToken?: string) => Promise<AwbSessionCredentials>;

export async function fetchWhoami(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<{ operator_id: string; name: string; display_name: string; personal_root: string }> {
  return nodeRpc(creds, "whoami", {}, refreshToken);
}

function normalizeServerModel(raw: unknown, engine: AgentEngine, defaultId?: string): ServerModelInfo | null {
  if (typeof raw === "string" && raw.trim()) {
    const id = raw.trim();
    return { id, label: id, engine, isDefault: id === defaultId };
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? obj.model ?? obj.value ?? "").trim();
  if (!id) return null;
  const label = String(obj.displayName ?? obj.display_name ?? obj.label ?? obj.name ?? id).trim();
  const rawEfforts = Array.isArray(obj.effortLevels)
    ? obj.effortLevels
    : Array.isArray(obj.efforts)
      ? obj.efforts
      : null;
  const rawCtx = Number(obj.contextWindow ?? obj.context_window);
  const defaultEffortRaw = obj.defaultEffort ?? obj.default_effort;
  return {
    id,
    label,
    engine,
    isDefault: Boolean(obj.isDefault ?? obj.is_default ?? id === defaultId),
    supportsFastMode: Boolean(obj.supportsFastMode ?? obj.supports_fast_mode ?? obj.has_fast_mode),
    effortLevels: rawEfforts ? rawEfforts.map((v) => String(v)) : undefined,
    defaultEffort:
      typeof defaultEffortRaw === "string" && defaultEffortRaw.trim()
        ? defaultEffortRaw.trim()
        : undefined,
    description: typeof obj.description === "string" ? obj.description : undefined,
    contextWindow: Number.isFinite(rawCtx) && rawCtx > 0 ? rawCtx : undefined,
    icon: typeof obj.icon === "string" && obj.icon.trim() ? obj.icon.trim() : undefined,
    providerId:
      typeof obj.providerId === "string"
        ? obj.providerId
        : typeof obj.provider_id === "string"
          ? obj.provider_id
          : undefined,
    providerName:
      typeof obj.providerName === "string"
        ? obj.providerName
        : typeof obj.provider_name === "string"
          ? obj.provider_name
          : undefined,
  };
}

export async function fetchAgentCapabilities(
  creds: AwbSessionCredentials,
  engine: AgentEngine,
  refreshToken?: RefreshTokenFn,
): Promise<AgentCapabilitiesSummary> {
  const wire = await nodeRpc<Record<string, unknown>>(
    creds,
    "agent_capabilities",
    { agent: engine },
    refreshToken,
  );
  const rawDefault = wire.defaultModel ?? wire.default_model;
  const rawDefaultStr = typeof rawDefault === "string" ? rawDefault.trim() : "";
  const rawModels = Array.isArray(wire.availableModels)
    ? wire.availableModels
    : Array.isArray(wire.models)
      ? wire.models
      : [];
  const availableModels = rawModels
    .map((m) => normalizeServerModel(m, engine, rawDefaultStr || undefined))
    .filter((m): m is ServerModelInfo => Boolean(m));
  // Matches upstream `awbRemoteCatalog.ts:312-316`: when server returns `defaultModel: null`,
  // the start model is the first catalog entry rather than a hardcoded fallback.
  const defaultModel =
    rawDefaultStr ||
    availableModels[0]?.id ||
    "";
  if (!rawDefaultStr && availableModels[0]) {
    availableModels[0] = { ...availableModels[0], isDefault: true };
  }

  const extractWireId = (item: unknown): string => {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
      return ((item as { id: string }).id).trim();
    }
    return "";
  };

  const VALID_PERM_MODES = new Set<PermissionMode>([
    "default",
    "acceptEdits",
    "plan",
    "auto",
    "bypassPermissions",
  ]);
  const rawPerms = Array.isArray(wire.permissionModes)
    ? wire.permissionModes
    : Array.isArray(wire.permission_modes)
      ? wire.permission_modes
      : ["default", "acceptEdits", "plan"];

  const permissionModes: PermissionMode[] = [];
  for (const item of rawPerms) {
    const rawId = extractWireId(item);
    const normalized = rawId === "ask" ? "default" : rawId;
    if (VALID_PERM_MODES.has(normalized as PermissionMode) && !permissionModes.includes(normalized as PermissionMode)) {
      permissionModes.push(normalized as PermissionMode);
    }
  }

  const rawEfforts = Array.isArray(wire.effortLevels)
    ? wire.effortLevels
    : Array.isArray(wire.effort_levels)
      ? wire.effort_levels
      : [];
  const effortLevels: string[] = [];
  for (const item of rawEfforts) {
    const id = extractWireId(item);
    if (id && !effortLevels.includes(id)) effortLevels.push(id);
  }

  const rawVersion = engine === "codex" ? wire.codex_version ?? wire.codexVersion : wire.claude_version ?? wire.claudeVersion;
  const agentVersion = typeof rawVersion === "string" && rawVersion.trim() ? rawVersion.trim() : null;
  const rawClaudeBin = wire.claude_bin ?? wire.claudeBin;
  const claudeBin = typeof rawClaudeBin === "string" && rawClaudeBin.trim() ? rawClaudeBin.trim() : null;
  const rawSource = wire.source ?? wire.catalog_source ?? wire.catalogSource;
  const catalogSource = typeof rawSource === "string" && rawSource.trim() ? rawSource.trim() : null;

  return {
    engine,
    availableModels,
    defaultModel,
    permissionModes: permissionModes.length ? permissionModes : ["default", "acceptEdits", "plan"],
    hasFastMode: Boolean(wire.hasFastMode ?? wire.has_fast_mode),
    effortLevels,
    authMode:
      typeof wire.authMode === "string"
        ? wire.authMode
        : typeof wire.auth_mode === "string"
          ? wire.auth_mode
          : undefined,
    catalogSource,
    agentVersion,
    claudeBin,
    error: typeof wire.error === "string" ? wire.error : null,
  };
}

export async function fetchQuotaStatus(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<QuotaStatusInfo> {
  const wire = await nodeRpc<Record<string, unknown>>(creds, "quota_status", {}, refreshToken);
  return {
    limit: typeof wire.limit === "number" ? wire.limit : null,
    used: typeof wire.used === "number" ? wire.used : 0,
    resetsAt: typeof wire.resetsAt === "number" ? wire.resetsAt : null,
    exceeded: Boolean(wire.exceeded),
  };
}

export async function listNodeWorkspaces(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<SoloWorkspaceItem[]> {
  const res = await nodeRpc<{ workspaces?: Array<{ id?: string; name?: string; path?: string }> }>(
    creds,
    "workspace_list",
    {},
    refreshToken,
  );
  const now = Date.now();
  return (res.workspaces ?? [])
    .filter((w) => typeof w.name === "string" && w.name.trim().length > 0)
    .map((w) => ({
      id: w.name!.trim(),
      name: w.name!.trim(),
      kind: "awb" as const,
      rootUri: `awb://${w.name!.trim()}`,
      updatedAt: now,
    }));
}

export async function createNodeWorkspace(
  creds: AwbSessionCredentials,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<SoloWorkspaceItem> {
  const res = await nodeRpc<{ id?: string; name?: string }>(
    creds,
    "workspace_create",
    { name: name.trim() },
    refreshToken,
  );
  const cleanName = String(res.name ?? name).trim();
  return {
    id: cleanName,
    name: cleanName,
    kind: "awb",
    rootUri: `awb://${cleanName}`,
    updatedAt: Date.now(),
  };
}

export async function getNodeWorkspace(
  creds: AwbSessionCredentials,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; name: string; path: string }> {
  return nodeRpc(creds, "workspace_get", { name }, refreshToken);
}

export async function deleteNodeWorkspace(
  creds: AwbSessionCredentials,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ deleted: boolean }> {
  return nodeRpc(creds, "workspace_delete", { name, confirm_name: name }, refreshToken);
}

function wireEngineName(engine: AgentEngine): "claude" | "codex" {
  return engine === "codex" ? "codex" : "claude";
}

export async function createNodeSession(
  creds: AwbSessionCredentials,
  params: { workspace: string; title: string; engine: AgentEngine },
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string }> {
  return nodeRpc(
    creds,
    "session_create",
    { workspace: params.workspace, title: params.title, engine: wireEngineName(params.engine) },
    refreshToken,
  );
}

export async function getNodeSession(
  creds: AwbSessionCredentials,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ id: string; workspace_name: string; engine: string; resume_id: string | null }> {
  return nodeRpc(creds, "session_get", { session_id: sessionId }, refreshToken);
}

export async function setNodeSessionResume(
  creds: AwbSessionCredentials,
  sessionId: string,
  resumeId: string | null,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "session_set_resume", { session_id: sessionId, resume_id: resumeId }, refreshToken);
}

export async function setNodeSessionEngine(
  creds: AwbSessionCredentials,
  sessionId: string,
  engine: AgentEngine,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(
    creds,
    "session_set_engine",
    { session_id: sessionId, engine: wireEngineName(engine) },
    refreshToken,
  );
}

export async function listSshHosts(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<SshHostItem[]> {
  const res = await nodeRpc<{ hosts?: SshHostItem[] }>(creds, "ssh_host_list", {}, refreshToken);
  return res.hosts ?? [];
}

export async function addSshHost(
  creds: AwbSessionCredentials,
  host: { id: string; host: string; port: number; user: string; auth: "key" | "password"; secret: string },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_host_add", host, refreshToken);
}

export async function removeSshHost(
  creds: AwbSessionCredentials,
  id: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_host_remove", { id }, refreshToken);
}

export async function testSshHost(
  creds: AwbSessionCredentials,
  id: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_host_test", { id }, refreshToken);
}

export async function setSshTarget(
  creds: AwbSessionCredentials,
  params: { sessionId: string; host: string; cwd: string },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(
    creds,
    "ssh_target_set",
    { session_id: params.sessionId, host: params.host, cwd: params.cwd },
    refreshToken,
  );
}

function normalizeJoin(base: string, rel: string): string {
  return joinStrictPosixPath(base, rel);
}

export async function listWorkspaceDir(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath = "",
  refreshToken?: RefreshTokenFn,
): Promise<WorkspaceFsEntry[]> {
  const safeRel = assertSafeRelativePath(relPath, true);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    const targetPath = normalizeJoin(ssh.dir, safeRel);
    const res = await nodeRpc<{ entries?: Array<Record<string, unknown>> }>(
      creds,
      "ssh_fs_list",
      { host: ssh.host, path: targetPath },
      refreshToken,
    );
    return (res.entries ?? []).map((e) => {
      const name = String(e.name ?? "");
      return {
        name,
        path: safeRel ? `${safeRel}/${name}` : name,
        type: e.type === "dir" ? "dir" : e.type === "link" || e.type === "symlink" ? "symlink" : "file",
        size: Number(e.size ?? 0),
        mtime: e.mtime as string | number | undefined,
      };
    });
  }

  const { workspace, rel } = parseAwbWorkdir(workdir);
  const effectiveRel = joinStrictAwbRelPath(rel, safeRel);
  const res = await nodeRpc<{ entries?: Array<Record<string, unknown>> }>(
    creds,
    "fs_list",
    { workspace, path: effectiveRel },
    refreshToken,
  );
  return (res.entries ?? []).map((e) => {
    const name = String(e.name ?? "");
    return {
      name,
      path: safeRel ? `${safeRel}/${name}` : name,
      type: e.type === "dir" ? "dir" : e.type === "link" || e.type === "symlink" ? "symlink" : "file",
      size: Number(e.size ?? 0),
      mtime: e.mtime as string | number | undefined,
    };
  });
}

export async function readWorkspaceFile(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ path: string; content: string; size: number }> {
  const safeRel = assertSafeRelativePath(relPath, false);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    const targetPath = normalizeJoin(ssh.dir, safeRel);
    const res = await nodeRpc<{ content?: string; size?: number }>(
      creds,
      "ssh_fs_read",
      { host: ssh.host, path: targetPath, editor_target: true },
      refreshToken,
    );
    return {
      path: safeRel,
      content: String(res.content ?? ""),
      size: Number(res.size ?? 0),
    };
  }

  const { workspace, rel } = parseAwbWorkdir(workdir);
  const effectiveRel = joinStrictAwbRelPath(rel, safeRel);
  const res = await nodeRpc<{ path?: string; content?: string; size?: number }>(
    creds,
    "fs_read",
    { workspace, path: effectiveRel },
    refreshToken,
  );
  return {
    path: String(res.path ?? safeRel),
    content: String(res.content ?? ""),
    size: Number(res.size ?? 0),
  };
}

export async function writeWorkspaceFile(
  creds: AwbSessionCredentials,
  workdir: string,
  relPath: string,
  content: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const safeRel = assertSafeRelativePath(relPath, false);
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    await nodeRpc(
      creds,
      "ssh_fs_write",
      { host: ssh.host, path: normalizeJoin(ssh.dir, safeRel), content },
      refreshToken,
    );
    return;
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  await nodeRpc(
    creds,
    "fs_write",
    { workspace, path: joinStrictAwbRelPath(rel, safeRel), content },
    refreshToken,
  );
}

const REVIEW_WIRE_STATUS_SET = new Set<ReviewWireDiffEntry["status"]>([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "typechange",
  "untracked",
  "unknown",
]);

function normalizeReviewWireStatus(raw: unknown): ReviewWireDiffEntry["status"] {
  const s = String(raw ?? "modified").trim().toLowerCase();
  if (REVIEW_WIRE_STATUS_SET.has(s as ReviewWireDiffEntry["status"])) {
    return s as ReviewWireDiffEntry["status"];
  }
  return s === "unmerged" ? "unknown" : "modified";
}

function assembleWireDiffPatch(entry: ReviewWireDiffEntry): string {
  const header = entry.rawHeader.trim();
  const patch = entry.rawPatch.trim();
  if (!header && !patch) return "";
  if (patch.startsWith("diff --git ")) return patch;
  if (!patch) return header;
  if (!header) return patch;
  return `${header}\n${patch}`;
}

function parseWireDiffBucket(
  rawBucket: unknown,
  source: "staged" | "unstaged",
): { entries: ReviewWireDiffEntry[] | undefined; combinedPatch: string } {
  if (typeof rawBucket === "string") {
    return { entries: undefined, combinedPatch: rawBucket };
  }
  if (!Array.isArray(rawBucket)) {
    return { entries: undefined, combinedPatch: "" };
  }
  const entries: ReviewWireDiffEntry[] = [];
  const patches: string[] = [];
  for (const item of rawBucket) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const path = String(rec.path ?? "").trim();
    if (!path) continue;
    const entry: ReviewWireDiffEntry = {
      path,
      oldPath: typeof rec.old_path === "string" ? rec.old_path : typeof rec.oldPath === "string" ? rec.oldPath : null,
      source,
      status: normalizeReviewWireStatus(rec.status),
      additions: Number(rec.additions ?? 0) || 0,
      deletions: Number(rec.deletions ?? 0) || 0,
      isBinary: Boolean(rec.is_binary ?? rec.isBinary),
      isSubmodule: Boolean(rec.is_submodule ?? rec.isSubmodule),
      isTooLarge: Boolean(rec.is_too_large ?? rec.isTooLarge),
      rawHeader: String(rec.raw_header ?? rec.rawHeader ?? ""),
      rawPatch: String(rec.raw_patch ?? rec.rawPatch ?? ""),
    };
    entries.push(entry);
    const assembled = assembleWireDiffPatch(entry);
    if (assembled) patches.push(assembled);
  }
  return { entries, combinedPatch: patches.join("\n") };
}

function parseWireCappedBucket(raw: unknown): ReviewCappedSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const stats = (rec.stats && typeof rec.stats === "object" ? rec.stats : {}) as Record<string, unknown>;
  const rawFiles = Array.isArray(rec.files) ? rec.files : [];
  const files = rawFiles
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map((f) => ({
      path: String(f.path ?? ""),
      oldPath: typeof f.old_path === "string" ? f.old_path : typeof f.oldPath === "string" ? f.oldPath : null,
      status: String(f.status ?? "modified"),
      additions: Number(f.additions ?? 0) || 0,
      deletions: Number(f.deletions ?? 0) || 0,
      isBinary: Boolean(f.is_binary ?? f.isBinary),
      isSubmodule: Boolean(f.is_submodule ?? f.isSubmodule),
    }))
    .filter((f) => Boolean(f.path));
  return {
    reason: String(rec.reason ?? "file-count"),
    fileCount: Number(stats.file_count ?? stats.fileCount ?? files.length) || files.length,
    totalChangedLines: Number(stats.total_changed_lines ?? stats.totalChangedLines ?? 0) || 0,
    totalChangedBytes: Number(stats.total_changed_bytes ?? stats.totalChangedBytes ?? 0) || 0,
    files,
  };
}

/**
 * Normalizes the Execution Node `review_evidence` wire payload (`awb_node/git/review_evidence.py`)
 * as well as legacy string-diff payloads into `ReviewEvidenceResult`.
 */
function normalizeReviewEvidenceWire(wire: Record<string, unknown>): ReviewEvidenceResult {
  const diffs = (wire.diffs && typeof wire.diffs === "object" ? wire.diffs : {}) as Record<
    string,
    unknown
  >;
  const capped = (wire.capped && typeof wire.capped === "object" ? wire.capped : {}) as Record<
    string,
    unknown
  >;

  const stagedParsed = parseWireDiffBucket(diffs.staged, "staged");
  const unstagedParsed = parseWireDiffBucket(diffs.unstaged, "unstaged");
  // Git compares the working tree with the index only for files it knows: an added one there is one it does not know.
  for (const entry of unstagedParsed.entries ?? []) if (entry.status === "added") entry.status = "untracked";
  const cappedStaged = parseWireCappedBucket(capped.staged);
  const cappedUnstaged = parseWireCappedBucket(capped.unstaged);
  for (const file of cappedUnstaged?.files ?? []) if (file.status === "added") file.status = "untracked";

  const stagedFiles = Array.isArray(wire.staged_files)
    ? wire.staged_files.map(String)
    : stagedParsed.entries
      ? stagedParsed.entries.map((e) => e.path)
      : cappedStaged
        ? cappedStaged.files.map((f) => f.path)
        : [];

  const untrackedFiles = Array.isArray(wire.untracked_files)
    ? wire.untracked_files.map(String)
    : [...(unstagedParsed.entries ?? []), ...(cappedUnstaged?.files ?? [])].filter((e) => e.status === "untracked").map((e) => e.path);

  const unstagedFiles = Array.isArray(wire.unstaged_files)
    ? wire.unstaged_files.map(String)
    : unstagedParsed.entries
      ? unstagedParsed.entries.map((e) => e.path)
      : cappedUnstaged
        ? cappedUnstaged.files.map((f) => f.path)
        : [];

  const stagedCount =
    typeof wire.staged_files === "number"
      ? wire.staged_files
      : stagedFiles.length;
  const untrackedCount =
    typeof wire.untracked_files === "number"
      ? wire.untracked_files
      : untrackedFiles.length;
  const unstagedCount =
    typeof wire.unstaged_files === "number"
      ? wire.unstaged_files + untrackedCount
      : unstagedFiles.length;

  const branchName =
    typeof wire.branch_name === "string"
      ? wire.branch_name
      : typeof wire.branch === "string"
        ? wire.branch
        : "";
  const headOid = typeof wire.head_oid === "string" ? wire.head_oid : null;
  const rawDisabledReason = typeof wire.disabled_reason === "string" && wire.disabled_reason.trim()
    ? wire.disabled_reason.trim()
    : null;
  const disabledMessage = typeof wire.disabled_message === "string" ? wire.disabled_message : null;
  const isGitRepo =
    typeof wire.is_git_repo === "boolean"
      ? wire.is_git_repo
      : rawDisabledReason !== "non-git" && rawDisabledReason !== "git-unavailable";
  const disabledReason = rawDisabledReason ?? (!isGitRepo ? "non-git" : null);

  return {
    isGitRepo,
    dirty: Boolean(wire.dirty),
    branch: branchName,
    headOid,
    stagedFiles,
    unstagedFiles,
    untrackedFiles,
    stagedCount,
    unstagedCount,
    untrackedCount,
    stagedDiff: stagedParsed.combinedPatch,
    unstagedDiff: unstagedParsed.combinedPatch,
    stagedDiffEntries: stagedParsed.entries,
    unstagedDiffEntries: unstagedParsed.entries,
    cappedStaged,
    cappedUnstaged,
    sensitiveFilesOmitted: Number(wire.sensitive_files_omitted ?? 0) || 0,
    disabledReason,
    disabledMessage,
  };
}

export async function fetchReviewEvidence(
  creds: AwbSessionCredentials,
  workdir: string,
  refreshToken?: RefreshTokenFn,
): Promise<ReviewEvidenceResult> {
  const ssh = parseSshProjectWorkingDir(workdir);
  if (ssh) {
    return {
      isGitRepo: false,
      dirty: false,
      branch: "",
      stagedFiles: [],
      unstagedFiles: [],
      untrackedFiles: [],
      stagedDiff: "",
      unstagedDiff: "",
      disabledReason: "remote-session",
      disabledMessage: "SSH remote projects inspect diffs via ssh_fs_read or beatrice_ssh.",
    };
  }
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const wire = await nodeRpc<Record<string, unknown>>(
    creds,
    "review_evidence",
    { workspace, ...(rel ? { cwd: rel } : {}) },
    refreshToken,
  );
  return normalizeReviewEvidenceWire(wire);
}

export async function openNodeTermSession(
  creds: AwbSessionCredentials,
  opts: {
    workdir: string;
    cols: number;
    rows: number;
    onData: (chunk: string) => void;
    onReady?: (pid: number) => void;
    onExit?: (code: number, reason?: string) => void;
    onError?: (err: Error) => void;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{
  write(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  close(): Promise<void>;
}> {
  const ssh = parseSshProjectWorkingDir(opts.workdir);
  let path: string;
  if (ssh) {
    const qs = new URLSearchParams({
      host: ssh.host,
      cwd: ssh.dir,
      cols: String(Math.max(1, opts.cols)),
      rows: String(Math.max(1, opts.rows)),
    });
    path = `/ssh-term?${qs.toString()}`;
  } else {
    const { workspace } = parseAwbWorkdir(opts.workdir);
    const qs = new URLSearchParams({
      workspace,
      cols: String(Math.max(1, opts.cols)),
      rows: String(Math.max(1, opts.rows)),
    });
    path = `/term?${qs.toString()}`;
  }

  let exited = false;
  const emitExitOnce = (code: number, reason?: string) => {
    if (exited) return;
    exited = true;
    opts.onExit?.(code, reason);
  };

  const connectWith = async (active: AwbSessionCredentials): Promise<BeatriceSocketHandle> => {
    return openBeatriceSocket({
      nodeUrl: active.nodeUrl,
      path,
      token: active.nodeAccessToken,
      onText: (chunk, isBinary) => {
        // Binary PTY stdout frames must never be parsed as JSON control frames.
        if (!isBinary) {
          const parsed = Protocol.parseTermControlFrame(chunk);
          if (parsed) {
            try {
              const frame = JSON.parse(parsed) as
                | { kind: "ready"; pid: number }
                | { kind: "exit"; code: number; reason?: string | null }
                | { kind: "error"; code: string; message: string };
              if (frame.kind === "ready") opts.onReady?.(frame.pid);
              else if (frame.kind === "exit") emitExitOnce(frame.code, frame.reason ?? undefined);
              else opts.onError?.(new Error(`${frame.code}: ${frame.message}`));
              return;
            } catch {
              // Fall through to raw terminal output if control frame decode fails
            }
          }
        }
        opts.onData(chunk);
      },
      onClose: (code, reason) => emitExitOnce(code, reason),
      onError: opts.onError,
    });
  };

  let socket: BeatriceSocketHandle;
  try {
    socket = await connectWith(creds);
  } catch (err) {
    if (err instanceof UnauthorizedNodeSocketError && refreshToken) {
      const next = assertSameAuthAccount(creds, await refreshToken(creds.nodeAccessToken));
      socket = await connectWith(next);
    } else {
      throw err;
    }
  }

  return {
    write: (data) => socket.sendText(data),
    resize: (cols, rows) => socket.sendText(Protocol.buildTermResizeFrame(cols, rows)),
    close: () => socket.close(),
  };
}
