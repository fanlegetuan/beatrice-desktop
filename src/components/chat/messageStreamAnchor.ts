/**
 * [INPUT]:  `MessageStreamState` from `messageStreamState.ts`.
 * [OUTPUT]: `createMessageStreamAnchor` managing scroll anchoring, snapshot save/restore,
 *           burst-aware programmatic scroll, auto-follow tail, unpin/repin, and find/nav jumps.
 * [POS]:    `src/components/chat/`, extracted from `MessageStream.tsx`.
 */
import { untracked } from "nsh";
import {
  saveChatScrollSnapshot,
  updateChatScrollDiagnostics,
} from "../../state/chatScrollStore";
import {
  computeAnchoredScrollTop,
  pickViewportAnchor,
  recordProgrammaticScroll,
  resetProgrammaticScrollGuard,
  resolveWindowStartIdForAnchor,
  type ViewportAnchorState,
} from "../../state/models/scrollFollowModel";
import {
  PREV_MSG_IDLE_HIDE_MS,
  computeNavRailJumpOffset,
} from "./messageNavRailModel";
import {
  INITIAL_MESSAGE_WINDOW,
  PROGRAMMATIC_JUMP_GUARD_MS,
  PROGRAMMATIC_SYNC_GUARD_MS,
} from "./messageStreamModel";
import type { MessageStreamState } from "./messageStreamState";

export function createMessageStreamAnchor(state: MessageStreamState) {
  const {
    source,
    rt,
    sessionId,
    messages,
    messageWindowLimit,
    windowStartId,
    anchoredForwardCount,
    scrollRef,
    nearBottom,
    showJumpDown,
    unreadCount,
    viewportHeight,
    scrollTop,
    prevIdleHidden,
    windowedMessages,
    contentPaddingTop,
    totalContentHeight,
    bottomY,
  } = state;

  const clearPrevIdle = () => {
    if (rt.prevIdleTimer !== null) clearTimeout(rt.prevIdleTimer);
    rt.prevIdleTimer = null;
  };
  const armPrevIdle = () => {
    clearPrevIdle();
    if (prevIdleHidden()) prevIdleHidden.set(false);
    const gen = rt.scopeGeneration;
    rt.prevIdleTimer = setTimeout(() => {
      rt.prevIdleTimer = null;
      if (gen !== rt.scopeGeneration) return;
      prevIdleHidden.set(true);
    }, PREV_MSG_IDLE_HIDE_MS);
  };

  const clearJumpIdle = () => {
    if (rt.jumpIdleTimer !== null) clearTimeout(rt.jumpIdleTimer);
    rt.jumpIdleTimer = null;
  };

  const clearRestoreTimer = () => {
    if (rt.restoreSettleTimer !== null) clearTimeout(rt.restoreSettleTimer);
    rt.restoreSettleTimer = null;
  };

  const cancelProgrammaticScroll = () => {
    resetProgrammaticScrollGuard(rt.progGuard);
    rt.programmaticJumpUntilMs = 0;
  };

  const publishDiagnostics = (sid = rt.lastSessionId): void => {
    if (!sid) return;
    const slice = windowedMessages();
    const activeAnchor = rt.currentAnchor ?? rt.restoringSnapshot;
    updateChatScrollDiagnostics(source.scope(sid), {
      anchorMessageId: activeAnchor?.anchorMessageId ?? null,
      anchorTopOffset: activeAnchor ? activeAnchor.anchorTopOffset : null,
      nearBottom: nearBottom(),
      restoring: rt.restoringSnapshot !== null,
      awaitingInitialRestoreApply: rt.awaitingInitialRestoreApply,
      windowStartId: windowStartId(),
      visibleFirstId: slice.visible[0]?.id ?? null,
      visibleLastId: slice.visible[slice.visible.length - 1]?.id ?? null,
      visibleCount: slice.visible.length,
      hiddenCount: slice.hiddenCount,
      hiddenBelowCount: slice.hiddenBelowCount,
      viewportHeight: viewportHeight(),
      contentHeight: totalContentHeight(),
      scrollY: rt.lastOffsetY,
      observedScrollY: rt.observedOffsetY,
      lastProgrammaticTargetY: rt.lastProgrammaticTargetY,
      progGuardActive: rt.progGuard.active,
    });
  };

  const programmaticScrollTo = (targetY: number, animated: boolean, deferScrollTop = false) => {
    const clampedY = Math.max(0, targetY);
    const now = Date.now();
    rt.lastProgrammaticTargetY = clampedY;
    recordProgrammaticScroll(rt.progGuard, {
      currentY: rt.observedOffsetY,
      targetY: clampedY,
      animated,
      nowMs: now,
      guardMs: animated ? PROGRAMMATIC_JUMP_GUARD_MS : PROGRAMMATIC_SYNC_GUARD_MS,
    });
    if (animated) rt.programmaticJumpUntilMs = now + PROGRAMMATIC_JUMP_GUARD_MS;
    rt.lastOffsetY = clampedY;
    if (Math.abs(untracked(scrollTop) - clampedY) >= 0.5) {
      if (deferScrollTop) {
        const gen = rt.scopeGeneration;
        queueMicrotask(() => {
          if (gen === rt.scopeGeneration && Math.abs(untracked(scrollTop) - clampedY) >= 0.5) {
            scrollTop.set(clampedY);
          }
        });
      } else {
        scrollTop.set(clampedY);
      }
    }
    try {
      scrollRef()?.scrollTo({ y: clampedY, animated });
    } catch {
      // Headless or unmounted scroll view
    }
    publishDiagnostics();
  };

  const getVisibleOrderedIds = (): string[] => windowedMessages().visible.map((m) => m.id);

  /**
   * Pins the current render window's start ID once the user scrolls away from bottom so appending
   * new tail replies never shifts the boundary first visible message (e.g. #100) out of the DOM.
   */
  const pinReadingWindowStart = (): void => {
    if (windowStartId() !== null) return;
    const all = messages();
    if (all.length <= INITIAL_MESSAGE_WINDOW) return;
    const slice = windowedMessages();
    const firstId = slice.visible[0]?.id ?? null;
    if (!firstId) return;
    windowStartId.set(firstId);
    anchoredForwardCount.set(Math.max(INITIAL_MESSAGE_WINDOW, slice.visible.length));
  };

  const captureLiveAnchor = (curScrollY = rt.lastOffsetY): ViewportAnchorState | null => {
    const picked = pickViewportAnchor({
      orderedIds: getVisibleOrderedIds(),
      geomById: rt.allMsgGeom,
      scrollTop: curScrollY,
      contentPaddingTop: contentPaddingTop(),
    });
    if (picked) rt.currentAnchor = picked;
    return picked;
  };

  const persistSnapshotForSession = (sid: string): void => {
    if (!sid) return;
    const isCurrentSession = sid === sessionId();
    const pinned = isCurrentSession ? untracked(nearBottom) : rt.lastNearBottom;
    const winLimit = isCurrentSession ? untracked(messageWindowLimit) : rt.lastWindowLimit;
    const visibleIds = isCurrentSession ? getVisibleOrderedIds() : [];
    const savedWindowStartId = isCurrentSession
      ? (visibleIds[0] ?? rt.lastVisibleFirstId)
      : rt.lastVisibleFirstId;
    const anchor = pinned
      ? null
      : (rt.currentAnchor ?? (isCurrentSession ? captureLiveAnchor(rt.lastOffsetY) : null));
    saveChatScrollSnapshot(source.scope(sid), {
      anchorMessageId: anchor?.anchorMessageId ?? rt.restoringSnapshot?.anchorMessageId ?? null,
      anchorTopOffset: anchor?.anchorTopOffset ?? rt.restoringSnapshot?.anchorTopOffset ?? 0,
      fallbackAnchorIds: anchor?.fallbackAnchorIds ?? rt.restoringSnapshot?.fallbackAnchorIds ?? [],
      nearBottom: pinned,
      windowLimit: winLimit,
      windowStartId: savedWindowStartId,
      unreadKeys: pinned ? [] : [...(sid === rt.lastUnreadSid ? rt.unreadKeys : rt.prevSessionUnreadKeys)],
      updatedAt: Date.now(),
    });
    if (isCurrentSession) publishDiagnostics(sid);
  };

  const scheduleRestoreSettle = () => {
    clearRestoreTimer();
    const gen = rt.scopeGeneration;
    rt.restoreSettleTimer = setTimeout(() => {
      rt.restoreSettleTimer = null;
      if (gen !== rt.scopeGeneration) return;
      rt.restoringSnapshot = null;
      rt.awaitingInitialRestoreApply = false;
      publishDiagnostics();
    }, 450);
  };

  const applyAnchorOrRestore = (): boolean => {
    if (nearBottom()) return false;
    const contentH = totalContentHeight();
    const vh = viewportHeight();
    if (contentH <= 0 || vh <= 0) return false;

    if (rt.restoringSnapshot) {
      const resolved = computeAnchoredScrollTop({
        anchorMessageId: rt.restoringSnapshot.anchorMessageId,
        anchorTopOffset: rt.restoringSnapshot.anchorTopOffset,
        fallbackAnchorIds: rt.restoringSnapshot.fallbackAnchorIds,
        geomById: rt.allMsgGeom,
        contentPaddingTop: contentPaddingTop(),
        contentHeight: contentH,
        viewportHeight: vh,
      });
      if (!resolved) return false;
      rt.awaitingInitialRestoreApply = false;
      rt.currentAnchor = {
        anchorMessageId: resolved.resolvedAnchorId,
        anchorTopOffset: resolved.usedFallback ? 0 : rt.restoringSnapshot.anchorTopOffset,
        fallbackAnchorIds: rt.restoringSnapshot.fallbackAnchorIds,
      };
      if (Math.abs(resolved.targetY - rt.lastOffsetY) >= 0.5) {
        programmaticScrollTo(resolved.targetY, false);
      }
      scheduleRestoreSettle();
      return true;
    }

    if (!rt.currentAnchor) return false;
    const resolved = computeAnchoredScrollTop({
      anchorMessageId: rt.currentAnchor.anchorMessageId,
      anchorTopOffset: rt.currentAnchor.anchorTopOffset,
      fallbackAnchorIds: rt.currentAnchor.fallbackAnchorIds,
      geomById: rt.allMsgGeom,
      contentPaddingTop: contentPaddingTop(),
      contentHeight: contentH,
      viewportHeight: vh,
    });
    if (!resolved) {
      // Anchor and all fallback siblings were deleted: fall back cleanly to tail.
      if (rt.allMsgGeom.size > 0 && !messages().some((m) => m.id === rt.currentAnchor?.anchorMessageId)) {
        rt.currentAnchor = null;
        windowStartId.set(null);
        anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
        messageWindowLimit.set(INITIAL_MESSAGE_WINDOW);
        nearBottom.set(true);
        programmaticScrollTo(bottomY(), false);
        return true;
      }
      return false;
    }
    if (resolved.usedFallback) {
      rt.currentAnchor = {
        anchorMessageId: resolved.resolvedAnchorId,
        anchorTopOffset: 0,
        fallbackAnchorIds: rt.currentAnchor.fallbackAnchorIds.filter((id) => id !== resolved.resolvedAnchorId),
      };
    }
    if (Math.abs(resolved.targetY - rt.lastOffsetY) >= 0.5) {
      programmaticScrollTo(resolved.targetY, false);
      return true;
    }
    return false;
  };

  /** Upstream auto-follow: while pinned near the bottom, growing content keeps the tail in view. */
  const followTail = (deferScrollTop = false) => {
    if (!nearBottom() || rt.restoringSnapshot !== null) return;
    const target = bottomY();
    if (Math.abs(target - rt.lastOffsetY) >= 0.5 || target === 0) {
      programmaticScrollTo(target, false, deferScrollTop);
    }
  };

  const unpinForUserUpIntent = (curScrollY = rt.lastOffsetY) => {
    // Fast-path during sustained upward wheel/trackpad momentum: once already cleanly unpinned
    // with an active anchor and pinned window, avoid overwriting `currentAnchor` with throttled
    // `lastOffsetY` or re-persisting snapshots on every 120Hz wheel tick (`onScroll` updates anchor).
    if (
      !nearBottom() &&
      rt.restoringSnapshot === null &&
      !rt.awaitingInitialRestoreApply &&
      !rt.progGuard.active &&
      !showJumpDown() &&
      rt.pendingJumpTargetId === null &&
      rt.pendingFindJumpId === null &&
      rt.currentAnchor !== null &&
      (windowStartId() !== null || messages().length <= INITIAL_MESSAGE_WINDOW)
    ) {
      return;
    }
    rt.restoringSnapshot = null;
    rt.awaitingInitialRestoreApply = false;
    clearRestoreTimer();
    cancelProgrammaticScroll();
    rt.pendingJumpTargetId = null;
    rt.pendingFindJumpId = null;
    if (nearBottom()) {
      nearBottom.set(false);
    }
    pinReadingWindowStart();
    clearJumpIdle();
    if (showJumpDown()) showJumpDown.set(false);
    captureLiveAnchor(curScrollY);
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
  };

  const repinForUserDownIntent = () => {
    if (!windowedMessages().windowCoversEnd) return;
    rt.restoringSnapshot = null;
    rt.awaitingInitialRestoreApply = false;
    clearRestoreTimer();
    rt.currentAnchor = null;
    if (windowStartId() !== null) {
      windowStartId.set(null);
      anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
      messageWindowLimit.set(INITIAL_MESSAGE_WINDOW);
    }
    if (!nearBottom()) nearBottom.set(true);
    if (rt.unreadKeys.size > 0 || unreadCount() > 0) {
      rt.unreadKeys.clear();
      unreadCount.set(0);
    }
    clearJumpIdle();
    if (showJumpDown()) showJumpDown.set(false);
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
  };

  function scrollToFindTarget(messageId: string, fromEffect = false): boolean {
    const geom = rt.allMsgGeom.get(messageId);
    if (!fromEffect) {
      const all = messages();
      const startId = resolveWindowStartIdForAnchor({
        orderedIds: all.map((m) => m.id),
        anchorMessageId: messageId,
        tailLimit: INITIAL_MESSAGE_WINDOW,
        bufferAbove: 10,
      });
      windowStartId.set(startId);
      anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
    }
    if (!geom || geom.height <= 0) {
      rt.pendingFindJumpId = messageId;
      return false;
    }
    rt.pendingFindJumpId = null;
    rt.restoringSnapshot = null;
    clearRestoreTimer();
    clearJumpIdle();
    if (!fromEffect) {
      if (showJumpDown()) showJumpDown.set(false);
      if (nearBottom()) nearBottom.set(false);
    }
    const topClearance = Math.min(80, Math.max(24, Math.round(viewportHeight() / 3)));
    const rowTop = contentPaddingTop() + geom.top;
    const maxY = bottomY();
    const targetY = Math.max(0, Math.min(maxY, rowTop - topClearance));
    const orderedIds = getVisibleOrderedIds();
    const idx = orderedIds.indexOf(messageId);
    const fallbacks: string[] = [];
    if (idx >= 0) {
      for (let i = idx + 1; i < Math.min(orderedIds.length, idx + 4); i += 1) fallbacks.push(orderedIds[i]);
      for (let i = idx - 1; i >= Math.max(0, idx - 3); i -= 1) fallbacks.push(orderedIds[i]);
    }
    rt.currentAnchor = {
      anchorMessageId: messageId,
      anchorTopOffset: rowTop - targetY,
      fallbackAnchorIds: fallbacks,
    };
    programmaticScrollTo(targetY, false, fromEffect);
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
    return true;
  }

  function scrollToUserMessage(messageId: string, withRailTopOffset: boolean): void {
    const geom =
      rt.userMsgGeom.get(messageId) ??
      (rt.allMsgGeom.get(messageId)
        ? {
            top: rt.allMsgGeom.get(messageId)!.top,
            bottom: rt.allMsgGeom.get(messageId)!.top + rt.allMsgGeom.get(messageId)!.height,
          }
        : undefined);
    if (geom) {
      rt.pendingJumpTargetId = null;
      rt.restoringSnapshot = null;
      clearRestoreTimer();
      nearBottom.set(false);
      showJumpDown.set(false);
      clearJumpIdle();
      const targetY = withRailTopOffset
        ? computeNavRailJumpOffset(geom.top, contentPaddingTop())
        : Math.max(0, Math.round(contentPaddingTop() + geom.top));
      const clampedY = Math.max(0, Math.min(bottomY(), targetY));
      const rowTop = contentPaddingTop() + geom.top;
      rt.currentAnchor = {
        anchorMessageId: messageId,
        anchorTopOffset: rowTop - clampedY,
        fallbackAnchorIds: [],
      };
      programmaticScrollTo(clampedY, true);
      if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
      return;
    }
    // Target is outside current window: open a bounded bidirectional window around it, then scroll on layout.
    const all = messages();
    const idx = all.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    rt.pendingJumpTargetId = messageId;
    rt.pendingJumpWithRailOffset = withRailTopOffset;
    const startId = resolveWindowStartIdForAnchor({
      orderedIds: all.map((m) => m.id),
      anchorMessageId: messageId,
      tailLimit: INITIAL_MESSAGE_WINDOW,
      bufferAbove: 10,
    });
    windowStartId.set(startId);
    anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
  }

  function jumpToBottom(): void {
    clearJumpIdle();
    clearRestoreTimer();
    rt.restoringSnapshot = null;
    rt.awaitingInitialRestoreApply = false;
    rt.currentAnchor = null;
    rt.pendingJumpTargetId = null;
    rt.pendingFindJumpId = null;
    if (windowStartId() !== null) {
      windowStartId.set(null);
      anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
      messageWindowLimit.set(INITIAL_MESSAGE_WINDOW);
    }
    showJumpDown.set(false);
    rt.unreadKeys.clear();
    unreadCount.set(0);
    nearBottom.set(true);
    programmaticScrollTo(bottomY(), true);
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
  }

  return {
    clearPrevIdle,
    armPrevIdle,
    clearJumpIdle,
    clearRestoreTimer,
    cancelProgrammaticScroll,
    publishDiagnostics,
    pinReadingWindowStart,
    captureLiveAnchor,
    persistSnapshotForSession,
    applyAnchorOrRestore,
    followTail,
    unpinForUserUpIntent,
    repinForUserDownIntent,
    scrollToFindTarget,
    scrollToUserMessage,
    jumpToBottom,
  };
}

export type MessageStreamAnchor = ReturnType<typeof createMessageStreamAnchor>;
