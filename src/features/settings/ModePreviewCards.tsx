import { Text, View } from "nsh";
import { Button } from "nsh/base";
import type { BeatriceThemeDefinition } from "../../theme/coreThemes";
import { FONT, RADIUS, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export type PreviewPalette = {
  canvas: string;
  sidebar: string;
  line: string;
  field: string;
  send: string;
  ink: string;
};

export function resolveModePreviewPalette(themeDef: BeatriceThemeDefinition): PreviewPalette {
  const c = themeDef.colors;
  const t = themeDef.tokens;
  return {
    canvas: c["surface"] ?? t.surface,
    sidebar: c["surface-chip"] ?? t.surfaceChip,
    line: c["border-default"] ?? t.borderDefault,
    field: c["surface-elevated"] ?? t.surfaceElevated,
    send: c["text-primary"] ?? t.textPrimary,
    ink: c["text-tertiary"] ?? t.textTertiary,
  };
}

/** Exact 1:1 port of upstream `AppearanceSection.tsx` `ModeThumbnail` (`92×60` miniature window). */
export function ModeThumbnail(props: { palette: PreviewPalette }) {
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: 90,
        height: 58,
        backgroundColor: props.palette.canvas,
      }}
    >
      <View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: 20,
          backgroundColor: props.palette.sidebar,
          borderRightWidth: 1,
          borderColor: props.palette.line,
        }}
      >
        <View
          style={{
            position: "absolute",
            left: 7,
            top: 7,
            width: 6,
            height: 6,
            borderRadius: RADIUS.full,
            backgroundColor: props.palette.ink,
            opacity: 0.55,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: 5,
            top: 18,
            width: 10,
            height: 2,
            borderRadius: RADIUS.full,
            backgroundColor: props.palette.ink,
            opacity: 0.3,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: 5,
            top: 23,
            width: 8,
            height: 2,
            borderRadius: RADIUS.full,
            backgroundColor: props.palette.ink,
            opacity: 0.3,
          }}
        />
      </View>
      <View
        style={{
          position: "absolute",
          right: 8,
          top: 8,
          width: 30,
          height: 7,
          borderRadius: 3,
          backgroundColor: props.palette.ink,
          opacity: 0.22,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 28,
          top: 21,
          width: 44,
          height: 2,
          borderRadius: RADIUS.full,
          backgroundColor: props.palette.ink,
          opacity: 0.45,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 28,
          top: 26,
          width: 50,
          height: 2,
          borderRadius: RADIUS.full,
          backgroundColor: props.palette.ink,
          opacity: 0.45,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 28,
          top: 31,
          width: 32,
          height: 2,
          borderRadius: RADIUS.full,
          backgroundColor: props.palette.ink,
          opacity: 0.45,
        }}
      />
      <View
        style={{
          position: "absolute",
          bottom: 6,
          left: 26,
          right: 6,
          height: 11,
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: props.palette.line,
          backgroundColor: props.palette.field,
          justifyContent: "center",
          alignItems: "flex-end",
          paddingRight: 2,
        }}
      >
        <View
          style={{
            width: 5,
            height: 5,
            borderRadius: RADIUS.full,
            backgroundColor: props.palette.send,
          }}
        />
      </View>
    </View>
  );
}

/** Exact 1:1 port of upstream `AppearanceSection.tsx` `ThemeCard` (`100×92` radio tile). */
export function MiniWindowCard(props: {
  testID: string;
  label: string;
  selected: () => boolean;
  disabled?: boolean;
  onPress: () => void;
  light: PreviewPalette;
  dark?: PreviewPalette;
  split?: boolean;
}) {
  const tokens = () => activeTheme().tokens;
  const pal = () => (props.dark && !props.split ? props.dark : props.light);

  return (
    <Button
      testID={props.testID}
      role="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected() }}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.disabled ? undefined : { opacity: 0.92 }}
      style={{
        opacity: props.disabled ? 0.6 : 1,
        width: 100,
        alignItems: "center",
        gap: 6,
      }}
    >
      <View
        style={{
          width: 100,
          height: 68,
          padding: 2,
          borderRadius: RADIUS.xl,
          borderWidth: 2,
          borderColor: props.selected()
            ? themeColor("settings-theme-preview-border-active", tokens().textPrimary)
            : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            position: "relative",
            width: 92,
            height: 60,
            borderRadius: 8,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: themeColor("settings-theme-preview-border", tokens().borderDefault),
          }}
        >
          <ModeThumbnail palette={pal()} />
          <If when={Boolean(props.split && props.dark)}>
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 45,
                width: 45,
                height: 58,
                overflow: "hidden",
              }}
            >
              <View style={{ position: "absolute", top: 0, left: -45, width: 90, height: 58 }}>
                <ModeThumbnail palette={props.dark!} />
              </View>
            </View>
          </If>
        </View>
      </View>
      <Text
        style={{
          fontSize: FONT.xs,
          lineHeight: 18,
          fontWeight: props.selected() ? WEIGHT.medium : WEIGHT.normal,
          color: props.selected()
            ? themeColor("settings-theme-label-active", tokens().textPrimary)
            : themeColor("settings-theme-label", tokens().textSecondary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
    </Button>
  );
}
