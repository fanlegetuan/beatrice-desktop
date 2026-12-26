/**
 * [INPUT]:  A conversation as `StreamSource`: its messages and what stands for one of them, what is above and below them.
 * [OUTPUT]: The messages in a column that is scrolled: it follows the latest one until the reader goes up and then stays where
 *           they read, whatever grows above or is loaded; the place is kept for each conversation and window. Only a part of a
 *           long conversation is made. With find in page, the rail of questions, what is new, and quoting of a selection.
 *           Reactive state (`messageStreamState.ts`), anchoring (`messageStreamAnchor.ts`), and event/effect orchestration
 *           (`messageStreamController.ts`) are split cleanly from this thin presentation shell.
 * [POS]:    `src/components/chat/`. Solo (`features/solo/SoloMessageStream.tsx`) and the chats of a team space
 *           (`features/team/ChatMessageStream.tsx`) only say what they show and do. Upstream: `components/chat/MessageStream.tsx`.
 */
import { Scroll, View, type JSX } from "nsh";
import { fade } from "../../theme/blend";
import { createMessageStreamAnchor } from "./messageStreamAnchor";
import { createMessageStreamController } from "./messageStreamController";
import type { MessageStreamProps, StreamRow, StreamSource } from "./messageStreamModel";
import { createMessageStreamState } from "./messageStreamState";
import { PictureReceiver } from "./pictureFile";
import { EarlierButton, StreamOverlays } from "./StreamOverlays";

export type { MessageStreamProps, StreamRow, StreamSource };

export function MessageStream(props: MessageStreamProps): JSX.Element {
  const state = createMessageStreamState(props);
  const anchor = createMessageStreamAnchor(state);
  const ctrl = createMessageStreamController(state, anchor);
  const { source } = state;

  return (
    <View
      onKeyDown={ctrl.handleKeyDown}
      ref={(node) => {
        state.rt.root = node;
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}
    >
      <PictureReceiver.Provider value={state.sendPicture}>
        <Scroll
          testID={source.testID.scroll}
          ref={(node) => state.scrollRef.set(node)}
          onWheel={ctrl.handleWheel}
          onScroll={ctrl.handleScroll}
          onLayout={({ bounds }) => ctrl.handleScrollLayout(bounds)}
          scrollEventThrottle={16}
          style={{ flex: 1, minHeight: 0, minWidth: 0 }}
          contentStyle={{
            paddingHorizontal: state.columnLayout().messagePad,
            paddingTop: state.contentPaddingTop(),
            paddingBottom: state.contentPaddingBottom(),
          }}
        >
          <View
            testID={source.testID.column}
            onLayout={({ bounds }) => ctrl.handleColumnLayout(bounds)}
            style={{
              width: "100%",
              maxWidth: state.columnLayout().messageWidth,
              minWidth: 0,
              alignSelf: "center",
              gap: 14,
            }}
          >
            <EarlierButton
              hidden={state.windowedMessages().hiddenCount}
              more={Boolean(source.older?.more())}
              loading={Boolean(source.older?.loading())}
              onPress={ctrl.showEarlier}
            />

            <Each of={state.windowedMessages().visible} key={(msg) => msg.id}>
              {(msg) => {
                const msgMatches = () => state.matchCountFor(msg().id);
                const isCurrentTarget = () => state.currentMatchMsgId() === msg().id && msgMatches() > 0;

                return (
                  <If when={!source.hides?.(msg())}>
                    <View
                      testID={source.testID.row(msg().id)}
                      onLayout={({ bounds }) => ctrl.handleRowLayout(msg(), bounds)}
                      style={{ width: "100%", minWidth: 0, position: "relative" }}
                    >
                      {source.row(msg, {
                        matchCount: msgMatches,
                        isCurrentMatch: isCurrentTarget,
                        railCompact: state.railCompact,
                        shortTableFitContent: state.shortTableFitContent,
                        onSelectionChange: ctrl.handleSelectionChange,
                      })}
                    </View>
                  </If>
                );
              }}
            </Each>
            {source.end?.()}
            <If when={source.next && state.windowedMessages().windowCoversEnd}>{source.next?.row()}</If>
          </View>
        </Scroll>
      </PictureReceiver.Provider>

      {/* Upstream `CCAgentSessionView.tsx:4679`: 32px soft vertical fade over bottom of scrolled messages */}
      <If when={state.bottomFadeColor()}>
        {(bg) => (
          <View
            testID="chat-stream-bottom-fade"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 32,
              pointerEvents: "none",
              backgroundImage: `linear-gradient(to top, ${bg()}, ${fade(bg(), 0)})`,
            }}
          />
        )}
      </If>

      <StreamOverlays
        selectionQuoteAnchor={() => (source.quote ? state.selectionQuoteAnchor() : null)}
        viewportWidth={state.viewportWidth}
        viewportHeight={state.viewportHeight}
        streamContentMaxWidth={() => state.columnLayout().messageWidth}
        nearBottom={state.nearBottom}
        unreadCount={state.unreadCount}
        showJumpDown={state.showJumpDown}
        navRailEntries={state.navRailEntries}
        navRailActiveId={state.navRailActiveId}
        navRailVisibleRange={state.navRailVisibleRange}
        scrollActivityTick={state.scrollActivityTick}
        sessionId={state.sessionId}
        prevDisplayId={state.prevDisplayId}
        prevPreview={state.prevPreview}
        testID={source.testID}
        isConversation={source.isConversation}
        onAddQuoteToChat={(quote) => source.quote?.add(quote)}
        onAskQuoteInSideChat={source.quote?.ask}
        onDismissQuote={() => state.selectionQuoteAnchor.set(null)}
        onJumpToBottom={anchor.jumpToBottom}
        onJumpToMessage={(messageId) => anchor.scrollToUserMessage(messageId, true)}
        onJumpToPrevUserMsg={ctrl.handleJumpToPrevUserMsg}
      />
    </View>
  );
}
