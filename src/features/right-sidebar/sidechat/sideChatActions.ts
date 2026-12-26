/**
 * [INPUT]:  The open task, its side chats (`sideChatStore`) and what is written in one.
 * [OUTPUT]: Opening, sending, saving to the sidebar and closing a side chat.
 * [POS]:    `src/features/right-sidebar/sidechat/`. Upstream: `plugins/side-chat/index.tsx`, `lib/openSideChatTab.ts`.
 */
import type { ChatQuote } from "../../../components/chat/chatQuotesModel";
import { appendComposerQuoteChip } from "../../../components/new-chat/composerEditorCommands";
import { forgetSideComposer, sideComposer, type ComposerTask, type FollowUpDelivery } from "../../../components/new-chat/composerTask";
import { showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import {
  activeSession,
  ensureRightSidebarVisible,
  messagesBySession,
  resolveForkAnchorTurnId,
  sendSoloMessage,
  sessions,
  stopStreaming,
} from "../../../state/appStore";
import { activeStreamingSessionIds, syncRealPersistence } from "../../../state/app/coreSignals";
import {
  canHostSideChat,
  createSideChat,
  isSideChatTab,
  sideChatForkPoint,
  sideChatOfTab,
} from "../../../state/sideChatStore";
import { saveQueueEdit } from "../../../state/app/queueEdit";
import { clearSessionComposerDraft, getSessionComposerDraft } from "../../../state/composerDraftStore";
import { queueEditOf } from "../../../state/soloInteractionStore";
import { registerTaskCommand } from "../../../state/taskCommandRegistry";
import type { SoloSessionItem } from "../../../transport/types";
import { registerRightSidebarTabCloseHook } from "../rightSidebarChromeModel";

function patchSession(id: string, patch: Partial<SoloSessionItem>): void {
  sessions.set(sessions().map((s) => (s.id === id ? { ...s, ...patch } : s)));
}

function isUnused(chat: SoloSessionItem): boolean {
  return (messagesBySession()[chat.id]?.length ?? 0) === 0 && !getSessionComposerDraft(chat.id);
}

export const sideChatComposer = (chatId: string): ComposerTask => sideComposer(chatId, (id, text, delivery) => void sendSideChat(id, text, delivery));

/**
 * Opens a side chat beside the open task: every call a new one, unless the one there is has not been used.
 * `quote` is put into its composer; `forkAtMessageId` is where it leaves the task's conversation.
 */
export function openNewSideChat(options: { quote?: ChatQuote; forkAtMessageId?: string } = {}): void {
  const host = activeSession();
  if (!canHostSideChat(host)) {
    ensureRightSidebarVisible("sidechat");
    return;
  }
  const first = sideChatOfTab("sidechat");
  const reuse = first && isUnused(first) && !options.forkAtMessageId;
  const chat = reuse ? first : createSideChat(host, options.forkAtMessageId);
  if (options.quote) appendComposerQuoteChip(options.quote, sideChatComposer(chat.id));
  // The plain tab takes the first one; what it shows already keeps it.
  const takesPlainTab = reuse || !first;
  ensureRightSidebarVisible(takesPlainTab ? "sidechat" : `sidechat:${chat.id}`);
}

/** Where a side chat starts: a copy of its host's conversation, up to the chosen message or to its end now. */
function branchOf(chat: SoloSessionItem): SoloSessionItem["pendingBranch"] {
  const host = sessions().find((s) => s.id === chat.sideChat?.hostSessionId);
  const resumeId = host?.pendingBranch?.resumeId ?? host?.resumeId;
  // Another engine cannot continue the host's conversation.
  if (!host || !resumeId || host.engine !== chat.engine) return null;
  const messages = messagesBySession()[host.id] ?? [];
  const index = messages.findIndex((m) => m.id === sideChatForkPoint(chat.id));
  return { resumeId, atTurnId: index < 0 ? (host.pendingBranch?.atTurnId ?? null) : resolveForkAnchorTurnId(messages, index) };
}

/** Without a text: what its composer holds. A queued message that is edited there is saved. */
export async function sendSideChat(chatId: string, text?: string, delivery?: FollowUpDelivery): Promise<void> {
  if (queueEditOf(chatId)) return saveQueueEdit(chatId);
  const chat = sessions().find((s) => s.id === chatId);
  const draft = getSessionComposerDraft(chatId);
  const body = (text ?? draft?.text ?? "").trim();
  const attachments = draft?.attachments ?? [];
  if (!chat || (!body && attachments.length === 0)) return;
  if ((messagesBySession()[chatId]?.length ?? 0) === 0 && !chat.resumeId) {
    patchSession(chatId, { pendingBranch: branchOf(chat) });
  }
  await sendSoloMessage(body, { sessionId: chatId, background: true, attachments, ...(delivery ? { delivery } : {}) });
}

/** Turns a side chat into an ordinary task of the left sidebar; it stays open here. */
export function saveSideChat(chatId: string): void {
  const chat = sessions().find((s) => s.id === chatId);
  if (!chat?.sideChat || (messagesBySession()[chatId]?.length ?? 0) === 0) {
    showToast({ title: tr("rightSidebar.tabs.sideChat.saveNeedsMessage"), tone: "warning" });
    return;
  }
  patchSession(chatId, { sideChat: { ...chat.sideChat, saved: true }, updatedAt: Date.now() });
  syncRealPersistence(chatId, true);
}

/** A closed side chat cannot be found again, unless it was saved. */
function closeSideChat(chat: SoloSessionItem): void {
  if (chat.sideChat?.saved) {
    patchSession(chat.id, { sideChat: null });
  } else if ((messagesBySession()[chat.id]?.length ?? 0) === 0) {
    sessions.set(sessions().filter((s) => s.id !== chat.id));
  } else {
    if (activeStreamingSessionIds()[chat.id]) stopStreaming(chat.id);
    patchSession(chat.id, { archived: true });
  }
  clearSessionComposerDraft(chat.id);
  forgetSideComposer(chat.id);
  syncRealPersistence(chat.id);
}

registerTaskCommand("side", () => openNewSideChat());

registerRightSidebarTabCloseHook((tabIds) => {
  // Looked up before any is closed: the plain tab would otherwise move on to the next one.
  const chats = tabIds.filter(isSideChatTab).map(sideChatOfTab);
  for (const chat of new Set(chats)) if (chat) closeSideChat(chat);
});
