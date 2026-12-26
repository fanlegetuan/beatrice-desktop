/**
 * [INPUT]:  Handlers registered by `src/app/trayController.ts` on load.
 * [OUTPUT]: L4 bridge for `restoreMainWindowFromTray`, `hideMainWindowToTray`, and `performMainWindowAppQuit`.
 * [POS]:    `src/state/`, allowing `WindowControls`, `TrayPanelWindow`, and `notificationsController` to invoke tray
 *           lifecycle actions without importing `src/app/`.
 */
import type { WindowRef } from "nsh/desktop";

export interface TrayActionHandlers {
  restoreMainWindowFromTray: (explicitWin?: WindowRef | null) => boolean;
  hideMainWindowToTray: (explicitWin?: WindowRef | null) => Promise<boolean>;
  performMainWindowAppQuit: (winRef: WindowRef | null, onWindowClose?: () => void) => void;
}

let handlers: TrayActionHandlers | null = null;

export function registerTrayActionHandlers(next: TrayActionHandlers): void {
  handlers = next;
}

export function restoreMainWindowFromTray(explicitWin?: WindowRef | null): boolean {
  return handlers ? handlers.restoreMainWindowFromTray(explicitWin) : false;
}

export function hideMainWindowToTray(explicitWin?: WindowRef | null): Promise<boolean> {
  return handlers ? handlers.hideMainWindowToTray(explicitWin) : Promise.resolve(false);
}

export function performMainWindowAppQuit(winRef: WindowRef | null, onWindowClose?: () => void): void {
  if (handlers) {
    handlers.performMainWindowAppQuit(winRef, onWindowClose);
    return;
  }
  if (onWindowClose) {
    onWindowClose();
    return;
  }
  try {
    winRef?.close();
  } catch {
    // Non-desktop or headless surface without OS window handle.
  }
}
