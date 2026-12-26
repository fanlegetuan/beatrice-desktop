/**
 * [OUTPUT]: `toOklab`, `fromOklab`; `blendInto`: what `color-mix(in oklch, color share, ground)` gives over a ground that is nearly grey.
 * [POS]:    `src/theme/`, a leaf. Colours are `#rrggbb`.
 */
export type Oklab = readonly [light: number, a: number, b: number];

export function toOklab(hex: string): Oklab {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function fromOklab([light, a, b]: Oklab): string {
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return `#${[
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
    .map((value) => {
      const clamped = Math.min(1, Math.max(0, value));
      const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255).toString(16).padStart(2, "0");
    })
    .join("")}`;
}

/** Keeps the hue: Chromium takes a ground this grey to have none. */
export function blendInto(color: string, ground: string, share: number): string {
  if (![color, ground].every((hex) => /^#[0-9a-f]{6}/i.test(hex))) return color;
  const [from, to] = [toOklab(color), toOklab(ground)];
  const strength = Math.hypot(from[1], from[2]);
  if (strength === 0) return color;
  const mixed = strength * share + Math.hypot(to[1], to[2]) * (1 - share);
  return fromOklab([from[0] * share + to[0] * (1 - share), (from[1] / strength) * mixed, (from[2] / strength) * mixed]);
}
