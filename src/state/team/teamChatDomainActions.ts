/**
 * [INPUT]:  Team chat pagination, SSE/refresh events, optimistic sends, and active chat switches.
 * [OUTPUT]: Chat preview ownership reconciliation, `mergeRefreshedTeamChatPage`, `refreshActiveChatMessages`, `loadOlderTeamChatMessagesAction`, `selectOrStartEmployeeChat`, `sendChatMessageAction`.
 * [POS]:    `src/state/team/`, re-exported by `src/state/teamStore.ts`.
 */
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { createTeamChat, fetchTeamChatMessagesPage, sendTeamChatMessage } from "../../transport/teamClient";
import type { AwbSessionCredentials, ConnectionMode, TeamChatMessage, TeamChatSession, TeamEmployeeDetail } from "../../transport/types";
import { getAuthEpoch, isAuthEpochCurrent } from "../authEpoch";
import { reportSilentError } from "../../utils/diagnostics";
import { requestChatFollowLatest, type TeamChatWindowId } from "../chatScrollStore";
import {
  activeChatId,
  chatHistoryCursorById,
  chatLoadingOlderById,
  chatMessagesById,
  spaceEmployees,
  teamChats,
  teamDomainState,
} from "./teamDomainSignals";

let chatRefreshSeqCounter = 0;
let chatOlderLoadSeqCounter = 0;
let optimisticMsgSeq = 0;
let chatPreviewSeqCounter = 0;
const latestChatRefreshSeqById = new Map<string, number>();
const chatOlderLoadSeqById = new Map<string, number>();
const loadedOlderChats = new Set<string>();

interface ChatPreviewSnapshot {
  lastMessage: TeamChatSession["last_message"];
  updatedAt: string;
  /** Monotonic sequence for ordering confirmed previews against pending optimistic sends. */
  seq: number;
  /** Confirmed server message id when sourced from message list refresh. */
  messageId?: string | null;
  /** Set when temporarily confirmed by HTTP 200 before `refreshActiveChatMessages` returns server record. */
  provisionalFromSendId?: string | null;
}

interface PendingOptimisticSend {
  id: string;
  seq: number;
  content: string;
  createdAt: string;
}

interface WrittenPreviewMeta {
  lastMessage: TeamChatSession["last_message"];
  updatedAt: string;
}

const confirmedPreviewByChat = new Map<string, ChatPreviewSnapshot>();
const pendingOptimisticSendsByChat = new Map<string, PendingOptimisticSend[]>();
const lastWrittenPreviewByChat = new Map<string, WrittenPreviewMeta>();

export function clearChatPreviewOwnershipState(): void {
  confirmedPreviewByChat.clear();
  pendingOptimisticSendsByChat.clear();
  lastWrittenPreviewByChat.clear();
}

function getPendingOptimisticIdSet(chatId: string): ReadonlySet<string> | undefined {
  const list = pendingOptimisticSendsByChat.get(chatId);
  if (!list || list.length === 0) return undefined;
  return new Set(list.map((entry) => entry.id));
}

function sameChatPreview(
  aMsg: TeamChatSession["last_message"] | null | undefined,
  aUpdatedAt: string,
  bMsg: TeamChatSession["last_message"] | null | undefined,
  bUpdatedAt: string,
): boolean {
  if (aUpdatedAt !== bUpdatedAt) return false;
  if (!aMsg && !bMsg) return true;
  if (!aMsg || !bMsg) return false;
  return (
    aMsg.role === bMsg.role &&
    aMsg.content === bMsg.content &&
    (aMsg.failure_reason ?? null) === (bMsg.failure_reason ?? null) &&
    aMsg.created_at === bMsg.created_at
  );
}

function syncObservedConfirmedPreview(chatId: string): void {
  const chat = teamChats().find((c) => c.id === chatId);
  if (!chat) return;
  const lastWritten = lastWrittenPreviewByChat.get(chatId);
  if (
    lastWritten &&
    sameChatPreview(lastWritten.lastMessage, lastWritten.updatedAt, chat.last_message, chat.updated_at)
  ) {
    return;
  }
  lastWrittenPreviewByChat.delete(chatId);
  const existing = confirmedPreviewByChat.get(chatId);
  if (
    !existing ||
    !sameChatPreview(existing.lastMessage, existing.updatedAt, chat.last_message, chat.updated_at)
  ) {
    confirmedPreviewByChat.set(chatId, {
      lastMessage: chat.last_message,
      updatedAt: chat.updated_at,
      seq: ++chatPreviewSeqCounter,
      messageId: null,
      provisionalFromSendId: null,
    });
  }
}

export function reconcileChatListPreview(chatId: string): void {
  const pendingList = pendingOptimisticSendsByChat.get(chatId) ?? [];
  const latestPending = pendingList.length > 0 ? pendingList[pendingList.length - 1] : null;
  const confirmed = confirmedPreviewByChat.get(chatId) ?? null;

  let nextLastMessage: TeamChatSession["last_message"];
  let nextUpdatedAt: string;
  if (latestPending && (!confirmed || latestPending.seq > confirmed.seq)) {
    nextUpdatedAt = latestPending.createdAt;
    nextLastMessage = {
      role: "user",
      content: latestPending.content,
      failure_reason: null,
      created_at: latestPending.createdAt,
    };
    lastWrittenPreviewByChat.set(chatId, {
      lastMessage: nextLastMessage,
      updatedAt: nextUpdatedAt,
    });
  } else if (confirmed) {
    nextUpdatedAt = confirmed.updatedAt;
    nextLastMessage = confirmed.lastMessage;
    if (pendingList.length === 0 && !confirmed.provisionalFromSendId) {
      confirmedPreviewByChat.delete(chatId);
      lastWrittenPreviewByChat.delete(chatId);
    } else {
      lastWrittenPreviewByChat.set(chatId, {
        lastMessage: nextLastMessage,
        updatedAt: nextUpdatedAt,
      });
    }
  } else {
    lastWrittenPreviewByChat.delete(chatId);
    return;
  }

  teamChats.update((list) => {
    let changed = false;
    const nextList = list.map((c) => {
      if (c.id !== chatId) return c;
      if (sameChatPreview(c.last_message, c.updated_at, nextLastMessage, nextUpdatedAt)) {
        return c;
      }
      changed = true;
      return {
        ...c,
        updated_at: nextUpdatedAt,
        last_message: nextLastMessage,
      };
    });
    return changed ? nextList : list;
  });
}

function removePendingOptimisticSend(
  chatId: string,
  expectedList: PendingOptimisticSend[],
  sendId: string,
): void {
  const current = pendingOptimisticSendsByChat.get(chatId);
  if (current !== expectedList) return;
  const idx = current.findIndex((entry) => entry.id === sendId);
  if (idx >= 0) current.splice(idx, 1);
  if (current.length === 0) {
    pendingOptimisticSendsByChat.delete(chatId);
  }
}

function messageToChatPreview(msg: TeamChatMessage): NonNullable<TeamChatSession["last_message"]> {
  return {
    role: msg.role,
    content: msg.content,
    failure_reason: msg.failure_reason ?? null,
    created_at: msg.created_at,
  };
}

function dedupeMessagesById(list: TeamChatMessage[]): TeamChatMessage[] {
  if (list.length <= 1) return list;
  const seen = new Set<string>();
  const out: TeamChatMessage[] = [];
  for (const m of list) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/**
 * Port of upstream `features/team/query/chatDetail.ts:18-23` (`mergeNewestPage`):
 * merges a refreshed newest page into cached messages.
 * - ONLY preserves older history and inherits `existingCursor` when a contiguous older prefix
 *   before the overlap boundary is actually kept (`preservedOlderPrefix: true`).
 * - When `nextMessages` has no overlap with cached messages (gap > 1 page) or starts at index 0
 *   or is empty, discards disconnected older history and adopts `normalizedNextCursor` so the user
 *   never loses their pagination entry point (`preservedOlderPrefix: false`).
 * - Always honors server-side deletions inside the newest window and retains still-pending local
 *   optimistic bubbles deduplicated by ID.
 */
export function mergeRefreshedTeamChatPage(args: {
  existingMessages: TeamChatMessage[];
  existingCursor: string | null | undefined;
  hasLoadedOlder: boolean;
  nextMessages: TeamChatMessage[];
  nextCursor: string | null;
  nextHasMore: boolean;
  pendingOptimisticIds?: ReadonlySet<string>;
}): { messages: TeamChatMessage[]; cursor: string | null; preservedOlderPrefix: boolean } {
  const {
    existingMessages,
    existingCursor,
    hasLoadedOlder,
    nextMessages,
    nextCursor,
    nextHasMore,
    pendingOptimisticIds,
  } = args;
  const normalizedNextCursor = nextHasMore && nextCursor ? nextCursor : null;
  const dedupedNext = dedupeMessagesById(nextMessages);
  const pendingOptimistic =
    pendingOptimisticIds && pendingOptimisticIds.size > 0
      ? existingMessages.filter((m) => pendingOptimisticIds.has(m.id))
      : [];

  const appendPending = (base: TeamChatMessage[]): TeamChatMessage[] => {
    if (pendingOptimistic.length === 0) return base;
    const ids = new Set(base.map((m) => m.id));
    const extras = pendingOptimistic.filter((m) => !ids.has(m.id));
    return extras.length > 0 ? [...base, ...extras] : base;
  };

  if (existingMessages.length === 0 || dedupedNext.length === 0) {
    return {
      messages: appendPending(dedupedNext),
      cursor: normalizedNextCursor,
      preservedOlderPrefix: false,
    };
  }

  const isPending = (id: string) => Boolean(pendingOptimisticIds?.has(id));
  const nextIds = new Set(dedupedNext.map((m) => m.id));
  const overlapAt = existingMessages.findIndex(
    (m) => !isPending(m.id) && m.id === dedupedNext[0].id,
  );
  if (overlapAt > 0) {
    const preservedOlder = existingMessages
      .slice(0, overlapAt)
      .filter((m) => !isPending(m.id) && !nextIds.has(m.id));
    if (preservedOlder.length > 0) {
      return {
        messages: appendPending([...preservedOlder, ...dedupedNext]),
        cursor: existingCursor !== undefined ? existingCursor : normalizedNextCursor,
        preservedOlderPrefix: true,
      };
    }
  }

  if (overlapAt < 0 && hasLoadedOlder) {
    let firstOverlapInExisting = -1;
    for (let i = 0; i < existingMessages.length; i += 1) {
      const m = existingMessages[i];
      if (!isPending(m.id) && nextIds.has(m.id)) {
        firstOverlapInExisting = i;
        break;
      }
    }
    if (firstOverlapInExisting > 0) {
      const preservedOlder = existingMessages
        .slice(0, firstOverlapInExisting)
        .filter((m) => !isPending(m.id) && !nextIds.has(m.id));
      if (preservedOlder.length > 0) {
        return {
          messages: appendPending([...preservedOlder, ...dedupedNext]),
          cursor: existingCursor !== undefined ? existingCursor : normalizedNextCursor,
          preservedOlderPrefix: true,
        };
      }
    }
  }

  // No contiguous older prefix preserved (index 0 overlap or non-overlapping gap):
  // adopt the refreshed newest page AND its cursor so history pagination remains intact.
  return {
    messages: appendPending(dedupedNext),
    cursor: normalizedNextCursor,
    preservedOlderPrefix: false,
  };
}

export async function refreshActiveChatMessages(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
  opts?: { expectedSpaceId?: string },
): Promise<boolean> {
  if (!chatId) return false;
  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const expectedSpace = opts?.expectedSpaceId ?? teamDomainState.activeSpaceId;
  const reqSeq = ++chatRefreshSeqCounter;
  latestChatRefreshSeqById.set(chatId, reqSeq);

  const page = await fetchTeamChatMessagesPage(creds, chatId, { limit: 50 }, refreshToken).catch((err) => {
    reportSilentError("teamChat.loadPage", err);
    return null;
  });
  if (!page) return false;
  if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch)) return false;
  if (expectedSpace && teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== expectedSpace) return false;
  if (latestChatRefreshSeqById.get(chatId) !== reqSeq) return false;

  const existing = chatMessagesById()[chatId] ?? [];
  const existingCursor = chatHistoryCursorById()[chatId];
  const pendingIds = getPendingOptimisticIdSet(chatId);
  const existingConfirmedIds = new Set(
    existing.filter((m) => !pendingIds?.has(m.id)).map((m) => m.id),
  );
  const merged = mergeRefreshedTeamChatPage({
    existingMessages: existing,
    existingCursor,
    hasLoadedOlder: loadedOlderChats.has(chatId),
    nextMessages: page.messages,
    nextCursor: page.next_cursor,
    nextHasMore: page.has_more,
    pendingOptimisticIds: pendingIds,
  });
  if (!merged.preservedOlderPrefix) {
    loadedOlderChats.delete(chatId);
    // If a non-overlapping refresh replaced the pagination cursor while an older-page request for
    // the superseded cursor was still in flight, invalidate that stale request's ownership so the
    // user can immediately paginate the new cursor and the late old request cannot clear new state.
    if (existingCursor !== merged.cursor) {
      chatOlderLoadSeqById.set(chatId, ++chatOlderLoadSeqCounter);
      chatLoadingOlderById.update((prev) => {
        if (!(chatId in prev)) return prev;
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
    }
  }
  chatMessagesById.update((m) => ({ ...m, [chatId]: merged.messages }));
  chatHistoryCursorById.update((m) => ({ ...m, [chatId]: merged.cursor }));

  // Update confirmed preview ownership from the server's authoritative tail without
  // clobbering newer pending optimistic sends unless a genuinely newer server message arrived.
  const dedupedServerPage = dedupeMessagesById(page.messages);
  const serverTail =
    dedupedServerPage.length > 0 ? dedupedServerPage[dedupedServerPage.length - 1] : null;
  if (serverTail && teamChats().some((c) => c.id === chatId)) {
    syncObservedConfirmedPreview(chatId);
    const prevConfirmed = confirmedPreviewByChat.get(chatId);
    const tailPreview = messageToChatPreview(serverTail);
    const tailUpdatedAt = serverTail.created_at;
    if (prevConfirmed?.provisionalFromSendId) {
      const matchesProvisionalUserSend =
        serverTail.role === "user" &&
        serverTail.content === prevConfirmed.lastMessage?.content;
      confirmedPreviewByChat.set(chatId, {
        lastMessage: tailPreview,
        updatedAt: tailUpdatedAt,
        seq: matchesProvisionalUserSend ? prevConfirmed.seq : ++chatPreviewSeqCounter,
        messageId: serverTail.id,
        provisionalFromSendId: null,
      });
      reconcileChatListPreview(chatId);
    } else if (!prevConfirmed) {
      confirmedPreviewByChat.set(chatId, {
        lastMessage: tailPreview,
        updatedAt: tailUpdatedAt,
        seq: ++chatPreviewSeqCounter,
        messageId: serverTail.id,
        provisionalFromSendId: null,
      });
      reconcileChatListPreview(chatId);
    } else if (
      !sameChatPreview(prevConfirmed.lastMessage, prevConfirmed.updatedAt, tailPreview, tailUpdatedAt)
    ) {
      const isNewlyArrivedServerMsg = !existingConfirmedIds.has(serverTail.id);
      const isNewerOrEqualTimestamp =
        !prevConfirmed.updatedAt || tailUpdatedAt >= prevConfirmed.updatedAt;
      if (isNewlyArrivedServerMsg || isNewerOrEqualTimestamp) {
        confirmedPreviewByChat.set(chatId, {
          lastMessage: tailPreview,
          updatedAt: tailUpdatedAt,
          seq: ++chatPreviewSeqCounter,
          messageId: serverTail.id,
          provisionalFromSendId: null,
        });
        reconcileChatListPreview(chatId);
      }
    } else if (!prevConfirmed.messageId) {
      prevConfirmed.messageId = serverTail.id;
      if (!pendingOptimisticSendsByChat.has(chatId) && !prevConfirmed.provisionalFromSendId) {
        confirmedPreviewByChat.delete(chatId);
      }
    }
  }
  return true;
}

export async function loadOlderTeamChatMessagesAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  chatId: string;
  refreshToken?: RefreshTokenFn;
}): Promise<boolean> {
  const { chatId } = params;
  if (!chatId) return false;
  const cursor = chatHistoryCursorById()[chatId];
  if (!cursor || chatLoadingOlderById()[chatId]) return false;
  if (params.mode !== "real" || !params.creds) return false;

  const ctxSeq = teamDomainState.contextSeq;
  const epoch = getAuthEpoch();
  const expectedSpace = teamDomainState.activeSpaceId;
  const olderReqSeq = ++chatOlderLoadSeqCounter;
  chatOlderLoadSeqById.set(chatId, olderReqSeq);
  chatLoadingOlderById.update((prev) => ({ ...prev, [chatId]: true }));
  try {
    const page = await fetchTeamChatMessagesPage(
      params.creds,
      chatId,
      { before: cursor, limit: 50 },
      params.refreshToken,
    );
    if (ctxSeq !== teamDomainState.contextSeq || !isAuthEpochCurrent(epoch)) return false;
    if (expectedSpace && teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== expectedSpace) return false;
    if (chatOlderLoadSeqById.get(chatId) !== olderReqSeq) return false;
    if (chatHistoryCursorById()[chatId] !== cursor) return false;
    if (page.has_more && (!page.next_cursor || page.next_cursor === cursor)) {
      throw new Error("History pagination did not advance");
    }
    const dedupedOlder = dedupeMessagesById(page.messages);
    chatMessagesById.update((map) => {
      const existing = map[chatId] ?? [];
      const existingIds = new Set(existing.map((m) => m.id));
      const older = dedupedOlder.filter((m) => !existingIds.has(m.id));
      return { ...map, [chatId]: [...older, ...existing] };
    });
    loadedOlderChats.add(chatId);
    chatHistoryCursorById.update((map) => ({
      ...map,
      [chatId]: page.has_more ? page.next_cursor : null,
    }));
    return dedupedOlder.length > 0;
  } finally {
    // Release ONLY the loading flag owned by this exact pagination request in this context.
    if (
      ctxSeq === teamDomainState.contextSeq &&
      isAuthEpochCurrent(epoch) &&
      chatOlderLoadSeqById.get(chatId) === olderReqSeq
    ) {
      chatLoadingOlderById.update((prev) => {
        if (!(chatId in prev)) return prev;
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
    }
  }
}

export function resetTeamChatSeqState(): void {
  latestChatRefreshSeqById.clear();
  chatOlderLoadSeqById.clear();
  loadedOlderChats.clear();
  clearChatPreviewOwnershipState();
}

export function syncServerChatPreviews(chats: readonly TeamChatSession[] | null | undefined): string[] {
  const pendingChatIds = chats ? [...pendingOptimisticSendsByChat.keys()] : [];
  for (const c of chats ?? []) {
    if (pendingOptimisticSendsByChat.has(c.id)) {
      const prevConfirmed = confirmedPreviewByChat.get(c.id);
      if (
        !prevConfirmed ||
        !sameChatPreview(prevConfirmed.lastMessage, prevConfirmed.updatedAt, c.last_message, c.updated_at)
      ) {
        confirmedPreviewByChat.set(c.id, {
          lastMessage: c.last_message,
          updatedAt: c.updated_at,
          seq: ++chatPreviewSeqCounter,
          messageId: null,
          provisionalFromSendId: null,
        });
      }
      lastWrittenPreviewByChat.delete(c.id);
    } else {
      confirmedPreviewByChat.delete(c.id);
      lastWrittenPreviewByChat.delete(c.id);
    }
  }
  return pendingChatIds;
}

export async function selectOrStartEmployeeChat(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  spaceId: string;
  employee: TeamEmployeeDetail;
  refreshToken: RefreshTokenFn;
  forceNew?: boolean;
  projectId?: string | null;
}): Promise<TeamChatSession> {
  if (!params.forceNew) {
    const existing = teamChats().find(
      (c) => c.employee_id === params.employee.id && c.status !== "archived" && !c.archived,
    );
    if (existing) {
      activeChatId.set(existing.id);
      if (params.mode === "real" && params.creds && !chatMessagesById()[existing.id]) {
        await refreshActiveChatMessages(params.creds, existing.id, params.refreshToken, {
          expectedSpaceId: params.spaceId,
        });
      }
      return existing;
    }
  }

  const createCtxSeq = teamDomainState.contextSeq;
  const createEpoch = getAuthEpoch();
  let created: TeamChatSession;
  if (params.mode === "real" && params.creds) {
    created = await createTeamChat(
      params.creds,
      params.spaceId,
      params.employee.id,
      params.refreshToken,
      params.projectId,
    );
    if (
      createCtxSeq !== teamDomainState.contextSeq ||
      !isAuthEpochCurrent(createEpoch) ||
      (teamDomainState.activeSpaceId && teamDomainState.activeSpaceId !== params.spaceId)
    ) {
      return created;
    }
  } else {
    const nowIso = new Date().toISOString();
    created = {
      id: params.forceNew ? `chat-${params.employee.id}-${Date.now().toString(36)}` : `chat-${params.employee.id}`,
      employee_id: params.employee.id,
      employee_name: params.employee.display_name,
      employee_archived: Boolean(params.employee.archived_at) || params.employee.status === "archived",
      can_invoke: params.employee.can_invoke !== false,
      title: `与 ${params.employee.display_name} 对话`,
      project_id: params.projectId ?? null,
      issue_id: null,
      status: "active",
      archived: false,
      pinned: false,
      pinned_at: null,
      unread_count: 0,
      has_unread: false,
      last_message: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
  }
  teamChats.set([created, ...teamChats().filter((c) => c.id !== created.id)]);
  activeChatId.set(created.id);
  chatMessagesById.set({ ...chatMessagesById(), [created.id]: [] });
  return created;
}

export async function sendChatMessageAction(params: {
  creds: AwbSessionCredentials | null;
  mode: ConnectionMode;
  chatId: string;
  content: string;
  refreshToken: RefreshTokenFn;
  spaceId?: string;
  windowId?: TeamChatWindowId;
  locale?: string;
  requestId?: string;
  steer?: boolean;
  attachmentIds?: string[];
}): Promise<void> {
  const text = params.content.trim();
  const attachmentIds = params.attachmentIds?.filter(Boolean) ?? [];
  if (!text && attachmentIds.length === 0) return;
  const sendCtxSeq = teamDomainState.contextSeq;
  const sendEpoch = getAuthEpoch();
  const expectedSpace = params.spaceId ?? teamDomainState.activeSpaceId;
  const nowIso = new Date().toISOString();
  const userMsg: TeamChatMessage = {
    id: `cm-u-${Date.now()}-${++optimisticMsgSeq}`,
    chat_id: params.chatId,
    role: "user",
    author_name: params.creds?.displayName ?? "Operator",
    content: text,
    created_at: nowIso,
  };
  const prevMessages = chatMessagesById()[params.chatId] ?? [];

  const isSameSendContext = () =>
    sendCtxSeq === teamDomainState.contextSeq &&
    isAuthEpochCurrent(sendEpoch) &&
    (!expectedSpace || !teamDomainState.activeSpaceId || teamDomainState.activeSpaceId === expectedSpace);

  if (params.mode === "real" && params.creds) {
    // Capture authoritative confirmed preview BEFORE registering/applying this optimistic send.
    syncObservedConfirmedPreview(params.chatId);
    const sendEntry: PendingOptimisticSend = {
      id: userMsg.id,
      seq: ++chatPreviewSeqCounter,
      content: text,
      createdAt: nowIso,
    };
    let pendingList = pendingOptimisticSendsByChat.get(params.chatId);
    if (!pendingList) {
      pendingList = [];
      pendingOptimisticSendsByChat.set(params.chatId, pendingList);
    }
    pendingList.push(sendEntry);

    chatMessagesById.set({ ...chatMessagesById(), [params.chatId]: [...prevMessages, userMsg] });
    requestChatFollowLatest("team", params.chatId, params.spaceId, params.windowId ?? "page");
    reconcileChatListPreview(params.chatId);

    try {
      await sendTeamChatMessage(params.creds, params.chatId, text, params.refreshToken, {
        attachmentIds,
        locale: params.locale,
        requestId: params.requestId,
        steer: params.steer ?? true,
      });
    } catch (err) {
      // Roll back ONLY this failed optimistic send & bubble if still in the same account/space context.
      if (isSameSendContext()) {
        syncObservedConfirmedPreview(params.chatId);
        removePendingOptimisticSend(params.chatId, pendingList, sendEntry.id);
        chatMessagesById.update((map) => ({
          ...map,
          [params.chatId]: (map[params.chatId] ?? []).filter((m) => m.id !== userMsg.id),
        }));
        reconcileChatListPreview(params.chatId);
      }
      throw err;
    }

    if (!isSameSendContext()) return;
    // Promote this send to provisional confirmed preview (at its own seq so newer still-pending
    // sends remain visible while in flight, yet a subsequent failure restores this confirmed send).
    syncObservedConfirmedPreview(params.chatId);
    removePendingOptimisticSend(params.chatId, pendingList, sendEntry.id);
    const curConfirmed = confirmedPreviewByChat.get(params.chatId);
    if (!curConfirmed || sendEntry.seq > curConfirmed.seq) {
      confirmedPreviewByChat.set(params.chatId, {
        lastMessage: { role: "user", content: text, failure_reason: null, created_at: nowIso },
        updatedAt: nowIso,
        seq: sendEntry.seq,
        messageId: null,
        provisionalFromSendId: sendEntry.id,
      });
    }
    reconcileChatListPreview(params.chatId);

    const refreshed = await refreshActiveChatMessages(params.creds, params.chatId, params.refreshToken, {
      expectedSpaceId: expectedSpace || undefined,
    });
    if (!refreshed && isSameSendContext()) {
      const settled = confirmedPreviewByChat.get(params.chatId);
      if (settled && settled.provisionalFromSendId === sendEntry.id) {
        settled.provisionalFromSendId = null;
        if (!pendingOptimisticSendsByChat.has(params.chatId)) {
          confirmedPreviewByChat.delete(params.chatId);
          lastWrittenPreviewByChat.delete(params.chatId);
        }
      }
    }
    return;
  }

  chatMessagesById.set({ ...chatMessagesById(), [params.chatId]: [...prevMessages, userMsg] });
  requestChatFollowLatest("team", params.chatId, params.spaceId, params.windowId ?? "page");
  teamChats.update((list) =>
    list.map((c) =>
      c.id === params.chatId
        ? {
            ...c,
            updated_at: nowIso,
            last_message: { role: "user", content: text, failure_reason: null, created_at: nowIso },
          }
        : c,
    ),
  );

  const chat = teamChats().find((c) => c.id === params.chatId);
  const replyIso = new Date().toISOString();
  const reply: TeamChatMessage = {
    id: `cm-a-${Date.now() + 1}`,
    chat_id: params.chatId,
    role: "assistant",
    author_name: chat?.employee_name ?? "Amadeus (数字员工)",
    content: `已收到指令：「${text}」。正在基于团队空间上下文协调处理并回写任务状态。`,
    created_at: replyIso,
  };
  chatMessagesById.set({
    ...chatMessagesById(),
    [params.chatId]: [...(chatMessagesById()[params.chatId] ?? []), reply],
  });
  teamChats.update((list) =>
    list.map((c) =>
      c.id === params.chatId
        ? {
            ...c,
            updated_at: replyIso,
            last_message: { role: "assistant", content: reply.content, failure_reason: null, created_at: replyIso },
          }
        : c,
    ),
  );
}
