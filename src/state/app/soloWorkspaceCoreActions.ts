/**
 * [INPUT]:  UI & lifecycle triggers for Solo workspace/session navigation, CRUD, bulk archival, and attachment uploads.
 * [OUTPUT]: Core Solo workspace & session mutations plus re-exports from `soloSettingsGoalActions.ts` for `workspaceActions.ts`.
 * [POS]:    `src/state/app/`.
 */
import { Window } from "nsh/desktop";
import { MAIN_WINDOW } from "../frontWindow";
import { isTaskOpen, whereTaskIsOpen } from "../openTask";
import { beginTask, registerSplitTaskSelector, showTask } from "../splitView";
import { inEveryWindow, inMain, stay } from "../windowState";
import { closeLiveAgent } from "../../agent/agentManager";
import { clearSessionUnreadDone, manualPinnedOrder, sortPinnedByManualOrder } from "../railPanelStore";
import { isAwbWorkspaceDeletable } from "../models/composerPalettesModel";
import { isChinese, tr, zhText } from "../../i18n";
import { buildSshProjectWorkingDir, parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import { captureAccountOwnership, getAuthEpoch, isAccountOwnershipCurrent, isAuthEpochCurrent } from "../authEpoch";
import { stopAllMediaPlayback } from "../lightboxStore";
import { deleteChatScrollSnapshotsByTarget } from "../chatScrollStore";
import { endOrcaTeam, hasRunningOrcaWorkerForLead } from "../orcaStore";
import { removeProjectPrefs } from "../projectPrefsStore";
import {
  compareSidebarSearchEntries,
  currentSidebarSearchFilters,
  evaluateSidebarSearchSession,
  sidebarSearchProjectSelection,
  sidebarSearchSortBy,
} from "../sidebarSearchStore";
import { addSshProjectRpc, removeSshProjectRpc } from "../../transport/nodeP2Client";
import { createNodeWorkspace, deleteNodeWorkspace } from "../../transport/nodeClient";
import { recordClientLog } from "../diagnosticsStore";
import { clearGitCommitDraftForWorkspace, recordGitWorkspaceVisit } from "../gitCommitDraftStore";
import { pickLocalFiles, loadSavepointsAction, showArchivedSessions, soloView } from "../m3Store";
import {
  accountNamespace,
  deletePersistedRealSession,
  deletePersistedWorkspace,
  deletePersistedWorkspaceRow,
  persistSshWorkspaces,
} from "../persistence";
import { setSessionFavoriteAnchor } from "../modelPrefsStore";
import { requestComposerEditorFocus } from "../models/composerEditorBus";
import { clearSessionComposerDraft } from "../composerDraftStore";
import { resolveDefaultWorkspaceIdForNewSoloSession, soloDefaultProject } from "../settingsAppearanceSoloModel";
import { showToast } from "../../utils/toast";
import type { SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import {
  appMode,
  getNativeStore,
  credentials,
  connectionMode,
  settingsOpen,
  sidebarSearchQuery,
  collapsedWorkspaceIds,
  capabilitiesByEngine,
  workspaces,
  activeWorkspaceId,
  activeStreamingSessionIds,
  isStreaming,
  ensureRightSidebarVisible,
  isListedSession,
  listedSessions,
  sessions,
  sessionWorkdir,
  workFolder,
  activeSessionId,
  messagesBySession,
  activeWorkspace,
  activeSession,
  reviewEvidence,
  reviewRepoState,
  gitStatusFiles,
  syncRealPersistence,
  captureComposerAttachmentUploadScope,
  isComposerAttachmentUploadScopeValid,
  deliverComposerAttachmentForScope,
  refreshCurrentCredentials,
} from "./coreSignals";
import { hydrateRemoteSoloSessionMessages, invalidateSessionHistoryHydration } from "./soloSessionHistory";
import { setCredentialSwitchWait, setLiveSessionError } from "../chatBannersStore";
import { sideChatTabOf } from "../sideChatStore";
import { cleanupSoloInteractionForSession } from "../soloInteractionStore";
import {
  clearSelectedWorkspaceFile,
  emptyReviewEvidence,
  navigateFilesDir,
  refreshActiveWorktreeInfo,
  refreshReviewEvidence,
  workspaceWindowReads as reads,
} from "./soloSavepointFileActions";
import { forgetMessages, loadedMessages, messageCount } from "../messageStore";
import { fileToSend } from "./attachedPictures";

export * from "./soloSettingsGoalActions";

let soloSessionIdSeq = 0;

export function selectWorkspace(id: string): void {
  stopAllMediaPlayback();
  soloView.set("chat");
  recordGitWorkspaceVisit(id);
  collapsedWorkspaceIds.update((prev) => (prev[id] ? { ...prev, [id]: false } : prev));
  const matching = listedSessions().find(
    (s) => s.workspaceId === id && !s.archived && !(s.ephemeralDraft && messageCount(s.id) === 0),
  );
  if (matching) {
    showTask(matching.id);
    activeWorkspaceId.set(id);
    isStreaming.set(Boolean(activeStreamingSessionIds()[matching.id]));
    void hydrateRemoteSoloSessionMessages(matching);
  } else {
    createSoloSession(id);
  }
  clearSelectedWorkspaceFile();
  void navigateFilesDir("");
  void refreshReviewEvidence();
  void refreshActiveWorktreeInfo();
  const ws = workspaces().find((w) => w.id === id);
  const sess = activeSession();
  if (ws && sess) {
    void loadSavepointsAction(
      connectionMode(),
      credentials(),
      sessionWorkdir(sess, ws),
      sess.serverSessionId || sess.id,
      refreshCurrentCredentials,
    );
  }
}

/** After the session or workspace changed: shows the new folder's files and Git state, if it is another one. */
export function followWorkFolder(previousRootUri: string | undefined): boolean {
  if (workFolder()?.rootUri === previousRootUri) return false;
  clearSelectedWorkspaceFile();
  if (connectionMode() === "real") {
    reads().evidence += 1;
    reads().evidenceOf = "";
    reviewEvidence.set(emptyReviewEvidence());
    reviewRepoState.set(null);
    gitStatusFiles.set([]);
  }
  void navigateFilesDir("");
  void refreshReviewEvidence();
  void refreshActiveWorktreeInfo();
  return true;
}

export function selectSoloSession(sessionId: string): void {
  const target = sessions().find((s) => s.id === sessionId);
  if (!target) return;
  if (target.sideChat && !isListedSession(target)) {
    // A notification or link about a side chat leads to it, beside its task.
    selectSoloSession(target.sideChat.hostSessionId);
    ensureRightSidebarVisible(sideChatTabOf(target.id));
    return;
  }
  if (!isTaskOpen(target.id)) stopAllMediaPlayback();
  soloView.set("chat");
  clearSessionUnreadDone(target.id);
  // Start remote hydration BEFORE flipping activeSessionId so `hydratingSessionIds` / `"loading"`
  // are already set synchronously and SoloWorkspace never flashes NewChatHomeView on first open.
  void hydrateRemoteSoloSessionMessages(target);
  const prevFolder = workFolder()?.rootUri;
  const prevWorkspaceId = activeWorkspaceId();
  showTask(target.id);
  isStreaming.set(Boolean(activeStreamingSessionIds()[target.id]));
  if (target.workspaceId !== prevWorkspaceId) {
    recordGitWorkspaceVisit(target.workspaceId);
    activeWorkspaceId.set(target.workspaceId);
    collapsedWorkspaceIds.update((prev) =>
      prev[target.workspaceId] ? { ...prev, [target.workspaceId]: false } : prev,
    );
  }
  if (!followWorkFolder(prevFolder) && connectionMode() === "real" && reviewEvidence().disabledReason) {
    void refreshReviewEvidence();
  }
  const ws = workspaces().find((w) => w.id === target.workspaceId);
  if (ws) {
    void loadSavepointsAction(
      connectionMode(),
      credentials(),
      sessionWorkdir(target, ws),
      target.serverSessionId || target.id,
      refreshCurrentCredentials,
    );
  }
}

registerSplitTaskSelector(selectSoloSession);

/** For what only the main window has: the sidebar, the pages beside the conversation. */
export function showTaskInMain(sessionId: string): void {
  inMain(() => {
    appMode.set("solo");
    selectSoloSession(sessionId);
  });
  Window.get(MAIN_WINDOW)?.focus();
}

export function sessionsForWorkspace(workspaceId: string): SoloSessionItem[] {
  const rawQuery = sidebarSearchQuery();
  const isSearching = rawQuery.trim().length > 0;
  const base = listedSessions()
    .filter((s) => s.workspaceId === workspaceId)
    .filter((s) => !(s.ephemeralDraft && messageCount(s.id) === 0));

  if (isSearching) {
    const filters = currentSidebarSearchFilters();
    const sortBy = sidebarSearchSortBy();
    const nowMs = Date.now();
    const matched: Array<{
      session: SoloSessionItem;
      match: NonNullable<ReturnType<typeof evaluateSidebarSearchSession>>;
    }> = [];
    for (const s of base) {
      const m = evaluateSidebarSearchSession(s, loadedMessages(s.id), rawQuery, filters, nowMs);
      if (m) matched.push({ session: s, match: m });
    }
    return matched
      .sort((a, b) => compareSidebarSearchEntries(a, b, sortBy))
      .map((entry) => entry.session);
  }

  const includeArchived = showArchivedSessions();
  return base
    .filter((s) => includeArchived || !s.archived)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
}

export function pinnedSessionsList(): SoloSessionItem[] {
  const rawQuery = sidebarSearchQuery();
  const isSearching = rawQuery.trim().length > 0;
  const pinnedOnly = listedSessions().filter((s) => s.pinned);

  if (isSearching) {
    const filters = currentSidebarSearchFilters();
    const sortBy = sidebarSearchSortBy();
    const nowMs = Date.now();
    const matched: Array<{
      session: SoloSessionItem;
      match: NonNullable<ReturnType<typeof evaluateSidebarSearchSession>>;
    }> = [];
    for (const s of pinnedOnly) {
      const m = evaluateSidebarSearchSession(s, loadedMessages(s.id), rawQuery, filters, nowMs);
      if (m) matched.push({ session: s, match: m });
    }
    return matched
      .sort((a, b) => compareSidebarSearchEntries(a, b, sortBy))
      .map((entry) => entry.session);
  }

  const includeArchived = showArchivedSessions();
  const filtered = pinnedOnly.filter((s) => includeArchived || !s.archived);
  return sortPinnedByManualOrder(filtered, manualPinnedOrder());
}

export function createSoloSessionInWorkspace(workspaceId: string): void {
  createSoloSession(workspaceId);
}

export async function createWorkspace(name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) return;
  if (connectionMode() === "real") {
    const creds = credentials();
    if (!creds) return;
    const item = await stay(createNodeWorkspace(creds, clean, refreshCurrentCredentials));
    workspaces.set([item, ...workspaces().filter((w) => w.id !== item.id)]);
    selectWorkspace(item.id);
    return;
  }
  const item: SoloWorkspaceItem = {
    id: clean,
    name: clean,
    kind: "awb",
    rootUri: `awb://${clean}`,
    updatedAt: Date.now(),
  };
  workspaces.set([item, ...workspaces().filter((w) => w.id !== item.id)]);
  selectWorkspace(item.id);
}

export async function addSshProject(
  host: string,
  dir: string,
  opts?: { skipRemoteRpc?: boolean },
): Promise<void> {
  const cleanHost = host.trim();
  const cleanDir = dir.trim() || "/srv/workspace";
  if (!cleanHost) return;
  const creds = credentials();
  if (!opts?.skipRemoteRpc && connectionMode() === "real" && creds) {
    const authCap = captureAccountOwnership(creds);
    await stay(addSshProjectRpc(creds, cleanHost, cleanDir, refreshCurrentCredentials));
    if (!isAccountOwnershipCurrent(authCap)) return;
  }
  const rootUri = buildSshProjectWorkingDir(cleanHost, cleanDir);
  const existing = workspaces().find((w) => w.rootUri === rootUri);
  if (existing) {
    selectWorkspace(existing.id);
    return;
  }
  // Deterministic workspace ID per SSH rootUri so removing and re-adding the same SSH project re-attaches archived sessions.
  let hash = 2166136261;
  for (let i = 0; i < rootUri.length; i += 1) {
    hash ^= rootUri.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const id = `ssh-${cleanHost}-${(hash >>> 0).toString(36)}`;
  const item: SoloWorkspaceItem = {
    id,
    name: rootUri,
    kind: "ssh",
    rootUri,
    updatedAt: Date.now(),
  };
  workspaces.set([item, ...workspaces()]);
  selectWorkspace(item.id);
  syncRealPersistence();
}

export function createSoloSession(workspaceId?: string): void {
  stopAllMediaPlayback();
  soloView.set("chat");
  isStreaming.set(false);
  const preferredWsId =
    workspaceId === undefined
      ? resolveDefaultWorkspaceIdForNewSoloSession(workspaces(), soloDefaultProject())
      : null;
  const wsId = workspaceId ?? preferredWsId ?? activeWorkspace()?.id ?? "ws-beatrice";
  const prevFolder = workFolder()?.rootUri;
  activeWorkspaceId.set(wsId);
  collapsedWorkspaceIds.update((prev) => (prev[wsId] ? { ...prev, [wsId]: false } : prev));
  const existingDraft = listedSessions().find(
    (s) => s.workspaceId === wsId && s.ephemeralDraft && messageCount(s.id) === 0,
  );
  if (existingDraft) {
    const refreshed: SoloSessionItem = { ...existingDraft, updatedAt: Date.now() };
    sessions.set([refreshed, ...sessions().filter((s) => s.id !== existingDraft.id)]);
    beginTask(refreshed.id);
    if (!settingsOpen() && appMode() === "solo") {
      requestComposerEditorFocus();
    }
    followWorkFolder(prevFolder);
    return;
  }
  const defaultModel = capabilitiesByEngine()["claude-code"]?.defaultModel ?? "";
  const nextId = `sess-${Date.now()}-${++soloSessionIdSeq}`;
  const next: SoloSessionItem = {
    id: nextId,
    workspaceId: wsId,
    title: isChinese() ? zhText(`新会话 ${listedSessions().length + 1}`) : `Session ${listedSessions().length + 1}`,
    engine: "claude-code",
    model: defaultModel,
    permissionMode: "default",
    pinned: false,
    ephemeralDraft: true,
    updatedAt: Date.now(),
  };
  sessions.set([next, ...sessions()]);
  beginTask(next.id);
  messagesBySession.set({ ...messagesBySession(), [next.id]: [] });
  if (!settingsOpen() && appMode() === "solo") {
    requestComposerEditorFocus();
  }
  followWorkFolder(prevFolder);
}

export function togglePinSession(sessionId: string): void {
  sessions.set(
    sessions().map((s) => (s.id === sessionId ? { ...s, pinned: !s.pinned, ephemeralDraft: false } : s)),
  );
  syncRealPersistence(sessionId);
}

export function archiveSoloSession(sessionId: string, archived = true): boolean {
  if (archived && (activeStreamingSessionIds()[sessionId] || hasRunningOrcaWorkerForLead(sessionId))) {
    showToast({ title: tr("solo.archiveRunningBlocked"), tone: "warning" });
    return false;
  }
  sessions.set(sessions().map((s) => (s.id === sessionId ? { ...s, archived, updatedAt: Date.now() } : s)));
  if (archived && activeSessionId() === sessionId) showAnotherTask();
  syncRealPersistence(sessionId);
  return true;
}

export function deleteSoloSession(sessionId: string): void {
  const belongsTo = (s: SoloSessionItem): boolean =>
    (s.sideChat?.hostSessionId === sessionId && !s.sideChat.saved) ||
    (s.purpose?.kind === "review" && s.purpose.sourceSessionId === sessionId);
  for (const { id } of sessions().filter(belongsTo)) deleteSoloSession(id);
  endOrcaTeam(sessionId);
  invalidateSessionHistoryHydration(sessionId);
  deleteChatScrollSnapshotsByTarget("solo", sessionId);
  clearSessionComposerDraft(sessionId);
  const remaining = sessions().filter((s) => s.id !== sessionId);
  sessions.set(remaining);
  forgetMessages([sessionId]);
  void closeLiveAgent(sessionId);
  setLiveSessionError(sessionId, null);
  setCredentialSwitchWait(sessionId, null);
  cleanupSoloInteractionForSession(sessionId);
  setSessionFavoriteAnchor(sessionId, null);
  if (connectionMode() === "real" && credentials()) {
    const owner = accountNamespace(credentials()!);
    deletePersistedRealSession(owner, getNativeStore(), sessionId, remaining, messagesBySession());
    persistSshWorkspaces(owner, workspaces());
  }
  whereTaskIsOpen(sessionId, showAnotherTask);
}

/** The first of the list, or a new one, instead of the task that is open here. */
function showAnotherTask(): void {
  stopAllMediaPlayback();
  const before = activeSessionId();
  const next = listedSessions().find(
    (s) => s.id !== before && !s.archived && !(s.ephemeralDraft && messageCount(s.id) === 0),
  );
  if (next) selectSoloSession(next.id);
  else createSoloSession(activeWorkspaceId() || "ws-beatrice");
}

/** Without an id: of the open task. */
export async function attachFilesToComposer(sessionId?: string): Promise<void> {
  const scope = captureComposerAttachmentUploadScope(sessionId);
  if (!scope) return;
  const place = { mode: scope.mode, creds: scope.creds, rootUri: scope.workspaceRootUri };
  await stay(
    pickLocalFiles(
      () => isComposerAttachmentUploadScopeValid(scope),
      (file) => void deliverComposerAttachmentForScope(scope, fileToSend(file, place)),
    ),
  );
}

export function hasRunningSessionOrOrcaInWorkspace(workspaceId: string): boolean {
  const streaming = activeStreamingSessionIds();
  return sessions().some(
    (s) =>
      s.workspaceId === workspaceId &&
      !s.archived &&
      (Boolean(streaming[s.id]) || hasRunningOrcaWorkerForLead(s.id)),
  );
}

export function bulkArchiveWorkspaceSessionsAction(
  workspaceId: string,
  archive: boolean,
): { count: number; skippedPinned: number; skippedRunning: number } {
  const streaming = activeStreamingSessionIds();
  let count = 0;
  let skippedPinned = 0;
  let skippedRunning = 0;
  const affectedIds = new Set<string>();
  const nextSessions = sessions().map((s) => {
    if (s.workspaceId !== workspaceId) return s;
    if (archive) {
      if (s.archived) return s;
      if (streaming[s.id] || hasRunningOrcaWorkerForLead(s.id)) {
        skippedRunning += 1;
        return s;
      }
      if (s.pinned) {
        skippedPinned += 1;
        return s;
      }
      count += 1;
      affectedIds.add(s.id);
      return { ...s, archived: true, updatedAt: Date.now() };
    }
    if (!s.archived) return s;
    count += 1;
    affectedIds.add(s.id);
    return { ...s, archived: false, updatedAt: Date.now() };
  });
  if (count > 0) {
    sessions.set(nextSessions);
    if (archive && affectedIds.has(activeSessionId())) showAnotherTask();
    syncRealPersistence();
  }
  return { count, skippedPinned, skippedRunning };
}

export async function deleteWorkspaceAction(workspaceId: string): Promise<void> {
  const target = workspaces().find((w) => w.id === workspaceId);
  if (!target) return;
  if (
    target.rootUri === "awb://default" ||
    (target.kind === "awb" && !isAwbWorkspaceDeletable(target.rootUri))
  ) {
    throw new Error(tr("workspace.defaultProtected"));
  }
  if (hasRunningSessionOrOrcaInWorkspace(workspaceId)) {
    throw new Error(target.kind === "ssh" ? tr("solo.project.busyRemoveSsh") : tr("solo.project.busyDelete"));
  }
  const startEpoch = getAuthEpoch();
  const liveCreds = credentials();
  const isReal = connectionMode() === "real" && Boolean(liveCreds);
  if (isReal && liveCreds) {
    if (target.kind === "awb") {
      await stay(deleteNodeWorkspace(liveCreds, target.name, refreshCurrentCredentials));
    } else if (target.kind === "ssh") {
      const parsed = parseSshProjectWorkingDir(target.rootUri);
      if (parsed) {
        // Fail-closed (`B11`): surface `ssh_project_remove` error instead of silently removing locally.
        await stay(removeSshProjectRpc(liveCreds, parsed.host, parsed.dir, refreshCurrentCredentials));
      }
    }
    if (!isAuthEpochCurrent(startEpoch)) return;
  }
  const remaining = workspaces().filter((w) => w.id !== workspaceId);
  const wsSessions = sessions().filter((s) => s.workspaceId === workspaceId);
  const owner = isReal && liveCreds ? accountNamespace(liveCreds) : "demo";
  clearGitCommitDraftForWorkspace(owner, workspaceId);
  removeProjectPrefs(workspaceId);
  const curProjectSel = sidebarSearchProjectSelection();
  if (Array.isArray(curProjectSel) && curProjectSel.includes(workspaceId)) {
    const nextSel = curProjectSel.filter((id) => id !== workspaceId);
    sidebarSearchProjectSelection.set(nextSel.length > 0 ? nextSel : "all");
  }
  workspaces.set(remaining);

  let removedSessionIds: string[] = [];
  if (target.kind === "ssh") {
    // Reference `CCAgentSidebarUpper.tsx:2862-2887`: SSH removal ARCHIVES sessions instead of deleting them!
    const now = Date.now();
    sessions.set(
      sessions().map((s) => {
        if (s.workspaceId !== workspaceId) return s;
        endOrcaTeam(s.id);
        void closeLiveAgent(s.id);
        return { ...s, archived: true, pinned: false, updatedAt: now };
      }),
    );
    if (isReal && liveCreds) {
      deletePersistedWorkspaceRow(owner, getNativeStore(), workspaceId);
      persistSshWorkspaces(owner, remaining);
    }
  } else {
    removedSessionIds = wsSessions.map((s) => s.id);
    const remainingSessions = sessions().filter((s) => s.workspaceId !== workspaceId);
    sessions.set(remainingSessions);
    if (removedSessionIds.length > 0) {
      for (const sid of removedSessionIds) {
        endOrcaTeam(sid);
        invalidateSessionHistoryHydration(sid);
        clearSessionComposerDraft(sid);
        whereTaskIsOpen(sid, () => activeSessionId.set(""));
        void closeLiveAgent(sid);
        setLiveSessionError(sid, null);
        setCredentialSwitchWait(sid, null);
        cleanupSoloInteractionForSession(sid);
        setSessionFavoriteAnchor(sid, null);
      }
      forgetMessages(removedSessionIds);
    }
    if (isReal && liveCreds) {
      deletePersistedWorkspace(owner, getNativeStore(), workspaceId, removedSessionIds, remainingSessions);
    }
  }
  inEveryWindow(() => {
    if (activeWorkspaceId() !== workspaceId) return;
    const nextWs = remaining[0];
    if (nextWs) {
      selectWorkspace(nextWs.id);
    } else {
      activeWorkspaceId.set("");
      activeSessionId.set("");
    }
  });
  syncRealPersistence(undefined, target.kind === "ssh");
  recordClientLog("info", "workspace", `${target.kind === "ssh" ? "Removed SSH" : "Deleted"} workspace=${target.name}`);
}

export function renameSession(sessionId: string, title: string): void {
  const clean = title.trim();
  if (!clean) return;
  sessions.set(sessions().map((s) => (s.id === sessionId ? { ...s, title: clean, ephemeralDraft: false } : s)));
  syncRealPersistence(sessionId);
}
