/**
 * [INPUT]:  Solo session terminal events and Team Inbox notifications from `notificationsController.ts`.
 * [OUTPUT]: Reactive Chibi completion toast state (`activeChibiToast`, `showChibiCompletionToast`,
 *           `dismissChibiCompletionToast`, `activateCurrentChibiToast`).
 * [POS]:    `src/state/` (L4), separating reactive toast state from `components/ui/ChibiCompletionToast.tsx`.
 */
import { signal } from "nsh";

export type ChibiToastVisualKind = "done" | "error" | "needs-reply";

export type ChibiToastSourceIcon =
  | { kind: "folder" }
  | { kind: "text"; text: string }
  | { kind: "image"; src: string };

export interface ChibiToastSource {
  label: string;
  icon: ChibiToastSourceIcon;
}

export interface ShowChibiToastOptions {
  source: ChibiToastSource;
  title: string;
  body: string;
  kind: ChibiToastVisualKind;
  onActivate?: () => void;
  /** Defaults to upstream `DISPLAY_MS = 3800`. */
  durationMs?: number;
}

export interface ActiveChibiToastState {
  token: number;
  source: ChibiToastSource;
  title: string;
  body: string;
  kind: ChibiToastVisualKind;
  moreCount: number;
}

const DEFAULT_CHIBI_TOAST_MS = 3800;
const MAX_CHIBI_TEXT_LEN = 160;

let nextToken = 0;
let stackedCount = 0;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let currentOnActivate: (() => void) | null = null;

export const activeChibiToast = signal<ActiveChibiToastState | null>(null);

function clipText(raw: string): string {
  return Array.from(raw.trim()).slice(0, MAX_CHIBI_TEXT_LEN).join("");
}

function clearHideTimer(): void {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

/** Shows (or replaces and stacks) the corner Chibi mascot notification card. */
export function showChibiCompletionToast(opts: ShowChibiToastOptions): void {
  clearHideTimer();
  const currentlyVisible = activeChibiToast() !== null;
  stackedCount = currentlyVisible ? stackedCount + 1 : 0;

  const token = ++nextToken;
  currentOnActivate = opts.onActivate ?? null;

  const safeIcon: ChibiToastSourceIcon =
    opts.source.icon.kind === "text"
      ? { kind: "text", text: Array.from(opts.source.icon.text.trim()).slice(0, 2).join("") }
      : opts.source.icon;

  activeChibiToast.set({
    token,
    source: {
      label: clipText(opts.source.label),
      icon: safeIcon,
    },
    title: clipText(opts.title),
    body: clipText(opts.body),
    kind: opts.kind,
    moreCount: stackedCount,
  });

  const duration = Math.max(0, opts.durationMs ?? DEFAULT_CHIBI_TOAST_MS);
  if (duration > 0) {
    hideTimer = setTimeout(() => {
      if (activeChibiToast()?.token === token) {
        dismissChibiCompletionToast();
      }
    }, duration);
    const maybeUnref = hideTimer as unknown as { unref?: () => void };
    if (typeof maybeUnref.unref === "function") {
      maybeUnref.unref();
    }
  }
}

/** Immediately hides the active corner Chibi toast and cancels any pending auto-hide timer. */
export function dismissChibiCompletionToast(): void {
  clearHideTimer();
  stackedCount = 0;
  currentOnActivate = null;
  if (activeChibiToast() !== null) {
    activeChibiToast.set(null);
  }
}

/** Dismisses the active toast and returns its activation callback (if any). */
export function consumeChibiToastActivation(): (() => void) | null {
  const cb = currentOnActivate;
  dismissChibiCompletionToast();
  return cb;
}
