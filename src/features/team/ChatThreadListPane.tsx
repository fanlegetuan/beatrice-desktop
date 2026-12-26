/**
 * [INPUT]:  `activeChatId` getter, `onSelectChat` callback, and optional `windowInset` getter.
 * [OUTPUT]: `ChatThreadListPane` — Team 1:1 chat left thread list pane (`M6:team/ChatPage`) assembling
 *           header, quick-employee bar, loading/error banners, grouped thread list, and archived footer.
 * [POS]:    `src/features/team/`, aligned with upstream `ChatThreadList.tsx` and `ChatPage.tsx`.
 */
import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { isAwaited, teamChats } from "../../state/teamStore";
import { showArchivedChats } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { TeamChatSession } from "../../transport/types";
import { ChatQuickEmployeeBar, ChatThreadListHeader } from "./ChatThreadListHeader";
import { ChatThreadListRow } from "./ChatThreadListRow";
import { createChatThreadListController } from "./chatThreadListController";

export function ChatThreadListPane(props: {
  activeChatId: () => string;
  onSelectChat: (chat: TeamChatSession) => void;
  windowInset?: () => boolean;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createChatThreadListController({
    activeChatId: props.activeChatId,
    onSelectChat: props.onSelectChat,
  });

  return (
    <View
      testID="team-chat-list-pane"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: withBackdropAlpha(
          themeColor("content-area", tokens().surfaceElevated),
          wallpaperMode(),
          "d4",
        ),
      }}
    >
      <ChatThreadListHeader controller={ctrl} windowInset={props.windowInset} />

      <If when={ctrl.archivedLoading() || (isAwaited("chats") && teamChats().length === 0)}>
        <View testID="team-chat-list-loading" style={{ padding: SPACE["3"], gap: SPACE["1.5"] }}>
          <View style={{ height: 14, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceCard) }} />
          <View style={{ height: 14, width: 160, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceCard) }} />
        </View>
      </If>

      <If when={Boolean(ctrl.archivedError())}>
        <View
          testID="team-chat-list-error"
          style={{ padding: SPACE["2.5"], gap: SPACE["1.5"], flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
            {ctrl.archivedError() ?? tr("team.chat.list.loadFailed")}
          </Text>
          <Button
            testID="team-chat-list-retry"
            onPress={() => void ctrl.fetchArchivedList()}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["0.5"],
              borderRadius: RADIUS.sm,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
            }}
          >
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.inbox.list.retry")}
            </Text>
          </Button>
        </View>
      </If>

      <ChatQuickEmployeeBar controller={ctrl} />

      {/* Grouped Thread List: Pinned / Recent (or Archived) */}
      <Scroll style={{ flex: 1, minHeight: 0, paddingHorizontal: SPACE["2"], paddingBottom: SPACE["2"] }}>
        <View style={{ gap: SPACE["1"] }}>
          <If when={!showArchivedChats()}>
            <If when={ctrl.groups().pinned.length > 0}>
              <View style={{ gap: SPACE["0.5"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingTop: SPACE["3"], paddingBottom: SPACE["1"] }}>
                  {tr("team.chat.list.pinnedGroup")}
                </Text>
                <Each of={ctrl.groups().pinned} key={(c) => c.id}>
                  {(c) => <ChatThreadListRow chat={c} controller={ctrl} />}
                </Each>
              </View>
            </If>
            <If when={ctrl.groups().recent.length > 0}>
              <View style={{ gap: SPACE["0.5"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingTop: SPACE["3"], paddingBottom: SPACE["1"] }}>
                  {tr("team.chat.list.recent")}
                </Text>
                <Each of={ctrl.groups().recent} key={(c) => c.id}>
                  {(c) => <ChatThreadListRow chat={c} controller={ctrl} />}
                </Each>
              </View>
            </If>
            <If when={ctrl.groups().pinned.length === 0 && ctrl.groups().recent.length === 0}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingVertical: SPACE["4"] }}>
                {tr("team.chat.list.empty")}
              </Text>
            </If>
          </If>

          <If when={showArchivedChats()}>
            <If
              when={ctrl.groups().archived.length > 0}
              else={
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingVertical: SPACE["4"] }}>
                  {tr("team.chat.list.empty")}
                </Text>
              }
            >
              <Each of={ctrl.groups().archived} key={(c) => c.id}>
                {(c) => <ChatThreadListRow chat={c} controller={ctrl} />}
              </Each>
            </If>
          </If>
        </View>
      </Scroll>

      {/* Upstream ChatThreadList.tsx:624-634: full-width 36px bottom "已归档" bar */}
      <If when={!showArchivedChats()}>
        <Button
          testID="team-chat-show-archived-btn"
          onPress={() => ctrl.openArchivedList()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
            paddingHorizontal: SPACE["4"],
            borderTopWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
          }}
        >
          <Icon name="archive" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
            {tr("team.chat.list.archived")}
          </Text>
          <If when={ctrl.groups().archived.length > 0}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {String(ctrl.groups().archived.length)}
            </Text>
          </If>
        </Button>
      </If>
    </View>
  );
}
