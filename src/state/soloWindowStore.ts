/**
 * [INPUT]:  Tasks opened in windows of their own.
 * [OUTPUT]: `soloWindows`, by id; opening one (again: the window that shows the task comes to the front) and closing it.
 * [POS]:    `src/state/`; `components/layout/SoloSessionWindowHost.tsx` draws them, each with a state of its own (`windowState.ts`).
 */
import { signal, untracked } from "nsh";
import { Window, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { closeRightSidebarTabs, openRightSidebarTabs } from "./models/rightSidebarChromeModel";
import type { RightSidebarTab } from "../transport/types";
import { leftSidebarWidth, registerAccountResetHook, rightSidebarWidth, sessions } from "./app/coreSignals";
import { selectSoloSession } from "./app/workspaceActions";
import { activeSessionId, isTaskOpen } from "./openTask";
import { isSideChatTab, sideChatOfTab } from "./sideChatStore";
import { closeTerminalsOfWindow } from "./terminalDockStore";
import { closeStateWindow, inMain, inWindow, openStateWindow } from "./windowState";

export const soloWindows = signal<readonly string[]>([]);
let opened = 0;
let desktopWindowsAvailableForTesting: boolean | null = null;

export function setDesktopWindowsAvailableForTesting(available: boolean | null): void {
  desktopWindowsAvailableForTesting = available;
}

/** `false` where there are no windows, so that the caller can do something else. */
export function openSoloSessionInNewWindow(sessionId: string): boolean {
  const available = desktopWindowsAvailableForTesting ?? isDesktopWindowAvailable;
  if (!available || !sessions().some((session) => session.id === sessionId)) return false;
  const shows = untracked(soloWindows).find((window) => activeSessionId.of(window)() === sessionId);
  if (shows) {
    Window.get(shows)?.focus();
    return true;
  }
  opened += 1;
  const id = `solo-window-${opened}`;
  const [left, right] = inMain(() => [leftSidebarWidth(), rightSidebarWidth()] as const);
  openStateWindow(id);
  inWindow(id, () => {
    leftSidebarWidth.set(left);
    rightSidebarWidth.set(right);
    selectSoloSession(sessionId);
  });
  soloWindows.update((all) => [...all, id]);
  return true;
}

export function closeSoloWindow(id: string): void {
  if (!untracked(soloWindows).includes(id)) return;
  soloWindows.update((all) => all.filter((other) => other !== id));
  closeTerminalsOfWindow(id);
  closeStateWindow(id);
  // As when their tabs are closed; not those the main window can still show.
  const kept = inMain(openRightSidebarTabs);
  inWindow(id, () => {
    const isLast = (tab: RightSidebarTab) => {
      const chat = sideChatOfTab(tab);
      return chat && !kept.includes("sidechat") && !kept.includes(`sidechat:${chat.id}`) && !isTaskOpen(chat.sideChat!.hostSessionId);
    };
    closeRightSidebarTabs(openRightSidebarTabs().filter((tab) => isSideChatTab(tab) && isLast(tab)));
  });
}

registerAccountResetHook(() => untracked(soloWindows).forEach(closeSoloWindow));
