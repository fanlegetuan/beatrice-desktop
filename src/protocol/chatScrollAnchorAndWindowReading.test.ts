/**
 * INPUT:  `scrollFollowModel`, `chatScrollStore`, `fetchTeamChatMessagesPage`, `loadOlderTeamChatMessagesAction`,
 *         and live headless UI sessions opened on `./fixtures/batch8ScrollHarness.tsx`.
 * OUTPUT: Permanent Phase 2 Batch 8 (`S01` + `DIFF-012`) unit, wire-contract, and 16-row E2E matrix
 *         regression suite covering every scenario in `第八批验收矩阵.csv` with deterministic anchor,
 *         signed top offset, bottom distance, unread count, visible text, and event-order assertions.
 * POS:    Permanent Batch 8 regression suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import {
  buildSoloScrollScopeKey,
  buildTeamScrollScopeKey,
  deleteChatScrollSnapshotsByTarget,
  readChatScrollSnapshot,
  resetAllChatScrollState,
  saveChatScrollSnapshot,
} from "../state/chatScrollStore";
import {
  computeAnchoredScrollTop,
  pickViewportAnchor,
  rebaseUnknownTurnUnreadKey,
  resolveEffectiveNearBottom,
  resolveWindowStartIdForAnchor,
  shouldRepinOnWheel,
  shouldUnpinOnUserScrollDelta,
  shouldUnpinOnWheel,
  sliceBidirectionalWindow,
} from "../features/solo/scrollFollowModel";
import { fetchTeamChatMessagesPage } from "../transport/team/employeesChatsApi";
import {
  chatHistoryCursorById,
  chatMessagesById,
  loadOlderTeamChatMessagesAction,
  resetTeamDomainState,
} from "../state/teamStore";
import { bumpAuthEpoch } from "../state/authEpoch";
import { BATCH8_FIND_NEEDLE } from "./fixtures/batch8Dataset";

type OpenedApp = Awaited<ReturnType<typeof open>>;

async function safeScroll(app: OpenedApp, selector: string, delta: number): Promise<void> {
  if (Math.abs(delta) < 1) return;
  try {
    await app.scroll(selector, delta);
  } catch {
    // Already at scroll boundary
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// 1. Pure Unit & Store Isolation Tests
// ---------------------------------------------------------------------------

test("Batch 8 unit: upward wheel/scroll unpin, bidirectional window, anchor fallback, unknown-turn rebase & store isolation", () => {
  // 1-notch upward wheel or upward scroll delta inside 100px band immediately unpins when scrollable
  expect(shouldUnpinOnWheel({ deltaX: 0, deltaY: -40, contentHeight: 2000, viewportHeight: 600 })).toBe(true);
  expect(shouldUnpinOnWheel({ deltaX: 0, deltaY: -40, contentHeight: 500, viewportHeight: 600 })).toBe(false);
  expect(shouldUnpinOnWheel({ deltaX: -80, deltaY: -20, contentHeight: 2000, viewportHeight: 600 })).toBe(false);
  expect(
    shouldUnpinOnUserScrollDelta({
      wasNearBottom: true,
      scrollDelta: -120,
      contentHeight: 2000,
      viewportHeight: 600,
      distanceFromBottom: 0,
    }),
  ).toBe(false);
  expect(
    shouldUnpinOnUserScrollDelta({
      wasNearBottom: true,
      scrollDelta: -4,
      contentHeight: 2000,
      viewportHeight: 600,
      distanceFromBottom: 4,
    }),
  ).toBe(true);
  expect(shouldRepinOnWheel({ deltaX: 0, deltaY: 40, distanceFromBottom: 4 })).toBe(true);
  expect(shouldRepinOnWheel({ deltaX: 0, deltaY: 40, distanceFromBottom: 60 })).toBe(false);

  expect(
    shouldUnpinOnUserScrollDelta({
      wasNearBottom: true,
      scrollDelta: -48,
      contentHeight: 2000,
      viewportHeight: 600,
    }),
  ).toBe(true);
  // Content growing beneath user has scrollDelta === 0 -> stays pinned
  expect(
    shouldUnpinOnUserScrollDelta({
      wasNearBottom: true,
      scrollDelta: 0,
      contentHeight: 2200,
      viewportHeight: 600,
    }),
  ).toBe(false);

  // Historical slice not covering end must not flip to nearBottom
  expect(resolveEffectiveNearBottom({ windowCoversEnd: false, nowNearBottom: true, wasNearBottom: false })).toBe(false);
  expect(resolveEffectiveNearBottom({ windowCoversEnd: true, nowNearBottom: true, wasNearBottom: false })).toBe(true);

  // Bidirectional window keeps restored mid-anchor mount bounded to 60 items
  const all = Array.from({ length: 160 }, (_, i) => ({ id: `m-${i}` }));
  const startId = resolveWindowStartIdForAnchor({
    orderedIds: all.map((m) => m.id),
    anchorMessageId: "m-40",
    tailLimit: 60,
    bufferAbove: 10,
  });
  expect(startId).toBe("m-30");
  const slice = sliceBidirectionalWindow({ all, tailLimit: 60, windowStartId: startId, forwardCount: 60 });
  expect(slice.visible).toHaveLength(60);
  expect(slice.visible[0].id).toBe("m-30");
  expect(slice.visible[slice.visible.length - 1].id).toBe("m-89");
  expect(slice.windowCoversEnd).toBe(false);
  expect(slice.hiddenCount).toBe(30);
  expect(slice.hiddenBelowCount).toBe(70);

  // Anchor capture + deleted-anchor fallback picks surviving next sibling deterministically
  const geom = new Map([
    ["m-1", { top: 0, height: 100 }],
    ["m-2", { top: 110, height: 120 }],
    ["m-3", { top: 240, height: 100 }],
  ]);
  const anchor = pickViewportAnchor({
    orderedIds: ["m-1", "m-2", "m-3"],
    geomById: geom,
    scrollTop: 150,
    contentPaddingTop: 20,
  });
  expect(anchor?.anchorMessageId).toBe("m-2");
  expect(anchor?.anchorTopOffset).toBe(130 - 150); // -20
  expect(anchor?.fallbackAnchorIds).toEqual(["m-3", "m-1"]);

  // Exact compensation after +200px growth above m-2 -> 0px drift
  const shifted = new Map([
    ["m-1", { top: 0, height: 300 }],
    ["m-2", { top: 310, height: 120 }],
    ["m-3", { top: 440, height: 100 }],
  ]);
  const restored = computeAnchoredScrollTop({
    anchorMessageId: anchor!.anchorMessageId,
    anchorTopOffset: anchor!.anchorTopOffset,
    fallbackAnchorIds: anchor!.fallbackAnchorIds,
    geomById: shifted,
    contentPaddingTop: 20,
    contentHeight: 1500,
    viewportHeight: 400,
  });
  expect(restored).toEqual({ targetY: 350, resolvedAnchorId: "m-2", usedFallback: false });

  // Deleted anchor falls back cleanly to surviving next sibling m-3
  const afterDelete = new Map([
    ["m-1", { top: 0, height: 100 }],
    ["m-3", { top: 110, height: 100 }],
  ]);
  const fallback = computeAnchoredScrollTop({
    anchorMessageId: "m-2",
    anchorTopOffset: -20,
    fallbackAnchorIds: ["m-3", "m-1"],
    geomById: afterDelete,
    contentPaddingTop: 20,
    contentHeight: 1000,
    viewportHeight: 400,
  });
  expect(fallback).toEqual({ targetY: 130, resolvedAnchorId: "m-3", usedFallback: true });

  // Unknown-turn unread key rebasing prevents double count after history prepend
  const unread = new Set<string>(["turn:"]);
  expect(rebaseUnknownTurnUnreadKey(unread, [{ id: "u-0", role: "user" }, { id: "a-1", role: "assistant" }])).toBe(true);
  expect([...unread]).toEqual(["turn:u-0"]);

  // Store isolation by owner, space, and Team windowId
  resetAllChatScrollState();
  const sPage = buildTeamScrollScopeKey("sp-1", "chat-1", "page");
  const sDock = buildTeamScrollScopeKey("sp-1", "chat-1", "dock");
  const sFloat = buildTeamScrollScopeKey("sp-1", "chat-1", "floating");
  const sSp2 = buildTeamScrollScopeKey("sp-2", "chat-1", "page");
  saveChatScrollSnapshot(sPage, { anchorMessageId: "m-1", anchorTopOffset: -10, fallbackAnchorIds: [], nearBottom: false, windowLimit: 60, windowStartId: null, unreadKeys: ["turn:u1"], updatedAt: 1 }, "owner-A");
  saveChatScrollSnapshot(sDock, { anchorMessageId: "m-5", anchorTopOffset: 12, fallbackAnchorIds: [], nearBottom: false, windowLimit: 60, windowStartId: null, unreadKeys: [], updatedAt: 2 }, "owner-A");
  saveChatScrollSnapshot(sFloat, { anchorMessageId: null, anchorTopOffset: 0, fallbackAnchorIds: [], nearBottom: true, windowLimit: 60, windowStartId: null, unreadKeys: [], updatedAt: 3 }, "owner-A");
  saveChatScrollSnapshot(sSp2, { anchorMessageId: "m-9", anchorTopOffset: 0, fallbackAnchorIds: [], nearBottom: false, windowLimit: 60, windowStartId: null, unreadKeys: [], updatedAt: 4 }, "owner-A");

  expect(readChatScrollSnapshot(sPage, "owner-A")?.anchorMessageId).toBe("m-1");
  expect(readChatScrollSnapshot(sDock, "owner-A")?.anchorMessageId).toBe("m-5");
  expect(readChatScrollSnapshot(sFloat, "owner-A")?.nearBottom).toBe(true);
  expect(readChatScrollSnapshot(sSp2, "owner-A")?.anchorMessageId).toBe("m-9");
  expect(readChatScrollSnapshot(sPage, "owner-B")).toBeUndefined();

  deleteChatScrollSnapshotsByTarget("team", "chat-1", "sp-1", "owner-A");
  expect(readChatScrollSnapshot(sPage, "owner-A")).toBeUndefined();
  expect(readChatScrollSnapshot(sDock, "owner-A")).toBeUndefined();
  expect(readChatScrollSnapshot(sSp2, "owner-A")?.anchorMessageId).toBe("m-9");

  const soloKey = buildSoloScrollScopeKey("sess-1", "main");
  saveChatScrollSnapshot(soloKey, { anchorMessageId: "a-40", anchorTopOffset: -5, fallbackAnchorIds: [], nearBottom: false, windowLimit: 60, windowStartId: "a-30", unreadKeys: [], updatedAt: 5 }, "owner-A");
  resetAllChatScrollState();
  expect(readChatScrollSnapshot(soloKey, "owner-A")).toBeUndefined();
});

// ---------------------------------------------------------------------------
// 2. Wire Contract Test: Team Older History Cursor Pagination
// ---------------------------------------------------------------------------

test("Batch 8 wire contract: fetchTeamChatMessagesPage & loadOlderTeamChatMessagesAction prepend + dedup + epoch guard", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string }> = [];
  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ method: (init?.method ?? "GET").toUpperCase(), url });
    return new Response(
      JSON.stringify({
        messages: [
          { id: "old-1", role: "user", content: "Old Q", created_at: "2026-12-18T01:00:00Z" },
          { id: "old-2", role: "assistant", content: "Old A", created_at: "2026-12-18T01:01:00Z" },
          { id: "cur-1", role: "user", content: "Duplicate overlap", created_at: "2026-12-18T02:00:00Z" },
        ],
        has_more: true,
        next_cursor: "cur-page-2",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    bumpAuthEpoch();
    const creds = {
      controlPlaneUrl: "https://cp.test",
      nodeId: "node-1",
      nodeUrl: "https://node.test",
      nodeAccessToken: "tok-1",
      nodeExpiresAt: Date.now() + 3600_000,
      userId: "u-1",
      username: "alice",
      displayName: "Alice",
    };

    // Direct wire contract check
    const page = await fetchTeamChatMessagesPage(creds, "chat-42", { before: "cur-page-1", limit: 50 });
    expect(calls[0]).toEqual({
      method: "GET",
      url: "https://cp.test/team/v1/chats/chat-42/messages?before=cur-page-1&limit=50",
    });
    expect(page.has_more).toBe(true);
    expect(page.next_cursor).toBe("cur-page-2");
    expect(page.messages).toHaveLength(3);

    // Store action prepends without duplicating overlapping IDs
    chatMessagesById.set({
      "chat-42": [
        { id: "cur-1", chat_id: "chat-42", role: "user", author_name: "Allen", content: "Current Q", created_at: "2026-12-18T02:00:00Z" },
      ],
    });
    chatHistoryCursorById.set({ "chat-42": "cur-page-1" });
    const loaded = await loadOlderTeamChatMessagesAction({
      creds,
      mode: "real",
      chatId: "chat-42",
    });
    expect(loaded).toBe(true);
    expect(chatMessagesById()["chat-42"].map((m) => m.id)).toEqual(["old-1", "old-2", "cur-1"]);
    expect(chatHistoryCursorById()["chat-42"]).toBe("cur-page-2");
  } finally {
    globalThis.fetch = originalFetch;
    resetTeamDomainState();
  }
});

// ---------------------------------------------------------------------------
// 3. Matrix Rows 1-7: Solo S01 Interactive E2E Suite
// ---------------------------------------------------------------------------

test("Batch 8 E2E Solo Rows 1-7: delayed open, 1-notch up stream lock, >60 A->B->A restore, above-anchor image+card, prepend+dedup unread, Find jump+exit, async race", async () => {
  await using app = await open("./fixtures/batch8ScrollHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  // Row 1: Delayed remote history open -> shows status card (never NewChatHomeView), lands at tail once loaded
  await app.host.send("seedSoloDelayedRemote", {});
  await app.wait(40);
  expect(app.shows("id:new-chat-home")).toBe(false);
  expect(app.shows("id:solo-history-status-container")).toBe(true);
  await app.host.send("resolveSoloDelayedRemote", { sessionId: "sess-b8-a" });
  await app.wait(80);
  expect(app.shows("id:new-chat-home")).toBe(false);
  const row1Tail = app.layout("id:solo-textview-sa-msg-159");
  expect(row1Tail).toBeTruthy();
  expect(row1Tail!.clipped).toBe(false);

  // Row 2: Upward 1-notch scroll (-48px wheel) + same reply streaming growth -> 0px drift, stays unpinned
  const scrollBox = app.layout("id:solo-message-scroll")!;
  await app.wheel("id:solo-message-scroll", { y: -48 });
  await app.wait(40);
  const r2Before = app.layout("id:solo-user-row-sa-msg-158")!;
  const r2TailBefore = app.layout("id:solo-textview-sa-msg-159")!;
  // Unified MessageStream has 32px bottom padding + action bar below the tail text, so a 48px
  // 1-notch scroll moves the tail down by ~48px immediately without clipping until stream grows.
  expect(r2TailBefore.y - row1Tail!.y).toBeGreaterThanOrEqual(40);

  await app.host.send("streamAppendSolo", {
    sessionId: "sess-b8-a",
    messageId: "sa-msg-159",
    chunk: "【流式增长块 1】".repeat(30),
    streaming: true,
  });
  await app.wait(60);
  const r2After = app.layout("id:solo-user-row-sa-msg-158")!;
  const r2Drift = Math.abs(r2After.y - r2Before.y);
  expect(r2Drift).toBeLessThanOrEqual(2);
  expect(app.layout("id:solo-textview-sa-msg-159")!.clipped).toBe(true);

  // Row 3 & Row 4: Load beyond 60-item window -> anchor sa-msg-040 -> above-anchor image & WorkGroup expand -> switch B -> return A
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -30000);
  await app.wait(40);
  await app.press("id:solo-load-earlier-messages-btn");
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -30000);
  await app.wait(40);
  await app.press("id:solo-load-earlier-messages-btn");
  await app.wait(60);

  const msg40Init = app.layout("id:solo-user-row-sa-msg-040")!;
  await safeScroll(app, "id:solo-message-scroll", msg40Init.y - (scrollBox.y + 40));
  await app.wait(50);
  const r3AnchorBefore = app.layout("id:solo-user-row-sa-msg-040")!;

  // Row 4A: Delayed image above anchor (sa-msg-031)
  await app.host.send("attachDelayedImageSolo", { sessionId: "sess-b8-a", messageId: "sa-msg-031" });
  await app.wait(60);
  const r4AfterImg = app.layout("id:solo-user-row-sa-msg-040")!;
  expect(Math.abs(r4AfterImg.y - r3AnchorBefore.y)).toBeLessThanOrEqual(2);

  // Row 4B: Expand WorkGroup card above anchor (sa-msg-031)
  await app.host.send("toggleSoloWorkGroup", { messageId: "sa-msg-031" });
  await app.wait(60);
  const r4AfterCard = app.layout("id:solo-user-row-sa-msg-040")!;
  expect(Math.abs(r4AfterCard.y - r3AnchorBefore.y)).toBeLessThanOrEqual(2);

  // Row 3: Switch to B -> return to A -> exact anchor restored without mounting/flashing tail
  await app.host.send("switchSoloSession", { sessionId: "sess-b8-b" });
  await app.wait(50);
  await app.host.send("switchSoloSession", { sessionId: "sess-b8-a" });
  await app.wait(70);
  const r3AnchorAfter = app.layout("id:solo-user-row-sa-msg-040");
  expect(r3AnchorAfter).toBeTruthy();
  expect(Math.abs(r3AnchorAfter!.y - r3AnchorBefore.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:new-chat-home")).toBe(false);
  // Bounded bidirectional window: tail #159 is not flashed/mounted
  expect(app.layout("id:solo-textview-sa-msg-159")).toBeNull();

  // Row 5: Prepend earlier history + same-turn temp streaming -> final persisted message -> unread = 1, 0px drift
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -30000);
  await app.wait(40);
  await app.press("id:solo-load-earlier-messages-btn");
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -30000);
  await app.wait(40);
  await app.press("id:solo-load-earlier-messages-btn");
  await app.wait(60);
  const msg10Raw = app.layout("id:solo-user-row-sa-msg-010")!;
  await safeScroll(app, "id:solo-message-scroll", msg10Raw.y - (scrollBox.y + 40));
  await app.wait(50);
  const r5Before = app.layout("id:solo-user-row-sa-msg-010")!;

  await app.host.send("prependSoloEarlier", { sessionId: "sess-b8-a", count: 8 });
  await app.wait(60);
  const r5AfterPrepend = app.layout("id:solo-user-row-sa-msg-010")!;
  expect(Math.abs(r5AfterPrepend.y - r5Before.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);

  // Same turn streaming temp reply arrives -> unread = 1
  await app.host.send("appendSoloAssistantTurn", {
    sessionId: "sess-b8-a",
    id: "sa-temp-turn-80",
    content: "同轮流式临时回复第 1 段",
    streaming: true,
  });
  await app.wait(50);
  expect(app.shows("id:solo-new-message-indicator")).toBe(true);
  const unreadText1 = app.texts().find((t) => /1\s*(条新消息|new message)/i.test(t));
  expect(unreadText1).toBeTruthy();

  // Streaming growth on same temp ID -> unread stays 1
  await app.host.send("streamAppendSolo", {
    sessionId: "sess-b8-a",
    messageId: "sa-temp-turn-80",
    chunk: "同轮流式临时回复第 2 段",
    streaming: true,
  });
  await app.wait(40);
  expect(app.texts().some((t) => /2\s*(条新消息|new message)/i.test(t))).toBe(false);

  // Temp ID replaced by final persisted ID in same turn -> still 1 (no double counting!)
  await app.host.send("replaceSoloTempWithFinal", {
    sessionId: "sess-b8-a",
    tempId: "sa-temp-turn-80",
    finalId: "sa-final-turn-80",
    content: "同轮正式落库回复完整内容",
  });
  await app.wait(50);
  expect(app.shows("id:solo-new-message-indicator")).toBe(true);
  expect(app.texts().some((t) => /1\s*(条新消息|new message)/i.test(t))).toBe(true);
  expect(app.texts().some((t) => /2\s*(条新消息|new message)/i.test(t))).toBe(false);

  // Row 6: Open Find -> jump out of 60-item window -> close Find -> anchor preserved & NavRail works
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(60);
  await app.host.send("openSoloFind", { query: BATCH8_FIND_NEEDLE });
  await app.wait(70);
  const r6ScrollDuring = app.layout("id:solo-message-scroll")!;
  const r6RowDuring = app.layout("id:solo-msg-row-sa-msg-025");
  expect(r6RowDuring).toBeTruthy();
  expect(r6RowDuring!.clipped).toBe(false);
  const r6SignedOffsetDuring = r6RowDuring!.y - r6ScrollDuring.y;

  await app.host.send("closeSoloFind", {});
  await app.wait(70);
  const r6ScrollAfter = app.layout("id:solo-message-scroll")!;
  const r6RowAfter = app.layout("id:solo-msg-row-sa-msg-025");
  expect(r6RowAfter).toBeTruthy();
  expect(r6RowAfter!.clipped).toBe(false);
  const r6SignedOffsetAfter = r6RowAfter!.y - r6ScrollAfter.y;
  expect(Math.abs(r6SignedOffsetAfter - r6SignedOffsetDuring)).toBeLessThanOrEqual(2);
  expect(app.shows("id:message-nav-rail")).toBe(true);

  // Row 7: Async history load in A -> switch to B (scrolled up) -> release A -> B anchor & unread unaffected
  await app.host.send("seedSoloDelayedRemote", {});
  await app.wait(40);
  await app.host.send("switchSoloSession", { sessionId: "sess-b8-b" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -600);
  await app.wait(40);
  const r7Before = app.layout("id:solo-user-row-sb-msg-152")!;
  await app.host.send("resolveSoloDelayedRemote", { sessionId: "sess-b8-a" });
  await app.wait(60);
  const r7After = app.layout("id:solo-user-row-sb-msg-152")!;
  expect(Math.abs(r7After.y - r7Before.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);

  console.log(
    "BATCH8_SOLO_ROWS1_7=" +
      JSON.stringify({
        r1_tailVisible: !row1Tail!.clipped,
        r2_drift: round2(r2Drift),
        r3_anchorBeforeY: round2(r3AnchorBefore.y),
        r3_anchorAfterY: round2(r3AnchorAfter!.y),
        r4_imgDrift: round2(r4AfterImg.y - r3AnchorBefore.y),
        r4_cardDrift: round2(r4AfterCard.y - r3AnchorBefore.y),
        r5_prependDrift: round2(r5AfterPrepend.y - r5Before.y),
        r6_findOffset: round2(r6SignedOffsetDuring),
        r6_afterCloseOffset: round2(r6SignedOffsetAfter),
        r7_bDrift: round2(r7After.y - r7Before.y),
      }),
  );
}, 120_000);

// ---------------------------------------------------------------------------
// 4. Matrix Rows 8-13: Team DIFF-012 Interactive E2E Suite
// ---------------------------------------------------------------------------

test("Batch 8 E2E Team Rows 8-13: narrow 820x768 layout+hover, scroll-up new reply+unread, same-reply growth, prepend older, rapid A->B->A, 3-window independence", async () => {
  await using app = await open("./fixtures/batch8ScrollHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  // Seed Team (6 turns, 12 messages)
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
  await app.wait(80);

  // Row 9: Scroll up -> append new full reply -> stays put + actionable unread pill
  await safeScroll(app, "id:team-chat-scroll", -600);
  await app.wait(50);
  const r9Before = app.layout("id:team-chat-row-tm-a-a-3")!;
  await app.host.send("appendTeamReply", {
    chatId: "chat-b8-a",
    id: "tm-a-a-7",
    content: "【Team 第 7 轮完整回复】用户在历史位置阅读时到达，不应强制跳底，应展示可点击的 1 条新消息提示。",
  });
  await app.wait(70);
  const r9After = app.layout("id:team-chat-row-tm-a-a-3")!;
  expect(Math.abs(r9After.y - r9Before.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:team-new-message-indicator")).toBe(true);
  expect(app.layout("id:team-chat-row-tm-a-a-7")!.clipped).toBe(true);

  // Row 11: Prepend older page while scrolled up -> 0px drift, does not jump, does not increase unread
  const r11Before = app.layout("id:team-chat-row-tm-a-a-3")!;
  await app.host.send("prependTeamOlder", { chatId: "chat-b8-a" });
  await app.wait(70);
  const r11After = app.layout("id:team-chat-row-tm-a-a-3")!;
  expect(Math.abs(r11After.y - r11Before.y)).toBeLessThanOrEqual(2);
  // Still only 1 unread (from tm-a-a-7), NOT increased by prepended 6 older messages
  expect(app.texts().some((t) => /1\s*(条新消息|new message)/i.test(t))).toBe(true);
  expect(app.texts().some((t) => /[2-9]\s*(条新消息|new message)/i.test(t))).toBe(false);

  // Row 10: Same reply grows (count unchanged):
  // Part A: At bottom -> continuously follows
  await app.press("id:team-new-message-indicator");
  await app.wait(60);
  expect(app.shows("id:team-new-message-indicator")).toBe(false);
  await app.host.send("growTeamReply", {
    chatId: "chat-b8-a",
    messageId: "tm-a-a-7",
    chunk: "【贴底同条回复流式增长】".repeat(35),
  });
  await app.wait(70);
  const r10TimeAtBottom = app.layout("id:team-chat-time-tm-a-a-7")!;
  expect(r10TimeAtBottom.clipped).toBe(false);

  // Part B: Scrolled up 1 notch (-48px wheel) -> same reply grows -> stays locked at 0px drift
  await app.wheel("id:team-chat-scroll", { y: -48 });
  await app.wait(40);
  const r10BeforeUpGrow = app.layout("id:team-chat-row-tm-a-u-6")!;
  await app.host.send("growTeamReply", {
    chatId: "chat-b8-a",
    messageId: "tm-a-a-7",
    chunk: "【上翻一格后继续增长】".repeat(35),
  });
  await app.wait(70);
  const r10AfterUpGrow = app.layout("id:team-chat-row-tm-a-u-6")!;
  expect(Math.abs(r10AfterUpGrow.y - r10BeforeUpGrow.y)).toBeLessThanOrEqual(2);

  // Row 12: Rapid A -> B -> A switching preserves A's anchor without stale callbacks hijacking B or A
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
  await app.wait(70);
  await safeScroll(app, "id:team-chat-scroll", -650);
  await app.wait(40);
  const r12AnchorA = app.layout("id:team-chat-row-tm-a-a-3")!;
  await app.host.send("switchTeamChat", { chatId: "chat-b8-b" });
  await app.host.send("switchTeamChat", { chatId: "chat-b8-a" });
  await app.host.send("switchTeamChat", { chatId: "chat-b8-b" });
  await app.wait(30);
  // B starts clean at bottom
  expect(app.layout("id:team-chat-time-tm-b-a-6")!.clipped).toBe(false);
  await app.host.send("switchTeamChat", { chatId: "chat-b8-a" });
  await app.wait(70);
  const r12AnchorAAfter = app.layout("id:team-chat-row-tm-a-a-3")!;
  expect(Math.abs(r12AnchorAAfter.y - r12AnchorA.y)).toBeLessThanOrEqual(2);

  // Row 8: Narrow 820x768 window with 6 turns, long Chinese, wide code blocks, hover action bar & timestamp, no composer occlusion
  await app.setViewport(820, 768);
  await app.wait(60);
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
  await app.wait(80);
  expect(app.shows("id:team-chat-list-panel")).toBe(false);
  await app.hover("id:team-chat-row-tm-a-a-6");
  await app.wait(30);
  const r8Copy = app.layout("id:team-chat-copy-tm-a-a-6")!;
  const r8Fork = app.layout("id:team-chat-fork-tm-a-a-6")!;
  const r8Time = app.layout("id:team-chat-time-tm-a-a-6")!;
  const r8Composer = app.layout("id:team-chat-input")!;
  expect(r8Copy.clipped).toBe(false);
  expect(r8Fork.clipped).toBe(false);
  expect(r8Time.clipped).toBe(false);
  expect(r8Copy.x + r8Copy.width).toBeLessThanOrEqual(820);
  expect(r8Time.x + r8Time.width).toBeLessThanOrEqual(820);
  expect(r8Time.y + r8Time.height).toBeLessThan(r8Composer.y);

  // Row 13: Chat Page, Docked Panel, and Floating Panel viewing same chat at 3 different positions independently
  await app.setViewport(1440, 900);
  await app.wait(60);
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team-3win" });
  await app.wait(90);

  // Position Page near Turn 2 (-900px), Dock near Turn 4 (-420px), leave Floating pinned at Turn 6 (bottom)
  await safeScroll(app, "id:team-chat-scroll", -900);
  await safeScroll(app, "id:team-chat-scroll-dock", -420);
  await app.wait(60);
  const pageBefore = app.layout("id:team-chat-row-tm-a-a-2")!;
  const dockBefore = app.layout("id:team-chat-row-dock-tm-a-a-4")!;

  // New reply arrives -> Page & Dock stay locked with independent unread pills; Floating auto-follows!
  await app.host.send("appendTeamReply", {
    chatId: "chat-b8-a",
    id: "tm-a-a-7",
    content: "【三窗并发隔离验证】页、停靠窗、浮窗互不抢滚动。",
  });
  await app.wait(80);
  const pageAfter = app.layout("id:team-chat-row-tm-a-a-2")!;
  const dockAfter = app.layout("id:team-chat-row-dock-tm-a-a-4")!;
  const floatTail = app.layout("id:team-chat-row-floating-tm-a-a-7")!;
  expect(Math.abs(pageAfter.y - pageBefore.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(dockAfter.y - dockBefore.y)).toBeLessThanOrEqual(2);
  expect(app.shows("id:team-new-message-indicator")).toBe(true);
  expect(app.shows("id:team-new-message-indicator-dock")).toBe(true);
  expect(app.shows("id:team-new-message-indicator-floating")).toBe(false);
  expect(floatTail.clipped).toBe(false);

  console.log(
    "BATCH8_TEAM_ROWS8_13=" +
      JSON.stringify({
        r8_copy: { x: round2(r8Copy.x), y: round2(r8Copy.y), clipped: r8Copy.clipped },
        r8_time: { x: round2(r8Time.x), y: round2(r8Time.y), clipped: r8Time.clipped },
        r8_composerY: round2(r8Composer.y),
        r9_drift: round2(r9After.y - r9Before.y),
        r10_upGrowDrift: round2(r10AfterUpGrow.y - r10BeforeUpGrow.y),
        r11_prependDrift: round2(r11After.y - r11Before.y),
        r12_rapidDrift: round2(r12AnchorAAfter.y - r12AnchorA.y),
        r13_pageDrift: round2(pageAfter.y - pageBefore.y),
        r13_dockDrift: round2(dockAfter.y - dockBefore.y),
        r13_floatTailClipped: floatTail.clipped,
      }),
  );
}, 120_000);

// ---------------------------------------------------------------------------
// 5. Matrix Rows 14-16: Jump-to-bottom + Manual Return, Account/Space Isolation, Unmount/Remount + Fast Reverse
// ---------------------------------------------------------------------------

test("Batch 8 E2E Cross-Mode Rows 14-16: jump-to-bottom & manual return, account & space isolation, unmount/remount + delayed image + reverse scroll", async () => {
  await using app = await open("./fixtures/batch8ScrollHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  // Row 14A (Solo): Click Jump-to-bottom pill -> clears & resumes follow -> scroll up again -> manual scroll back -> clears & resumes follow
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -600);
  await app.wait(40);
  await app.host.send("appendSoloAssistantTurn", {
    sessionId: "sess-b8-a",
    id: "sa-r14-1",
    content: "Row 14 Solo 未读回复 1",
  });
  await app.wait(50);
  expect(app.shows("id:solo-new-message-indicator")).toBe(true);
  await app.press("id:solo-new-message-indicator");
  await app.wait(60);
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);
  // Resumed auto-follow: streaming growth stays visible
  const beforeStream1Height = app.layout("id:solo-textview-sa-r14-1")?.height ?? 0;
  await app.host.send("streamAppendSolo", {
    sessionId: "sess-b8-a",
    messageId: "sa-r14-1",
    chunk: "点击跳底后继续流式跟随确认。".repeat(20),
    streaming: true,
  });
  await app.waitUntil(
    () => {
      const rect = app.layout("id:solo-textview-sa-r14-1");
      return Boolean(rect && rect.height > beforeStream1Height && rect.clipped === false);
    },
    { timeout: 1500 },
  );
  expect(app.layout("id:solo-textview-sa-r14-1")!.height).toBeGreaterThan(beforeStream1Height);
  expect(app.layout("id:solo-textview-sa-r14-1")!.clipped).toBe(false);

  // Scroll up again, arrive new turn, then MANUALLY scroll down to bottom
  await safeScroll(app, "id:solo-message-scroll", -600);
  await app.wait(40);
  await app.host.send("appendSoloAssistantTurn", {
    sessionId: "sess-b8-a",
    id: "sa-r14-2",
    content: "Row 14 Solo 未读回复 2",
  });
  await app.wait(50);
  expect(app.shows("id:solo-new-message-indicator")).toBe(true);
  await safeScroll(app, "id:solo-message-scroll", 20000);
  await app.waitFor("id:solo-textview-sa-r14-2");
  await app.waitUntil(() => !app.shows("id:solo-new-message-indicator"), { timeout: 1500 });
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);
  const beforeStreamHeight = app.layout("id:solo-textview-sa-r14-2")?.height ?? 0;
  await app.host.send("streamAppendSolo", {
    sessionId: "sess-b8-a",
    messageId: "sa-r14-2",
    chunk: "手动滚回底部后继续流式跟随确认。".repeat(20),
    streaming: true,
  });
  // Wait for two-pass settle: Pass 1 grows TextView height (`onLayout`), Pass 2 applies `followTail()` `scrollTo`.
  await app.waitUntil(
    () => {
      const rect = app.layout("id:solo-textview-sa-r14-2");
      return Boolean(rect && rect.height > beforeStreamHeight && rect.clipped === false);
    },
    { timeout: 1500 },
  );
  expect(app.layout("id:solo-textview-sa-r14-2")!.height).toBeGreaterThan(beforeStreamHeight);
  expect(app.layout("id:solo-textview-sa-r14-2")!.clipped).toBe(false);

  // Row 14B (Team): Click Jump-to-bottom pill + manual return
  await app.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
  await app.wait(70);
  await safeScroll(app, "id:team-chat-scroll", -550);
  await app.wait(40);
  await app.host.send("appendTeamReply", { chatId: "chat-b8-a", id: "tm-r14-1", content: "Team 未读 1" });
  await app.wait(50);
  expect(app.shows("id:team-new-message-indicator")).toBe(true);
  await app.press("id:team-new-message-indicator");
  await app.wait(60);
  expect(app.shows("id:team-new-message-indicator")).toBe(false);
  await safeScroll(app, "id:team-chat-scroll", -550);
  await app.wait(40);
  await app.host.send("appendTeamReply", { chatId: "chat-b8-a", id: "tm-r14-2", content: "Team 未读 2" });
  await app.wait(50);
  expect(app.shows("id:team-new-message-indicator")).toBe(true);
  await safeScroll(app, "id:team-chat-scroll", 20000);
  await app.wait(60);
  expect(app.shows("id:team-new-message-indicator")).toBe(false);

  // Row 15: Account switch isolation + Team space switch isolation
  await app.host.send("seedSoloLong", { mode: "real", userId: "u-acct-A", username: "AcctA" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -600);
  await app.wait(40);
  await app.host.send("appendSoloAssistantTurn", { sessionId: "sess-b8-a", id: "acct-a-unread", content: "Account A unread" });
  await app.wait(40);
  expect(app.shows("id:solo-new-message-indicator")).toBe(true);
  // Switch to Account B with same session ID "sess-b8-a" -> clean bottom, 0 unread!
  await app.host.send("seedSoloLong", { mode: "real", userId: "u-acct-B", username: "AcctB" });
  await app.wait(70);
  expect(app.shows("id:solo-new-message-indicator")).toBe(false);
  expect(app.layout("id:solo-textview-sa-msg-159")!.clipped).toBe(false);

  // Team space switch isolation (space-1 vs space-2 with identical chat ID "chat-b8-a")
  await app.host.send("seedTeamLong", { spaceId: "space-1", view: "team", mode: "real", userId: "u-acct-B", username: "AcctB" });
  await app.wait(70);
  await safeScroll(app, "id:team-chat-scroll", -600);
  await app.wait(40);
  const sp1Before = app.layout("id:team-chat-row-tm-a-a-3")!;
  await app.host.send("seedTeamLong", { spaceId: "space-2", view: "team", preserveScrollStore: true, mode: "real", userId: "u-acct-B", username: "AcctB" });
  await app.wait(70);
  // Space 2 starts cleanly at bottom (not hijacked by Space 1's scroll snapshot!)
  expect(app.layout("id:team-chat-time-tm-a-a-6")!.clipped).toBe(false);
  // Return to Space 1 -> restores exact Space 1 anchor!
  await app.host.send("seedTeamLong", { spaceId: "space-1", view: "team", preserveScrollStore: true, mode: "real", userId: "u-acct-B", username: "AcctB" });
  await app.wait(70);
  const sp1After = app.layout("id:team-chat-row-tm-a-a-3")!;
  expect(Math.abs(sp1After.y - sp1Before.y)).toBeLessThanOrEqual(2);

  // Row 16: Unmount -> remount -> delayed image decode above anchor -> fast reverse scroll
  await app.host.send("seedSoloLong", { mode: "demo" });
  await app.wait(60);
  await safeScroll(app, "id:solo-message-scroll", -800);
  await app.wait(40);
  const r16BeforeUnmount = app.layout("id:solo-user-row-sa-msg-150")!;
  await app.host.send("setView", { view: "blank" });
  await app.wait(60);
  await app.host.send("setView", { view: "solo" });
  await app.wait(80);
  const r16AfterRemount = app.layout("id:solo-user-row-sa-msg-150")!;
  expect(Math.abs(r16AfterRemount.y - r16BeforeUnmount.y)).toBeLessThanOrEqual(2);

  // Delayed image above remounted anchor (sa-msg-145) -> 0px drift
  await app.host.send("attachDelayedImageSolo", { sessionId: "sess-b8-a", messageId: "sa-msg-145" });
  await app.wait(60);
  const r16AfterImg = app.layout("id:solo-user-row-sa-msg-150")!;
  expect(Math.abs(r16AfterImg.y - r16BeforeUnmount.y)).toBeLessThanOrEqual(2);

  // Fast reverse scroll: trigger unread -> click jump-to-bottom -> immediately wheel/scroll UP -> stays unpinned, no timer steals back!
  await app.host.send("appendSoloAssistantTurn", { sessionId: "sess-b8-a", id: "sa-r16-tail", content: "Tail message" });
  await app.wait(40);
  await app.press("id:solo-new-message-indicator");
  await app.wheel("id:solo-message-scroll", { y: -120 });
  await app.wait(30);
  const r16AfterReverse = app.layout("id:solo-textview-sa-r16-tail")!;
  await app.host.send("streamAppendSolo", {
    sessionId: "sess-b8-a",
    messageId: "sa-r16-tail",
    chunk: "反向急停后的流式追加绝不能抢回底部。".repeat(25),
    streaming: true,
  });
  await app.wait(100);
  const r16AfterReverseStream = app.layout("id:solo-textview-sa-r16-tail")!;
  expect(Math.abs(r16AfterReverseStream.y - r16AfterReverse.y)).toBeLessThanOrEqual(2);

  console.log(
    "BATCH8_CROSS_ROWS14_16=" +
      JSON.stringify({
        r15_sp1Drift: round2(sp1After.y - sp1Before.y),
        r16_remountDrift: round2(r16AfterRemount.y - r16BeforeUnmount.y),
        r16_delayedImgDrift: round2(r16AfterImg.y - r16BeforeUnmount.y),
        r16_reverseStreamDrift: round2(r16AfterReverseStream.y - r16AfterReverse.y),
      }),
  );
}, 120_000);
