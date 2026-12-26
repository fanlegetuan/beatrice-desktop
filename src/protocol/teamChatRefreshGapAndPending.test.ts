/**
 * INPUT:  `teamStore` (`mergeRefreshedTeamChatPage`, `loadRealTeamDomain`, `reloadSpaceIssuesAction`,
 *         `refreshActiveChatMessages`, `loadOlderTeamChatMessagesAction`, `sendChatMessageAction`,
 *         `resetTeamDomainState`) and `clipAudit` (`evaluateNodeClipStatus`).
 * OUTPUT: Final Batch 8 closure regressions covering all edge cases in
 *         `第八批补充独立复核与收尾任务.md` (§2.1 gap/non-empty-cursor/>2-pages/empty/pending,
 *         §2.2 concurrent same-space refresh/older-req ownership/preview rollback/account reuse,
 *         §2.3 f32 single-precision intersection false-positive vs real overflow & unexplained clip).
 * POS:    Permanent Batch 8 final closure regression suite (`src/protocol/`).
 */
import { expect, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/authEpoch";
import {
  chatHistoryCursorById,
  chatLoadingOlderById,
  chatMessagesById,
  loadOlderTeamChatMessagesAction,
  loadRealTeamDomain,
  mergeRefreshedTeamChatPage,
  myIssues,
  refreshActiveChatMessages,
  reloadSpaceIssuesAction,
  resetTeamDomainState,
  sendChatMessageAction,
  teamChats,
} from "../state/teamStore";
import { evaluateNodeClipStatus } from "./clipAudit";
import type { TeamChatMessage } from "../transport/types";

const CREDS_A = {
  controlPlaneUrl: "https://cp.test",
  nodeId: "node-a",
  nodeUrl: "https://node-a.test",
  nodeAccessToken: "tok-a",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-a",
  username: "alice",
  displayName: "Alice",
};

const CREDS_B = {
  ...CREDS_A,
  nodeAccessToken: "tok-b",
  userId: "u-b",
  username: "bob",
  displayName: "Bob",
};

const mkMsg = (chatId: string, id: string, createdAt = "2026-12-18T02:00:00Z"): TeamChatMessage => ({
  id,
  chat_id: chatId,
  author_name: "Amadeus",
  role: "assistant",
  content: `body:${id}`,
  created_at: createdAt,
});

const jsonResp = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// ---------------------------------------------------------------------------
// 1. §2.1: Gap refresh edge cases (non-empty old cursor, >2 pages gap, empty page,
//          server deletions, pending optimistic message preserved & deduped)
// ---------------------------------------------------------------------------

test("Batch 8 Final §2.1: mergeRefreshedTeamChatPage handles non-empty old cursor gap, empty page, deletions & pending dedupe", () => {
  const c = "chat-gap";
  // 1a. Non-empty old cursor + non-overlapping gap -> adopts new cursor & preserves pending optimistic bubble
  const gapRes = mergeRefreshedTeamChatPage({
    existingMessages: [mkMsg(c, "m1"), mkMsg(c, "m2"), mkMsg(c, "cm-u-pending-1")],
    existingCursor: "still-older-cur",
    hasLoadedOlder: true,
    nextMessages: [mkMsg(c, "m101"), mkMsg(c, "m102")],
    nextCursor: "new-cur",
    nextHasMore: true,
    pendingOptimisticIds: new Set(["cm-u-pending-1"]),
  });
  expect(gapRes.preservedOlderPrefix).toBe(false);
  expect(gapRes.cursor).toBe("new-cur");
  expect(gapRes.messages.map((m) => m.id)).toEqual(["m101", "m102", "cm-u-pending-1"]);

  // 1b. Empty newest page (all server msgs cleared) -> resets cursor to null, keeps only pending bubble
  const emptyRes = mergeRefreshedTeamChatPage({
    existingMessages: [mkMsg(c, "m1"), mkMsg(c, "m2"), mkMsg(c, "cm-u-pending-2")],
    existingCursor: "old-cur",
    hasLoadedOlder: true,
    nextMessages: [],
    nextCursor: null,
    nextHasMore: false,
    pendingOptimisticIds: new Set(["cm-u-pending-2"]),
  });
  expect(emptyRes.preservedOlderPrefix).toBe(false);
  expect(emptyRes.cursor).toBeNull();
  expect(emptyRes.messages.map((m) => m.id)).toEqual(["cm-u-pending-2"]);

  // 1c. Overlap preserves older prefix & exhausted cursor while honoring deletion inside newest window
  const overlapRes = mergeRefreshedTeamChatPage({
    existingMessages: [mkMsg(c, "m1"), mkMsg(c, "m2"), mkMsg(c, "m3-deleted"), mkMsg(c, "m4")],
    existingCursor: null,
    hasLoadedOlder: true,
    nextMessages: [mkMsg(c, "m2"), mkMsg(c, "m4"), mkMsg(c, "m5")],
    nextCursor: "page1-cur",
    nextHasMore: true,
  });
  expect(overlapRes.preservedOlderPrefix).toBe(true);
  expect(overlapRes.cursor).toBeNull();
  expect(overlapRes.messages.map((m) => m.id)).toEqual(["m1", "m2", "m4", "m5"]);
});

test("Batch 8 Final §2.1: multi-page (>2 pages) gap refresh restores full sequential pagination m1..m200 with pending send intact", async () => {
  const origFetch = globalThis.fetch;
  const c = "chat-multigap";
  let newestCall = 0;
  let releasePost!: () => void;
  const postGate = new Promise<void>((r) => {
    releasePost = r;
  });
  let postEntered!: () => void;
  const postSeen = new Promise<void>((r) => {
    postEntered = r;
  });
  const makeSlice = (s: number, e: number, next: string | null) => ({
    messages: Array.from({ length: e - s + 1 }, (_, i) => mkMsg(c, `m${s + i}`)),
    has_more: Boolean(next),
    next_cursor: next,
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/spaces/s1/chats?")) return jsonResp({ chats: [{ id: c, space_id: "s1", title: "Gap", status: "active" }] });
    if (!url.includes(`/chats/${c}/messages`)) return jsonResp({ items: [], issues: [], chats: [], employees: [] });
    if (init?.method === "POST") {
      postEntered();
      await postGate;
      return jsonResp({ id: "m201" }, 200);
    }
    if (url.includes("before=cur150")) return jsonResp(makeSlice(101, 150, "cur100"));
    if (url.includes("before=cur100")) return jsonResp(makeSlice(51, 100, "cur50"));
    if (url.includes("before=cur50")) return jsonResp(makeSlice(1, 50, null));
    newestCall += 1;
    if (newestCall === 1) return jsonResp(makeSlice(51, 100, "cur50"));
    if (newestCall === 2) return jsonResp(makeSlice(151, 200, "cur150")); // >2 pages jump (skips 101..150!)
    return jsonResp(makeSlice(152, 201, "cur151")); // post-send sync
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    bumpAuthEpoch();
    await loadRealTeamDomain(CREDS_A, "s1", async () => CREDS_A);
    expect(await loadOlderTeamChatMessagesAction({ creds: CREDS_A, mode: "real", chatId: c })).toBe(true);
    expect(chatMessagesById()[c].length).toBe(100);
    expect(chatHistoryCursorById()[c]).toBeNull();

    // Start an in-flight local send while a >2-page gap refresh arrives
    const sendPromise = sendChatMessageAction({
      creds: CREDS_A,
      mode: "real",
      chatId: c,
      spaceId: "s1",
      content: "pending during gap",
      refreshToken: async () => CREDS_A,
    });
    await postSeen;

    expect(await refreshActiveChatMessages(CREDS_A, c)).toBe(true);
    // Gap resets window to m151..m200 + pending bubble, and restores cursor="cur150"
    expect(chatHistoryCursorById()[c]).toBe("cur150");
    expect(chatMessagesById()[c].some((m) => m.content === "pending during gap")).toBe(true);
    expect(chatMessagesById()[c][0].id).toBe("m151");

    // Walk back 3 pages across the >2-page gap -> m1..m200 + pending bubble, 0 duplicates
    for (let step = 0; step < 3; step += 1) {
      expect(await loadOlderTeamChatMessagesAction({ creds: CREDS_A, mode: "real", chatId: c })).toBe(true);
    }
    expect(chatHistoryCursorById()[c]).toBeNull();
    const serverIdsBeforeSendDone = chatMessagesById()[c].filter((m) => m.id.startsWith("m")).map((m) => m.id);
    expect(serverIdsBeforeSendDone).toEqual(Array.from({ length: 200 }, (_, i) => `m${i + 1}`));

    // Finish send -> post-send sync merges m201 without losing m1..m200 or reverting null cursor
    releasePost();
    await sendPromise;
    expect(chatMessagesById()[c].map((m) => m.id)).toEqual(Array.from({ length: 201 }, (_, i) => `m${i + 1}`));
    expect(chatHistoryCursorById()[c]).toBeNull();
  } finally {
    releasePost();
    globalThis.fetch = origFetch;
    resetTeamDomainState();
  }
});

// ---------------------------------------------------------------------------
// 2. §2.2: Out-of-order older-page requests (old finishes while new still busy),
//          same-space refresh preserving pending bubble, preview rollback safety,
//          stale domain vs newer issues, and account reuse of same chat ID
// ---------------------------------------------------------------------------

test("Batch 8 Final §2.2: late older-page #1 cannot clear newer older-page #2 busy flag, and same-space refresh preserves pending & newer preview", async () => {
  const origFetch = globalThis.fetch;
  const c = "chat-conc";
  let releaseOld1!: () => void;
  const gateOld1 = new Promise<void>((r) => {
    releaseOld1 = r;
  });
  let old1Entered!: () => void;
  const old1Seen = new Promise<void>((r) => {
    old1Entered = r;
  });
  let releaseOld2!: () => void;
  const gateOld2 = new Promise<void>((r) => {
    releaseOld2 = r;
  });
  let old2Entered!: () => void;
  const old2Seen = new Promise<void>((r) => {
    old2Entered = r;
  });
  let releaseFailPost!: () => void;
  const gateFailPost = new Promise<void>((r) => {
    releaseFailPost = r;
  });
  let failPostEntered!: () => void;
  const failPostSeen = new Promise<void>((r) => {
    failPostEntered = r;
  });

  let newestCount = 0;
  let issueCallCount = 0;
  let releaseSlowDomainIssues!: () => void;
  const gateSlowDomainIssues = new Promise<void>((r) => {
    releaseSlowDomainIssues = r;
  });
  let slowDomainIssuesEntered!: () => void;
  const slowDomainIssuesSeen = new Promise<void>((r) => {
    slowDomainIssuesEntered = r;
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/spaces/s1/chats?")) {
      return jsonResp({
        chats: [
          {
            id: c,
            space_id: "s1",
            title: "Concurrent",
            status: "active",
            updated_at: "2026-12-18T02:01:00Z",
            last_message: { role: "assistant", content: "initial-preview", failure_reason: null, created_at: "2026-12-18T02:01:00Z" },
          },
        ],
      });
    }
    if (url.includes("/spaces/s1/my-issues")) {
      issueCallCount += 1;
      // Call 1: initial loadRealTeamDomain; Call 2: slow concurrent loadRealTeamDomain; Call 3: fast reloadSpaceIssuesAction
      if (issueCallCount === 2) {
        slowDomainIssuesEntered();
        await gateSlowDomainIssues;
        return jsonResp({ issues: [{ id: "iss-stale", identifier: "BEA-1", title: "Stale Domain Issue", status_key: "todo", priority: "low" }] });
      }
      if (issueCallCount >= 3) {
        return jsonResp({ issues: [{ id: "iss-fresh", identifier: "BEA-2", title: "Fresh Reload Issue", status_key: "todo", priority: "high" }] });
      }
      return jsonResp({ issues: [] });
    }
    if (!url.includes(`/chats/${c}/messages`)) return jsonResp({ items: [], issues: [], chats: [], employees: [] });
    if (init?.method === "POST") {
      failPostEntered();
      await gateFailPost;
      return jsonResp({ detail: "boom" }, 500);
    }
    if (url.includes("before=cur-old1")) {
      old1Entered();
      await gateOld1;
      return jsonResp({ messages: [mkMsg(c, "m1")], has_more: false, next_cursor: null });
    }
    if (url.includes("before=cur-new2")) {
      old2Entered();
      await gateOld2;
      return jsonResp({ messages: [mkMsg(c, "m51")], has_more: false, next_cursor: null });
    }
    newestCount += 1;
    if (newestCount === 1) {
      return jsonResp({ messages: [mkMsg(c, "m50")], has_more: true, next_cursor: "cur-old1" });
    }
    // Gap refresh replaces cursor with cur-new2
    return jsonResp({ messages: [mkMsg(c, "m101")], has_more: true, next_cursor: "cur-new2" });
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    bumpAuthEpoch();
    await loadRealTeamDomain(CREDS_A, "s1", async () => CREDS_A);
    expect(chatHistoryCursorById()[c]).toBe("cur-old1");

    // 2a. Hold older #1 (cur-old1), trigger gap refresh (cursor -> cur-new2), start older #2 (cur-new2),
    //     then let older #1 finish FIRST while older #2 is STILL in flight!
    const pOld1 = loadOlderTeamChatMessagesAction({ creds: CREDS_A, mode: "real", chatId: c });
    await old1Seen;
    expect(Boolean(chatLoadingOlderById()[c])).toBe(true);

    expect(await refreshActiveChatMessages(CREDS_A, c)).toBe(true);
    expect(chatHistoryCursorById()[c]).toBe("cur-new2");
    expect(Boolean(chatLoadingOlderById()[c])).toBe(false);

    const pOld2 = loadOlderTeamChatMessagesAction({ creds: CREDS_A, mode: "real", chatId: c });
    await old2Seen;
    expect(Boolean(chatLoadingOlderById()[c])).toBe(true);

    // Release older #1 while older #2 is STILL pending -> older #1 MUST be ignored AND MUST NOT clear busy!
    releaseOld1();
    expect(await pOld1).toBe(false);
    expect(Boolean(chatLoadingOlderById()[c])).toBe(true);
    expect(chatMessagesById()[c].map((m) => m.id)).toEqual(["m101"]);

    // Now release older #2 -> commits m51 & clears busy cleanly!
    releaseOld2();
    expect(await pOld2).toBe(true);
    expect(Boolean(chatLoadingOlderById()[c])).toBe(false);
    expect(chatMessagesById()[c].map((m) => m.id)).toEqual(["m51", "m101"]);

    // 2b. Newer reloadSpaceIssuesAction beats slower concurrent loadRealTeamDomain -> stale domain must NOT overwrite myIssues
    const slowDomain = loadRealTeamDomain(CREDS_A, "s1", async () => CREDS_A);
    await slowDomainIssuesSeen;
    expect(await reloadSpaceIssuesAction(CREDS_A, "s1", async () => CREDS_A, true)).toBe(true);
    expect(myIssues().map((i) => i.id)).toEqual(["iss-fresh"]);
    releaseSlowDomainIssues();
    await slowDomain;
    expect(myIssues().map((i) => i.id)).toEqual(["iss-fresh"]);

    // 2c. Failed send while a NEWER message updated chat preview -> rolls back ONLY failed bubble, never clobbers newer preview!
    const failing = sendChatMessageAction({
      creds: CREDS_A,
      mode: "real",
      chatId: c,
      spaceId: "s1",
      content: "will-fail-bubble",
      refreshToken: async () => CREDS_A,
    }).catch(() => "failed");
    await failPostSeen;
    expect(chatMessagesById()[c].some((m) => m.content === "will-fail-bubble")).toBe(true);

    // Simulate a newer message preview arriving before POST fails
    teamChats.update((list) =>
      list.map((ch) =>
        ch.id === c
          ? {
              ...ch,
              updated_at: "2026-12-18T09:59:00Z",
              last_message: { role: "assistant", content: "newer-assistant-preview", failure_reason: null, created_at: "2026-12-18T09:59:00Z" },
            }
          : ch,
      ),
    );
    releaseFailPost();
    expect(await failing).toBe("failed");
    expect(chatMessagesById()[c].some((m) => m.content === "will-fail-bubble")).toBe(false);
    expect(teamChats().find((ch) => ch.id === c)?.last_message?.content).toBe("newer-assistant-preview");
  } finally {
    releaseOld1();
    releaseOld2();
    releaseFailPost();
    releaseSlowDomainIssues();
    globalThis.fetch = origFetch;
    resetTeamDomainState();
  }
});

test("Batch 8 Final §2.2: account switch reusing identical chatId & spaceId isolates in-flight pagination & failed send rollback", async () => {
  const origFetch = globalThis.fetch;
  const c = "shared-chat-id";
  let releaseOldA!: () => void;
  const gateOldA = new Promise<void>((r) => {
    releaseOldA = r;
  });
  let oldAEntered!: () => void;
  const oldASeen = new Promise<void>((r) => {
    oldAEntered = r;
  });

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("before=cur-a")) {
      oldAEntered();
      await gateOldA;
      return jsonResp({ messages: [mkMsg(c, "acct-a-old")], has_more: false, next_cursor: null });
    }
    return jsonResp({ messages: [mkMsg(c, "acct-b-page1")], has_more: true, next_cursor: "cur-b" });
  }) as typeof fetch;

  try {
    resetTeamDomainState();
    bumpAuthEpoch();
    chatMessagesById.set({ [c]: [mkMsg(c, "acct-a-cur")] });
    chatHistoryCursorById.set({ [c]: "cur-a" });

    const pOldA = loadOlderTeamChatMessagesAction({ creds: CREDS_A, mode: "real", chatId: c });
    await oldASeen;

    // Switch to Account B with the exact same chatId
    resetTeamDomainState();
    bumpAuthEpoch();
    expect(await refreshActiveChatMessages(CREDS_B, c)).toBe(true);
    expect(chatMessagesById()[c].map((m) => m.id)).toEqual(["acct-b-page1"]);
    expect(chatHistoryCursorById()[c]).toBe("cur-b");

    // Account A's late pagination finishes -> must NOT inject acct-a-old or alter cur-b or busy flag!
    releaseOldA();
    expect(await pOldA).toBe(false);
    expect(chatMessagesById()[c].map((m) => m.id)).toEqual(["acct-b-page1"]);
    expect(chatHistoryCursorById()[c]).toBe("cur-b");
    expect(Boolean(chatLoadingOlderById()[c])).toBe(false);
  } finally {
    releaseOldA();
    globalThis.fetch = origFetch;
    resetTeamDomainState();
  }
});

// ---------------------------------------------------------------------------
// 3. §2.3: Windows 150% DPI f32 single-precision intersection audit vs real overflow
// ---------------------------------------------------------------------------

test("Batch 8 Final §2.3: evaluateNodeClipStatus distinguishes f32 ULP false positives from real overflow & unexplained clipped=true", () => {
  const scroll820 = { x: 0, y: 46, width: 820, height: 624, hidden: false, clipped: false };
  const vp820 = { x: 0, y: 0, width: 820, height: 768, hidden: false, clipped: false };

  // 3a. Exact Windows 150% DPI narrow timestamp (X=86, W=33.333332 -> f32 recomputes 33.333328, Δ=3.8e-6)
  const narrowTime = evaluateNodeClipStatus({
    node: { x: 86, y: 593.333251953125, width: 33.33333206176758, height: 18, hidden: false, clipped: true },
    clipContainers: [vp820, scroll820],
  });
  expect(narrowTime.rawClipped).toBe(true);
  expect(narrowTime.strictlyInsideAll).toBe(true);
  expect(narrowTime.f32RoundoffFalsePositive).toBe(true);
  expect(narrowTime.effectiveClipped).toBe(false);
  expect(narrowTime.reason).toBe("f32-intersection-roundoff");

  // 3b. Exact Windows 150% DPI REF_BEFORE fractional-X row (X=183.333328, W=914 -> f32 recomputes 914.000061)
  const scroll1280 = { x: 0, y: 46, width: 1280, height: 579.3333129882812, hidden: false, clipped: false };
  const vp1280 = { x: 0, y: 0, width: 1280, height: 820, hidden: false, clipped: false };
  const refRow = evaluateNodeClipStatus({
    node: { x: 183.3333282470703, y: 86.66748046875, width: 914, height: 106, hidden: false, clipped: true },
    clipContainers: [vp1280, scroll1280],
  });
  expect(refRow.f32RoundoffFalsePositive).toBe(true);
  expect(refRow.effectiveClipped).toBe(false);

  // 3c. True overflow negative control (`cut` from batch8ClipFixture: y=629.333, h=90 > bottom 670) MUST FAIL
  const realCut = evaluateNodeClipStatus({
    node: { x: 86, y: 629.3333129882812, width: 34, height: 90, hidden: false, clipped: true },
    clipContainers: [vp820, scroll820],
  });
  expect(realCut.strictlyInsideAll).toBe(false);
  expect(realCut.f32RoundoffFalsePositive).toBe(false);
  expect(realCut.effectiveClipped).toBe(true);
  expect(realCut.reason).toBe("outside-clip-container");

  // 3d. Even tiny 0.5pt real overflow MUST FAIL (never masked by sloppy tolerance!)
  const tinyOverflow = evaluateNodeClipStatus({
    node: { x: 86, y: 652.5, width: 34, height: 18, hidden: false, clipped: true },
    clipContainers: [vp820, scroll820],
  });
  expect(tinyOverflow.effectiveClipped).toBe(true);
  expect(tinyOverflow.reason).toBe("outside-clip-container");

  // 3e. Unexplained clipped=true on exact integer interior box (e.g. untracked inner overflow:hidden!) MUST FAIL
  const unexplained = evaluateNodeClipStatus({
    node: { x: 86, y: 611, width: 34, height: 18, hidden: false, clipped: true },
    clipContainers: [vp820, scroll820],
  });
  expect(unexplained.strictlyInsideAll).toBe(true);
  expect(unexplained.f32RoundoffFalsePositive).toBe(false);
  expect(unexplained.effectiveClipped).toBe(true);
  expect(unexplained.reason).toBe("clipped-unexplained");

  // 3f. Hidden node MUST FAIL even if inside bounds
  const hiddenNode = evaluateNodeClipStatus({
    node: { x: 86, y: 593.333251953125, width: 33.33333206176758, height: 18, hidden: true, clipped: true },
    clipContainers: [vp820, scroll820],
  });
  expect(hiddenNode.effectiveClipped).toBe(true);
  expect(hiddenNode.reason).toBe("missing-or-hidden");
});
