/**
 * [INPUT]:  –
 * [OUTPUT]: The task and the project a window (or a pane of it) shows, by id; the windows that show a task.
 * [POS]:    `src/state/`, a leaf. The task itself: `activeSession` in `app/coreSignals.ts`.
 */
import { untracked } from "nsh";
import { allPanes, inWindow, paneSignal, stateWindows } from "./windowState";

export const activeWorkspaceId = paneSignal("");
export const activeSessionId = paneSignal("");

const windowsWith = (sessionId: string): string[] => stateWindows().filter((id) => activeSessionId.of(id)() === sessionId);

const panesWith = (sessionId: string): string[] => allPanes().filter((id) => activeSessionId.of(id)() === sessionId);

/** Whether any window shows it, also beside another. */
export const isTaskOpen = (sessionId: string): boolean => windowsWith(sessionId).length > 0 || panesWith(sessionId).length > 0;

/** Does something for each window that shows the task. */
export function whereTaskIsOpen(sessionId: string, run: () => void): void {
  for (const id of untracked(() => windowsWith(sessionId))) inWindow(id, run);
}

/** The same also for each pane that shows it beside the task in use: for what is part of the conversation itself. */
export function whereTaskIsSeen(sessionId: string, run: () => void): void {
  for (const id of untracked(() => [...windowsWith(sessionId), ...panesWith(sessionId)])) inWindow(id, run);
}
