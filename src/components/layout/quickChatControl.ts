/**
 * [INPUT]:  Launcher refs from `QuickChatBar` / `QuickChatNarrowFab`, focus state from `composerEditorBus`,
 *           and global `quickChatOpen` / `appMode` / `settingsOpen` signals.
 * [OUTPUT]: Shared QuickChat height constant (`QUICK_CHAT_BAR_HEIGHT`), focus observability signals, and
 *           open/close/toggle controllers decoupled from the heavy `QuickChatPopup` view tree.
 * [POS]:    Leaf layout controller (`src/components/layout/quickChatControl.ts`) breaking the
 *           `QuickChatBar <-> QuickChatPopup` cycle and enabling lazy loading of `QuickChatPopup`.
 */
import { signal, type ViewRef } from "nsh";
import { appMode, quickChatOpen, settingsOpen } from "../../state/appStore";
import { requestComposerEditorFocus, wasComposerFocusedRecently } from "../new-chat/composerEditorBus";

export const QUICK_CHAT_BAR_HEIGHT = 29;

/** Reactive focus observability for the floating Quick Chat input (`DIFF-003`). */
export const quickChatInputFocused = signal(false);
/** Reactive focus observability for the bottom-bar "Ask Beatrice" launcher button (`DIFF-003`). */
export const quickChatLauncherFocused = signal(false);

let quickChatBarLauncherRef: ViewRef | null = null;
let quickChatFabLauncherRef: ViewRef | null = null;
let returnFocusTarget: "solo-composer" | "launcher" = "launcher";
let restoreFocusTimer: ReturnType<typeof setTimeout> | null = null;

/** Registers the active "Ask Beatrice" launcher button ref so closing QuickChat can restore focus. */
export function registerQuickChatLauncherRef(slot: "bar" | "fab", el: ViewRef | null): void {
  if (slot === "bar") {
    quickChatBarLauncherRef = el;
  } else {
    quickChatFabLauncherRef = el;
  }
}

function getActiveQuickChatLauncherRef(): ViewRef | null {
  return quickChatBarLauncherRef ?? quickChatFabLauncherRef;
}

/** Restores keyboard focus to the active bottom-bar or FAB "Ask Beatrice" launcher button. */
export function focusQuickChatLauncher(): void {
  setTimeout(() => {
    try {
      getActiveQuickChatLauncherRef()?.focus();
    } catch {
      // Headless / unmounted launcher
    }
  }, 0);
}

/** Opens the floating QuickChat popup while remembering where focus should return on close. */
export function openQuickChatPopup(): void {
  if (quickChatOpen()) return;
  if (restoreFocusTimer !== null) {
    clearTimeout(restoreFocusTimer);
    restoreFocusTimer = null;
  }
  returnFocusTarget =
    appMode() === "solo" && !settingsOpen() && wasComposerFocusedRecently()
      ? "solo-composer"
      : "launcher";
  quickChatOpen.set(true);
}

/** Closes the floating QuickChat popup and restores focus to the originating Solo composer or launcher button. */
export function closeQuickChatPopup(): void {
  if (!quickChatOpen()) return;
  const target = returnFocusTarget;
  returnFocusTarget = "launcher";
  quickChatInputFocused.set(false);
  quickChatOpen.set(false);
  if (restoreFocusTimer !== null) {
    clearTimeout(restoreFocusTimer);
    restoreFocusTimer = null;
  }
  restoreFocusTimer = setTimeout(() => {
    restoreFocusTimer = null;
    if (quickChatOpen()) return;
    if (target === "solo-composer" && appMode() === "solo" && !settingsOpen()) {
      requestComposerEditorFocus();
      return;
    }
    try {
      getActiveQuickChatLauncherRef()?.focus();
    } catch {
      // Headless / unmounted launcher
    }
  }, 0);
}

export function toggleQuickChatPopup(): void {
  if (quickChatOpen()) {
    closeQuickChatPopup();
  } else {
    openQuickChatPopup();
  }
}
