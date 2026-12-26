/**
 * [INPUT]:  Transient notification requests (`showToast`, `dismissToast`) from state, actions, and UI.
 * [OUTPUT]: Shared toast manager state (`toastManager`, `toastTick`, `toastStackPaused`, `toastActions`,
 *           `showToast`, `dismissToast`, `isToastStackPaused`) with zero upward imports.
 * [POS]:    Layer-0 toast utility (`src/utils/toast.ts`) rendered by `components/ui/ToastProvider.tsx`.
 */
import { signal } from "nsh";
import { ToastManager } from "nsh/base";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ShowToastOptions {
  id?: string;
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  /** A button in it, which also ends it. */
  action?: { label: string; onPress: () => void };
}

export interface ToastPayload {
  title: string;
  description?: string;
  tone: ToastTone;
  action?: string;
}

/** What the buttons do: the manager keeps only what can be written down. */
export const toastActions = new Map<string, () => void>();
export const toastManager = new ToastManager({ duration: 2400, exitDuration: 180 });
export const toastTick = signal(0);
export const toastStackPaused = signal(false);
let seq = 0;

export function isToastStackPaused(): boolean {
  return toastStackPaused();
}

/** Pushes a transient notification onto the Beatrice top-center ToastStack (Electron parity). */
export function showToast(opts: ShowToastOptions): string {
  if (toastManager.isEmpty() && toastStackPaused()) {
    toastStackPaused.set(false);
  }
  const id = opts.id ?? `toast-${++seq}`;
  const tone = opts.tone ?? "info";
  const payload: ToastPayload = {
    title: opts.title,
    description: opts.description,
    tone,
    ...(opts.action ? { action: opts.action.label } : {}),
  };
  if (opts.action) toastActions.set(id, opts.action.onPress);
  else toastActions.delete(id);
  const defaultDuration = tone === "warning" || tone === "error" ? 6000 : 2400;
  toastManager.push(id, payload, { timeout: opts.durationMs ?? defaultDuration });
  toastTick.update((n) => n + 1);
  return id;
}

/** Dismisses an active toast immediately. */
export function dismissToast(id: string): void {
  if (toastManager.dismiss(id)) {
    if (toastManager.isEmpty() && toastStackPaused()) {
      toastStackPaused.set(false);
    }
    toastTick.update((n) => n + 1);
  }
}
