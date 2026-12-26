/**
 * [INPUT]:  Thirty days of usage, split by model.
 * [OUTPUT]: The daily bars with their axis; the day under the pointer shows its models in a small panel.
 * [POS]:    `src/features/settings/usage/`. Upstream: `UsageTokenBars.tsx`, `UsageBarsTooltip.tsx`.
 */
import { Text, View, computed, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { formatCompactTokens } from "../../../components/new-chat/usageDashboardModel";
import { currentLocale, tr, trCount, trVars } from "../../../i18n";
import { themeShadow } from "../../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { paint } from "../SettingsKit";
import { axisTicks, modelColor, shiftDay, type UsageBar } from "./usageHistoryModel";

const HEIGHT = 96;
const TIP_WIDTH = 260;
const TIP_ROWS = 6;

const share = (tokens: number, total: number): string => {
  const percent = (tokens / total) * 100;
  return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
};

function DayTip(props: { bar: UsageBar; dark: boolean }): JSX.Element {
  const color = () => themeColor("tooltip-text", activeTheme().tokens.textPrimary);
  const sorted = () => [...props.bar.parts].sort((a, b) => b.tokens - a.tokens);
  const rest = () => sorted().slice(TIP_ROWS);
  const restTokens = () => rest().reduce((sum, part) => sum + part.tokens, 0);
  const rows = () => [
    ...sorted()
      .slice(0, TIP_ROWS)
      .map((part) => ({ label: part.label, tokens: part.tokens, color: modelColor(part.rank, props.dark) })),
    ...(rest().length > 0
      ? [
          {
            label: trCount("usageHistory.daily.tooltip.more", rest().length),
            tokens: restTokens(),
            color: themeColor("text-tertiary", activeTheme().tokens.textTertiary),
          },
        ]
      : []),
  ];
  const [year, month, day] = props.bar.day.split("-").map(Number);
  const date = new Date(year!, month! - 1, day!).toLocaleDateString(currentLocale(), { year: "numeric", month: "short", day: "numeric", weekday: "short" });
  return (
    <View
      testID="usage-bars-tooltip"
      style={{
        width: TIP_WIDTH,
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2.5"],
        borderRadius: RADIUS.xl,
        backgroundColor: themeColor("tooltip-bg", activeTheme().tokens.surfaceElevated),
        boxShadow: themeShadow("menu"),
        gap: SPACE["2"],
      }}
    >
      <Text style={{ fontSize: FONT["11"], color: color(), opacity: 0.6 }}>{date}</Text>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["1"] }}>
        <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.medium, color: color() }}>{props.bar.tokens > 0 ? formatCompactTokens(props.bar.tokens) : "0"}</Text>
        <Text style={{ fontSize: FONT["11"], color: color(), opacity: 0.6 }}>{tr("usageHistory.daily.tooltip.unit")}</Text>
      </View>
      <If
        when={props.bar.tokens > 0}
        else={<Text style={{ fontSize: FONT.xs, color: color(), opacity: 0.6 }}>{tr("usageHistory.heatmap.emptyCell")}</Text>}
      >
        <View style={{ height: 4, borderRadius: 2, overflow: "hidden", flexDirection: "row", gap: 1 }}>
          <Each of={rows()} key="index">
            {(row) => <View style={{ height: 4, flexGrow: row().tokens / props.bar.tokens, flexBasis: 0, backgroundColor: row().color }} />}
          </Each>
        </View>
        <Each of={rows()} key="index">
          {(row) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <View style={{ width: 8, height: 8, borderRadius: 2, flexShrink: 0, backgroundColor: row().color }} />
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: color(), opacity: 0.8, numberOfLines: 1, textOverflow: "ellipsis" }}>{row().label}</Text>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: color() }}>{formatCompactTokens(row().tokens)}</Text>
              <Text style={{ width: 32, textAlign: "right", fontSize: FONT.xs, color: color(), opacity: 0.5 }}>{share(row().tokens, props.bar.tokens)}</Text>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

export function UsageBars(props: {
  bars: readonly UsageBar[];
  selectedDay: string | null;
  /** The last seven days stand out. */
  recentWeek: boolean;
  onPickDay: (day: string) => void;
}): JSX.Element {
  const hovered = signal<string | null>(null);
  const width = signal(0);
  const dark = () => activeTheme().type === "dark";
  const max = computed(() => Math.max(...props.bars.map((bar) => bar.tokens), 0));
  const ticks = () => axisTicks(max());
  const at = (tokens: number) => Math.round((tokens / Math.max(1, max())) * HEIGHT);
  const weekStart = () => shiftDay(props.bars.at(-1)?.day ?? "", -6);
  const marked = () => props.selectedDay !== null || props.recentWeek;
  const stands = (day: string) => (props.selectedDay ? props.selectedDay === day : props.recentWeek && day >= weekStart());
  const hoveredBar = () => props.bars.find((bar) => bar.day === hovered()) ?? null;
  const tipLeft = () => {
    const step = width() / Math.max(1, props.bars.length);
    const middle = (props.bars.findIndex((bar) => bar.day === hovered()) + 0.5) * step;
    return Math.max(0, Math.min(middle - TIP_WIDTH / 2, width() - TIP_WIDTH));
  };
  return (
    <View style={{ height: HEIGHT, flexDirection: "row", gap: 6 }}>
      <If when={ticks().length > 0}>
        <View style={{ width: 36, flexShrink: 0, position: "relative" }}>
          <Each of={ticks()} key={(tick) => String(tick)}>
            {(tick) => (
              <View style={{ position: "absolute", right: 0, bottom: Math.max(0, at(tick()) - 7) }}>
                <Text style={{ fontSize: FONT["11"], lineHeight: 14, color: paint.tertiary() }}>{formatCompactTokens(tick())}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View
        onLayout={({ bounds }) => {
          const next = Math.floor(bounds.size.width);
          if (next !== width()) width.set(next);
        }}
        onMouseLeave={() => hovered.set(null)}
        style={{ position: "relative", flex: 1, minWidth: 0, height: HEIGHT }}
      >
        <Each of={ticks()} key={(tick) => String(tick)}>
          {(tick) => <View style={{ position: "absolute", left: 0, right: 0, bottom: at(tick()), height: 1, opacity: 0.5, backgroundColor: paint.border() }} />}
        </Each>
        <View style={{ height: HEIGHT, flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
          <Each of={props.bars} key={(bar) => bar.day}>
            {(bar) => {
              const tall = () => (bar().tokens > 0 ? Math.max(3, at(bar().tokens)) : 2);
              return (
                <Button
                  testID={`usage-bar-${bar().day}`}
                  accessibilityLabel={`${bar().day} · ${
                    bar().tokens > 0 ? trVars("usageDashboard.tokensOnly", { tokens: formatCompactTokens(bar().tokens) }) : tr("usageHistory.heatmap.emptyCell")
                  }`}
                  onMouseEnter={() => hovered.set(bar().day)}
                  onPress={() => props.onPickDay(bar().day)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: HEIGHT,
                    justifyContent: "flex-end",
                    alignItems: "stretch",
                    opacity: hovered() === bar().day || !marked() || stands(bar().day) ? 1 : 0.45,
                  }}
                >
                  <View
                    style={{
                      height: tall(),
                      borderRadius: 2,
                      overflow: "hidden",
                      flexDirection: "column-reverse",
                      backgroundColor: bar().parts.length === 0 ? paint.chip() : "transparent",
                    }}
                  >
                    <Each of={bar().parts} key={(part) => String(part.rank)}>
                      {(part) => <View style={{ height: (part().tokens / bar().tokens) * tall(), backgroundColor: modelColor(part().rank, dark()) }} />}
                    </Each>
                  </View>
                </Button>
              );
            }}
          </Each>
        </View>
        <If when={hoveredBar()}>
          {(bar) => (
            <View style={{ position: "absolute", left: tipLeft(), bottom: HEIGHT + 8, pointerEvents: "none" }}>
              <DayTip bar={bar()} dark={dark()} />
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
