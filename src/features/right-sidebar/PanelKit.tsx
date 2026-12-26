/**
 * [INPUT]:  Theme tokens and icons.
 * [OUTPUT]: The small parts every right-sidebar panel is made of: colours, spinner, icon button, count of things,
 *           panel and detail headers, group titles.
 * [POS]:    `src/features/right-sidebar/`. Upstream: `SubagentChrome.tsx`, `components/ui/spinner.tsx`.
 */
import { Text, View, createMotion, effect, reduceMotion, type JSX } from "nsh";
import { Button, Input, TextView, type TextViewInline } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, FONT_CODE, MOTION, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export const ink = {
  primary: () => themeColor("text-primary", activeTheme().tokens.textPrimary),
  secondary: () => themeColor("text-secondary", activeTheme().tokens.textSecondary),
  tertiary: () => themeColor("text-tertiary", activeTheme().tokens.textTertiary),
  placeholder: () => themeColor("text-placeholder", activeTheme().tokens.textTertiary),
  border: () => themeColor("border-default", activeTheme().tokens.borderDefault),
  hover: () => themeColor("surface-hover", activeTheme().tokens.surfaceHover),
  chip: () => themeColor("surface-chip", activeTheme().tokens.surfaceChip),
  elevated: () => themeColor("surface-elevated", activeTheme().tokens.surfaceElevated),
  surface: () => themeColor("surface", activeTheme().tokens.surface),
  error: () => themeColor("error-fg", activeTheme().tokens.destructive),
  warning: () => themeColor("warning-fg", activeTheme().tokens.warning),
  warningSoft: () => themeColor("warning-bg-soft", activeTheme().tokens.surfaceCard),
  added: () => themeColor("diff-add-fg", activeTheme().tokens.success),
  focus: () => themeColor("focus-ring", activeTheme().tokens.accentBg),
  cta: () => themeColor("accent-cta-bg", activeTheme().tokens.accentBg),
  ctaText: () => themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg),
  removed: () => themeColor("diff-del-fg", activeTheme().tokens.destructive),
};

/** An icon that turns while `spinning`. */
export function Spinner(props: { icon?: IconName; size: number; spinning: boolean; color?: string; label?: string }): JSX.Element {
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
      <Icon name={props.icon ?? "loader-circle"} size={props.size} color={props.color ?? ink.tertiary()} />
    </View>
  );
}

export interface IconButtonProps {
  testID?: string;
  icon: IconName;
  label: string;
  /** Says why it cannot be used; shown instead of the label. */
  disabledReason?: string;
  size?: number;
  iconSize?: number;
  radius?: number;
  active?: boolean;
  disabled?: boolean;
  spinning?: boolean;
  /** A thin outline, as on the buttons of a file row. */
  bordered?: boolean;
  /** `top` above a web page, which would cover it. */
  tooltipSide?: "top" | "bottom";
  /** Left out for a menu's trigger, which its menu listens to. */
  onPress?: () => void;
}

export function IconButton(props: IconButtonProps): JSX.Element {
  const size = () => props.size ?? 24;
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.active }}
      tooltip={beatriceTooltip((props.disabled && props.disabledReason) || props.label, undefined, props.tooltipSide)}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: ink.hover() }}
      style={{
        width: size(),
        height: size(),
        flexShrink: 0,
        borderRadius: props.radius ?? RADIUS.full,
        borderWidth: props.bordered ? 1 : 0,
        borderColor: ink.border(),
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.5 : 1,
        backgroundColor: props.active ? ink.chip() : props.bordered ? ink.elevated() : "transparent",
      }}
    >
      <Spinner
        icon={props.spinning && !props.icon.startsWith("refresh") ? "loader-circle" : props.icon}
        size={props.iconSize ?? 13}
        spinning={Boolean(props.spinning)}
        color={props.active || props.bordered ? ink.primary() : ink.secondary()}
      />
    </Button>
  );
}

/** One line of text that ends in an ellipsis. */
export function Line(props: { text: string; size?: number; height?: number; weight?: "400" | "500" | "600"; color?: string; grow?: boolean }): JSX.Element {
  return (
    <Text
      style={{
        ...(props.grow ? { flex: 1 } : { flexShrink: 1 }),
        minWidth: 0,
        fontSize: props.size ?? FONT.xs,
        ...(props.height ? { lineHeight: props.height } : {}),
        fontWeight: props.weight ?? WEIGHT.normal,
        color: props.color ?? ink.primary(),
        numberOfLines: 1,
        textOverflow: "ellipsis",
      }}
    >
      {props.text}
    </Text>
  );
}

/** Plain text the user can select, with its line breaks. */
export function SelectableText(props: { testID?: string; text: string; style: Record<string, string | number> }): JSX.Element {
  const content = (): TextViewInline[] =>
    props.text.split("\n").flatMap((line, index): TextViewInline[] => [
      ...(index > 0 ? [{ type: "break" as const }] : []),
      { type: "text", text: line },
    ]);
  return (
    <TextView
      testID={props.testID}
      selectable
      document={{ blocks: [{ type: "paragraph", content: content() }] }}
      styles={{ root: props.style }}
    />
  );
}

/** `h-11 px-4` with the panel's icon. */
export function PanelHeader(props: { icon: IconName; title: string }): JSX.Element {
  return (
    <View
      style={{
        height: 44,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        borderBottomWidth: 1,
        borderColor: ink.border(),
        paddingHorizontal: SPACE["4"],
      }}
    >
      <Icon name={props.icon} size={15} color={ink.secondary()} />
      <Line text={props.title} size={FONT["13"]} weight={WEIGHT.medium} />
    </View>
  );
}

/** Small capitals above a group of rows or a section. */
export function GroupTitle(props: { label: string; style?: Record<string, number> }): JSX.Element {
  return (
    <Text
      style={{
        fontSize: FONT["11"],
        fontWeight: WEIGHT.medium,
        letterSpacing: 0.5,
        color: ink.tertiary(),
        ...props.style,
      }}
    >
      {props.label.toUpperCase()}
    </Text>
  );
}

export function translate(key: string, vars?: Record<string, string | number>): string {
  return vars ? trVars(key, vars) : tr(key);
}

/** The box of a menu opened from a panel's toolbar. */
export function menuPopupStyle(width: number): Record<string, string | number> {
  return {
    width,
    padding: SPACE["1"],
    borderRadius: RADIUS.xl,
    backgroundColor: themeColor("cmd-palette-bg", activeTheme().tokens.surfaceElevated),
    borderColor: themeColor("cmd-palette-border", activeTheme().tokens.borderDefault),
  };
}

export function MenuRow(props: {
  testID?: string;
  icon?: IconName;
  label: string;
  /** A number in a chip, or a few quiet words. */
  count?: number;
  trailing?: string;
  checked?: boolean;
  /** Leads to more choices. */
  opens?: boolean;
  spinning?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onPress?: () => void;
}): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      tooltip={props.disabled && props.disabledReason ? beatriceTooltip(props.disabledReason) : undefined}
      onPress={() => {
        if (!props.disabled) props.onPress?.();
      }}
      hoverStyle={
        props.disabled
          ? undefined
          : { backgroundColor: themeColor("cmd-palette-item-hover", activeTheme().tokens.surfaceHover) }
      }
      style={{
        width: "100%",
        minHeight: 30,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.lg,
        opacity: props.disabled ? 0.5 : 1,
      }}
    >
      <If when={props.icon ?? (props.spinning ? "loader-circle" : null)}>
        {(icon) => (
          <Spinner icon={props.spinning ? "loader-circle" : icon()} size={12} spinning={Boolean(props.spinning)} color={ink.secondary()} />
        )}
      </If>
      <Line grow text={props.label} size={FONT["13"]} />
      <If when={Boolean(props.count)}>
        <CountChip count={props.count ?? 0} />
      </If>
      <If when={Boolean(props.trailing)}>
        <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: ink.tertiary() }}>{props.trailing ?? ""}</Text>
      </If>
      <If when={Boolean(props.checked)}>
        <Icon name="check" size={12} color={ink.secondary()} />
      </If>
      <If when={Boolean(props.opens)}>
        <Icon name="chevron-right" size={12} color={ink.tertiary()} />
      </If>
    </Button>
  );
}

export function MenuDivider(): JSX.Element {
  return <View style={{ height: 1, marginVertical: SPACE["1"], backgroundColor: ink.border() }} />;
}

export function CountChip(props: { count: number }): JSX.Element {
  return (
    <View style={{ flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: ink.chip(), paddingHorizontal: 6, paddingVertical: 1 }}>
      <Text style={{ fontSize: FONT.xs, lineHeight: 14, fontWeight: WEIGHT.medium, color: ink.secondary() }}>
        {String(props.count)}
      </Text>
    </View>
  );
}

/** `h-7` rounded search box with its icon inside. */
export function SearchBox(props: {
  testID?: string;
  value: string;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}): JSX.Element {
  return (
    <View
      style={{
        height: 28,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: ink.border(),
        backgroundColor: ink.elevated(),
      }}
    >
      <Icon name="search" size={12} color={ink.tertiary()} />
      <Input
        autoCorrect={false}
        testID={props.testID}
        autoFocus={props.autoFocus}
        value={props.value}
        placeholder={props.placeholder}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        style={{
          flex: 1,
          minWidth: 0,
          height: 24,
          padding: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
          fontSize: FONT.xs,
          color: ink.primary(),
          placeholderColor: ink.placeholder(),
        }}
      />
    </View>
  );
}

/** `+12 -3` in the code font. */
export function ChangeCounts(props: { additions: number; deletions: number }): JSX.Element {
  const style = () => ({ fontFamily: FONT_CODE, fontSize: FONT["11"], fontVariant: ["tabular-nums" as const] });
  return (
    <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
      <Text style={{ ...style(), color: ink.added() }}>{`+${props.additions}`}</Text>
      <Text style={{ ...style(), color: ink.removed() }}>{`-${props.deletions}`}</Text>
    </View>
  );
}
