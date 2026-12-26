/**
 * StandardModelDropdown — Non-unified 320px model dropdown panel with optional
 * two-step VendorSegmentedSwitcher, search input, EffortSlider footer, and connect link.
 *
 * Extracted from ModelSelector.tsx to keep every component file cleanly under 1000 lines.
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, ServerModelInfo } from "../../transport/types";
import { reportSilentError } from "../../utils/diagnostics";
import { Icon } from "../Icon";
import { EffortSlider } from "./EffortSlider";
import { FastModeToggle } from "./FastModeToggle";
import { ModelIconMark } from "./ModelBrandMarks";
import { ModelCatalogNotice } from "./ModelCatalogNotice";
import {
  AWB_PROVIDER_ID,
  type Effort,
  type UnifiedEngine,
} from "./unifiedModelSelectionModel";
import { VendorSegmentedSwitcher } from "./VendorSegmentedSwitcher";

export interface StandardModelDropdownProps {
  reconnectBanner: JSX.Element | null;
  agentSwitch?: {
    currentVendor: UnifiedEngine;
    confirmBrowseSwitch?: (next: UnifiedEngine) => boolean | Promise<boolean>;
    onSwitch: (args: {
      targetAgent: AgentEngine;
      modelId: string;
    }) => void | boolean | Promise<void | boolean>;
  };
  browseVendor: UnifiedEngine;
  onBrowseVendorChange: (next: UnifiedEngine) => void;
  onConfirmLockChange: (locked: boolean) => void;
  browsingOther: boolean;
  browseAgent: AgentEngine;
  query: string;
  onQueryChange: (val: string) => void;
  models: readonly ServerModelInfo[];
  selectedModelId: string;
  panelWidth?: number;
  maxListHeight?: number;
  disabled: boolean;
  showEffortFooter: boolean;
  activeEfforts: readonly Effort[];
  effectiveEffort: Effort | null;
  recommendedEffort: Effort | null;
  effortLabelOf: (val: Effort) => string;
  showFastMode?: boolean;
  fastMode?: boolean;
  onFastModeChange?: (enabled: boolean) => void | boolean | Promise<void | boolean>;
  onSelectModel: (modelId: string) => void | boolean | Promise<void | boolean>;
  onEffortChange: (effort: Effort) => void | boolean | Promise<void | boolean>;
  onNavigateToProviders?: () => void;
  onClose: () => void;
}

export function StandardModelDropdown(props: StandardModelDropdownProps) {
  const tokens = () => activeTheme().tokens;
  const dropdownBorder = () => themeColor("model-dropdown-border", tokens().borderDefault);
  const maxListH = () => props.maxListHeight ?? 300;
  // Taffy inside auto-height Popover needs an explicit bounded viewport height so Scroll
  // expands to show available models instead of collapsing.
  const listHeight = () => {
    const count = props.models.length;
    if (count === 0) return 96;
    const estimated = 22 + count * 38 + Math.max(0, count - 1) * 2;
    return Math.min(maxListH(), Math.max(62, estimated));
  };

  return (
    <View
      testID="standard-model-panel"
      style={{
        width: props.panelWidth ?? 320,
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: dropdownBorder(),
        backgroundColor: themeColor("model-dropdown-bg", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
        padding: SPACE["2"],
        gap: SPACE["1.5"],
        flexDirection: "column",
      }}
    >
      {props.reconnectBanner}
      <If when={Boolean(props.agentSwitch)}>
        <View style={{ gap: SPACE["1.5"], alignItems: "center" }}>
          <VendorSegmentedSwitcher
            testID="model-selector-vendor-switcher"
            value={props.browseVendor}
            dense
            width={304}
            visualVariant="dropdown"
            disabled={props.disabled}
            onChange={(next) => {
              const confirmFn = props.agentSwitch?.confirmBrowseSwitch;
              if (!confirmFn || next === props.agentSwitch?.currentVendor) {
                props.onBrowseVendorChange(next);
                return;
              }
              // This list is away while the question is asked.
              const { onConfirmLockChange, onBrowseVendorChange } = props;
              onConfirmLockChange(true);
              void Promise.resolve(confirmFn(next))
                .catch((err) => {
                  reportSilentError("modelDropdown.confirmVendor", err);
                  return false;
                })
                .then((ok) => {
                  if (ok) onBrowseVendorChange(next);
                })
                .finally(() => {
                  onConfirmLockChange(false);
                });
            }}
          />
          <If when={props.browsingOther}>
            <Text
              style={{
                width: "100%",
                paddingHorizontal: SPACE["2"],
                fontSize: FONT.xs,
                color: themeColor("text-tertiary", tokens().textTertiary),
              }}
            >
              {trVars("newChat.modelSelector.agentSwitch.hint", {
                agent: props.browseVendor === "codex" ? "Codex" : "Claude Code",
              })}
            </Text>
          </If>
          <View style={{ width: "100%", height: 1, backgroundColor: dropdownBorder() }} />
        </View>
      </If>

      {/* Search bar (rounded-full pill matching Electron ModelSelector #42/#52) */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          height: 34,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: dropdownBorder(),
          backgroundColor: themeColor("surface", tokens().surface),
        }}
      >
        <Icon name="search" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
        <Input
          autoCorrect={false}
          testID="model-selector-search"
          value={props.query}
          disabled={props.disabled}
          placeholder={tr("newChat.modelSelector.search.placeholderAll")}
          onChange={({ value }) => props.onQueryChange(value)}
          style={{
            flex: 1,
            minWidth: 0,
            backgroundColor: "transparent",
            borderWidth: 0,
            fontSize: FONT["13"],
            color: themeColor("model-item-text", tokens().textPrimary),
            placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
          }}
        />
      </View>

      <Scroll
        testID="standard-model-list"
        style={{ height: listHeight(), maxHeight: maxListH() }}
        contentStyle={{ gap: SPACE["0.5"], flexDirection: "column" }}
      >
        <If
          when={props.models.length > 0}
          else={
            <View style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["6"], alignItems: "center" }}>
              <If when={!props.query.trim()} else={
                <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("newChat.modelSelector.search.noResults")}
                </Text>
              }>
                <ModelCatalogNotice engine={props.browseAgent} centered />
              </If>
            </View>
          }
        >
          <Text
            style={{
              paddingHorizontal: SPACE["3"],
              paddingTop: SPACE["1"],
              paddingBottom: 2,
              fontSize: FONT["11"],
              fontWeight: WEIGHT.medium,
              color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
            }}
          >
            {trVars("newChat.modelSelector.provider.awbServer", { appTitle: tr("app.title") })}
          </Text>
          <Each of={props.models} key={(m) => `${m.engine}:${m.id}`}>
            {(m) => {
              const isSelected = () => !props.browsingOther && m().id === props.selectedModelId;
              return (
                <Button
                  testID={`standard-model-row-${m().id}`}
                  disabled={props.disabled}
                  onPress={() => {
                    if (props.browsingOther && props.agentSwitch) {
                      void Promise.resolve(
                        props.agentSwitch.onSwitch({
                          targetAgent: props.browseAgent,
                          modelId: m().id,
                        }),
                      ).then((ok) => {
                        if (ok !== false) props.onClose();
                      });
                      return;
                    }
                    void Promise.resolve(props.onSelectModel(m().id)).then((ok) => {
                      if (ok !== false) props.onClose();
                    });
                  }}
                  hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                  style={{
                    width: "100%",
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: SPACE["2"],
                    borderRadius: RADIUS.lg,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: SPACE["2"],
                    backgroundColor: isSelected()
                      ? themeColor("sidebar-item-hover", tokens().surfaceHover)
                      : "transparent",
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
                    <ModelIconMark
                      icon={m().icon}
                      providerId={m().providerId ?? AWB_PROVIDER_ID}
                      logoKind={m().engine === "codex" ? "openai" : "anthropic"}
                      color={themeColor("text-secondary", tokens().textSecondary)}
                      dense
                    />
                    <Text
                      style={{
                        fontSize: FONT.sm,
                        fontWeight: isSelected() ? WEIGHT.medium : WEIGHT.normal,
                        color: themeColor("model-item-text", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                        flexShrink: 1,
                        minWidth: 0,
                      }}
                    >
                      {m().label}
                    </Text>
                    {(() => {
                      if (!props.showEffortFooter) return null;
                      const rowEffort = isSelected()
                        ? props.effectiveEffort
                        : ((m().defaultEffort ?? null) as Effort | null);
                      if (!rowEffort) return null;
                      return (
                        <Text
                          testID={`standard-model-effort-${m().id}`}
                          style={{
                            fontSize: FONT.xs,
                            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
                            flexShrink: 0,
                          }}
                        >
                          {props.effortLabelOf(rowEffort)}
                        </Text>
                      );
                    })()}
                  </View>
                  <If when={isSelected()}>
                    <Icon name="check" size={15} color={themeColor("model-item-check", tokens().accentBg)} />
                  </If>
                </Button>
              );
            }}
          </Each>
        </If>
      </Scroll>

      <If when={props.showEffortFooter || Boolean(props.showFastMode)}>
        <View
          testID="model-effort-footer"
          style={{
            borderTopWidth: 1,
            borderTopColor: dropdownBorder(),
            paddingHorizontal: SPACE["2"],
            paddingTop: SPACE["2"],
            gap: SPACE["1.5"],
          }}
        >
          <If when={props.showEffortFooter}>
            <EffortSlider
              testID="model-effort-footer-slider"
              stops={props.activeEfforts}
              value={props.effectiveEffort}
              recommended={props.recommendedEffort}
              labelOf={(val) => props.effortLabelOf(val)}
              disabled={props.disabled}
              onChange={(val) => {
                void props.onEffortChange(val);
              }}
            />
          </If>
          <If when={Boolean(props.showFastMode && props.onFastModeChange)}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SPACE["1"] }}>
              <FastModeToggle
                testID="standard-model-fast-mode-toggle"
                enabled={Boolean(props.fastMode)}
                disabled={props.disabled}
                onToggle={() => {
                  void props.onFastModeChange?.(!props.fastMode);
                }}
              />
            </View>
          </If>
        </View>
      </If>

      <If when={Boolean(props.onNavigateToProviders)}>
        <View style={{ borderTopWidth: 1, borderTopColor: dropdownBorder(), paddingTop: SPACE["1"] }}>
          <Button
            testID="model-selector-connect-btn"
            disabled={props.disabled}
            onPress={() => {
              props.onClose();
              props.onNavigateToProviders?.();
            }}
            hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
            style={{
              width: "100%",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["2"],
              borderRadius: RADIUS.lg,
              backgroundColor: "transparent",
            }}
          >
            <Icon name="plus" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("newChat.modelSelector.source.connect")}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  );
}
