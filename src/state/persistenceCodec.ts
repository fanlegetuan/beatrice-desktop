/**
 * [INPUT]:  NativeStore SQLite rows, Web Storage bundles, account credentials, and UI preference keys.
 * [OUTPUT]: Shared persistence row/metadata codecs, account namespace & workspace/pref persistence helpers for `persistence.ts`.
 * [POS]:    `src/state/`.
 */
import { Storage } from "nsh";
import { settleStoredTasks } from "../agent/tasks/sessionTasks";
import { reportSilentError } from "./diagnosticsStore";
import type { BeatriceStore } from "beatrice-native";
import type {
  AgentEngine,
  AwbSessionCredentials,
  PermissionMode,
  SoloMessage,
  SoloSessionItem,
  SoloWorkspaceItem,
} from "../transport/types";

export interface StoredSessionRow {
  owner?: string;
  id: string;
  workspace_id: string;
  title: string;
  engine: string;
  model: string;
  permission_mode: string;
  updated_at: number;
  meta_json?: string;
}

export interface StoredMessageRow {
  owner?: string;
  id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: number;
  meta_json?: string;
  seq?: number;
}

export interface StoredWorkspaceRow {
  owner?: string;
  id: string;
  name: string;
  kind: string;
  root_uri: string;
  updated_at: number;
}

export interface OwnerSnapshotPayload {
  workspaces: StoredWorkspaceRow[];
  sessions: StoredSessionRow[];
  messages_by_session: Record<string, StoredMessageRow[]>;
}

/** Optional view of BeatriceStore for mock stores in tests that omit newer batch methods. */
export type BatchCapableStore = Partial<BeatriceStore>;

export interface SessionExtendedMeta {
  owner: string;
  serverSessionId?: string | null;
  resumeId?: string | null;
  pinned?: boolean;
  archived?: boolean;
  worktreeBranch?: string | null;
  worktreePath?: string | null;
  effort?: string;
  fastMode?: boolean;
  planModeEnabled?: boolean;
  goal?: SoloSessionItem["goal"];
  forkOrigin?: SoloSessionItem["forkOrigin"];
  pendingBranch?: SoloSessionItem["pendingBranch"];
  sideChat?: SoloSessionItem["sideChat"];
  purpose?: SoloSessionItem["purpose"];
  ranWith?: SoloSessionItem["ranWith"];
  rebuild?: boolean;
  openTurnAt?: number | null;
  summary?: string | null;
  /** Authoritative ordered message IDs so deleted/rewound rows never resurrect from SQLite. */
  messageIds?: string[];
}

export interface MessageExtendedMeta {
  remoteUuid?: string;
  thinking?: string;
  toolCalls?: SoloMessage["toolCalls"];
  steps?: SoloMessage["steps"];
  completedAt?: number;
  userPromptText?: string;
  attachedFiles?: SoloMessage["attachedFiles"];
  quotesEncoded?: boolean;
  goalObjective?: SoloMessage["goalObjective"];
  usage?: SoloMessage["usage"];
  systemCard?: SoloMessage["systemCard"];
  handoff?: SoloMessage["handoff"];
  generatedFiles?: SoloMessage["generatedFiles"];
  agentTasks?: SoloMessage["agentTasks"];
  inlinePlanTodos?: SoloMessage["inlinePlanTodos"];
  errorRecord?: SoloMessage["errorRecord"];
  mediaItems?: SoloMessage["mediaItems"];
  agentReferences?: SoloMessage["agentReferences"];
}

export interface PersistedAccountBundle {
  version: 1;
  owner: string;
  sessions: SoloSessionItem[];
  messagesBySession: Record<string, SoloMessage[]>;
}

export const ACCT_META_PREF_PREFIX = "acct.meta.";
export const ACCT_MSG_META_PREF_PREFIX = "acct.msgmeta.";
export const ACCT_STORAGE_PREFIX = "beatrice.acct.v1.";
const MAX_WEB_STORAGE_BUNDLE_CHARS = 2 * 1024 * 1024;

export function serializeBoundedAccountBundle(bundle: PersistedAccountBundle): string {
  const full = JSON.stringify(bundle);
  if (full.length <= MAX_WEB_STORAGE_BUNDLE_CHARS) return full;
  // Trim oldest messages iteratively so the Storage bundle never starves the shared 5 MB KV pool.
  const trimmedMsgs: Record<string, SoloMessage[]> = {};
  for (const s of bundle.sessions) {
    trimmedMsgs[s.id] = [...(bundle.messagesBySession[s.id] ?? [])];
  }
  const orderedIds = [...bundle.sessions]
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .map((s) => s.id);
  let candidate = JSON.stringify({ ...bundle, messagesBySession: trimmedMsgs });
  let guard = 0;
  while (candidate.length > MAX_WEB_STORAGE_BUNDLE_CHARS && guard < 12) {
    guard += 1;
    let droppedAny = false;
    for (const sid of orderedIds) {
      const list = trimmedMsgs[sid];
      if (list && list.length > 0) {
        const dropCount = Math.max(1, Math.ceil(list.length / 2));
        trimmedMsgs[sid] = list.slice(dropCount);
        droppedAny = true;
      }
    }
    candidate = JSON.stringify({ ...bundle, messagesBySession: trimmedMsgs });
    if (!droppedAny) break;
  }
  if (candidate.length > MAX_WEB_STORAGE_BUNDLE_CHARS) {
    return JSON.stringify({ ...bundle, messagesBySession: {} });
  }
  return candidate;
}

let activePersistenceOwnerValue: string | null = null;

/** Sets the current Real-mode account persistence namespace (`null` in Demo / signed-out mode). */
export function setActivePersistenceOwner(owner: string | null): void {
  activePersistenceOwnerValue = owner && owner !== "anonymous" ? owner : null;
}

export function getActivePersistenceOwner(): string | null {
  return activePersistenceOwnerValue;
}

/** Returns an account-isolated Storage key in Real mode, or `null` in Demo/signed-out mode. */
export function scopedStorageKey(suffix: string, explicitOwner?: string | null): string | null {
  const owner = explicitOwner !== undefined ? explicitOwner : activePersistenceOwnerValue;
  if (!owner || owner === "anonymous") return null;
  return `${ACCT_STORAGE_PREFIX}${owner}.${suffix}`;
}

/** Stable per-account namespace isolating Control Plane URL + operator identity. */
export function accountNamespace(
  creds:
    | Pick<AwbSessionCredentials, "controlPlaneUrl" | "username">
    | { controlPlaneUrl: string; username?: string; userId?: string }
    | null,
): string {
  if (!creds) return "anonymous";
  const base = creds.controlPlaneUrl.trim().replace(/\/+$/, "").toLowerCase();
  const op = (creds.username || ("userId" in creds ? creds.userId : "") || "operator").trim().toLowerCase();
  return `${base}::${op}`;
}

/** Persists account-scoped SSH Solo workspaces so cold restart retains SSH projects & sessions. */
export function persistSshWorkspaces(owner: string, wsList: readonly SoloWorkspaceItem[]): void {
  const key = scopedStorageKey("sshWorkspaces", owner);
  if (!key) return;
  const sshOnly = wsList.filter((w) => w.kind === "ssh");
  void Storage.setItem(key, JSON.stringify(sshOnly)).catch((err) => reportSilentError("state.persistence", err));
}

/** Hydrates account-scoped SSH Solo workspaces before session restoration. */
export async function hydrateSshWorkspaces(owner: string): Promise<SoloWorkspaceItem[]> {
  const key = scopedStorageKey("sshWorkspaces", owner);
  if (!key) return [];
  try {
    const raw = await Storage.getItem(key);
    const parsed = parseJsonSafe<SoloWorkspaceItem[]>(raw, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (w): w is SoloWorkspaceItem =>
        Boolean(w) && typeof w.id === "string" && typeof w.rootUri === "string" && w.rootUri.startsWith("ssh://"),
    );
  } catch (err) {
    // Corrupt stored SSH workspace JSON falls back to empty list.
    reportSilentError("persistence.hydrateSshWorkspaces", err);
    return [];
  }
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toSafeEngine(v: string): AgentEngine {
  return v === "codex" ? "codex" : "claude-code";
}

function toSafePermissionMode(v: string): PermissionMode {
  if (v === "acceptEdits" || v === "plan" || v === "auto" || v === "bypassPermissions") return v;
  return "default";
}

export function buildSessionMeta(
  owner: string,
  s: SoloSessionItem,
  messageIds: readonly string[] | undefined,
): SessionExtendedMeta {
  return {
    owner,
    serverSessionId: s.serverSessionId,
    resumeId: s.resumeId,
    pinned: s.pinned,
    archived: s.archived,
    worktreeBranch: s.worktreeBranch,
    worktreePath: s.worktreePath,
    effort: s.effort,
    fastMode: s.fastMode,
    ...(s.planModeEnabled ? { planModeEnabled: true } : {}),
    goal: s.goal,
    ...(s.forkOrigin ? { forkOrigin: s.forkOrigin } : {}),
    ...(s.pendingBranch ? { pendingBranch: s.pendingBranch } : {}),
    ...(s.sideChat ? { sideChat: s.sideChat } : {}),
    ...(s.purpose ? { purpose: s.purpose } : {}),
    ...(s.ranWith ? { ranWith: s.ranWith } : {}),
    ...(s.rebuild ? { rebuild: true } : {}),
    ...(s.openTurnAt ? { openTurnAt: s.openTurnAt } : {}),
    ...(s.summary ? { summary: s.summary } : {}),
    ...(messageIds ? { messageIds: [...messageIds] } : {}),
  };
}

export function buildMessageMeta(m: SoloMessage): MessageExtendedMeta | null {
  if (
    !m.remoteUuid &&
    !m.thinking &&
    !(m.toolCalls && m.toolCalls.length > 0) &&
    !(m.steps && m.steps.length > 1) &&
    m.completedAt === undefined &&
    m.userPromptText === undefined &&
    !(m.attachedFiles && m.attachedFiles.length > 0) &&
    !m.quotesEncoded &&
    !m.goalObjective &&
    !m.usage &&
    !m.systemCard &&
    !m.handoff &&
    !(m.generatedFiles && m.generatedFiles.length > 0) &&
    !(m.agentTasks && m.agentTasks.length > 0) &&
    !(m.inlinePlanTodos && m.inlinePlanTodos.length > 0) &&
    !m.errorRecord &&
    !(m.mediaItems && m.mediaItems.length > 0) &&
    !(m.agentReferences && m.agentReferences.length > 0)
  ) {
    return null;
  }
  return {
    ...(m.remoteUuid ? { remoteUuid: m.remoteUuid } : {}),
    thinking: m.thinking,
    toolCalls: m.toolCalls,
    ...(m.steps && m.steps.length > 1 ? { steps: m.steps } : {}),
    completedAt: m.completedAt,
    ...(m.userPromptText !== undefined ? { userPromptText: m.userPromptText } : {}),
    ...(m.attachedFiles && m.attachedFiles.length > 0 ? { attachedFiles: m.attachedFiles } : {}),
    ...(m.quotesEncoded ? { quotesEncoded: true } : {}),
    ...(m.goalObjective ? { goalObjective: m.goalObjective } : {}),
    ...(m.usage ? { usage: m.usage } : {}),
    ...(m.systemCard ? { systemCard: m.systemCard } : {}),
    ...(m.handoff ? { handoff: m.handoff } : {}),
    ...(m.generatedFiles && m.generatedFiles.length > 0 ? { generatedFiles: m.generatedFiles } : {}),
    ...(m.agentTasks && m.agentTasks.length > 0 ? { agentTasks: m.agentTasks } : {}),
    ...(m.inlinePlanTodos && m.inlinePlanTodos.length > 0 ? { inlinePlanTodos: m.inlinePlanTodos } : {}),
    ...(m.errorRecord ? { errorRecord: m.errorRecord } : {}),
    ...(m.mediaItems && m.mediaItems.length > 0 ? { mediaItems: m.mediaItems } : {}),
    ...(m.agentReferences && m.agentReferences.length > 0 ? { agentReferences: m.agentReferences } : {}),
  };
}

export function hydrateSessionItem(row: StoredSessionRow, ext: SessionExtendedMeta): SoloSessionItem {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    engine: toSafeEngine(row.engine),
    model: row.model,
    permissionMode: toSafePermissionMode(row.permission_mode),
    pinned: Boolean(ext.pinned),
    archived: Boolean(ext.archived),
    serverSessionId: ext.serverSessionId,
    resumeId: ext.resumeId,
    worktreeBranch: ext.worktreeBranch,
    worktreePath: ext.worktreePath,
    effort: ext.effort,
    fastMode: ext.fastMode,
    ...(ext.planModeEnabled ? { planModeEnabled: true } : {}),
    goal: ext.goal,
    ...(ext.forkOrigin ? { forkOrigin: ext.forkOrigin } : {}),
    ...(ext.pendingBranch ? { pendingBranch: ext.pendingBranch } : {}),
    ...(ext.sideChat ? { sideChat: ext.sideChat } : {}),
    ...(ext.purpose ? { purpose: ext.purpose } : {}),
    ...(ext.ranWith ? { ranWith: ext.ranWith } : {}),
    ...(ext.rebuild ? { rebuild: true } : {}),
    ...(ext.openTurnAt ? { openTurnAt: ext.openTurnAt } : {}),
    ...(ext.summary ? { summary: ext.summary } : {}),
    updatedAt: row.updated_at,
  };
}

export function hydrateMessageItem(m: StoredMessageRow, mExt: MessageExtendedMeta | undefined): SoloMessage {
  return {
    id: m.id,
    sessionId: m.session_id,
    role: m.role === "user" ? "user" : "assistant",
    content: m.content,
    ...(mExt?.remoteUuid ? { remoteUuid: mExt.remoteUuid } : {}),
    ...(mExt?.userPromptText !== undefined ? { userPromptText: mExt.userPromptText } : {}),
    ...(mExt?.attachedFiles && mExt.attachedFiles.length > 0 ? { attachedFiles: mExt.attachedFiles } : {}),
    ...(mExt?.quotesEncoded ? { quotesEncoded: true } : {}),
    ...(mExt?.goalObjective ? { goalObjective: mExt.goalObjective } : {}),
    thinking: mExt?.thinking,
    toolCalls: mExt?.toolCalls,
    ...(mExt?.steps ? { steps: mExt.steps } : {}),
    ...(mExt?.usage ? { usage: mExt.usage } : {}),
    ...(mExt?.systemCard ? { systemCard: mExt.systemCard } : {}),
    ...(mExt?.handoff ? { handoff: mExt.handoff } : {}),
    ...(mExt?.generatedFiles ? { generatedFiles: mExt.generatedFiles } : {}),
    ...(mExt?.agentTasks ? { agentTasks: settleStoredTasks(mExt.agentTasks) } : {}),
    ...(mExt?.inlinePlanTodos ? { inlinePlanTodos: mExt.inlinePlanTodos } : {}),
    ...(mExt?.errorRecord ? { errorRecord: mExt.errorRecord } : {}),
    ...(mExt?.mediaItems ? { mediaItems: mExt.mediaItems } : {}),
    ...(mExt?.agentReferences ? { agentReferences: mExt.agentReferences } : {}),
    createdAt: m.created_at,
    completedAt: mExt?.completedAt,
    streaming: false,
  };
}

/** Persist a single workspace row to NativeStore SQLite scoped by account owner. */
export function persistWorkspaceRow(
  store: BeatriceStore | null,
  ws: SoloWorkspaceItem,
  owner = "",
): void {
  if (!store) return;
  try {
    store.upsertWorkspaceJson(
      JSON.stringify({
        owner,
        id: ws.id,
        name: ws.name,
        kind: ws.kind,
        root_uri: ws.rootUri,
        updated_at: ws.updatedAt,
      }),
    );
  } catch (err) {
    reportSilentError("persistence.persistWorkspaceRow", err);
  }
}

/** Persist a batch of workspaces in a single SQLite transaction when supported. */
export function persistWorkspacesBatch(
  store: BeatriceStore | null,
  wsList: readonly SoloWorkspaceItem[],
  owner = "",
): void {
  if (!store || wsList.length === 0) return;
  const batchStore = store as BatchCapableStore;
  if (typeof batchStore.upsertWorkspacesBatchJson === "function") {
    try {
      batchStore.upsertWorkspacesBatchJson(
        JSON.stringify(
          wsList.map((ws) => ({
            owner,
            id: ws.id,
            name: ws.name,
            kind: ws.kind,
            root_uri: ws.rootUri,
            updated_at: ws.updatedAt,
          })),
        ),
      );
      return;
    } catch (err) {
      reportSilentError("persistence.persistWorkspacesBatch", err);
      // Fall back to per-row writes
    }
  }
  for (const ws of wsList) {
    persistWorkspaceRow(store, ws, owner);
  }
}

/** Read multiple preference keys from NativeStore in a single lock & FFI crossing when supported. */
export function loadPreferencesBatch(
  store: BeatriceStore | null,
  keys: readonly string[],
): Record<string, string> {
  if (!store || keys.length === 0) return {};
  const batchStore = store as BatchCapableStore;
  if (typeof batchStore.getPreferencesBatchJson === "function") {
    try {
      const raw = batchStore.getPreferencesBatchJson(JSON.stringify(keys));
      const parsed = parseJsonSafe<Record<string, string>>(raw, {});
      if (parsed && typeof parsed === "object") return parsed;
    } catch (err) {
      reportSilentError("persistence.loadPreferencesBatch", err);
      // Fall back to per-key reads
    }
  }
  const out: Record<string, string> = {};
  for (const key of keys) {
    try {
      const val = store.getPreference(key);
      if (val !== undefined && val !== null) out[key] = val;
    } catch (err) {
      reportSilentError(`persistence.getPreference.${key}`, err);
    }
  }
  return out;
}

/**
 * Hydrate cached Solo workspaces from NativeStore SQLite for `owner` so cold startup
 * can paint workspaces and local sessions immediately without waiting for remote RPCs.
 */
export function hydratePersistedWorkspaces(
  owner: string,
  store: BeatriceStore | null,
): SoloWorkspaceItem[] {
  if (!store) return [];
  try {
    const raw =
      typeof store.listWorkspacesForOwnerJson === "function"
        ? store.listWorkspacesForOwnerJson(owner)
        : store.listWorkspacesJson();
    const rows = parseJsonSafe<StoredWorkspaceRow[]>(raw, []);
    if (!Array.isArray(rows)) return [];
    const seen = new Set<string>();
    const out: SoloWorkspaceItem[] = [];
    for (const r of rows) {
      if (!r || typeof r.id !== "string" || typeof r.root_uri !== "string") continue;
      if (r.owner && r.owner !== owner) continue;
      if (seen.has(r.root_uri)) continue;
      seen.add(r.root_uri);
      out.push({
        id: r.id,
        name: typeof r.name === "string" && r.name ? r.name : r.id,
        kind: r.kind === "ssh" || r.root_uri.startsWith("ssh://") ? "ssh" : "awb",
        rootUri: r.root_uri,
        updatedAt: typeof r.updated_at === "number" ? r.updated_at : Date.now(),
      });
    }
    return out;
  } catch (err) {
    // Corrupt persisted metadata JSON falls back to empty array.
    reportSilentError("persistence.hydratePersistedWorkspaces", err);
    return [];
  }
}

export const PERSISTED_UI_PREF_KEYS = [
  "themeId",
  "localThemes",
  "themeChoice",
  "wallpaperId",
  "wallpaperMode",
  "wallpaperVisibility",
  "wallpaperBlur",
  "locale",
  "leftSidebarCollapsed",
  "leftSidebarWidth",
  "leftSidebarRail",
  "sidebarCardMode",
  "sidebarMainListMode",
  "rightSidebarWidth",
  "rightSidebarTab",
  "rightSidebarDetached",
  "rightSidebarWindowLastOpen",
] as const;

export type PersistedUiPrefKey = (typeof PERSISTED_UI_PREF_KEYS)[number];

/** Read persisted UI preferences asynchronously from `Storage` when NativeStore has no value (Web reload). */
export async function hydrateMissingUiPreferences(
  hasNativeValue: (key: PersistedUiPrefKey) => boolean,
  applyPref: (key: PersistedUiPrefKey, value: string) => void,
): Promise<void> {
  await Promise.all(
    PERSISTED_UI_PREF_KEYS.map(async (key) => {
      if (hasNativeValue(key)) return;
      try {
        const val = await Storage.getItem(`beatrice.pref.${key}`);
        if (val !== null && val !== undefined && val !== "") {
          applyPref(key, val);
        }
      } catch (err) {
        reportSilentError(`persistence.hydrateUiPref.${key}`, err);
      }
    }),
  );
}
