/**
 * [INPUT]:  Attention tone labels (`done` | `awaiting` | `error`).
 * [OUTPUT]: Shared `DotTone` type, priority ranking, color-token map, and `aggregateAttentionTone`.
 * [POS]:    `src/state/`, shared by `railPanelStore` and `AttentionDot`.
 */
import type { BeatriceColorKey } from "../theme/generated-themes";

export type DotTone = "done" | "awaiting" | "error";

export const ATTENTION_TONE_RANK: Readonly<Record<DotTone, number>> = {
  error: 3,
  awaiting: 2,
  done: 1,
};

export const ATTENTION_TONE_COLOR_KEY: Readonly<Record<DotTone, BeatriceColorKey>> = {
  done: "card-status-done",
  awaiting: "card-status-awaiting",
  error: "card-status-error",
};

/** Pick the highest-priority attention tone (error > awaiting > done) from a list. */
export function aggregateAttentionTone(
  tones: ReadonlyArray<DotTone | null | undefined>,
): DotTone | null {
  let best: DotTone | null = null;
  for (const tone of tones) {
    if (!tone) continue;
    if (!best || ATTENTION_TONE_RANK[tone] > ATTENTION_TONE_RANK[best]) {
      best = tone;
    }
  }
  return best;
}
