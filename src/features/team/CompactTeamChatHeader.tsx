/**
 * INPUT:  `CompactTeamChatController` and panel header callbacks/flags from `TeamChatWindowPanels.tsx`
 * OUTPUT: `CompactTeamChatHeader` (new chat, history dropdown trigger, open-page, expand, close) and `CompactTeamChatHistoryOverlay`
 * POS:    Compact Team chat header & floating history switcher (`src/features/team/`)
 */
import { platform, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AttentionDot } from "../../components/sidebar/AttentionDot";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { CHROME, FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { CompactTeamChatController } from "./compactTeamChatController";

export function CompactTeamChatHeader(props: {
  panelTestID: string;
  windowInset?: boolean;
  explicitChatBinding?: boolean;
  minimizeIcon?: boolean;
  expanded?: () => boolean;
  onToggleExpand?: () => void;
  onOpenInChatPage?: (chatId: string | null, employeeId: string | null) => void;
  onClose: () => void;
  ctrl: CompactTeamChatController;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        height: props.windowInset ? CHROME.headerHeight : 44,
        paddingLeft: SPACE["3"],
        paddingRight: props.windowInset && platform.os !== "macos" ? 142 : SPACE["3"],
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderSubtle),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        flexShrink: 0,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
        <If when={!props.explicitChatBinding}>
          <Button
            testID={`${props.panelTestID}-new-chat-btn`}
            accessibilityLabel={tr("team.chat.dock.new")}
            tooltip={beatriceTooltip(tr("team.chat.dock.new"))}
            onPress={() => props.ctrl.handleStartNewChat()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name="square-pen" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </If>

        <Button
          testID={`${props.panelTestID}-history-btn`}
          accessibilityLabel={tr("team.chat.dock.history")}
          onPress={() => {
            props.ctrl.historyOpen.set(!props.ctrl.historyOpen());
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1"],
            maxWidth: "85%",
          }}
        >
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              color: themeColor("text-primary", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
              flexShrink: 1,
            }}
          >
            {props.ctrl.activeChat()?.title || tr("team.chat.dock.new")}
          </Text>
          <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </Button>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["0.5"], flexShrink: 0 }}>
        <If when={Boolean(props.onOpenInChatPage)}>
          <Button
            testID={`${props.panelTestID}-open-page-btn`}
            accessibilityLabel={tr("team.chat.dock.expand")}
            tooltip={beatriceTooltip(tr("team.chat.dock.expand"))}
            onPress={() =>
              props.onOpenInChatPage?.(
                props.ctrl.activeChat()?.id ?? null,
                props.ctrl.activeEmployee()?.id ?? null,
              )
            }
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="maximize-2" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </If>

        <If when={Boolean(props.onToggleExpand)}>
          <Button
            testID={`${props.panelTestID}-expand-btn`}
            accessibilityLabel={props.expanded?.() ? tr("team.floating.restore") : tr("team.floating.expand")}
            tooltip={beatriceTooltip(props.expanded?.() ? tr("team.floating.restore") : tr("team.floating.expand"))}
            onPress={() => props.onToggleExpand?.()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={props.expanded?.() ? "minimize-2" : "expand"}
              size={14}
              color={themeColor("text-secondary", tokens().textSecondary)}
            />
          </Button>
        </If>

        <Button
          testID={`${props.panelTestID}-close-btn`}
          accessibilityLabel={props.minimizeIcon ? tr("team.chat.dock.minimize") : tr("common.close")}
          tooltip={beatriceTooltip(props.minimizeIcon ? tr("team.chat.dock.minimize") : tr("common.close"))}
          onPress={props.onClose}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            width: 28,
            height: 28,
            borderRadius: RADIUS.md,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name={props.minimizeIcon ? "minus" : "x"}
            size={15}
            color={themeColor("text-secondary", tokens().textSecondary)}
          />
        </Button>
      </View>
    </View>
  );
}

export function CompactTeamChatHistoryOverlay(props: {
  panelTestID: string;
  ctrl: CompactTeamChatController;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={props.ctrl.historyOpen()}>
      <View
        style={{
          position: "absolute",
          top: props.ctrl.showOfferBanner() ? 142 : 46,
          left: SPACE["3"],
          right: SPACE["3"],
          maxHeight: 280,
          zIndex: 30,
          padding: SPACE["1.5"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("popover", tokens().surfaceElevated),
          boxShadow: themeShadow("menu"),
        }}
      >
        <Scroll style={{ maxHeight: 260 }} contentStyle={{ gap: 2 }}>
          <If
            when={props.ctrl.activeHistoryChats().length > 0}
            else={
              <View style={{ padding: SPACE["3"], alignItems: "center" }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.chat.list.empty")}
                </Text>
              </View>
            }
          >
            <Each of={props.ctrl.activeHistoryChats()} key={(c) => c.id}>
              {(c) => {
                const selected = () => props.ctrl.activeChat()?.id === c().id;
                return (
                  <Button
                    testID={`${props.panelTestID}-history-item-${c().id}`}
                    onPress={() => props.ctrl.handleSelectHistoryChat(c())}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      backgroundColor: selected()
                        ? themeColor("surface-hover", tokens().surfaceHover)
                        : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <Text
                      style={{
                        flex: 1,
                        fontSize: FONT["13"],
                        fontWeight: c().has_unread || c().unread_count > 0 ? WEIGHT.semibold : WEIGHT.normal,
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {c().title || tr("team.chat.untitled")}
                    </Text>
                    <If when={c().has_unread || c().unread_count > 0}>
                      <AttentionDot size={7} tone="done" />
                    </If>
                    <If when={selected()}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </If>
        </Scroll>
      </View>
    </If>
  );
}
