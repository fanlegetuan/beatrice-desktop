/**
 * [INPUT]:  Confirmation dialog requests from stores, desktop-tools, and UI components.
 * [OUTPUT]: FIFO-queued confirmation state (`pendingConfirm`, `hasPendingConfirm`, `requestConfirm`,
 *           `requestTimedConfirm`, `resolveActiveConfirm`, `resolveConfirm`) with zero upward imports.
 * [POS]:    Layer-0 confirmation utility (`src/utils/confirmDialog.ts`) rendered by `components/ui/ConfirmDialog.tsx`.
 */
import { computed, signal, type JSX } from "nsh";
import type { IconName } from "../components/Icon";

export interface ConfirmOptions {
  title: string;
  description?: string;
  body?: () => JSX.Element;
  icon?: IconName;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Something to type before it can be confirmed. */
  typed?: { expected: string; label: string };
  testID?: string;
}

export interface ConfirmRequest extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

export const pendingConfirm = signal<ConfirmRequest | null>(null);
const confirmQueue: ConfirmRequest[] = [];

export const hasPendingConfirm = computed(() => pendingConfirm() !== null);

/** Opens a Beatrice-themed confirmation dialog (FIFO queued on concurrent calls) and resolves true on confirm or false on cancel/dismiss. */
export function requestConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => ask({ ...options, resolve }));
}

function ask(req: ConfirmRequest): void {
  if (pendingConfirm() === null) pendingConfirm.set(req);
  else confirmQueue.push(req);
}

/** The same for an agent that waits for the answer: it takes the question back when nobody comes. */
export function requestTimedConfirm(options: ConfirmOptions, timeoutMs: number): Promise<"confirmed" | "cancelled" | "timeout"> {
  return new Promise((resolve) => {
    const req: ConfirmRequest = {
      ...options,
      resolve: (confirmed) => {
        clearTimeout(timer);
        resolve(confirmed ? "confirmed" : "cancelled");
      },
    };
    const timer = setTimeout(() => {
      resolve("timeout");
      const waiting = confirmQueue.indexOf(req);
      if (waiting >= 0) confirmQueue.splice(waiting, 1);
      else if (pendingConfirm() === req) resolveConfirm(false);
    }, timeoutMs);
    ask(req);
  });
}

export function resolveActiveConfirm(confirmed: boolean): void {
  resolveConfirm(confirmed);
}

export function resolveConfirm(confirmed: boolean): void {
  const current = pendingConfirm();
  if (!current) return;
  const next = confirmQueue.shift() ?? null;
  pendingConfirm.set(next);
  current.resolve(confirmed);
}
