/**
 * [INPUT]:  How many rows or cards to hold the place of.
 * [OUTPUT]: `SkeletonRows`, `SkeletonBars`, `SkeletonCards`: what a page shows while its list is read for the first time.
 * [POS]:    `src/features/team/`. Upstream: `components/LoadStates.tsx`, `ProjectsSkeleton` in `pages/ProjectsPage.tsx`.
 */
import { View, createMotion, effect, reduceMotion, type DimensionValue, type JSX } from "nsh";
import { tr } from "../../i18n";
import { MOTION, RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";

const PULSE = { keyframes: { opacity: [1, 0.5, 1] }, duration: 2000, iterations: "infinite" as const, frameRate: 24 };
const FADE_IN = { keyframes: { opacity: [0, 1] }, duration: MOTION.base, delay: MOTION.fast };

function Bar(props: { width: DimensionValue; height: number; radius?: number }): JSX.Element {
  return <View style={{ width: props.width, height: props.height, flexShrink: 0, borderRadius: props.radius ?? RADIUS.md, backgroundColor: paint.hover() }} />;
}

/** Comes in after a moment only, so that what is there soon does not flash. */
function Skeleton(props: { testID?: string; children: JSX.Element }): JSX.Element {
  const still = reduceMotion();
  const entrance = createMotion({ initial: { opacity: still ? 1 : 0 } });
  const pulse = createMotion();
  effect(() => {
    if (still) return undefined;
    void entrance.play(FADE_IN);
    void pulse.play(PULSE);
    return () => {
      entrance.stop();
      pulse.stop();
    };
  });
  return (
    <View testID={props.testID} accessibilityLabel={tr("teamEmployees.common.loading")} style={{ width: "100%", opacity: entrance.opacity }}>
      <View style={{ width: "100%", opacity: pulse.opacity }}>{props.children}</View>
    </View>
  );
}

export function SkeletonRows(props: { testID?: string; rows: number; bare?: boolean }): JSX.Element {
  return (
    <Skeleton testID={props.testID}>
      <View style={{ width: "100%", gap: SPACE["3"], padding: props.bare ? 0 : SPACE["4"] }}>
        {Array.from({ length: props.rows }, (_, i) => (
          <View style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Bar width={20} height={20} />
            <Bar width={`${40 + ((i * 17) % 35)}%`} height={14} />
            <View style={{ flex: 1 }} />
            <Bar width={64} height={14} />
          </View>
        ))}
      </View>
    </Skeleton>
  );
}

export function SkeletonBars(props: { testID?: string; rows: number }): JSX.Element {
  return (
    <Skeleton testID={props.testID}>
      <View style={{ width: "100%", gap: SPACE["2"] }}>
        {Array.from({ length: props.rows }, () => (
          <Bar width="100%" height={44} />
        ))}
      </View>
    </Skeleton>
  );
}

export function SkeletonCards(props: { testID?: string; cards: number }): JSX.Element {
  return (
    <Skeleton testID={props.testID}>
      <View style={{ width: "100%", flexDirection: "row", flexWrap: "wrap", gap: SPACE["3"] }}>
        {Array.from({ length: props.cards }, () => (
          <View style={{ minWidth: 240, flexGrow: 1, flexBasis: 240, gap: SPACE["2"], padding: SPACE["3"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border() }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <Bar width={32} height={32} />
              <Bar width="60%" height={16} />
            </View>
            <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
              <Bar width={64} height={20} />
              <Bar width={80} height={20} />
            </View>
          </View>
        ))}
      </View>
    </Skeleton>
  );
}
