import { buildNodeFetchTarget, type RefreshTokenFn } from "../nodeClient";
import { FILE_TRANSFER_TIMEOUT_MS, serverFetch, withFetchTimeout } from "../reachability";
import { teamRequest } from "../team/core";
import type { AwbSessionCredentials } from "../types";

// ---------------------------------------------------------------------------
// Group 1 — Team 1:1 Employee Chat Depth
// ---------------------------------------------------------------------------

export interface ChatPendingRun {
  run_id: string | null;
  status: string | null;
  created_at?: string;
  started_at?: string | null;
  wait_reason?: string | null;
  queued: Array<{
    run_id: string;
    status: string;
    created_at: string;
    message_id: string | null;
    wakeup_id?: string | null;
    content: string;
  }>;
  can_supplement?: boolean;
}

export interface ChatWakeupItem {
  id: string;
  title: string;
  kind: "time" | "condition" | "check";
  status: "active" | "fired" | "expired" | "cancelled" | "failed";
  source_message_id: string | null;
  last_run_id: string | null;
  last_run_status: string | null;
  next_eval_at: string;
  expires_at: string;
  end_reason: string | null;
}

export interface ChatInteractionItem {
  id: string;
  run_id: string;
  generation: string;
  request_id: string | number;
  kind: string;
  request: Record<string, unknown>;
  status: "pending" | "replied";
}

export interface ChatDraftRestoreItem {
  id: string;
  content: string;
  attachments: Array<{ id: string; filename: string; size_bytes: number; content_type: string }>;
}

export interface ConversationCommandResult {
  command_id: string;
  status: string;
  revision: number;
  generation: string;
  result?: { target_chat_id?: string };
  error?: unknown;
}

export async function fetchChatUnreadSummary(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, number>> {
  const res = await teamRequest<Record<string, number>>(
    creds,
    "GET",
    "/team/v1/chats/unread-summary",
    undefined,
    refreshToken,
  );
  return res && typeof res === "object" ? res : {};
}

export async function fetchSpacePendingChats(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ run_id: string; status: string; chat_id: string; awaiting: boolean }>> {
  const res = await teamRequest<Array<{ run_id: string; status: string; chat_id: string; awaiting: boolean }>>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/chats/pending`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function fetchPinnedChatEmployees(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ employee_id: string; position: number }>> {
  const res = await teamRequest<Array<{ employee_id: string; position: number }>>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/chat-pinned-employees`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function pinChatEmployee(
  creds: AwbSessionCredentials,
  spaceId: string,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ employee_id: string; position: number }> {
  return teamRequest<{ employee_id: string; position: number }>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/chat-pinned-employees`,
    { employee_id: employeeId },
    refreshToken,
  );
}

export async function unpinChatEmployee(
  creds: AwbSessionCredentials,
  spaceId: string,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/chat-pinned-employees/${encodeURIComponent(employeeId)}`,
    undefined,
    refreshToken,
  );
}

export async function fetchChatPending(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ChatPendingRun> {
  const res = await teamRequest<ChatPendingRun>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/pending`,
    undefined,
    refreshToken,
  );
  return {
    run_id: res?.run_id ?? null,
    status: res?.status ?? null,
    created_at: res?.created_at,
    started_at: res?.started_at,
    wait_reason: res?.wait_reason,
    queued: Array.isArray(res?.queued) ? res.queued : [],
    can_supplement: res?.can_supplement,
  };
}

export async function cancelChatQueued(
  creds: AwbSessionCredentials,
  chatId: string,
  runId?: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ cancelled: Array<{ run_id: string; content: string }> }> {
  const qs = runId ? `?run_id=${encodeURIComponent(runId)}` : "";
  return teamRequest<{ cancelled: Array<{ run_id: string; content: string }> }>(
    creds,
    "DELETE",
    `/team/v1/chats/${encodeURIComponent(chatId)}/queued${qs}`,
    undefined,
    refreshToken,
  );
}

export async function prioritizeChatQueued(
  creds: AwbSessionCredentials,
  chatId: string,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ run_id: string; active_run_id: string }> {
  return teamRequest<{ run_id: string; active_run_id: string }>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/queued/${encodeURIComponent(runId)}/prioritize`,
    {},
    refreshToken,
  );
}

export async function dismissChatMessageFailure(
  creds: AwbSessionCredentials,
  chatId: string,
  messageId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/dismiss-failure`,
    {},
    refreshToken,
  );
}

export async function fetchChatWakeups(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ChatWakeupItem[]> {
  const res = await teamRequest<ChatWakeupItem[]>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/wakeups`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res) ? res : [];
}

export async function cancelChatWakeup(
  creds: AwbSessionCredentials,
  chatId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ChatWakeupItem> {
  return teamRequest<ChatWakeupItem>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/wakeups/${encodeURIComponent(wakeupId)}/cancel`,
    {},
    refreshToken,
  );
}

export async function retryChatWakeup(
  creds: AwbSessionCredentials,
  chatId: string,
  wakeupId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ChatWakeupItem> {
  return teamRequest<ChatWakeupItem>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/wakeups/${encodeURIComponent(wakeupId)}/retry`,
    {},
    refreshToken,
  );
}

export interface TeamRawConversationEvent {
  chat_id: string;
  run_id: string;
  engine: "claude" | "codex";
  seq: number;
  run_seq?: number;
  generation: string;
  direction: "inbound" | "outbound";
  event: Record<string, unknown>;
  created_at?: string;
}

export interface TeamRawConversationPage {
  events: TeamRawConversationEvent[];
  next_cursor: number;
  high_watermark: number;
  generation: string;
  revision: number;
}

export interface TeamChatForkAnchor {
  kind: "user" | "assistant";
  runId: string;
  seq: number;
  generation: string;
  engine: "claude" | "codex";
  sessionId?: string;
  userUuid?: string;
  assistantUuid?: string;
  turnId?: string;
  threadStart?: boolean;
}

export async function fetchChatConversationEvents(
  creds: AwbSessionCredentials,
  chatId: string,
  afterSeq = 0,
  refreshToken?: RefreshTokenFn,
): Promise<TeamRawConversationPage> {
  const res = await teamRequest<Partial<TeamRawConversationPage>>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/events?after_seq=${Math.max(0, Math.floor(afterSeq))}&limit=2000`,
    undefined,
    refreshToken,
  );
  return {
    events: Array.isArray(res?.events) ? res.events : [],
    next_cursor: typeof res?.next_cursor === "number" ? res.next_cursor : 0,
    high_watermark: typeof res?.high_watermark === "number" ? res.high_watermark : 0,
    generation: typeof res?.generation === "string" ? res.generation : "",
    revision: typeof res?.revision === "number" ? res.revision : 0,
  };
}

/** A file of the folder of this chat. The ticket is for this folder only and is asked for each time. */
export async function fetchChatFile(creds: AwbSessionCredentials, chatId: string, path: string, refreshToken?: RefreshTokenFn): Promise<Uint8Array> {
  const ticket = await teamRequest<{ node?: { url?: string }; token?: string; root?: string; path?: string }>(creds, "POST", `/team/v1/chats/${encodeURIComponent(chatId)}/file-access`, { path }, refreshToken);
  const nodeUrl = ticket?.node?.url ?? "";
  const root = (ticket?.root ?? "").replace(/\/+$/, "");
  const target = ticket?.path ?? "";
  if (!ticket?.token || !/^https?:\/\//i.test(nodeUrl) || !root.startsWith("/") || !target.startsWith(`${root}/`) || target.split("/").includes("..")) throw new Error("the server gave no ticket for this file");
  const { url, extraHeaders } = buildNodeFetchTarget(nodeUrl, `/fs/download?${new URLSearchParams({ path: target }).toString()}`);
  return withFetchTimeout(FILE_TRANSFER_TIMEOUT_MS, async (signal) => {
    const res = await serverFetch(url, {
      headers: { Authorization: `Bearer ${ticket.token}`, ...extraHeaders },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw new Error(`the file could not be read (HTTP ${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  });
}

/** `state` is what the turn is in now, `applied` or `undone`: the server refuses when it is another. */
export const buildTurnChangeCommandBody = (revision: number, runId: string, turnId: string, state: "applied" | "undone"): Record<string, unknown> => ({
  type: "turn_change",
  expected_revision: revision,
  change_set: { run_id: runId, native_turn_id: turnId },
  action: state === "applied" ? "undo" : "reapply",
  expected_state: state,
});

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Matches Beatrice `TeamConversationActions.tsx:40` restore/fork eligibility rule. */
export function isForkableChatAnchor(anchor: TeamChatForkAnchor | null | undefined): boolean {
  if (!anchor?.sessionId) return false;
  return anchor.engine === "claude"
    ? Boolean(anchor.assistantUuid)
    : Boolean(anchor.turnId || anchor.threadStart);
}

/** Matches Beatrice `TeamConversationActions.tsx`: rollback supports user & assistant anchors. */
export function isRollbackableChatAnchor(anchor: TeamChatForkAnchor | null | undefined): boolean {
  if (!anchor?.sessionId) return false;
  if (anchor.engine === "claude") {
    return anchor.kind === "user" ? Boolean(anchor.userUuid) : Boolean(anchor.assistantUuid);
  }
  return Boolean(anchor.turnId || anchor.threadStart);
}

/** Matches Beatrice `TeamConversationActions.tsx`: edit-and-resend targets user turns. */
export function isEditableChatAnchor(anchor: TeamChatForkAnchor | null | undefined): boolean {
  return Boolean(anchor && anchor.kind === "user" && isRollbackableChatAnchor(anchor));
}

function applyBranchResetCutoff<T extends { seq: number }>(
  items: T[],
  cutoffSeq: number,
  mode: string,
): T[] {
  if (!Number.isFinite(cutoffSeq)) return items;
  return items.filter((item) => (mode === "before" ? item.seq < cutoffSeq : item.seq <= cutoffSeq));
}

/**
 * Extracts engine-native fork/edit/rollback anchors from Control Plane `/team/v1/chats/:id/events`,
 * aligned with Beatrice `main/team/teamConversation.ts:588-715` and `team_branch_reset` cutoffs.
 */
export function extractChatForkAnchors(page: TeamRawConversationPage): {
  revision: number;
  anchors: TeamChatForkAnchor[];
} {
  const runAnchors = new Map<string, TeamChatForkAnchor>();
  const claudeRunUserUuid = new Map<string, { uuid: string; seq: number }>();
  const codexTrackers = new Map<
    string,
    {
      rootThreadId?: string;
      completedTurnId?: string;
      lastAgentMessageSeq?: number;
      agentMessageSeqs: Set<number>;
      lastSeq?: number;
      pendingThreads: Map<string | number, string>;
      children: Set<string>;
    }
  >();
  let anchors: TeamChatForkAnchor[] = [];

  const upsert = (anchor: TeamChatForkAnchor) => {
    const idx = anchors.findIndex(
      (existing) =>
        existing.runId === anchor.runId &&
        existing.generation === anchor.generation &&
        existing.kind === anchor.kind &&
        existing.seq === anchor.seq,
    );
    if (idx >= 0) anchors[idx] = anchor;
    else anchors.push(anchor);
  };

  const isCutOff = (seq: number, cutoff: number, mode: string) =>
    mode === "before" ? seq >= cutoff : seq > cutoff;

  for (const raw of page.events) {
    const event = asRecord(raw.event);
    const key = JSON.stringify([raw.generation, raw.run_id]);

    if (event.type === "team_branch_reset") {
      const cutoff = typeof event.cutoff_seq === "number" ? event.cutoff_seq : Number.NaN;
      const mode = typeof event.mode === "string" ? event.mode : "after";
      if (Number.isFinite(cutoff)) {
        anchors = applyBranchResetCutoff(anchors, cutoff, mode);
        for (const [k, v] of runAnchors.entries()) {
          if (isCutOff(v.seq, cutoff, mode)) {
            runAnchors.delete(k);
          }
        }
        for (const [k, v] of claudeRunUserUuid.entries()) {
          if (isCutOff(v.seq, cutoff, mode)) {
            claudeRunUserUuid.delete(k);
          }
        }
        for (const [k, v] of codexTrackers.entries()) {
          if (typeof v.lastSeq === "number" && isCutOff(v.lastSeq, cutoff, mode)) {
            codexTrackers.delete(k);
          }
        }
      }
      continue;
    }

    if (event.type === "team_native_turn_completed" && typeof event.native_turn_id === "string") {
      // On Claude, inbound `assistant` events already provide the exact valid seq & assistantUuid.
      if (raw.engine === "codex") {
        const current = runAnchors.get(key);
        const tracking = codexTrackers.get(key);
        if (current) {
          const updated: TeamChatForkAnchor = {
            ...current,
            kind: "assistant",
            seq: tracking?.lastAgentMessageSeq ?? current.seq,
            turnId: event.native_turn_id,
            threadStart: false,
          };
          runAnchors.set(key, updated);
          upsert(updated);
        }
      }
      continue;
    }

    const fresh = event.type === "team_run_started" && event.fresh_execution === true;
    const previous = fresh
      ? undefined
      : runAnchors.get(key) ??
        [...runAnchors.values()]
          .reverse()
          .find((a) => a.generation === raw.generation && a.engine === raw.engine);
    const anchor: TeamChatForkAnchor = {
      ...previous,
      kind: "assistant",
      runId: raw.run_id,
      seq: previous?.seq ?? raw.seq,
      generation: raw.generation,
      engine: raw.engine,
    };
    if (fresh) {
      runAnchors.set(key, anchor);
      claudeRunUserUuid.delete(key);
    }
    let observed = false;

    if (raw.engine === "claude") {
      if (
        ["system", "user", "assistant"].includes(String(event.type)) &&
        typeof event.session_id === "string" &&
        event.session_id
      ) {
        if (anchor.sessionId && anchor.sessionId !== event.session_id) {
          delete anchor.assistantUuid;
          const runUser = claudeRunUserUuid.get(key);
          if (runUser) {
            anchor.userUuid = runUser.uuid;
            anchor.turnId = runUser.uuid;
          } else {
            delete anchor.userUuid;
            delete anchor.turnId;
          }
          anchor.threadStart = true;
        }
        anchor.sessionId = event.session_id;
        for (const existing of anchors) {
          if (
            existing.kind === "user" &&
            existing.runId === raw.run_id &&
            existing.generation === raw.generation &&
            !existing.sessionId
          ) {
            existing.sessionId = event.session_id;
          }
        }
        observed = true;
      }
      const message = asRecord(event.message);
      const toolReply =
        Array.isArray(message.content) &&
        message.content.some((block) => asRecord(block).type === "tool_result");
      if (
        (event.type === "user" || event.type === "assistant") &&
        !toolReply &&
        typeof event.uuid === "string" &&
        event.uuid &&
        !event.parent_tool_use_id
      ) {
        if (event.type === "user") {
          anchor.userUuid = event.uuid;
          anchor.turnId = event.uuid;
          anchor.threadStart = !anchor.assistantUuid;
          if (raw.direction === "outbound") {
            claudeRunUserUuid.set(key, { uuid: event.uuid, seq: raw.seq });
            upsert({ ...anchor, kind: "user", seq: raw.seq });
          }
          observed = true;
        } else if (raw.direction === "inbound") {
          anchor.assistantUuid = event.uuid;
          anchor.threadStart = false;
          anchor.seq = raw.seq;
          upsert({ ...anchor, kind: "assistant", seq: raw.seq });
          observed = true;
        }
      }
    } else {
      const params = asRecord(event.params);
      const result = asRecord(event.result);
      const thread = Object.keys(asRecord(params.thread)).length ? asRecord(params.thread) : asRecord(result.thread);
      const turn = Object.keys(asRecord(params.turn)).length ? asRecord(params.turn) : asRecord(result.turn);
      let tracking = codexTrackers.get(key);
      if (!tracking || fresh) {
        const priorCompleted = fresh
          ? undefined
          : [...codexTrackers.values()]
              .reverse()
              .find((v) => v.rootThreadId === previous?.sessionId)?.completedTurnId;
        tracking = {
          rootThreadId: previous?.sessionId,
          completedTurnId: priorCompleted,
          agentMessageSeqs: new Set(),
          lastSeq: raw.seq,
          pendingThreads: new Map(),
          children: new Set(),
        };
        codexTrackers.set(key, tracking);
      }
      if (raw.direction === "outbound" && event.method === "turn/start") {
        tracking.lastSeq = raw.seq;
        upsert({
          kind: "user",
          runId: raw.run_id,
          seq: raw.seq,
          generation: raw.generation,
          engine: raw.engine,
          sessionId: tracking.rootThreadId,
          threadStart: !tracking.completedTurnId,
          ...(tracking.completedTurnId ? { turnId: tracking.completedTurnId } : {}),
        });
      }
      const rpcId = event.id;
      if (raw.direction === "outbound" && (typeof rpcId === "string" || typeof rpcId === "number")) {
        tracking.pendingThreads.delete(rpcId);
        if (event.method === "thread/start" || event.method === "thread/resume") {
          tracking.pendingThreads.set(rpcId, String(event.method));
        }
        continue;
      }
      let rootResponse = false;
      if (raw.direction === "inbound" && event.method === undefined && (typeof rpcId === "string" || typeof rpcId === "number")) {
        rootResponse = tracking.pendingThreads.has(rpcId);
        tracking.pendingThreads.delete(rpcId);
      }
      if (raw.direction !== "inbound") continue;
      const source = asRecord(thread.source);
      const child =
        Object.prototype.hasOwnProperty.call(source, "subAgent") ||
        Object.prototype.hasOwnProperty.call(source, "sub_agent") ||
        (typeof thread.source === "string" && /sub.?agent/i.test(thread.source));
      const sessionId =
        typeof params.threadId === "string"
          ? params.threadId
          : typeof thread.id === "string"
            ? thread.id
            : undefined;
      if (sessionId && child) tracking.children.add(sessionId);
      if (sessionId && !child && (rootResponse || (!tracking.rootThreadId && event.method === "thread/started"))) {
        tracking.rootThreadId = sessionId;
        tracking.lastSeq = raw.seq;
        if (anchor.sessionId !== sessionId) {
          delete anchor.turnId;
          anchor.threadStart = true;
        }
        anchor.sessionId = sessionId;
        observed = true;
      }
      if (!sessionId || sessionId !== tracking.rootThreadId || tracking.children.has(sessionId)) continue;
      const item = asRecord(params.item);
      const isAgentMessage =
        event.method === "item/agentMessage/delta" ||
        ((event.method === "item/started" || event.method === "item/completed") &&
          item.type === "agentMessage");
      if (isAgentMessage) {
        tracking.lastAgentMessageSeq = raw.seq;
        tracking.agentMessageSeqs.add(raw.seq);
        tracking.lastSeq = raw.seq;
        if (typeof params.turnId === "string" && params.turnId && !anchor.turnId) {
          anchor.turnId = params.turnId;
          anchor.threadStart = false;
        }
        anchors = anchors.filter(
          (a) =>
            !(
              a.generation === raw.generation &&
              a.runId === raw.run_id &&
              a.kind === "assistant" &&
              !tracking!.agentMessageSeqs.has(a.seq)
            ),
        );
        anchor.seq = raw.seq;
        observed = true;
        upsert({ ...anchor, kind: "assistant", seq: raw.seq });
      } else if (typeof turn.id === "string" && turn.id && (event.method === "turn/started" || event.method === "turn/completed")) {
        tracking.lastSeq = raw.seq;
        anchor.turnId = turn.id;
        anchor.threadStart = false;
        if (event.method === "turn/completed") tracking.completedTurnId = turn.id;
        anchor.seq = tracking.lastAgentMessageSeq ?? raw.seq;
        observed = true;
        upsert({ ...anchor, kind: "assistant", seq: anchor.seq });
      } else if (event.method === "thread/started" && !anchor.turnId) {
        tracking.lastSeq = raw.seq;
        anchor.threadStart = true;
        observed = true;
        if (tracking.lastAgentMessageSeq === undefined) {
          upsert({ ...anchor, kind: "assistant", seq: raw.seq });
        }
      }
    }

    if (observed) {
      runAnchors.set(key, anchor);
    }
  }

  return { revision: page.revision, anchors };
}

function serializeChatCommandAnchor(anchor: TeamChatForkAnchor): Record<string, unknown> {
  return {
    kind: anchor.kind,
    session_id: anchor.sessionId,
    user_uuid: anchor.userUuid,
    assistant_uuid: anchor.assistantUuid,
    turn_id: anchor.turnId,
    thread_start: anchor.threadStart,
    seq: anchor.seq,
    run_id: anchor.runId,
  };
}

/** Builds exact `POST /team/v1/chats/:id/commands` fork payload matching `TeamConversationActions.tsx:28-32`. */
export function buildChatForkCommandBody(
  revision: number,
  anchor: TeamChatForkAnchor,
): Record<string, unknown> {
  return {
    expected_revision: revision,
    type: "fork",
    anchor: serializeChatCommandAnchor(anchor),
  };
}

/** Builds exact `POST /team/v1/chats/:id/commands` edit_resend payload (rolls back `before` & resends server-side). */
export function buildChatEditResendCommandBody(
  revision: number,
  anchor: TeamChatForkAnchor,
  text: string,
): Record<string, unknown> {
  return {
    expected_revision: revision,
    type: "edit_resend",
    anchor: serializeChatCommandAnchor(anchor),
    text,
  };
}

/** Builds exact `POST /team/v1/chats/:id/commands` rollback payload. */
export function buildChatRollbackCommandBody(
  revision: number,
  anchor: TeamChatForkAnchor,
): Record<string, unknown> {
  return {
    expected_revision: revision,
    type: "rollback",
    anchor: serializeChatCommandAnchor(anchor),
  };
}

export async function submitChatCommand(
  creds: AwbSessionCredentials,
  chatId: string,
  body: Record<string, unknown>,
  refreshToken?: RefreshTokenFn,
): Promise<ConversationCommandResult> {
  const requestId =
    typeof body.request_id === "string" && body.request_id
      ? body.request_id
      : `cmd-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  return teamRequest<ConversationCommandResult>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/commands`,
    { ...body, request_id: requestId },
    refreshToken,
  );
}

export async function pollChatCommand(
  creds: AwbSessionCredentials,
  chatId: string,
  commandId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ConversationCommandResult> {
  return teamRequest<ConversationCommandResult>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/commands/${encodeURIComponent(commandId)}`,
    undefined,
    refreshToken,
  );
}

export async function regenerateChatQuickActions(
  creds: AwbSessionCredentials,
  chatId: string,
  messageId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ message_id: string }> {
  return teamRequest<{ message_id: string }>(
    creds,
    "POST",
    `/team/v1/chats/${encodeURIComponent(chatId)}/quick-actions/regenerate`,
    { message_id: messageId },
    refreshToken,
  );
}

export async function fetchChatInteractions(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ interactions: ChatInteractionItem[]; generation: string; revision: number }> {
  const res = await teamRequest<{ interactions?: ChatInteractionItem[]; generation?: string; revision?: number }>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/interactions`,
    undefined,
    refreshToken,
  );
  return {
    interactions: Array.isArray(res?.interactions) ? res.interactions : [],
    generation: String(res?.generation ?? ""),
    revision: Number(res?.revision ?? 0),
  };
}

export async function fetchChatDraftRestores(
  creds: AwbSessionCredentials,
  chatId: string,
  refreshToken?: RefreshTokenFn,
): Promise<ChatDraftRestoreItem[]> {
  const res = await teamRequest<{ restores?: ChatDraftRestoreItem[] }>(
    creds,
    "GET",
    `/team/v1/chats/${encodeURIComponent(chatId)}/draft-restores`,
    undefined,
    refreshToken,
  );
  return Array.isArray(res?.restores) ? res.restores : [];
}

export async function deleteChatDraftRestore(
  creds: AwbSessionCredentials,
  chatId: string,
  restoreId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/chats/${encodeURIComponent(chatId)}/draft-restores/${encodeURIComponent(restoreId)}`,
    undefined,
    refreshToken,
  );
}

/** Every chat of the user in the space; the answer names those that had something unread. */
export async function markAllChatsRead(creds: AwbSessionCredentials, spaceId: string, refreshToken?: RefreshTokenFn): Promise<string[]> {
  const marked = await teamRequest<{ chat_ids?: string[] } | null>(creds, "POST", `/team/v1/spaces/${encodeURIComponent(spaceId)}/chats/read-all`, {}, refreshToken);
  return marked?.chat_ids ?? [];
}
