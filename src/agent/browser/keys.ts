/**
 * [INPUT]:  A key as people write it: `Enter`, `a`, `Control+Shift+K`.
 * [OUTPUT]: `readKeys`: what Chromium needs to take it for a key that was pressed.
 * [POS]:    `src/agent/browser/`.
 */
export const MODIFIERS: Record<string, number> = { alt: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, win: 4, shift: 8 };

const NAMED: Record<string, { key: string; code: string; at: number; text?: string }> = {
  enter: { key: "Enter", code: "Enter", at: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", at: 9 },
  escape: { key: "Escape", code: "Escape", at: 27 },
  backspace: { key: "Backspace", code: "Backspace", at: 8 },
  delete: { key: "Delete", code: "Delete", at: 46 },
  space: { key: " ", code: "Space", at: 32, text: " " },
  home: { key: "Home", code: "Home", at: 36 },
  end: { key: "End", code: "End", at: 35 },
  pageup: { key: "PageUp", code: "PageUp", at: 33 },
  pagedown: { key: "PageDown", code: "PageDown", at: 34 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", at: 37 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", at: 38 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", at: 39 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", at: 40 },
};
const ALIASES: Record<string, string> = { return: "enter", esc: "escape", del: "delete", left: "arrowleft", right: "arrowright", up: "arrowup", down: "arrowdown", spacebar: "space", " ": "space" };

export interface KeyPress {
  modifiers: number;
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  text?: string;
}

export function readKeys(combo: string): KeyPress | null {
  // "Control++" means the plus key.
  const parts = combo === "+" ? ["+"] : combo.replace(/\+\+$/, "+Plus").split("+").map((part) => part.trim() || part);
  const last = parts.pop();
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part.toLowerCase()];
    if (!bit) return null;
    modifiers |= bit;
  }
  if (!last) return null;
  const plain = last === "Plus" ? "+" : last;
  const named = NAMED[ALIASES[plain.toLowerCase()] ?? plain.toLowerCase()];
  // A key with Control or Meta is a command and writes nothing.
  const writes = (modifiers & 6) === 0;
  if (named) return { modifiers, key: named.key, code: named.code, windowsVirtualKeyCode: named.at, ...(named.text && writes ? { text: named.text } : {}) };
  const f = /^f([1-9]|1[0-2])$/i.exec(plain);
  if (f) return { modifiers, key: plain.toUpperCase(), code: plain.toUpperCase(), windowsVirtualKeyCode: 111 + Number(f[1]) };
  if ([...plain].length !== 1) return null;
  const key = modifiers & 8 ? plain.toUpperCase() : plain;
  const upper = plain.toUpperCase();
  const code = /[A-Z]/.test(upper) ? `Key${upper}` : /\d/.test(upper) ? `Digit${upper}` : "";
  return { modifiers, key, code, windowsVirtualKeyCode: code ? upper.charCodeAt(0) : 0, ...(writes ? { text: key } : {}) };
}
