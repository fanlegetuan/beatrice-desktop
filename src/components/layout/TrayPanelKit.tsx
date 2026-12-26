/**
 * [INPUT]:  Texts, icons and presses of the tray panel.
 * [OUTPUT]: Its colors and small parts, shared by its pages.
 * [POS]:    `src/components/layout/`. Upstream: `components/tray-panel/trayPanel.css`.
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../i18n";
import type { TraySource } from "../../state/trayPanelStore";
import { WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { AnthropicMark, OpenAIMark } from "../new-chat/ModelBrandMarks";

export const trayColor = {
  text: () => themeColor("popover-foreground", activeTheme().tokens.textPrimary),
  muted: () => themeColor("muted-foreground", activeTheme().tokens.textTertiary),
  line: () => themeColor("border-default", activeTheme().tokens.borderDefault),
  fill: () => themeColor("muted", activeTheme().tokens.surfaceHover),
  panel: () => themeColor("popover", activeTheme().tokens.surfaceElevated),
  quota: (severity: "normal" | "warn" | "crit") =>
    severity === "crit"
      ? themeColor("quota-bar-crit", activeTheme().tokens.destructive)
      : severity === "warn"
        ? themeColor("quota-bar-warn", activeTheme().tokens.warning)
        : themeColor("quota-bar-fill", activeTheme().tokens.textSecondary),
};

export function traySourceLabel(source: TraySource): string {
  return source === "mine" ? tr("trayPanel.mine") : source === "claude" ? "Claude Code" : "Codex";
}

export function TraySourceIcon(props: { source: TraySource; size: number }): JSX.Element {
  return (
    <If
      when={props.source === "mine"}
      else={
        <If
          when={props.source === "claude"}
          else={<OpenAIMark size={props.size} color={trayColor.text()} />}
        >
          <AnthropicMark size={props.size} color={trayColor.text()} />
        </If>
      }
    >
      <Icon name="gauge" size={props.size} color={trayColor.text()} />
    </If>
  );
}

/** One line, cut with an ellipsis. */
export function TrayText(props: {
  text: string;
  size?: number;
  weight?: "400" | "500" | "600";
  color?: string;
  grow?: boolean;
  testID?: string;
}): JSX.Element {
  return (
    <Text
      testID={props.testID}
      style={{
        ...(props.grow ? { flex: 1 } : { flexShrink: 1, maxWidth: "100%" }),
        minWidth: 0,
        fontSize: props.size ?? 13,
        fontWeight: props.weight ?? WEIGHT.normal,
        fontVariant: ["tabular-nums"],
        color: props.color ?? trayColor.text(),
        numberOfLines: 1,
        textOverflow: "ellipsis",
      }}
    >
      {props.text}
    </Text>
  );
}

export function TrayIconButton(props: {
  testID: string;
  icon: IconName;
  size?: number;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: trayColor.fill() }}
      style={{ padding: 4, flexShrink: 0, borderRadius: 6, opacity: props.disabled ? 0.32 : 1 }}
    >
      <Icon name={props.icon} size={props.size ?? 15} color={trayColor.muted()} />
    </Button>
  );
}

/** The dark pill that leads to the app. */
export function TrayPill(props: { testID: string; label: string; icon?: IconName; onPress: () => void }): JSX.Element {
  const paint = () => themeColor("background", activeTheme().tokens.surface);
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.9 }}
      style={{
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 20,
        backgroundColor: themeColor("foreground", activeTheme().tokens.textPrimary),
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: WEIGHT.semibold, color: paint() }}>{props.label}</Text>
      <If when={props.icon}>{(icon) => <Icon name={icon()} size={14} color={paint()} />}</If>
    </Button>
  );
}

export function TrayPageHeader(props: { title: string; onBack: () => void; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ flexShrink: 0, minHeight: 28, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <TrayIconButton testID="tray-back-btn" icon="arrow-left" size={17} label={tr("trayPanel.back")} onPress={props.onBack} />
      <TrayText grow text={props.title} size={15} weight={WEIGHT.semibold} />
      {props.children}
    </View>
  );
}
