/**
 * [INPUT]:  Issues opened in windows of their own.
 * [OUTPUT]: Which windows there are and what each shows; `isIssueShown` counts the main window too.
 * [POS]:    `src/state/`, no requests. `components/layout/IssueWindowHost.tsx` draws them, `teamShellActions.ts` loads what they
 *           show. Upstream: `main/secondary-windows.ts` (`openTeamIssueInNewWindow`).
 */
import { signal, untracked } from "nsh";
import { frontWindow } from "./frontWindow";

export interface IssueWindow {
  id: string;
  issueId: string;
}

export const issueWindows = signal<readonly IssueWindow[]>([]);
let opened = 0;

export function addIssueWindow(issueId: string): IssueWindow {
  const window = { id: `issue-window-${++opened}`, issueId };
  issueWindows.update((all) => [...all, window]);
  return window;
}

export const closeIssueWindow = (id: string): void => issueWindows.update((all) => all.filter((window) => window.id !== id));
export const closeWindowsOfIssue = (issueId: string): void => issueWindows.update((all) => all.filter((window) => window.issueId !== issueId));
export function closeIssueWindows(): void {
  if (untracked(issueWindows).length > 0) issueWindows.set([]);
}

/** The window of an issue is in use, not the main one. */
export const inIssueWindow = (): boolean => untracked(() => issueWindows().some((window) => window.id === frontWindow()));

/** Another issue pressed in a window of an issue takes its place there. False when the main window was used. */
export function turnToIssue(issueId: string): boolean {
  if (!inIssueWindow()) return false;
  const front = untracked(frontWindow);
  issueWindows.update((all) => all.map((window) => (window.id === front ? { ...window, issueId } : window)));
  return true;
}
