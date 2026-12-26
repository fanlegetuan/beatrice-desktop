/**
 * [INPUT]:  Real-mode Solo sessions, messages, NativeStore SQLite handle, and Web Storage fallback.
 * [OUTPUT]: Per-account session/message persistence, debounced batch sync, and cold-restart hydration (plus re-exports from `persistenceCodec.ts`).
 * [POS]:    `src/state/`.
 */
import { platform, Storage } from "nsh";
import { settleStoredTasks } from "../agent/tasks/sessionTasks";
import { reportSilentError } from "./diagnosticsStore";
import type { BeatriceStore } from "beatrice-native";
import {
  loadedMessages,
  messageChanges,
  messageCount,
  noteSaved,
  savedOrder,
  shelveMessages,
  type MessageOutline,
  type SavedMessage,
} from "./messageStore";
import type { SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import {
  ACCT_META_PREF_PREFIX,
  ACCT_MSG_META_PREF_PREFIX,
  ACCT_STORAGE_PREFIX,
  PERSISTED_UI_PREF_KEYS,
  accountNamespace,
  buildMessageMeta,
  buildSessionMeta,
  getActivePersistenceOwner,
  hydrateMessageItem,
  hydrateMissingUiPreferences,
  hydratePersistedWorkspaces,
  hydrateSessionItem,
  hydrateSshWorkspaces,
  loadPreferencesBatch,
  parseJsonSafe,
  persistSshWorkspaces,
  persistWorkspaceRow,
  persistWorkspacesBatch,
  scopedStorageKey,
  serializeBoundedAccountBundle,
  setActivePersistenceOwner,
  type BatchCapableStore,
  type MessageExtendedMeta,
  type OwnerSnapshotPayload,
  type PersistedAccountBundle,
  type PersistedUiPrefKey,
  type SessionExtendedMeta,
  type StoredMessageRow,
  type StoredSessionRow,
} from "./persistenceCodec";

export {
  PERSISTED_UI_PREF_KEYS,
  accountNamespace,
  getActivePersistenceOwner,
  hydrateMissingUiPreferences,
  hydratePersistedWorkspaces,
  hydrateSshWorkspaces,
  loadPreferencesBatch,
  persistSshWorkspaces,
  persistWorkspaceRow,
  persistWorkspacesBatch,
  scopedStorageKey,
  setActivePersistenceOwner,
  type PersistedUiPrefKey,
};

/**
 * Persist Real-mode sessions & messages into NativeStore SQLite + Web Storage per account namespace.
 * When `BeatriceStore.saveSessionBatchJson` is available, each dirty session + its per-row metadata
 * and messages commits in ONE SQLite transaction without rebuilding full-account `acct.meta.*` blobs.
 */
export function persistRealAccountState(
  owner: string,
  store: BeatriceStore | null,
  sessionList: SoloSessionItem[],
  msgMap: Record<string, SoloMessage[]>,
  dirtySessionIds?: ReadonlySet<string> | null,
): void {
  const persistableSessions = sessionList.filter(
    (s) => !(s.ephemeralDraft && (msgMap[s.id]?.length ?? 0) === 0),
  );
  let nativePersistedOk = false;

  if (store) {
    const batchStore = store as BatchCapableStore;
    if (typeof batchStore.saveSessionBatchJson === "function") {
      let rowFailed = false;
      const targets = dirtySessionIds
        ? persistableSessions.filter((s) => dirtySessionIds.has(s.id))
        : persistableSessions;
      for (const s of targets) {
        const msgs = msgMap[s.id] ?? [];
        const sessionMeta = buildSessionMeta(owner, s, msgs.map((m) => m.id));
        const batchPayload = {
          session: {
            owner,
            id: s.id,
            workspace_id: s.workspaceId,
            title: s.title,
            engine: s.engine,
            model: s.model,
            permission_mode: s.permissionMode,
            updated_at: s.updatedAt,
            meta_json: JSON.stringify(sessionMeta),
          },
          messages: msgs.map((m, idx) => {
            const mMeta = buildMessageMeta(m);
            return {
              owner,
              id: m.id,
              session_id: m.sessionId,
              role: m.role,
              content: m.content,
              created_at: m.createdAt,
              meta_json: mMeta ? JSON.stringify(mMeta) : "{}",
              seq: idx + 1,
            };
          }),
          replace_messages: true,
        };
        try {
          batchStore.saveSessionBatchJson(JSON.stringify(batchPayload));
        } catch (err) {
          reportSilentError("persistence.saveSessionBatch", err);
          rowFailed = true;
        }
      }
      nativePersistedOk = !rowFailed;
    } else {
      // Legacy fallback for unit-test mock stores implementing only single-row APIs.
      const sessionMetaMap: Record<string, SessionExtendedMeta> = {};
      const msgMetaMap: Record<string, MessageExtendedMeta> = {};
      let rowFailed = false;
      const deleteOwnedSession = (sid: string) => {
        if (typeof store.deleteSessionForOwner === "function") {
          store.deleteSessionForOwner(owner, sid);
        } else if (typeof store.deleteSession === "function") {
          store.deleteSession(sid);
        }
      };
      for (const s of persistableSessions) {
        const msgs = msgMap[s.id] ?? [];
        sessionMetaMap[s.id] = buildSessionMeta(owner, s, msgs.map((m) => m.id));
        const isDirty = !dirtySessionIds || dirtySessionIds.has(s.id);
        if (isDirty) {
          try {
            deleteOwnedSession(s.id);
            store.upsertSessionJson(
              JSON.stringify({
                owner,
                id: s.id,
                workspace_id: s.workspaceId,
                title: s.title,
                engine: s.engine,
                model: s.model,
                permission_mode: s.permissionMode,
                updated_at: s.updatedAt,
              }),
            );
          } catch (err) {
            reportSilentError("persistence.upsertSession", err);
            rowFailed = true;
          }
        }
        for (const m of msgs) {
          const mMeta = buildMessageMeta(m);
          if (mMeta) {
            msgMetaMap[m.id] = mMeta;
          }
          if (isDirty) {
            try {
              store.appendMessageJson(
                JSON.stringify({
                  owner,
                  id: m.id,
                  session_id: m.sessionId,
                  role: m.role,
                  content: m.content,
                  created_at: m.createdAt,
                }),
              );
            } catch (err) {
              reportSilentError("persistence.appendMessage", err);
              rowFailed = true;
            }
          }
        }
      }
      try {
        store.setPreference(`${ACCT_META_PREF_PREFIX}${owner}`, JSON.stringify(sessionMetaMap));
        store.setPreference(`${ACCT_MSG_META_PREF_PREFIX}${owner}`, JSON.stringify(msgMetaMap));
        nativePersistedOk = !rowFailed;
      } catch (err) {
        reportSilentError("persistence.saveAccountMeta", err);
        nativePersistedOk = false;
      }
    }
  }

  // On native desktop where SQLite succeeded, avoid duplicating unbounded chat history into the
  // shared 5 MB Storage KV pool (preventing credential persistence quota starvation).
  if (platform.os !== "web" && nativePersistedOk) {
    if (persistableSessions.length === 0) {
      void Storage.removeItem(`${ACCT_STORAGE_PREFIX}${owner}`).catch((err) =>
        reportSilentError("state.persistence.clearFallback", err),
      );
    }
    return;
  }

  const sanitizedMsgs: Record<string, SoloMessage[]> = {};
  for (const s of persistableSessions) {
    sanitizedMsgs[s.id] = (msgMap[s.id] ?? []).map((m) => ({
      ...m,
      streaming: false,
    }));
  }
  const bundle: PersistedAccountBundle = {
    version: 1,
    owner,
    sessions: persistableSessions,
    messagesBySession: sanitizedMsgs,
  };
  void Storage.setItem(`${ACCT_STORAGE_PREFIX}${owner}`, serializeBoundedAccountBundle(bundle)).catch((err) =>
    reportSilentError("state.persistence#2", err),
  );
}

type ChangeStore = BeatriceStore;

/** Not in a browser, whose store forgets everything, nor with the simpler ones of tests. */
export const savesChanges = (store: BeatriceStore | null): store is ChangeStore =>
  platform.os !== "web" && typeof (store as BatchCapableStore | null)?.ownerOutlineAsync === "function";

/** Writes the conversations (all without `dirtySessionIds`) with what is new of their messages, each in one step; answers which could not be written. */
export function saveChanges(
  owner: string,
  store: ChangeStore,
  sessionList: readonly SoloSessionItem[],
  dirtySessionIds: ReadonlySet<string> | null,
): string[] {
  const failed: string[] = [];
  for (const s of sessionList) {
    if ((dirtySessionIds && !dirtySessionIds.has(s.id)) || (s.ephemeralDraft && messageCount(s.id) === 0)) continue;
    const changes = messageChanges(s.id);
    const now = changes && loadedMessages(s.id);
    try {
      store.saveSessionBatchJson(
        JSON.stringify({
          session: {
            owner,
            id: s.id,
            workspace_id: s.workspaceId,
            title: s.title,
            engine: s.engine,
            model: s.model,
            permission_mode: s.permissionMode,
            updated_at: s.updatedAt,
            meta_json: JSON.stringify(buildSessionMeta(owner, s, savedOrder(s.id))),
          },
          messages: (changes?.changed ?? []).map(({ message: m, seq }) => ({
            owner,
            id: m.id,
            session_id: s.id,
            role: m.role,
            content: m.content,
            created_at: m.createdAt,
            meta_json: JSON.stringify(buildMessageMeta(m) ?? {}),
            seq,
          })),
          replace_messages: changes?.replace ?? false,
          remove_ids: changes?.removed ?? [],
        }),
      );
      if (now) noteSaved(s.id, now);
    } catch (err) {
      reportSilentError("state.persistence.saveChanges", err);
      failed.push(s.id);
    }
  }
  return failed;
}

export interface DebouncedAccountPersisterDeps {
  getOwner: () => string | null;
  getStore: () => BeatriceStore | null;
  getSessions: () => SoloSessionItem[];
  getMessagesBySession: () => Record<string, SoloMessage[]>;
  getWorkspaces: () => SoloWorkspaceItem[];
  /** The messages are those of `messageStore.ts`, which knows what was saved: only what is new is written. */
  keepsChanges?: boolean;
}

export interface DebouncedAccountPersister {
  schedule: (dirtySessionId?: string) => void;
  flush: () => void;
  cancel: () => void;
  hasPending: () => boolean;
}

/**
 * Coalesces rapid Real-mode persistence requests over a short debounce window (default 250ms),
 * accumulating dirty session IDs so SQLite upserts stay incremental and Storage writes coalesce.
 * Automatically refuses to flush if the active account owner changed since scheduling.
 */
export function createDebouncedAccountPersister(
  deps: DebouncedAccountPersisterDeps,
  delayMs = 250,
): DebouncedAccountPersister {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingOwner: string | null = null;
  let dirtyAll = false;
  const dirtyIds = new Set<string>();

  const resetPending = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingOwner = null;
    dirtyAll = false;
    dirtyIds.clear();
  };

  const flush = () => {
    const targetOwner = pendingOwner;
    if (!targetOwner) {
      resetPending();
      return;
    }
    const snapshotDirtyAll = dirtyAll;
    const snapshotDirtyIds = new Set(dirtyIds);
    resetPending();

    const currentOwner = deps.getOwner();
    if (!currentOwner || currentOwner !== targetOwner) return;

    const store = deps.getStore();
    const dirty = snapshotDirtyAll ? null : snapshotDirtyIds;
    if (deps.keepsChanges && savesChanges(store)) {
      // Tried again with whatever is saved next, or when the app is closed.
      for (const id of saveChanges(targetOwner, store, deps.getSessions(), dirty)) dirtyIds.add(id);
      if (dirtyIds.size > 0) pendingOwner = targetOwner;
    } else {
      persistRealAccountState(targetOwner, store, deps.getSessions(), deps.getMessagesBySession(), dirty);
    }
    persistSshWorkspaces(targetOwner, deps.getWorkspaces());
  };

  const schedule = (dirtySessionId?: string) => {
    const owner = deps.getOwner();
    if (!owner) return;
    if (pendingOwner && pendingOwner !== owner) {
      resetPending();
    }
    pendingOwner = owner;
    if (dirtySessionId) {
      dirtyIds.add(dirtySessionId);
    } else {
      dirtyAll = true;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, delayMs);
  };

  return {
    schedule,
    flush,
    cancel: resetPending,
    hasPending: () => pendingOwner !== null,
  };
}

const fallbackPruneTail = new Map<string, Promise<void>>();

/** Prunes specific session IDs from the legacy Web/fallback Storage bundle without touching SQLite rows. */
function pruneSessionsFromStorageFallback(
  owner: string,
  removedIds: ReadonlySet<string>,
  remainingSessionsEmpty: boolean,
): void {
  const key = `${ACCT_STORAGE_PREFIX}${owner}`;
  if (!remainingSessionsEmpty && removedIds.size === 0) return;
  const ids = new Set(removedIds);
  const prev = fallbackPruneTail.get(key) ?? Promise.resolve();
  const next = prev
    .catch(() => {
      // Previous prune already reported its own error.
    })
    .then(async () => {
      if (remainingSessionsEmpty) {
        await Storage.removeItem(key);
        return;
      }
      const raw = await Storage.getItem(key);
      if (!raw) return;
      const bundle = parseJsonSafe<PersistedAccountBundle | null>(raw, null);
      if (!bundle || bundle.owner !== owner || !Array.isArray(bundle.sessions)) return;
      const nextSessions = bundle.sessions.filter((s) => !ids.has(s.id));
      if (nextSessions.length === 0) {
        await Storage.removeItem(key);
        return;
      }
      const nextMsgs: Record<string, SoloMessage[]> = {};
      for (const [sid, list] of Object.entries(bundle.messagesBySession ?? {})) {
        if (!ids.has(sid)) nextMsgs[sid] = list;
      }
      const updated = serializeBoundedAccountBundle({
        version: 1,
        owner,
        sessions: nextSessions,
        messagesBySession: nextMsgs,
      });
      await Storage.setItem(key, updated);
    })
    .catch((err) =>
      reportSilentError(
        remainingSessionsEmpty ? "state.persistence.clearFallback" : "state.persistence.pruneFallback",
        err,
      ),
    )
    .finally(() => {
      if (fallbackPruneTail.get(key) === next) {
        fallbackPruneTail.delete(key);
      }
    });
  fallbackPruneTail.set(key, next);
}

/** Delete a session from NativeStore SQLite without rewriting all remaining sessions when per-row meta is active. */
export function deletePersistedRealSession(
  owner: string,
  store: BeatriceStore | null,
  sessionId: string,
  remainingSessions: SoloSessionItem[],
  remainingMessages: Record<string, SoloMessage[]>,
): void {
  let deletedNative = false;
  try {
    if (typeof store?.deleteSessionForOwner === "function") {
      store.deleteSessionForOwner(owner, sessionId);
      deletedNative = true;
    } else if (typeof store?.deleteSession === "function") {
      store.deleteSession(sessionId);
      deletedNative = true;
    }
  } catch (err) {
    reportSilentError("persistence.deleteSession", err);
  }
  // Nothing else has changed; what is not in memory must not be written to SQLite,
  // but legacy Storage fallback still needs pruning so deleted sessions never resurrect.
  if (savesChanges(store)) {
    pruneSessionsFromStorageFallback(owner, new Set([sessionId]), remainingSessions.length === 0);
    return;
  }
  const batchStore = store as BatchCapableStore | null;
  if (
    deletedNative &&
    platform.os !== "web" &&
    typeof batchStore?.saveSessionBatchJson === "function"
  ) {
    // Per-row meta_json stores no shared acct.meta blob to rebuild; prune Storage fallback cleanly.
    pruneSessionsFromStorageFallback(owner, new Set([sessionId]), remainingSessions.length === 0);
    return;
  }
  persistRealAccountState(owner, store, remainingSessions, remainingMessages);
}

/** Removes only the workspace row from SQLite while keeping archived sessions/messages intact (SSH removal). */
export function deletePersistedWorkspaceRow(
  owner: string,
  store: BeatriceStore | null,
  workspaceId: string,
): void {
  const batchStore = store as BatchCapableStore | null;
  if (typeof batchStore?.deleteWorkspaceRowForOwner !== "function") return;
  try {
    batchStore.deleteWorkspaceRowForOwner(owner, workspaceId);
  } catch (err) {
    reportSilentError("persistence.deleteWorkspaceRow", err);
  }
}

/** Atomically removes a deleted workspace and all its sessions/messages from SQLite and Storage fallback. */
export function deletePersistedWorkspace(
  owner: string,
  store: BeatriceStore | null,
  workspaceId: string,
  removedSessionIds: readonly string[],
  remainingSessions: SoloSessionItem[],
): void {
  const batchStore = store as BatchCapableStore | null;
  if (typeof batchStore?.deleteWorkspaceForOwner === "function") {
    try {
      batchStore.deleteWorkspaceForOwner(owner, workspaceId);
    } catch (err) {
      reportSilentError("persistence.deleteWorkspace", err);
    }
  } else if (store) {
    for (const sid of removedSessionIds) {
      try {
        if (typeof store.deleteSessionForOwner === "function") {
          store.deleteSessionForOwner(owner, sid);
        } else if (typeof store.deleteSession === "function") {
          store.deleteSession(sid);
        }
      } catch (err) {
        reportSilentError("persistence.deleteWorkspaceSession", err);
      }
    }
  }
  pruneSessionsFromStorageFallback(
    owner,
    new Set(removedSessionIds),
    remainingSessions.length === 0,
  );
}

interface OwnerOutlinePayload {
  sessions: StoredSessionRow[];
  outline: Array<{
    session_id: string;
    count: number;
    users: number;
    first_at: number | null;
    snippet: string;
    last_error: string | null;
  }>;
}

export interface HydratedAccount {
  sessions: SoloSessionItem[];
  messagesBySession: Record<string, SoloMessage[]>;
  /** Has the messages that were not read found when they are asked for. To be called with `messagesBySession` taken over. */
  shelve?: () => void;
}

/** The conversations of an account. Their messages stay in the database until somebody wants them (`messageStore.ts`). */
export async function hydrateAccount(
  owner: string,
  store: BeatriceStore | null,
  availableWorkspaces: SoloWorkspaceItem[],
): Promise<HydratedAccount | null> {
  if (!savesChanges(store)) return hydrateRealAccountState(owner, store, availableWorkspaces);
  let found: OwnerOutlinePayload;
  try {
    found = JSON.parse(await store.ownerOutlineAsync(owner)) as OwnerOutlinePayload;
  } catch (err) {
    reportSilentError("state.persistence.outline", err);
    return hydrateRealAccountState(owner, store, availableWorkspaces);
  }
  // Of an old version, which kept more elsewhere: read at once and saved anew.
  if (found.sessions.length === 0 || found.sessions.some((row) => !row.meta_json || row.meta_json === "{}")) {
    return hydrateRealAccountState(owner, store, availableWorkspaces);
  }
  const valid = new Set(availableWorkspaces.map((workspace) => workspace.id));
  const about = new Map(found.outline.map((one) => [one.session_id, one]));
  const outlines = new Map<string, MessageOutline>();
  const sessions: SoloSessionItem[] = [];
  const empty: Record<string, SoloMessage[]> = {};
  for (const row of found.sessions) {
    const ext = parseJsonSafe<SessionExtendedMeta | null>(row.meta_json, null);
    if (!ext || ext.owner !== owner) continue;
    if (!valid.has(row.workspace_id) && !ext.archived) continue;
    sessions.push(hydrateSessionItem(row, ext));
    const one = about.get(row.id);
    if (!one) {
      empty[row.id] = [];
      continue;
    }
    outlines.set(row.id, {
      count: one.count,
      users: one.users,
      firstAt: one.first_at,
      snippet: one.snippet,
      lastError: parseJsonSafe<SoloMessage["errorRecord"] | null>(one.last_error, null),
      ...(Array.isArray(ext.messageIds) ? { order: ext.messageIds } : {}),
    });
  }
  if (sessions.length === 0) return hydrateRealAccountState(owner, store, availableWorkspaces);
  return {
    sessions,
    messagesBySession: empty,
    shelve: () => shelveMessages(outlines, (sessionId, { order }) => readMessages(owner, store, sessionId, order)),
  };
}

function readMessages(
  owner: string,
  store: ChangeStore,
  sessionId: string,
  order: readonly string[] | undefined,
): { messages: SoloMessage[]; saved: SavedMessage[] } {
  const rows = JSON.parse(store.listMessagesWithMetaForOwnerJson(owner, sessionId)) as StoredMessageRow[];
  const saved = rows.map((row) => ({
    message: hydrateMessageItem(
      row,
      row.meta_json && row.meta_json !== "{}"
        ? parseJsonSafe<MessageExtendedMeta | undefined>(row.meta_json, undefined)
        : undefined,
    ),
    seq: row.seq ?? 0,
  }));
  if (!order) return { messages: saved.map(({ message }) => message), saved };
  const at = new Map(order.map((id, index) => [id, index]));
  const messages = saved
    .map(({ message }) => message)
    .filter(({ id }) => at.has(id))
    .sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return { messages, saved };
}

/** The conversations with `text` in a message; `null` when only those that were read can be searched. */
export async function sessionsContaining(
  store: BeatriceStore | null,
  text: string,
  inMeta = false,
): Promise<Set<string> | null> {
  const owner = getActivePersistenceOwner();
  if (!owner || !savesChanges(store)) return null;
  return new Set(JSON.parse(await store.sessionsContainingAsync(owner, text, inMeta)) as string[]);
}

/**
 * Hydrate persisted Real-mode sessions & messages for the active account namespace.
 * Reads NativeStore SQLite first (desktop, single-shot snapshot when supported), then falls back
 * to `Storage` (Web / wasm32) so both native and browser reloads preserve history without cross-account leakage.
 */
export async function hydrateRealAccountState(
  owner: string,
  store: BeatriceStore | null,
  availableWorkspaces: SoloWorkspaceItem[],
): Promise<{ sessions: SoloSessionItem[]; messagesBySession: Record<string, SoloMessage[]> } | null> {
  const validWsIds = new Set(availableWorkspaces.map((w) => w.id));

  // 1. Try NativeStore SQLite (desktop) scoped strictly to `owner`.
  if (store) {
    try {
      const batchStore = store as BatchCapableStore;
      if (typeof batchStore.hydrateOwnerSnapshotJson === "function") {
        const snapshot = parseJsonSafe<OwnerSnapshotPayload | null>(
          batchStore.hydrateOwnerSnapshotJson(owner),
          null,
        );
        const snapSessions = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
        const snapMsgsBySession = snapshot?.messages_by_session ?? {};

        // Check if any row lacks per-row meta_json (legacy pre-upgrade v2 DB) or if owner has 0 rows (v1->v2 fallback).
        const needsLegacyMeta =
          snapSessions.length === 0 ||
          snapSessions.some((r) => !r.meta_json || r.meta_json === "{}");

        let legacyMetaMap: Record<string, SessionExtendedMeta> = {};
        let legacyMsgMetaMap: Record<string, MessageExtendedMeta> = {};
        if (needsLegacyMeta) {
          const prefs = loadPreferencesBatch(store, [
            `${ACCT_META_PREF_PREFIX}${owner}`,
            `${ACCT_MSG_META_PREF_PREFIX}${owner}`,
          ]);
          legacyMetaMap = parseJsonSafe<Record<string, SessionExtendedMeta>>(
            prefs[`${ACCT_META_PREF_PREFIX}${owner}`],
            {},
          );
          legacyMsgMetaMap = parseJsonSafe<Record<string, MessageExtendedMeta>>(
            prefs[`${ACCT_MSG_META_PREF_PREFIX}${owner}`],
            {},
          );
        }

        let fromLegacyUnscoped = false;
        let rawSessions: StoredSessionRow[] = snapSessions;
        if (rawSessions.length === 0 && Object.keys(legacyMetaMap).length > 0) {
          const legacyRows = parseJsonSafe<StoredSessionRow[]>(store.listSessionsJson(), []);
          if (legacyRows.length > 0) {
            rawSessions = legacyRows;
            fromLegacyUnscoped = true;
          }
        }

        const hydratedSessions: SoloSessionItem[] = [];
        const hydratedMessages: Record<string, SoloMessage[]> = {};
        for (const row of rawSessions) {
          if (row.owner && row.owner !== owner) continue;
          const rowMeta =
            row.meta_json && row.meta_json !== "{}"
              ? parseJsonSafe<SessionExtendedMeta | null>(row.meta_json, null)
              : null;
          const ext = rowMeta ?? legacyMetaMap[row.id];
          if (!ext || ext.owner !== owner) continue;
          if (!validWsIds.has(row.workspace_id) && !ext.archived) continue;

          hydratedSessions.push(hydrateSessionItem(row, ext));
          const rawMsgs: StoredMessageRow[] = fromLegacyUnscoped
            ? parseJsonSafe<StoredMessageRow[]>(store.listMessagesJson(row.id), [])
            : snapMsgsBySession[row.id] ?? [];
          const idOrder = Array.isArray(ext.messageIds)
            ? new Map(ext.messageIds.map((id, idx) => [id, idx]))
            : null;
          const filteredMsgs = idOrder
            ? rawMsgs
                .filter((m) => idOrder.has(m.id))
                .sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0))
            : rawMsgs;
          hydratedMessages[row.id] = filteredMsgs.map((m) => {
            const mRowMeta =
              m.meta_json && m.meta_json !== "{}"
                ? parseJsonSafe<MessageExtendedMeta | undefined>(m.meta_json, undefined)
                : undefined;
            return hydrateMessageItem(m, mRowMeta ?? legacyMsgMetaMap[m.id]);
          });
        }
        if (hydratedSessions.length > 0) {
          return { sessions: hydratedSessions, messagesBySession: hydratedMessages };
        }
      } else {
        // Legacy fallback for mock stores in tests without hydrateOwnerSnapshotJson.
        const metaRaw = store.getPreference(`${ACCT_META_PREF_PREFIX}${owner}`);
        const metaMap = parseJsonSafe<Record<string, SessionExtendedMeta>>(metaRaw, {});
        const msgMetaRaw = store.getPreference(`${ACCT_MSG_META_PREF_PREFIX}${owner}`);
        const msgMetaMap = parseJsonSafe<Record<string, MessageExtendedMeta>>(msgMetaRaw, {});
        const hasOwnerApi =
          typeof store.listSessionsForOwnerJson === "function" &&
          typeof store.listMessagesForOwnerJson === "function";
        let fromLegacyUnscoped = false;
        let rawSessions = parseJsonSafe<StoredSessionRow[]>(
          hasOwnerApi ? store.listSessionsForOwnerJson(owner) : store.listSessionsJson(),
          [],
        );
        if (hasOwnerApi && rawSessions.length === 0 && Object.keys(metaMap).length > 0) {
          const legacyRows = parseJsonSafe<StoredSessionRow[]>(store.listSessionsJson(), []);
          if (legacyRows.length > 0) {
            rawSessions = legacyRows;
            fromLegacyUnscoped = true;
          }
        }

        const ownedRows = rawSessions.filter(
          (row) =>
            (!row.owner || row.owner === owner) &&
            metaMap[row.id]?.owner === owner &&
            (validWsIds.has(row.workspace_id) || Boolean(metaMap[row.id]?.archived)),
        );
        if (ownedRows.length > 0) {
          const hydratedSessions: SoloSessionItem[] = [];
          const hydratedMessages: Record<string, SoloMessage[]> = {};
          for (const row of ownedRows) {
            const ext = metaMap[row.id] ?? { owner };
            hydratedSessions.push(hydrateSessionItem(row, ext));
            const rawMsgs = parseJsonSafe<StoredMessageRow[]>(
              hasOwnerApi && !fromLegacyUnscoped
                ? store.listMessagesForOwnerJson(owner, row.id)
                : store.listMessagesJson(row.id),
              [],
            );
            const idOrder = Array.isArray(ext.messageIds)
              ? new Map(ext.messageIds.map((id, idx) => [id, idx]))
              : null;
            const filteredMsgs = idOrder
              ? rawMsgs
                  .filter((m) => idOrder.has(m.id))
                  .sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0))
              : rawMsgs;
            hydratedMessages[row.id] = filteredMsgs.map((m) =>
              hydrateMessageItem(m, msgMetaMap[m.id]),
            );
          }
          return { sessions: hydratedSessions, messagesBySession: hydratedMessages };
        }
      }
    } catch (err) {
      reportSilentError("persistence.hydrateNativeAccount", err);
      // Fall through to Storage bundle
    }
  }

  // 2. Fallback to Storage bundle (Web wasm32 reload persistence).
  try {
    const raw = await Storage.getItem(`${ACCT_STORAGE_PREFIX}${owner}`);
    if (!raw) return null;
    const bundle = parseJsonSafe<PersistedAccountBundle | null>(raw, null);
    if (!bundle || bundle.owner !== owner || !Array.isArray(bundle.sessions)) return null;
    const filtered = bundle.sessions.filter((s) => validWsIds.has(s.workspaceId) || Boolean(s.archived));
    if (filtered.length === 0) return null;
    const msgMap: Record<string, SoloMessage[]> = {};
    for (const s of filtered) {
      msgMap[s.id] = (bundle.messagesBySession[s.id] ?? []).map((m) => ({
        ...m,
        ...(m.agentTasks ? { agentTasks: settleStoredTasks(m.agentTasks) } : {}),
        streaming: false,
      }));
    }
    return { sessions: filtered, messagesBySession: msgMap };
  } catch (err) {
    reportSilentError("persistence.readAccountBundle", err);
    return null;
  }
}
