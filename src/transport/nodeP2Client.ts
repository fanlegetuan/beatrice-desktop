import { parseAwbWorkdir } from "../protocol/awbProfile";
import { reportSilentError } from "../utils/diagnostics";
import { isWorktreeSupportedForWorkdir } from "../protocol/capabilityGates";
import { assertSameAuthAccount } from "./controlPlane";
import { buildNodeFetchTarget, nodeRpc, type RefreshTokenFn } from "./nodeClient";
import { deleteWorkspacePath } from "./nodeM3Client";
import { teamRequest } from "./teamClient";
import type { AgentEngine, AwbSessionCredentials } from "./types";
import { serverFetch } from "./reachability";

function assertAwbWorkspace(workdir: string): string {
  const gate = isWorktreeSupportedForWorkdir(workdir);
  if (!gate.supported) {
    throw new Error(gate.reason || "Operation is only supported on awb:// workspaces");
  }
  return parseAwbWorkdir(workdir).workspace;
}

// ---------------------------------------------------------------------------
// 1. Subscription Quotas (Node RPC) & Personal / Node Usage (Control Plane REST)
// ---------------------------------------------------------------------------

export interface SubscriptionWindowInfo {
  utilization: number;
  resetsAt?: number | null;
  severity?: string | null;
}

export interface ClaudeSubscriptionUsageResult {
  available?: boolean;
  reason?: string | null;
  configured?: boolean;
  fiveHour?: SubscriptionWindowInfo | null;
  sevenDay?: SubscriptionWindowInfo | null;
  scoped?: Array<SubscriptionWindowInfo & { modelDisplayName: string; modelId?: string | null }>;
  extraUsage?: {
    isEnabled: boolean;
    utilization?: number | null;
    usedCredits?: number | null;
    monthlyLimit?: number | null;
  } | null;
  subscriptionType?: string | null;
  planDisplayName?: string | null;
  planTier?: string | null;
  source?: string | null;
  updatedAt?: number | null;
}

export interface CodexSubscriptionWindow {
  limit_window_seconds?: number;
  used_percent?: number;
  reset_at?: number;
  reset_after_seconds?: number;
}

export interface CodexSubscriptionUsageResult {
  available?: boolean;
  reason?: string;
  plan_type?: string | null;
  rate_limit?: {
    limit_reached?: boolean;
    primary_window?: CodexSubscriptionWindow;
    secondary_window?: CodexSubscriptionWindow;
  };
  credits?: {
    balance?: number | string | null;
    has_credits?: boolean | number | string | null;
    unlimited?: boolean | number | string | null;
  } | null;
}

export interface UsageHistoryRow {
  day: string;
  engine: string;
  model: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
}

export interface PersonalUsageHistoryResult {
  daily_by_engine_model: UsageHistoryRow[];
  errors?: Array<Record<string, unknown>>;
}

export interface PersonalUsageTaskRow {
  session_id: string;
  title?: string;
  resume_id?: string;
  total_tokens?: number;
  model?: string;
  engine?: string;
  auth_mode?: string;
  last_active_at?: string;
}

export interface PersonalUsageTaskRankingResult {
  tasks: PersonalUsageTaskRow[];
  coverage_start?: string;
  errors?: Array<Record<string, unknown>>;
}

export interface NodeUsageQuotaResult {
  node: { id: string; name: string };
  updated_at: string;
  members: Array<{
    user_id: string;
    name: string;
    username: string;
    available: boolean;
    token_quota_used: number | null;
    token_quota_limit: number | null;
    token_quota_used_percent: number | null;
    token_quota_resets_at: number | null;
  }>;
}

export interface NodeUsageHistoryResult {
  node: { id: string; name: string };
  updated_at: string;
  start_date: string;
  end_date: string;
  member_count: number;
  members: Array<{
    account_key: string;
    user_id: string | null;
    name: string;
    kind: string;
    daily: Array<{ day: string; total_tokens: number }>;
  }>;
  daily_by_engine_model: UsageHistoryRow[];
  avatars: Record<string, string>;
}

/** Fetches Claude Code subscription quota windows (`claude_subscription_usage` Node RPC). */
export async function fetchClaudeSubscriptionUsage(
  creds: AwbSessionCredentials,
  force = false,
  refreshToken?: RefreshTokenFn,
): Promise<ClaudeSubscriptionUsageResult> {
  return nodeRpc<ClaudeSubscriptionUsageResult>(
    creds,
    "claude_subscription_usage",
    force ? { force: true } : {},
    refreshToken,
  );
}

/** Fetches Codex / ChatGPT subscription quota windows (`codex_subscription_usage` Node RPC). */
export async function fetchCodexSubscriptionUsage(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<CodexSubscriptionUsageResult> {
  return nodeRpc<CodexSubscriptionUsageResult>(creds, "codex_subscription_usage", {}, refreshToken);
}

function unwrapControlPlaneResult<T>(raw: unknown): T {
  if (raw && typeof raw === "object" && "result" in (raw as Record<string, unknown>)) {
    return (raw as { result: T }).result;
  }
  return raw as T;
}

/** Fetches personal cross-node daily token history via Control Plane REST (`POST /me/usage-history`). */
export async function fetchPersonalUsageHistory(
  creds: AwbSessionCredentials,
  days = 30,
  refreshToken?: RefreshTokenFn,
): Promise<PersonalUsageHistoryResult> {
  const safeDays = Math.min(280, Math.max(1, Math.round(days)));
  const raw = await teamRequest<{ result?: PersonalUsageHistoryResult } | PersonalUsageHistoryResult>(
    creds,
    "POST",
    "/me/usage-history",
    { days: safeDays },
    refreshToken,
  );
  const res = unwrapControlPlaneResult<PersonalUsageHistoryResult>(raw);
  return {
    daily_by_engine_model: Array.isArray(res?.daily_by_engine_model) ? res.daily_by_engine_model : [],
    errors: Array.isArray(res?.errors) ? res.errors : [],
  };
}

/** Fetches per-session token ranking via Control Plane REST (`POST /me/usage-task-ranking`). */
export async function fetchPersonalUsageTaskRanking(
  creds: AwbSessionCredentials,
  startDate: string,
  endDate: string,
  refreshToken?: RefreshTokenFn,
): Promise<PersonalUsageTaskRankingResult> {
  const raw = await teamRequest<{ result?: PersonalUsageTaskRankingResult } | PersonalUsageTaskRankingResult>(
    creds,
    "POST",
    "/me/usage-task-ranking",
    { start_date: startDate, end_date: endDate },
    refreshToken,
  );
  const res = unwrapControlPlaneResult<PersonalUsageTaskRankingResult>(raw);
  return {
    tasks: Array.isArray(res?.tasks) ? res.tasks : [],
    coverage_start: res?.coverage_start,
    errors: Array.isArray(res?.errors) ? res.errors : [],
  };
}

/** Fetches batched per-session token totals via Control Plane REST (`POST /me/usage-task-totals`, max 100 IDs). */
export async function fetchPersonalUsageTaskTotals(
  creds: AwbSessionCredentials,
  sessionIds: string[],
  startDate: string,
  endDate: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ totals: Record<string, number>; errors: unknown[] }> {
  const batch = sessionIds.filter((s) => /^\S{1,64}$/.test(s)).slice(0, 100);
  if (!batch.length) return { totals: {}, errors: [] };
  const raw = await teamRequest<
    { result?: { totals?: Record<string, number>; errors?: unknown[] } } | { totals?: Record<string, number>; errors?: unknown[] }
  >(
    creds,
    "POST",
    "/me/usage-task-totals",
    { session_ids: batch, start_date: startDate, end_date: endDate },
    refreshToken,
  );
  const res = unwrapControlPlaneResult<{ totals?: Record<string, number>; errors?: unknown[] }>(raw);
  const errors = Array.isArray(res?.errors) ? res.errors : [];
  if (errors.length > 0) return { totals: {}, errors };
  const totals: Record<string, number> = {};
  if (res?.totals && typeof res.totals === "object") {
    for (const [k, v] of Object.entries(res.totals)) {
      if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) {
        totals[k] = v;
      }
    }
  }
  return { totals, errors: [] };
}

/** Checks whether current user has node-leader usage report access (`GET /me/node-usage/access`). */
export async function checkNodeUsageAccess(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<{ allowed: boolean }> {
  const raw = await teamRequest<{ result?: { allowed?: boolean } } | { allowed?: boolean }>(
    creds,
    "GET",
    "/me/node-usage/access",
    undefined,
    refreshToken,
  );
  const res = unwrapControlPlaneResult<{ allowed?: boolean }>(raw);
  return { allowed: Boolean(res?.allowed) };
}

/** Fetches node-wide member quotas or history (`POST /me/node-usage`). */
export async function fetchNodeUsage<T = NodeUsageQuotaResult | NodeUsageHistoryResult>(
  creds: AwbSessionCredentials,
  params: { view: "quota" } | { view: "history"; start_date: string; end_date: string },
  refreshToken?: RefreshTokenFn,
): Promise<T> {
  const raw = await teamRequest<{ result?: T } | T>(creds, "POST", "/me/node-usage", params, refreshToken);
  return unwrapControlPlaneResult<T>(raw);
}

// ---------------------------------------------------------------------------
// 2. Skills & Plugins Deep Lifecycle (Node RPC)
// ---------------------------------------------------------------------------

export interface SkillDirEntry {
  name: string;
  kind: "dir" | "file" | string;
}

/** Lists single-level children inside a remote personal skill directory (`skill_list_files`). */
export async function listSkillFiles(
  creds: AwbSessionCredentials,
  remotePath: string,
  refreshToken?: RefreshTokenFn,
): Promise<SkillDirEntry[]> {
  const res = await nodeRpc<{ entries?: Array<{ name?: string; kind?: string }> }>(
    creds,
    "skill_list_files",
    { path: remotePath },
    refreshToken,
  );
  return (Array.isArray(res?.entries) ? res.entries : []).map((e) => ({
    name: String(e.name ?? ""),
    kind: String(e.kind ?? "file"),
  }));
}

/** Reads a file inside an installed personal skill (`skill_read`). */
export async function readSkillFile(
  creds: AwbSessionCredentials,
  remotePath: string,
  stripFrontmatter = false,
  refreshToken?: RefreshTokenFn,
): Promise<{ content: string; path: string }> {
  const res = await nodeRpc<{ content?: string; path?: string }>(
    creds,
    "skill_read",
    { path: remotePath, strip_frontmatter: stripFrontmatter },
    refreshToken,
  );
  return { content: String(res?.content ?? ""), path: String(res?.path ?? remotePath) };
}

/** Saves modified text content to an existing skill file (`skill_write`). */
export async function writeSkillFile(
  creds: AwbSessionCredentials,
  remotePath: string,
  content: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "skill_write", { path: remotePath, content }, refreshToken);
}

/**
 * Installs a multi-file personal skill ZIP matching `fsBridge.ts:1323-1337`:
 * streams ZIP via `POST /fs/upload` into `default` workspace `uploads/.skill-package-<id>.zip`,
 * invokes `skill_install_package` with `archive_path`, and deletes the temp archive via `fs_delete`.
 */
export async function installSkillPackage(
  creds: AwbSessionCredentials,
  input: {
    archiveBytes: Uint8Array;
    overwrite: boolean;
    name?: string;
    defaultWorkspaceRoot?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ name?: string; path?: string; installed?: boolean }> {
  let workspaceRoot = input.defaultWorkspaceRoot?.trim() || "";
  if (!workspaceRoot) {
    const wsInfo = await nodeRpc<{ path?: string; workspace?: { path?: string } }>(
      creds,
      "workspace_get",
      { name: "default" },
      refreshToken,
    ).catch(async () =>
      nodeRpc<{ path?: string; workspace?: { path?: string } }>(
        creds,
        "workspace_create",
        { name: "default" },
        refreshToken,
      ).catch(() => ({} as { path?: string; workspace?: { path?: string } })),
    );
    workspaceRoot = (wsInfo?.path || wsInfo?.workspace?.path || "").trim();
  }

  const tempRel = `uploads/.skill-package-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.zip`;
  const { url, extraHeaders } = buildNodeFetchTarget(
    creds.nodeUrl,
    `/fs/upload?workspace=default&path=${encodeURIComponent(tempRel)}`,
  );
  const doUpload = async (token: string) => {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 60_000) : null;
    try {
      const res = await serverFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
          ...extraHeaders,
        },
        body: input.archiveBytes as unknown as BodyInit,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (res.status === 401) {
        return { status: res.status, ok: false, rawMeta: undefined };
      }
      if (!res.ok) {
        return { status: res.status, ok: false, rawMeta: undefined };
      }
      const rawMeta = (await res.json().catch(() => {
        // Upload response body may be empty or non-JSON; caller falls back to empty metadata.
        return {};
      })) as { result?: { path?: string }; path?: string } | undefined;
      return { status: res.status, ok: true, rawMeta };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  };
  let activeCreds = creds;
  let uploadResult = await doUpload(activeCreds.nodeAccessToken);
  if (uploadResult.status === 401 && refreshToken) {
    const refreshed = assertSameAuthAccount(creds, await refreshToken(activeCreds.nodeAccessToken));
    if (refreshed?.nodeAccessToken) {
      activeCreds = refreshed;
      uploadResult = await doUpload(activeCreds.nodeAccessToken);
    }
  }
  if (!uploadResult.ok) {
    throw new Error(`Skill archive upload failed: HTTP ${uploadResult.status}`);
  }
  const rawMeta = uploadResult.rawMeta;
  const uploadedRel = (rawMeta?.result?.path || rawMeta?.path || tempRel).trim();
  const archivePath = uploadedRel.startsWith("/")
    ? uploadedRel
    : workspaceRoot
      ? `${workspaceRoot.replace(/\/+$/, "")}/${uploadedRel.replace(/^\/+/, "")}`
      : uploadedRel;

  try {
    return await nodeRpc<{ name?: string; path?: string; installed?: boolean }>(
      activeCreds,
      "skill_install_package",
      {
        archive_path: archivePath,
        overwrite: input.overwrite,
        ...(input.name ? { name: input.name } : {}),
      },
      refreshToken,
    );
  } finally {
    await deleteWorkspacePath(activeCreds, "awb://default", tempRel, refreshToken).catch((err) => reportSilentError("transport.nodeP2Client", err));
  }
}

/**
 * Installs a personal plugin ZIP into operator HOME (`plugin_install_package`, inline `archive_base64`).
 * Strictly for user-supplied ZIP/URL personal plugins (no Ghost market, no Feishu/WeChat/Slack bots).
 */
export async function installPluginPackage(
  creds: AwbSessionCredentials,
  input: {
    agent: AgentEngine;
    archiveBase64: string;
    overwrite: boolean;
    name?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ name?: string; path?: string; installed?: boolean }> {
  return nodeRpc<{ name?: string; path?: string; installed?: boolean }>(
    creds,
    "plugin_install_package",
    {
      agent: input.agent,
      archive_base64: input.archiveBase64,
      overwrite: input.overwrite,
      ...(input.name ? { name: input.name } : {}),
    },
    refreshToken,
  );
}

// ---------------------------------------------------------------------------
// 3. Worktree Lifecycle (`awb://` ONLY, strictly gated off on `ssh://`)
// ---------------------------------------------------------------------------

export type ManagedWorktreeDir = ".beatrice-worktrees" | ".cindy-worktrees" | ".xdt-worktrees";

/** Removes a managed Git worktree on an `awb://` workspace (`worktree_remove`). */
export async function worktreeRemove(
  creds: AwbSessionCredentials,
  workdir: string,
  name: string,
  opts?: { dir?: ManagedWorktreeDir; cwd?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ removed: boolean }> {
  const workspace = assertAwbWorkspace(workdir);
  const effectiveCwd = opts?.cwd ?? (parseAwbWorkdir(workdir).rel || undefined);
  const res = await nodeRpc<{ removed?: boolean }>(
    creds,
    "worktree_remove",
    {
      workspace,
      ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
      dir: opts?.dir ?? ".beatrice-worktrees",
      name,
    },
    refreshToken,
  );
  return { removed: res?.removed === true };
}

/** Probes (`apply: false`) or restores (`apply: true`) a missing managed Git worktree (`worktree_restore`). */
export async function worktreeRestore(
  creds: AwbSessionCredentials,
  workdir: string,
  name: string,
  apply: boolean,
  opts?: { dir?: ManagedWorktreeDir; cwd?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ state: "present" | "restorable" | "gone"; branch?: string }> {
  const workspace = assertAwbWorkspace(workdir);
  const effectiveCwd = opts?.cwd ?? (parseAwbWorkdir(workdir).rel || undefined);
  const res = await nodeRpc<{ state?: string; branch?: string }>(
    creds,
    "worktree_restore",
    {
      workspace,
      ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
      name,
      dir: opts?.dir ?? ".beatrice-worktrees",
      apply,
    },
    refreshToken,
  );
  const state =
    res?.state === "present" || res?.state === "restorable" || res?.state === "gone"
      ? res.state
      : "gone";
  return { state, branch: res?.branch };
}

// ---------------------------------------------------------------------------
// 4. SSH Remote Projects, Host Secret & Chunked Binary FS (Node RPC)
// ---------------------------------------------------------------------------

/** Registers a remote directory on a Server-managed SSH host (`ssh_project_add`). */
export async function addSshProjectRpc(
  creds: AwbSessionCredentials,
  host: string,
  dir: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_project_add", { host, dir }, refreshToken);
}

/** Unregisters a remote directory from a Server-managed SSH host (`ssh_project_remove`). */
export async function removeSshProjectRpc(
  creds: AwbSessionCredentials,
  host: string,
  dir: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_project_remove", { host, dir }, refreshToken);
}

/** Loads saved `auth` and `secret` for a personal Server SSH host (`ssh_host_secret`, never reads desktop `~/.ssh`). */
export async function fetchSshHostSecret(
  creds: AwbSessionCredentials,
  id: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ auth?: "password" | "key" | string; secret?: string }> {
  return nodeRpc<{ auth?: "password" | "key" | string; secret?: string }>(
    creds,
    "ssh_host_secret",
    { id },
    refreshToken,
  );
}

// ---------------------------------------------------------------------------
// 5. Binary Workspace Write, Git Ignore, Claude Image MCP & AWB Feedback Tracker
// ---------------------------------------------------------------------------

/** Checks which workspace paths are ignored by `.gitignore` (`git_check_ignore`, `awb://` only). */
export async function checkGitIgnoredPaths(
  creds: AwbSessionCredentials,
  workdir: string,
  paths: string[],
  cwd?: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ paths: string[]; truncated: boolean }> {
  const gate = isWorktreeSupportedForWorkdir(workdir);
  if (!gate.supported || paths.length === 0) return { paths: [], truncated: false };
  const parsed = parseAwbWorkdir(workdir);
  const effectiveCwd = cwd ?? (parsed.rel || undefined);
  const res = await nodeRpc<{ paths?: string[]; truncated?: boolean }>(
    creds,
    "git_check_ignore",
    { workspace: parsed.workspace, ...(effectiveCwd ? { cwd: effectiveCwd } : {}), paths },
    refreshToken,
  );
  return {
    paths: Array.isArray(res?.paths) ? res.paths : [],
    truncated: Boolean(res?.truncated),
  };
}

/** Probes whether the Execution Node can attach the Codex-proxied `beatrice_image` stdio MCP (`image_tool_attach`). */
export async function probeImageToolAttach(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<{ available: boolean }> {
  const res = await nodeRpc<{ available?: boolean }>(creds, "image_tool_attach", {}, refreshToken);
  return { available: Boolean(res?.available) };
}

export interface FeedbackIssueSummary {
  number: number;
  url: string;
  title: string;
  type: "bug" | "feature" | null;
  state: "open" | "closed" | "unknown";
  createdAt: string;
  updatedAt: string | null;
  commentCount: number | null;
  sources: Array<"github-account" | "cindy-tool" | "awb-bot">;
}

export interface FeedbackIssueListResult {
  items: FeedbackIssueSummary[];
  truncated: boolean;
  configured: boolean;
}

export interface FeedbackIssueDetail {
  item: FeedbackIssueSummary & {
    description?: string;
  };
  comments?: Array<{ id?: number; body?: string; createdAt?: string | null; author?: string }>;
  web_url?: string;
}

/** Lists current operator's submitted feedback tracker issues (`issue_list` Node RPC). */
export async function listFeedbackIssues(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<FeedbackIssueListResult> {
  const res = await nodeRpc<Partial<FeedbackIssueListResult>>(creds, "issue_list", {}, refreshToken);
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    truncated: Boolean(res?.truncated),
    configured: res?.configured !== false,
  };
}

/** Creates a new feedback tracker issue (`issue_create` Node RPC). */
export async function createFeedbackIssue(
  creds: AwbSessionCredentials,
  input: {
    title: string;
    body: string;
    type: "bug" | "feature";
    public_name?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{
  number: number;
  url: string;
  title: string;
  type: "bug" | "feature";
  state: "open" | "closed" | "unknown";
}> {
  return nodeRpc(creds, "issue_create", input, refreshToken);
}

/** Fetches an AWB in-app feedback tracker issue & comments (`issue_get` Node RPC). */
export async function fetchFeedbackIssueDetail(
  creds: AwbSessionCredentials,
  number: number,
  refreshToken?: RefreshTokenFn,
): Promise<FeedbackIssueDetail> {
  return nodeRpc<FeedbackIssueDetail>(creds, "issue_get", { number }, refreshToken);
}
