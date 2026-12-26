/**
 * [INPUT]:  Tasks and the open right-sidebar tabs.
 * [OUTPUT]: Which side chat a `sidechat` tab shows, and new side chats. What is being written in one is in `composerDraftStore.ts`.
 * [POS]:    `src/state/`. A side chat is a real task with a copy of its host's conversation
 *           (`SoloSessionItem.sideChat`); sending, saving and closing are in `right-sidebar/sidechat/sideChatActions.ts`.
 *           Upstream: `plugins/side-chat/{index.tsx,createSideChatSession.ts}` and `lib/openSideChatTab.ts`.
 */
import { openRightSidebarTabs } from "./models/rightSidebarChromeModel";
import { tr } from "../i18n";
import type { RightSidebarTab, SoloSessionItem } from "../transport/types";
import { activeSession, messagesBySession, registerAccountResetHook, sessions } from "./app/coreSignals";
import { messageCount } from "./messageStore";

/** Where a side chat that has not been sent to yet leaves its host's conversation; absent: at its end. */
const forkPoints = new Map<string, string>();
let sideChatSeq = 0;

registerAccountResetHook(() => {
  forkPoints.clear();
});

export function sideChatForkPoint(chatId: string): string | undefined {
  return forkPoints.get(chatId);
}

export function isSideChatTab(tab: RightSidebarTab): boolean {
  return tab === "sidechat" || tab.startsWith("sidechat:");
}

/** A side chat's own tab is shown only beside the task it was opened from. */
export function isForeignSideChatTab(tab: RightSidebarTab): boolean {
  if (!tab.startsWith("sidechat:")) return false;
  const chat = sideChatOfTab(tab);
  return !chat || chat.sideChat?.hostSessionId !== activeSession()?.id;
}

export function sideChatTabOf(chatId: string): RightSidebarTab {
  return openRightSidebarTabs().includes(`sidechat:${chatId}`) ? `sidechat:${chatId}` : "sidechat";
}

/** The plain tab shows the open task's side chat that has no tab of its own. */
export function sideChatOfTab(tab: RightSidebarTab): SoloSessionItem | null {
  if (tab.startsWith("sidechat:")) {
    const id = tab.slice("sidechat:".length);
    return sessions().find((s) => s.id === id && s.sideChat) ?? null;
  }
  const hostId = activeSession()?.id;
  const open = openRightSidebarTabs();
  return (
    sessions().find((s) => s.sideChat?.hostSessionId === hostId && !s.archived && !open.includes(`sidechat:${s.id}`)) ?? null
  );
}

/** Only a task that has begun has anything to take along. */
export function canHostSideChat(host: SoloSessionItem | null): host is SoloSessionItem {
  return Boolean(host && messageCount(host.id) > 0);
}

/** A side chat beside `host`, in the same folder and with the same settings. */
export function createSideChat(host: SoloSessionItem, forkAtMessageId?: string): SoloSessionItem {
  const id = `sess-side-${Date.now()}-${++sideChatSeq}`;
  const chat: SoloSessionItem = {
    id,
    workspaceId: host.workspaceId,
    title: tr("rightSidebar.tabs.kinds.sideChat"),
    engine: host.engine,
    model: host.model,
    permissionMode: host.permissionMode,
    planModeEnabled: host.planModeEnabled,
    effort: host.effort,
    fastMode: host.fastMode,
    worktreeBranch: host.worktreeBranch,
    worktreePath: host.worktreePath,
    ephemeralDraft: true,
    sideChat: { hostSessionId: host.id },
    updatedAt: Date.now(),
  };
  if (forkAtMessageId) forkPoints.set(id, forkAtMessageId);
  sessions.set([...sessions(), chat]);
  messagesBySession.set({ ...messagesBySession(), [id]: [] });
  return chat;
}
