/**
 * Lightweight list windowing helpers for keeping long message streams,
 * large workspace directories, and big issue lists responsive without full DOM explosion.
 */
export interface WindowSliceResult<T> {
  visible: T[];
  hiddenCount: number;
}

/** Keeps the first `limit` items (head window) — ideal for directories & issue lists. */
export function sliceHeadWindow<T>(items: readonly T[], limit: number): WindowSliceResult<T> {
  const safeLimit = Math.max(1, Math.floor(limit));
  if (items.length <= safeLimit) {
    return { visible: [...items], hiddenCount: 0 };
  }
  return { visible: items.slice(0, safeLimit), hiddenCount: items.length - safeLimit };
}
