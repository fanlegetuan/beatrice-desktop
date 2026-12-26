import { MAIN_WINDOW, frontWindow } from "./frontWindow";
import { paneSignal, windowSignal } from "./windowState";

export interface FindMatch {
  messageId: string;
  occurrenceIndex: number;
  start: number;
}

export const findBarOpen = paneSignal(false);
/** The one it was opened in. */
const findBarWindow = windowSignal(MAIN_WINDOW);
export const isFindBarIn = (window: string): boolean => findBarOpen() && findBarWindow() === window;
export const findBarFocusNonce = paneSignal(0);
export const findQuery = paneSignal("");
export const findCaseSensitive = paneSignal(false);
export const findMatchIndex = paneSignal(0);
export const pendingFindTargetMessageId = paneSignal<string | null>(null);

/** Canonical searchable text aligned across Sidebar search, FindInPageBar, and SoloMessageStream (`#13`). */
export function getMessageSearchableText(msg: {
  content: string;
  userPromptText?: string;
}): string {
  return msg.userPromptText !== undefined ? msg.userPromptText : msg.content;
}

/** Computes ordered non-overlapping text matches across Solo messages. */
export function findSessionMatches(
  messages: ReadonlyArray<{ id: string; text: string }>,
  query: string,
  caseSensitive: boolean,
): FindMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: FindMatch[] = [];
  for (const msg of messages) {
    const haystack = caseSensitive ? msg.text : msg.text.toLowerCase();
    let from = 0;
    let occurrenceIndex = 0;
    while (from <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, from);
      if (idx === -1) break;
      matches.push({
        messageId: msg.id,
        occurrenceIndex,
        start: idx,
      });
      occurrenceIndex += 1;
      from = idx + needle.length;
    }
  }
  return matches;
}

export function openFindBar(): void {
  findBarWindow.set(frontWindow());
  findBarOpen.set(true);
  findBarFocusNonce.set(findBarFocusNonce() + 1);
}

export function closeFindBar(): void {
  findBarOpen.set(false);
  pendingFindTargetMessageId.set(null);
}

export function setFindQuery(query: string): void {
  pendingFindTargetMessageId.set(null);
  findQuery.set(query);
  findMatchIndex.set(0);
}

/**
 * Sets `findQuery` and resolves `findMatchIndex` directly to the first match inside `targetMessageId`
 * (or arms `pendingFindTargetMessageId` if messages are still hydrating). Fixes `#13`.
 */
export function setFindQueryAtMessage(
  query: string,
  targetMessageId: string | null,
  messages?: ReadonlyArray<{ id: string; text: string }>,
): void {
  findQuery.set(query);
  if (!targetMessageId || !query) {
    pendingFindTargetMessageId.set(null);
    findMatchIndex.set(0);
    return;
  }
  if (messages && messages.length > 0) {
    const matches = findSessionMatches(messages, query, findCaseSensitive());
    const hitIdx = matches.findIndex((m) => m.messageId === targetMessageId);
    if (hitIdx >= 0) {
      pendingFindTargetMessageId.set(null);
      findMatchIndex.set(hitIdx);
      return;
    }
  }
  pendingFindTargetMessageId.set(targetMessageId);
  findMatchIndex.set(0);
}

/** Resolves a deferred target message jump once the session's messages finish hydrating. */
export function resolvePendingFindTarget(
  messages: ReadonlyArray<{ id: string; text: string }>,
): boolean {
  const targetId = pendingFindTargetMessageId();
  const q = findQuery();
  if (!targetId || !q) return false;
  const matches = findSessionMatches(messages, q, findCaseSensitive());
  const hitIdx = matches.findIndex((m) => m.messageId === targetId);
  if (hitIdx < 0) return false;
  pendingFindTargetMessageId.set(null);
  findMatchIndex.set(hitIdx);
  return true;
}

export function toggleFindCaseSensitive(): void {
  pendingFindTargetMessageId.set(null);
  findCaseSensitive.set(!findCaseSensitive());
  findMatchIndex.set(0);
}

export function resetFindInPageState(): void {
  findBarOpen.set(false);
  findQuery.set("");
  findCaseSensitive.set(false);
  findMatchIndex.set(0);
  pendingFindTargetMessageId.set(null);
}

export function stepFindMatch(delta: 1 | -1, total: number): void {
  pendingFindTargetMessageId.set(null);
  if (total <= 0) {
    findMatchIndex.set(0);
    return;
  }
  const next = (findMatchIndex() + delta + total) % total;
  findMatchIndex.set(next);
}
