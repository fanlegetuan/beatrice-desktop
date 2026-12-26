/**
 * [INPUT]:  `value`, `options` (`{ value, label, description?, dotColor?, disabled? }`), `onChange`,
 *           optional `placeholder`, `disabled`, `testID`, `optionTestIDPrefix`, and styling overrides.
 * [OUTPUT]: Reusable Electron-aligned `AppSelect` dropdown built on `AppPopover` + `Scroll` + `Button`,
 *           replacing flat chip/pill option walls and raw cycling toggle buttons across Settings & Team UI.
 * [POS]:    Shared UI dropdown primitive (`src/components/ui/AppSelect.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Scroll, Text, View, signal } from "nsh";
import { Button, type Align, type Placement } from "nsh/base";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { AppPopover } from "./AppPopover";

export interface AppSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  dotColor?: string;
  /** A short remark after the name. */
  badge?: string;
  /** Options that follow each other with the same group stand under its name. */
  group?: string;
  disabled?: boolean;
}

export interface AppSelectProps<T extends string = string> {
  testID?: string;
  optionTestIDPrefix?: string;
  accessibilityLabel?: string;
  value: T;
  options: ReadonlyArray<AppSelectOption<T>>;
  placeholder?: string;
  disabled?: boolean;
  placement?: Placement;
  align?: Align;
  minWidth?: number;
  maxHeight?: number;
  triggerStyle?: Record<string, unknown>;
  popupStyle?: Record<string, unknown>;
  onChange: (value: T) => void;
}

export function AppSelect<T extends string = string>(props: AppSelectProps<T>) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);

  const selectedOption = () =>
    props.options.find((opt) => opt.value === props.value) ?? null;

  return (
    <AppPopover
      testID={props.testID ? `${props.testID}-popover` : undefined}
      open={props.disabled ? false : open()}
      onOpenChange={({ open: next }) => {
        if (!props.disabled) open.set(next);
      }}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      offset={4}
      popupStyle={{
        padding: SPACE["2"],
        minWidth: Math.max(props.minWidth ?? 0, 240),
        maxWidth: 360,
        borderRadius: RADIUS.xl,
        ...(props.popupStyle ?? {}),
      }}
      trigger={
        <Button
          testID={props.testID}
          accessibilityLabel={props.accessibilityLabel ?? selectedOption()?.label ?? props.placeholder ?? ""}
          disabled={props.disabled}
          hoverStyle={
            props.disabled
              ? undefined
              : { backgroundColor: themeColor("settings-menu-bg-hover", tokens().surfaceHover) }
          }
          style={{
            height: 36,
            minWidth: props.minWidth ?? 132,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: open()
              ? themeColor("chat-input-border-focus", tokens().borderDefault)
              : themeColor("settings-input-border", tokens().borderSubtle),
            backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
            opacity: props.disabled ? 0.55 : 1,
            ...(props.triggerStyle ?? {}),
          }}
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
            <If when={Boolean(selectedOption()?.dotColor)}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: RADIUS.full,
                  backgroundColor: selectedOption()?.dotColor ?? tokens().textSecondary,
                  flexShrink: 0,
                }}
              />
            </If>
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT["13"],
                fontWeight: WEIGHT.normal,
                color: selectedOption()
                  ? themeColor("text-primary", tokens().textPrimary)
                  : themeColor("text-tertiary", tokens().textTertiary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {selectedOption()?.label ?? props.placeholder ?? ""}
            </Text>
            <If when={selectedOption()?.badge}>
              {(badge) => (
                <View style={{ flexShrink: 0, borderRadius: RADIUS.full, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
                  <Text style={{ fontSize: FONT["11"], lineHeight: 12, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>{badge()}</Text>
                </View>
              )}
            </If>
          </View>
          <Icon
            name="chevron-down"
            size={14}
            color={themeColor("text-tertiary", tokens().textTertiary)}
          />
        </Button>
      }
    >
      <Scroll
        style={{ maxHeight: props.maxHeight ?? 260, width: "100%" }}
        contentStyle={{ gap: 2 }}
      >
        <Each of={[...props.options]} key={(opt) => opt.value || "__empty__"}>
          {(opt, index) => {
            const isSelected = () => opt().value === props.value;
            const heading = () => (opt().group !== props.options[index() - 1]?.group ? opt().group : undefined);
            return (
              <>
              <If when={heading()}>
                {(name) => (
                  <Text style={{ paddingHorizontal: SPACE["3"], paddingTop: SPACE["2"], paddingBottom: SPACE["1"], fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {name()}
                  </Text>
                )}
              </If>
              <Button
                testID={
                  props.optionTestIDPrefix
                    ? `${props.optionTestIDPrefix}${opt().value}`
                    : undefined
                }
                disabled={opt().disabled}
                onPress={() => {
                  if (opt().disabled) return;
                  open.set(false);
                  props.onChange(opt().value);
                }}
                hoverStyle={
                  opt().disabled
                    ? undefined
                    : { backgroundColor: themeColor("settings-menu-bg-hover", tokens().surfaceHover) }
                }
                style={{
                  width: "100%",
                  minHeight: 36,
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.lg,
                  backgroundColor: isSelected()
                    ? themeColor("settings-menu-bg-selected", tokens().surfaceChip)
                    : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: SPACE["2"],
                  opacity: opt().disabled ? 0.5 : 1,
                }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                    <If when={Boolean(opt().dotColor)}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: RADIUS.full,
                          backgroundColor: opt().dotColor ?? tokens().textSecondary,
                          flexShrink: 0,
                        }}
                      />
                    </If>
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT["13"],
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {opt().label}
                    </Text>
                    <If when={opt()?.badge}>
                      {(badge) => (
                        <View style={{ flexShrink: 0, borderRadius: RADIUS.full, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
                          <Text style={{ fontSize: FONT["11"], lineHeight: 12, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>{badge()}</Text>
                        </View>
                      )}
                    </If>
                  </View>
                  <If when={Boolean(opt().description)}>
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        color: themeColor("text-tertiary", tokens().textTertiary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {opt().description ?? ""}
                    </Text>
                  </If>
                </View>
                <If when={isSelected()}>
                  <Icon
                    name="check"
                    size={16}
                    color={themeColor("text-primary", tokens().textPrimary)}
                  />
                </If>
              </Button>
              </>
            );
          }}
        </Each>
      </Scroll>
    </AppPopover>
  );
}
