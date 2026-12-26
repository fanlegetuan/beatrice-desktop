/**
 * [INPUT]:  Presses on the parts of a reply that unfold: groups of work, thinking, tool calls.
 * [OUTPUT]: `isBlockOpen`, `toggleBlock` by a key that names the message and the part.
 * [POS]:    `src/state/`, a leaf. Kept while the app runs, as upstream's `useExpandedBlockMemory.ts`.
 */
import { signal } from "nsh";

const open = signal<ReadonlySet<string>>(new Set());

export const isBlockOpen = (key: string): boolean => open().has(key);

export function toggleBlock(key: string): void {
  const next = new Set(open());
  if (!next.delete(key)) next.add(key);
  open.set(next);
}
