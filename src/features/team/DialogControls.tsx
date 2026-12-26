/**
 * [INPUT]:  Labels, press handlers and enabled state.
 * [OUTPUT]: `DialogTitle`, `DialogButton` (primary / secondary) and `DialogCheckRow` in Beatrice's dialog style.
 * [POS]:    Small shared controls for Team dialogs built on `TeamDialogShell` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export function DialogTitle(props: { text: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
      {props.text}
    </Text>
  );
}

export function DialogButton(props: {
  testID: string;
  label: string;
  primary?: boolean;
  /** Within a line of small text. */
  small?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.primary ? { opacity: 0.92 } : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{
        height: props.small ? 24 : 32,
        paddingHorizontal: props.small ? SPACE["2"] : SPACE["3.5"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: props.primary ? "transparent" : themeColor("border-default", tokens().borderDefault),
        backgroundColor: props.primary ? themeColor("accent-cta-bg-pure", tokens().accentBg) : "transparent",
        opacity: props.disabled ? 0.5 : 1,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          fontSize: props.small ? FONT["11"] : FONT.xs,
          fontWeight: WEIGHT.medium,
          color: props.primary
            ? themeColor("accent-pure-cta-fg", tokens().accentFg)
            : themeColor("text-primary", tokens().textPrimary),
        }}
      >
        {props.label}
      </Text>
    </Button>
  );
}

export function DialogCheckRow(props: {
  testID: string;
  label: string;
  /** Shown right-aligned, e.g. the value a checkbox would copy. */
  detail?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.checked }}
      onPress={props.onToggle}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        minHeight: 28,
        paddingHorizontal: SPACE["1"],
        borderRadius: RADIUS.sm,
      }}
    >
      <Icon
        name={props.checked ? "check-square" : "square"}
        size={14}
        color={themeColor(props.checked ? "text-primary" : "text-tertiary", tokens().textSecondary)}
      />
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
        {props.label}
      </Text>
      <If when={Boolean(props.detail)}>
        <View style={{ maxWidth: "50%" }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {props.detail!}
          </Text>
        </View>
      </If>
    </Button>
  );
}
