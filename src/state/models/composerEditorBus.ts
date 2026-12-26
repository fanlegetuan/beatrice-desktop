/**
 * [INPUT]:  The mounted editor of the Solo composer, in each window, or pane of it, that has one.
 * [OUTPUT]: What puts something into it or gives it the focus from elsewhere, and whether it has the focus.
 * [POS]:    `src/components/new-chat/`. What is written in it is in `state/composerDraftStore.ts`.
 */
import { paneSignal, perPane, windowSignal } from "../windowState";
import type { ChatQuote } from "./chatQuotesModel";
import type { MentionChipAttrs } from "../../components/new-chat/composerEditorNodesModel";

export interface ComposerEditorBridge {
  insertMentionChip: (attrs: MentionChipAttrs, replaceTrigger?: "@" | "/") => void;
  consumeSlashTrigger: () => void;
  appendQuoteChip: (quote: ChatQuote) => void;
  insertPastedTextChip: (text: string) => void;
  focus: () => void;
}

const editor = perPane(() => ({ bridge: null as ComposerEditorBridge | null, blurredAt: 0, focusAnswered: 0 }));

/** Monotonic focus-request sequence triggered when entering/creating a new Solo draft. */
export const composerFocusRequestSeq = paneSignal(0);

/** Reactive mirror of whether the mounted Solo composer RichEditor currently holds focus. */
export const composerInputFocused = paneSignal(false);

/** Records when the Solo composer blurred so clicking a toolbar/footer launcher can still restore focus to it. */
export function markComposerInputBlurred(): void {
  editor().blurredAt = Date.now();
}

/** True when the Solo composer is focused right now or blurred moments ago due to a launcher click. */
export function wasComposerFocusedRecently(windowMs = 400): boolean {
  const { blurredAt } = editor();
  return composerInputFocused() || (blurredAt > 0 && Date.now() - blurredAt <= windowMs);
}

/** Called while the editor's component renders; returns what takes it back. */
export function registerComposerEditorBridge(bridge: ComposerEditorBridge): () => void {
  const here = editor();
  here.bridge = bridge;
  return () => {
    if (here.bridge === bridge) here.bridge = null;
  };
}

export const getActiveComposerEditorBridge = (): ComposerEditorBridge | null => editor().bridge;

/**
 * Requests focus on the active or about-to-mount BeatriceComposer RichEditor.
 * Deferred to the live mounted editor via `composerFocusRequestSeq` so a dying
 * `variant="chat"` editor can never steal the focus token before `variant="home"` mounts.
 */
export function requestComposerEditorFocus(): void {
  composerFocusRequestSeq.set(composerFocusRequestSeq() + 1);
}

/** Returns true if `seq` has not yet been satisfied by a live mounted composer editor. */
export function hasPendingComposerFocus(seq: number): boolean {
  return seq > 0 && seq > editor().focusAnswered;
}

/** Atomically consumes pending composer focus up through `seq`. */
export function consumePendingComposerFocus(seq: number): boolean {
  if (!hasPendingComposerFocus(seq)) return false;
  editor().focusAnswered = seq;
  return true;
}

/** Transient hover preview prompt from `NewChatHomeView` starter suggestions (cleared on blur/click/unmount). */
export const homeSuggestionPreview = windowSignal<string | null>(null);

/** Another account. */
export function resetComposerEditorBus(): void {
  composerInputFocused.set(false);
  homeSuggestionPreview.set(null);
  Object.assign(editor(), { blurredAt: 0, focusAnswered: composerFocusRequestSeq() });
}
