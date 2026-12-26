/**
 * INPUT:  Chat layout mode & wide width percentage state from `src/state/chatLayoutPreferenceStore.ts`
 *         and unified column math from `src/features/solo/chatLayoutModel.ts`.
 * OUTPUT: Appearance settings rows (`对话布局` Standard/Wide segmented toggle + conditional `内容宽度`
 *         50%–100% step-5% slider with live preview, Escape/unmount cancel, per-row default override
 *         reset controls, and miniature `ChatLayoutPreview`).
 * POS:    Mounted inside the Appearance "Sidebar & panels" card (`LayoutResetControl.tsx`), matching
 *         upstream `client/apps/desktop/src/renderer/components/settings/ChatLayoutSettings.tsx`.
 */
import { cleanup, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { tr } from "../../i18n";
import {
  CHAT_WIDTH_PERCENT,
  cancelChatLayoutPreview,
  chatLayoutMode,
  chatLayoutSavedWidthPercent,
  effectiveChatLayoutWidthPercent,
  previewChatLayoutWidth,
  setChatLayoutModePref,
  setChatLayoutWidthPref,
  type ChatLayoutMode,
} from "../../state/chatLayoutPreferenceStore";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { STANDARD_CHAT_MESSAGE_WIDTH, getChatColumnWidths } from "../solo/chatLayoutModel";
import {
  DefaultOverrideControls,
  SETTINGS_ROW_PAD,
  SettingsRowDivider,
  SettingsSegmentedControl,
} from "./settingsRowStyles";

const PREVIEW_PANE_WIDTH = 1600;
const PREVIEW_CARD_WIDTH = 96;
const PREVIEW_INNER_WIDTH = PREVIEW_CARD_WIDTH - 2; // 1px border on each side

function ChatLayoutPreview(props: { width: () => number }) {
  const tokens = () => activeTheme().tokens;
  const dims = () =>
    getChatColumnWidths(PREVIEW_PANE_WIDTH, STANDARD_CHAT_MESSAGE_WIDTH, props.width());
  const msgWidthPx = () => (dims().messageWidth / PREVIEW_PANE_WIDTH) * PREVIEW_INNER_WIDTH;
  const inputWidthPx = () => (dims().inputWidth / PREVIEW_PANE_WIDTH) * PREVIEW_INNER_WIDTH;

  return (
    <View
      testID="chat-layout-preview"
      style={{
        width: PREVIEW_CARD_WIDTH,
        flexShrink: 0,
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("content-area", tokens().surface),
        paddingVertical: SPACE["1"],
        alignItems: "center",
        gap: SPACE["1"],
      }}
    >
      <View
        testID="chat-layout-preview-column"
        style={{
          width: msgWidthPx(),
          gap: SPACE["1"],
          alignItems: "stretch",
        }}
      >
        <View
          style={{
            alignSelf: "flex-end",
            width: Math.max(10, msgWidthPx() * 0.3),
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("msg-user-border", tokens().borderSubtle),
            backgroundColor: themeColor("msg-user-bg", tokens().surfaceElevated),
            paddingHorizontal: SPACE["1"],
            paddingVertical: SPACE["0.5"],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              height: 1,
              width: "100%",
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("msg-user-text", tokens().textPrimary),
              opacity: 0.25,
            }}
          />
        </View>
        <View style={{ width: "100%", gap: SPACE["0.5"] }}>
          <View
            style={{
              height: 1,
              width: "100%",
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("msg-assistant-text", tokens().textPrimary),
              opacity: 0.2,
            }}
          />
          <View
            style={{
              height: 1,
              width: Math.max(8, msgWidthPx() * 0.6),
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("msg-assistant-text", tokens().textPrimary),
              opacity: 0.2,
            }}
          />
        </View>
      </View>

      <View
        testID="chat-layout-preview-input"
        style={{
          width: inputWidthPx(),
          height: 12,
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("chat-input-border", tokens().borderDefault),
          backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
          paddingHorizontal: SPACE["1"],
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View
          style={{
            height: 1,
            width: Math.max(6, inputWidthPx() * 0.2),
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("text-tertiary", tokens().textTertiary),
            opacity: 0.3,
          }}
        />
        <View
          style={{
            width: 4,
            height: 4,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("text-secondary", tokens().textSecondary),
          }}
        />
      </View>
    </View>
  );
}

/** Settings Appearance rows for Standard vs Wide chat column width (upstream `ChatLayoutSettings.tsx`). */
export function ChatLayoutSettings() {
  const tokens = () => activeTheme().tokens;
  const mode = () => chatLayoutMode();
  const width = () => effectiveChatLayoutWidthPercent();
  const savedWidth = () => chatLayoutSavedWidthPercent();
  const displayWidth = () => `${width()}%`;

  cleanup(() => {
    cancelChatLayoutPreview();
  });

  const layoutRowHighlight = () => highlightedSettingsSection() === "chat-layout";
  const widthRowHighlight = () => highlightedSettingsSection() === "chat-width";

  const modeOptions = (): ReadonlyArray<{ value: ChatLayoutMode; label: string; testID: string }> => [
    {
      value: "standard",
      label: tr("settings.appearance.chatLayout.standard"),
      testID: "settings-chat-layout-standard",
    },
    {
      value: "wide",
      label: tr("settings.appearance.chatLayout.wide"),
      testID: "settings-chat-layout-wide",
    },
  ];

  return (
    <View testID="settings-chat-layout-group">
      {/* Row 1: Chat layout mode (Standard / Wide) */}
      <View
        testID="settings-chat-layout"
        style={{
          padding: SETTINGS_ROW_PAD,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
          ...(layoutRowHighlight()
            ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
            : {}),
        }}
      >
        <View style={{ flex: 1, minWidth: 160, gap: SPACE["1"] }}>
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              letterSpacing: 0.12,
              color: themeColor("settings-section-sublabel", tokens().textPrimary),
            }}
          >
            {tr("settings.appearance.chatLayout.label")}
          </Text>
        </View>

        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: SPACE["2"],
          }}
        >
          <DefaultOverrideControls
            isCustomized={mode() === "wide"}
            badgeTestID="settings-chat-layout-customized-badge"
            resetTestID="settings-chat-layout-reset"
            onReset={() => setChatLayoutModePref("standard")}
          />
          <SettingsSegmentedControl<ChatLayoutMode>
            testID="settings-chat-layout-segmented"
            ariaLabel={tr("settings.appearance.chatLayout.label")}
            value={mode()}
            onValueChange={(next) => setChatLayoutModePref(next)}
            options={modeOptions()}
          />
        </View>
      </View>

      {/* Row 2: Wide content width slider + miniature preview (shown only in Wide mode) */}
      <If when={mode() === "wide"}>
        <SettingsRowDivider />
        <View
          testID="settings-chat-width"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              cancelChatLayoutPreview();
            }
          }}
          style={{
            padding: SETTINGS_ROW_PAD,
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["3"],
            ...(widthRowHighlight()
              ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
              : {}),
          }}
        >
          <View style={{ flex: 1, minWidth: 180, gap: SPACE["1"] }}>
            <Text
              style={{
                fontSize: FONT["13"],
                fontWeight: WEIGHT.medium,
                letterSpacing: 0.12,
                color: themeColor("settings-section-sublabel", tokens().textPrimary),
              }}
            >
              {tr("settings.appearance.chatLayout.width")}
            </Text>
            <Text
              style={{
                fontSize: FONT.xs,
                lineHeight: 17,
                color: themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {tr("settings.appearance.chatLayout.hint")}
            </Text>
          </View>

          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "flex-end",
              columnGap: SPACE["3"],
              rowGap: SPACE["2"],
            }}
          >
            <DefaultOverrideControls
              isCustomized={savedWidth() !== CHAT_WIDTH_PERCENT.defaultValue}
              badgeTestID="settings-chat-width-customized-badge"
              resetTestID="settings-chat-width-reset"
              onReset={() => setChatLayoutWidthPref(CHAT_WIDTH_PERCENT.defaultValue)}
            />

            <View
              style={{
                width: 320,
                maxWidth: "100%",
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["3"],
              }}
            >
              <Slider
                testID="settings-chat-width-slider"
                accessibilityLabel={tr("settings.appearance.chatLayout.width")}
                min={CHAT_WIDTH_PERCENT.min}
                max={CHAT_WIDTH_PERCENT.max}
                step={CHAT_WIDTH_PERCENT.step}
                value={width()}
                onChange={({ value }) => {
                  const next = Array.isArray(value) ? value[0] : value;
                  previewChatLayoutWidth(next);
                }}
                onChangeEnd={({ value }) => {
                  const next = Array.isArray(value) ? value[0] : value;
                  setChatLayoutWidthPref(next);
                }}
                style={{ flex: 1, minWidth: 120 }}
                trackStyle={{ height: 24, justifyContent: "center" }}
                indicatorStyle={{
                  height: 6,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("surface-chip", tokens().surfaceElevated),
                }}
                rangeStyle={{
                  height: 6,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("accent-cta-bg", tokens().accentBg),
                }}
                thumbStyle={{
                  width: 16,
                  height: 16,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("settings-input-bg", tokens().surfaceCard),
                }}
              />
              <Text
                testID="settings-chat-width-value"
                style={{
                  width: 40,
                  flexShrink: 0,
                  textAlign: "right",
                  fontSize: FONT["13"],
                  color: themeColor("settings-section-sublabel", tokens().textSecondary),
                }}
              >
                {displayWidth()}
              </Text>
              <ChatLayoutPreview width={width} />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
