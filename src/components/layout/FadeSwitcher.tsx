/**
 * FadeSwitcher — F4 220ms opacity-only route transition wrapper with reduced-motion bypass.
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/layout/FadeSwitcher.tsx`
 */
import { View, cleanup, createMotion, effect, reduceMotion, type JSX } from "nsh";
import { FADE_SWITCHER_DURATION_MS } from "./chromeLayoutModel";

export interface FadeSwitcherProps {
  /** Changing this key triggers a 220ms opacity 0 -> 1 fade (interrupting any in-flight fade). */
  routeKey: string;
  testID?: string;
  children?: JSX.Element;
}

export function FadeSwitcher(props: FadeSwitcherProps) {
  const motion = createMotion();
  let lastKey: string | null = null;

  effect(() => {
    const key = props.routeKey;
    const reduced = reduceMotion();
    if (lastKey === null) {
      lastKey = key;
      return;
    }
    if (key === lastKey) return;
    lastKey = key;
    if (reduced) {
      motion.reset();
      return;
    }
    void motion.play({
      duration: FADE_SWITCHER_DURATION_MS,
      easing: "easeOut",
      keyframes: { opacity: [0, 1] },
    });
  });

  cleanup(() => {
    motion.stop();
  });

  return (
    <View
      testID={props.testID ?? "fade-switcher"}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
        ...motion.style,
      }}
    >
      {props.children}
    </View>
  );
}
