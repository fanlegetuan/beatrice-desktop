/**
 * AttentionDot — unified attention indicator dot across sidebar rows, pinned tiles,
 * rail section buttons, and project rows.
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/sidebar/AttentionDot.tsx`
 *
 * Semantics (3 tones, theme-tokenized):
 *   - `done` (default): `card-status-done` (green — unread completed result)
 *   - `awaiting`: `card-status-awaiting` (blue — awaiting user permission / question / plan review)
 *   - `error`: `card-status-error` (red — terminated error)
 *
 * Motion:
 *   - `breathing = true` uses NSH native compositor-only `animationName: "pulse"` for single
 *     unread sessions, automatically disabled under `reduceMotion()`.
 *   - `breathing = false` (default) stays static for aggregate entry badges.
 */
import { View, reduceMotion, type ViewStyle } from "nsh";
import {
  ATTENTION_TONE_COLOR_KEY,
  ATTENTION_TONE_RANK,
  aggregateAttentionTone,
  type DotTone,
} from "../../state/attentionToneModel";
import { RADIUS } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export { ATTENTION_TONE_COLOR_KEY, ATTENTION_TONE_RANK, aggregateAttentionTone, type DotTone };

export interface AttentionDotProps {
  /** True for single-session unread breathing pulse; false (default) for static aggregate badges. */
  breathing?: boolean;
  /** Diameter in px (default 6; rail project/session tiles use 5). */
  size?: number;
  /** Semantic tone: done (green, default), awaiting (blue), or error (red). */
  tone?: DotTone;
  testID?: string;
  style?: ViewStyle;
}

export function AttentionDot(props: AttentionDotProps) {
  const tokens = () => activeTheme().tokens;
  const tone = (): DotTone => props.tone ?? "done";
  const size = () => props.size ?? 6;
  const shouldBreathe = () => Boolean(props.breathing) && !reduceMotion();

  const fallbackColor = () => {
    const t = tone();
    if (t === "error") return tokens().destructive;
    if (t === "awaiting") return tokens().info;
    return tokens().success;
  };

  return (
    <View
      testID={props.testID}
      style={{
        width: size(),
        height: size(),
        borderRadius: RADIUS.full,
        flexShrink: 0,
        backgroundColor: themeColor(ATTENTION_TONE_COLOR_KEY[tone()], fallbackColor()),
        animationName: shouldBreathe() ? "pulse" : "none",
        animationDuration: shouldBreathe() ? 1800 : undefined,
        animationIterationCount: shouldBreathe() ? "infinite" : undefined,
        ...props.style,
      }}
    />
  );
}
