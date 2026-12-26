/**
 * INPUT:  Account/space/window/session scope keys, reading anchors (`anchorMessageId`, signed
 *         `anchorTopOffset`, `fallbackAnchorIds`, `nearBottom`, `windowLimit`, `unreadKeys`),
 *         and explicit local-send follow-latest requests from Solo/Team send actions.
 * OUTPUT: Zero-cycle in-memory per-(account, space, window, session/chat) scroll-position &
 *         follow-latest store (port of upstream `lib/sessionScrollStore.ts` + `followLatestRequestKey`,
 *         extended with explicit account, Team space, and multi-window isolation).
 * POS:    Shared scroll-position & follow-intent store (`src/state/`). Cleared by `resetAccountScopedStores()`.
 */
import { signal } from "nsh";
import { accountNamespace } from "./persistence";
import type { AwbSessionCredentials, ConnectionMode } from "../transport/types";

export type TeamChatWindowId = "page" | "dock" | "floating";

export interface ChatScrollSnapshot {
  /** Stable ID of the top-most visible message in the viewport when the snapshot was captured. */
  anchorMessageId: string | null;
  /**
   * Signed top offset in logical pixels relative to viewport top:
   * `anchorContentTop - scrollTop`.
   * Negative means the anchor's top edge is scrolled above the viewport top;
   * positive means it sits below the viewport top.
   * Restoring sets `scrollTop = newAnchorContentTop - anchorTopOffset` so visual drift is 0px.
   */
  anchorTopOffset: number;
  /** Ordered surviving neighbor IDs (next sibling, then previous sibling) if `anchorMessageId` was deleted. */
  fallbackAnchorIds: string[];
  /** Whether the stream was pinned to the tail when leaving. */
  nearBottom: boolean;
  /** Minimum tail window size needed so returning to an anchor beyond the initial 60 items mounts it immediately. */
  windowLimit: number;
  /** First rendered item ID when snapshot was taken (diagnostic / window boundary metadata). */
  windowStartId: string | null;
  /** Unread turn keys accumulated while scrolled away from bottom (cleared upon returning to bottom). */
  unreadKeys: string[];
  updatedAt: number;
}

export interface ChatScrollDiagnostics {
  anchorMessageId: string | null;
  anchorTopOffset: number | null;
  nearBottom: boolean;
  restoring: boolean;
  awaitingInitialRestoreApply: boolean;
  windowStartId: string | null;
  visibleFirstId: string | null;
  visibleLastId: string | null;
  visibleCount: number;
  hiddenCount: number;
  hiddenBelowCount: number;
  viewportHeight: number;
  contentHeight: number;
  scrollY: number;
  observedScrollY: number;
  lastProgrammaticTargetY: number | null;
  progGuardActive: boolean;
}

const MAX_SNAPSHOTS_PER_OWNER = 128;

/** Map<ownerKey, Map<scopeKey, ChatScrollSnapshot>> — in-memory LRU per account owner. */
const snapshotsByOwner = new Map<string, Map<string, ChatScrollSnapshot>>();
/** Read-only per-(owner, scope) live scroll diagnostics for frame telemetry. */
const diagnosticsByOwner = new Map<string, Map<string, ChatScrollDiagnostics>>();

/** Monotonic reactive map of explicit local-send follow-latest counters keyed by `${kind}:${spaceOrSolo}:${id}`. */
const followLatestByTarget = signal<Record<string, number>>({});
/** Monotonic reactive reset counter incremented on every sign-out / account switch so mounted streams reset cleanly even if IDs collide. */
export const chatScrollResetEpoch = signal(0);

let activeOwnerGetter: (() => string) | null = null;

/** Registers a getter returning the active account owner key without introducing circular imports. */
export function registerChatScrollOwnerGetter(getter: () => string): void {
  activeOwnerGetter = getter;
}

export function deriveChatScrollOwnerKey(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
): string {
  if (mode === "real" && creds) {
    return `real:${accountNamespace(creds)}`;
  }
  return "demo:default";
}

export function getActiveChatScrollOwnerKey(): string {
  return activeOwnerGetter ? activeOwnerGetter() : "demo:default";
}

export function buildSoloScrollScopeKey(sessionId: string, windowId = "main"): string {
  return `solo:${windowId}:${sessionId}`;
}

export function buildTeamScrollScopeKey(
  spaceId: string,
  chatId: string,
  windowId: TeamChatWindowId = "page",
): string {
  return `team:${spaceId || "_"}:${windowId}:${chatId}`;
}

function buildFollowTargetKey(
  kind: "solo" | "team",
  targetId: string,
  spaceId?: string,
  windowId?: string,
): string {
  return kind === "solo"
    ? `solo:${windowId || "main"}:${targetId}`
    : `team:${spaceId || "_"}:${windowId || "page"}:${targetId}`;
}

export function saveChatScrollSnapshot(
  scopeKey: string,
  snapshot: ChatScrollSnapshot,
  ownerKey = getActiveChatScrollOwnerKey(),
): void {
  if (!scopeKey) return;
  let ownerMap = snapshotsByOwner.get(ownerKey);
  if (!ownerMap) {
    ownerMap = new Map();
    snapshotsByOwner.set(ownerKey, ownerMap);
  }
  if (ownerMap.has(scopeKey)) {
    ownerMap.delete(scopeKey);
  }
  ownerMap.set(scopeKey, {
    ...snapshot,
    fallbackAnchorIds: [...snapshot.fallbackAnchorIds],
    unreadKeys: [...snapshot.unreadKeys],
  });
  while (ownerMap.size > MAX_SNAPSHOTS_PER_OWNER) {
    const oldest = ownerMap.keys().next().value;
    if (oldest === undefined) break;
    ownerMap.delete(oldest);
  }
}

export function readChatScrollSnapshot(
  scopeKey: string,
  ownerKey = getActiveChatScrollOwnerKey(),
): ChatScrollSnapshot | undefined {
  if (!scopeKey) return undefined;
  const ownerMap = snapshotsByOwner.get(ownerKey);
  const found = ownerMap?.get(scopeKey);
  if (!found) return undefined;
  return {
    ...found,
    fallbackAnchorIds: [...found.fallbackAnchorIds],
    unreadKeys: [...found.unreadKeys],
  };
}

/** Deletes all window snapshots belonging to a deleted Solo session or Team chat for the active owner. */
export function deleteChatScrollSnapshotsByTarget(
  kind: "solo" | "team",
  targetId: string,
  spaceId?: string,
  ownerKey = getActiveChatScrollOwnerKey(),
): void {
  if (!targetId) return;
  const ownerMap = snapshotsByOwner.get(ownerKey);
  if (!ownerMap) return;
  const suffix = `:${targetId}`;
  const prefix = kind === "solo" ? "solo:" : spaceId ? `team:${spaceId}:` : "team:";
  for (const key of [...ownerMap.keys()]) {
    if (key.startsWith(prefix) && key.endsWith(suffix)) {
      ownerMap.delete(key);
    }
  }
}

/** Explicit local-send intent: only genuine composer sends in the originating window force-follow to the tail (upstream followLatestRequestKey). */
export function requestChatFollowLatest(
  kind: "solo" | "team",
  targetId: string,
  spaceId?: string,
  windowId?: string,
): number {
  if (!targetId) return 0;
  const key = buildFollowTargetKey(kind, targetId, spaceId, windowId);
  let nextSeq = 1;
  followLatestByTarget.update((prev) => {
    nextSeq = (prev[key] ?? 0) + 1;
    return { ...prev, [key]: nextSeq };
  });
  return nextSeq;
}

export function readChatFollowLatestSeq(
  kind: "solo" | "team",
  targetId: string,
  spaceId?: string,
  windowId?: string,
): number {
  if (!targetId) return 0;
  return followLatestByTarget()[buildFollowTargetKey(kind, targetId, spaceId, windowId)] ?? 0;
}

export function updateChatScrollDiagnostics(
  scopeKey: string,
  diag: ChatScrollDiagnostics,
  ownerKey = getActiveChatScrollOwnerKey(),
): void {
  if (!scopeKey) return;
  let ownerMap = diagnosticsByOwner.get(ownerKey);
  if (!ownerMap) {
    ownerMap = new Map();
    diagnosticsByOwner.set(ownerKey, ownerMap);
  }
  ownerMap.set(scopeKey, { ...diag });
}

export function readChatScrollDiagnostics(
  scopeKey: string,
  ownerKey = getActiveChatScrollOwnerKey(),
): ChatScrollDiagnostics | undefined {
  if (!scopeKey) return undefined;
  const found = diagnosticsByOwner.get(ownerKey)?.get(scopeKey);
  return found ? { ...found } : undefined;
}

/** Clears all in-memory scroll snapshots & follow-latest counters on account switch / sign-out. */
export function resetAllChatScrollState(): void {
  snapshotsByOwner.clear();
  diagnosticsByOwner.clear();
  followLatestByTarget.set({});
  chatScrollResetEpoch.set(chatScrollResetEpoch() + 1);
}
