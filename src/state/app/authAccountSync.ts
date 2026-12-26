/**
 * [INPUT]:  Authenticated credentials and auth epoch from `authLifecycle.ts`.
 * [OUTPUT]: Local-first SQLite/Storage account hydration (`hydrateLocalAccountSnapshot`),
 *           Node workspace sync (`syncRemoteNodeWorkspaces`), and parallel Node + Team sync
 *           (`syncRemoteRealWorkspaceAndTeam`, `loadRealWorkspaceAndTeam`).
 * [POS]:    `src/state/app/`, extracted from `authLifecycle.ts`.
 */
import { isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import {
  fetchAgentCapabilities,
  fetchQuotaStatus,
  listNodeWorkspaces,
  listSshHosts,
} from "../../transport/nodeClient";
import type {
  AwbSessionCredentials,
  SoloSessionItem,
  SoloWorkspaceItem,
} from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { hydrateChatBannerPrefs } from "../chatBannersStore";
import { reportSilentError } from "../diagnosticsStore";
import {
  hydrateAutomationsForAccount,
  loadPersonalPrefsFromStorage,
  loadSavepointsAction,
  refreshM3RealState,
} from "../m3Store";
import { readAhead, resetMessages } from "../messageStore";
import { forgetExampleModels, retryModelCatalog, setModelCatalog } from "../modelCatalogStore";
import { hydrateModelPrefsForAccount } from "../modelPrefsStore";
import { hydrateOpenRightSidebarTabsForAccount } from "../models/rightSidebarChromeModel";
import { hydrateQuotaRetryFromServer } from "../models/settingsAdvancedBatchModel";
import { restoreDetachedSidebarWindowIfNeeded } from "../models/sidebarWindowModel";
import { hydrateOrcaForAccount } from "../orcaStore";
import {
  hydrateSessionTokenTotalsAction,
  refreshSubscriptionQuotasAction,
} from "../p2NodeStore";
import {
  accountNamespace,
  hydrateAccount,
  hydratePersistedWorkspaces,
  hydrateSshWorkspaces,
  persistWorkspacesBatch,
  setActivePersistenceOwner,
} from "../persistence";
import { hydrateProjectPrefsForAccount } from "../projectPrefsStore";
import { hydratePullRequestsForAccount } from "../pullRequestStore";
import { hydrateManualPinnedOrderForAccount } from "../railPanelStore";
import { hydrateRichAnswerState } from "../richAnswerStore";
import { clearExtrasForRealMode } from "../rightSidebarExtrasStore";
import { hydrateSchedulerHost } from "../schedulerHostStore";
import { startIdleArchiveSweepScheduler } from "../settingsAppearanceSoloModel";
import { hydrateSettingsP1ForAccount } from "../settingsP1Store";
import { loadWaveDPrefsFromStorage } from "../settingsWaveDStore";
import { hydrateSoloInboxForOwner } from "../soloInboxStore";
import { hydrateFollowUpBehaviorForAccount } from "../soloInteractionStore";
import { copyDatabaseOnce } from "../storageStore";
import { hydrateTaskTags } from "../taskTagsStore";
import { hydrateTeamDevicePrefsForAccount } from "../teamP1Store";
import {
  hydrateLocalProfileCacheForAccount,
  loadAndAckFeedbackUpdatesAction,
  syncProfileOnOnlineAction,
} from "../teamP2Store";
import { inMain } from "../windowState";
import {
  isTeamSseConnected,
  syncRemoteTeamSpace,
  type LocalAccountHydrationResult,
} from "./authTeamSseSync";
import {
  activeSession,
  activeSessionId,
  activeSpaceId,
  activeTeamNav,
  activeWorkspace,
  activeWorkspaceId,
  appMode,
  clearTimers,
  connectionMode,
  credentials,
  ensureOfflineAutoReconnectLoop,
  getAuthEpoch,
  getNativeStore,
  handleAuthExpired,
  isAuthEpochCurrent,
  isAuthInvalidationError,
  isListedSession,
  isNetworkUnreachableError,
  loadPersistedWorkspaceNavState,
  messagesBySession,
  nodeConnectionState,
  quotaStatus,
  refreshCurrentCredentials,
  registerAccountResetHook,
  registerOnlineRecoveryHook,
  resetAccountScopedStores,
  sessions,
  setFeedbackSyncTimer,
  spaces,
  sshHosts,
  teamError,
  workspaces,
} from "./coreSignals";
import { sweepIdleSoloSessionsAction } from "./soloIdleArchiveAction";
import { hydrateRemoteSoloSessionMessages } from "./soloSessionHistory";
import { navigateFilesDir, refreshReviewEvidence } from "./workspaceActions";

export type { LocalAccountHydrationResult };

let lastLocalHydration: { epoch: number; local: LocalAccountHydrationResult } | null = null;
let remoteSyncInFlightEpoch: number | null = null;
let remoteSyncDoneEpoch: number | null = null;

registerAccountResetHook(() => {
  lastLocalHydration = null;
  remoteSyncInFlightEpoch = null;
  remoteSyncDoneEpoch = null;
});

registerOnlineRecoveryHook((creds, epoch) => {
  if (remoteSyncInFlightEpoch === epoch) return;
  const needsSync =
    remoteSyncDoneEpoch !== epoch ||
    !isTeamSseConnected() ||
    spaces().length === 0;
  if (!needsSync) return;
  const cached = lastLocalHydration && lastLocalHydration.epoch === epoch ? lastLocalHydration.local : null;
  if (cached) {
    void syncRemoteRealWorkspaceAndTeam(creds, epoch, cached, { fromOnlineRecovery: true });
  } else {
    void loadRealWorkspaceAndTeam(creds, epoch, { fromOnlineRecovery: true });
  }
});

function createUniqueInitialSessionId(workspaceId: string): string {
  const randomUuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `sess-${workspaceId}-${randomUuid}`;
}

/** Tasks one is likely to go to next open without a wait. */
const WARM_TASKS = 6;

function warmMessages(list: readonly SoloSessionItem[], isStale: () => boolean): void {
  const ids = list
    .filter((session) => !session.archived && isListedSession(session))
    .slice(0, WARM_TASKS)
    .map(({ id }) => id);
  setTimeout(() => void readAhead(ids, () => !isStale()), 1_500);
}

/**
 * Purely local (SQLite + Storage) startup hydration — zero network requests.
 * Runs before `appBootstrapHydrated` flips to `true` so returning desktop sessions
 * leave SplashScreen immediately with cached workspaces, sessions, and nav state.
 */
export async function hydrateLocalAccountSnapshot(
  creds: AwbSessionCredentials,
  expectedEpoch?: number,
): Promise<LocalAccountHydrationResult | null> {
  const epoch = expectedEpoch ?? getAuthEpoch();
  const isStale = () => !isAuthEpochCurrent(epoch) || connectionMode() !== "real";
  if (isStale()) return null;

  clearTimers();
  resetAccountScopedStores();
  forgetExampleModels();
  restoreDetachedSidebarWindowIfNeeded(isDesktopWindowAvailable);
  const ownerNs = accountNamespace(creds);
  setActivePersistenceOwner(ownerNs);

  const [, savedSshList, savedNav] = await Promise.all([
    Promise.all([
      hydrateSettingsP1ForAccount(ownerNs),
      hydrateOrcaForAccount(ownerNs),
      hydrateProjectPrefsForAccount(ownerNs),
      hydrateSoloInboxForOwner(ownerNs),
      hydratePullRequestsForAccount(ownerNs),
      hydrateLocalProfileCacheForAccount(ownerNs),
      hydrateTaskTags(ownerNs),
      hydrateSchedulerHost(ownerNs),
      hydrateAutomationsForAccount(ownerNs),
      hydrateFollowUpBehaviorForAccount(ownerNs),
      hydrateTeamDevicePrefsForAccount(ownerNs),
      hydrateChatBannerPrefs(ownerNs),
      hydrateRichAnswerState(ownerNs),
      hydrateModelPrefsForAccount(ownerNs),
      hydrateManualPinnedOrderForAccount(ownerNs),
      hydrateOpenRightSidebarTabsForAccount(ownerNs),
      loadWaveDPrefsFromStorage(ownerNs),
    ]).catch((err) => reportSilentError("hydrate.accountPrefs", err)),
    hydrateSshWorkspaces(ownerNs).catch((err) => {
      reportSilentError("auth.hydrateSshWorkspaces", err);
      return [] as SoloWorkspaceItem[];
    }),
    loadPersistedWorkspaceNavState(ownerNs).catch((err) => {
      reportSilentError("auth.loadWorkspaceNav", err);
      return null;
    }),
  ]);
  if (isStale()) return null;

  loadPersonalPrefsFromStorage(ownerNs);

  // Hydrate cached SQLite workspaces + sessions immediately when available so Frame 1 is populated.
  const nativeStore = getNativeStore();
  const cachedWs = hydratePersistedWorkspaces(ownerNs, nativeStore);
  const seenUris = new Set(cachedWs.map((w) => w.rootUri));
  for (const sshWs of savedSshList) {
    if (!seenUris.has(sshWs.rootUri)) {
      seenUris.add(sshWs.rootUri);
      cachedWs.push(sshWs);
    }
  }
  let hydratedFromLocal = false;
  if (cachedWs.length > 0) {
    workspaces.set(cachedWs);
    const hydrated = await hydrateAccount(ownerNs, nativeStore, cachedWs);
    if (isStale()) return null;
    if (hydrated && hydrated.sessions.length > 0) {
      hydratedFromLocal = true;
      if (hydrated.shelve) {
        void copyDatabaseOnce().catch((err) => reportSilentError("hydrate.copyDatabase", err));
        warmMessages(hydrated.sessions, isStale);
      }
      sessions.set(hydrated.sessions);
      resetMessages(hydrated.messagesBySession);
      hydrated.shelve?.();
      const firstActive =
        hydrated.sessions.find((s) => !s.archived && isListedSession(s)) ?? hydrated.sessions[0];
      activeSessionId.set(firstActive.id);
      activeWorkspaceId.set(firstActive.workspaceId);
      sweepIdleSoloSessionsAction();
    } else {
      activeWorkspaceId.set(cachedWs[0].id);
    }
    clearExtrasForRealMode();
  }

  if (savedNav) {
    if (savedNav.activeSpaceId) {
      activeSpaceId.set(savedNav.activeSpaceId);
      const restoredNav =
        savedNav.lastTeamNavBySpace[savedNav.activeSpaceId] ?? savedNav.activeTeamNav ?? "inbox";
      activeTeamNav.set(restoredNav);
    } else if (savedNav.activeTeamNav) {
      activeTeamNav.set(savedNav.activeTeamNav);
    }
    appMode.set(savedNav.appMode === "team" ? "team" : "solo");
  }

  const result: LocalAccountHydrationResult = {
    ownerNs,
    savedSshList,
    savedNav,
    initialAppMode: appMode(),
    initialSpaceId: activeSpaceId(),
    initialTeamNav: activeTeamNav(),
    cachedWsIds: new Set(cachedWs.map((w) => w.id)),
    hydratedFromLocal,
  };
  lastLocalHydration = { epoch, local: result };
  return result;
}

async function syncRemoteNodeWorkspaces(
  creds: AwbSessionCredentials,
  epoch: number,
  local: LocalAccountHydrationResult,
  opts?: { fromOnlineRecovery?: boolean },
): Promise<void> {
  const isStale = () => !isAuthEpochCurrent(epoch) || connectionMode() !== "real";
  if (isStale()) return;

  const { ownerNs, savedSshList } = local;

  try {
    const [wsList, ccCap, cxCap, quota, hosts] = await Promise.all([
      listNodeWorkspaces(creds, refreshCurrentCredentials),
      fetchAgentCapabilities(creds, "claude-code", refreshCurrentCredentials).catch((err) => {
        reportSilentError("auth.fetchClaudeCapabilities", err);
        return null;
      }),
      fetchAgentCapabilities(creds, "codex", refreshCurrentCredentials).catch((err) => {
        reportSilentError("auth.fetchCodexCapabilities", err);
        return null;
      }),
      fetchQuotaStatus(creds, refreshCurrentCredentials).catch((err) => {
        reportSilentError("auth.fetchQuota", err);
        return null;
      }),
      listSshHosts(creds, refreshCurrentCredentials).catch((err) => {
        reportSilentError("auth.listSshHosts", err);
        return [];
      }),
    ]);
    if (isStale()) return;

    for (const [engine, capabilities] of [
      ["claude-code", ccCap],
      ["codex", cxCap],
    ] as const) {
      if (capabilities) setModelCatalog(engine, capabilities);
      else void retryModelCatalog(engine);
    }
    quotaStatus.set(quota);
    sshHosts.set(hosts);
    // Upstream SidebarQuotaEntry.tsx:71-83: eagerly refresh Claude + Codex subscription quota windows on login/startup
    void refreshSubscriptionQuotasAction("real", creds, false, refreshCurrentCredentials).catch((err) =>
      reportSilentError("hydrate.subscriptionQuotas", err),
    );

    const baseList: SoloWorkspaceItem[] = wsList.length
      ? [...wsList]
      : [
          {
            id: "default",
            name: "default",
            kind: "awb" as const,
            rootUri: "awb://default",
            updatedAt: Date.now(),
          },
        ];
    const seenUris = new Set(baseList.map((w) => w.rootUri));
    for (const sshWs of savedSshList) {
      if (!seenUris.has(sshWs.rootUri)) {
        seenUris.add(sshWs.rootUri);
        baseList.push(sshWs);
      }
    }
    // Preserve any workspace the user added while remote sync was in flight
    for (const existingWs of workspaces()) {
      if (existingWs.kind === "ssh" && !seenUris.has(existingWs.rootUri)) {
        seenUris.add(existingWs.rootUri);
        baseList.push(existingWs);
      }
    }
    const activeList = baseList;
    workspaces.set(activeList);
    const nativeStore = getNativeStore();
    persistWorkspacesBatch(nativeStore, activeList, ownerNs);

    const existingSessions = sessions();
    const hasNewWorkspace = activeList.some((w) => !local.cachedWsIds.has(w.id));
    const hydrated =
      existingSessions.length > 0 && local.hydratedFromLocal && !hasNewWorkspace
        ? null
        : await hydrateAccount(ownerNs, nativeStore, activeList);
    if (isStale()) return;

    // A task may have been opened in a window of its own meanwhile; what is open at first is so in the main one.
    inMain(() => {
      if (existingSessions.length > 0) {
        // Local hydration already populated sessions (or user already started interacting):
        // merge any SQLite sessions belonging to newly discovered remote workspaces without clobbering.
        if (hydrated && hydrated.sessions.length > 0) {
          const existingIds = new Set(existingSessions.map((s) => s.id));
          const missingSessions = hydrated.sessions.filter((s) => !existingIds.has(s.id));
          if (missingSessions.length > 0) {
            sessions.set([...existingSessions, ...missingSessions]);
            const nextMsgs = { ...messagesBySession() };
            for (const s of missingSessions) {
              const messages = hydrated.messagesBySession[s.id];
              if (messages && !nextMsgs[s.id]) nextMsgs[s.id] = messages;
            }
            messagesBySession.set(nextMsgs);
            hydrated.shelve?.();
          }
        }
        const curWsId = activeWorkspaceId();
        if (!activeList.some((w) => w.id === curWsId)) {
          activeWorkspaceId.set(activeList[0].id);
        }
        const curSess = activeSession();
        if (curSess) {
          void hydrateRemoteSoloSessionMessages(curSess);
        }
      } else if (hydrated && hydrated.sessions.length > 0) {
        sessions.set(hydrated.sessions);
        resetMessages(hydrated.messagesBySession);
        hydrated.shelve?.();
        const firstActive =
          hydrated.sessions.find((s) => !s.archived && isListedSession(s)) ?? hydrated.sessions[0];
        activeSessionId.set(firstActive.id);
        activeWorkspaceId.set(firstActive.workspaceId);
        sweepIdleSoloSessionsAction();
        void hydrateRemoteSoloSessionMessages(firstActive);
      } else {
        activeWorkspaceId.set(activeList[0].id);
        const defaultModel = ccCap?.defaultModel ?? "";
        const firstSess: SoloSessionItem = {
          id: createUniqueInitialSessionId(activeList[0].id),
          workspaceId: activeList[0].id,
          title: `${activeList[0].name} 会话`,
          engine: "claude-code",
          model: defaultModel,
          permissionMode: "default",
          pinned: false,
          updatedAt: Date.now(),
        };
        sessions.set([firstSess]);
        activeSessionId.set(firstSess.id);
        messagesBySession.set({ [firstSess.id]: [] });
      }
      startIdleArchiveSweepScheduler(() => {
        if (!isStale()) sweepIdleSoloSessionsAction();
      });
      clearExtrasForRealMode();
      nodeConnectionState.set("connected");
      const boundIds = sessions()
        .map((s) => s.serverSessionId)
        .filter((id): id is string => Boolean(id));
      if (boundIds.length > 0) {
        void hydrateSessionTokenTotalsAction("real", creds, boundIds, refreshCurrentCredentials);
      }

      const curWs = activeWorkspace() ?? activeList[0];
      const curSess = activeSession();
      void navigateFilesDir("");
      void refreshReviewEvidence();
      void refreshM3RealState(creds, curWs.rootUri, refreshCurrentCredentials);
      if (curSess) {
        void loadSavepointsAction(
          "real",
          creds,
          curWs.rootUri,
          curSess.serverSessionId || curSess.id,
          refreshCurrentCredentials,
        );
      }
    });
  } catch (err) {
    if (isStale()) return;
    if (isAuthInvalidationError(err)) {
      handleAuthExpired("expired");
      return;
    }
    // When triggered right after `retryNodeConnection()` already verified /health + /whoami + quota,
    // only a genuine network outage should flip `nodeConnectionState` back to offline; otherwise
    // a single failing RPC (e.g. 503 on workspace_list) would cause an offline/online flip-flop loop.
    if (!opts?.fromOnlineRecovery || isNetworkUnreachableError(err)) {
      nodeConnectionState.set("offline");
      ensureOfflineAutoReconnectLoop(epoch);
    } else {
      reportSilentError("auth.onlineRecoverySync", err);
    }
    teamError.set(messageOf(err));
  }
}

export async function syncRemoteRealWorkspaceAndTeam(
  creds: AwbSessionCredentials,
  epoch: number,
  local: LocalAccountHydrationResult,
  opts?: { fromOnlineRecovery?: boolean },
): Promise<void> {
  const isStale = () => !isAuthEpochCurrent(epoch) || connectionMode() !== "real";
  if (isStale()) return;

  remoteSyncInFlightEpoch = epoch;
  try {
    void hydrateQuotaRetryFromServer({
      mode: "real",
      creds,
      refreshToken: refreshCurrentCredentials,
      explicitOwner: local.ownerNs,
    });

    // B14.2: Sync profile (flushes offline pending edits & self-heals `avatar_missing`).
    void syncProfileOnOnlineAction(creds, local.ownerNs, refreshCurrentCredentials).catch((err) =>
      reportSilentError("profile.syncOnline", err),
    );

    // B14.3: Initial feedback-updates fetch; fallback 30-min poll skips when SSE is live
    // (since `feedback_updates:changed` is delivered over SSE).
    void loadAndAckFeedbackUpdatesAction("real", creds, undefined, refreshCurrentCredentials).catch((err) =>
      reportSilentError("feedback.initialSync", err),
    );
    setFeedbackSyncTimer(
      setInterval(() => {
        if (isStale() || isTeamSseConnected()) return;
        const cur = credentials();
        if (!cur) return;
        void loadAndAckFeedbackUpdatesAction("real", cur, undefined, refreshCurrentCredentials).catch((err) =>
          reportSilentError("feedback.periodicSync", err),
        );
      }, 30 * 60_000),
    );

    // Node RPCs (`nodeUrl`) and Control Plane Team APIs (`controlPlaneUrl`) are independent — run in parallel.
    await Promise.all([
      syncRemoteNodeWorkspaces(creds, epoch, local, opts),
      syncRemoteTeamSpace(creds, epoch, local),
    ]);
    if (!isStale() && nodeConnectionState() === "connected") {
      remoteSyncDoneEpoch = epoch;
    }
  } finally {
    if (remoteSyncInFlightEpoch === epoch) {
      remoteSyncInFlightEpoch = null;
    }
  }
}

export async function loadRealWorkspaceAndTeam(
  creds: AwbSessionCredentials,
  expectedEpoch?: number,
  opts?: { fromOnlineRecovery?: boolean },
): Promise<void> {
  const epoch = expectedEpoch ?? getAuthEpoch();
  const local = await hydrateLocalAccountSnapshot(creds, epoch);
  if (!local) return;
  await syncRemoteRealWorkspaceAndTeam(creds, epoch, local, opts);
}
