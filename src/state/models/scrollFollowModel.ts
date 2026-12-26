/**
 * INPUT:  Scroll events, wheel deltas, content/viewport sizes, per-message geometry maps, and unread keys.
 * OUTPUT: Pure scroll-follow intent rules, viewport anchor selection & restoration math, window-limit
 *         sizing, and unknown-turn unread rebasing shared by Solo (`SoloMessageStream`) and Team
 *         (`ChatMessageStream`). Port of upstream `components/chat/autoFollowIntent.ts` +
 *         `components/chat/messageViewportCompensation.ts` + `components/chat/MessageStream.tsx`.
 * POS:    Shared pure scroll & anchor model (`src/features/solo/`).
 */

/** Upstream `MessageStream` `threshold` for "near bottom". */
export const NEAR_BOTTOM_THRESHOLD_PX = 100;
/** Upstream `REPIN_AT_BOTTOM_PX`: this close counts as at the bottom. */
export const AT_BOTTOM_PX = 8;
/** Upstream `SCROLL_DIRECTION_DEAD_ZONE_PX`. */
export const SCROLL_DIRECTION_DEAD_ZONE_PX = 1;
/** Upstream `SCROLLABLE_EPSILON_PX`: container must actually overflow to unpin on upward intent. */
export const SCROLLABLE_EPSILON_PX = 1;
/** Upstream `JUMP_DOWN_IDLE_MS`: the chip hides after this long without scrolling down. */
export const JUMP_DOWN_IDLE_MS = 2000;
/** Upstream `TOP_HISTORY_TRIGGER_PX`: scrolling within this distance of the top triggers older history load. */
export const TOP_HISTORY_TRIGGER_PX = 50;

export interface RowGeometry {
  top: number;
  height: number;
}

export interface ViewportAnchorState {
  anchorMessageId: string;
  /** Signed top offset relative to viewport top (`contentPaddingTop + row.top - scrollTop`). */
  anchorTopOffset: number;
  /** Ordered surviving sibling IDs (next siblings, then previous siblings) for deleted-anchor fallback. */
  fallbackAnchorIds: string[];
}

export function distanceFromBottom(e: {
  offset: { y: number };
  contentSize: { height: number };
  size: { height: number };
}): number {
  return Math.max(0, e.contentSize.height - e.offset.y - e.size.height);
}

/** Upstream `autoFollowIntent.ts`: only scrollable containers can unpin on upward user intent. */
export function shouldUnpinOnUpIntent(args: {
  contentHeight: number;
  viewportHeight: number;
}): boolean {
  return args.contentHeight - args.viewportHeight > SCROLLABLE_EPSILON_PX;
}

/** Upstream `autoFollowIntent.ts`: any vertical upward wheel notch immediately unpins auto-follow. */
export function shouldUnpinOnWheel(args: {
  deltaX: number;
  deltaY: number;
  contentHeight: number;
  viewportHeight: number;
}): boolean {
  if (args.deltaY >= 0) return false;
  if (Math.abs(args.deltaY) < Math.abs(args.deltaX)) return false;
  return shouldUnpinOnUpIntent({
    contentHeight: args.contentHeight,
    viewportHeight: args.viewportHeight,
  });
}

/** Upstream `autoFollowIntent.ts`: downward wheel while already resting at bottom restores auto-follow. */
export function shouldRepinOnWheel(args: {
  deltaX: number;
  deltaY: number;
  distanceFromBottom: number;
  atBottomPx?: number;
}): boolean {
  if (args.deltaY <= 0) return false;
  if (Math.abs(args.deltaY) < Math.abs(args.deltaX)) return false;
  return args.distanceFromBottom <= (args.atBottomPx ?? AT_BOTTOM_PX);
}

/**
 * Unpins immediately when a genuine non-programmatic scroll moves upward (even by a single notch
 * inside the 100px near-bottom band), matching upstream `autoFollowIntent.ts` + scrollbar drag rules.
 * Content growing beneath a stationary scroll offset has `scrollDelta === 0` and stays pinned;
 * content shrinking while clamped at the bottom has `scrollDelta < 0` with `distanceFromBottom <= 1`
 * (impossible for a genuine upward user scroll past `deadZone`) and also stays pinned.
 */
export function shouldUnpinOnUserScrollDelta(args: {
  wasNearBottom: boolean;
  scrollDelta: number;
  contentHeight: number;
  viewportHeight: number;
  distanceFromBottom?: number;
  directionDeadZonePx?: number;
}): boolean {
  if (!args.wasNearBottom) return false;
  const deadZone = args.directionDeadZonePx ?? SCROLL_DIRECTION_DEAD_ZONE_PX;
  if (args.scrollDelta >= -deadZone) return false;
  if (
    typeof args.distanceFromBottom === "number" &&
    args.distanceFromBottom <= SCROLLABLE_EPSILON_PX
  ) {
    return false;
  }
  return shouldUnpinOnUpIntent({
    contentHeight: args.contentHeight,
    viewportHeight: args.viewportHeight,
  });
}

/**
 * Hysteresis of upstream `resolveNearBottomOnScroll`: leaving the bottom needs an upward scroll
 * past the threshold; re-pinning needs reaching the bottom (or scrolling down within threshold).
 */
export function resolveNearBottomOnScroll(args: {
  wasNearBottom: boolean;
  distanceFromBottom: number;
  scrollDelta: number;
  thresholdPx?: number;
  directionDeadZonePx?: number;
  atBottomPx?: number;
}): boolean {
  const threshold = args.thresholdPx ?? NEAR_BOTTOM_THRESHOLD_PX;
  const deadZone = args.directionDeadZonePx ?? SCROLL_DIRECTION_DEAD_ZONE_PX;
  const atBottom = args.atBottomPx ?? AT_BOTTOM_PX;
  if (args.distanceFromBottom >= threshold) {
    if (!args.wasNearBottom) return false;
    return args.scrollDelta >= -deadZone;
  }
  if (args.wasNearBottom) return true;
  if (args.distanceFromBottom <= atBottom && args.scrollDelta >= 0) return true;
  return args.scrollDelta > deadZone;
}

/** Upstream `autoFollowIntent.ts`: scrolling to the end of a historical slice never counts as tail-bottom. */
export function resolveEffectiveNearBottom(args: {
  windowCoversEnd: boolean;
  nowNearBottom: boolean;
  wasNearBottom: boolean;
}): boolean {
  if (args.windowCoversEnd) return args.nowNearBottom;
  return args.wasNearBottom && args.nowNearBottom;
}

export type JumpChipAction = "hide" | "show-and-arm-idle" | "keep";

/**
 * Upstream chip rule: at the bottom → hide; scrolling down while away from it → show (and restart
 * the 2s idle timer); scrolling up → hide at once (the jump-down intent is gone).
 */
export function jumpChipActionOnScroll(nearBottom: boolean, scrollDelta: number): JumpChipAction {
  if (nearBottom) return "hide";
  if (scrollDelta > SCROLL_DIRECTION_DEAD_ZONE_PX) return "show-and-arm-idle";
  if (scrollDelta < -SCROLL_DIRECTION_DEAD_ZONE_PX) return "hide";
  return "keep";
}

/** Scroll offset that shows the end of the content (exact, instead of relying on clamping). */
export function bottomScrollOffset(contentHeight: number, viewportHeight: number): number {
  return Math.max(0, contentHeight - viewportHeight);
}

/**
 * Picks the top-most visible rendered message as the viewport reading anchor along with its signed
 * top offset (`rowContentTop - scrollTop`) and ordered fallback neighbor IDs in case it is deleted.
 */
export function pickViewportAnchor(args: {
  orderedIds: ReadonlyArray<string>;
  geomById: ReadonlyMap<string, RowGeometry>;
  scrollTop: number;
  contentPaddingTop: number;
}): ViewportAnchorState | null {
  const { orderedIds, geomById, scrollTop, contentPaddingTop } = args;
  let pickedIdx = -1;
  let pickedTop = 0;

  for (let i = 0; i < orderedIds.length; i += 1) {
    const g = geomById.get(orderedIds[i]);
    if (!g || g.height <= 0) continue;
    const rowTop = contentPaddingTop + g.top;
    const rowBottom = rowTop + g.height;
    if (rowBottom > scrollTop + 1) {
      pickedIdx = i;
      pickedTop = rowTop;
      break;
    }
  }

  // Fallback to last measured item if scrolled past all measured items
  if (pickedIdx < 0) {
    for (let i = orderedIds.length - 1; i >= 0; i -= 1) {
      const g = geomById.get(orderedIds[i]);
      if (g && g.height > 0) {
        pickedIdx = i;
        pickedTop = contentPaddingTop + g.top;
        break;
      }
    }
  }

  if (pickedIdx < 0) return null;

  const fallbackAnchorIds: string[] = [];
  for (let i = pickedIdx + 1; i < Math.min(orderedIds.length, pickedIdx + 4); i += 1) {
    fallbackAnchorIds.push(orderedIds[i]);
  }
  for (let i = pickedIdx - 1; i >= Math.max(0, pickedIdx - 3); i -= 1) {
    fallbackAnchorIds.push(orderedIds[i]);
  }

  return {
    anchorMessageId: orderedIds[pickedIdx],
    anchorTopOffset: pickedTop - scrollTop,
    fallbackAnchorIds,
  };
}

/**
 * Resolves the exact target `scrollTop` that places `anchorMessageId` back at `anchorTopOffset`
 * (or lands cleanly at the top of the nearest surviving fallback sibling if the anchor was deleted).
 */
export function computeAnchoredScrollTop(args: {
  anchorMessageId: string | null;
  anchorTopOffset: number;
  fallbackAnchorIds?: ReadonlyArray<string>;
  geomById: ReadonlyMap<string, RowGeometry>;
  contentPaddingTop: number;
  contentHeight: number;
  viewportHeight: number;
}): { targetY: number; resolvedAnchorId: string; usedFallback: boolean } | null {
  const maxScroll = bottomScrollOffset(args.contentHeight, args.viewportHeight);
  const clamp = (y: number) => Math.max(0, Math.min(maxScroll, y));

  if (args.anchorMessageId) {
    const exact = args.geomById.get(args.anchorMessageId);
    if (exact && exact.height > 0) {
      const desired = args.contentPaddingTop + exact.top - args.anchorTopOffset;
      return {
        targetY: clamp(desired),
        resolvedAnchorId: args.anchorMessageId,
        usedFallback: false,
      };
    }
  }

  for (const fallbackId of args.fallbackAnchorIds ?? []) {
    const g = args.geomById.get(fallbackId);
    if (g && g.height > 0) {
      const desired = args.contentPaddingTop + g.top;
      return {
        targetY: clamp(desired),
        resolvedAnchorId: fallbackId,
        usedFallback: true,
      };
    }
  }

  return null;
}

export interface ProgrammaticScrollGuardState {
  active: boolean;
  animated: boolean;
  startY: number;
  lastObservedY: number;
  targetY: number;
  minY: number;
  maxY: number;
  targets: number[];
  untilMs: number;
}

export type ProgrammaticScrollClassification =
  | "user"
  | "user-reversed"
  | "programmatic-intermediate"
  | "arrived";

export function createProgrammaticScrollGuard(): ProgrammaticScrollGuardState {
  return {
    active: false,
    animated: false,
    startY: 0,
    lastObservedY: 0,
    targetY: 0,
    minY: 0,
    maxY: 0,
    targets: [],
    untilMs: 0,
  };
}

export function resetProgrammaticScrollGuard(state: ProgrammaticScrollGuardState): void {
  state.active = false;
  state.animated = false;
  state.startY = 0;
  state.lastObservedY = 0;
  state.targetY = 0;
  state.minY = 0;
  state.maxY = 0;
  state.targets = [];
  state.untilMs = 0;
}

/**
 * Records a programmatic `scrollTo(targetY)` call. Consecutive programmatic adjustments inside an
 * active burst (e.g. delayed image decode + WorkGroup expand or multi-pass session restore) extend
 * the tracked burst range & target list so delayed native `onScroll` echoes from earlier targets in
 * the same burst are never misclassified as user scrolls.
 */
export function recordProgrammaticScroll(
  state: ProgrammaticScrollGuardState,
  args: {
    currentY: number;
    targetY: number;
    animated: boolean;
    nowMs: number;
    guardMs: number;
  },
): void {
  const { currentY, targetY, animated, nowMs, guardMs } = args;
  if (state.active && nowMs < state.untilMs) {
    state.minY = Math.min(state.minY, currentY, targetY);
    state.maxY = Math.max(state.maxY, currentY, targetY);
    state.animated = state.animated || animated;
  } else {
    state.startY = currentY;
    state.lastObservedY = currentY;
    state.minY = Math.min(currentY, targetY);
    state.maxY = Math.max(currentY, targetY);
    state.animated = animated;
    state.targets = [];
  }
  state.active = true;
  state.targetY = targetY;
  if (state.targets.length >= 16) state.targets.shift();
  state.targets.push(targetY);
  state.untilMs = Math.max(state.untilMs, nowMs + guardMs);
}

/**
 * Classifies an incoming `onScroll` event while a programmatic scroll burst may be in flight.
 * - Matches exact arrival at `targetY` (or clamped bottom when jumping down to tail) even after a brief frame stall.
 * - Tracks `state.lastObservedY` from real `onScroll` frames (not synthetic commanded `targetY`) so
 *   animated intermediate frames and window-shrink clamps are never misclassified as user reversals.
 * - Immediately yields (`"user-reversed"` / `"user"`) when the user reverses direction or scrolls
 *   outside the programmatic burst range.
 */
export function classifyScrollDuringProgrammatic(
  state: ProgrammaticScrollGuardState,
  args: {
    curY: number;
    prevY?: number;
    nowMs: number;
    atClampedBottom?: boolean;
    tolerancePx?: number;
    directionDeadZonePx?: number;
  },
): ProgrammaticScrollClassification {
  if (!state.active) return "user";
  const tol = args.tolerancePx ?? 4;
  const deadZone = args.directionDeadZonePx ?? SCROLL_DIRECTION_DEAD_ZONE_PX;
  const { curY, nowMs } = args;
  const refY = args.prevY ?? state.lastObservedY;

  const atLatestTarget = Math.abs(curY - state.targetY) <= tol;
  const reachedClampedBottom =
    Boolean(args.atClampedBottom) &&
    state.targetY >= state.startY - tol &&
    curY >= state.startY - tol &&
    curY <= state.maxY + tol;
  const matchesAnyBurstTarget = state.targets.some((t) => Math.abs(curY - t) <= tol);
  const isStaleStartEcho =
    Math.abs(curY - state.startY) <= tol && Math.abs(state.lastObservedY - state.startY) <= tol;
  const delta = curY - refY;

  if (nowMs >= state.untilMs) {
    resetProgrammaticScrollGuard(state);
    return atLatestTarget || reachedClampedBottom ? "arrived" : "user";
  }

  const movingDown = state.targetY > state.startY + deadZone;
  const movingUp = state.targetY < state.startY - deadZone;
  if (
    !matchesAnyBurstTarget &&
    !isStaleStartEcho &&
    !reachedClampedBottom &&
    ((movingDown && delta < -deadZone) || (movingUp && delta > deadZone))
  ) {
    resetProgrammaticScrollGuard(state);
    return "user-reversed";
  }

  if (atLatestTarget || reachedClampedBottom) {
    resetProgrammaticScrollGuard(state);
    return "arrived";
  }

  if (matchesAnyBurstTarget || isStaleStartEcho) {
    state.lastObservedY = curY;
    return "programmatic-intermediate";
  }

  if (state.animated && curY >= state.minY - tol && curY <= state.maxY + tol) {
    state.lastObservedY = curY;
    return "programmatic-intermediate";
  }

  resetProgrammaticScrollGuard(state);
  return "user";
}

export interface BidirectionalWindowSlice<T> {
  visible: T[];
  hiddenCount: number;
  hiddenBelowCount: number;
  windowStartIdx: number;
  windowCoversEnd: boolean;
}

/**
 * Bidirectional render window (port of upstream `MessageStream.tsx` `resolveRestoredRenderWindow` +
 * `render-window-bidirectional`):
 * - When `windowStartId` is `null` (default tail mode), slices the trailing `tailLimit` items.
 * - When `windowStartId` points at a historical item, slices `[startIdx .. startIdx + forwardCount]`
 *   (default 60 items) so returning to an anchor beyond item 60 mounts only ~60 items instead of
 *   the entire tail down to the end of a long conversation.
 */
export function sliceBidirectionalWindow<T extends { id: string }>(args: {
  all: ReadonlyArray<T>;
  tailLimit: number;
  windowStartId: string | null;
  forwardCount: number;
  /** Optional live anchor ID used as bounded fallback if `windowStartId` was deleted. */
  anchorId?: string | null;
  /** Optional ordered sibling fallback IDs if both `windowStartId` and `anchorId` were deleted. */
  fallbackAnchorIds?: ReadonlyArray<string>;
  bufferAbove?: number;
}): BidirectionalWindowSlice<T> {
  const { all, tailLimit, windowStartId, forwardCount, anchorId, fallbackAnchorIds } = args;
  if (all.length === 0) {
    return { visible: [], hiddenCount: 0, hiddenBelowCount: 0, windowStartIdx: 0, windowCoversEnd: true };
  }
  const count = Math.max(1, forwardCount);
  if (windowStartId) {
    const startIdx = all.findIndex((m) => m.id === windowStartId);
    if (startIdx >= 0) {
      const endIdx = Math.min(all.length, startIdx + count);
      return {
        visible: all.slice(startIdx, endIdx),
        hiddenCount: startIdx,
        hiddenBelowCount: all.length - endIdx,
        windowStartIdx: startIdx,
        windowCoversEnd: endIdx >= all.length,
      };
    }
    // `windowStartId` was deleted while reading history: keep a bounded slice around surviving anchor/fallback.
    const candidates: string[] = [];
    if (anchorId) candidates.push(anchorId);
    if (fallbackAnchorIds) {
      for (const fid of fallbackAnchorIds) {
        if (fid && fid !== anchorId) candidates.push(fid);
      }
    }
    for (const cid of candidates) {
      const anchorIdx = all.findIndex((m) => m.id === cid);
      if (anchorIdx >= 0) {
        const startIdx = Math.max(0, anchorIdx - (args.bufferAbove ?? 10));
        const endIdx = Math.min(all.length, startIdx + count);
        return {
          visible: all.slice(startIdx, endIdx),
          hiddenCount: startIdx,
          hiddenBelowCount: all.length - endIdx,
          windowStartIdx: startIdx,
          windowCoversEnd: endIdx >= all.length,
        };
      }
    }
  }
  const safeLimit = Math.max(1, tailLimit);
  const startIdx = Math.max(0, all.length - safeLimit);
  return {
    visible: all.slice(startIdx),
    hiddenCount: startIdx,
    hiddenBelowCount: 0,
    windowStartIdx: startIdx,
    windowCoversEnd: true,
  };
}

/** Computes a bounded window-start message ID `bufferAbove` items before `anchorMessageId` (upstream `resolveRestoredRenderWindow`). */
export function resolveWindowStartIdForAnchor(args: {
  orderedIds: ReadonlyArray<string>;
  anchorMessageId: string | null;
  tailLimit: number;
  bufferAbove?: number;
}): string | null {
  const { orderedIds, anchorMessageId, tailLimit } = args;
  if (!anchorMessageId || orderedIds.length <= tailLimit) return null;
  const idx = orderedIds.indexOf(anchorMessageId);
  if (idx < 0) return null;
  const defaultTailStart = Math.max(0, orderedIds.length - tailLimit);
  // If anchor already falls inside the default tail window (with buffer), stay on tail mode.
  if (idx >= defaultTailStart) return null;
  const buffer = args.bufferAbove ?? 10;
  const startIdx = Math.max(0, idx - buffer);
  return orderedIds[startIdx] ?? null;
}

/**
 * If an unread assistant reply was previously tracked under the unknown-turn sentinel (`"turn:"`)
 * before its initiating user turn was prepended from history, rebase `"turn:"` to the concrete
 * `turn:<userId>` key so later finalization of the same turn never double-counts.
 */
export function rebaseUnknownTurnUnreadKey(
  unreadKeys: Set<string>,
  messages: ReadonlyArray<{ id: string; role: string; delivery?: string }>,
): boolean {
  if (!unreadKeys.has("turn:")) return false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === "user" && m.delivery !== "steer") {
      unreadKeys.delete("turn:");
      unreadKeys.add(`turn:${m.id}`);
      return true;
    }
  }
  return false;
}
