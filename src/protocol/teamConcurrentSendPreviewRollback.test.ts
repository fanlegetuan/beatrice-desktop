/**
 * INPUT:  Production `teamStore` concurrent send/refresh/rollback actions and
 *         `fixtures/batch9TeamPreviewHarness.tsx` (real `ChatThreadListPane` + 3 chat windows).
 * OUTPUT: Phase 2 Batch 9 §1 (Matrix Rows 1–6) tests covering all concurrent send preview
 *         ownership permutations, duplicate text, mid-flight server reply, 3rd pending send,
 *         floating-first, empty-chat rollback, draft restore, and retry.
 * POS:    Permanent Batch 9 Team concurrent preview test suite (`src/protocol/`).
 */
import { describe, expect, open, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/app/coreSignals";
import {
  activeChatId,
  chatMessagesById,
  loadRealTeamDomain,
  refreshActiveChatMessages,
  resetTeamDomainState,
  sendChatMessageAction,
  teamChats,
} from "../state/teamStore";
import type { AwbSessionCredentials, TeamChatMessage, TeamChatSession } from "../transport/types";
import { formatChatListTime } from "../features/team/employeesChatModel";

const INITIAL_TIME = "2025-01-01T01:02:00.000Z";
const CHAT_ID = "chat-b9-matrix";
const SPACE_ID = "space-b9-matrix";

function makeCreds(userId = "u-b9"): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.b9.test",
    nodeId: "node-b9",
    nodeUrl: "https://node.b9.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 60_000,
    userId,
    username: userId,
    displayName: userId,
  };
}

function makeMessage(
  id: string,
  content: string,
  createdAt: string,
  role: "user" | "assistant" = "assistant",
): TeamChatMessage {
  return {
    id,
    chat_id: CHAT_ID,
    role,
    author_name: role === "assistant" ? "Amadeus" : "Tester",
    content,
    created_at: createdAt,
  };
}

function makeChat(
  lastMessage: TeamChatSession["last_message"],
  updatedAt = INITIAL_TIME,
): TeamChatSession {
  return {
    id: CHAT_ID,
    employee_id: "emp-1",
    employee_name: "Amadeus",
    title: "Concurrent Preview Test",
    project_id: null,
    issue_id: null,
    status: "active",
    archived: false,
    pinned: false,
    pinned_at: null,
    unread_count: 0,
    has_unread: false,
    last_message: lastMessage,
    created_at: INITIAL_TIME,
    updated_at: updatedAt,
  };
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(fn: () => T | Promise<T>, pred: (v: T) => boolean, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last = await fn();
  while (!pred(last) && Date.now() < deadline) {
    await sleep(15);
    last = await fn();
  }
  return last;
}

interface PreviewProbe {
  b9PreviewProbe: true;
  posts: Array<{ idx: number; content: string }>;
  preview: string | null;
  previewRole: string | null;
  updatedAt: string | null;
  body: string[];
}

function readPreviewProbe(app: Awaited<ReturnType<typeof open>>): PreviewProbe {
  for (const t of app.texts()) {
    if (t.startsWith('{"b9PreviewProbe":true')) {
      return JSON.parse(t) as PreviewProbe;
    }
  }
  throw new Error("b9-preview-probe not found");
}

describe("Batch 9 §1 — Team concurrent send preview ownership (Row 5)", () => {
  test("A succeeds then B fails (both refresh-before-B-fail and B-fail-before-refresh) restores A", async () => {
    const origFetch = globalThis.fetch;
    try {
      for (const order of ["refresh-before-b-fail", "b-fail-before-refresh"] as const) {
        resetTeamDomainState();
        bumpAuthEpoch();
        const confirmed = makeMessage("m-0", "confirmed", INITIAL_TIME, "assistant");
        teamChats.set([
          makeChat({ role: "assistant", content: "confirmed", failure_reason: null, created_at: INITIAL_TIME }),
        ]);
        activeChatId.set(CHAT_ID);
        chatMessagesById.set({ [CHAT_ID]: [confirmed] });

        const aServerTime = "2026-06-01T10:00:00.000Z";
        const postResolvers: Array<(res: Response) => void> = [];
        let refreshResolver: ((res: Response) => void) | null = null;

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const method = (init?.method ?? "GET").toUpperCase();
          if (method === "POST" && url.includes(`/chats/${CHAT_ID}/messages`)) {
            return await new Promise<Response>((r) => postResolvers.push(r));
          }
          if (method === "GET" && url.includes(`/chats/${CHAT_ID}/messages`)) {
            if (order === "b-fail-before-refresh") {
              return await new Promise<Response>((r) => {
                refreshResolver = r;
              });
            }
            return jsonResp({
              messages: [confirmed, makeMessage("srv-a", "msg-A", aServerTime, "user")],
              has_more: false,
              next_cursor: null,
            });
          }
          return jsonResp({});
        }) as typeof fetch;

        const creds = makeCreds();
        const refreshToken = async () => creds;
        const pA = sendChatMessageAction({
          creds,
          mode: "real",
          chatId: CHAT_ID,
          content: "msg-A",
          refreshToken,
          spaceId: SPACE_ID,
          windowId: "page",
        });
        await sleep(5);
        const pB = sendChatMessageAction({
          creds,
          mode: "real",
          chatId: CHAT_ID,
          content: "msg-B",
          refreshToken,
          spaceId: SPACE_ID,
          windowId: "floating",
        });
        await waitFor(() => postResolvers.length, (n) => n === 2);
        expect(teamChats()[0]?.last_message?.content).toBe("msg-B");

        // A succeeds (200 OK)
        postResolvers[0](jsonResp({ run_id: "r-a" }, 200));

        if (order === "refresh-before-b-fail") {
          await pA;
          // While B is still in flight, preview stays on B
          expect(teamChats()[0]?.last_message?.content).toBe("msg-B");
          // Now B fails (500)
          postResolvers[1](jsonResp({ error: "fail-b" }, 500));
          await expect(pB).rejects.toThrow();
        } else {
          // Wait until A's refresh GET is in flight, then fail B BEFORE refresh completes
          await waitFor(() => Boolean(refreshResolver), Boolean);
          postResolvers[1](jsonResp({ error: "fail-b" }, 500));
          await expect(pB).rejects.toThrow();
          // Preview already falls back to provisional A (NOT stale "confirmed")
          expect(teamChats()[0]?.last_message?.content).toBe("msg-A");
          // Now complete A's refresh GET with authoritative server timestamp
          refreshResolver!(
            jsonResp({
              messages: [confirmed, makeMessage("srv-a", "msg-A", aServerTime, "user")],
              has_more: false,
              next_cursor: null,
            }),
          );
          await pA;
        }

        expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "msg-A"]);
        expect(teamChats()[0]?.last_message?.content).toBe("msg-A");
        expect(teamChats()[0]?.updated_at).toBe(aServerTime);
      }
    } finally {
      globalThis.fetch = origFetch;
      resetTeamDomainState();
    }
  });

  test("A fails then B succeeds keeps B preview and authoritative server timestamp", async () => {
    const origFetch = globalThis.fetch;
    try {
      resetTeamDomainState();
      bumpAuthEpoch();
      const confirmed = makeMessage("m-0", "confirmed", INITIAL_TIME, "assistant");
      teamChats.set([
        makeChat({ role: "assistant", content: "confirmed", failure_reason: null, created_at: INITIAL_TIME }),
      ]);
      chatMessagesById.set({ [CHAT_ID]: [confirmed] });

      const bServerTime = "2026-06-01T10:05:00.000Z";
      const postResolvers: Array<(res: Response) => void> = [];
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "POST") return await new Promise<Response>((r) => postResolvers.push(r));
        if (method === "GET") {
          return jsonResp({
            messages: [confirmed, makeMessage("srv-b", "msg-B", bServerTime, "user")],
            has_more: false,
            next_cursor: null,
          });
        }
        return jsonResp({});
      }) as typeof fetch;

      const creds = makeCreds();
      const refreshToken = async () => creds;
      const pA = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "msg-A", refreshToken, spaceId: SPACE_ID, windowId: "page" });
      await sleep(5);
      const pB = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "msg-B", refreshToken, spaceId: SPACE_ID, windowId: "floating" });
      await waitFor(() => postResolvers.length, (n) => n === 2);

      postResolvers[0](jsonResp({ error: "fail-a" }, 500));
      await expect(pA).rejects.toThrow();
      expect(teamChats()[0]?.last_message?.content).toBe("msg-B");
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "msg-B"]);

      postResolvers[1](jsonResp({ run_id: "r-b" }, 200));
      await pB;
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "msg-B"]);
      expect(teamChats()[0]?.last_message?.content).toBe("msg-B");
      expect(teamChats()[0]?.updated_at).toBe(bServerTime);
    } finally {
      globalThis.fetch = origFetch;
      resetTeamDomainState();
    }
  });

  test("duplicate content ('same' x2) resolves strictly by send ownership across all fail/success orders", async () => {
    const origFetch = globalThis.fetch;
    try {
      for (const mode of ["a-fail-b-fail", "b-fail-a-fail", "a-ok-b-fail"] as const) {
        resetTeamDomainState();
        bumpAuthEpoch();
        const confirmed = makeMessage("m-0", "confirmed", INITIAL_TIME, "assistant");
        teamChats.set([
          makeChat({ role: "assistant", content: "confirmed", failure_reason: null, created_at: INITIAL_TIME }),
        ]);
        chatMessagesById.set({ [CHAT_ID]: [confirmed] });

        const dupServerTime = "2026-06-01T11:00:00.000Z";
        const postResolvers: Array<(res: Response) => void> = [];
        globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
          const method = (init?.method ?? "GET").toUpperCase();
          if (method === "POST") return await new Promise<Response>((r) => postResolvers.push(r));
          return jsonResp({
            messages: [confirmed, makeMessage("srv-dup-a", "same", dupServerTime, "user")],
            has_more: false,
            next_cursor: null,
          });
        }) as typeof fetch;

        const creds = makeCreds();
        const refreshToken = async () => creds;
        // Fire both synchronously without sleeping so timestamps can even tie on the same millisecond!
        const pA = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "same", refreshToken, spaceId: SPACE_ID, windowId: "page" });
        const pB = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "same", refreshToken, spaceId: SPACE_ID, windowId: "floating" });
        await waitFor(() => postResolvers.length, (n) => n === 2);

        if (mode === "a-fail-b-fail") {
          postResolvers[0](jsonResp({ error: "500" }, 500));
          await expect(pA).rejects.toThrow();
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "same"]);
          expect(teamChats()[0]?.last_message?.content).toBe("same");

          postResolvers[1](jsonResp({ error: "500" }, 500));
          await expect(pB).rejects.toThrow();
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed"]);
          expect(teamChats()[0]?.last_message?.content).toBe("confirmed");
          expect(teamChats()[0]?.updated_at).toBe(INITIAL_TIME);
        } else if (mode === "b-fail-a-fail") {
          postResolvers[1](jsonResp({ error: "500" }, 500));
          await expect(pB).rejects.toThrow();
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "same"]);
          expect(teamChats()[0]?.last_message?.content).toBe("same");

          postResolvers[0](jsonResp({ error: "500" }, 500));
          await expect(pA).rejects.toThrow();
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed"]);
          expect(teamChats()[0]?.last_message?.content).toBe("confirmed");
          expect(teamChats()[0]?.updated_at).toBe(INITIAL_TIME);
        } else {
          postResolvers[0](jsonResp({ run_id: "r-dup-a" }, 200));
          await pA;
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "same", "same"]);
          postResolvers[1](jsonResp({ error: "500" }, 500));
          await expect(pB).rejects.toThrow();
          expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "same"]);
          expect(teamChats()[0]?.last_message?.content).toBe("same");
          expect(teamChats()[0]?.updated_at).toBe(dupServerTime);
        }
      }
    } finally {
      globalThis.fetch = origFetch;
      resetTeamDomainState();
    }
  });

  test("newer server reply inserted mid-flight is preserved across pending sends & rollbacks", async () => {
    const origFetch = globalThis.fetch;
    try {
      resetTeamDomainState();
      bumpAuthEpoch();
      const confirmed = makeMessage("m-0", "confirmed", INITIAL_TIME, "assistant");
      const replyTime = "2026-06-01T12:00:00.000Z";
      const serverReply = makeMessage("m-reply", "server-reply-midflight", replyTime, "assistant");

      teamChats.set([
        makeChat({ role: "assistant", content: "confirmed", failure_reason: null, created_at: INITIAL_TIME }),
      ]);
      chatMessagesById.set({ [CHAT_ID]: [confirmed] });

      const postResolvers: Array<(res: Response) => void> = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "POST") return await new Promise<Response>((r) => postResolvers.push(r));
        if (method === "GET" && url.includes(`/chats/${CHAT_ID}/messages`)) {
          return jsonResp({ messages: [confirmed, serverReply], has_more: false, next_cursor: null });
        }
        if (method === "GET" && url.includes(`/spaces/${SPACE_ID}/chats`)) {
          return jsonResp({
            chats: [
              makeChat(
                { role: "assistant", content: "server-reply-midflight", failure_reason: null, created_at: replyTime },
                replyTime,
              ),
            ],
          });
        }
        return jsonResp({ items: [], issues: [], goals: [], projects: [], autopilots: [], employees: [], squads: [], skills: [], pins: [], runs: [] });
      }) as typeof fetch;

      const creds = makeCreds();
      const refreshToken = async () => creds;
      const pA = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "unsent-A", refreshToken, spaceId: SPACE_ID, windowId: "page" });
      await sleep(5);
      const pB = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "unsent-B", refreshToken, spaceId: SPACE_ID, windowId: "floating" });
      await waitFor(() => postResolvers.length, (n) => n === 2);

      // Server reply arrives via message refresh while A and B are both still pending
      await refreshActiveChatMessages(creds, CHAT_ID, refreshToken, { expectedSpaceId: SPACE_ID });
      expect(teamChats()[0]?.last_message?.content).toBe("server-reply-midflight");
      expect(teamChats()[0]?.updated_at).toBe(replyTime);

      // Same-space domain refresh also preserves the newer server reply
      await loadRealTeamDomain(creds, SPACE_ID, refreshToken);
      expect(teamChats()[0]?.last_message?.content).toBe("server-reply-midflight");

      // Both A and B fail — newer server reply MUST stay intact
      postResolvers[0](jsonResp({ error: "500" }, 500));
      await expect(pA).rejects.toThrow();
      expect(teamChats()[0]?.last_message?.content).toBe("server-reply-midflight");

      postResolvers[1](jsonResp({ error: "500" }, 500));
      await expect(pB).rejects.toThrow();
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "server-reply-midflight"]);
      expect(teamChats()[0]?.last_message?.content).toBe("server-reply-midflight");
      expect(teamChats()[0]?.updated_at).toBe(replyTime);
    } finally {
      globalThis.fetch = origFetch;
      resetTeamDomainState();
    }
  });

  test("3rd pending send C, floating-first launch order, and empty-chat null preview rollback", async () => {
    const origFetch = globalThis.fetch;
    try {
      // Part 1: Floating first (F1) -> Page second (P2) -> Dock third (D3), failing P2 -> D3 -> F1
      resetTeamDomainState();
      bumpAuthEpoch();
      const confirmed = makeMessage("m-0", "confirmed", INITIAL_TIME, "assistant");
      teamChats.set([
        makeChat({ role: "assistant", content: "confirmed", failure_reason: null, created_at: INITIAL_TIME }),
      ]);
      chatMessagesById.set({ [CHAT_ID]: [confirmed] });

      const postResolvers: Array<(res: Response) => void> = [];
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "POST") return await new Promise<Response>((r) => postResolvers.push(r));
        return jsonResp({ messages: [confirmed], has_more: false, next_cursor: null });
      }) as typeof fetch;

      const creds = makeCreds();
      const refreshToken = async () => creds;
      const pF1 = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "floating-1", refreshToken, spaceId: SPACE_ID, windowId: "floating" });
      await sleep(5);
      const pP2 = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "page-2", refreshToken, spaceId: SPACE_ID, windowId: "page" });
      await sleep(5);
      const pD3 = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "dock-3", refreshToken, spaceId: SPACE_ID, windowId: "dock" });
      await waitFor(() => postResolvers.length, (n) => n === 3);
      expect(teamChats()[0]?.last_message?.content).toBe("dock-3");

      // Middle P2 fails -> preview stays on latest valid pending D3
      postResolvers[1](jsonResp({ error: "500" }, 500));
      await expect(pP2).rejects.toThrow();
      expect(teamChats()[0]?.last_message?.content).toBe("dock-3");
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "floating-1", "dock-3"]);

      // Latest D3 fails -> preview falls back to remaining pending F1 (NOT failed P2, NOT confirmed)
      postResolvers[2](jsonResp({ error: "500" }, 500));
      await expect(pD3).rejects.toThrow();
      expect(teamChats()[0]?.last_message?.content).toBe("floating-1");
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed", "floating-1"]);

      // First F1 fails -> restores confirmed & original updated_at
      postResolvers[0](jsonResp({ error: "500" }, 500));
      await expect(pF1).rejects.toThrow();
      expect(chatMessagesById()[CHAT_ID]?.map((m) => m.content)).toEqual(["confirmed"]);
      expect(teamChats()[0]?.last_message?.content).toBe("confirmed");
      expect(teamChats()[0]?.updated_at).toBe(INITIAL_TIME);

      // Part 2: Empty initial chat (last_message: null) -> A fails, B fails -> restores null + original time
      resetTeamDomainState();
      bumpAuthEpoch();
      teamChats.set([makeChat(null, INITIAL_TIME)]);
      chatMessagesById.set({ [CHAT_ID]: [] });
      postResolvers.length = 0;

      const pE1 = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "empty-a", refreshToken, spaceId: SPACE_ID, windowId: "floating" });
      await sleep(5);
      const pE2 = sendChatMessageAction({ creds, mode: "real", chatId: CHAT_ID, content: "empty-b", refreshToken, spaceId: SPACE_ID, windowId: "page" });
      await waitFor(() => postResolvers.length, (n) => n === 2);

      postResolvers[0](jsonResp({ error: "500" }, 500));
      await expect(pE1).rejects.toThrow();
      expect(teamChats()[0]?.last_message?.content).toBe("empty-b");

      postResolvers[1](jsonResp({ error: "500" }, 500));
      await expect(pE2).rejects.toThrow();
      expect(chatMessagesById()[CHAT_ID]).toEqual([]);
      expect(teamChats()[0]?.last_message).toBeNull();
      expect(teamChats()[0]?.updated_at).toBe(INITIAL_TIME);
    } finally {
      globalThis.fetch = origFetch;
      resetTeamDomainState();
    }
  });
});

describe("Batch 9 §1 — Real rendered ChatThreadListPane + Multi-Window UI test (Row 6)", () => {
  test("bidirectional send (Floating -> Page -> Dock), fail rollback, draft restore, and retry in real components", async () => {
    await using app = await open("./fixtures/batch9TeamPreviewHarness.tsx", {
      platform: "linux",
      width: 1720,
      height: 860,
      colorScheme: "dark",
    });

    const CHAT_ID_UI = "chat-b9-1";
    const expectedBaselineTime = formatChatListTime(INITIAL_TIME, "zh-CN");
    const previewSel = `id:team-chat-list-preview-${CHAT_ID_UI}`;
    const timeSel = `id:team-chat-list-time-${CHAT_ID_UI}`;

    await app.waitFor(previewSel);
    expect(app.accessibility(previewSel)?.name ?? "").toContain("confirmed-baseline");
    expect(app.accessibility(timeSel)?.name ?? "").toBe(expectedBaselineTime);

    // 1) Floating sends first ("floating-first-msg")
    await app.type("id:team-floating-chat-panel-input", "floating-first-msg");
    await app.press("id:team-floating-chat-panel-send-btn");
    await app.waitUntil(() => readPreviewProbe(app).posts.length === 1);
    expect(app.accessibility(previewSel)?.name ?? "").toContain("floating-first-msg");

    // 2) Page sends second ("page-second-msg")
    await app.type("id:team-chat-input", "page-second-msg");
    await app.press("id:team-chat-send-btn");
    await app.waitUntil(() => readPreviewProbe(app).posts.length === 2);
    expect(app.accessibility(previewSel)?.name ?? "").toContain("page-second-msg");

    // 3) Dock sends third ("dock-third-msg")
    await app.type("id:team-docked-chat-panel-input", "dock-third-msg");
    await app.press("id:team-docked-chat-panel-send-btn");
    await app.waitUntil(() => readPreviewProbe(app).posts.length === 3);
    expect(app.accessibility(previewSel)?.name ?? "").toContain("dock-third-msg");

    // Fail Floating (idx 0) first -> Floating draft restored; list stays on dock-third-msg
    await app.host.send("resolvePost", { idx: 0, status: 500 });
    await app.waitUntil(() => app.value("id:team-floating-chat-panel-input") === "floating-first-msg");
    expect(app.accessibility(previewSel)?.name ?? "").toContain("dock-third-msg");

    // Fail Dock (idx 2) second -> Dock draft restored; list falls back to still-pending page-second-msg
    await app.host.send("resolvePost", { idx: 2, status: 500 });
    await app.waitUntil(() => app.value("id:team-docked-chat-panel-input") === "dock-third-msg");
    expect(app.accessibility(previewSel)?.name ?? "").toContain("page-second-msg");

    // Fail Page (idx 1) third -> Page draft restored; list preview + time + body ALL revert to confirmed-baseline
    await app.host.send("resolvePost", { idx: 1, status: 500 });
    await app.waitUntil(() => app.value("id:team-chat-input") === "page-second-msg");
    await app.waitUntil(() => (app.accessibility(previewSel)?.name ?? "").includes("confirmed-baseline"));
    expect(app.accessibility(timeSel)?.name ?? "").toBe(expectedBaselineTime);
    const afterAllFail = readPreviewProbe(app);
    expect(afterAllFail.body).toEqual(["confirmed-baseline"]);
    expect(afterAllFail.preview).toBe("confirmed-baseline");
    expect(afterAllFail.updatedAt).toBe(INITIAL_TIME);

    // Retry directly from restored Page draft (without retyping!) -> resolves 200 with server timestamp + reply
    await app.press("id:team-chat-send-btn");
    await app.waitUntil(() => readPreviewProbe(app).posts.length === 4);
    const retryServerTime = "2026-06-15T09:30:00.000Z";
    await app.host.send("resolvePost", {
      idx: 3,
      status: 200,
      serverCreatedAt: retryServerTime,
      replyContent: "retry-reply-ok",
    });
    await app.waitUntil(() => (app.accessibility(previewSel)?.name ?? "").includes("retry-reply-ok"));
    const expectedReplyTime = formatChatListTime(new Date(Date.parse(retryServerTime) + 1000).toISOString(), "zh-CN");
    expect(app.accessibility(timeSel)?.name ?? "").toBe(expectedReplyTime);
    expect(app.value("id:team-chat-input")).toBe("");
    const finalState = readPreviewProbe(app);
    expect(finalState.body).toEqual(["confirmed-baseline", "page-second-msg", "retry-reply-ok"]);
    expect(finalState.preview).toBe("retry-reply-ok");
  }, 60_000);
});
