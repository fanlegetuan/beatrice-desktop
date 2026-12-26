/**
 * [INPUT]:  Automation form prompt/script/pre-hook/workspace/engine/model/effort/fast signals and submit callback.
 * [OUTPUT]: `AutomationPromptSection` rendering the optional pre-run hook field and the prompt/script box with its 52px embedded toolbar for `AutomationFormPanel.tsx`.
 * [POS]:    `src/features/solo/` (deferred `AutomationsView` chunk).
 */
import { Text, View } from "nsh";
import { Button, Input, Select, type SelectItem } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AgentSelect } from "../../components/new-chat/AgentSelect";
import { FastModeToggle } from "../../components/new-chat/FastModeToggle";
import {
  agentKindOfEngine,
  engineOfAgentKind,
} from "../../components/new-chat/unifiedModelSelectionModel";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { isSshWorkspaceUri } from "../../protocol/capabilityGates";
import { capabilitiesByEngine } from "../../state/appStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";
import {
  AutomationCheckboxBox,
  type AutomationRunSessionMode,
} from "./AutomationScheduleFields";

export function AutomationPromptSection(props: {
  editing: () => boolean;
  isSsh: () => boolean;
  isScript: () => boolean;
  isPreHookVisible: () => boolean;
  onTogglePreHook: () => void;
  formPreHook: () => string;
  onPreHookChange: (v: string) => void;
  promptExpanded: () => boolean;
  onTogglePromptExpanded: () => void;
  formPrompt: () => string;
  onPromptChange: (v: string) => void;
  formWsUri: () => string;
  wsOptions: () => SelectItem[];
  onWsUriChange: (v: string) => void;
  onDisablePreHook: () => void;
  isDialogueWs: () => boolean;
  wsDisplayLabel: () => string;
  timeoutSecondsDraft: () => string;
  onTimeoutSecondsChange: (v: string) => void;
  runSessionMode: () => AutomationRunSessionMode;
  boundSessionValid: () => boolean;
  formEngine: () => AgentEngine;
  onEngineChange: (v: AgentEngine) => void;
  selectedModelId: () => string | null;
  onSelectedModelChange: (v: string | null) => void;
  modelOptions: () => SelectItem[];
  activeModelDisplay: () => string;
  defaultModelValue: () => string;
  availableEffortLevels: () => string[];
  effortOptions: () => SelectItem[];
  selectedEffort: () => string | null;
  onSelectedEffortChange: (v: string | null) => void;
  formFastMode: () => boolean;
  onFastModeToggle: () => void;
  submitting?: () => boolean;
  onSubmit: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const labelStyle = () => ({
    fontSize: FONT.xs,
    lineHeight: 16,
    color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
  });

  return (
    <>
      {/* 5. Pre-run Hook (non-SSH + Agent mode only) */}
      <If when={!props.isSsh() && !props.isScript()}>
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: FONT["13"], color: themeColor("settings-btn-secondary-text", tokens().textPrimary) }}>
              {tr("auto.fieldPreHook")}
            </Text>
            <Button
              testID="auto-prehook-enable-toggle"
              onPress={props.onTogglePreHook}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: 6,
                borderRadius: RADIUS.md,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <AutomationCheckboxBox checked={props.isPreHookVisible()} />
              <Text style={{ fontSize: FONT["13"], color: themeColor("settings-btn-secondary-text", tokens().textPrimary) }}>
                {tr("auto.preHookEnable")}
              </Text>
            </Button>
            <View
              tooltip={beatriceTooltip(tr("auto.preHookTip"), undefined, "top")}
              style={{
                width: 20,
                height: 20,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="info" size={13} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
            </View>
          </View>

          <If when={props.isPreHookVisible()}>
            <View
              style={{
                height: 38,
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: themeColor("settings-input-border", tokens().borderDefault),
                backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                paddingHorizontal: 14,
                justifyContent: "center",
              }}
            >
              <Input
                autoCorrect={false}
                testID="auto-new-prehook"
                value={props.formPreHook()}
                placeholder={tr("auto.preHookPlaceholder")}
                onChange={({ value }) => props.onPreHookChange(value)}
                style={{
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  paddingHorizontal: 0,
                  paddingVertical: 0,
                  fontSize: FONT.xs,
                  color: themeColor("settings-input-text", tokens().textPrimary),
                  placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                  caretColor: tokens().accentBg,
                }}
              />
            </View>
          </If>
        </View>
      </If>

      {/* 6. Prompt / Script Box with embedded footer bar */}
      <View style={{ gap: SPACE["2"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={labelStyle()}>
            {props.isScript() ? tr("auto.fieldScriptCommand") : tr("auto.fieldPrompt")}
          </Text>
          <Button
            testID="auto-prompt-expand-btn"
            onPress={props.onTogglePromptExpanded}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 24,
              paddingHorizontal: 8,
              borderRadius: RADIUS.full,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Icon
              name={props.promptExpanded() ? "minimize-2" : "maximize-2"}
              size={12}
              color={themeColor("cmd-palette-item-meta", tokens().textSecondary)}
            />
            <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textSecondary) }}>
              {props.promptExpanded() ? tr("auto.collapsePrompt") : tr("auto.expandPrompt")}
            </Text>
          </Button>
        </View>

        <View
          style={{
            height: props.isScript()
              ? props.promptExpanded()
                ? 220
                : 124
              : props.promptExpanded()
                ? 320
                : 212,
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("settings-input-border", tokens().borderDefault),
            backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
            overflow: "hidden",
          }}
        >
          <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 16, paddingVertical: 12 }}>
            <Input
              autoCorrect={false}
              testID="auto-new-prompt"
              multiline={!props.isScript() || props.promptExpanded()}
              value={props.formPrompt()}
              placeholder={props.isScript() ? tr("auto.scriptPlaceholder") : tr("auto.promptPlaceholder")}
              onChange={({ value }) => props.onPromptChange(value)}
              style={{
                flex: 1,
                minHeight: props.isScript()
                  ? props.promptExpanded()
                    ? 130
                    : 32
                  : props.promptExpanded()
                    ? 220
                    : 120,
                borderWidth: 0,
                backgroundColor: "transparent",
                paddingHorizontal: 0,
                paddingVertical: 0,
                fontSize: FONT.sm,
                lineHeight: 20,
                color: themeColor("settings-input-text", tokens().textPrimary),
                placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                caretColor: tokens().accentBg,
              }}
            />
          </View>

          {/* Embedded 52px bottom toolbar: left ProjectChip + right AgentSelect / ModelChip / FastToggle / Create */}
          <View
            style={{
              height: 52,
              flexShrink: 0,
              borderTopWidth: 1,
              borderColor: themeColor("settings-input-border", tokens().borderSubtle),
              paddingHorizontal: 10,
              paddingVertical: 8,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Select
              testID="auto-new-ws"
              items={props.wsOptions()}
              value={props.formWsUri()}
              onChange={({ value }) => {
                if (value) {
                  if (isSshWorkspaceUri(value)) props.onDisablePreHook();
                  props.onWsUriChange(value);
                }
              }}
              offset={6}
              popupStyle={{
                backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                borderWidth: 1,
                borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                borderRadius: RADIUS.xl,
                padding: 4,
                boxShadow: themeShadow("menu"),
              }}
              itemStyle={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: RADIUS.md,
                fontSize: FONT["13"],
                color: themeColor("text-primary", tokens().textPrimary),
              }}
              trigger={
                <View
                  style={{
                    height: 34,
                    minWidth: 96,
                    maxWidth: 148,
                    paddingHorizontal: 10,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                    backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <Icon
                    name={props.isDialogueWs() ? "message-circle" : "folder"}
                    size={14}
                    color={themeColor("settings-btn-secondary-text", tokens().textSecondary)}
                  />
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: "center",
                      fontSize: FONT["13"],
                      color: themeColor("msg-assistant-text", tokens().textPrimary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {props.wsDisplayLabel()}
                  </Text>
                  <Icon name="chevron-down" size={12} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
                </View>
              }
            />

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <If when={props.isScript()}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    height: 32,
                    paddingHorizontal: 10,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                    backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("auto.fieldScriptTimeout")}
                  </Text>
                  <Input
                    autoCorrect={false}
                    testID="auto-new-timeout"
                    value={props.timeoutSecondsDraft()}
                    placeholder={tr("auto.scriptTimeoutPlaceholder")}
                    onChange={({ value }) => props.onTimeoutSecondsChange(value)}
                    style={{
                      width: 58,
                      borderWidth: 0,
                      backgroundColor: "transparent",
                      paddingHorizontal: 0,
                      paddingVertical: 0,
                      fontSize: FONT.xs,
                      color: themeColor("settings-input-text", tokens().textPrimary),
                      placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                    }}
                  />
                </View>
              </If>
              <If when={!props.isScript()}>
                <If
                  when={!(props.runSessionMode() === "bound" && props.boundSessionValid())}
                  else={
                    <View
                      testID="auto-new-engine-locked"
                      style={{
                        height: 30,
                        paddingHorizontal: 10,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {props.formEngine() === "codex" ? "Codex" : "Claude Code"}
                      </Text>
                    </View>
                  }
                >
                  <AgentSelect
                    testID="auto-new-engine"
                    value={engineOfAgentKind(props.formEngine())}
                    side="top"
                    onChange={(next) => {
                      props.onSelectedModelChange(null);
                      props.onEngineChange(agentKindOfEngine(next));
                    }}
                  />
                </If>

                <Select
                  testID="auto-new-model"
                  items={props.modelOptions()}
                  value={props.selectedModelId() ?? props.defaultModelValue()}
                  onChange={({ value }) => {
                    if (value === "__follow__") props.onSelectedModelChange(null);
                    else if (value) props.onSelectedModelChange(value);
                  }}
                  offset={6}
                  popupStyle={{
                    backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                    borderWidth: 1,
                    borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                    borderRadius: RADIUS.xl,
                    padding: 4,
                    boxShadow: themeShadow("menu"),
                  }}
                  itemStyle={{
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: RADIUS.md,
                    fontSize: FONT["13"],
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                  trigger={
                    <View
                      style={{
                        height: 34,
                        maxWidth: 154,
                        paddingHorizontal: 8,
                        borderRadius: RADIUS.full,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <View
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: 4,
                          borderWidth: 1,
                          borderColor: themeColor("border-default", tokens().borderDefault),
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: WEIGHT.semibold,
                            color: themeColor("msg-assistant-text", tokens().textPrimary),
                          }}
                        >
                          B
                        </Text>
                      </View>
                      <Text
                        style={{
                          flexShrink: 1,
                          minWidth: 0,
                          fontSize: FONT["13"],
                          color: themeColor("msg-assistant-text", tokens().textPrimary),
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {props.activeModelDisplay()}
                      </Text>
                      <Icon name="chevron-down" size={12} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
                    </View>
                  }
                />

                <If when={props.availableEffortLevels().length > 0}>
                  <Select
                    testID="auto-new-effort"
                    items={props.effortOptions()}
                    value={props.selectedEffort() ?? "__default__"}
                    onChange={({ value }) => {
                      if (value === "__default__") props.onSelectedEffortChange(null);
                      else if (value) props.onSelectedEffortChange(value);
                    }}
                    offset={6}
                    popupStyle={{
                      backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                      borderWidth: 1,
                      borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                      borderRadius: RADIUS.xl,
                      padding: 4,
                      boxShadow: themeShadow("menu"),
                    }}
                    itemStyle={{
                      paddingHorizontal: 10,
                      paddingVertical: 7,
                      borderRadius: RADIUS.md,
                      fontSize: FONT["13"],
                      color: themeColor("text-primary", tokens().textPrimary),
                    }}
                    trigger={
                      <View
                        style={{
                          height: 30,
                          paddingHorizontal: 8,
                          borderRadius: RADIUS.full,
                          borderWidth: 1,
                          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                          backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
                          {props.selectedEffort() ? props.selectedEffort()! : tr("auto.effortDefault")}
                        </Text>
                        <Icon name="chevron-down" size={11} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
                      </View>
                    }
                  />
                </If>

                <If when={Boolean(capabilitiesByEngine()[props.formEngine()]?.hasFastMode)}>
                  <FastModeToggle
                    testID="auto-new-fast-toggle"
                    enabled={props.formFastMode()}
                    onToggle={props.onFastModeToggle}
                  />
                </If>
              </If>

              <Button
                testID="auto-new-submit"
                disabled={Boolean(props.submitting?.())}
                onPress={props.onSubmit}
                hoverStyle={{ backgroundColor: themeColor("settings-btn-secondary-hover-bg", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  minWidth: 68,
                  paddingHorizontal: 16,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
                  opacity: props.submitting?.() ? 0.55 : 1,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.sm,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("msg-assistant-text", tokens().textPrimary),
                  }}
                >
                  {props.submitting?.()
                    ? tr("automations.validatingHook")
                    : props.editing()
                      ? tr("auto.saveSubmit")
                      : tr("auto.createSubmit")}
                </Text>
              </Button>
            </View>
          </View>
        </View>
      </View>
    </>
  );
}
