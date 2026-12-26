/**
 * [INPUT]:  Stream source contracts, chat scroll snapshots, and ordered messages.
 * [OUTPUT]: Shared `StreamRow`, `StreamSource`, `MessageStreamProps` types, scroll guard constants,
 *           and pure windowing/plan helpers (`computeSessionScrollPlan`, `computeWindowedStreamMessages`).
 * [POS]:    `src/components/chat/`, extracted from `MessageStream.tsx` without altering reactive evaluation order.
 */
import type { JSX } from "nsh";
import type { TextViewSelectionEvent } from "nsh/base";
import type { ChatScrollSnapshot } from "../../state/chatScrollStore";
import {
  resolveWindowStartIdForAnchor,
  sliceBidirectionalWindow,
  type ViewportAnchorState,
} from "../../state/models/scrollFollowModel";
import type { ResolvedChatColumnLayout } from "../../state/models/chatLayoutModel";
import type { SoloMessage } from "../../transport/types";
import type { ChatQuote } from "./chatQuotesModel";
import type { SendPicture } from "./pictureFile";

export const INITIAL_MESSAGE_WINDOW = 60;
/** Smooth programmatic jump settling window so synthetic scroll frames do not prematurely un-suppress PrevMessageJumpChip. */
export const PROGRAMMATIC_JUMP_GUARD_MS = 650;
/** Burst guard for non-animated programmatic layout compensations & session restores (covers busy Windows 150% DPI frames). */
export const PROGRAMMATIC_SYNC_GUARD_MS = 450;
/** Reflow settling guard so Scroll offset clamping during width/mode changes never overwrites a reading anchor or unpins tail follow. */
export const LAYOUT_REFLOW_GUARD_MS = 250;

export const HISTORY_NAV_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);

/** What the stream knows about the row it asks for. */
export interface StreamRow {
  matchCount: () => number;
  isCurrentMatch: () => boolean;
  railCompact: () => boolean;
  shortTableFitContent: () => boolean;
  onSelectionChange: (event: TextViewSelectionEvent) => void;
}

/** Where the messages come from and what a conversation of this kind can do. The same object for as long as the stream is there. */
export interface StreamSource {
  /** Names the parts in tests. */
  testID: { scroll: string; column: string; row: (messageId: string) => string; unread?: string; jump?: string };
  /** Changes with the conversation; "" while there is none. */
  id: () => string;
  messages: () => SoloMessage[];
  /** The place in it is kept under this name. */
  scope: (id: string) => string;
  /** Goes up with each message sent from this window: the stream goes to the end then. */
  latestSeq: (id: string) => number;
  row: (message: () => SoloMessage, row: StreamRow) => JSX.Element;
  /** Left out: for one that is told elsewhere. */
  hides?: (message: SoloMessage) => boolean;
  /** Whether find in page looks here. */
  find?: boolean;
  /** Messages that are not here yet. */
  older?: { more: () => boolean; loading: () => boolean; load: () => Promise<unknown> | void };
  quote?: { add: (quote: ChatQuote) => void; ask?: (quote: ChatQuote) => void };
  /** Puts a picture with the message being written; `null` while none can be sent. */
  sendPicture?: () => SendPicture | null;
  /** Of a team space rather than a task. */
  isConversation?: boolean;
  onEnter?: () => void;
  onLeave?: (id: string) => void;
  onVisible?: (messages: readonly SoloMessage[]) => void;
  paddingBottom?: number;
  /** Bottom edge fade colour (`null` hides the 32px gradient; defaults to `content-area` when wallpaper is off). */
  bottomFadeColor?: () => string | null;
  /** Below the last message. */
  end?: () => JSX.Element;
  /** Below the last message too, but only while that is made: of a long conversation it may be a part further up. */
  next?: { row: () => JSX.Element; shown: (shown: boolean) => void };
}

export interface MessageStreamProps {
  source: StreamSource;
  layout?: (width: number) => ResolvedChatColumnLayout;
}

export interface SessionScrollPlan {
  sid: string;
  epoch: number;
  saved: ChatScrollSnapshot | null;
  startId: string | null;
  nearBottom: boolean;
  unreadKeys: string[];
}

export function computeSessionScrollPlan(args: {
  sid: string;
  epoch: number;
  saved: ChatScrollSnapshot | undefined;
  orderedIds: readonly string[];
}): SessionScrollPlan {
  const { sid, epoch, saved, orderedIds } = args;
  if (saved && !saved.nearBottom && saved.anchorMessageId) {
    const startId =
      resolveWindowStartIdForAnchor({
        orderedIds,
        anchorMessageId: saved.anchorMessageId,
        tailLimit: INITIAL_MESSAGE_WINDOW,
        bufferAbove: 10,
      }) ??
      (saved.windowStartId && orderedIds.includes(saved.windowStartId)
        ? saved.windowStartId
        : orderedIds.length > INITIAL_MESSAGE_WINDOW
          ? orderedIds[Math.max(0, orderedIds.length - INITIAL_MESSAGE_WINDOW)] ?? null
          : null);
    return {
      sid,
      epoch,
      saved,
      startId,
      nearBottom: false,
      unreadKeys: [...saved.unreadKeys],
    };
  }
  return {
    sid,
    epoch,
    saved: null,
    startId: null,
    nearBottom: true,
    unreadKeys: [],
  };
}

export function computeWindowedStreamMessages(args: {
  all: SoloMessage[];
  findingActive: boolean;
  currentMatchMsgId: string | null;
  tailLimit: number;
  windowStartId: string | null;
  forwardCount: number;
  currentAnchor: ViewportAnchorState | null;
  restoringSnapshot: ChatScrollSnapshot | null;
}) {
  const { all, findingActive, currentMatchMsgId, tailLimit, windowStartId, forwardCount, currentAnchor, restoringSnapshot } = args;
  if (findingActive) {
    if (all.length <= INITIAL_MESSAGE_WINDOW * 2) {
      return {
        visible: all,
        hiddenCount: 0,
        hiddenBelowCount: 0,
        windowStartIdx: 0,
        windowCoversEnd: true,
      };
    }
    const effectiveStartId = currentMatchMsgId
      ? resolveWindowStartIdForAnchor({
          orderedIds: all.map((m) => m.id),
          anchorMessageId: currentMatchMsgId,
          tailLimit: INITIAL_MESSAGE_WINDOW,
          bufferAbove: 10,
        })
      : windowStartId;
    return sliceBidirectionalWindow({
      all,
      tailLimit,
      windowStartId: effectiveStartId,
      forwardCount,
      anchorId: currentMatchMsgId ?? currentAnchor?.anchorMessageId ?? restoringSnapshot?.anchorMessageId ?? null,
      fallbackAnchorIds: currentAnchor?.fallbackAnchorIds ?? restoringSnapshot?.fallbackAnchorIds,
      bufferAbove: 10,
    });
  }
  return sliceBidirectionalWindow({
    all,
    tailLimit,
    windowStartId,
    forwardCount,
    anchorId: currentAnchor?.anchorMessageId ?? restoringSnapshot?.anchorMessageId ?? null,
    fallbackAnchorIds: currentAnchor?.fallbackAnchorIds ?? restoringSnapshot?.fallbackAnchorIds,
    bufferAbove: 10,
  });
}
