/**
 * [INPUT]:  A list that is walked with the keyboard while a search field above it has the focus.
 * [OUTPUT]: `bindListKeys`: Up and Down move the mark, Ctrl/⌘+Enter does the other thing a row offers. A field keeps these
 *           keys for its text and never reports them (`onKeyDown` hears nothing), so they are bound over it.
 * [POS]:    `src/components/ui/`. Enter stays with the field's own `onSubmit`.
 */
import { effect, keymap, untracked } from "nsh";

const OVER_FIELD = { when: "always", overFocused: true, repeat: true } as const;

/** While `active` says so, as long as the component that calls it is there. `composing`: an input method is choosing. */
export function bindListKeys(
  active: () => boolean,
  keys: { step: (by: 1 | -1) => void; onModEnter?: () => void; composing?: () => boolean },
): void {
  effect(() => {
    if (!active()) return;
    const run = (what: () => void) => () => {
      if (!untracked(() => keys.composing?.())) untracked(what);
    };
    const bound = [keymap.bind("down", run(() => keys.step(1)), OVER_FIELD), keymap.bind("up", run(() => keys.step(-1)), OVER_FIELD)];
    if (keys.onModEnter) bound.push(keymap.bind("mod+enter", run(keys.onModEnter), { when: "always", overFocused: true }));
    return () => bound.forEach((unbind) => unbind());
  });
}

/** The place after `at` in a list of `count`, round its ends; -1 when it is empty. */
export function stepIn(at: number, by: 1 | -1, count: number): number {
  if (count === 0) return -1;
  if (at < 0) return by === 1 ? 0 : count - 1;
  return (at + by + count) % count;
}
