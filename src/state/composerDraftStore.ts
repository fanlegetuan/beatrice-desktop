/**
 * [INPUT]:  What is written in the composer of a task and not sent yet, with its files.
 * [OUTPUT]: `composerDraft`, `composerDocJson`, `composerHasAtomChips`, `composerAttachments`: the draft of the open task. Every task
 *           keeps its own, so two windows that show the same one show the same draft. `draftOfTask`: the same of another (a side chat). `ComposerDraftToken`: whether the draft
 *           something was begun for (reading a file) is still the same, unsent one. While a queued message is edited, the composer
 *           holds that instead and its own draft waits (`draftKeyOf`).
 * [POS]:    `src/state/`, a leaf. Upstream: `lib/composerDraftStore.ts`. Drafts are not kept over a restart.
 */
import { signal, untracked, type Signal } from "nsh";
import type { RichNodeJSON } from "nsh/base";
import type { ComposerAttachment } from "../transport/types";
import { activeSessionId } from "./openTask";
import { queueEditOf } from "./soloInteractionStore";

export interface SessionComposerDraft {
  text: string;
  docJson: RichNodeJSON | null;
  hasAtomChips: boolean;
  attachments: ComposerAttachment[];
}

export interface ComposerDraftToken {
  /** `draftKeyOf` as it was. */
  readonly key: string;
  readonly storeEpoch: number;
  readonly generation: number;
}

const NO_DRAFT: SessionComposerDraft = { text: "", docJson: null, hasAtomChips: false, attachments: [] };

const drafts = signal<Readonly<Record<string, SessionComposerDraft>>>({});
const generations = new Map<string, number>();
let storeEpoch = 0;

const isEmpty = (draft: SessionComposerDraft): boolean => !draft.text && !draft.docJson && !draft.hasAtomChips && draft.attachments.length === 0;

/** Under which name the composer of a task keeps what is in it now: its id, or the queued message that is edited there. */
export function draftKeyOf(sessionId: string): string {
  const edited = queueEditOf(sessionId);
  return edited ? `queue-edit:${sessionId}:${edited.id}` : sessionId;
}

/** `null` for a task without one. */
export const getSessionComposerDraft = (sessionId: string): SessionComposerDraft | null => drafts()[sessionId] ?? null;

export function saveSessionComposerDraft(sessionId: string, draft: SessionComposerDraft): void {
  drafts.update((all) => {
    if (!isEmpty(draft)) return { ...all, [sessionId]: draft };
    if (!all[sessionId]) return all;
    const { [sessionId]: _gone, ...rest } = all;
    return rest;
  });
}

function part<K extends keyof SessionComposerDraft>(key: K, idOf: () => string): Signal<SessionComposerDraft[K]> {
  const read = () => (drafts()[draftKeyOf(idOf())] ?? NO_DRAFT)[key];
  const set = (value: SessionComposerDraft[K]) =>
    untracked(() => {
      const id = draftKeyOf(idOf());
      const draft = drafts()[id] ?? NO_DRAFT;
      if (draft[key] !== value) saveSessionComposerDraft(id, { ...draft, [key]: value });
    });
  return Object.assign(read, { set, update: (change: (value: SessionComposerDraft[K]) => SessionComposerDraft[K]) => set(change(untracked(read))) });
}

export const draftOfTask = (idOf: () => string) => ({
  draft: part("text", idOf),
  /** The same with its chips, as the editor holds it. */
  docJson: part("docJson", idOf),
  /** There is at least one chip in it: something to send even without a word. */
  hasAtomChips: part("hasAtomChips", idOf),
  attachments: part("attachments", idOf),
});

export const { draft: composerDraft, docJson: composerDocJson, hasAtomChips: composerHasAtomChips, attachments: composerAttachments } = draftOfTask(activeSessionId);

/** The same file is not added twice. */
export function appendAttachmentToSessionDraft(key: string, attachment: ComposerAttachment): void {
  const draft = untracked(drafts)[key] ?? NO_DRAFT;
  const there = draft.attachments.some((other) => other.id === attachment.id || (Boolean(attachment.remotePath) && other.remotePath === attachment.remotePath));
  if (!there) saveSessionComposerDraft(key, { ...draft, attachments: [...draft.attachments, attachment] });
}

export function captureComposerDraftToken(sessionId: string): ComposerDraftToken {
  const key = untracked(() => draftKeyOf(sessionId));
  return { key, storeEpoch, generation: generations.get(key) ?? 0 };
}

/** False once the draft was sent or cleared, its task deleted, or the account changed. */
export const isComposerDraftTokenCurrent = (token: ComposerDraftToken): boolean =>
  Boolean(token.key) && token.storeEpoch === storeEpoch && (generations.get(token.key) ?? 0) === token.generation;

/** It was sent, or its task is gone. */
export function clearSessionComposerDraft(sessionId: string): void {
  saveSessionComposerDraft(sessionId, NO_DRAFT);
  generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1);
}

export function resetAllSessionComposerDrafts(): void {
  storeEpoch += 1;
  drafts.set({});
  generations.clear();
}
