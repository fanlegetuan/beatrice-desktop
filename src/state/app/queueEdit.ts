/**
 * [INPUT]:  A message that waits for the running turn, and the composer of its task.
 * [OUTPUT]: `beginQueueEdit`: puts it into the composer with its chips and files, whose own draft waits meanwhile; `saveQueueEdit`,
 *           `cancelQueueEdit`; `queueEditSaving`. It is not sent while it is edited: `onQueueEditDone` tells who sends the queue
 *           that it was held up.
 * [POS]:    `src/state/app/`. Upstream: `lib/queueComposerEdit.ts`, `CCAgentSessionView.tsx`, `agent-input-coordinator.ts` (`setEditLock`).
 */
import { signal } from "nsh";
import { tr } from "../../i18n";
import { showToast } from "../../utils/toast";
import { resolvePendingQueueRowMeta } from "../models/worktreeQueueModel";
import { clearSessionComposerDraft, draftKeyOf, getSessionComposerDraft, saveSessionComposerDraft } from "../composerDraftStore";
import { reportSilentError } from "../diagnosticsStore";
import { changeQueuedMessage, queueEditOf, queueEditingIdBySession, queuedMessagesBySession, steeringQueuedIdsBySession, takeHeldQueue } from "../soloInteractionStore";
import { drawAttachments, isDrawnOn } from "./attachedPictures";
import { registerAccountResetHook, sessions, workspaces } from "./coreSignals";

/** Tasks whose edited message is being taken over: what was drawn on its pictures is sent first. */
const saving = signal<Readonly<Record<string, true>>>({});
registerAccountResetHook(() => saving.set({}));
export const queueEditSaving = (sessionId: string): boolean => Boolean(saving()[sessionId]);

let goOn: (sessionId: string) => void = () => {};
export const onQueueEditDone = (sendNext: (sessionId: string) => void): void => void (goOn = sendNext);

/** One at a time. */
export function beginQueueEdit(sessionId: string, itemId: string): void {
  const item = queuedMessagesBySession()[sessionId]?.find((other) => other.id === itemId);
  if (!item || queueEditOf(sessionId) || !resolvePendingQueueRowMeta(item).canEdit || steeringQueuedIdsBySession()[sessionId]?.includes(itemId)) return;
  const { text, written, attachments = [] } = item;
  queueEditingIdBySession.set({ ...queueEditingIdBySession(), [sessionId]: itemId });
  saveSessionComposerDraft(draftKeyOf(sessionId), {
    ...(written?.text.trim() === text ? written : { text, docJson: null, hasAtomChips: false }),
    attachments: [...attachments],
  });
}

function end(sessionId: string): void {
  if (queueEditOf(sessionId)) clearSessionComposerDraft(draftKeyOf(sessionId));
  queueEditingIdBySession.set({ ...queueEditingIdBySession(), [sessionId]: null });
  if (takeHeldQueue(sessionId)) goOn(sessionId);
}

export function cancelQueueEdit(sessionId: string): void {
  if (!queueEditSaving(sessionId)) end(sessionId);
}

/** Nothing happens without anything in it; if what was drawn cannot be sent, it stays in the composer. */
export async function saveQueueEdit(sessionId: string): Promise<void> {
  const item = queueEditOf(sessionId);
  const draft = getSessionComposerDraft(draftKeyOf(sessionId));
  if (!item || !draft || queueEditSaving(sessionId)) return;
  const { attachments, ...written } = draft;
  const text = written.text.trim();
  if (!text && attachments.length === 0) return;
  let files = attachments;
  if (files.some(isDrawnOn)) {
    const folder = workspaces().find((other) => other.id === sessions().find((task) => task.id === sessionId)?.workspaceId);
    saving.set({ ...saving(), [sessionId]: true });
    try {
      files = await drawAttachments(files, folder?.rootUri ?? "");
    } catch (err) {
      reportSilentError("solo.saveQueueEdit", err);
      if (queueEditOf(sessionId)?.id === item.id) showToast({ title: tr("chat.media.sendToChatFailed"), tone: "error" });
      return;
    } finally {
      const { [sessionId]: _done, ...others } = saving();
      saving.set(others);
    }
    // It was withdrawn meanwhile, or the account changed.
    if (queueEditOf(sessionId)?.id !== item.id) return;
  }
  changeQueuedMessage(sessionId, item.id, { text, written, attachments: files.length > 0 ? files : undefined });
  end(sessionId);
}
