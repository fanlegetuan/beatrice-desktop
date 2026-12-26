/**
 * [INPUT]:  Core reactive signals for auth, shell chrome, Solo sessions/workspaces, right sidebar, and Team space.
 * [OUTPUT]: Shared reactive signals and derived computeds re-exported by `src/state/app/coreSignals.ts`.
 * [POS]:    `src/state/app/`.
 */
import { computed, signal } from "nsh";
import { tr } from "../../i18n";
import type { GitRepoState } from "../../protocol/gitOutput";
import { DEMO_CAPABILITIES } from "../../transport/demoDefaults";
import type {
  AgentCapabilitiesSummary,
  AgentEngine,
  AppMode,
  AwbSessionCredentials,
  AwbSignedOutReason,
  ConnectionMode,
  QuotaStatusInfo,
  ReviewEvidenceResult,
  RightSidebarTab,
  ServerModelInfo,
  SoloMessage,
  SoloSessionItem,
  SoloWorkspaceItem,
  SshHostItem,
  TeamInboxEntry,
  TeamIssueDetail,
  TeamNavPage,
  TeamSpaceItem,
  WorkspaceFsEntry,
  WorkspaceGitStatusFile,
} from "../../transport/types";
import { hasPendingConfirm } from "../../utils/confirmDialog";
import { commandPaletteOpen } from "../commandPaletteStore";
import { composerDraft } from "../composerDraftStore";
import { openCreateIssueDialog } from "../createIssueDialogStore";
import { mediaLightboxState, textLightboxState, toolPayloadLightboxState } from "../lightboxStore";
import { addRemoteProjectModalOpen } from "../m3Store";
import { activeMarkdownTableModal } from "../markdownTableModalStore";
import { firstMessageAt, loadedMessages, messageCount, messagesBySession, readAhead } from "../messageStore";
import { awbSshBrowseDialogState } from "../models/awbSshBrowseModel";
import { LEFT_SIDEBAR_MAX_WIDTH, LEFT_SIDEBAR_MIN_WIDTH, resolveLeftSidebarDrag } from "../models/railModel";
import { credentialStoreHelpOpen } from "../models/shellBannersModel";
import { teamOnboardingOpen } from "../models/teamOnboardingModel";
import { activeSessionId, activeWorkspaceId } from "../openTask";
import { sessionsContaining } from "../persistence";
import { branchTreeModalOpen, editGoalDialogModal, newGoalDialogModal, rewindPreviewModal } from "../soloInteractionStore";
import { inMainWindow, mainSignal, paneSignal, windowComputed, windowSignal } from "../windowState";
import { getNativeStore, savePreference, savePreferenceDebounced, type SettingsTabId } from "./coreNativeStore";

// --- Auth & connection signals ---
export const credentials = signal<AwbSessionCredentials | null>(null);

export const connectionMode = signal<ConnectionMode>("real");

export const authBusy = signal(false);

export const authError = signal<string | null>(null);

export const signedOutReason = signal<AwbSignedOutReason | null>(null);

/** Saved credentials eligible for offline read-only entry when the server is temporarily unreachable (`B14.1`). */
export const offlineFallbackCreds = signal<AwbSessionCredentials | null>(null);


export const loginCpUrl = signal("http://127.0.0.1:8000");

export const loginUsername = signal("");

export const loginPassword = signal("");

// --- Shell navigation & UI signals ---
export const appMode = mainSignal<AppMode>("solo", "solo");

/** A window beside the main one starts with its side bars folded, as upstream; how it is left is not kept. */
export const leftSidebarCollapsed = windowSignal(false, true);

export const leftSidebarWidth = windowSignal<number>(260);
/** How tasks look in the sidebar: one line, two lines with a preview, or (pinned ones only) cards. */
export type SidebarRowStyle = "text" | "list" | "card";
export const sidebarPinnedStyle = signal<SidebarRowStyle>("text");
export const sidebarMainStyle = signal<Exclude<SidebarRowStyle, "card">>("text");
export function setSidebarPinnedStyle(style: SidebarRowStyle): void {
  sidebarPinnedStyle.set(style);
  savePreference("sidebarCardMode", style);
}
export function setSidebarMainStyle(style: Exclude<SidebarRowStyle, "card">): void {
  sidebarMainStyle.set(style);
  savePreference("sidebarMainListMode", style);
}

export {
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  LEFT_SIDEBAR_RAIL_THRESHOLD,
  LEFT_SIDEBAR_RAIL_WIDTH,
} from "../models/railModel";

/**
 * Rail mode (upstream MainLayout `isRailMode`, persisted as `sidebar-rail`): entered only by dragging
 * the left sidebar edge below 120px, left by dragging back past it. Independent of collapse (Mod+B).
 */
export const leftSidebarRail = mainSignal(false, false);

export const rightSidebarOpen = windowSignal(true, false);

export const rightSidebarWidth = windowSignal<number>(460);

/**
 * Right sidebar maximized over the chat area (upstream MainLayout `isRightSidebarMaximized`):
 * view state only, exits on Escape, collapse, session switch or leaving the chat view.
 */
export const rightSidebarMaximized = windowSignal(false);

// Not "terminal": upstream starts with the terminal hidden (`useTerminalDock` showing=false).
export const rightSidebarTab = windowSignal<RightSidebarTab>("diff");

/** Every window with the whole layout has the settings; those of a team space only the main one, as it alone shows teams. */
export const settingsOpen = windowSignal(false);

export const settingsTab = windowSignal<SettingsTabId>("general");

/** Active left-nav scope inside unified SettingsView: personal app settings vs active Team space settings. */
export const settingsScope = windowSignal<"app" | "team">("app");

/**
 * Explicit Team space ID attached to SettingsView (mirrors upstream Electron `/settings?space=<id>`).
 * Strictly `null` when opened from Solo or non-space contexts — NEVER falls back to `spaces()[0]`.
 */
export const settingsSpaceId = windowSignal<string | null>(null);

/** Floating bottom-right "Ask Beatrice" quick chat popup state (DIFF-003). */
export const quickChatOpen = mainSignal(false, false);

export const hasOpenModal = windowComputed(
  () =>
    settingsOpen() ||
    quickChatOpen() ||
    teamOnboardingOpen() ||
    hasPendingConfirm() ||
    credentialStoreHelpOpen() ||
    commandPaletteOpen() ||
    branchTreeModalOpen() ||
    Boolean(rewindPreviewModal()?.open) ||
    newGoalDialogModal().open ||
    editGoalDialogModal().open ||
    addRemoteProjectModalOpen() ||
    awbSshBrowseDialogState().open ||
    Boolean(mediaLightboxState()) ||
    Boolean(toolPayloadLightboxState()) ||
    Boolean(textLightboxState()) ||
    Boolean(activeMarkdownTableModal()),
);

export function setLeftSidebarCollapsed(
  collapsed: boolean,
  opts?: { persist?: boolean },
): void {
  if (leftSidebarCollapsed() !== collapsed) {
    leftSidebarCollapsed.set(collapsed);
  }
  if (opts?.persist !== false && inMainWindow()) {
    savePreference("leftSidebarCollapsed", collapsed ? "1" : "0");
  }
}

export function toggleLeftSidebarCollapsed(): void {
  setLeftSidebarCollapsed(!leftSidebarCollapsed());
}

export function setLeftSidebarRail(on: boolean): void {
  if (!inMainWindow() || leftSidebarRail() === on) return;
  leftSidebarRail.set(on);
  savePreference("leftSidebarRail", on ? "1" : "0");
}

/**
 * Upstream `useHorizontalResize` rail rule: a raw width under the threshold enters rail mode (the
 * expanded width is kept for when it is dragged back out), at/above it leaves rail and the width
 * is clamped to 180–480.
 */
export function setLeftSidebarWidth(width: number, opts?: { debounce?: boolean }): void {
  const next = resolveLeftSidebarDrag(width);
  if (!next) return;
  setLeftSidebarRail(next.rail);
  if (next.width === null) return;
  leftSidebarWidth.set(next.width);
  if (inMainWindow()) {
    if (opts?.debounce) savePreferenceDebounced("leftSidebarWidth", String(next.width));
    else savePreference("leftSidebarWidth", String(next.width));
  }
}

export function setRightSidebarWidth(width: number, opts?: { debounce?: boolean }): void {
  const clamped = Math.round(Math.min(640, Math.max(300, width)));
  rightSidebarWidth.set(clamped);
  if (inMainWindow()) {
    if (opts?.debounce) savePreferenceDebounced("rightSidebarWidth", String(clamped));
    else savePreference("rightSidebarWidth", String(clamped));
  }
}

const PERSISTED_RSB_TABS: ReadonlySet<string> = new Set<RightSidebarTab>([
  "terminal",
  "diff",
  "files",
  "savepoints",
  "webview",
  "subagents",
  "tasks",
  "sidechat",
  "orca",
  "resource-usage",
]);

export function isRightSidebarTab(value: string): value is RightSidebarTab {
  return PERSISTED_RSB_TABS.has(value) || value.startsWith("sidechat:");
}

export function setRightSidebarTab(tab: RightSidebarTab): void {
  if (!isRightSidebarTab(tab)) return;
  rightSidebarTab.set(tab);
  if (inMainWindow()) savePreference("rightSidebarTab", tab);
}

export const sidebarSearchQuery = windowSignal("");

export const collapsedWorkspaceIds = signal<Record<string, boolean>>({});

export function toggleWorkspaceCollapsed(workspaceId: string): void {
  collapsedWorkspaceIds.update((prev) => ({
    ...prev,
    [workspaceId]: !prev[workspaceId],
  }));
}

// --- Capabilities, quota & SSH hosts ---
export const capabilitiesByEngine = signal<Record<AgentEngine, AgentCapabilitiesSummary>>({
  "claude-code": DEMO_CAPABILITIES["claude-code"],
  codex: DEMO_CAPABILITIES.codex,
});

export const quotaStatus = signal<QuotaStatusInfo | null>(null);

export const sshHosts = signal<SshHostItem[]>([]);

// --- Solo state ---
export const workspaces = signal<SoloWorkspaceItem[]>([]);

export { activeSessionId, activeWorkspaceId };

export const sessions = signal<SoloSessionItem[]>([]);

/** A side chat stays beside its task until the user saves it to the sidebar; to a review leads only its card. */
export function isListedSession(session: SoloSessionItem): boolean {
  return session.purpose?.kind !== "review" && (!session.sideChat || Boolean(session.sideChat.saved));
}

/** Nobody can write there: a review is asked once, and the folder of a skill that has been learned is gone. */
export const isClosedTask = (session: SoloSessionItem | null | undefined): boolean => session?.purpose?.kind === "review" || session?.purpose?.ended === true;

/** The tasks to show in lists, searches and pickers. */
export const listedSessions = computed<SoloSessionItem[]>(() => {
  const all = sessions();
  return all.every(isListedSession) ? all : all.filter(isListedSession);
});

export { firstMessageAt, loadedMessages, messageCount, messagesBySession, readAhead } from "../messageStore";

/** The tasks with `text` in a message; `null` when only those that were read can be searched. */
export const tasksContaining = (text: string, inMeta = false): Promise<Set<string> | null> => sessionsContaining(getNativeStore(), text, inMeta);

export { composerDraft };

export const composerComposing = paneSignal(false);

/** The open task is being answered. */
export const isStreaming = paneSignal(false);

export type SoloStreamingPhase =
  | { kind: "turnStart" }
  | { kind: "thinking" }
  | { kind: "generating" }
  | { kind: "tool"; tool: string; summary?: string };

/** Per-session active streaming ownership map so switching Solo sessions never leaks streaming state across sessions. */
export const activeStreamingSessionIds = signal<Record<string, boolean>>({});

/** Returns true if ANY Solo session (active or background) currently has an in-flight streaming turn. */
export function hasAnyStreamingSession(): boolean {
  if (isStreaming()) return true;
  return Object.values(activeStreamingSessionIds()).some(Boolean);
}

/** Per-session turn start wall-clock timestamp (ms) used to render the live elapsed timer above the composer. */
export const streamingStartedAtBySession = signal<Record<string, number>>({});

/** Per-session live agent phase used to render Electron-aligned status labels (`正在处理，Alice` / `正在思考…` / `{tool} 运行中…`). */
export const streamingPhaseBySession = signal<Record<string, SoloStreamingPhase>>({});

export const streamingTokenCount = paneSignal(0);

/** Sessions whose latest message has an unresolved `approval.status === "pending"`; decouples sidebar lamps from `messagesBySession` streaming updates. */
export const pendingApprovalSessionIds = signal<ReadonlySet<string>>(new Set());

export function setSessionPendingApproval(sessionId: string, pending: boolean): void {
  pendingApprovalSessionIds.update((prev) => {
    const has = prev.has(sessionId);
    if (has === pending) return prev;
    const next = new Set(prev);
    if (pending) next.add(sessionId);
    else next.delete(sessionId);
    return next;
  });
}



export const activeWorkspace = windowComputed<SoloWorkspaceItem | null>(() => {
  const id = activeWorkspaceId();
  return workspaces().find((w) => w.id === id) ?? workspaces()[0] ?? null;
});

export const activeSession = windowComputed<SoloSessionItem | null>(() => {
  const id = activeSessionId();
  return sessions().find((s) => s.id === id) ?? listedSessions()[0] ?? null;
});

/** Where the session's agent works: its worktree when it has one, else the workspace. */
export function sessionWorkdir(
  sess: { worktreePath?: string | null },
  ws: { kind: string; rootUri: string },
): string {
  return sess.worktreePath && ws.kind === "awb"
    ? `${ws.rootUri.replace(/\/+$/, "")}/${sess.worktreePath.replace(/^\/+/, "")}`
    : ws.rootUri;
}

/** The workspace as the session on screen sees it: files and Git belong to its worktree if it has one. */
export const workFolder = windowComputed<SoloWorkspaceItem | null>(() => {
  const ws = activeWorkspace();
  const sess = activeSession();
  if (!ws || !sess?.worktreePath || sess.workspaceId !== ws.id) return ws;
  return { ...ws, rootUri: sessionWorkdir(sess, ws) };
});

/**
 * Mirrors Electron `isAwbForeignUserWorkspace` (`useAwbWorkspaceProjects.ts:91`):
 * returns true when the session's workspace is marked missing/foreign or absent from
 * the current account's Real-mode workspace catalog (forcing read-only history view).
 */
export function isSessionWorkspaceForeign(sess: SoloSessionItem | null | undefined): boolean {
  if (!sess) return false;
  if (sess.workspaceMissing) return true;
  const list = workspaces();
  const ws = list.find((w) => w.id === sess.workspaceId);
  if (ws?.missing) return true;
  if (
    connectionMode() === "real" &&
    list.length > 0 &&
    Boolean(sess.workspaceId) &&
    sess.workspaceId !== "default" &&
    sess.workspaceId !== "ws-default" &&
    !ws
  ) {
    return true;
  }
  return false;
}

export const activeSessionWorkspaceForeign = windowComputed<boolean>(() =>
  isSessionWorkspaceForeign(activeSession()),
);

/** Why the user cannot write in the task that is open; "" if they can. */
export const activeSessionReadOnly = windowComputed<string>(() => {
  const session = activeSession();
  if (session?.purpose?.ended) return tr("ccAgent.layout.awbLearnWorkspaceEnded");
  return isSessionWorkspaceForeign(session) ? tr("solo.foreignWorkspaceReadOnly") : "";
});

export const activeModelsForSession = windowComputed<ServerModelInfo[]>(() => {
  const engine = activeSession()?.engine ?? "claude-code";
  return capabilitiesByEngine()[engine]?.availableModels ?? [];
});

export const activeMessages = windowComputed<SoloMessage[]>(() => {
  const sess = activeSession();
  if (!sess) return [];
  return messagesBySession()[sess.id] ?? [];
});

export const EMPTY_REVIEW_EVIDENCE: ReviewEvidenceResult = {
  isGitRepo: false,
  dirty: false,
  branch: "",
  stagedFiles: [],
  unstagedFiles: [],
  untrackedFiles: [],
  stagedDiff: "",
  unstagedDiff: "",
};

// --- Right sidebar content signals ---
export const reviewEvidence = windowSignal<ReviewEvidenceResult>({ ...EMPTY_REVIEW_EVIDENCE });

/** Where the checked-out branch stands; `null` until read, and in the demo. */
export const reviewRepoState = windowSignal<GitRepoState | null>(null);

/** The evidence is being read; what was read before stays on screen. */
export const reviewLoading = windowSignal(false);

export const gitStatusFiles = windowSignal<WorkspaceGitStatusFile[]>([]);

export const filesDirPath = windowSignal("");

export const filesEntries = windowSignal<WorkspaceFsEntry[]>([]);

export const filesLoadError = windowSignal<string | null>(null);

export const selectedFilePath = windowSignal("");

export const selectedFileContent = windowSignal("");

export const selectedFileLoading = windowSignal(false);

export const selectedFileFetchingLarge = windowSignal(false);

export const selectedFileLoadError = windowSignal<string | null>(null);

export const selectedFileReadOnlyReason = windowSignal<{
  kind: "truncated" | "binary" | "large-image";
  totalBytes?: number;
  message: string;
} | null>(null);

/** Upstream `plugins/web-browser/index.tsx:51`: fresh browser tabs start at `about:blank`. */
export const webviewUrl = windowSignal("about:blank");

export const webviewUrlDraft = windowSignal("about:blank");

export const webviewTitle = windowSignal("");


// --- Team state ---
export const spaces = signal<TeamSpaceItem[]>([]);

export const activeSpaceId = signal<string>("");

export const activeTeamNav = signal<TeamNavPage>("inbox");


export const teamNewIssueFocusNonce = signal(0);

export const teamInbox = signal<TeamInboxEntry[]>([]);

export const activeIssueId = signal<string>("");

export const issuesById = signal<Record<string, TeamIssueDetail>>({});


export const teamError = signal<string | null>(null);

export const teamCommentComposing = signal(false);

export const activeSpace = computed<TeamSpaceItem | null>(() => {
  const id = activeSpaceId();
  return spaces().find((s) => s.id === id) ?? spaces()[0] ?? null;
});

/** Navigates to Team Issues and requests focus on the new-issue title input (skipped for read-only guests). */
export function triggerTeamNewIssue(): void {
  if (activeSpace()?.role === "guest") return;
  activeTeamNav.set("issues");
  teamNewIssueFocusNonce.set(teamNewIssueFocusNonce() + 1);
  openCreateIssueDialog();
}

export const activeIssue = computed<TeamIssueDetail | null>(() => {
  const id = activeIssueId();
  return issuesById()[id] ?? null;
});

export const nodeConnectionState = signal<"connected" | "reconnecting" | "offline">("connected");

/**
 * Upstream `AuthState.credentialStoreUnavailable` (#1687):
 * Flips true when persistent credential Storage read/write fails; auto-clears on the next
 * successful credential storage round-trip or sign-out / demo reset.
 */
export const credentialStoreUnavailable = signal(false);

