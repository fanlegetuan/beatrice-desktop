/**
 * INPUT:  Active Real-mode `SoloSessionItem`, account credentials/authEpoch (`coreSignals.ts`),
 *         Execution Node RPCs (`session_get`, `transcript_list`, `transcript_read`), and pure parser/merge modules
 * OUTPUT: Reactive hydration signals (`hydratingSessionIds`, `hydrationStateBySession`),
 *         ownership-guarded hydration/retry/invalidation actions, UI visibility predicate, and re-exported pure helpers
 * POS:    Solo remote history recovery state machine (`src/state/app/`). Invoked by
 *         `workspaceActions.ts`, `authLifecycle.ts`, `AppRoot.tsx`, `soloTurnActions.ts`,
 *         `soloInteractiveActions.ts`, and `SoloWorkspace.tsx` (via `SoloHistoryStatusCard`).
 *
 * Invariants (H01–H04 / DIFF-001 + Maker-Checker H-1..H-4, M-1..M-3, L-1):
 * 1. Every async step verifies `(requestToken, authEpoch, accountNamespace, sessionExistence, bindingCompatibility)`.
 * 2. Only the owning request may mutate `messagesBySession`, trigger SQLite persistence, log
 *    diagnostics, set `hydrationStateBySession`, or clear its own `hydratingSessionIds` entry in `finally`.
 * 3. Identical in-flight reads for `(epoch, owner, sessionId, bindingKey)` deduplicate to one RPC.
 * 4. Empty list / unmatched path / empty content / metadata-only JSONL record explicit `empty` status
 *    without permanent poisoning (reopen or explicit Retry re-fetches; never auto-polls on render).
 * 5. Never adopts cross-engine `resume_id` from `session_get` (H-2), scopes SQLite message IDs by
 *    `sessionId` to prevent cross-session row theft (H-3), and strictly excludes `/subagents/` and
 *    parent directory path matching (H-4).
 * 6. Concurrent user writes during hydration and force reloads preserve chronological order without
 *    loss, overwrite, or duplication (M-1).
 */
import { signal } from "nsh";
import { getNodeSession } from "../../transport/nodeClient";
import {
  listServerTranscripts,
  readServerTranscriptDetailed,
  TranscriptIncompleteError,
  type TranscriptIncompleteReason,
} from "../../transport/nodeM3/skillsPluginsApi";
import type {
  AgentEngine,
  ConnectionMode,
  SoloSessionItem,
} from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { reportSilentError } from "../diagnosticsStore";
import { accountNamespace } from "../persistence";
import {
  connectionMode,
  credentials,
  getAuthEpoch,
  isAuthEpochCurrent,
  isClosedTask,
  messagesBySession,
  refreshCurrentCredentials,
  registerAccountResetHook,
  sessions,
  syncRealPersistence,
} from "./coreSignals";
import { mergeHydratedHistoryWithLiveMessages } from "./soloHistoryMerge";
import {
  matchTranscriptPathForSession,
  parseTranscriptJsonlToSoloMessages,
} from "./soloHistoryParser";

export {
  matchTranscriptPathForSession,
  parseTranscriptJsonlToSoloMessages,
} from "./soloHistoryParser";
export { mergeHydratedHistoryWithLiveMessages } from "./soloHistoryMerge";

export type RemoteHistoryStatus = "idle" | "loading" | "ready" | "empty" | "error";

export type RemoteHistoryEmptyReason =
  | "list-empty"
  | "not-found"
  | "empty-content"
  | "metadata-only";

export interface RemoteHistorySessionState {
  status: RemoteHistoryStatus;
  emptyReason?: RemoteHistoryEmptyReason;
  incompleteReason?: TranscriptIncompleteReason;
  errorMessage?: string;
  updatedAt: number;
  bindingKey: string;
}

interface SessionBindingSnapshot {
  workspaceId: string;
  engine: AgentEngine;
  serverSessionId: string;
  resumeId: string;
}

interface ActiveHydrationRequest {
  token: number;
  epoch: number;
  owner: string;
  sessionId: string;
  bindingKey: string;
  promise: Promise<boolean>;
}

export const hydratingSessionIds = signal<Record<string, boolean>>({});
export const hydrationStateBySession = signal<Record<string, RemoteHistorySessionState>>({});

let nextRequestToken = 0;
const activeRequestsBySession = new Map<string, ActiveHydrationRequest>();

function normalizeBindingId(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeServerEngine(raw: string | null | undefined): AgentEngine | null {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (clean === "codex") return "codex";
  if (clean === "claude" || clean === "claude-code") return "claude-code";
  return null;
}

function snapshotBinding(session: SoloSessionItem): SessionBindingSnapshot {
  return {
    workspaceId: session.workspaceId,
    engine: session.engine,
    serverSessionId: normalizeBindingId(session.serverSessionId),
    resumeId: normalizeBindingId(session.resumeId),
  };
}

export function computeSessionHistoryBindingKey(
  session: Pick<SoloSessionItem, "workspaceId" | "engine" | "serverSessionId" | "resumeId">,
): string {
  return [
    session.workspaceId,
    session.engine,
    normalizeBindingId(session.serverSessionId),
    normalizeBindingId(session.resumeId),
  ].join("|");
}

function hasCompatibleLiveBinding(
  live: SoloSessionItem,
  expected: SessionBindingSnapshot,
  resolvedResumeId: string | null,
): boolean {
  if (live.workspaceId !== expected.workspaceId) return false;
  if (live.engine !== expected.engine) return false;
  const liveServerId = normalizeBindingId(live.serverSessionId);
  const liveResumeId = normalizeBindingId(live.resumeId);
  if (expected.serverSessionId && liveServerId !== expected.serverSessionId) return false;
  if (expected.resumeId && liveResumeId !== expected.resumeId) return false;
  if (!expected.resumeId && resolvedResumeId && liveResumeId && liveResumeId !== resolvedResumeId) {
    return false;
  }
  return true;
}

function isNotFoundRpcError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; status?: unknown; message?: unknown };
  if (rec.code === "not_found" || rec.status === 404) return true;
  const msg = typeof rec.message === "string" ? rec.message.toLowerCase() : "";
  return msg.includes("not_found") || msg.includes("session not found") || msg.includes("(404)");
}

/**
 * Determines whether the Solo chat canvas should show the remote-history status panel
 * (`loading` / `empty` / `error`) instead of falling back to `NewChatHomeView` (DIFF-001 / H-1).
 *
 * Strictly requires an active hydration (`isHydrating`) or an explicit `"loading" | "empty" | "error"`
 * hydration state so `/clear`, message deletion, rewind-to-0, or engine switching on a 0-message
 * session can never trap the user in a stuck loading spinner with no Retry button.
 */
export function shouldShowRemoteHistoryPanel(params: {
  session: SoloSessionItem | null;
  messagesCount: number;
  hydrationState: RemoteHistorySessionState | undefined;
  isHydrating?: boolean;
  mode: ConnectionMode;
}): boolean {
  if (params.messagesCount > 0) return false;
  if (params.mode !== "real" || !params.session) return false;
  if (params.isHydrating) return true;
  const st = params.hydrationState?.status;
  return st === "loading" || st === "error" || st === "empty";
}

/** Invalidates any in-flight hydration and clears status for a deleted, cleared, or rebound session (H04 / H-1). */
export function invalidateSessionHistoryHydration(sessionId: string): void {
  activeRequestsBySession.delete(sessionId);
  hydratingSessionIds.update((prev) => {
    if (!(sessionId in prev)) return prev;
    const next = { ...prev };
    delete next[sessionId];
    return next;
  });
  hydrationStateBySession.update((prev) => {
    if (!(sessionId in prev)) return prev;
    const next = { ...prev };
    delete next[sessionId];
    return next;
  });
}

export function resetRemoteHistoryHydrationCache(): void {
  nextRequestToken += 1;
  activeRequestsBySession.clear();
  hydratingSessionIds.set({});
  hydrationStateBySession.set({});
}
registerAccountResetHook(resetRemoteHistoryHydrationCache);

function setHydrationStateIfEmptyOrForced(
  sessionId: string,
  nextState: RemoteHistorySessionState,
  allowWhenMessagesPresent = false,
): void {
  if (!allowWhenMessagesPresent && (messagesBySession()[sessionId]?.length ?? 0) > 0) {
    if (hydrationStateBySession()[sessionId]?.status === "loading" && nextState.status !== "loading") {
      hydrationStateBySession.update((prev) => ({
        ...prev,
        [sessionId]: { status: "ready", updatedAt: nextState.updatedAt, bindingKey: nextState.bindingKey },
      }));
    }
    return;
  }
  hydrationStateBySession.update((prev) => ({ ...prev, [sessionId]: nextState }));
}

/**
 * Hydrates a Real-mode Solo session's messages from the Execution Node transcript store when
 * local messages are empty (or on explicit `{ force: true }` reload) and the session carries
 * a remote binding (`resumeId` / `serverSessionId`).
 */
export function hydrateRemoteSoloSessionMessages(
  session: SoloSessionItem,
  opts?: { force?: boolean; maxBytes?: number; maxChunks?: number },
): Promise<boolean> {
  if (connectionMode() !== "real") return Promise.resolve(false);
  const initialCreds = credentials();
  if (!initialCreds) return Promise.resolve(false);

  // Refuse to start hydration for a session that is not in `sessions()` (prevents orphan loading state, L-1).
  const liveInitial = sessions().find((s) => s.id === session.id);
  if (!liveInitial) return Promise.resolve(false);

  const initialBinding = snapshotBinding(liveInitial);
  if (!initialBinding.resumeId && !initialBinding.serverSessionId) {
    return Promise.resolve(false);
  }
  // The node still holds the conversation from before the fork or rewind, with what was taken back.
  if (liveInitial.pendingBranch) return Promise.resolve(false);
  // What these were told is not what is shown there, and nothing is added to them any more.
  if (isClosedTask(liveInitial)) return Promise.resolve(false);

  const existingMsgs = messagesBySession()[liveInitial.id] ?? [];
  const bindingKey = computeSessionHistoryBindingKey(liveInitial);
  if (existingMsgs.length > 0 && !opts?.force) {
    if (hydrationStateBySession()[liveInitial.id]?.status !== "ready") {
      hydrationStateBySession.update((prev) => ({
        ...prev,
        [liveInitial.id]: { status: "ready", updatedAt: Date.now(), bindingKey },
      }));
    }
    return Promise.resolve(false);
  }

  const epoch = getAuthEpoch();
  const owner = accountNamespace(initialCreds);
  const sessionId = liveInitial.id;

  const existingReq = activeRequestsBySession.get(sessionId);
  if (
    existingReq &&
    existingReq.epoch === epoch &&
    existingReq.owner === owner &&
    existingReq.bindingKey === bindingKey
  ) {
    return existingReq.promise;
  }

  const token = ++nextRequestToken;
  let resolvedResumeId: string | null = initialBinding.resumeId || null;

  const entry: ActiveHydrationRequest = {
    token,
    epoch,
    owner,
    sessionId,
    bindingKey,
    promise: Promise.resolve(false),
  };
  // Register BEFORE launching the async body so synchronous pre-await ownership checks see `token`.
  activeRequestsBySession.set(sessionId, entry);

  const isOwnedRequest = (): boolean => {
    if (!isAuthEpochCurrent(epoch)) return false;
    if (connectionMode() !== "real") return false;
    const liveCreds = credentials();
    if (!liveCreds || accountNamespace(liveCreds) !== owner) return false;
    if (activeRequestsBySession.get(sessionId)?.token !== token) return false;
    const liveSess = sessions().find((s) => s.id === sessionId);
    if (!liveSess) return false;
    return hasCompatibleLiveBinding(liveSess, initialBinding, resolvedResumeId);
  };

  // Always pick up the freshest credentials for the SAME owner after any 401 refresh (L-1).
  const getOwnedCreds = () => {
    const live = credentials();
    return live && accountNamespace(live) === owner ? live : initialCreds;
  };

  const run = (async (): Promise<boolean> => {
    hydratingSessionIds.update((prev) => ({ ...prev, [sessionId]: true }));
    setHydrationStateIfEmptyOrForced(
      sessionId,
      { status: "loading", updatedAt: Date.now(), bindingKey },
      Boolean(opts?.force && existingMsgs.length === 0),
    );

    try {
      const targetEngine: AgentEngine = initialBinding.engine;
      if (!resolvedResumeId && initialBinding.serverSessionId) {
        try {
          const remoteSess = await getNodeSession(
            getOwnedCreds(),
            initialBinding.serverSessionId,
            refreshCurrentCredentials,
          );
          if (!isOwnedRequest()) return false;
          const remoteEngine = normalizeServerEngine(remoteSess.engine);
          // Never adopt a stale resume_id or transcript belonging to a DIFFERENT engine (H-2).
          if (remoteEngine && remoteEngine !== targetEngine) {
            setHydrationStateIfEmptyOrForced(sessionId, {
              status: "empty",
              emptyReason: "not-found",
              updatedAt: Date.now(),
              bindingKey,
            });
            return false;
          }
          const serverResume = normalizeBindingId(remoteSess.resume_id);
          if (serverResume) {
            resolvedResumeId = serverResume;
          }
        } catch (err) {
          if (!isOwnedRequest()) return false;
          // 404 means the server session row no longer exists; still attempt transcript lookup
          // rather than crashing. Transient 5xx/network errors propagate as retryable failure.
          if (!isNotFoundRpcError(err)) {
            throw err;
          }
        }
      }

      if (!isOwnedRequest()) return false;

      const files = await listServerTranscripts(
        getOwnedCreds(),
        targetEngine,
        refreshCurrentCredentials,
      );
      if (!isOwnedRequest()) return false;

      if (files.length === 0) {
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "empty",
          emptyReason: "list-empty",
          updatedAt: Date.now(),
          bindingKey,
        });
        return false;
      }

      const matchedPath = matchTranscriptPathForSession(files, {
        id: sessionId,
        serverSessionId: initialBinding.serverSessionId || null,
        resumeId: resolvedResumeId,
      });
      if (!matchedPath) {
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "empty",
          emptyReason: "not-found",
          updatedAt: Date.now(),
          bindingKey,
        });
        return false;
      }

      const readResult = await readServerTranscriptDetailed(
        getOwnedCreds(),
        targetEngine,
        matchedPath,
        refreshCurrentCredentials,
        {
          shouldContinue: isOwnedRequest,
          getLatestCreds: getOwnedCreds,
          ...(opts?.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
          ...(opts?.maxChunks !== undefined ? { maxChunks: opts.maxChunks } : {}),
        },
      );
      if (!isOwnedRequest()) return false;

      if (!readResult.complete) {
        if (readResult.incompleteReason === "aborted") {
          return false;
        }
        const incompleteErr = new TranscriptIncompleteError(readResult);
        reportSilentError("solo.hydrateRemoteHistory.incomplete", incompleteErr);
        // Never silently mark truncated/incomplete history as "ready" or persist it to SQLite.
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "error",
          incompleteReason: readResult.incompleteReason,
          errorMessage: incompleteErr.message.slice(0, 240),
          updatedAt: Date.now(),
          bindingKey,
        });
        return false;
      }

      const raw = readResult.content;
      if (!raw || !raw.trim()) {
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "empty",
          emptyReason: "empty-content",
          updatedAt: Date.now(),
          bindingKey,
        });
        return false;
      }

      const parsed = parseTranscriptJsonlToSoloMessages(raw, sessionId);
      if (parsed.length === 0) {
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "empty",
          emptyReason: "metadata-only",
          updatedAt: Date.now(),
          bindingKey,
        });
        return false;
      }

      // Final pre-commit ownership & binding verification (H03 / H04).
      if (!isOwnedRequest()) return false;

      const liveMsgs = messagesBySession()[sessionId] ?? [];
      const merged = mergeHydratedHistoryWithLiveMessages(parsed, liveMsgs);
      const changed =
        merged.length !== liveMsgs.length ||
        merged.some((m, idx) => m.id !== liveMsgs[idx]?.id);

      const lastTs = merged[merged.length - 1]?.createdAt ?? Date.now();
      const curSess = sessions().find((s) => s.id === sessionId);
      const needsSessionUpdate =
        Boolean(curSess?.ephemeralDraft) ||
        Boolean(resolvedResumeId && !normalizeBindingId(curSess?.resumeId)) ||
        (curSess !== undefined && lastTs > curSess.updatedAt);

      if (changed) {
        messagesBySession.set({ ...messagesBySession(), [sessionId]: merged });
      }
      if (needsSessionUpdate) {
        sessions.set(
          sessions().map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  ephemeralDraft: false,
                  ...(resolvedResumeId && !normalizeBindingId(s.resumeId) ? { resumeId: resolvedResumeId } : {}),
                  updatedAt: Math.max(s.updatedAt, lastTs),
                }
              : s,
          ),
        );
      }
      hydrationStateBySession.update((prev) => ({
        ...prev,
        [sessionId]: { status: "ready", updatedAt: Date.now(), bindingKey },
      }));
      if (changed || needsSessionUpdate) {
        syncRealPersistence(sessionId, true);
      }
      return true;
    } catch (err) {
      if (isOwnedRequest()) {
        reportSilentError("solo.hydrateRemoteHistory", err);
        const message = messageOf(err);
        setHydrationStateIfEmptyOrForced(sessionId, {
          status: "error",
          errorMessage: message.slice(0, 240),
          updatedAt: Date.now(),
          bindingKey,
        });
      }
      return false;
    } finally {
      // Strictly token-gated cleanup: stale/superseded requests MUST NEVER clear a newer request's
      // loading state or active registry entry (H03).
      if (activeRequestsBySession.get(sessionId)?.token === token) {
        activeRequestsBySession.delete(sessionId);
        if (isAuthEpochCurrent(epoch)) {
          hydratingSessionIds.update((prev) => {
            if (!(sessionId in prev)) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
        }
      }
    }
  })();

  entry.promise = run;
  return run;
}

/** Explicit user-initiated retry/reload of a Real-mode Solo session's remote transcript history. */
export function retryRemoteSoloSessionHistory(sessionId: string): Promise<boolean> {
  const target = sessions().find((s) => s.id === sessionId);
  if (!target) return Promise.resolve(false);
  return hydrateRemoteSoloSessionMessages(target, { force: true });
}
