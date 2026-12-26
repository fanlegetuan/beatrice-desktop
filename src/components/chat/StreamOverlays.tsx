/**
 * [INPUT]:  What `MessageStream.tsx` knows about the place of the reader.
 * [OUTPUT]: What lies over the messages: quoting a selection, what is new, the way down, the rail of questions, the last question.
 * [POS]:    `src/components/chat/`.
 */
import { Text } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { JumpToBottomChip } from "./JumpToBottomChip";
import { MessageNavRail } from "./MessageNavRail";
import { NewMessageIndicator } from "./NewMessageIndicator";
import { PrevMessageJumpChip } from "./PrevMessageJumpChip";
import { SelectionQuoteButton, type SelectionQuoteAnchor } from "./SelectionQuoteButton";
import { TopRightChipStack } from "./TopRightChipStack";
import type { ChatQuote } from "./chatQuotesModel";
import type { NavRailEntry, NavRailVisibleRange } from "./messageNavRailModel";
import { tr } from "../../i18n";
import { messageNavRailEnabled } from "../../state/m3Store";
import { activeTheme } from "../../theme/themeStore";

/** `hidden`: here but not made; `more`: some are not here yet. */
export function EarlierButton(props: { hidden: number; more: boolean; loading: boolean; onPress: () => void }) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={props.hidden > 0 || props.more || props.loading}>
      <Button
        testID="solo-load-earlier-messages-btn"
        disabled={props.loading}
        onPress={props.onPress}
        style={{
          alignSelf: "center",
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: tokens().borderDefault,
          backgroundColor: tokens().surfaceCard,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <Icon name="chevron-up" size={12} color={tokens().textSecondary} />
        <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().textSecondary }}>
          {props.loading ? tr("team.inbox.list.loadingMore") : `${tr("solo.stream.loadEarlier")}${props.hidden > 0 ? ` (${props.hidden})` : ""}`}
        </Text>
      </Button>
    </If>
  );
}

export interface StreamOverlaysProps {
  selectionQuoteAnchor: () => SelectionQuoteAnchor | null;
  viewportWidth: () => number;
  viewportHeight: () => number;
  streamContentMaxWidth: number | (() => number);
  nearBottom: () => boolean;
  unreadCount: () => number;
  showJumpDown: () => boolean;
  navRailEntries: () => NavRailEntry[];
  navRailActiveId: () => string | null;
  navRailVisibleRange: () => NavRailVisibleRange | null;
  scrollActivityTick: () => number;
  sessionId: () => string;
  prevDisplayId: () => string | null;
  prevPreview: () => string;
  onAddQuoteToChat: (quote: ChatQuote) => void;
  testID: { unread?: string; jump?: string };
  isConversation?: boolean;
  onAskQuoteInSideChat?: (quote: ChatQuote) => void;
  onDismissQuote: () => void;
  onJumpToBottom: () => void;
  onJumpToMessage: (messageId: string) => void;
  onNavCoverageChange?: (covers: boolean) => void;
  onJumpToPrevUserMsg: () => void;
}

/** Floating stream overlays (quote bar, unread/jump pills, prompt nav rail, prev-message chip). */
export function StreamOverlays(props: StreamOverlaysProps) {
  return (
    <>
      <SelectionQuoteButton
        anchor={props.selectionQuoteAnchor}
        viewportWidth={props.viewportWidth}
        viewportHeight={props.viewportHeight}
        isConversation={props.isConversation}
        onAddToChat={props.onAddQuoteToChat}
        onAskInSideChat={props.onAskQuoteInSideChat}
        onDismiss={props.onDismissQuote}
      />

      <NewMessageIndicator
        testID={props.testID.unread}
        visible={!props.nearBottom() && props.unreadCount() > 0}
        count={props.unreadCount()}
        onPress={props.onJumpToBottom}
      />

      <JumpToBottomChip
        testID={props.testID.jump}
        visible={props.showJumpDown() && props.unreadCount() === 0 && !props.nearBottom()}
        onPress={props.onJumpToBottom}
      />

      <If when={messageNavRailEnabled()}>
        <MessageNavRail
          entries={props.navRailEntries}
          containerWidth={props.viewportWidth}
          containerHeight={props.viewportHeight}
          contentMaxWidth={props.streamContentMaxWidth}
          activeId={props.navRailActiveId}
          visibleRange={props.navRailVisibleRange}
          scrollActivityTick={props.scrollActivityTick}
          resetKey={props.sessionId}
          onJump={props.onJumpToMessage}
          onNavCoverageChange={props.onNavCoverageChange}
        />
      </If>

      <If when={props.prevDisplayId() !== null}>
        <TopRightChipStack>
          <PrevMessageJumpChip preview={props.prevPreview()} onPress={props.onJumpToPrevUserMsg} />
        </TopRightChipStack>
      </If>
    </>
  );
}
