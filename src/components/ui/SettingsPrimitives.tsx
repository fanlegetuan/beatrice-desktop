/**
 * [INPUT]:  Theme tokens, icon glyphs, and button props.
 * [OUTPUT]: Shared L3 semantic color accessors (`paint`), `SpinningIcon`, and `PillButton` / `PillTone`,
 *           re-exported by `src/features/settings/SettingsKit.tsx`.
 * [POS]:    `src/components/ui/`, canonical L3 home shared across settings, dialogs, and chrome.
 */
import { Text, View, createMotion, effect, reduceMotion, type JSX } from "nsh";
import { Button } from "nsh/base";
import { MOTION, FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { beatriceTooltip } from "./AppTooltip";

const t = () => activeTheme().tokens;

export const paint = {
  title: () => themeColor("settings-section-title", t().textPrimary),
  desc: () => themeColor("settings-section-desc", t().textSecondary),
  label: () => themeColor("settings-section-sublabel", t().textPrimary),
  primary: () => themeColor("text-primary", t().textPrimary),
  secondary: () => themeColor("text-secondary", t().textSecondary),
  tertiary: () => themeColor("text-tertiary", t().textTertiary),
  border: () => themeColor("border-default", t().borderDefault),
  cardBorder: () => themeColor("settings-theme-card-border", t().borderSubtle),
  card: () => withWallpaperGlass(themeColor("settings-theme-card-bg", t().surfaceCard)),
  inputBorder: () => themeColor("settings-input-border", t().borderDefault),
  hover: () => themeColor("surface-hover", t().surfaceHover),
  chip: () => themeColor("surface-chip", t().surfaceChip),
  elevated: () => themeColor("surface-elevated", t().surfaceElevated),
  error: () => themeColor("error-fg", t().destructive),
  success: () => t().success,
  warning: () => themeColor("warning-fg", t().warning),
  focus: () => themeColor("focus-ring", t().accentBg),
};

export function SpinningIcon(props: {
  icon?: IconName;
  size: number;
  spinning: boolean;
  color?: string;
  label?: string;
}): JSX.Element {
  const motion = createMotion();
  effect(() => {
    if (!props.spinning || reduceMotion()) {
      motion.stop();
      return undefined;
    }
    void motion.play("spin", { duration: MOTION.spinnerCycle, iterations: "infinite" });
    return () => motion.stop();
  });
  return (
    <View
      tooltip={props.label ? beatriceTooltip(props.label) : undefined}
      style={{ width: props.size, height: props.size, flexShrink: 0, ...motion.style }}
    >
      <Icon name={props.icon ?? "loader-circle"} size={props.size} color={props.color ?? paint.tertiary()} />
    </View>
  );
}

export type PillTone = "primary" | "secondary" | "cta" | "quiet" | "danger" | "danger-solid";

const PILL_HEIGHT = { xs: 24, sm: 28, md: 32, lg: 36 } as const;

export function PillButton(props: {
  testID?: string;
  label: string;
  icon?: IconName;
  tone?: PillTone;
  size?: keyof typeof PILL_HEIGHT;
  disabled?: boolean;
  /** Shown while disabled. */
  reason?: string;
  loading?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
}): JSX.Element {
  const tone = () => props.tone ?? "secondary";
  const color = () =>
    tone() === "danger-solid"
      ? "#ffffff"
      : tone() === "cta"
      ? themeColor("accent-pure-cta-fg", t().accentFg)
      : tone() === "danger"
        ? themeColor("error-fg", t().destructive)
        : tone() === "quiet"
          ? paint.secondary()
          : paint.primary();
  const blocked = () => Boolean(props.disabled || props.loading);
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      tooltip={props.disabled && props.reason ? beatriceTooltip(props.reason) : undefined}
      disabled={blocked()}
      onPress={props.onPress}
      hoverStyle={blocked() ? undefined : tone() === "cta" || tone() === "danger-solid" ? { opacity: 0.9 } : { backgroundColor: paint.hover() }}
      style={{
        height: PILL_HEIGHT[props.size ?? "md"],
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: tone() === "secondary" ? 1 : 0,
        borderColor: paint.border(),
        backgroundColor:
          tone() === "danger-solid"
            ? t().destructive
            : tone() === "cta"
            ? themeColor("accent-cta-bg-pure", t().accentBg)
            : tone() === "primary"
              ? paint.chip()
              : tone() === "secondary"
                ? paint.elevated()
                : "transparent",
        opacity: blocked() ? 0.6 : 1,
      }}
    >
      <If when={props.loading || props.icon}>
        <SpinningIcon icon={props.loading ? "loader-circle" : props.icon} size={14} spinning={Boolean(props.loading)} color={color()} />
      </If>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: color(), numberOfLines: 1 }}>{props.label}</Text>
    </Button>
  );
}
