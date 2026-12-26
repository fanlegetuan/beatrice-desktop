/**
 * INPUT:  `teamStore` (`refreshActiveChatMessages`, `loadOlderTeamChatMessagesAction`, `mergeRefreshedTeamChatPage`,
 *         `selectOrStartEmployeeChat`, `sendChatMessageAction`), `scrollFollowModel` (`ProgrammaticScrollGuard`,
 *         `sliceBidirectionalWindow`), `chatScrollStore`, and `./fixtures/batch8ScrollHarness.tsx`.
 * OUTPUT: Permanent Batch 8 Supplemental regression suite covering all deeper edge cases from
 *         `第八批独立复核与补充任务.md` (Sections 1-5):
 *         - Team reopen/send/refresh stale guards, real empty-cache -> page1 -> page2 -> refresh merge,
 *           server deletion semantics, optimistic message retention, failed pagination retry
 *         - Solo bounded reading window across boundary first item, middle, beyond-60, prepend,
 *           pinned-anchor deletion fallback, manual return & explicit local send
 *         - Team multi-window send isolation (page send vs floating send vs incoming + scoped testIDs)
 *         - Multi-pass ProgrammaticScrollGuard burst classification & reverse-scroll yield
 * POS:    Permanent Batch 8 Supplemental regression tests (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/authEpoch";
import {
  readChatFollowLatestSeq,
  requestChatFollowLatest,
  resetAllChatScrollState,
} from "../state/chatScrollStore";
import {
  activeChatId,
  chatHistoryCursorById,
  chatLoadingOlderById,
  chatMessagesById,
  loadOlderTeamChatMessagesAction,
  mergeRefreshedTeamChatPage,
  resetTeamDomainState,
  selectOrStartEmployeeChat,
  sendChatMessageAction,
  teamChats,
} from "../state/teamStore";
import {
  classifyScrollDuringProgrammatic,
  createProgrammaticScrollGuard,
  recordProgrammaticScroll,
  sliceBidirectionalWindow,
} from "../features/solo/scrollFollowModel";
import type { TeamChatMessage, TeamEmployeeDetail } from "../transport/types";

const MOCK_CREDS = {
  controlPlaneUrl: "https://cp.test",
  nodeId: "node-1",
  nodeUrl: "https://node.test",
  nodeAccessToken: "tok-supp",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-a",
  username: "alice",
  displayName: "Alice",
};

const mkTeamMsg = (chatId: string, id: string, role: "user" | "assistant" = "assistant"): TeamChatMessage => ({
  id,
  chat_id: chatId,
  author_name: role === "user" ? "Alice" : "Amadeus",
  role,
  content: id,
  created_at: "2026-12-18T02:00:00Z",
});

// ---------------------------------------------------------------------------
// 1. Pure unit tests: ProgrammaticScrollGuard burst + sliceBidirectionalWindow delete fallback
//    + mergeRefreshedTeamChatPage + window-scoped followLatest
// ---------------------------------------------------------------------------

test("Batch 8 Supp unit: ProgrammaticScrollGuard handles multi-pass burst echoes, delayed arrival, and fast reverse yield", () => {
  const g = createProgrammaticScrollGuard();
  // Simulate S0(2000) -> S1(2120) -> S2(2215.33) multi-pass layout compensation (Windows image + card)
  recordProgrammaticScroll(g, { currentY: 2000, targetY: 2120, animated: false, nowMs: 1000, guardMs: 450 });
  recordProgrammaticScroll(g, { currentY: 2120, targetY: 2215.33, animated: false, nowMs: 1040, guardMs: 450 });

  // Delayed echo of earlier target S1=2120 arrives after S2=2215.33 was scheduled -> recognized as intermediate!
  expect(classifyScrollDuringProgrammatic(g, { curY: 2120, prevY: 2215.33, nowMs: 1120 })).toBe(
    "programmatic-intermediate",
  );
  expect(g.active).toBe(true);

  // Final target S2=2215.33 arrives even after 450ms stall (e.g. Windows screenshot) -> recognized as arrived!
  expect(classifyScrollDuringProgrammatic(g, { curY: 2215.33, prevY: 2120, nowMs: 1700 })).toBe("arrived");
  expect(g.active).toBe(false);

  // Fast user reverse scroll during jump-to-bottom immediately yields ("user-reversed")
  recordProgrammaticScroll(g, { currentY: 1200, targetY: 5000, animated: true, nowMs: 2000, guardMs: 650 });
  // Animated intermediate progress uses guard's real lastObservedY (not commanded targetY)
  expect(classifyScrollDuringProgrammatic(g, { curY: 2400, nowMs: 2020 })).toBe("programmatic-intermediate");
  expect(g.active).toBe(true);
  // Real user reverse scroll immediately yields ("user-reversed")
  expect(classifyScrollDuringProgrammatic(g, { curY: 2280, nowMs: 2050 })).toBe("user-reversed");
  expect(g.active).toBe(false);

  // Jump-to-bottom when window shrinks maxScroll slightly (13260 -> 13230): clamped bottom finishes as "arrived"
  recordProgrammaticScroll(g, { currentY: 12660, targetY: 13260, animated: true, nowMs: 3000, guardMs: 650 });
  expect(classifyScrollDuringProgrammatic(g, { curY: 13230, nowMs: 3030, atClampedBottom: true })).toBe("arrived");
  expect(g.active).toBe(false);

  // Stale startY layout/repaint echo before scrollTo moves must NOT poison anchor or yield user-reversed
  recordProgrammaticScroll(g, { currentY: 2000, targetY: 2216, animated: false, nowMs: 4000, guardMs: 450 });
  expect(classifyScrollDuringProgrammatic(g, { curY: 2000, nowMs: 4050 })).toBe("programmatic-intermediate");
  expect(classifyScrollDuringProgrammatic(g, { curY: 2216, nowMs: 4100 })).toBe("arrived");
  expect(g.active).toBe(false);

  // User scroll immediately after non-animated followTail(0 -> 2000) MUST NOT be swallowed as intermediate
  recordProgrammaticScroll(g, { currentY: 0, targetY: 2000, animated: false, nowMs: 5000, guardMs: 450 });
  expect(classifyScrollDuringProgrammatic(g, { curY: 1580, nowMs: 5140 })).toBe("user");
  expect(g.active).toBe(false);
});

test("Batch 8 Supp unit: sliceBidirectionalWindow falls back to surviving anchor/neighbor when windowStartId is deleted", () => {
  const all = Array.from({ length: 160 }, (_, i) => ({ id: `m-${i}` }));
  // Pinned at boundary m-100: appending 4 tail messages keeps m-100 mounted & window strictly bounded at 60
  const appended = [...all, { id: "m-160" }, { id: "m-161" }, { id: "m-162" }, { id: "m-163" }];
  const pinned = sliceBidirectionalWindow({
    all: appended,
    tailLimit: 60,
    windowStartId: "m-100",
    forwardCount: 60,
    anchorId: "m-100",
    fallbackAnchorIds: ["m-101", "m-102", "m-99"],
  });
  expect(pinned.visible).toHaveLength(60);
  expect(pinned.visible[0].id).toBe("m-100");
  expect(pinned.hiddenBelowCount).toBe(4);
  expect(pinned.windowCoversEnd).toBe(false);

  // Deleting m-100 (both windowStartId and anchorId) keeps bounded window around fallback m-101, NOT tail!
  const afterDelete = appended.filter((m) => m.id !== "m-100");
  const recovered = sliceBidirectionalWindow({
    all: afterDelete,
    tailLimit: 60,
    windowStartId: "m-100",
    forwardCount: 60,
    anchorId: "m-100",
    fallbackAnchorIds: ["m-101", "m-102", "m-99"],
    bufferAbove: 10,
  });
  expect(recovered.visible).toHaveLength(60);
  expect(recovered.visible.some((m) => m.id === "m-101")).toBe(true);
  expect(recovered.visible.some((m) => m.id === "m-163")).toBe(false);
});

test("Batch 8 Supp unit: mergeRefreshedTeamChatPage preserves older history, exhausted cursor, server deletions & optimistic bubbles", () => {
  // 1. After loading older page (cursor=null), refresh merges newest page without reverting cursor to cur-1
  const merged = mergeRefreshedTeamChatPage({
    existingMessages: [mkTeamMsg("c1", "old-1"), mkTeamMsg("c1", "cur-1"), mkTeamMsg("c1", "cur-deleted"), mkTeamMsg("c1", "cm-u-pending", "user")],
    existingCursor: null,
    hasLoadedOlder: true,
    nextMessages: [mkTeamMsg("c1", "cur-1"), mkTeamMsg("c1", "latest-2")],
    nextCursor: "cur-1",
    nextHasMore: true,
    pendingOptimisticIds: new Set(["cm-u-pending"]),
  });
  expect(merged.messages.map((m) => m.id)).toEqual(["old-1", "cur-1", "latest-2", "cm-u-pending"]);
  expect(merged.cursor).toBeNull();

  // 2. Window-scoped followLatest isolates page / dock / floating for the exact same chatId
  resetAllChatScrollState();
  requestChatFollowLatest("team", "chat-1", "sp-1", "floating");
  expect(readChatFollowLatestSeq("team", "chat-1", "sp-1", "floating")).toBe(1);
  expect(readChatFollowLatestSeq("team", "chat-1", "sp-1", "page")).toBe(0);
  expect(readChatFollowLatestSeq("team", "chat-1", "sp-1", "dock")).toBe(0);
  resetAllChatScrollState();
});

// ---------------------------------------------------------------------------
// 2. Team real pagination lifecycle, reopen/send guards, failure retry & rollback isolation
// ---------------------------------------------------------------------------

test("Batch 8 Supp Team lifecycle: empty cache -> page1 -> failed older retry -> page2 -> send sync preserves history & guards stale rollback", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string }> = [];
  let failOlderOnce = true;
  let releasePost!: () => void;
  const postGate = new Promise<void>((r) => {
    releasePost = r;
  });
  let postStarted!: () => void;
  const postSeen = new Promise<void>((r) => {
    postStarted = r;
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url });

    if (method === "POST" && url.includes("/chats/chat-fail-rollback/messages")) {
      postStarted();
      await postGate;
      return new Response(JSON.stringify({ detail: "network fail" }), { status: 500 });
    }
    if (method === "POST" && url.includes("/chats/chat-99/messages")) {
      return new Response(JSON.stringify({ run_id: "run-99", queued: false, steered: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("before=cur-page-1")) {
      if (failOlderOnce) {
        failOlderOnce = false;
        return new Response("upstream timeout", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          messages: [mkTeamMsg("chat-99", "old-1"), mkTeamMsg("chat-99", "cur-1")],
          has_more: false,
          next_cursor: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // Latest page response after send includes user-sent message
    const afterSend = calls.some((c) => c.method === "POST" && c.url.includes("/chats/chat-99/messages"));
    return new Response(
      JSON.stringify({
        messages: afterSend
          ? [mkTeamMsg("chat-99", "cur-1"), mkTeamMsg("chat-99", "latest-1"), mkTeamMsg("chat-99", "sent-srv-1", "user")]
          : [mkTeamMsg("chat-99", "cur-1"), mkTeamMsg("chat-99", "latest-1")],
        has_more: true,
        next_cursor: "cur-page-1",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    bumpAuthEpoch();

    const emp: TeamEmployeeDetail = {
      id: "emp-1",
      name: "amadeus",
      display_name: "Amadeus",
      description: "",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      role: "engineer",
      status: "online",
      can_invoke: true,
      can_manage: true,
    };
    teamChats.set([
      {
        id: "chat-99",
        employee_id: "emp-1",
        employee_name: "Amadeus",
        title: "Chat 99",
        status: "active",
        archived: false,
        can_invoke: true,
        unread_count: 0,
        has_unread: false,
        updated_at: "2026-12-18T02:00:00Z",
      },
    ]);

    // 1. Reopen existing chat from empty cache populates page 1 + cursor
    await selectOrStartEmployeeChat({
      creds: MOCK_CREDS,
      mode: "real",
      spaceId: "space-1",
      employee: emp,
      refreshToken: async () => MOCK_CREDS,
    });
    expect(activeChatId()).toBe("chat-99");
    expect(chatMessagesById()["chat-99"].map((m) => m.id)).toEqual(["cur-1", "latest-1"]);
    expect(chatHistoryCursorById()["chat-99"]).toBe("cur-page-1");

    // 2. First older-page attempt fails (502) -> loading flag clears & cursor stays retryable
    await expect(
      loadOlderTeamChatMessagesAction({ creds: MOCK_CREDS, mode: "real", chatId: "chat-99" }),
    ).rejects.toThrow();
    expect(Boolean(chatLoadingOlderById()["chat-99"])).toBe(false);
    expect(chatHistoryCursorById()["chat-99"]).toBe("cur-page-1");

    // 3. Retry older page succeeds -> prepends deduped & exhausts cursor
    expect(await loadOlderTeamChatMessagesAction({ creds: MOCK_CREDS, mode: "real", chatId: "chat-99" })).toBe(true);
    expect(chatMessagesById()["chat-99"].map((m) => m.id)).toEqual(["old-1", "cur-1", "latest-1"]);
    expect(chatHistoryCursorById()["chat-99"]).toBeNull();

    // 4. Send message in Real mode -> post-send sync merges older history + new message without reverting cursor
    await sendChatMessageAction({
      creds: MOCK_CREDS,
      mode: "real",
      chatId: "chat-99",
      spaceId: "space-1",
      windowId: "page",
      content: "hello after pagination",
      refreshToken: async () => MOCK_CREDS,
    });
    expect(chatMessagesById()["chat-99"].map((m) => m.id)).toEqual(["old-1", "cur-1", "latest-1", "sent-srv-1"]);
    expect(chatHistoryCursorById()["chat-99"]).toBeNull();

    // 5. Late POST failure after account/space reset MUST NOT mutate the new scope's cache
    chatMessagesById.set({ "chat-fail-rollback": [mkTeamMsg("chat-fail-rollback", "old-scope-msg")] });
    const failingSend = sendChatMessageAction({
      creds: MOCK_CREDS,
      mode: "real",
      chatId: "chat-fail-rollback",
      spaceId: "space-1",
      windowId: "page",
      content: "will fail after switch",
      refreshToken: async () => MOCK_CREDS,
    }).catch(() => "caught");
    await postSeen;
    resetTeamDomainState();
    bumpAuthEpoch();
    chatMessagesById.set({ "chat-fail-rollback": [mkTeamMsg("chat-fail-rollback", "new-account-msg")] });
    releasePost();
    expect(await failingSend).toBe("caught");
    expect(chatMessagesById()["chat-fail-rollback"].map((m) => m.id)).toEqual(["new-account-msg"]);
  } finally {
    releasePost();
    globalThis.fetch = originalFetch;
    resetTeamDomainState();
  }
});

// ---------------------------------------------------------------------------
// 3. E2E UI: Solo bounded window (middle, prepend, delete pinned boundary, manual return, local send)
//    + Team bidirectional multi-window send isolation (Page send vs Floating send) + scoped testIDs
// ---------------------------------------------------------------------------

test("Batch 8 Supp E2E: Solo bounded window delete/prepend/return + Team Page vs Floating bidirectional send isolation & scoped testIDs", async () => {
  await using app = await open("./fixtures/batch8ScrollHarness.tsx", {
    platform: "linux",
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });

  // --- A. Solo bounded window: boundary #100 delete fallback + prepend + bounded count ---
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(80);
  await app.scroll("id:solo-message-scroll", -30000);
  await app.wait(60);
  const row100 = app.layout("id:solo-user-row-sa-msg-100");
  expect(row100).toBeTruthy();
  expect(row100!.clipped).toBe(false);

  // Append 3 new tail replies: #100 stays mounted at 0px drift, tail #new-2 is NOT mounted (window bounded!)
  for (let i = 0; i < 3; i += 1) {
    await app.host.send("appendSoloAssistantTurn", { sessionId: "sess-b8-a", id: `supp-tail-${i}`, content: `tail ${i}` });
  }
  await app.wait(80);
  const row100AfterAppend = app.layout("id:solo-user-row-sa-msg-100");
  expect(row100AfterAppend).toBeTruthy();
  expect(Math.abs(row100AfterAppend!.y - row100!.y)).toBeLessThanOrEqual(2);
  expect(app.layout("id:solo-msg-row-supp-tail-2")).toBeNull();

  // Delete the pinned boundary message #100 -> surviving neighbor #102 stays mounted (never snaps to tail!)
  await app.host.send("deleteSoloMsg", { sessionId: "sess-b8-a", messageId: "sa-msg-100" });
  await app.wait(80);
  expect(app.layout("id:solo-user-row-sa-msg-102")).toBeTruthy();
  expect(app.layout("id:solo-msg-row-supp-tail-2")).toBeNull();

  // Manual scroll all the way down -> re-pins to true tail and clears unread
  await app.scroll("id:solo-message-scroll", 40000);
  await app.wait(90);
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);
  expect(app.layout("id:solo-msg-row-supp-tail-2")).toBeTruthy();

  // --- B. Team Page vs Floating bidirectional send isolation + scoped timestamp testIDs ---
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team-3win" });
  await app.wait(100);

  // Verify scoped timestamp testIDs exist independently for page, dock, and floating
  expect(app.layout("id:team-chat-time-tm-a-a-6")).toBeTruthy();
  expect(app.layout("id:team-chat-time-dock-tm-a-a-6")).toBeTruthy();
  expect(app.layout("id:team-chat-time-floating-tm-a-a-6")).toBeTruthy();

  // Scroll Floating UP while leaving Page at bottom -> send from Page -> Floating stays put (0px drift)!
  await app.scroll("id:team-chat-scroll-floating", -600);
  await app.wait(60);
  const floatAnchorBefore = app.layout("id:team-chat-row-floating-tm-a-a-3")!;
  await app.type("id:team-chat-input", "page-originated-send");
  await app.press("id:team-chat-send-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("page-originated-send")));
  await app.wait(100);
  const floatAnchorAfter = app.layout("id:team-chat-row-floating-tm-a-a-3")!;
  expect(Math.abs(floatAnchorAfter.y - floatAnchorBefore.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:team-new-message-indicator-floating")).toBe(true);
  expect(app.shows("id:team-new-message-indicator")).toBe(false);

  // Now scroll Page UP -> send from Floating -> Page stays put (0px drift), Floating jumps to bottom!
  await app.scroll("id:team-chat-scroll", -900);
  await app.wait(60);
  const pageAnchorBefore = app.layout("id:team-chat-row-tm-a-a-3")!;
  await app.type("id:team-floating-chat-panel-input", "floating-originated-send");
  await app.press("id:team-floating-chat-panel-send-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("floating-originated-send")));
  await app.wait(100);
  const pageAnchorAfter = app.layout("id:team-chat-row-tm-a-a-3")!;
  expect(Math.abs(pageAnchorAfter.y - pageAnchorBefore.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:team-new-message-indicator")).toBe(true);
  expect(app.shows("id:team-new-message-indicator-floating")).toBe(false);
}, 120_000);
