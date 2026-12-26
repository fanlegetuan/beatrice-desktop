/**
 * EffortSlider — Reasoning effort slider for ModelSelector footer and ModelConfigFlyout.
 *
 * Ported from upstream `components/ui/effort-slider.tsx` + `effort-slider.css`:
 *   - Header row: `effortLabel` (`FONT.xs`, `cmd-palette-item-meta`) left; active stop label (`WEIGHT.semibold`,
 *     `model-item-text`) right with recommendation tooltip (`{label} · {recommended}`).
 *   - 20px pill track (`slider-track`), tier-colored fill (`effort-tier-*` token from `generated-themes.ts`),
 *     20px circular thumb (`chipRaised` shadow), interactive drag/click/keyboard via `nsh/base` `Slider`
 *     (commits on release `onChangeEnd` so dragging across stops never fires multiple writes), plus
 *     discrete stop pips along the bottom for one-tap precision & accessibility.
 */
import { signal, Text, View } from "nsh";
import { Button, Slider } from "nsh/base";
import { tr } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { beatriceTooltip } from "../ui";
import { effortTierColorToken, type Effort } from "./unifiedModelSelectionModel";

export interface EffortSliderProps {
  stops: readonly Effort[];
  value: Effort | null;
  recommended?: Effort | null;
  labelOf: (effort: Effort) => string;
  onChange: (effort: Effort) => void;
  disabled?: boolean;
  testID?: string;
}

export function EffortSlider(props: EffortSliderProps) {
  const previewIndex = signal<number | null>(null);
  const tokens = () => activeTheme().tokens;

  const lastIndex = () => Math.max(0, props.stops.length - 1);
  const committedIndex = () => {
    const idx = props.value ? props.stops.indexOf(props.value) : -1;
    return Math.max(0, idx);
  };
  const activeIndex = () => {
    const p = previewIndex();
    const raw = p === null ? committedIndex() : p;
    return Math.min(lastIndex(), Math.max(0, Math.round(raw)));
  };
  const activeStop = () => props.stops[activeIndex()] ?? props.stops[0];
  const label = () => {
    const stop = activeStop();
    return stop ? props.labelOf(stop) : "";
  };
  const recommendationTip = () => {
    const stop = activeStop();
    if (!stop || !props.recommended || stop !== props.recommended) return undefined;
    return `${props.labelOf(stop)} · ${tr("newChat.modelSelector.unified.recommended")}`;
  };
  const isTopTier = () => activeStop() === "max" || activeStop() === "ultra";
  const fillColor = () =>
    themeColor(effortTierColorToken(activeStop()), tokens().accentBg);
  // Upstream `effort-slider.css:3,12,29-33`: cyan-to-blue gradient ribbon (top-tier adds violet/magenta).
  const ribbonGradient = () =>
    isTopTier()
      ? "linear-gradient(171deg, rgba(180,235,255,0) 41%, rgba(180,235,255,0.32) 47%, rgba(255,255,255,0.5) 49%, rgba(219,213,255,0.2) 52%, rgba(219,213,255,0) 64%), linear-gradient(100deg, #06798e, #12bdd2 24%, #5766ff 60%, #a34cf2 82%, #ea84fc)"
      : "linear-gradient(171deg, rgba(180,235,255,0) 41%, rgba(180,235,255,0.32) 47%, rgba(255,255,255,0.5) 49%, rgba(219,213,255,0.2) 52%, rgba(219,213,255,0) 64%), linear-gradient(100deg, #087c9e, #15b8d7 43%, #586dff)";

  function commitIndex(idx: number): void {
    const clamped = Math.min(lastIndex(), Math.max(0, Math.round(idx)));
    const next = props.stops[clamped];
    if (next && next !== props.value) {
      props.onChange(next);
    }
  }

  return (
    <View
      testID={props.testID}
      style={{
        flex: 1,
        minWidth: 0,
        opacity: props.disabled ? 0.5 : 1,
        gap: SPACE["1"],
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: SPACE["2"],
        }}
      >
        <Text
          style={{
            fontSize: FONT.xs,
            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
          }}
        >
          {tr("newChat.modelSelector.effortLabel")}
        </Text>
        <View tooltip={recommendationTip() ? beatriceTooltip(recommendationTip()!, undefined, "top") : undefined}>
          <Text
            testID={props.testID ? `${props.testID}-value` : undefined}
            style={{
              fontSize: FONT.xs,
              fontWeight: WEIGHT.semibold,
              color: themeColor("model-item-text", tokens().textPrimary),
            }}
          >
            {label()}
          </Text>
        </View>
      </View>

      <View style={{ position: "relative", height: SPACE["8"], justifyContent: "center" }}>
        <Slider
          testID={props.testID ? `${props.testID}-slider` : undefined}
          min={0}
          max={Math.max(1, lastIndex())}
          step={1}
          value={activeIndex()}
          disabled={props.disabled}
          accessibilityLabel={tr("newChat.modelSelector.effortLabel")}
          onChange={({ value }) => {
            if (props.disabled) return;
            const num = Array.isArray(value) ? value[0] : value;
            previewIndex.set(Math.round(num));
          }}
          onChangeEnd={({ value }) => {
            previewIndex.set(null);
            if (props.disabled) return;
            const num = Array.isArray(value) ? value[0] : value;
            commitIndex(num);
          }}
          trackStyle={{
            height: SPACE["8"],
            justifyContent: "center",
          }}
          indicatorStyle={{
            height: 20,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("slider-track", "#9a9a98"),
          }}
          rangeStyle={{
            height: 20,
            borderRadius: RADIUS.full,
            backgroundColor: fillColor(),
            backgroundImage: ribbonGradient(),
          }}
          thumbStyle={{
            width: 20,
            height: 20,
            borderRadius: RADIUS.full,
            backgroundColor: "#f7f5ff",
            backgroundImage: "linear-gradient(145deg, #ffffff, #ded7ff)",
            borderWidth: 1.5,
            borderColor: isTopTier() ? "#cf9aff" : "#69a9ff",
            boxShadow: themeShadow("chipRaised"),
          }}
        />

        {/* Upstream `effort-slider.css:37-47`: inset 2×8px vertical tick marks inside the 20px track + accessible stop tap targets */}
        <If when={props.stops.length > 1}>
          <View
            testID={props.testID ? `${props.testID}-ticks` : undefined}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 6,
              height: 20,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              pointerEvents: "box-none",
            }}
          >
            <Each of={props.stops} key={(s) => s}>
              {(stop, idx) => {
                const isCurrent = () => idx() === activeIndex();
                return (
                  <Button
                    testID={props.testID ? `${props.testID}-stop-${stop()}` : undefined}
                    disabled={props.disabled}
                    accessibilityLabel={props.labelOf(stop())}
                    onPress={() => {
                      if (!props.disabled) commitIndex(idx());
                    }}
                    style={{
                      width: 14,
                      height: 20,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: "transparent",
                    }}
                  >
                    <If when={!isCurrent()}>
                      <View
                        style={{
                          width: 2,
                          height: 8,
                          borderRadius: 1,
                          backgroundColor: "rgba(15, 22, 51, 0.26)",
                        }}
                      />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
