/**
 * INPUT:  Team Issue Docked Chat and Floating Chat open/target actions & space context.
 * OUTPUT: Reactive state signals & actions for Team multi-window chat surfaces
 *         (`dock` inside IssueDetailPane and `floating` overlay inside TeamWorkspace),
 *         aligned with upstream `features/team/chat/floatingChatStore.ts` mutual-exclusion rules.
 * POS:    Zero-cycle Team chat window state store (`src/state/`). Cleared on account/space switches.
 */
import { signal } from "nsh";
import { windowSignal } from "./windowState";
import { MAIN_WINDOW, frontWindow } from "./frontWindow";

export const teamIssueDockOpen = signal(false);
/** The window it is in: that of the issue it was opened from. */
export const teamIssueDockWindow = signal(MAIN_WINDOW);
export const isIssueDockIn = (window: string): boolean => teamIssueDockOpen() && teamIssueDockWindow() === window;
export const teamIssueDockIssueId = signal<string | null>(null);
export const teamIssueDockChatId = signal<string | null>(null);

export const teamFloatingChatOpen = signal(false);
export const teamFloatingChatId = signal<string | null>(null);
export const teamFloatingChatExpanded = signal(false);
export const teamFloatingChatDraftMode = signal(false);
export const teamFloatingChatInputFocused = signal(false);
export const teamFloatingChatPickedEmployeeId = signal<string | null>(null);
/** Session-scoped visited floating chat IDs displayed as quick tabs in QuickChatBar. */
export const teamVisitedFloatingChatIds = signal<string[]>([]);

export function rememberVisitedFloatingChat(chatId: string | null | undefined): void {
  if (!chatId) return;
  teamVisitedFloatingChatIds.update((prev) =>
    prev[0] === chatId ? prev : [chatId, ...prev.filter((id) => id !== chatId)].slice(0, 12),
  );
}

export function forgetVisitedFloatingChat(chatId: string): void {
  teamVisitedFloatingChatIds.update((prev) => prev.filter((id) => id !== chatId));
  if (teamFloatingChatOpen() && teamFloatingChatId() === chatId) {
    closeTeamFloatingChat();
  }
}

let onFloatingCloseRestoreFocus: (() => void) | null = null;

/** Registers a callback invoked when TeamFloatingChat closes so keyboard focus returns to the launcher. */
export function registerTeamFloatingCloseFocusRestore(cb: (() => void) | null): void {
  onFloatingCloseRestoreFocus = cb;
}

/** Opens the Issue detail right-side Docked Chat panel and hides Floating Chat so overlays never overlap. */
export function openTeamIssueDock(issueId: string, chatId?: string | null): void {
  teamIssueDockIssueId.set(issueId);
  teamIssueDockWindow.set(frontWindow());
  if (chatId !== undefined) teamIssueDockChatId.set(chatId);
  teamIssueDockOpen.set(true);
  if (teamFloatingChatOpen()) teamFloatingChatOpen.set(false);
}

export function closeTeamIssueDock(): void {
  teamIssueDockOpen.set(false);
}

export function toggleTeamIssueDock(issueId: string, chatId?: string | null): void {
  if (isIssueDockIn(frontWindow()) && teamIssueDockIssueId() === issueId) {
    closeTeamIssueDock();
  } else {
    openTeamIssueDock(issueId, chatId);
  }
}

export function openTeamFloatingChat(chatId?: string | null): void {
  if (chatId !== undefined) {
    teamFloatingChatId.set(chatId);
    teamFloatingChatDraftMode.set(chatId === null);
    if (chatId) rememberVisitedFloatingChat(chatId);
  }
  if (teamIssueDockOpen()) teamIssueDockOpen.set(false);
  teamFloatingChatOpen.set(true);
}

export function selectTeamFloatingChat(chatId: string): void {
  if (teamFloatingChatOpen() && !teamFloatingChatDraftMode() && teamFloatingChatId() === chatId) {
    closeTeamFloatingChat();
    return;
  }
  openTeamFloatingChat(chatId);
}

export function startNewTeamFloatingChat(employeeId?: string | null): void {
  teamFloatingChatId.set(null);
  teamFloatingChatDraftMode.set(true);
  if (employeeId !== undefined) teamFloatingChatPickedEmployeeId.set(employeeId);
  if (teamIssueDockOpen()) teamIssueDockOpen.set(false);
  teamFloatingChatOpen.set(true);
}

/** Upstream `floatingChatStore.ts:110-116` (`startNewFloatingChat` on bottom-right `✨ 问 Beatrice` click). */
export function toggleAskBeatriceFloatingChat(): void {
  const isAlreadyNewOpen =
    teamFloatingChatOpen() && (teamFloatingChatDraftMode() || !teamFloatingChatId());
  if (isAlreadyNewOpen) {
    closeTeamFloatingChat();
    return;
  }
  startNewTeamFloatingChat();
}

export function closeTeamFloatingChat(): void {
  const wasOpen = teamFloatingChatOpen();
  teamFloatingChatInputFocused.set(false);
  teamFloatingChatOpen.set(false);
  if (wasOpen) onFloatingCloseRestoreFocus?.();
}

export function toggleTeamFloatingChat(chatId?: string | null): void {
  if (teamFloatingChatOpen()) {
    closeTeamFloatingChat();
  } else {
    openTeamFloatingChat(chatId);
  }
}

export const teamDetailAsideOpen = signal(true);
export const teamIssueSnoozeMenuNonce = signal(0);
export const teamIssuesSearchFocusNonce = signal(0);
export const teamIssueFindNonce = signal(0);
export const activeFileSaveNonce = windowSignal(0);
export const projectSearchFocusNonce = windowSignal(0);
export const webviewShortcutAction = windowSignal<{
  kind: "focus-url" | "back" | "forward" | "reload";
  seq: number;
} | null>(null);

let webviewShortcutSeq = 0;

export function dispatchWebViewShortcutAction(kind: "focus-url" | "back" | "forward" | "reload"): void {
  webviewShortcutSeq += 1;
  webviewShortcutAction.set({ kind, seq: webviewShortcutSeq });
}

export interface TeamNavHistoryEntry {
  nav: string;
  issueId: string;
}

const teamNavHistoryStack: TeamNavHistoryEntry[] = [];
let teamNavHistoryIndex = -1;
let teamNavHistoryNavigating = false;

export function pushTeamNavHistory(nav: string, issueId: string): void {
  if (teamNavHistoryNavigating) return;
  const cur = teamNavHistoryStack[teamNavHistoryIndex];
  if (cur && cur.nav === nav && cur.issueId === issueId) return;
  teamNavHistoryStack.splice(teamNavHistoryIndex + 1);
  teamNavHistoryStack.push({ nav, issueId });
  if (teamNavHistoryStack.length > 50) {
    teamNavHistoryStack.shift();
  }
  teamNavHistoryIndex = teamNavHistoryStack.length - 1;
}

export function stepTeamNavHistory(delta: -1 | 1): TeamNavHistoryEntry | null {
  const nextIdx = teamNavHistoryIndex + delta;
  if (nextIdx < 0 || nextIdx >= teamNavHistoryStack.length) return null;
  teamNavHistoryIndex = nextIdx;
  return teamNavHistoryStack[nextIdx] ?? null;
}

export function runWithTeamNavHistorySuppressed(fn: () => void): void {
  teamNavHistoryNavigating = true;
  try {
    fn();
  } finally {
    teamNavHistoryNavigating = false;
  }
}

export function resetTeamChatWindowsState(): void {
  teamIssueDockOpen.set(false);
  teamIssueDockIssueId.set(null);
  teamIssueDockChatId.set(null);
  teamFloatingChatOpen.set(false);
  teamFloatingChatId.set(null);
  teamFloatingChatExpanded.set(false);
  teamFloatingChatDraftMode.set(false);
  teamFloatingChatInputFocused.set(false);
  teamFloatingChatPickedEmployeeId.set(null);
  teamVisitedFloatingChatIds.set([]);
  teamDetailAsideOpen.set(true);
  teamNavHistoryStack.length = 0;
  teamNavHistoryIndex = -1;
}
