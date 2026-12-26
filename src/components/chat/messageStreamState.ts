/**
 * [INPUT]:  `MessageStreamProps` from `MessageStream.tsx` and chat scroll/find/layout/theme stores.
 * [OUTPUT]: `createMessageStreamState` owning all reactive signals, declarative transition plans
 *           (`sessionPlan`, `findNavPlan`, `streamTransition`), `linkedSignal` state, nav-rail computeds,
 *           and shared mutable runtime (`MessageStreamRuntime`) with zero synchronous `effect()` writes.
 * [POS]:    `src/components/chat/`, extracted from `MessageStream.tsx`.
 */
import {
  computed,
  linkedSignal,
  signal,
  untracked,
  type ScrollRef,
  type Signal,
  type ViewRef,
} from "nsh";
import { activeWideChatWidthPercent } from "../../state/chatLayoutPreferenceStore";
import {
  chatScrollResetEpoch,
  readChatScrollSnapshot,
  type ChatScrollSnapshot,
} from "../../state/chatScrollStore";
import {
  findCaseSensitive,
  findMatchIndex,
  findQuery,
  findSessionMatches,
  getMessageSearchableText,
  isFindBarIn,
} from "../../state/findInPageStore";
import { HostWindow } from "../../state/frontWindow";
import { messageNavRailEnabled } from "../../state/m3Store";
import {
  STANDARD_CHAT_MESSAGE_WIDTH,
  resolveChatColumnLayout,
  type ResolvedChatColumnLayout,
} from "../../state/models/chatLayoutModel";
import {
  bottomScrollOffset,
  createProgrammaticScrollGuard,
  rebaseUnknownTurnUnreadKey,
  resolveWindowStartIdForAnchor,
  type RowGeometry,
  type ViewportAnchorState,
} from "../../state/models/scrollFollowModel";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import {
  NAV_RAIL_ACTIVE_FUDGE_PX,
  NAV_RAIL_BOTTOM_EXTRA_PX,
  NAV_RAIL_MIN_AVAIL_HEIGHT_PX,
  NAV_RAIL_MIN_ENTRIES,
  NAV_RAIL_RANGE_BOTTOM_EDGE_PX,
  NAV_RAIL_TOP_PX,
  collectUnreadKeys,
  deriveNavRailEntries,
  firstNonEmptyLine,
  hasNavRailRoom,
  pickActiveNavId,
  pickPrevUserMessageId,
  pickVisibleNavRange,
  resolvePrevChipDisplayId,
} from "./messageNavRailModel";
import {
  INITIAL_MESSAGE_WINDOW,
  computeSessionScrollPlan,
  computeWindowedStreamMessages,
  type MessageStreamProps,
} from "./messageStreamModel";
import type { SelectionQuoteAnchor } from "./SelectionQuoteButton";

export interface MessageStreamRuntime {
  userMsgGeom: Map<string, { top: number; bottom: number }>;
  allMsgGeom: Map<string, RowGeometry>;
  currentAnchor: ViewportAnchorState | null;
  restoringSnapshot: ChatScrollSnapshot | null;
  awaitingInitialRestoreApply: boolean;
  restoreSettleTimer: ReturnType<typeof setTimeout> | null;
  pendingJumpTargetId: string | null;
  pendingJumpWithRailOffset: boolean;
  pendingFindJumpId: string | null;
  lastHandledFindKey: string;
  lastFindJumpMsgId: string | null;
  wasFindBarOpen: boolean;
  scopeGeneration: number;
  progGuard: ReturnType<typeof createProgrammaticScrollGuard>;
  programmaticJumpUntilMs: number;
  layoutReflowUntilMs: number;
  lastLayoutWidthSig: string;
  lastSessionId: string;
  lastResetEpoch: number;
  lastFollowLatestSeq: number;
  lastUnreadSid: string;
  prevSeenMsgIds: Set<string>;
  unreadKeys: Set<string>;
  prevSessionUnreadKeys: Set<string>;
  lastOffsetY: number;
  observedOffsetY: number;
  lastProgrammaticTargetY: number | null;
  lastVisibleFirstId: string | null;
  lastNearBottom: boolean;
  lastWindowLimit: number;
  root: ViewRef | null;
  innerHeight: number;
  prevIdleTimer: ReturnType<typeof setTimeout> | null;
  jumpIdleTimer: ReturnType<typeof setTimeout> | null;
  fetchingOlder: boolean;
}

export function createMessageStreamState(props: MessageStreamProps) {
  const { source } = props;
  const sendPicture = () => source.sendPicture?.() ?? null;
  const ownWindow = HostWindow();
  // Computed here: it also scrolls and is laid out while another window is in front, whose task is not meant then.
  const sessionId = computed(source.id);
  const messages = computed(source.messages);
  const finding = computed(() => Boolean(source.find) && isFindBarIn(ownWindow));
  const followLatestSeq = computed(() => {
    const sid = sessionId();
    return sid ? source.latestSeq(sid) : 0;
  });

  const activeMatches = computed(() =>
    finding()
      ? findSessionMatches(
          messages().map((m) => ({ id: m.id, text: getMessageSearchableText(m) })),
          findQuery(),
          findCaseSensitive(),
        )
      : [],
  );
  const matchCountByMsgId = computed(() => {
    const counts = new Map<string, number>();
    for (const item of activeMatches()) {
      counts.set(item.messageId, (counts.get(item.messageId) ?? 0) + 1);
    }
    return counts;
  });
  const currentMatchMsgId = computed(() => activeMatches()[findMatchIndex()]?.messageId ?? null);
  const matchCountFor = (msgId: string) => matchCountByMsgId().get(msgId) ?? 0;

  // Shared mutable runtime state (burst-aware programmatic scroll guard + layout geometry caches).
  const rt: MessageStreamRuntime = {
    userMsgGeom: new Map<string, { top: number; bottom: number }>(),
    allMsgGeom: new Map<string, RowGeometry>(),
    currentAnchor: null,
    restoringSnapshot: null,
    awaitingInitialRestoreApply: false,
    restoreSettleTimer: null,
    pendingJumpTargetId: null,
    pendingJumpWithRailOffset: true,
    pendingFindJumpId: null,
    lastHandledFindKey: "",
    lastFindJumpMsgId: null,
    wasFindBarOpen: false,
    scopeGeneration: 0,
    progGuard: createProgrammaticScrollGuard(),
    programmaticJumpUntilMs: 0,
    layoutReflowUntilMs: 0,
    lastLayoutWidthSig: "",
    lastSessionId: "",
    lastResetEpoch: -1,
    lastFollowLatestSeq: 0,
    lastUnreadSid: "",
    prevSeenMsgIds: new Set<string>(),
    unreadKeys: new Set<string>(),
    prevSessionUnreadKeys: new Set<string>(),
    lastOffsetY: 0,
    observedOffsetY: 0,
    lastProgrammaticTargetY: null,
    lastVisibleFirstId: null,
    lastNearBottom: true,
    lastWindowLimit: INITIAL_MESSAGE_WINDOW,
    root: null,
    innerHeight: 0,
    prevIdleTimer: null,
    jumpIdleTimer: null,
    fetchingOlder: false,
  };

  const sessionPlan = computed(() => {
    const sid = sessionId();
    const epoch = chatScrollResetEpoch();
    const saved = sid ? readChatScrollSnapshot(source.scope(sid)) : undefined;
    return computeSessionScrollPlan({
      sid,
      epoch,
      saved,
      orderedIds: untracked(messages).map((m) => m.id),
    });
  });

  let lastFindPlanSid = "";
  let lastFindPlanKey = "";
  let wasFindPlanOpen = false;
  let lastFindPlanTargetId: string | null = null;
  const findNavPlan = computed(() => {
    const open = finding();
    const q = findQuery().trim();
    const idx = findMatchIndex();
    const targetId = currentMatchMsgId();
    const sid = sessionId();
    if (sid !== lastFindPlanSid) {
      lastFindPlanSid = sid;
      lastFindPlanKey = "";
      lastFindPlanTargetId = null;
      wasFindPlanOpen = open;
      return { kind: "none" as const, startId: null as string | null, targetId: null as string | null };
    }
    if (open && q && targetId) {
      const key = `${sid}:${q}:${idx}:${targetId}`;
      wasFindPlanOpen = true;
      if (key !== lastFindPlanKey) {
        lastFindPlanKey = key;
        lastFindPlanTargetId = targetId;
        const startId = resolveWindowStartIdForAnchor({
          orderedIds: untracked(messages).map((m) => m.id),
          anchorMessageId: targetId,
          tailLimit: INITIAL_MESSAGE_WINDOW,
          bufferAbove: 10,
        });
        return { kind: "jump" as const, startId, targetId };
      }
      return { kind: "none" as const, startId: null as string | null, targetId: null as string | null };
    }
    if (wasFindPlanOpen && !open) {
      wasFindPlanOpen = false;
      lastFindPlanKey = "";
      const preserveId = rt.currentAnchor?.anchorMessageId ?? lastFindPlanTargetId;
      if (preserveId && !rt.lastNearBottom) {
        const startId = resolveWindowStartIdForAnchor({
          orderedIds: untracked(messages).map((m) => m.id),
          anchorMessageId: preserveId,
          tailLimit: INITIAL_MESSAGE_WINDOW,
          bufferAbove: 10,
        });
        return { kind: "preserve" as const, startId, targetId: preserveId };
      }
    }
    wasFindPlanOpen = open;
    return { kind: "none" as const, startId: null as string | null, targetId: null as string | null };
  });

  let lastPlanRef: ReturnType<typeof sessionPlan> | null = null;
  let lastFollowPlanSid = "";
  let lastFollowPlanSeq = 0;
  const streamTransition = computed(() => {
    const plan = sessionPlan();
    const seq = followLatestSeq();
    const fp = findNavPlan();
    if (plan !== lastPlanRef) {
      lastPlanRef = plan;
      lastFollowPlanSid = plan.sid;
      lastFollowPlanSeq = seq;
      return { kind: "session" as const, plan };
    }
    if (plan.sid && plan.sid === lastFollowPlanSid && seq !== lastFollowPlanSeq) {
      lastFollowPlanSeq = seq;
      return { kind: "follow" as const, plan };
    }
    if (fp.kind !== "none") {
      return { kind: "find" as const, fp };
    }
    return { kind: "noop" as const };
  });

  let winLimitInit = false;
  const messageWindowLimit: Signal<number> = linkedSignal<number>(() => {
    const t = streamTransition();
    if (!winLimitInit) {
      winLimitInit = true;
      return INITIAL_MESSAGE_WINDOW;
    }
    if (t.kind === "session" || t.kind === "follow") return INITIAL_MESSAGE_WINDOW;
    return untracked(messageWindowLimit);
  });
  let winStartInit = false;
  const windowStartId: Signal<string | null> = linkedSignal<string | null>(() => {
    const t = streamTransition();
    if (!winStartInit) {
      winStartInit = true;
      return t.kind === "session" ? t.plan.startId : null;
    }
    if (t.kind === "session") return t.plan.startId;
    if (t.kind === "follow") return null;
    if (t.kind === "find") return t.fp.startId;
    return untracked(windowStartId);
  });
  let fwdInit = false;
  const anchoredForwardCount: Signal<number> = linkedSignal<number>(() => {
    const t = streamTransition();
    if (!fwdInit) {
      fwdInit = true;
      return INITIAL_MESSAGE_WINDOW;
    }
    if (t.kind === "session" || t.kind === "follow" || t.kind === "find") return INITIAL_MESSAGE_WINDOW;
    return untracked(anchoredForwardCount);
  });
  // Scroll-follow & navigation state (reset declaratively via streamTransition).
  const scrollRef = signal<ScrollRef | null>(null);
  let nearBottomInit = false;
  const nearBottom: Signal<boolean> = linkedSignal<boolean>(() => {
    const t = streamTransition();
    if (!nearBottomInit) {
      nearBottomInit = true;
      return t.kind === "session" ? t.plan.nearBottom : true;
    }
    if (t.kind === "session") return t.plan.nearBottom;
    if (t.kind === "follow") return true;
    if (t.kind === "find" && t.fp.kind === "jump" && t.fp.targetId && (rt.allMsgGeom.get(t.fp.targetId)?.height ?? 0) > 0) {
      return false;
    }
    return untracked(nearBottom);
  });
  let showJumpInit = false;
  const showJumpDown: Signal<boolean> = linkedSignal<boolean>(() => {
    const t = streamTransition();
    if (!showJumpInit) {
      showJumpInit = true;
      return false;
    }
    if (t.kind === "session" || t.kind === "follow") return false;
    if (t.kind === "find" && t.fp.kind === "jump" && t.fp.targetId && (rt.allMsgGeom.get(t.fp.targetId)?.height ?? 0) > 0) {
      return false;
    }
    return untracked(showJumpDown);
  });
  let lastUnreadTransition: ReturnType<typeof streamTransition> | null = null;
  const unreadCount: Signal<number> = linkedSignal<number>(() => {
    const t = streamTransition();
    const pinned = nearBottom();
    const msgs = messages();
    const sid = sessionId();
    if (t !== lastUnreadTransition) {
      lastUnreadTransition = t;
      if (t.kind === "session") {
        rt.prevSessionUnreadKeys = new Set(rt.unreadKeys);
        rt.lastUnreadSid = sid;
        rt.prevSeenMsgIds = new Set(msgs.map((m) => m.id));
        rt.unreadKeys = new Set(t.plan.unreadKeys);
        return pinned ? 0 : rt.unreadKeys.size;
      }
      if (t.kind === "follow") {
        rt.unreadKeys.clear();
        return 0;
      }
    }
    if (pinned) {
      if (rt.unreadKeys.size > 0) rt.unreadKeys.clear();
      rt.prevSeenMsgIds = new Set(msgs.map((m) => m.id));
      return 0;
    }
    const tail = msgs[msgs.length - 1];
    const currentIds = new Set(msgs.map((m) => m.id));
    if (!tail) {
      rt.prevSeenMsgIds = currentIds;
      rt.unreadKeys.clear();
      return 0;
    }
    if (sid && sid === rt.lastUnreadSid) {
      rebaseUnknownTurnUnreadKey(rt.unreadKeys, msgs);
      const { keys: addedKeys, supersedes } = collectUnreadKeys({
        prevIds: rt.prevSeenMsgIds,
        messages: msgs,
        nearBottom: false,
      });
      if (addedKeys.length > 0 || supersedes.length > 0) {
        for (const oldKey of supersedes) rt.unreadKeys.delete(oldKey);
        for (const k of addedKeys) rt.unreadKeys.add(k);
      }
    }
    rt.prevSeenMsgIds = currentIds;
    return rt.unreadKeys.size;
  });

  const viewportWidth = signal(0);
  const viewportHeight = signal(0);
  const columnLayout = computed<ResolvedChatColumnLayout>(() =>
    props.layout
      ? props.layout(viewportWidth())
      : resolveChatColumnLayout({
          containerWidth: viewportWidth(),
          standardCap: STANDARD_CHAT_MESSAGE_WIDTH,
          widePercent: activeWideChatWidthPercent(),
        }),
  );
  const railCompact = () => columnLayout().isRailCompact;
  const shortTableFitContent = () => columnLayout().shortTableWidthMode === "fit-content";
  const scrollTop = linkedSignal(() => {
    void sessionPlan();
    return 0;
  });
  const scrollActivityTick = signal(0);
  let layoutPlanSeq = 0;
  const layoutVersion = linkedSignal(() => {
    void sessionPlan();
    return ++layoutPlanSeq;
  });
  const prevSuppressed = linkedSignal(() => {
    void sessionPlan();
    return false;
  });
  const prevIdleHidden = linkedSignal(() => {
    void sessionPlan();
    return false;
  });
  const scrollingDown = linkedSignal(() => {
    void sessionPlan();
    return false;
  });
  const selectionQuoteAnchor = linkedSignal<SelectionQuoteAnchor | null>(() => {
    void sessionPlan();
    return null;
  });

  const windowedMessages = computed(() =>
    computeWindowedStreamMessages({
      all: messages(),
      findingActive: finding() && Boolean(findQuery().trim()),
      currentMatchMsgId: currentMatchMsgId(),
      tailLimit: messageWindowLimit(),
      windowStartId: windowStartId(),
      forwardCount: anchoredForwardCount(),
      currentAnchor: rt.currentAnchor,
      restoringSnapshot: rt.restoringSnapshot,
    }),
  );

  const contentPaddingTop = () => 28;
  const contentPaddingBottom = () => source.paddingBottom ?? 32;
  const bottomFadeColor = () =>
    source.bottomFadeColor
      ? source.bottomFadeColor()
      : wallpaperMode() === "off"
        ? themeColor("content-area", activeTheme().tokens.surface)
        : null;
  const verticalPadding = () => contentPaddingTop() + contentPaddingBottom();
  const effectiveInnerHeight = (): number => {
    let h = rt.innerHeight;
    for (const msg of windowedMessages().visible) {
      const g = rt.allMsgGeom.get(msg.id);
      if (!g) continue;
      const bottom = g.top + g.height;
      if (bottom > h) h = bottom;
    }
    return h;
  };
  const totalContentHeight = () => effectiveInnerHeight() + verticalPadding();
  const bottomY = () => bottomScrollOffset(totalContentHeight(), viewportHeight());

  const navRailEntries = computed(() => deriveNavRailEntries(messages()));
  const navRailEntryIds = computed(() => navRailEntries().map((entry) => entry.id));

  const navRailActiveId = computed(() => {
    void layoutVersion();
    const ids = navRailEntryIds();
    const padTop = contentPaddingTop();
    return pickActiveNavId(ids, scrollTop() + NAV_RAIL_ACTIVE_FUDGE_PX, (index) => {
      const g = rt.userMsgGeom.get(ids[index]);
      return g ? padTop + g.top : null;
    });
  });

  const navRailVisibleRange = computed(() => {
    void layoutVersion();
    const ids = navRailEntryIds();
    const vh = viewportHeight();
    if (vh <= 0) return null;
    const padTop = contentPaddingTop();
    return pickVisibleNavRange(
      ids,
      scrollTop() + NAV_RAIL_ACTIVE_FUDGE_PX,
      scrollTop() + vh - NAV_RAIL_RANGE_BOTTOM_EDGE_PX,
      (index) => {
        const g = rt.userMsgGeom.get(ids[index]);
        return g ? padTop + g.top : null;
      },
    );
  });

  const visibleUserMessages = computed(() =>
    windowedMessages().visible.filter((m) => m.role === "user"),
  );

  const computedPrevUserMsgId = computed(() => {
    void layoutVersion();
    const list = visibleUserMessages();
    const ids = list.map((m) => m.id);
    const padTop = contentPaddingTop();
    return pickPrevUserMessageId(ids, scrollTop(), (index) => {
      const g = rt.userMsgGeom.get(ids[index]);
      return g ? padTop + g.bottom : null;
    });
  });

  const navRailCoversNav = computed(() => {
    if (!messageNavRailEnabled()) return false;
    const availHeight = Math.max(0, viewportHeight() - NAV_RAIL_TOP_PX - NAV_RAIL_BOTTOM_EXTRA_PX);
    return (
      navRailEntries().length >= NAV_RAIL_MIN_ENTRIES &&
      hasNavRailRoom(viewportWidth(), columnLayout().messageWidth) &&
      availHeight >= NAV_RAIL_MIN_AVAIL_HEIGHT_PX
    );
  });

  const prevDisplayId = computed(() =>
    resolvePrevChipDisplayId({
      computedId: computedPrevUserMsgId(),
      suppressed: prevSuppressed(),
      idleHidden: prevIdleHidden(),
      scrollingDown: scrollingDown(),
      navRailCoversNav: navRailCoversNav(),
    }),
  );

  const prevPreview = computed(() => {
    const id = prevDisplayId();
    if (!id) return "";
    const msg = visibleUserMessages().find((m) => m.id === id);
    return msg ? firstNonEmptyLine(msg.content) : "";
  });

  return {
    source,
    sendPicture,
    rt,
    sessionId,
    messages,
    finding,
    followLatestSeq,
    currentMatchMsgId,
    matchCountFor,
    sessionPlan,
    findNavPlan,
    messageWindowLimit,
    windowStartId,
    anchoredForwardCount,
    scrollRef,
    nearBottom,
    showJumpDown,
    unreadCount,
    viewportWidth,
    viewportHeight,
    columnLayout,
    railCompact,
    shortTableFitContent,
    scrollTop,
    scrollActivityTick,
    layoutVersion,
    prevSuppressed,
    prevIdleHidden,
    scrollingDown,
    selectionQuoteAnchor,
    windowedMessages,
    contentPaddingTop,
    contentPaddingBottom,
    bottomFadeColor,
    totalContentHeight,
    bottomY,
    navRailEntries,
    navRailActiveId,
    navRailVisibleRange,
    prevDisplayId,
    prevPreview,
  };
}

export type MessageStreamState = ReturnType<typeof createMessageStreamState>;
