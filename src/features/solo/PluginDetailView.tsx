/**
 * [INPUT]:  `AwbPluginItem` accessor and back/toggle/uninstall callbacks from `PluginsSkillsView.tsx`.
 * [OUTPUT]: `PluginDetailView` mirroring `AwbClaudePluginDetailView.tsx` (enable/disable switch, uninstall, metadata).
 * [POS]:    `src/features/solo/`, extracted from `PluginsSubpanels.tsx` for modularity.
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSwitch } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AwbPluginItem } from "../../transport/types";

/** Detail surface mirroring `AwbClaudePluginDetailView.tsx` (enable/disable switch + uninstall + metadata). */
export function PluginDetailView(props: {
  plugin: () => AwbPluginItem;
  onBack: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onUninstall: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const sourceLabel = () => {
    const raw = props.plugin().marketplace?.trim();
    return raw && raw !== "beatrice-local" ? raw : tr("plugins.sourceRemotePersonal");
  };
  const initial = () => props.plugin().name.trim().charAt(0).toUpperCase() || "?";

  return (
    <View testID="plugin-detail-view" style={{ width: "100%", maxWidth: 824, gap: SPACE["6"] }}>
      <Button
        testID="plugin-detail-back-btn"
        onPress={props.onBack}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          alignSelf: "flex-start",
          height: 32,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.full,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1.5"],
        }}
      >
        <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("plugins.backToList")}
        </Text>
      </Button>

      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3.5"] }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 20, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {initial()}
          </Text>
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT["28"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {props.plugin().name}
          </Text>
          <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {props.plugin().version ? `v${props.plugin().version} · ${sourceLabel()}` : sourceLabel()}
          </Text>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], flexShrink: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {props.plugin().enabled ? tr("plugins.enabled") : tr("common.disabled")}
            </Text>
            <AppSwitch
              testID={`plugin-switch-${props.plugin().name}`}
              checked={props.plugin().enabled}
              accessibilityLabel={props.plugin().name}
              onChange={(checked) => props.onToggleEnabled(checked)}
            />
          </View>
          <Button
            testID={`plugin-detail-uninstall-${props.plugin().name}`}
            onPress={props.onUninstall}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 36,
              paddingHorizontal: SPACE["4"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="trash-2" size={14} color={tokens().destructive} />
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: tokens().destructive }}>
              {tr("plugins.uninstall")}
            </Text>
          </Button>
        </View>
      </View>

      <Text style={{ fontSize: FONT.sm, lineHeight: 22, color: themeColor("text-secondary", tokens().textSecondary) }}>
        {props.plugin().description || tr("plugins.noDescription")}
      </Text>

      <View
        style={{
          padding: SPACE["4"],
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          flexDirection: "row",
          gap: SPACE["8"],
          flexWrap: "wrap",
        }}
      >
        <If when={Boolean(props.plugin().version)}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("plugins.factVersion")}
            </Text>
            <Text style={{ fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
              {`v${props.plugin().version}`}
            </Text>
          </View>
        </If>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("plugins.factSource")}
          </Text>
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
            {sourceLabel()}
          </Text>
        </View>
      </View>
    </View>
  );
}
