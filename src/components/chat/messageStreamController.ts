/**
 * [INPUT]:  `MessageStreamState` (`messageStreamState.ts`) and `MessageStreamAnchor` (`messageStreamAnchor.ts`).
 * [OUTPUT]: `createMessageStreamController` registering lifecycle effects/cleanup and handling
 *           wheel, keyboard, scroll, layout, earlier-history loading, and selection-quote events.
 * [POS]:    `src/components/chat/`, extracted from `MessageStream.tsx`.
 */
import {
  Clipboard,
  cleanup,
  effect,
  keymap,
  untracked,
  type KeyEvent,
  type ScrollEvent,
  type WheelEvent,
} from "nsh";
import type { TextViewSelectionEvent } from "nsh/base";
import { chatScrollResetEpoch } from "../../state/chatScrollStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { bindWindow } from "../../state/windowState";
import {
  findMatchIndex,
  findQuery,
  getMessageSearchableText,
  pendingFindTargetMessageId,
  resolvePendingFindTarget,
} from "../../state/findInPageStore";
import { stopAllMediaPlayback } from "../../state/lightboxStore";
import {
  AT_BOTTOM_PX,
  JUMP_DOWN_IDLE_MS,
  NEAR_BOTTOM_THRESHOLD_PX,
  SCROLL_DIRECTION_DEAD_ZONE_PX,
  TOP_HISTORY_TRIGGER_PX,
  classifyScrollDuringProgrammatic,
  distanceFromBottom,
  jumpChipActionOnScroll,
  resolveEffectiveNearBottom,
  resolveNearBottomOnScroll,
  shouldRepinOnWheel,
  shouldUnpinOnUpIntent,
  shouldUnpinOnUserScrollDelta,
  shouldUnpinOnWheel,
} from "../../state/models/scrollFollowModel";
import type { SoloMessage } from "../../transport/types";
import { PREV_MSG_DIRECTION_DEAD_ZONE_PX } from "./messageNavRailModel";
import type { MessageStreamAnchor } from "./messageStreamAnchor";
import {
  HISTORY_NAV_KEYS,
  INITIAL_MESSAGE_WINDOW,
  LAYOUT_REFLOW_GUARD_MS,
} from "./messageStreamModel";
import type { MessageStreamState } from "./messageStreamState";
import type { SelectionQuoteAnchor } from "./SelectionQuoteButton";

export function createMessageStreamController(
  state: MessageStreamState,
  anchor: MessageStreamAnchor,
) {
  const {
    source,
    rt,
    sessionId,
    messages,
    finding,
    followLatestSeq,
    currentMatchMsgId,
    sessionPlan,
    findNavPlan,
    messageWindowLimit,
    windowStartId,
    anchoredForwardCount,
    nearBottom,
    showJumpDown,
    unreadCount,
    viewportWidth,
    viewportHeight,
    columnLayout,
    scrollTop,
    scrollActivityTick,
    layoutVersion,
    prevSuppressed,
    scrollingDown,
    selectionQuoteAnchor,
    windowedMessages,
    totalContentHeight,
    bottomY,
    prevDisplayId,
  } = state;

  const {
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
  } = anchor;

  let disposed = false;
  const own = bindWindow();

  // Mirror live scroll-follow flags into non-reactive fields for safe persistence on session leave.
  effect(() => {
    const sid = sessionId();
    const nb = nearBottom();
    const wl = messageWindowLimit();
    if (sid === rt.lastSessionId) {
      rt.lastNearBottom = nb;
      rt.lastWindowLimit = wl;
    }
  });

  // Persist unread count updates into the session snapshot when new tail replies arrive while scrolled up.
  effect(() => {
    const sid = sessionId();
    const count = unreadCount();
    if (sid && sid === rt.lastSessionId && count > 0 && !untracked(nearBottom)) {
      persistSnapshotForSession(sid);
    }
  });

  effect(() => {
    const plan = sessionPlan();
    const sid = plan.sid;
    const epoch = plan.epoch;
    const epochChanged = rt.lastResetEpoch !== -1 && epoch !== rt.lastResetEpoch;
    if (sid !== rt.lastSessionId || epoch !== rt.lastResetEpoch) {
      const prevSid = rt.lastSessionId;
      if (prevSid && !epochChanged) {
        persistSnapshotForSession(prevSid);
        queueMicrotask(
          own(() => {
            if (!disposed) {
              source.onLeave?.(prevSid);
              stopAllMediaPlayback();
            }
          }),
        );
      } else if (epochChanged) {
        queueMicrotask(
          own(() => {
            if (!disposed) stopAllMediaPlayback();
          }),
        );
      }
      rt.scopeGeneration += 1;
      const enterGen = rt.scopeGeneration;
      clearPrevIdle();
      clearJumpIdle();
      clearRestoreTimer();
      cancelProgrammaticScroll();
      rt.lastSessionId = sid;
      rt.lastResetEpoch = epoch;
      rt.userMsgGeom.clear();
      rt.allMsgGeom.clear();
      rt.pendingJumpTargetId = null;
      rt.pendingFindJumpId = null;
      rt.lastHandledFindKey = "";
      rt.lastFindJumpMsgId = null;
      rt.lastFollowLatestSeq = sid ? source.latestSeq(sid) : 0;
      rt.lastOffsetY = 0;
      rt.observedOffsetY = 0;
      rt.lastProgrammaticTargetY = null;
      rt.lastVisibleFirstId = null;
      queueMicrotask(
        own(() => {
          if (!disposed && rt.scopeGeneration === enterGen) source.onEnter?.();
        }),
      );

      if (plan.saved && !plan.saved.nearBottom && plan.saved.anchorMessageId) {
        rt.restoringSnapshot = plan.saved;
        rt.awaitingInitialRestoreApply = true;
        rt.currentAnchor = {
          anchorMessageId: plan.saved.anchorMessageId,
          anchorTopOffset: plan.saved.anchorTopOffset,
          fallbackAnchorIds: [...plan.saved.fallbackAnchorIds],
        };
        rt.lastNearBottom = false;
        rt.lastWindowLimit = INITIAL_MESSAGE_WINDOW;
      } else {
        rt.restoringSnapshot = null;
        rt.awaitingInitialRestoreApply = false;
        rt.currentAnchor = null;
        rt.lastNearBottom = true;
        rt.lastWindowLimit = INITIAL_MESSAGE_WINDOW;
        if (rt.innerHeight > 0 && viewportHeight() > 0) {
          followTail(true);
        }
      }
      publishDiagnostics(sid);
    }
  });

  cleanup(() => {
    disposed = true;
    if (rt.lastSessionId && rt.lastResetEpoch === untracked(chatScrollResetEpoch)) {
      persistSnapshotForSession(rt.lastSessionId);
    }
    rt.scopeGeneration += 1;
    clearPrevIdle();
    clearJumpIdle();
    clearRestoreTimer();
    cancelProgrammaticScroll();
    stopAllMediaPlayback();
  });

  // Track width/mode reflow transitions so synthetic Scroll offset clamps cannot clobber the
  // active reading anchor or falsely unpin bottom-follow before row heights settle.
  effect(() => {
    if (viewportWidth() <= 0) return;
    const lay = columnLayout();
    const sig = `${lay.messageWidth.toFixed(2)}:${lay.messagePad.toFixed(2)}:${lay.isRailCompact ? 1 : 0}`;
    if (rt.lastLayoutWidthSig && rt.lastLayoutWidthSig !== sig) {
      rt.layoutReflowUntilMs = Date.now() + LAYOUT_REFLOW_GUARD_MS;
    }
    rt.lastLayoutWidthSig = sig;
  });

  // Explicit local composer send (upstream followLatestRequestKey): the ONLY path that force-pins to bottom.
  effect(() => {
    const sid = sessionId();
    if (!sid) return;
    const seq = followLatestSeq();
    if (seq === rt.lastFollowLatestSeq) return;
    rt.lastFollowLatestSeq = seq;
    rt.restoringSnapshot = null;
    rt.awaitingInitialRestoreApply = false;
    clearRestoreTimer();
    rt.currentAnchor = null;
    rt.pendingJumpTargetId = null;
    rt.pendingFindJumpId = null;
    clearJumpIdle();
    rt.lastNearBottom = true;
    rt.lastWindowLimit = INITIAL_MESSAGE_WINDOW;
    followTail(true);
    persistSnapshotForSession(sid);
  });

  effect(() => {
    const first = windowedMessages().visible[0]?.id ?? null;
    if (sessionId() === rt.lastSessionId) {
      rt.lastVisibleFirstId = first;
    }
  });

  effect(() => {
    const visible = windowedMessages().visible;
    if (!source.onVisible) return;
    let alive = true;
    queueMicrotask(
      own(() => {
        if (alive && !disposed) source.onVisible?.(visible);
      }),
    );
    return () => {
      alive = false;
    };
  });

  effect(() => {
    const coversEnd = windowedMessages().windowCoversEnd;
    if (!source.next) return;
    let alive = true;
    queueMicrotask(
      own(() => {
        if (alive && !disposed) source.next?.shown(coversEnd);
      }),
    );
    return () => {
      alive = false;
    };
  });

  effect(() => {
    if (!finding() || !pendingFindTargetMessageId()) return;
    const snapshot = messages();
    let alive = true;
    queueMicrotask(
      own(() => {
        if (!alive || disposed || !untracked(finding) || !untracked(pendingFindTargetMessageId)) return;
        resolvePendingFindTarget(
          snapshot.map((m) => ({ id: m.id, text: getMessageSearchableText(m) })),
        );
      }),
    );
    return () => {
      alive = false;
    };
  });

  function handleSelectionChange(e: TextViewSelectionEvent): void {
    if (e.dragging) return;
    if (!e.text || !e.text.trim()) {
      if (selectionQuoteAnchor() !== null) selectionQuoteAnchor.set(null);
      return;
    }
    const sel: SelectionQuoteAnchor = { rawText: e.text, rect: null };
    selectionQuoteAnchor.set(sel);
    const selected = e.pageBounds;
    if (!selected || !rt.root) return;
    // It is told in the window's coordinates, and this may be anywhere in the window.
    void rt.root.measure().then(
      (place) => {
        if (!place || selectionQuoteAnchor() !== sel) return;
        const { x, y } = place.pagePosition;
        selectionQuoteAnchor.set({
          rawText: sel.rawText,
          rect: {
            x: selected.origin.x - x,
            y: selected.origin.y - y,
            width: selected.size.width,
            height: selected.size.height,
          },
        });
      },
      (err: unknown) => reportSilentError("chat.selection.measure", err),
    );
  }

  // Copy active TextView selection on Mod+C (Ctrl+C / Cmd+C) when not editing an input.
  effect(() => {
    const sel = selectionQuoteAnchor();
    if (!sel?.rawText) return;
    try {
      return keymap.bind(
        "mod+c",
        () => {
          void Clipboard.writeText(sel.rawText);
        },
        { when: "notEditing" },
      );
    } catch {
      // Headless or unsupported runtime without window shortcut registration.
      return undefined;
    }
  });

  // Find-in-Page jump & exit-preservation (Row 6): window bounds update declaratively via `findNavPlan`
  // while this effect performs the imperative scroll & snapshot persistence.
  effect(() => {
    const open = finding();
    const q = findQuery().trim();
    const idx = findMatchIndex();
    const targetId = currentMatchMsgId();
    const sid = sessionId();
    void findNavPlan();
    if (open && q && targetId) {
      const findKey = `${sid}:${q}:${idx}:${targetId}`;
      if (findKey !== rt.lastHandledFindKey) {
        rt.lastHandledFindKey = findKey;
        rt.lastFindJumpMsgId = targetId;
        scrollToFindTarget(targetId, true);
      }
    } else if (rt.wasFindBarOpen && !open) {
      const preserveId = rt.currentAnchor?.anchorMessageId ?? rt.lastFindJumpMsgId;
      rt.lastHandledFindKey = "";
      rt.pendingFindJumpId = null;
      if (preserveId && !untracked(nearBottom) && sid) {
        persistSnapshotForSession(sid);
      }
    }
    rt.wasFindBarOpen = open;
  });

  function handleJumpToPrevUserMsg(): void {
    const id = prevDisplayId();
    if (!id) return;
    prevSuppressed.set(true);
    scrollToUserMessage(id, false);
  }

  function loadOlder(): void {
    const { older } = source;
    if (!older || rt.fetchingOlder || !older.more() || older.loading()) return;
    rt.fetchingOlder = true;
    const before = messages().length;
    if (!nearBottom()) {
      captureLiveAnchor(rt.lastOffsetY);
      // The window begins where it does now until they are here: nothing jumps meanwhile.
      if (windowStartId() === null) {
        const { visible } = windowedMessages();
        windowStartId.set(visible[0]?.id ?? null);
        anchoredForwardCount.set(Math.max(INITIAL_MESSAGE_WINDOW, visible.length));
      }
    }
    const id = sessionId();
    void Promise.resolve(older.load()).finally(() => {
      rt.fetchingOlder = false;
      const all = messages();
      if (id !== sessionId() || nearBottom() || all.length <= before) return;
      windowStartId.set(all[0]?.id ?? null);
      anchoredForwardCount.set(anchoredForwardCount() + all.length - before);
    });
  }

  /** The next part above: what is only not made yet, then what is not here. */
  function showEarlier(): void {
    const slice = windowedMessages();
    if (slice.hiddenCount === 0) {
      loadOlder();
      return;
    }
    if (nearBottom()) nearBottom.set(false);
    captureLiveAnchor(rt.lastOffsetY);
    if (windowStartId() !== null) {
      const nextStartIdx = Math.max(0, slice.windowStartIdx - INITIAL_MESSAGE_WINDOW);
      windowStartId.set(messages()[nextStartIdx]?.id ?? null);
      anchoredForwardCount.set(anchoredForwardCount() + (slice.windowStartIdx - nextStartIdx));
    } else {
      messageWindowLimit.set(messageWindowLimit() + INITIAL_MESSAGE_WINDOW);
    }
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
  }

  function handleWheel(e: WheelEvent): void {
    if (e.modifiers.control || e.modifiers.platform) return;
    rt.layoutReflowUntilMs = 0;
    const contentH = totalContentHeight();
    const vh = viewportHeight();
    if (
      shouldUnpinOnWheel({
        deltaX: e.delta.x,
        deltaY: e.delta.y,
        contentHeight: contentH,
        viewportHeight: vh,
      })
    ) {
      unpinForUserUpIntent(rt.lastOffsetY);
      if (source.older && rt.lastOffsetY < TOP_HISTORY_TRIGGER_PX) showEarlier();
      return;
    }
    if (
      shouldRepinOnWheel({
        deltaX: e.delta.x,
        deltaY: e.delta.y,
        distanceFromBottom: Math.max(0, bottomY() - rt.lastOffsetY),
        atBottomPx: AT_BOTTOM_PX,
      })
    ) {
      repinForUserDownIntent();
    }
  }

  function handleKeyDown(e: KeyEvent): void {
    if (e.defaultPrevented || !HISTORY_NAV_KEYS.has(e.key)) return;
    rt.layoutReflowUntilMs = 0;
    if (shouldUnpinOnUpIntent({ contentHeight: totalContentHeight(), viewportHeight: viewportHeight() })) {
      unpinForUserUpIntent(rt.lastOffsetY);
    }
  }

  function handleScroll(e: ScrollEvent): void {
    if (selectionQuoteAnchor() !== null) selectionQuoteAnchor.set(null);
    const curY = e.offset.y;
    const delta = curY - rt.lastOffsetY;
    const now = Date.now();
    const dist = distanceFromBottom(e);

    // Ignore stale pre-restore clamped scroll frames emitted from the previous session's offset
    // before the incoming session's saved anchor has applied its first `scrollTo`.
    if (rt.awaitingInitialRestoreApply && rt.restoringSnapshot !== null) {
      return;
    }

    const prevObservedY = rt.observedOffsetY;
    rt.observedOffsetY = curY;
    const actualDelta = curY - prevObservedY;

    if (rt.progGuard.active) {
      const verdict = classifyScrollDuringProgrammatic(rt.progGuard, {
        curY,
        nowMs: now,
        atClampedBottom: nearBottom() && dist <= AT_BOTTOM_PX,
      });
      if (verdict === "arrived" || verdict === "programmatic-intermediate") {
        rt.lastOffsetY = curY;
        scrollTop.set(curY);
        scrollActivityTick.set(scrollActivityTick() + 1);
        publishDiagnostics();
        return;
      }
      if (verdict === "user-reversed") {
        rt.programmaticJumpUntilMs = 0;
      }
    }

    // Width/mode reflow clamping: keep existing reading anchor or bottom-follow intact until row
    // heights finish laying out (`applyAnchorOrRestore` / `followTail` will adjust smoothly).
    if (now < rt.layoutReflowUntilMs) {
      rt.lastOffsetY = curY;
      scrollTop.set(curY);
      if (nearBottom()) {
        followTail();
      } else if (rt.currentAnchor !== null) {
        applyAnchorOrRestore();
      }
      publishDiagnostics();
      return;
    }

    rt.lastOffsetY = curY;
    scrollTop.set(curY);
    scrollActivityTick.set(scrollActivityTick() + 1);

    const inProgrammaticJump = now < rt.programmaticJumpUntilMs;
    if (delta > PREV_MSG_DIRECTION_DEAD_ZONE_PX) {
      if (!scrollingDown()) scrollingDown.set(true);
      if (!inProgrammaticJump && prevSuppressed()) prevSuppressed.set(false);
    } else if (delta < -PREV_MSG_DIRECTION_DEAD_ZONE_PX) {
      if (scrollingDown()) scrollingDown.set(false);
      if (!inProgrammaticJump && prevSuppressed()) prevSuppressed.set(false);
    }
    armPrevIdle();

    // User manual scroll always ends pending restore mode.
    if (Math.abs(delta) > SCROLL_DIRECTION_DEAD_ZONE_PX) {
      rt.restoringSnapshot = null;
      rt.awaitingInitialRestoreApply = false;
      clearRestoreTimer();
    }

    const slice = windowedMessages();
    let rawNearBottom: boolean;
    if (
      shouldUnpinOnUserScrollDelta({
        wasNearBottom: nearBottom(),
        scrollDelta: delta,
        contentHeight: e.contentSize.height,
        viewportHeight: e.size.height,
        distanceFromBottom: dist,
      })
    ) {
      rawNearBottom = false;
    } else {
      rawNearBottom = resolveNearBottomOnScroll({
        wasNearBottom: nearBottom(),
        distanceFromBottom: dist,
        scrollDelta: delta,
      });
    }

    // If user manually scrolled all the way to the bottom edge of a tail-adjacent pinned window
    // (only <= 1 page of newly arrived tail messages hidden below), re-pin smoothly to the true tail.
    const reachedFinalTailEdge =
      !slice.windowCoversEnd &&
      delta > SCROLL_DIRECTION_DEAD_ZONE_PX &&
      dist <= AT_BOTTOM_PX &&
      slice.hiddenBelowCount <= INITIAL_MESSAGE_WINDOW;

    const nextNearBottom = reachedFinalTailEdge
      ? true
      : resolveEffectiveNearBottom({
          windowCoversEnd: slice.windowCoversEnd,
          nowNearBottom: rawNearBottom,
          wasNearBottom: nearBottom(),
        });

    if (nextNearBottom !== nearBottom()) {
      nearBottom.set(nextNearBottom);
    }
    if (nextNearBottom) {
      rt.currentAnchor = null;
      if (windowStartId() !== null && (slice.windowCoversEnd || reachedFinalTailEdge)) {
        windowStartId.set(null);
        anchoredForwardCount.set(INITIAL_MESSAGE_WINDOW);
        messageWindowLimit.set(INITIAL_MESSAGE_WINDOW);
      }
      if (rt.unreadKeys.size > 0 || unreadCount() > 0) {
        rt.unreadKeys.clear();
        unreadCount.set(0);
      }
      if (reachedFinalTailEdge) {
        followTail();
      }
    } else {
      pinReadingWindowStart();
      // Only re-anchor on genuine viewport offset movement (or when transitioning from nearBottom).
      // Zero-delta layout/repaint `onScroll` emissions must never overwrite a valid reading anchor.
      if (!rt.currentAnchor || Math.abs(actualDelta) >= 0.5 || Math.abs(delta) >= 0.5) {
        captureLiveAnchor(curY);
      }
      // Expand forward smoothly when scrolling down toward the bottom of an anchored historical slice.
      if (!slice.windowCoversEnd && delta > SCROLL_DIRECTION_DEAD_ZONE_PX && dist < NEAR_BOTTOM_THRESHOLD_PX) {
        anchoredForwardCount.set(anchoredForwardCount() + INITIAL_MESSAGE_WINDOW);
      }
    }
    if (rt.lastSessionId) persistSnapshotForSession(rt.lastSessionId);
    if (source.older && !nextNearBottom && delta < 0 && curY < TOP_HISTORY_TRIGGER_PX) showEarlier();

    const action = jumpChipActionOnScroll(nextNearBottom, delta);
    if (action === "hide") {
      clearJumpIdle();
      if (showJumpDown()) showJumpDown.set(false);
    } else if (action === "show-and-arm-idle") {
      if (!showJumpDown()) showJumpDown.set(true);
      clearJumpIdle();
      const gen = rt.scopeGeneration;
      rt.jumpIdleTimer = setTimeout(() => {
        rt.jumpIdleTimer = null;
        if (gen !== rt.scopeGeneration) return;
        showJumpDown.set(false);
      }, JUMP_DOWN_IDLE_MS);
    }
  }

  function handleScrollLayout(bounds: { size: { width: number; height: number } }): void {
    let resized = false;
    const prevWidth = viewportWidth();
    if (bounds.size.width > 0 && Math.abs(bounds.size.width - prevWidth) >= 0.01) {
      viewportWidth.set(bounds.size.width);
      if (prevWidth > 0) {
        rt.layoutReflowUntilMs = Date.now() + LAYOUT_REFLOW_GUARD_MS;
      }
      resized = true;
    }
    if (bounds.size.height > 0 && Math.abs(bounds.size.height - viewportHeight()) >= 0.01) {
      viewportHeight.set(bounds.size.height);
      resized = true;
    }
    if (resized && selectionQuoteAnchor() !== null) {
      selectionQuoteAnchor.set(null);
    }
    if (nearBottom()) {
      followTail();
    } else {
      applyAnchorOrRestore();
    }
  }

  function handleColumnLayout(bounds: { size: { height: number } }): void {
    rt.innerHeight = bounds.size.height;
    if (nearBottom()) {
      followTail();
    } else {
      applyAnchorOrRestore();
    }
  }

  function handleRowLayout(
    msg: SoloMessage,
    bounds: { origin: { y: number }; size: { height: number } },
  ): void {
    const id = msg.id;
    const top = bounds.origin.y;
    const height = bounds.size.height;
    const prevAll = rt.allMsgGeom.get(id);
    const changed =
      !prevAll || Math.abs(prevAll.top - top) >= 0.25 || Math.abs(prevAll.height - height) >= 0.25;
    if (changed) {
      rt.allMsgGeom.set(id, { top, height });
    }
    if (msg.role === "user") {
      const rTop = Math.round(top);
      const rBottom = Math.round(top + height);
      const prevU = rt.userMsgGeom.get(id);
      if (!prevU || prevU.top !== rTop || prevU.bottom !== rBottom) {
        rt.userMsgGeom.set(id, { top: rTop, bottom: rBottom });
        layoutVersion.set(layoutVersion() + 1);
      }
    }
    if (rt.pendingJumpTargetId === id) {
      const withOffset = rt.pendingJumpWithRailOffset;
      rt.pendingJumpTargetId = null;
      scrollToUserMessage(id, withOffset);
      return;
    }
    if (rt.pendingFindJumpId === id) {
      scrollToFindTarget(id);
      return;
    }
    if (
      changed &&
      !nearBottom() &&
      (rt.restoringSnapshot?.anchorMessageId === id ||
        rt.restoringSnapshot?.fallbackAnchorIds.includes(id) ||
        rt.currentAnchor?.anchorMessageId === id)
    ) {
      applyAnchorOrRestore();
    }
  }

  return {
    handleSelectionChange,
    handleJumpToPrevUserMsg,
    showEarlier,
    handleWheel,
    handleKeyDown,
    handleScroll,
    handleScrollLayout,
    handleColumnLayout,
    handleRowLayout,
  };
}
