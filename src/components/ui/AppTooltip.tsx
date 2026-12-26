import { Text, View, platform, type JSX } from "nsh";
import { Tooltip, type Placement } from "nsh/base";
import { themeShadow } from "../../theme/elevation";

/** Converts platform-neutral shortcut notation (`Mod+K`) to native display (`⌘K` on macOS, `Ctrl+K` on Win/Linux). */
export function formatShortcutCombo(shortcut: string, os: string = platform.os): string {
  if (!shortcut) return "";
  if (os === "macos") {
    return shortcut
      .replace(/\b(?:Mod|Cmd|Command|Meta)\+/gi, "⌘")
      .replace(/\b(?:Ctrl|Control)\+/gi, "⌃")
      .replace(/\b(?:Alt|Option|Opt)\+/gi, "⌥")
      .replace(/\bShift\+/gi, "⇧");
  }
  return shortcut
    .replace(/\b(?:Mod|Control)\+/gi, "Ctrl+")
    .replace(/(?:Ctrl\+){2,}/gi, "Ctrl+");
}

/** Builds a high-contrast dark NSH Tooltip element matching upstream Electron tooltips (DIFF-035 & DIFF-022). */
export function beatriceTooltip(
  label: string,
  shortcut?: string,
  placement: Placement = "bottom",
): JSX.Element {
  return (
    <Tooltip
      delay={350}
      offset={6}
      placement={placement}
      style={{
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: "#3a3a3c",
        backgroundColor: "#262626",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        boxShadow: themeShadow("menu"),
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: "500", color: "#ffffff" }}>
        {label}
      </Text>
      <If when={shortcut ?? null}>
        {(keyHint) => (
          <View
            style={{
              paddingHorizontal: 4,
              paddingVertical: 1,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: "#48484a",
              backgroundColor: "#363638",
            }}
          >
            <Text style={{ fontSize: 10, color: "#d4d4d8" }}>{formatShortcutCombo(keyHint())}</Text>
          </View>
        )}
      </If>
    </Tooltip>
  );
}
