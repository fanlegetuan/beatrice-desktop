/**
 * [INPUT]:  Presses on a message's share button, the checkboxes and the share bar.
 * [OUTPUT]: Which conversation is choosing messages to share as an image, and which are chosen. In memory only.
 * [POS]:    `src/state/shareSelectionStore.ts`. Upstream: `components/chat/shareSelectionStore.ts`.
 */
import type { SoloMessage } from "../transport/types";
import { paneSignal } from "./windowState";

/** The task, or the team chat in one of its windows. */
export const shareSelectionSession = paneSignal<string | null>(null);
/** All it has, as they are to be drawn. */
export const shareMessages = paneSignal<() => readonly SoloMessage[]>(() => []);
export const shareSelectedIds = paneSignal<ReadonlySet<string>>(new Set());
/** Messages the open task currently shows, in order: what "select all" means, as nothing else can be seen. */
export const shareVisibleIds = paneSignal<readonly string[]>([]);

/** Only what was said goes into the picture: no tool calls, notices or errors. */
export function isShareableMessage(message: SoloMessage): boolean {
  if (message.systemCard || message.handoff || message.errorRecord || message.streaming) return false;
  return Boolean(
    message.content.trim() ||
      message.attachedFiles?.length ||
      message.mediaItems?.some((item) => item.kind === "image"),
  );
}

export function enterShareSelection(sessionId: string, messageId: string, messages: () => readonly SoloMessage[]): void {
  if (!sessionId) return;
  shareMessages.set(messages);
  shareSelectedIds.set(new Set([messageId]));
  shareSelectionSession.set(sessionId);
}

export function exitShareSelection(): void {
  shareSelectionSession.set(null);
  shareMessages.set(() => []);
  shareSelectedIds.set(new Set());
}

export function toggleShareSelection(messageId: string): void {
  const next = new Set(shareSelectedIds());
  if (!next.delete(messageId)) next.add(messageId);
  shareSelectedIds.set(next);
}

/** Chosen messages in the order of the conversation, each with whether others were skipped right before it. */
export function chosenShareMessages(
  messages: readonly SoloMessage[],
): Array<{ message: SoloMessage; skippedBefore: boolean }> {
  const selected = shareSelectedIds();
  const out: Array<{ message: SoloMessage; skippedBefore: boolean }> = [];
  let skipped = false;
  for (const message of messages) {
    if (!isShareableMessage(message)) continue;
    if (selected.has(message.id)) {
      out.push({ message, skippedBefore: out.length > 0 && skipped });
      skipped = false;
    } else {
      skipped = true;
    }
  }
  return out;
}
