/**
 * [INPUT]:  `QuickChatController`, narrow-window flag getter, `appMode`, `activeSessionId`.
 * [OUTPUT]: `QuickChatHeader` rendering the 48px Quick Chat top bar: `+` new chat, `新对话 ▾`
 *           recent-sessions history popover, open-full, expand/restore, and `—` minimize controls.
 * [POS]:    Header bar for `QuickChatPopup` (`src/components/layout/QuickChatHeader.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentLocale, tr } from "../../i18n";
import { activeSessionId, appMode } from "../../state/appStore";
import { formatSidebarRelativeTime } from "../../state/models/chatLayoutModel";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { AppPopover, beatriceTooltip } from "../ui";
import { closeQuickChatPopup } from "./quickChatControl";
import type { QuickChatController } from "./quickChatController";

export function QuickChatHeader(props: {
  ctrl: QuickChatController;
  narrow: () => boolean;
}) {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      style={{
        height: 48,
        paddingHorizontal: SPACE["3"],
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderSubtle),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1"],
        flexShrink: 0,
      }}
    >
      <Button
        testID="quick-chat-new-btn"
        accessibilityLabel={tr("quickChat.newConversation")}
        tooltip={beatriceTooltip(tr("quickChat.newConversation"), undefined, "bottom")}
        onPress={props.ctrl.handleNewChat}
        hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
        style={{
          width: 28,
          height: 28,
          borderRadius: RADIUS.md,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name="plus" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
      </Button>

      <AppPopover
        testID="quick-chat-history-popover"
        open={props.ctrl.historyMenuOpen()}
        onOpenChange={({ open }) => props.ctrl.historyMenuOpen.set(open)}
        placement="bottom"
        align="start"
        offset={4}
        popupStyle={{
          width: 300,
          maxHeight: 340,
          padding: SPACE["1.5"],
          borderRadius: RADIUS.xl,
        }}
        trigger={
          <Button
            testID="quick-chat-history-btn"
            accessibilityLabel={tr("quickChat.history")}
            hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              maxWidth: 220,
              flexShrink: 1,
            }}
          >
            <Text
              style={{
                fontSize: FONT.sm,
                fontWeight: WEIGHT.medium,
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
                flexShrink: 1,
              }}
            >
              {props.ctrl.activeSelectedSession()?.title || tr("quickChat.newConversation")}
            </Text>
            <Icon name="chevron-down" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        }
      >
        <View style={{ gap: 2 }}>
          <Text
            style={{
              fontSize: FONT["11"],
              color: themeColor("text-tertiary", tokens().textTertiary),
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1"],
            }}
          >
            {tr("quickChat.recent")}
          </Text>
          <If
            when={props.ctrl.recentConversations().length > 0}
            else={
              <Text
                style={{
                  fontSize: FONT.xs,
                  color: themeColor("text-tertiary", tokens().textTertiary),
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["2"],
                }}
              >
                {tr("quickChat.empty")}
              </Text>
            }
          >
            <Scroll style={{ maxHeight: 280 }} contentStyle={{ gap: 2 }}>
              <Each of={props.ctrl.recentConversations()} key={(s) => s.id}>
                {(item) => {
                  const isCurrentMain = () => appMode() === "solo" && activeSessionId() === item().id;
                  const isActive = () => props.ctrl.selectedSessionId() === item().id;
                  const relTime = () => {
                    const ts = item().updatedAt;
                    if (!ts) return "";
                    const iso = typeof ts === "number" ? new Date(ts).toISOString() : String(ts);
                    return formatSidebarRelativeTime(
                      iso,
                      Date.now(),
                      currentLocale() === "en-US" ? "en" : "zh-CN",
                    );
                  };
                  return (
                    <Button
                      testID={`quick-chat-history-item-${item().id}`}
                      disabled={isCurrentMain()}
                      onPress={() => {
                        props.ctrl.selectedSessionId.set(item().id);
                        props.ctrl.resetQuickDraftOverrides();
                        props.ctrl.historyMenuOpen.set(false);
                      }}
                      hoverStyle={
                        isCurrentMain()
                          ? undefined
                          : { backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }
                      }
                      style={{
                        height: 32,
                        paddingHorizontal: SPACE["2"],
                        borderRadius: RADIUS.lg,
                        backgroundColor: isActive()
                          ? themeColor("sidebar-item-active", tokens().sidebarItemActive)
                          : "transparent",
                        opacity: isCurrentMain() ? 0.55 : 1,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["2"],
                      }}
                    >
                      <View
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: RADIUS.md,
                          backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Icon
                          name={item().engine === "codex" ? "codex-mark" : "claude-mark"}
                          size={12}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                      </View>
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
                        {item().title}
                      </Text>
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                        {isCurrentMain() ? tr("quickChat.currentPage") : relTime()}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </Scroll>
          </If>
        </View>
      </AppPopover>

      <View style={{ flex: 1, minWidth: 0 }} />

      <If when={Boolean(props.ctrl.selectedSessionId())}>
        <Button
          testID="quick-chat-open-full-btn"
          accessibilityLabel={tr("quickChat.openFull")}
          tooltip={beatriceTooltip(tr("quickChat.openFull"), undefined, "bottom")}
          onPress={props.ctrl.handleOpenFullSession}
          hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
          style={{
            width: 28,
            height: 28,
            borderRadius: RADIUS.md,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="external-link" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </If>

      <If when={!props.narrow()}>
        <Button
          testID="quick-chat-expand-btn"
          accessibilityLabel={props.ctrl.expanded() ? tr("quickChat.restore") : tr("quickChat.expand")}
          tooltip={beatriceTooltip(props.ctrl.expanded() ? tr("quickChat.restore") : tr("quickChat.expand"), undefined, "bottom")}
          onPress={() => props.ctrl.expanded.set(!props.ctrl.expanded())}
          hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
          style={{
            width: 28,
            height: 28,
            borderRadius: RADIUS.md,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name={props.ctrl.expanded() ? "minimize-2" : "maximize-2"}
            size={14}
            color={themeColor("text-secondary", tokens().textSecondary)}
          />
        </Button>
      </If>

      <Button
        testID="quick-chat-close-btn"
        accessibilityLabel={tr("quickChat.minimize")}
        tooltip={beatriceTooltip(tr("quickChat.minimize"), "Esc", "bottom")}
        onPress={() => closeQuickChatPopup()}
        hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
        style={{
          width: 28,
          height: 28,
          borderRadius: RADIUS.md,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="minus" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
      </Button>
    </View>
  );
}
