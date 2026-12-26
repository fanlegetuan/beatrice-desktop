/**
 * [INPUT]:  Which of the app's windows with dialogs of their own are open, and which one was used last.
 * [OUTPUT]: `HostWindow`: the window something is drawn in. `shownHere`: what a dialog shows, for the window it was asked for
 *           from only; once that window is gone, for the main one.
 * [POS]:    `src/state/`. Used by the hosts of dialogs, notices and previews, which the main window and those of issues both have.
 */
import { computed, context, signal, untracked } from "nsh";

export const MAIN_WINDOW = "main";
export const HostWindow = context<string>(MAIN_WINDOW);

/** The one that has the keyboard, or had it last. */
export const frontWindow = signal(MAIN_WINDOW);
const extraWindows = signal<readonly string[]>([]);

export function addHostWindow(id: string): () => void {
  extraWindows.update((all) => [...all, id]);
  return () => {
    extraWindows.update((all) => all.filter((other) => other !== id));
    if (untracked(frontWindow) === id) frontWindow.set(MAIN_WINDOW);
  };
}

function openedHere(open: () => boolean): () => boolean {
  const own = HostWindow();
  let from: string | null = null;
  return computed(() => {
    if (!open()) {
      from = null;
      return false;
    }
    from ??= untracked(frontWindow);
    return (extraWindows().includes(from) ? from : MAIN_WINDOW) === own;
  });
}

/** What is open, or `null` where it belongs to another window. Called while a component renders. */
export function shownHere<T>(value: () => T | null | undefined): () => T | null {
  const here = openedHere(() => Boolean(value()));
  return () => (here() ? (value() ?? null) : null);
}

export const isFrontWindow = (): (() => boolean) => {
  const own = HostWindow();
  return () => frontWindow() === own;
};
