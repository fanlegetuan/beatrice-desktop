/**
 * INPUT: Space settings transport reads, `authEpoch`, `teamChannelsStore`, `spaceSettingsP1Store`
 * OUTPUT: Shared Team space settings signals, slug/employee validators, invite URL generation guards, reset/seed, and Real-mode loader
 * POS: Root DAG node for Team space settings state (imported by `teamSpaceSettingsMutations`, `teamEmployeeSettingsActions`, and `teamSpaceSettingsStore`)
 */
import { signal, untracked } from "nsh";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  fetchSpaceDetail,
  fetchSpaceLabels,
  fetchSpaceMcpServers,
  fetchSpaceMembers,
  fetchSpaceQuickActions,
  fetchSpaceStatuses,
  fetchSpaceWorkflows,
} from "../transport/teamClient";
import type {
  AgentEngine,
  AwbSessionCredentials,
  SshHostItem,
  TeamLabelEntry,
  TeamMcpServerItem,
  TeamQuickActionItem,
  TeamSpaceItem,
  TeamSpaceMember,
  TeamStatusEntry,
  TeamWorkflowItem,
} from "../transport/types";
import { romanize } from "../utils/pinyin";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
  type AccountOwnershipSnapshot,
  type ExpectedSpaceContext,
} from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { loadTeamChannelsConfigAction, resetTeamChannelsState } from "./teamChannelsStore";
import {
  hydrateSpaceWakeupFromSettings,
  invalidateSpaceSettingsP1Requests,
} from "./teamP1/spaceSettingsP1Store";
import { mainSignal } from "./windowState";

export const joinSpaceOpen = mainSignal(false, false);

export type TeamSpaceSettingsTab =
  | "general"
  | "members"
  | "templates"
  | "workflows"
  | "wakeups"
  | "labels"
  | "properties"
  | "quick-actions"
  | "preferences"
  | "notifications"
  | "code"
  | "mcp"
  | "channels";

export const SPACE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Derives a Control Plane compliant kebab-case slug (`[a-z0-9-]`, max 64 chars) from any space name. */
export function deriveSpaceSlug(rawName: string): string {
  const ascii = romanize(rawName)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (ascii && SPACE_SLUG_RE.test(ascii)) return ascii;
  let hash = 0;
  for (let i = 0; i < rawName.length; i++) {
    hash = ((hash * 31) + rawName.charCodeAt(i)) >>> 0;
  }
  const suffix = hash ? hash.toString(36) : "team";
  return `space-${suffix}`;
}

/** Normalizes issue prefix to uppercase ASCII alphanumerics (max 10 chars), deriving from slug if blank. */
export function normalizeSpacePrefix(raw: string, fallbackSlug = "team"): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  if (cleaned) return cleaned;
  const fromSlug = fallbackSlug.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
  return fromSlug || "TEAM";
}

/** Validates required fields for creating a Team Digital Employee per `awb_cp/team/employees.py`. */
export function validateEmployeeCreateInput(input: {
  name: string;
  engine: AgentEngine;
  model: string;
}): { ok: true } | { ok: false; error: string } {
  const name = input.name.trim();
  const model = input.model.trim();
  if (!name) return { ok: false, error: "员工名称不能为空" };
  if (name.length > 128) return { ok: false, error: "员工名称不能超过 128 字符" };
  if (input.engine !== "claude-code" && input.engine !== "codex") {
    return { ok: false, error: "仅支持 claude-code 或 codex 引擎" };
  }
  if (!model) return { ok: false, error: "模型 ID 不能为空" };
  return { ok: true };
}

export type SpaceDetailErrorKind = "not-found" | "forbidden" | "transient";

export interface SpaceDetailErrorState {
  spaceId: string;
  status: number;
  code?: string;
  message: string;
  kind: SpaceDetailErrorKind;
}

/** The setting a search points out on the page of a space. */
export const settingsAnchor = signal<string | null>(null);
export const spaceSettingsTab = signal<TeamSpaceSettingsTab>("general");
export const spaceDetailSnapshot = signal<TeamSpaceItem | null>(null);
export const spaceDetailError = signal<SpaceDetailErrorState | null>(null);
export const spaceSettingsLoadedSpaceId = signal<string | null>(null);
export const spaceMembers = signal<TeamSpaceMember[]>([]);
export const spaceLabels = signal<TeamLabelEntry[]>([]);
export const spaceStatuses = signal<TeamStatusEntry[]>([]);
export const spaceWorkflows = signal<TeamWorkflowItem[]>([]);
export const spaceQuickActions = signal<TeamQuickActionItem[]>([]);
export const spaceMcpServers = signal<TeamMcpServerItem[]>([]);
export const spaceInviteUrl = signal<string>("");

export const selectedEmployeeId = signal<string | null>(null);
export const selectedSquadId = signal<string | null>(null);
export const employeeEnvById = signal<Record<string, Record<string, string>>>({});
export const employeeSshById = signal<Record<string, SshHostItem[]>>({});
/** The servers of the space an employee has; one may be switched off for it. */
export const employeeMcpById = signal<Record<string, TeamMcpServerItem[]>>({});

let spaceSettingsLoadSeq = 0;
let spaceInviteGenerateSeq = 0;
let spaceInviteUrlSpaceId: string | null = null;
let spaceInviteUrlLinkId: string | null = null;
let spaceInviteUrlOwner: string | null = null;
let spaceInviteUrlEpoch = -1;
let spaceInviteUrlGenSeq = -1;

export function getSpaceSettingsLoadSeq(): number {
  return spaceSettingsLoadSeq;
}

export function beginSpaceInviteGeneration(): number {
  spaceInviteGenerateSeq += 1;
  return spaceInviteGenerateSeq;
}

export function getSpaceInviteGenerationSeq(): number {
  return spaceInviteGenerateSeq;
}

export function isSpaceInviteGenerationCurrent(seq: number): boolean {
  return seq === spaceInviteGenerateSeq;
}

export function getSpaceInviteUrlSpaceId(): string | null {
  return spaceInviteUrlSpaceId;
}

export function setSpaceInviteUrlForSpace(
  url: string,
  spaceId: string,
  ownership?: AccountOwnershipSnapshot,
  linkId?: string | null,
  genSeq?: number,
): void {
  spaceInviteUrl.set(url);
  spaceInviteUrlSpaceId = url ? spaceId : null;
  spaceInviteUrlLinkId = url && linkId ? linkId : null;
  spaceInviteUrlOwner = url && ownership ? ownership.owner : null;
  spaceInviteUrlEpoch = url && ownership ? ownership.epoch : -1;
  spaceInviteUrlGenSeq = url ? (genSeq ?? spaceInviteGenerateSeq) : -1;
}

/**
 * Clears the cached quick-invite URL when a share link is revoked, ONLY if the cached URL
 * still belongs to the same space/account, matches the revoked link (not a different link),
 * and was not replaced by a newer link generated after revocation started.
 */
export function clearSpaceInviteUrlOnRevoke(params: {
  spaceId: string;
  linkId?: string;
  revokedUrl?: string;
  revokedCode?: string;
  startedAtGenSeq?: number;
  ownership?: AccountOwnershipSnapshot;
}): boolean {
  const currentUrl = spaceInviteUrl();
  if (!currentUrl) return false;
  if (spaceInviteUrlSpaceId !== params.spaceId) return false;
  if (params.ownership) {
    if (spaceInviteUrlOwner && spaceInviteUrlOwner !== params.ownership.owner) return false;
    if (spaceInviteUrlEpoch >= 0 && spaceInviteUrlEpoch !== params.ownership.epoch) return false;
  }
  if (params.startedAtGenSeq !== undefined && spaceInviteUrlGenSeq > params.startedAtGenSeq) {
    return false;
  }
  const hasExplicitIdMatch =
    Boolean(spaceInviteUrlLinkId) && Boolean(params.linkId);
  if (hasExplicitIdMatch) {
    if (spaceInviteUrlLinkId !== params.linkId) return false;
  } else {
    const urlMatches = Boolean(params.revokedUrl && currentUrl === params.revokedUrl);
    const codeMatches = Boolean(params.revokedCode && currentUrl.includes(params.revokedCode));
    if ((params.revokedUrl || params.revokedCode) && !urlMatches && !codeMatches) {
      return false;
    }
  }
  spaceInviteUrl.set("");
  spaceInviteUrlSpaceId = null;
  spaceInviteUrlLinkId = null;
  spaceInviteUrlOwner = null;
  spaceInviteUrlEpoch = -1;
  spaceInviteUrlGenSeq = -1;
  return true;
}

/**
 * Invalidates in-flight invite link generation requests and optionally clears `spaceInviteUrl`.
 * Also clears `spaceInviteUrl` automatically when switching to a different `nextSpaceId`.
 */
export function invalidateSpaceInviteUrl(opts?: { clearData?: boolean; nextSpaceId?: string }): number {
  spaceInviteGenerateSeq += 1;
  const shouldClear =
    Boolean(opts?.clearData) ||
    (opts?.nextSpaceId !== undefined && spaceInviteUrlSpaceId !== opts.nextSpaceId);
  if (shouldClear) {
    if (untracked(spaceInviteUrl) !== "") spaceInviteUrl.set("");
    spaceInviteUrlSpaceId = null;
    spaceInviteUrlLinkId = null;
    spaceInviteUrlOwner = null;
    spaceInviteUrlEpoch = -1;
    spaceInviteUrlGenSeq = -1;
  }
  return spaceInviteGenerateSeq;
}

function clearSharedSpaceSettingsData(): void {
  spaceDetailSnapshot.set(null);
  spaceDetailError.set(null);
  spaceSettingsLoadedSpaceId.set(null);
  spaceMembers.set([]);
  spaceLabels.set([]);
  spaceStatuses.set([]);
  spaceWorkflows.set([]);
  spaceQuickActions.set([]);
  spaceMcpServers.set([]);
  selectedSquadId.set(null);
}

/**
 * Invalidates all in-flight Team Space Settings loads & mutations (core, P1, and invite generation).
 * Call when switching target spaces, closing Settings, or resetting account state.
 */
export function invalidateSpaceSettingsRequests(opts?: { clearData?: boolean; nextSpaceId?: string }): number {
  spaceSettingsLoadSeq += 1;
  invalidateSpaceSettingsP1Requests({ clearData: opts?.clearData });
  invalidateSpaceInviteUrl({ clearData: opts?.clearData, nextSpaceId: opts?.nextSpaceId });
  if (opts?.clearData) {
    clearSharedSpaceSettingsData();
  }
  return spaceSettingsLoadSeq;
}

/**
 * Classifies `GET /team/v1/spaces/{id}` errors per upstream `TeamSettingsSection.tsx`:
 * - HTTP 404 -> `"not-found"` (deleted / unknown space -> strip team context and return to App Settings)
 * - HTTP 403 -> `"forbidden"` (revoked / no permission -> strip team context and return to App Settings)
 * - Network / timeout / HTTP 5xx -> `"transient"` (keep Team Settings open and allow retry)
 */
export function classifySpaceDetailError(spaceId: string, err: unknown): SpaceDetailErrorState {
  const e = err as { status?: unknown; code?: unknown; message?: unknown } | null;
  const status = typeof e?.status === "number" && Number.isFinite(e.status) ? e.status : 0;
  const code = typeof e?.code === "string" ? e.code : undefined;
  const message =
    err instanceof Error
      ? err.message
      : typeof e?.message === "string"
        ? e.message
        : String(err ?? "Failed to load space details");
  let kind: SpaceDetailErrorKind = "transient";
  if (status === 404 || code === "team_space_not_found") {
    kind = "not-found";
  } else if (status === 403 || code === "team_space_forbidden" || code === "forbidden") {
    kind = "forbidden";
  }
  return { spaceId, status, ...(code ? { code } : {}), message, kind };
}

export function resetTeamSpaceSettingsState(): void {
  invalidateSpaceSettingsRequests({ clearData: true });
  resetTeamChannelsState();
  spaceSettingsTab.set("general");
  selectedEmployeeId.set(null);
  employeeEnvById.set({});
  employeeSshById.set({});
  employeeMcpById.set({});
}

export function seedDemoTeamSpaceSettings(spaceId: string): void {
  spaceSettingsTab.set("general");
  spaceDetailSnapshot.set(null);
  spaceDetailError.set(null);
  spaceSettingsLoadedSpaceId.set(spaceId);
  setSpaceInviteUrlForSpace(`https://demo.local/team/join/${spaceId}-invite`, spaceId);
  spaceMembers.set([
    { user_id: "usr-demo-1", username: "allen", display_name: "Allen (Local Demo)", role: "owner", kind: "human" },
    { user_id: "usr-demo-2", username: "linus-qa", display_name: "Linus QA", role: "admin", kind: "human" },
  ]);
  spaceLabels.set([
    { id: "lbl-nsh", name: "NSH", color: "#3b82f6", description: "Native Shell client parity", resource_type: "issue" },
    { id: "lbl-ime", name: "Windows-IME", color: "#f59e0b", description: "CJK composition focus", resource_type: "issue" },
    { id: "lbl-p0", name: "P0-Blocker", color: "#ef4444", description: "Release gate blocker", resource_type: "issue" },
  ]);
  spaceStatuses.set([
    { id: "st-open", key: "open", name: "Open", category: "unstarted", color: "#64748b", is_system: true, position: 0 },
    { id: "st-prog", key: "in_progress", name: "In Progress", category: "started", color: "#3b82f6", is_system: true, position: 1 },
    { id: "st-rev", key: "in_review", name: "In Review", category: "started", color: "#a855f7", is_system: false, position: 2 },
    { id: "st-done", key: "done", name: "Done", category: "done", color: "#22c55e", is_system: true, position: 3 },
  ]);
  spaceWorkflows.set([
    {
      id: "wf-default",
      space_id: spaceId,
      name: "Default Delivery",
      description: "标准研发交付流转（Open -> In Progress -> In Review -> Done）",
      is_default: true,
      steps: [
        { status_key: "open", handler_type: "none" },
        { status_key: "in_progress", handler_type: "employee" },
        { status_key: "in_review", handler_type: "project_lead" },
        { status_key: "done", handler_type: "none" },
      ],
    },
  ]);
  spaceQuickActions.set([
    {
      id: "qa-review",
      space_id: spaceId,
      name: "触发架构复核",
      description: "指派 Amadeus 核对 diff 与协议契约",
      visibility: "public",
      target_type: "employee",
      target_id: "emp-amadeus",
      target_name: "Amadeus (数字员工)",
      prompt: "请检查本任务涉及的协议契约与单元测试覆盖率，并给出验收建议。",
      status: "active",
    },
  ]);
  spaceMcpServers.set([
    {
      id: "mcp-docs",
      space_id: spaceId,
      name: "team-docs-mcp",
      transport: "http",
      config: { type: "http", url: "https://mcp.internal/docs" },
      enabled: true,
      employee_count: 1,
    },
    {
      id: "mcp-ci",
      space_id: spaceId,
      name: "ci-runner-mcp",
      transport: "stdio",
      config: { command: "npx", args: ["-y", "@team/ci-mcp"] },
      enabled: true,
      employee_count: 0,
    },
  ]);
  employeeEnvById.set({
    "emp-amadeus": { RUST_LOG: "info", NODE_ENV: "production" },
    "emp-codex": { CODEX_TRACE: "1" },
  });
  employeeSshById.set({
    "emp-amadeus": [{ id: "emp-build-01", host: "10.0.0.42", port: 22, user: "ci", auth: "key" }],
    "emp-codex": [],
  });
  employeeMcpById.set({
    "emp-amadeus": [{ id: "mcp-docs", space_id: spaceId, name: "team-docs-mcp", transport: "http", enabled: true }],
    "emp-codex": [],
  });
}

export interface LoadRealTeamSpaceSettingsOptions {
  expectedSpaceContext?: ExpectedSpaceContext;
  onInaccessible?: (spaceId: string, error: SpaceDetailErrorState) => void;
}

export type LoadRealTeamSpaceSettingsOutcome =
  | { status: "committed"; spaceId: string }
  | { status: "stale" }
  | { status: "inaccessible"; error: SpaceDetailErrorState }
  | { status: "transient-error"; error: SpaceDetailErrorState };

export async function loadRealTeamSpaceSettings(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken: RefreshTokenFn,
  opts?: LoadRealTeamSpaceSettingsOptions,
): Promise<LoadRealTeamSpaceSettingsOutcome> {
  const seq = ++spaceSettingsLoadSeq;
  const authCap = captureAccountOwnership(creds);
  const expected = opts?.expectedSpaceContext ?? "any";

  // Immediately wipe data from any OTHER space before awaiting network so Space B never displays
  // Space A's cached members/labels/statuses/workflows/quick-actions/MCP even for a single frame.
  if (spaceSettingsLoadedSpaceId() !== spaceId) {
    clearSharedSpaceSettingsData();
    if (
      spaceInviteUrlSpaceId !== spaceId ||
      spaceInviteUrlOwner !== authCap.owner ||
      spaceInviteUrlEpoch !== authCap.epoch
    ) {
      invalidateSpaceInviteUrl({ clearData: true });
    }
  } else {
    spaceDetailError.set(null);
  }

  const isStillValid = (): boolean =>
    seq === spaceSettingsLoadSeq &&
    isAccountOwnershipCurrent(authCap) &&
    isTargetSpaceCurrent(spaceId, expected, authCap);

  const [detailRes, membersRes, issueLabelsRes, skillLabelsRes, statusesRes, workflowsRes, quickActionsRes, mcpRes] =
    await Promise.allSettled([
      fetchSpaceDetail(creds, spaceId, refreshToken),
      fetchSpaceMembers(creds, spaceId, refreshToken),
      fetchSpaceLabels(creds, spaceId, refreshToken, "issue"),
      fetchSpaceLabels(creds, spaceId, refreshToken, "skill"),
      fetchSpaceStatuses(creds, spaceId, refreshToken),
      fetchSpaceWorkflows(creds, spaceId, refreshToken),
      fetchSpaceQuickActions(creds, spaceId, refreshToken, true),
      fetchSpaceMcpServers(creds, spaceId, refreshToken),
    ]);
  void loadTeamChannelsConfigAction("real", creds, refreshToken);

  // Strict commit gate: discard late or superseded results completely (including 404/error states).
  if (!isStillValid()) {
    return { status: "stale" };
  }

  if (detailRes.status === "rejected") {
    const classified = classifySpaceDetailError(spaceId, detailRes.reason);
    reportSilentError("teamSpaceSettings.fetchSpaceDetail", detailRes.reason);
    if (classified.kind === "not-found" || classified.kind === "forbidden") {
      clearSharedSpaceSettingsData();
      spaceDetailError.set(classified);
      opts?.onInaccessible?.(spaceId, classified);
      return { status: "inaccessible", error: classified };
    }
    // Transient network/timeout/5xx error: keep Team Settings mounted and allow retry.
    spaceDetailError.set(classified);
    return { status: "transient-error", error: classified };
  }

  const detail = detailRes.value;
  if (detail && detail.role === "guest") {
    const guestErr: SpaceDetailErrorState = {
      spaceId,
      status: 403,
      code: "guest_role_inaccessible",
      message: "Guest members cannot access space settings",
      kind: "forbidden",
    };
    clearSharedSpaceSettingsData();
    spaceDetailError.set(guestErr);
    opts?.onInaccessible?.(spaceId, guestErr);
    return { status: "inaccessible", error: guestErr };
  }

  const extractList = <T>(res: PromiseSettledResult<T[]>, label: string): T[] => {
    if (res.status === "fulfilled") return res.value;
    reportSilentError(label, res.reason);
    return [];
  };

  const members = extractList(membersRes, "teamSpaceSettings.fetchSpaceMembers");
  const issueLabels = extractList(issueLabelsRes, "teamSpaceSettings.fetchSpaceLabels.issue");
  const skillLabels = extractList(skillLabelsRes, "teamSpaceSettings.fetchSpaceLabels.skill");
  const statuses = extractList(statusesRes, "teamSpaceSettings.fetchSpaceStatuses");
  const workflows = extractList(workflowsRes, "teamSpaceSettings.fetchSpaceWorkflows");
  const quickActions = extractList(quickActionsRes, "teamSpaceSettings.fetchSpaceQuickActions");
  const mcpServers = extractList(mcpRes, "teamSpaceSettings.fetchSpaceMcpServers");

  spaceDetailError.set(null);
  spaceSettingsLoadedSpaceId.set(spaceId);
  spaceDetailSnapshot.set(detail);
  if (detail) hydrateSpaceWakeupFromSettings(detail.settings);
  spaceMembers.set(members);
  spaceLabels.set([...issueLabels, ...skillLabels]);
  spaceStatuses.set(statuses);
  spaceWorkflows.set(workflows);
  spaceQuickActions.set(quickActions);
  spaceMcpServers.set(mcpServers);
  return { status: "committed", spaceId };
}
