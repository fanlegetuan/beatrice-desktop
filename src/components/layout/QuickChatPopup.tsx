/**
 * [INPUT]:  `quickChatOpen`, `createQuickChatController`, `QuickChatHeader`, `QuickChatComposer`.
 * [OUTPUT]: Right-docked Quick Chat drawer (`SoloQuickChat`), aligned 1:1 with upstream
 *           `SoloQuickChat.tsx` and `NewMakerDraftRoute.tsx`, re-exporting all `quickChatControl`
 *           helpers for callers/tests.
 * [POS]:    Lazy-loaded Quick Chat drawer shell (`src/components/layout/QuickChatPopup.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View } from "nsh";
import { tr } from "../../i18n";
import { quickChatOpen } from "../../state/appStore";
import { sideChatBusy } from "../../state/rightSidebarExtrasStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { TITLE_BAR_HEIGHT } from "./chromeLayoutModel";
import { QuickChatComposer } from "./QuickChatComposer";
import { QuickChatHeader } from "./QuickChatHeader";
import {
  QUICK_CHAT_BAR_HEIGHT,
  closeQuickChatPopup,
  focusQuickChatLauncher,
  openQuickChatPopup,
  quickChatInputFocused,
  quickChatLauncherFocused,
  registerQuickChatLauncherRef,
  toggleQuickChatPopup,
} from "./quickChatControl";
import { createQuickChatController } from "./quickChatController";

export {
  closeQuickChatPopup,
  focusQuickChatLauncher,
  openQuickChatPopup,
  quickChatInputFocused,
  quickChatLauncherFocused,
  registerQuickChatLauncherRef,
  toggleQuickChatPopup,
};

export function QuickChatPopup(props: { narrow?: boolean } = {}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createQuickChatController();

  const drawerWidth = () => {
    if (props.narrow) return 380;
    return ctrl.expanded() ? 560 : 420;
  };

  return (
    <If when={quickChatOpen()}>
      <View
        testID="solo-quick-chat-panel"
        style={{
          position: "absolute",
          top: TITLE_BAR_HEIGHT,
          right: 0,
          bottom: props.narrow ? 0 : QUICK_CHAT_BAR_HEIGHT,
          width: drawerWidth(),
          maxWidth: "92%",
          zIndex: 48,
          borderLeftWidth: 1,
          borderTopWidth: 1,
          borderColor: themeColor("sidebar-border", tokens().borderDefault),
          backgroundColor: themeColor("surface", tokens().surface),
          boxShadow: themeShadow("menu"),
          overflow: "hidden",
          flexDirection: "column",
        }}
      >
        <QuickChatHeader ctrl={ctrl} narrow={() => Boolean(props.narrow)} />

        {/* Clean scrollable conversation canvas (blank when starting a new conversation, matching Electron) */}
        <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["4"], gap: SPACE["3"] }}>
          <Each of={ctrl.displayMessages()} key={(m) => m.id}>
            {(msg) => {
              const isUser = () => msg().role === "user";
              return (
                <View
                  style={{
                    alignSelf: isUser() ? "flex-end" : "stretch",
                    maxWidth: isUser() ? "86%" : "100%",
                    paddingHorizontal: isUser() ? SPACE["3.5"] : SPACE["1"],
                    paddingVertical: isUser() ? SPACE["2.5"] : SPACE["1"],
                    borderRadius: isUser() ? RADIUS["2xl"] : RADIUS.lg,
                    borderWidth: isUser() ? 1 : 0,
                    borderColor: themeColor("msg-user-border", tokens().borderDefault),
                    backgroundColor: isUser()
                      ? themeColor("msg-user-bg", tokens().surfaceElevated)
                      : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.sm,
                      lineHeight: 22,
                      color: themeColor("text-primary", tokens().textPrimary),
                    }}
                  >
                    {msg().content}
                  </Text>
                </View>
              );
            }}
          </Each>

          <If when={sideChatBusy() || ctrl.isSelectedStreaming()}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("quickChat.thinking")}
            </Text>
          </If>
        </Scroll>

        <QuickChatComposer ctrl={ctrl} />
      </View>
    </If>
  );
}
