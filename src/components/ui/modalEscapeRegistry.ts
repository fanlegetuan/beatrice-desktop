import { HostWindow, frontWindow } from "../../state/frontWindow";

/**
 * [INPUT]: Modal components registering/unregistering Escape close handlers while open.
 * [OUTPUT]: Lightweight LIFO Escape handler registry, for each window its own, consumed by `handleGlobalEscape` (`src/app/shortcuts.ts`).
 * [POS]: Shared leaf UI utility in `src/components/ui/`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
interface ModalEscapeEntry {
  window: string;
  id: string;
  onEscape: () => boolean;
}

const stack: ModalEscapeEntry[] = [];

/** Registers a top-most modal Escape callback; returns an idempotent disposer. */
export function pushModalEscape(id: string, onEscape: () => boolean): () => void {
  const window = HostWindow();
  const existingIdx = stack.findIndex((e) => e.id === id && e.window === window);
  if (existingIdx >= 0) stack.splice(existingIdx, 1);
  const own = { window, id, onEscape };
  stack.push(own);
  return () => {
    // Another dialog may have been opened under the same name meanwhile.
    const idx = stack.indexOf(own);
    if (idx >= 0) stack.splice(idx, 1);
  };
}

/** Invokes the top-most registered modal Escape handler; returns its id if consumed. */
export function consumeTopModalEscape(): string | null {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i];
    if (entry.window === frontWindow() && entry.onEscape()) return entry.id;
  }
  return null;
}
