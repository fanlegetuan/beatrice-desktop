/**
 * [INPUT]:  Unknown values, non-negative numbers, and numeric bounds.
 * [OUTPUT]: Shared type guards and pure value helpers (`isRecord`, `pad2`, `clamp`).
 * [POS]:    `src/utils/` (L6 pure leaf utilities).
 */

/** Narrow an unknown value to a non-null, non-array plain object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Zero-pad a non-negative integer to at least two digits (clamped at 0 and floored). */
export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

/** Clamp `value` into `[min, max]`, returning `min` if `max < min`. */
export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}
