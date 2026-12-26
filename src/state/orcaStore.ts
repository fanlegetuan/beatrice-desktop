import { Storage, signal } from "nsh";
import { windowSignal } from "./windowState";
import { reportSilentError } from "./diagnosticsStore";
import {
  closeLiveAgent,
  interruptLiveAgent,
  resolveLiveApproval,
} from "../agent/agentManager";
import { requestConfirm } from "../utils/confirmDialog";
import { tr } from "../i18n";
import { isWorktreeSupportedForWorkdir } from "../protocol/capabilityGates";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { worktreeCreate } from "../transport/nodeM3Client";
import { scopedStorageKey } from "./persistence";
import type {
  AgentEngine,
  AwbSessionCredentials,
  ConnectionMode,
} from "../transport/types";
import { messageOf } from "../utils/errors";

const ORCA_STORAGE_SUFFIX = "orca.teams.v1";

export const ORCA_SOFT_LIMIT = 5;
export const ORCA_HARD_LIMIT = 8;

export const ORCA_PREDEFINED_ROLES = [
  "developer",
  "designer",
  "reviewer",
  "tester",
  "merger",
] as const;

export type OrcaWorkerPermissionMode = "auto" | "bypassPermissions";

export interface OrcaWorkerCreationPrefs {
  lastAgent: AgentEngine;
  modelByAgent: Partial<Record<AgentEngine, string>>;
  effortByAgent: Partial<Record<AgentEngine, string>>;
  workerPermissionMode: OrcaWorkerPermissionMode;
}

const DEFAULT_WORKER_CREATION_PREFS: OrcaWorkerCreationPrefs = {
  lastAgent: "claude-code",
  modelByAgent: {},
  effortByAgent: {},
  workerPermissionMode: "bypassPermissions",
};

export interface OrcaCreateModalRequest {
  leadSessionId: string;
  mode: "enable" | "add";
  showWorkdir: boolean;
}

export type OrcaWorkerStatus = "idle" | "running" | "done" | "error";

export interface OrcaWorkerPendingApproval {
  requestId: string;
  toolName: string;
  detail?: string;
}

export interface OrcaWorkerMessage {
  id: string;
  from: "lead" | "worker" | "user";
  delivery?: "queue" | "steer";
  text: string;
  createdAt: number;
}

/** Waits until the worker is through with what it does. */
export interface OrcaQueuedMessage {
  id: string;
  /** The Lead's agent, or the user in the panel. The Lead may only change its own. */
  source: "lead" | "user";
  text: string;
}

export interface OrcaWorker {
  id: string;
  teamId: string;
  sessionId: string;
  serverSessionId?: string;
  resumeId?: string | null;
  label: string;
  role: string;
  engine: AgentEngine;
  model: string;
  effort?: string;
  permissionMode?: OrcaWorkerPermissionMode;
  workingDir?: string;
  status: OrcaWorkerStatus;
  thinking?: string;
  activeTool?: string | null;
  pendingApproval?: OrcaWorkerPendingApproval | null;
  worktreeBranch?: string;
  worktreePath?: string;
  focused: boolean;
  archived: boolean;
  queue: OrcaQueuedMessage[];
  /** Holds the queue back: after an error or a stop, what follows may no longer make sense. */
  queuePaused?: boolean;
  /** The Lead gave the task that runs now, and has not heard of it since. */
  owesReport?: boolean;
  fastMode?: boolean;
  /** What the worker last said, and what last went wrong. */
  lastReply?: string;
  lastError?: { message: string; at: number } | null;
  messages: OrcaWorkerMessage[];
  idleSince?: number;
}

export interface OrcaTeam {
  id: string;
  leadSessionId: string;
  status: "active" | "completed" | "cancelled" | "failed";
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface OrcaCollaborationSettings {
  workerSoftLimit: number;
  workerHardLimit: number;
  workerIdleReleaseMinutes: number;
}

interface OrcaSnapshot {
  teams: Record<string, OrcaTeam>;
  workers: OrcaWorker[];
  settings?: Partial<OrcaCollaborationSettings>;
  workerCreationPrefs?: Partial<OrcaWorkerCreationPrefs>;
}

export const orcaTeamsByLead = signal<Record<string, OrcaTeam>>({});
export const orcaWorkers = signal<OrcaWorker[]>([]);
export const orcaWorkerSoftLimit = signal<number>(ORCA_SOFT_LIMIT);
export const orcaWorkerHardLimit = signal<number>(ORCA_HARD_LIMIT);
export const orcaWorkerIdleReleaseMinutes = signal<number>(0);
export const orcaWorkerCreationPrefs = signal<OrcaWorkerCreationPrefs>({ ...DEFAULT_WORKER_CREATION_PREFS });
export const orcaCreateModalRequest = windowSignal<OrcaCreateModalRequest | null>(null);

export function openOrcaCreateModal(req: OrcaCreateModalRequest): void {
  orcaCreateModalRequest.set(req);
}

export function closeOrcaCreateModal(): void {
  orcaCreateModalRequest.set(null);
}

export function saveOrcaWorkerCreationPrefs(patch: Partial<OrcaWorkerCreationPrefs>): void {
  const cur = orcaWorkerCreationPrefs();
  orcaWorkerCreationPrefs.set({
    lastAgent: patch.lastAgent ?? cur.lastAgent,
    modelByAgent: { ...cur.modelByAgent, ...(patch.modelByAgent ?? {}) },
    effortByAgent: { ...cur.effortByAgent, ...(patch.effortByAgent ?? {}) },
    workerPermissionMode: patch.workerPermissionMode ?? cur.workerPermissionMode,
  });
  persistOrcaState();
}

export function validateOrcaCustomRole(
  raw: string,
): { ok: true; value: string } | { ok: false; reason: "empty" | "too_long" | "invalid_chars" | "predefined" } {
  const clean = raw.trim();
  if (!clean) return { ok: false, reason: "empty" };
  if (clean.length > 32) return { ok: false, reason: "too_long" };
  if (/[/\\<>:"|?*\x00-\x1f]/.test(clean)) return { ok: false, reason: "invalid_chars" };
  if ((ORCA_PREDEFINED_ROLES as readonly string[]).includes(clean.toLowerCase())) {
    return { ok: false, reason: "predefined" };
  }
  return { ok: true, value: clean };
}

export function validateOrcaWorktreeName(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return true;
  if (clean.length > 48) return false;
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(clean) && !clean.includes("--");
}

export function hasRunningOrcaWorkerForLead(leadSessionId: string): boolean {
  if (!leadSessionId) return false;
  const team = orcaTeamsByLead()[leadSessionId];
  if (!team || team.status !== "active") return false;
  return orcaWorkers().some((w) => w.teamId === team.id && !w.archived && w.status === "running");
}

export function updateOrcaWorkerIdentity(
  workerId: string,
  patch: { role?: string; label?: string },
): void {
  const cleanRole = patch.role?.trim().slice(0, 32);
  const cleanLabel = patch.label?.trim().slice(0, 32);
  updateWorkerById(workerId, (w) => ({
    ...w,
    ...(cleanRole ? { role: cleanRole } : {}),
    ...(cleanLabel ? { label: cleanLabel } : {}),
  }));
}

export function isOrcaCollaborationSettingsCustomized(): boolean {
  return (
    orcaWorkerSoftLimit() !== ORCA_SOFT_LIMIT ||
    orcaWorkerHardLimit() !== ORCA_HARD_LIMIT ||
    orcaWorkerIdleReleaseMinutes() !== 0
  );
}

export function setOrcaCollaborationSetting(
  key: keyof OrcaCollaborationSettings,
  rawValue: number,
): OrcaCollaborationSettings {
  const safe = Number.isFinite(rawValue) ? Math.trunc(rawValue) : 0;
  if (key === "workerSoftLimit") {
    const hard = orcaWorkerHardLimit();
    orcaWorkerSoftLimit.set(Math.max(1, Math.min(hard, safe || 1)));
  } else if (key === "workerHardLimit") {
    const soft = orcaWorkerSoftLimit();
    orcaWorkerHardLimit.set(Math.max(soft, Math.min(20, safe || soft)));
  } else {
    orcaWorkerIdleReleaseMinutes.set(Math.max(0, Math.min(120, safe)));
  }
  persistOrcaState();
  return {
    workerSoftLimit: orcaWorkerSoftLimit(),
    workerHardLimit: orcaWorkerHardLimit(),
    workerIdleReleaseMinutes: orcaWorkerIdleReleaseMinutes(),
  };
}

export function resetOrcaCollaborationSettings(): OrcaCollaborationSettings {
  orcaWorkerSoftLimit.set(ORCA_SOFT_LIMIT);
  orcaWorkerHardLimit.set(ORCA_HARD_LIMIT);
  orcaWorkerIdleReleaseMinutes.set(0);
  persistOrcaState();
  return {
    workerSoftLimit: ORCA_SOFT_LIMIT,
    workerHardLimit: ORCA_HARD_LIMIT,
    workerIdleReleaseMinutes: 0,
  };
}

let messageSeq = 0;
export const newOrcaMessageId = (prefix = "om"): string => `${prefix}-${Date.now()}-${(messageSeq += 1)}`;

let orcaGeneration = 0;
let orcaPersistTimer: ReturnType<typeof setTimeout> | null = null;

function persistOrcaState(): void {
  if (orcaPersistTimer) {
    clearTimeout(orcaPersistTimer);
    orcaPersistTimer = null;
  }
  const key = scopedStorageKey(ORCA_STORAGE_SUFFIX);
  if (!key) return;
  const payload: OrcaSnapshot = {
    teams: orcaTeamsByLead(),
    workers: orcaWorkers(),
    settings: {
      workerSoftLimit: orcaWorkerSoftLimit(),
      workerHardLimit: orcaWorkerHardLimit(),
      workerIdleReleaseMinutes: orcaWorkerIdleReleaseMinutes(),
    },
    workerCreationPrefs: orcaWorkerCreationPrefs(),
  };
  void Storage.setItem(key, JSON.stringify(payload)).catch((err) => reportSilentError("state.orcaStore", err));
}

function scheduleOrcaPersist(): void {
  if (orcaPersistTimer) return;
  orcaPersistTimer = setTimeout(() => {
    orcaPersistTimer = null;
    persistOrcaState();
  }, 250);
}

export function resetOrcaState(): void {
  orcaGeneration += 1;
  if (orcaPersistTimer) {
    clearTimeout(orcaPersistTimer);
    orcaPersistTimer = null;
  }
  orcaTeamsByLead.set({});
  orcaWorkers.set([]);
  orcaWorkerSoftLimit.set(ORCA_SOFT_LIMIT);
  orcaWorkerHardLimit.set(ORCA_HARD_LIMIT);
  orcaWorkerIdleReleaseMinutes.set(0);
  orcaWorkerCreationPrefs.set({ ...DEFAULT_WORKER_CREATION_PREFS });
  orcaCreateModalRequest.set(null);
}

/** Nothing runs after a restart, and earlier versions kept the queue as plain texts. */
function asRestored(worker: OrcaWorker): OrcaWorker {
  const queue = (Array.isArray(worker.queue) ? (worker.queue as Array<OrcaQueuedMessage | string>) : []).map((item) =>
    typeof item === "string" ? { id: newOrcaMessageId("oq"), source: "user" as const, text: item } : item,
  );
  if (worker.archived || worker.status !== "running") return { ...worker, queue };
  return {
    ...worker,
    queue,
    queuePaused: queue.length > 0,
    status: "error",
    activeTool: null,
    pendingApproval: null,
    owesReport: false,
    lastError: { message: tr("orca.interruptedByRestart"), at: Date.now() },
  };
}

export async function hydrateOrcaForAccount(owner: string): Promise<void> {
  resetOrcaState();
  const gen = orcaGeneration;
  const key = scopedStorageKey(ORCA_STORAGE_SUFFIX, owner);
  if (!key) return;
  try {
    const raw = await Storage.getItem(key);
    if (gen !== orcaGeneration) return;
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<OrcaSnapshot>;
    if (parsed.teams && typeof parsed.teams === "object" && !Array.isArray(parsed.teams)) {
      const cleanTeams: Record<string, OrcaTeam> = {};
      for (const [k, v] of Object.entries(parsed.teams)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        cleanTeams[k] = v;
      }
      orcaTeamsByLead.set(cleanTeams);
    }
    if (Array.isArray(parsed.workers)) {
      orcaWorkers.set(parsed.workers.map(asRestored));
    }
    if (parsed.settings && typeof parsed.settings === "object") {
      const rawHard = typeof parsed.settings.workerHardLimit === "number" ? Math.trunc(parsed.settings.workerHardLimit) : ORCA_HARD_LIMIT;
      const hard = Math.max(1, Math.min(20, Number.isFinite(rawHard) ? rawHard : ORCA_HARD_LIMIT));
      const rawSoft = typeof parsed.settings.workerSoftLimit === "number" ? Math.trunc(parsed.settings.workerSoftLimit) : ORCA_SOFT_LIMIT;
      const soft = Math.max(1, Math.min(hard, Number.isFinite(rawSoft) ? rawSoft : ORCA_SOFT_LIMIT));
      const rawIdle = typeof parsed.settings.workerIdleReleaseMinutes === "number" ? Math.trunc(parsed.settings.workerIdleReleaseMinutes) : 0;
      const idle = Math.max(0, Math.min(120, Number.isFinite(rawIdle) ? rawIdle : 0));
      orcaWorkerHardLimit.set(hard);
      orcaWorkerSoftLimit.set(soft);
      orcaWorkerIdleReleaseMinutes.set(idle);
    }
    if (parsed.workerCreationPrefs && typeof parsed.workerCreationPrefs === "object") {
      const p = parsed.workerCreationPrefs;
      orcaWorkerCreationPrefs.set({
        lastAgent: p.lastAgent === "codex" ? "codex" : "claude-code",
        modelByAgent: p.modelByAgent && typeof p.modelByAgent === "object" ? { ...p.modelByAgent } : {},
        effortByAgent: p.effortByAgent && typeof p.effortByAgent === "object" ? { ...p.effortByAgent } : {},
        workerPermissionMode:
          p.workerPermissionMode === "auto" || p.workerPermissionMode === "bypassPermissions"
            ? p.workerPermissionMode
            : "bypassPermissions",
      });
    }
  } catch {
    // Ignore corrupt or unavailable storage
  }
}

export function isOrcaWorkerSession(sessionId: string): boolean {
  return orcaWorkers().some((w) => w.sessionId === sessionId && !w.archived);
}

export function workersForLead(leadSessionId: string): OrcaWorker[] {
  const team = orcaTeamsByLead()[leadSessionId];
  if (!team) return [];
  return orcaWorkers().filter((w) => w.teamId === team.id && !w.archived);
}

export function startOrcaTeam(leadSessionId: string): { ok: true; team: OrcaTeam } | { ok: false; error: string } {
  if (isOrcaWorkerSession(leadSessionId)) {
    return { ok: false, error: "WORKER_CANNOT_NEST: Worker sessions cannot spawn nested Orca teams." };
  }
  const existing = orcaTeamsByLead()[leadSessionId];
  if (existing && existing.status === "active") {
    return { ok: true, team: existing };
  }
  const now = Date.now();
  const team: OrcaTeam = {
    id: `orca-${now}-${Math.random().toString(16).slice(2, 6)}`,
    leadSessionId,
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
  orcaTeamsByLead.set({ ...orcaTeamsByLead(), [leadSessionId]: team });
  persistOrcaState();
  return { ok: true, team };
}

export function createOrcaWorker(
  leadSessionId: string,
  input: {
    label: string;
    role: string;
    engine: AgentEngine;
    model: string;
    effort?: string;
    fastMode?: boolean;
    permissionMode?: OrcaWorkerPermissionMode;
    workingDir?: string;
    worktreeBranch?: string;
    worktreePath?: string;
  },
): { ok: true; worker: OrcaWorker; softWarning?: string } | { ok: false; error: string } {
  const teamRes = startOrcaTeam(leadSessionId);
  if (!teamRes.ok) return teamRes;
  const activeCount = workersForLead(leadSessionId).length;
  const hardLimit = orcaWorkerHardLimit();
  const softLimit = orcaWorkerSoftLimit();
  if (activeCount >= hardLimit) {
    return {
      ok: false,
      error: `Worker hard limit reached (${hardLimit}). Archive a completed worker first.`,
    };
  }
  const now = Date.now();
  const workerId = `ow-${now}-${Math.random().toString(16).slice(2, 6)}`;
  const worker: OrcaWorker = {
    id: workerId,
    teamId: teamRes.team.id,
    sessionId: `sess-orca-${workerId}`,
    label: input.label.trim() || `Worker ${activeCount + 1}`,
    role: input.role.trim() || "Implementation Worker",
    engine: input.engine,
    model: input.model,
    effort: input.effort,
    ...(input.fastMode ? { fastMode: true } : {}),
    permissionMode: input.permissionMode ?? "bypassPermissions",
    workingDir: input.workingDir,
    status: "idle",
    worktreeBranch: input.worktreeBranch?.trim() || undefined,
    worktreePath: input.worktreePath?.trim() || undefined,
    focused: true,
    archived: false,
    queue: [],
    messages: [
      {
        id: `om-${now}`,
        from: "lead",
        text: `Assigned role: ${input.role.trim() || "Implementation Worker"} (${input.engine} ${input.model})`,
        createdAt: now,
      },
    ],
    idleSince: now,
  };
  orcaWorkers.set([
    ...orcaWorkers().map((w) => (w.teamId === teamRes.team.id ? { ...w, focused: false } : w)),
    worker,
  ]);
  persistOrcaState();
  return {
    ok: true,
    worker,
    softWarning:
      activeCount + 1 > softLimit
        ? `Exceeding recommended soft limit (${softLimit} active workers).`
        : undefined,
  };
}

/** Creates an Orca worker, with a worktree of its own when asked for one (`awb://` projects only). */
export async function createOrcaWorkerWithRuntime(
  leadSessionId: string,
  input: {
    label: string;
    role: string;
    engine: AgentEngine;
    model: string;
    effort?: string;
    fastMode?: boolean;
    permissionMode?: OrcaWorkerPermissionMode;
    workingDir?: string;
    /** An empty name leaves it to the server, an empty branch means what is checked out. */
    worktree?: { name?: string; sourceBranch?: string };
  },
  runtime?: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    workspaceRootUri: string;
    refreshToken?: RefreshTokenFn;
  },
): Promise<{ ok: true; worker: OrcaWorker; softWarning?: string } | { ok: false; error: string }> {
  const { worktree, ...rest } = input;
  if (!worktree || !runtime) return createOrcaWorker(leadSessionId, rest);
  const gate = isWorktreeSupportedForWorkdir(runtime.workspaceRootUri);
  if (!gate.supported) return { ok: false, error: gate.reason || "Worktree is not supported for this workspace" };
  if (runtime.mode !== "real" || !runtime.creds) {
    return createOrcaWorker(leadSessionId, { ...rest, worktreeBranch: `beatrice/${worktree.name || "demo"}` });
  }
  // Checked again when the worker is made; a worktree nobody uses would stay behind.
  if (workersForLead(leadSessionId).length >= orcaWorkerHardLimit()) return createOrcaWorker(leadSessionId, rest);
  try {
    const made = await worktreeCreate(runtime.creds, runtime.workspaceRootUri, worktree.sourceBranch || "HEAD", runtime.refreshToken, worktree.name);
    return createOrcaWorker(leadSessionId, { ...rest, worktreeBranch: made.branch, worktreePath: made.rel });
  } catch (err) {
    return { ok: false, error: `Worktree creation failed: ${messageOf(err)}` };
  }
}

export function focusOrcaWorker(leadSessionId: string, workerId: string): void {
  const team = orcaTeamsByLead()[leadSessionId];
  if (!team) return;
  orcaWorkers.set(
    orcaWorkers().map((w) => (w.teamId === team.id ? { ...w, focused: w.id === workerId } : w)),
  );
  persistOrcaState();
}

export function updateWorkerById(
  workerId: string,
  updater: (w: OrcaWorker) => OrcaWorker,
  debounced = false,
): void {
  orcaWorkers.set(orcaWorkers().map((w) => (w.id === workerId ? updater(w) : w)));
  if (debounced) {
    scheduleOrcaPersist();
  } else {
    persistOrcaState();
  }
}

export function markOrcaWorkerDone(workerId: string): void {
  const now = Date.now();
  updateWorkerById(workerId, (w) => ({
    ...w,
    status: "done",
    messages: [
      ...w.messages,
      { id: `om-${now}`, from: "worker", text: `[${w.label}] Reported completion to Lead.`, createdAt: now },
    ],
  }));
}

export function archiveOrcaWorker(workerId: string): void {
  const worker = orcaWorkers().find((w) => w.id === workerId);
  if (worker) {
    if (worker.status === "running") {
      void interruptLiveAgent(worker.sessionId);
    }
    void closeLiveAgent(worker.sessionId);
  }
  updateWorkerById(workerId, (w) => ({
    ...w,
    status: w.status === "running" ? "idle" : w.status,
    archived: true,
    focused: false,
    queue: [],
    owesReport: false,
  }));
}

let orcaIdleTimer: ReturnType<typeof setInterval> | null = null;
let endTeamConfirmInFlight = false;

export function resolveOrcaWorkerApproval(workerId: string, allow: boolean): void {
  const worker = orcaWorkers().find((w) => w.id === workerId);
  if (!worker?.pendingApproval) return;
  const reqId = worker.pendingApproval.requestId;
  void resolveLiveApproval(worker.sessionId, reqId, {
    behavior: allow ? "allow" : "deny",
  });
  updateWorkerById(workerId, (w) => ({ ...w, pendingApproval: null }));
}

/** Closes idle live worker runtimes once `orcaWorkerIdleReleaseMinutes` elapses (`B12`). */
export function sweepIdleOrcaWorkers(nowMs = Date.now()): string[] {
  const mins = orcaWorkerIdleReleaseMinutes();
  if (mins <= 0) return [];
  const thresholdMs = mins * 60_000;
  const released: string[] = [];
  for (const w of orcaWorkers()) {
    if (w.archived || (w.status !== "idle" && w.status !== "done") || !w.idleSince) continue;
    if (nowMs - w.idleSince >= thresholdMs) {
      void closeLiveAgent(w.sessionId);
      released.push(w.id);
    }
  }
  if (released.length > 0) {
    const releasedSet = new Set(released);
    orcaWorkers.set(
      orcaWorkers().map((w) => (releasedSet.has(w.id) ? { ...w, idleSince: undefined } : w)),
    );
    persistOrcaState();
  }
  return released;
}

export function ensureOrcaIdleReleaseTimer(): void {
  if (orcaIdleTimer !== null) return;
  if (orcaWorkerIdleReleaseMinutes() <= 0) return;
  orcaIdleTimer = setInterval(() => {
    const mins = orcaWorkerIdleReleaseMinutes();
    const hasIdle = orcaWorkers().some((w) => !w.archived && w.status !== "running" && Boolean(w.idleSince));
    if (mins <= 0 || !hasIdle) {
      if (orcaIdleTimer !== null) {
        clearInterval(orcaIdleTimer);
        orcaIdleTimer = null;
      }
      return;
    }
    sweepIdleOrcaWorkers(Date.now());
  }, 30_000);
}

export function endOrcaTeam(
  leadSessionId: string,
  opts?: { onCloseTab?: () => void },
): { ok: true } | { ok: false; error: string } {
  if (isOrcaWorkerSession(leadSessionId)) {
    return { ok: false, error: "WORKER_CANNOT_DISABLE: Workers cannot end their parent Orca team." };
  }
  const team = orcaTeamsByLead()[leadSessionId];
  if (!team) {
    opts?.onCloseTab?.();
    return { ok: true };
  }
  // Their worktrees stay: what is not committed there exists nowhere else.
  for (const w of orcaWorkers().filter((worker) => worker.teamId === team.id && !worker.archived)) {
    void closeLiveAgent(w.sessionId);
  }
  const now = Date.now();
  orcaTeamsByLead.set({
    ...orcaTeamsByLead(),
    [leadSessionId]: { ...team, status: "completed", completedAt: now, updatedAt: now },
  });
  orcaWorkers.set(
    orcaWorkers().map((w) =>
      w.teamId === team.id
        ? { ...w, status: "done", archived: true, activeTool: null, pendingApproval: null, queue: [], owesReport: false }
        : w,
    ),
  );
  persistOrcaState();
  opts?.onCloseTab?.();
  return { ok: true };
}

/** Shared stop-collaboration confirmation flow reused by Composer +, Orca Panel, and RSB Tab Close (`B12`). */
export async function confirmAndEndOrcaTeam(
  leadSessionId: string,
  opts?: { onCloseTab?: () => void },
): Promise<{ ended: boolean; error?: string }> {
  const team = orcaTeamsByLead()[leadSessionId];
  if (!team || team.status !== "active") {
    opts?.onCloseTab?.();
    return { ended: true };
  }
  if (endTeamConfirmInFlight) return { ended: false };
  endTeamConfirmInFlight = true;
  try {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("orca.confirmEndTitle"),
      description: tr("orca.confirmEndDesc"),
      confirmLabel: tr("orca.confirmEndConfirm"),
      destructive: true,
    });
    if (!ok) return { ended: false };
    const res = endOrcaTeam(leadSessionId, opts);
    if (!res.ok) return { ended: false, error: res.error };
    return { ended: true };
  } finally {
    endTeamConfirmInFlight = false;
  }
}

export function seedDemoOrcaTeam(leadSessionId: string): void {
  if (workersForLead(leadSessionId).length > 0) return;
  const res = createOrcaWorker(leadSessionId, {
    label: "worker-protocol",
    role: "Wire Contract Verifier",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    worktreeBranch: "orca/wire-verify",
  });
  if (res.ok) {
    createOrcaWorker(leadSessionId, {
      label: "worker-ui",
      role: "UI Component Migrator",
      engine: "codex",
      model: "gpt-5.4",
      worktreeBranch: "orca/ui-migrate",
    });
  }
}
