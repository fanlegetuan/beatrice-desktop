/**
 * [OUTPUT]: `blend`: what `color-mix(in srgb, a share, b)` gives for two colours as `#rrggbb`; `fade`: a colour let through to `share`.
 * [POS]:    `src/theme/`, a leaf.
 */
const channels = (color: string): number[] | null => {
  const hex = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color)?.[1];
  return hex ? [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) : null;
};
const two = (value: number): string => Math.round(value).toString(16).padStart(2, "0");

export function blend(a: string, b: string, share: number): string {
  const [from, to] = [channels(a), channels(b)];
  return from && to ? `#${from.map((value, at) => two(value * share + to[at]! * (1 - share))).join("")}` : a;
}

export const fade = (color: string, share: number): string => (channels(color) ? `${color.slice(0, 7)}${two(share * 255)}` : color);

/** Behind `==highlighted==` text, dark or light. */
export const HIGHLIGHT_COLOR = fade("#facc15", 0.45);
