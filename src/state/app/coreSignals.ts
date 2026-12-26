/**
 * [INPUT]:  Account lifecycle, timers, debounced SQLite persistence, auth refresh, and composer attachment upload scopes.
 * [OUTPUT]: Core account/lifecycle actions plus unified re-exports of `coreNativeStore`, `coreThemeWallpaperPrefs`,
 *           `coreShellSignals`, and `coreWorkspaceNavPrefs`.
 * [POS]:    `src/state/app/`. See `src/state/app/AGENTS.md`.
 */
import { Storage } from "nsh";
import { Mermaid } from "beatrice-native";
import { closeAllLiveAgents } from "../../agent/agentManager";
import { clearDisplayRefreshTimers, resetSpaceCatalogs, setSpaceCatalog } from "../../team/spaceCatalog";
import { ControlPlaneError, refreshAwbSession } from "../../transport/controlPlane";
import { DEMO_CAPABILITIES } from "../../transport/demoDefaults";
import { buildNodeFetchTarget, fetchQuotaStatus } from "../../transport/nodeClient";
import {
  forgetReachability,
  HEALTH_CHECK_TIMEOUT_MS,
  knockAgain,
  onServerReachable,
  serverFetch,
  withFetchTimeout,
} from "../../transport/reachability";
import { fetchSpaceCatalog } from "../../transport/teamClient";
import type { AwbSessionCredentials, AwbSignedOutReason, ComposerAttachment, ConnectionMode, SoloWorkspaceItem } from "../../transport/types";
import { forgetAttachmentPictures } from "../attachmentPreviews";
import { forgetUploads } from "../attachmentUploads";
import {
  authEpochVersion,
  bumpAuthEpoch,
  captureAccountOwnership,
  getAuthEpoch,
  isAccountOwnershipCurrent,
  isAuthEpochCurrent,
  registerAuthContextReader,
  type AccountOwnershipSnapshot,
} from "../authEpoch";
import { clearAllBrowserComments } from "../browserCommentStore";
import { resetChatBannersStore } from "../chatBannersStore";
import { deriveChatScrollOwnerKey, registerChatScrollOwnerGetter, resetAllChatScrollState } from "../chatScrollStore";
import { commandPaletteOpen, commandPaletteQuery } from "../commandPaletteStore";
import {
  appendAttachmentToSessionDraft,
  captureComposerDraftToken,
  isComposerDraftTokenCurrent,
  resetAllSessionComposerDrafts,
  type ComposerDraftToken,
} from "../composerDraftStore";
import { serializeAuthCredentialsForStorage } from "../authCredentialCipher";
import { reportSilentError, resetDiagnosticsAccountState } from "../diagnosticsStore";
import { resetFileEditorDraftStore } from "../fileEditorDraftStore";
import { resetFindInPageState } from "../findInPageStore";
import { resetAllGitCommitDrafts } from "../gitCommitDraftStore";
import { closeAllLightboxes } from "../lightboxStore";
import { resetM3AccountState } from "../m3Store";
import { closeMarkdownTableModal } from "../markdownTableModalStore";
import { messagesBySession, resetMessages } from "../messageStore";
import { resetModelPrefsState } from "../modelPrefsStore";
import { closeAwbSshBrowseDialog } from "../models/awbSshBrowseModel";
import { resetRightSidebarChromeState } from "../models/rightSidebarChromeModel";
import { isStorageErrorLikelyCredentialFailure, resetShellBannersTransientState } from "../models/shellBannersModel";
import { resetSidebarWindowState } from "../models/sidebarWindowModel";
import { resetTeamOnboardingState } from "../models/teamOnboardingModel";
import { activeSessionId, activeWorkspaceId } from "../openTask";
import { resetOrcaState } from "../orcaStore";
import { resetP2NodeState } from "../p2NodeStore";
import { accountNamespace, createDebouncedAccountPersister, setActivePersistenceOwner } from "../persistence";
import { resetProjectPrefsState } from "../projectPrefsStore";
import { resetPullRequests } from "../pullRequestStore";
import { resetRailPanelStore } from "../railPanelStore";
import { resetRichAnswerState } from "../richAnswerStore";
import { clearExtrasForRealMode } from "../rightSidebarExtrasStore";
import { resetSchedulerHostState } from "../schedulerHostStore";
import { resetSettingsP1State } from "../settingsP1Store";
import { resetWaveDState } from "../settingsWaveDStore";
import { resetSidebarSearchState } from "../sidebarSearchStore";
import { resetSoloInboxState } from "../soloInboxStore";
import { resetSoloInteractionState } from "../soloInteractionStore";
import { resetTaskTagsState } from "../taskTagsStore";
import { resetTeamChatWindowsState } from "../teamChatWindowStore";
import { resetTeamP1State } from "../teamP1Store";
import { resetTeamP2State, syncProfileOnOnlineAction } from "../teamP2Store";
import { resetTeamSpaceSettingsState } from "../teamSpaceSettingsStore";
import type { TeamSseDispatcher } from "../teamSseDispatcher";
import { nameAssignees, resetTeamDomainState } from "../teamStore";
import { resetTeamWaveCState } from "../teamWaveCStore";
import { clearAllWorkspaceTerminals } from "../terminalDockStore";
import { forgetToolImages } from "../toolImageStore";
import { inEveryWindow, inMain } from "../windowState";
import {
  STORAGE_CREDS_KEY,
  getNativeStore,
  isAuthInvalidationError,
  isNetworkUnreachableError,
} from "./coreNativeStore";
import {
  EMPTY_REVIEW_EVIDENCE,
  activeIssueId,
  activeSession,
  activeSpace,
  activeSpaceId,
  activeStreamingSessionIds,
  activeTeamNav,
  activeWorkspace,
  appMode,
  authBusy,
  authError,
  capabilitiesByEngine,
  collapsedWorkspaceIds,
  connectionMode,
  credentialStoreUnavailable,
  credentials,
  filesDirPath,
  filesEntries,
  filesLoadError,
  gitStatusFiles,
  isStreaming,
  issuesById,
  loginPassword,
  nodeConnectionState,
  offlineFallbackCreds,
  pendingApprovalSessionIds,
  quickChatOpen,
  quotaStatus,
  reviewEvidence,
  reviewLoading,
  reviewRepoState,
  selectedFileContent,
  selectedFileFetchingLarge,
  selectedFileLoadError,
  selectedFileLoading,
  selectedFilePath,
  selectedFileReadOnlyReason,
  sessions,
  settingsOpen,
  settingsScope,
  settingsSpaceId,
  sidebarSearchQuery,
  signedOutReason,
  spaces,
  sshHosts,
  streamingPhaseBySession,
  streamingStartedAtBySession,
  streamingTokenCount,
  teamError,
  teamInbox,
  webviewTitle,
  webviewUrl,
  webviewUrlDraft,
  workspaces,
} from "./coreShellSignals";
import { setActiveNavPersistenceOwner } from "./coreWorkspaceNavPrefs";

export * from "./coreNativeStore";
export * from "./coreThemeWallpaperPrefs";
export * from "./coreShellSignals";
export * from "./coreWorkspaceNavPrefs";

let stopTeamSse: (() => void) | null = null;

let sseDispatcher: TeamSseDispatcher | null = null;

let streamTimer: ReturnType<typeof setInterval> | null = null;
let nodeReconnectTimer: ReturnType<typeof setInterval> | null = null;
let feedbackSyncTimer: ReturnType<typeof setInterval> | null = null;

export function clearNodeReconnectTimer(): void {
  if (nodeReconnectTimer) {
    clearInterval(nodeReconnectTimer);
    nodeReconnectTimer = null;
  }
}

export function setFeedbackSyncTimer(timer: ReturnType<typeof setInterval>): void {
  if (feedbackSyncTimer) clearInterval(feedbackSyncTimer);
  feedbackSyncTimer = timer;
}

export function ensureOfflineAutoReconnectLoop(epoch: number): void {
  if (nodeReconnectTimer) return;
  nodeReconnectTimer = setInterval(() => {
    if (!isAuthEpochCurrent(epoch) || connectionMode() !== "real" || !credentials()) {
      clearNodeReconnectTimer();
      return;
    }
    if (nodeConnectionState() !== "offline") {
      clearNodeReconnectTimer();
      return;
    }
    void retryNodeConnection();
  }, 30_000);
}

const onlineRecoveryHooks = new Set<(creds: AwbSessionCredentials, epoch: number) => void>();

/** Registers a callback invoked whenever connectivity recovers from offline to online without circular imports. */
export function registerOnlineRecoveryHook(
  fn: (creds: AwbSessionCredentials, epoch: number) => void,
): void {
  onlineRecoveryHooks.add(fn);
}

function notifyOnlineRecovery(creds: AwbSessionCredentials, epoch: number): void {
  for (const hook of onlineRecoveryHooks) {
    try {
      hook(creds, epoch);
    } catch (err) {
      reportSilentError("auth.onlineRecoveryHook", err);
    }
  }
}

// A request that finds no way to the server shows it, the next answer takes it back. What else made the client go offline,
// such as projects that could not be read at the start, only `retryNodeConnection` settles.
onServerReachable((reachable, reason) => {
  const cur = credentials();
  if (connectionMode() !== "real" || !cur) return;
  if (!reachable) {
    nodeConnectionState.set("offline");
    ensureOfflineAutoReconnectLoop(getAuthEpoch());
  } else if (nodeConnectionState() === "offline") {
    clearNodeReconnectTimer();
    nodeConnectionState.set("connected");
    if (reason !== "reset") {
      notifyOnlineRecovery(cur, getAuthEpoch());
    }
  }
});

export function clearTimers(): void {
  if (streamTimer) {
    clearInterval(streamTimer);
    streamTimer = null;
  }
  clearNodeReconnectTimer();
  if (feedbackSyncTimer) {
    clearInterval(feedbackSyncTimer);
    feedbackSyncTimer = null;
  }
  inEveryWindow(() => isStreaming.set(false));
  activeStreamingSessionIds.set({});
  streamingStartedAtBySession.set({});
  streamingPhaseBySession.set({});
  if (stopTeamSse) {
    stopTeamSse();
    stopTeamSse = null;
  }
  if (sseDispatcher) {
    sseDispatcher.dispose();
    sseDispatcher = null;
  }
  clearDisplayRefreshTimers();
  void closeAllLiveAgents();
}

export const realPersister = createDebouncedAccountPersister({
  getOwner: () => (connectionMode() === "real" && credentials() ? accountNamespace(credentials()!) : null),
  getStore: getNativeStore,
  getSessions: () => sessions(),
  getMessagesBySession: () => messagesBySession(),
  getWorkspaces: () => workspaces(),
  keepsChanges: true,
});

const accountResetHooks = new Set<() => void>();

/** Registers a reset callback invoked on every sign-out / account switch without circular imports. */
export function registerAccountResetHook(fn: () => void): void {
  accountResetHooks.add(fn);
}

registerChatScrollOwnerGetter(() => deriveChatScrollOwnerKey(connectionMode(), credentials()));

/** The windows of tasks close with it; the main one starts over. */
export const resetAccountScopedStores = (): void => inMain(forgetAccount);

function forgetAccount(): void {
  forgetReachability();
  forgetAttachmentPictures();
  forgetUploads();
  forgetToolImages();
  realPersister.cancel();
  setActivePersistenceOwner(null);
  setActiveNavPersistenceOwner(null);
  try {
    Mermaid.clearCache();
  } catch {
    // Headless or native module unavailable
  }
  const hookErrors: unknown[] = [];
  for (const hook of accountResetHooks) {
    try {
      hook();
    } catch (err) {
      // Never block sign-out cleanup if a single hook throws; log after diagnostics reset.
      hookErrors.push(err);
    }
  }
  resetDiagnosticsAccountState();
  for (const err of hookErrors) {
    reportSilentError("auth.accountResetHook", err);
  }
  resetAllSessionComposerDrafts();
  resetAllGitCommitDrafts();
  resetFileEditorDraftStore();
  resetAllChatScrollState();
  resetTeamChatWindowsState();
  resetFindInPageState();
  resetSpaceCatalogs();
  commandPaletteOpen.set(false);
  commandPaletteQuery.set("");
  resetSettingsP1State();
  resetOrcaState();
  resetProjectPrefsState();
  resetSoloInboxState();
  resetPullRequests();
  resetTaskTagsState();
  resetSchedulerHostState();
  resetM3AccountState();
  resetChatBannersStore();
  resetRichAnswerState();
  resetModelPrefsState();
  resetWaveDState();
  resetSoloInteractionState();
  resetTeamDomainState();
  resetTeamSpaceSettingsState();
  resetTeamOnboardingState();
  resetTeamWaveCState();
  resetTeamP1State();
  resetTeamP2State();
  resetP2NodeState();
  clearExtrasForRealMode();
  clearAllWorkspaceTerminals();
  clearAllBrowserComments();
  closeMarkdownTableModal();
  closeAllLightboxes();
  closeAwbSshBrowseDialog(true);
  resetRailPanelStore();
  resetSidebarWindowState();
  resetRightSidebarChromeState();
  resetShellBannersTransientState();
  quickChatOpen.set(false);
  settingsScope.set("app");
  settingsSpaceId.set(null);
  sidebarSearchQuery.set("");
  resetSidebarSearchState();
  collapsedWorkspaceIds.set({});
  pendingApprovalSessionIds.set(new Set());
  capabilitiesByEngine.set({
    "claude-code": DEMO_CAPABILITIES["claude-code"],
    codex: DEMO_CAPABILITIES.codex,
  });
  streamingTokenCount.set(0);
  streamingStartedAtBySession.set({});
  streamingPhaseBySession.set({});
  webviewUrl.set("about:blank");
  webviewUrlDraft.set("about:blank");
  webviewTitle.set("");
  sessions.set([]);
  activeSessionId.set("");
  resetMessages();
  workspaces.set([]);
  activeWorkspaceId.set("");
  sshHosts.set([]);
  quotaStatus.set(null);
  spaces.set([]);
  activeSpaceId.set("");
  activeTeamNav.set("inbox");
  appMode.set("solo");
  teamInbox.set([]);
  activeIssueId.set("");
  issuesById.set({});
  teamError.set(null);
  reviewEvidence.set({ ...EMPTY_REVIEW_EVIDENCE });
  reviewRepoState.set(null);
  reviewLoading.set(false);
  gitStatusFiles.set([]);
  filesDirPath.set("");
  filesEntries.set([]);
  filesLoadError.set(null);
  selectedFilePath.set("");
  selectedFileContent.set("");
  selectedFileLoading.set(false);
  selectedFileFetchingLarge.set(false);
  selectedFileLoadError.set(null);
  selectedFileReadOnlyReason.set(null);
}

export async function retryNodeConnection(): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) {
    clearNodeReconnectTimer();
    nodeConnectionState.set("connected");
    return;
  }
  const epoch = getAuthEpoch();
  nodeConnectionState.set("reconnecting");
  try {
    // B14.1: Probe `/health` + `/whoami` first so 401 auth expiry is distinguished from transient network outage.
    const healthTarget = buildNodeFetchTarget(creds.nodeUrl, "/health");
    const healthRes = await withFetchTimeout(HEALTH_CHECK_TIMEOUT_MS, (signal) =>
      serverFetch(healthTarget.url, {
        method: "GET",
        headers: { ...healthTarget.extraHeaders },
        ...(signal ? { signal } : {}),
      }),
    );
    if (!isAuthEpochCurrent(epoch)) return;
    if (!healthRes.ok && healthRes.status >= 500) {
      throw new Error(`Node health HTTP ${healthRes.status}`);
    }
    const whoamiTarget = buildNodeFetchTarget(creds.nodeUrl, "/whoami");
    const whoamiRes = await withFetchTimeout(HEALTH_CHECK_TIMEOUT_MS, (signal) =>
      serverFetch(whoamiTarget.url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${creds.nodeAccessToken}`,
          ...whoamiTarget.extraHeaders,
        },
        ...(signal ? { signal } : {}),
      }),
    );
    if (!isAuthEpochCurrent(epoch)) return;
    let activeCreds = creds;
    if (whoamiRes.status === 401) {
      activeCreds = await refreshCurrentCredentials(creds.nodeAccessToken);
      if (!isAuthEpochCurrent(epoch)) return;
    } else if (!whoamiRes.ok && whoamiRes.status !== 404) {
      throw new Error(`Node whoami HTTP ${whoamiRes.status}`);
    }
    // Both answered. That the allowance cannot be read has other reasons.
    const quota = await fetchQuotaStatus(activeCreds, refreshCurrentCredentials).catch((err) => {
      if (isAuthInvalidationError(err) || isNetworkUnreachableError(err)) throw err;
      reportSilentError("auth.retryQuota", err);
      return null;
    });
    if (!isAuthEpochCurrent(epoch)) return;
    if (quota) quotaStatus.set(quota);
    if (!(await knockAgain())) throw new Error("the server is still out of reach");
    if (!isAuthEpochCurrent(epoch)) return;
    clearNodeReconnectTimer();
    nodeConnectionState.set("connected");
    notifyOnlineRecovery(activeCreds, epoch);
    void syncProfileOnOnlineAction(activeCreds, accountNamespace(activeCreds), refreshCurrentCredentials);
  } catch (err) {
    if (!isAuthEpochCurrent(epoch)) return;
    if (isAuthInvalidationError(err)) {
      handleAuthExpired("expired");
      return;
    }
    nodeConnectionState.set("offline");
    ensureOfflineAutoReconnectLoop(epoch);
  }
}

export function syncRealPersistence(dirtySessionId?: string, immediate = false): void {
  if (connectionMode() !== "real") return;
  if (!credentials()) return;
  realPersister.schedule(dirtySessionId);
  if (immediate) {
    realPersister.flush();
  }
}


export { authEpochVersion, getAuthEpoch, bumpAuthEpoch, isAuthEpochCurrent };

/**
 * Ownership snapshot captured before any async attachment read/upload (file picker or paste).
 * Reuses `authEpoch` + `composerDraftStore` generation tokens so late completions never leak
 * into a different workspace, session, sent turn, or account.
 */
export interface ComposerAttachmentUploadScope {
  readonly mode: ConnectionMode;
  readonly creds: AwbSessionCredentials | null;
  readonly authEpoch: number;
  readonly authCap: AccountOwnershipSnapshot | null;
  readonly workspaceId: string;
  readonly workspaceRootUri: string;
  readonly workspaceKind: SoloWorkspaceItem["kind"];
  readonly sessionId: string;
  readonly draftToken: ComposerDraftToken;
}

/** Captures the active account, workspace, session, and draft-turn token before async upload. */
export function captureComposerAttachmentUploadScope(sessionId?: string): ComposerAttachmentUploadScope | null {
  const sess = sessionId === undefined ? activeSession() : sessions().find((s) => s.id === sessionId);
  const ws = sessionId === undefined ? activeWorkspace() : workspaces().find((w) => w.id === sess?.workspaceId);
  if (!ws || !sess || sess.workspaceId !== ws.id) return null;
  const mode = connectionMode();
  const creds = credentials();
  return {
    mode,
    creds,
    authEpoch: getAuthEpoch(),
    authCap: creds ? captureAccountOwnership(creds) : null,
    workspaceId: ws.id,
    workspaceRootUri: ws.rootUri,
    workspaceKind: ws.kind,
    sessionId: sess.id,
    draftToken: captureComposerDraftToken(sess.id),
  };
}

/**
 * Verifies an in-flight upload still owns a live, unsent target draft in the same account & workspace.
 * Returns `false` on account switch, sign-out, mode switch, draft send/clear, or session/workspace deletion.
 */
export function isComposerAttachmentUploadScopeValid(
  scope: ComposerAttachmentUploadScope,
): boolean {
  if (!isAuthEpochCurrent(scope.authEpoch)) return false;
  if (connectionMode() !== scope.mode) return false;
  if (scope.authCap) {
    if (!isAccountOwnershipCurrent(scope.authCap)) return false;
  } else if (credentials() !== null) {
    return false;
  }
  if (!isComposerDraftTokenCurrent(scope.draftToken)) return false;
  const wsStillExists = workspaces().some(
    (w) => w.id === scope.workspaceId && w.rootUri === scope.workspaceRootUri,
  );
  if (!wsStillExists) return false;
  const sessStillExists = sessions().some(
    (s) => s.id === scope.sessionId && s.workspaceId === scope.workspaceId,
  );
  return sessStillExists;
}

/** Adds it to the draft it was picked for, whichever task is open by now. `false`: that draft was sent, cleared or deleted. */
export function deliverComposerAttachmentForScope(scope: ComposerAttachmentUploadScope, attachment: ComposerAttachment): boolean {
  if (!isComposerAttachmentUploadScopeValid(scope)) return false;
  appendAttachmentToSessionDraft(scope.draftToken.key, attachment);
  return true;
}

registerAuthContextReader({
  getCredentials: () => credentials(),
  getConnectionMode: () => connectionMode(),
  getActiveSpaceId: () => activeSpaceId(),
  getSettingsSpaceId: () => inMain(settingsSpaceId),
  getSettingsOpen: () => inMain(settingsOpen),
});

export function handleAuthExpired(reason: AwbSignedOutReason): void {
  realPersister.flush();
  bumpAuthEpoch();
  clearTimers();
  resetAccountScopedStores();
  authBusy.set(false);
  loginPassword.set("");
  credentialStoreUnavailable.set(false);
  offlineFallbackCreds.set(null);
  credentials.set(null);
  signedOutReason.set(reason);
  void Storage.removeItem(STORAGE_CREDS_KEY).catch((err) => reportSilentError("auth.clearCreds", err));
}

export async function persistSessionCredentials(
  creds: AwbSessionCredentials,
  expectedEpoch: number,
  scopePrefix = "auth",
): Promise<boolean> {
  const encoded = serializeAuthCredentialsForStorage(creds);
  if (!encoded.ok) {
    if (isAuthEpochCurrent(expectedEpoch)) {
      credentialStoreUnavailable.set(true);
    }
    reportSilentError(`${scopePrefix}.encryptCreds`, encoded.error);
    return false;
  }
  if (!isAuthEpochCurrent(expectedEpoch)) return false;
  try {
    await Storage.setItem(STORAGE_CREDS_KEY, encoded.serializedJson);
    if (isAuthEpochCurrent(expectedEpoch)) {
      credentialStoreUnavailable.set(false);
    }
    return true;
  } catch (err) {
    if (isAuthEpochCurrent(expectedEpoch) && isStorageErrorLikelyCredentialFailure(err)) {
      credentialStoreUnavailable.set(true);
    }
    reportSilentError(`${scopePrefix}.saveCreds`, err);
    return false;
  }
}

export async function refreshCurrentCredentials(failedToken?: string): Promise<AwbSessionCredentials> {
  const epoch = getAuthEpoch();
  const cur = credentials();
  if (!cur || connectionMode() !== "real") {
    throw new ControlPlaneError("Not signed in", "not_signed_in", 401);
  }
  // If another concurrent 401 already rotated the token away from `failedToken`,
  // reuse the fresh live credentials instead of triggering a cascading second rotation.
  if (failedToken && cur.nodeAccessToken && cur.nodeAccessToken !== failedToken) {
    return cur;
  }
  const isSameLiveSession = (): boolean => {
    if (!isAuthEpochCurrent(epoch) || connectionMode() !== "real") return false;
    const live = credentials();
    return Boolean(
      live &&
        live.userId === cur.userId &&
        live.controlPlaneUrl === cur.controlPlaneUrl &&
        live.nodeUrl === cur.nodeUrl,
    );
  };
  const refreshed = await refreshAwbSession(
    cur,
    (next) => {
      if (!isSameLiveSession()) return;
      credentials.set(next);
      void persistSessionCredentials(next, epoch);
    },
    (reason) => {
      if (!isSameLiveSession()) return;
      handleAuthExpired(reason);
    },
  );
  if (!isSameLiveSession()) {
    throw new ControlPlaneError("Session changed during token refresh", "auth_session_changed", 401);
  }
  return refreshed;
}

const DICTIONARY_TRIES = 3;

export async function loadSpaceDictionary(creds: AwbSessionCredentials, spaceId: string, attempt = 1): Promise<void> {
  const epoch = getAuthEpoch();
  const { catalog, failed } = await fetchSpaceCatalog(creds, spaceId, refreshCurrentCredentials);
  if (!isAuthEpochCurrent(epoch)) return;
  setSpaceCatalog(spaceId, catalog);
  nameAssignees(spaceId);
  if (failed.length === 0) return;
  reportSilentError("team.spaceDictionary", failed[0]);
  // Without the names every author would be "someone". What the server refuses it will refuse again.
  const refused = failed.every((err) => Number((err as { status?: unknown } | null)?.status) >= 400 && Number((err as { status?: unknown }).status) < 500);
  if (refused || attempt >= DICTIONARY_TRIES) return;
  setTimeout(() => {
    const now = credentials();
    if (now && isAuthEpochCurrent(epoch) && activeSpaceId() === spaceId) void loadSpaceDictionary(now, spaceId, attempt + 1);
  }, attempt * 2_000);
}

export function resolveActiveSpaceId(): string {
  return activeSpaceId() || (connectionMode() === "demo" ? "space-eng" : "");
}

export function resolveTargetSpaceId(): string | null {
  return resolveActiveSpaceId() || null;
}

export function setStreamTimer(timer: ReturnType<typeof setInterval>): void {
  if (streamTimer) clearInterval(streamTimer);
  streamTimer = timer;
}

export function clearStreamTimer(): void {
  if (streamTimer) {
    clearInterval(streamTimer);
    streamTimer = null;
  }
}

export function setTeamSseRuntime(dispatcher: TeamSseDispatcher, stopFn: () => void): void {
  sseDispatcher = dispatcher;
  stopTeamSse = stopFn;
}

