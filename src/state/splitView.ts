/**
 * [INPUT]:  Tasks dragged into the conversation.
 * [OUTPUT]: `splitRoot`: the panes of a window with a task in each, `null` for one task alone. Opening a task beside another, using,
 *           closing and resizing a pane. The main window has them again after a restart (`restoreSplit`).
 * [POS]:    `src/state/`. Each pane has the state of its task for its own (`windowState.ts`); the pane in use is what the window means
 *           by the open task: its side bars, title and shortcuts. Drawn by `features/solo/SplitView.tsx`. Upstream: `splitGroupStore.ts`.
 */
import { Storage, batch, signal, untracked } from "nsh";
import type { SoloSessionItem } from "../transport/types";
import { activeStreamingSessionIds, isListedSession, isStreaming, registerAccountResetHook, sessions, streamingTokenCount } from "./app/coreSignals";
import { hydrateRemoteSoloSessionMessages } from "./app/soloSessionHistory";
import { reportSilentError } from "./diagnosticsStore";
import { MAIN_WINDOW } from "./frontWindow";
import { activeSessionId, activeWorkspaceId } from "./openTask";
import { scopedStorageKey } from "./persistence";
import { MOST_PANES, panesIn, readSplit, saveSplit, splitPane, turned, withFraction, withoutPane, type SplitNode, type SplitSide } from "./splitLayout";
import { choosePane, closePane, hostOf, inMain, inWindow, openPane, paneInUse, perWindow, stateWindow, stateWindows } from "./windowState";
import { messageCount } from "./messageStore";

const SAVED = "solo.split.v1";
let selectTaskHandler: ((sessionId: string) => void) | null = null;
/** Registers the workspace session selector so splitView avoids a circular import into `workspaceActions.ts`. */
export function registerSplitTaskSelector(fn: (sessionId: string) => void): void {
  selectTaskHandler = fn;
}
function selectSplitTask(sessionId: string): void {
  if (selectTaskHandler) selectTaskHandler(sessionId);
  else showTask(sessionId);
}
const roots = perWindow(() => signal<SplitNode | null>(null));
let named = 0;
const nextKey = (kind: "pane" | "split"): string => `${kind}-${(named += 1)}`;
/** What was in a pane before a new task was begun there, which nobody has written to yet. */
const before = new Map<string, string>();

export const splitRoot = (): SplitNode | null => roots()();
export const taskInPane = (pane: string): string => activeSessionId.of(pane)();
const windowHere = (): string => hostOf(untracked(stateWindow));
const paneOf = (sessionId: string): string | undefined => panesIn(splitRoot()).find((pane) => taskInPane(pane) === sessionId);
const canShow = (session: SoloSessionItem | undefined): session is SoloSessionItem => Boolean(session && !session.archived && isListedSession(session));
const isUnused = (sessionId: string): boolean => sessions().some((session) => session.id === sessionId && session.ephemeralDraft) && messageCount(sessionId) === 0;

function put(pane: string, session: SoloSessionItem): void {
  void hydrateRemoteSoloSessionMessages(session);
  activeSessionId.of(pane).set(session.id);
  activeWorkspaceId.of(pane).set(session.workspaceId);
  isStreaming.of(pane).set(Boolean(activeStreamingSessionIds()[session.id]));
}

function paneWith(session: SoloSessionItem): string {
  const pane = nextKey("pane");
  openPane(windowHere(), pane);
  put(pane, session);
  return pane;
}

/** For `selectSoloSession`: the pane that shows the task is the one in use from now on, else the task takes the place of the one in use. */
export function showTask(sessionId: string): void {
  const window = windowHere();
  const pane = paneOf(sessionId);
  const used = paneInUse(window);
  const left = used && isUnused(taskInPane(used)) ? sessions().find((session) => session.id === before.get(used)) : undefined;
  if (used) before.delete(used);
  if (pane && pane !== used) {
    if (used && left && left.id !== sessionId) put(used, left);
    choosePane(window, pane);
  } else activeSessionId.set(sessionId);
}

/** For a new task, which nobody may ever write to. */
export function beginTask(sessionId: string): void {
  const used = paneInUse(windowHere());
  if (used && !isUnused(taskInPane(used))) before.set(used, taskInPane(used));
  activeSessionId.set(sessionId);
}

export type SplitRefusal = "alreadyOpen" | "limitReached" | "addUnavailable";

/** At a side of pane `at`, or of the task that is alone. */
export function openBeside(sessionId: string, side: SplitSide, at: string | null): SplitRefusal | null {
  const session = sessions().find((entry) => entry.id === sessionId);
  const here = sessions().find((entry) => entry.id === activeSessionId());
  const root = splitRoot();
  if (!canShow(session) || !here || (root && at && !panesIn(root).includes(at))) return "addUnavailable";
  if (root ? paneOf(sessionId) : here.id === sessionId) return "alreadyOpen";
  if (panesIn(root).length >= MOST_PANES) return "limitReached";
  batch(() => {
    let base = root;
    if (!base) {
      const first = paneWith(here);
      choosePane(windowHere(), first);
      base = { type: "pane", key: first };
    }
    roots().set(splitPane(base, at ?? panesIn(base)[0]!, paneWith(session), side, nextKey("split")));
    selectSplitTask(sessionId);
  });
  return null;
}

export function usePane(pane: string): void {
  if (paneInUse(windowHere()) !== pane) selectSplitTask(taskInPane(pane));
}

/** Only the task in use stays. */
export function endSplit(): void {
  const window = windowHere();
  const root = splitRoot();
  if (!root) return;
  const [task, folder, runs, tokens] = [activeSessionId(), activeWorkspaceId(), isStreaming(), streamingTokenCount()];
  batch(() => {
    roots().set(null);
    choosePane(window, null);
    activeSessionId.set(task);
    activeWorkspaceId.set(folder);
    isStreaming.set(runs);
    streamingTokenCount.set(tokens);
    for (const pane of panesIn(root)) forget(pane);
  });
}

function forget(pane: string): void {
  before.delete(pane);
  closePane(pane);
}

export function closeSplitPane(pane: string): void {
  const root = splitRoot();
  const all = panesIn(root);
  const index = all.indexOf(pane);
  if (!root || index < 0) return;
  batch(() => {
    const next = all[index + 1] ?? all[index - 1];
    if (paneInUse(windowHere()) === pane && next) usePane(next);
    if (all.length <= 2) return endSplit();
    roots().set(withoutPane(root, pane));
    forget(pane);
  });
}

export function resizeSplit(key: string, fraction: number): void {
  const root = splitRoot();
  if (root) roots().set(withFraction(root, key, fraction));
}
export function turnSplit(): void {
  const root = splitRoot();
  if (root) roots().set(turned(root));
}

/** Tasks that are gone or archived leave their pane, and none is there twice. Read where something is shown; `true` if there is one. */
export function hasStrayPane(): boolean {
  return strays().length > 0;
}
function strays(): string[] {
  const used = paneInUse(hostOf(stateWindow()));
  const all = panesIn(splitRoot());
  // The one in use is given another task by whoever takes its own away.
  return all.filter((pane, index) => pane !== used && (!canShow(sessions().find((session) => session.id === taskInPane(pane))) || all.some((other, at) => at !== index && taskInPane(other) === taskInPane(pane) && (at < index || other === used))));
}
export function closeStrayPanes(): void {
  for (let [pane] = strays(); pane; [pane] = strays()) closeSplitPane(pane);
}

/* Between runs, for the main window. */

let restored = "";
const taskToSave = (pane: string): string => (isUnused(taskInPane(pane)) ? (before.get(pane) ?? "") : taskInPane(pane));

/** What is written down; to be read where something is shown or computed. */
export function splitToSave(): string {
  const root = inWindow(MAIN_WINDOW, splitRoot);
  const pane = paneInUse(MAIN_WINDOW);
  return root && pane ? JSON.stringify({ root: saveSplit(root, taskToSave), used: taskToSave(pane) }) : "";
}

export function writeSplit(value: string): void {
  const key = scopedStorageKey(SAVED);
  // Not before what is there has been read.
  if (!key || restored !== key) return;
  void Promise.resolve(value ? Storage.setItem(key, value) : Storage.removeItem(key)).catch((err) => reportSilentError("solo.split.save", err));
}

export async function restoreSplit(): Promise<void> {
  const key = scopedStorageKey(SAVED);
  if (!key || restored === key) return;
  let saved: { root?: unknown; used?: unknown } = {};
  try {
    saved = (JSON.parse((await Storage.getItem(key)) ?? "{}") ?? {}) as typeof saved;
  } catch (err) {
    reportSilentError("solo.split.read", err);
  }
  if (scopedStorageKey(SAVED) !== key) return;
  inMain(() =>
    batch(() => {
      restored = key;
      if (splitRoot() || !saved.root) return;
      const root = readSplit(
        saved.root,
        (task) => {
          const session = sessions().find((entry) => entry.id === task);
          return canShow(session) && !isUnused(task) ? paneWith(session) : null;
        },
        () => nextKey("split"),
      );
      const panes = panesIn(root);
      if (!root || panes.length < 2) return panes.forEach(closePane);
      const used = panes.find((pane) => taskInPane(pane) === saved.used) ?? panes[0]!;
      const task = taskInPane(used);
      choosePane(MAIN_WINDOW, used);
      roots().set(root);
      selectSplitTask(task);
    }),
  );
}

registerAccountResetHook(() => {
  restored = "";
  before.clear();
  for (const window of untracked(stateWindows)) {
    inWindow(window, () => {
      const panes = panesIn(splitRoot());
      roots().set(null);
      choosePane(window, null);
      panes.forEach(closePane);
    });
  }
});
