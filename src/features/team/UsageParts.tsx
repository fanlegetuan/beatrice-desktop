/**
 * [INPUT]:  Titles, figures and the daily counts of a usage page.
 * [OUTPUT]: `UsageCard`, `UsageFigure`; `UsageErrorBars`: failed runs by day or week, the one under the pointer in a small panel.
 * [POS]:    `src/features/team/`. Upstream: `pages/UsagePage.tsx` (`Card`, `Kpi`), `usage/BarChart.tsx`.
 */
import { Text, View, computed, signal, type JSX } from "nsh";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";
import { niceUsageScale, type UsageBucket } from "./orgPagesModel";

/** As high as the switch some cards have in their head. */
const HEAD_HEIGHT = 26;

export function UsageCard(props: { testID?: string; title: string; note?: string; actions?: JSX.Element; fill?: boolean; children?: JSX.Element }): JSX.Element {
  return (
    <View
      testID={props.testID}
      style={{ ...(props.fill ? { flex: 1, minWidth: 0 } : {}), padding: SPACE["4"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), gap: SPACE["3"] }}
    >
      <View style={{ minHeight: props.actions ? HEAD_HEIGHT : 21, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, lineHeight: 21, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.title}</Text>
        <If when={props.note}>
          <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{props.note}</Text>
        </If>
        <View style={{ flex: 1 }} />
        {props.actions}
      </View>
      {props.children}
    </View>
  );
}

export function UsageFigure(props: { label: string; value: string; note?: string }): JSX.Element {
  return (
    <View style={{ flex: 1, minWidth: 0, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, backgroundColor: paint.chip(), gap: 2 }}>
      <Text style={{ fontVariant: ["tabular-nums"], fontSize: FONT.base, fontWeight: WEIGHT.medium, lineHeight: 22.4, color: paint.primary() }}>{props.value}</Text>
      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: paint.secondary() }}>{props.label}</Text>
      <If when={props.note}>
        <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary() }}>{props.note}</Text>
      </If>
    </View>
  );
}

const PLOT_HEIGHT = 140;
const AXIS_WIDTH = 35;
const TICK_HEIGHT = 12;
const DATE_WIDTH = 35;

export function UsageErrorBars(props: { buckets: readonly UsageBucket[]; emptyText: string }): JSX.Element {
  const hovered = signal<number | null>(null);
  const width = signal(0);
  const scale = computed(() => niceUsageScale(Math.max(0, ...props.buckets.map((bucket) => bucket.value)), true));
  const heightOf = (value: number) => (scale().top > 0 ? Math.round((value / scale().top) * PLOT_HEIGHT) : 0);
  /** The middle of a bar, as a share of the width. */
  const middle = (index: number) => (index + 0.5) / Math.max(1, props.buckets.length);
  const dated = () => [...new Set([0, Math.floor((props.buckets.length - 1) / 2), props.buckets.length - 1])].filter((index) => props.buckets[index]);
  const dateLeft = (index: number) => Math.max(0, Math.min(middle(index) * width() - DATE_WIDTH / 2, width() - DATE_WIDTH));
  const shown = () => {
    const index = hovered();
    const bucket = index === null ? undefined : props.buckets[index];
    return bucket && index !== null ? { bucket, at: middle(index) } : null;
  };
  const tipColor = () => themeColor("tooltip-text", activeTheme().tokens.textPrimary);

  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <If when={scale().ticks.length > 0}>
        <View style={{ width: AXIS_WIDTH, height: PLOT_HEIGHT, position: "relative", flexShrink: 0 }}>
          <Each of={scale().ticks} key={(tick) => String(tick)}>
            {(tick) => (
              <Text style={{ position: "absolute", right: 0, top: PLOT_HEIGHT - heightOf(tick()) - TICK_HEIGHT / 2, fontVariant: ["tabular-nums"], fontSize: FONT["11"], lineHeight: TICK_HEIGHT, color: paint.tertiary() }}>{String(tick())}</Text>
            )}
          </Each>
        </View>
      </If>
      <View
        onLayout={({ bounds }) => {
          const next = Math.floor(bounds.size.width);
          if (next !== width()) width.set(next);
        }}
        style={{ flex: 1, minWidth: 0 }}
      >
        <View onMouseLeave={() => hovered.set(null)} style={{ height: PLOT_HEIGHT, position: "relative" }}>
          <Each of={scale().ticks} key={(tick) => String(tick)}>
            {(tick) => <View style={{ position: "absolute", left: 0, right: 0, bottom: heightOf(tick()), height: 1, opacity: 0.5, backgroundColor: paint.border() }} />}
          </Each>
          <View style={{ height: PLOT_HEIGHT, flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
            <Each of={props.buckets} key={(bucket) => bucket.key}>
              {(bucket, index) => (
                <View onMouseEnter={() => hovered.set(index())} style={{ flex: 1, minWidth: 0, height: PLOT_HEIGHT, alignItems: "center", justifyContent: "flex-end" }}>
                  <View
                    testID={`team-errors-bar-${bucket().key}`}
                    style={{
                      width: "100%",
                      maxWidth: 28,
                      height: bucket().value > 0 ? Math.max(3, heightOf(bucket().value)) : 2,
                      borderRadius: 2,
                      backgroundColor: bucket().value > 0 ? paint.error() : paint.chip(),
                      opacity: hovered() === null || hovered() === index() ? 1 : 0.55,
                    }}
                  />
                </View>
              )}
            </Each>
          </View>
          <If when={scale().top === 0}>
            <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
              <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{props.emptyText}</Text>
            </View>
          </If>
          <If when={shown()}>
            {(tip) => (
              <View
                testID="team-errors-bar-tip"
                style={{
                  position: "absolute",
                  top: 0,
                  ...(tip().at > 0.5 ? { right: (1 - tip().at) * width() + 10 } : { left: tip().at * width() + 10 }),
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["2.5"],
                  borderRadius: RADIUS.xl,
                  backgroundColor: themeColor("tooltip-bg", activeTheme().tokens.surfaceElevated),
                  gap: 6,
                  pointerEvents: "none",
                }}
              >
                <Text style={{ fontSize: FONT["11"], lineHeight: 11, color: tipColor(), opacity: 0.6 }}>{tip().bucket.key}</Text>
                <Text style={{ fontVariant: ["tabular-nums"], fontSize: FONT.base, fontWeight: WEIGHT.medium, lineHeight: 16, color: tipColor() }}>{String(tip().bucket.value)}</Text>
              </View>
            )}
          </If>
        </View>
        <View style={{ height: 14, marginTop: 6, position: "relative" }}>
          <Each of={dated()} key={(index) => String(index)}>
            {(index) => (
              <Text style={{ position: "absolute", top: 0, left: dateLeft(index()), width: DATE_WIDTH, textAlign: "center", fontVariant: ["tabular-nums"], fontSize: FONT["11"], lineHeight: 14, color: paint.tertiary(), numberOfLines: 1 }}>
                {props.buckets[index()]?.label ?? ""}
              </Text>
            )}
          </Each>
        </View>
      </View>
    </View>
  );
}
