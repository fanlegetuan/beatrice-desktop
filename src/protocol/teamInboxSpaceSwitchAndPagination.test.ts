/**
 * Batch 14 E2E UI & contract regression suite for I01, I02, and I03:
 *   - I01: Real `TeamInboxPane` Space A -> Space B archived/snoozed race, late response drop,
 *          logout/re-login isolation, and unmount AbortController cleanup.
 *   - I02: D-2291 filter switch cancels/ignores slow fetch without stale error; D-1855 60-item
 *          first-screen 20-row windowing & pagination to `acc-通知 00`; D-1856 live SSE insert
 *          preserves existing row object references and active selection.
 *   - I03: D-1857 click row 1 + 5x ArrowDown -> highlight, accessibility selected, detail
 *          title, and archive/undo target all align on row 6 even when row 1's detail returns late.
 */
import { expect, open, test } from "nsh/test";

function summaryText(app: { texts(): string[] }): string {
  return app.texts().find((t) => t.startsWith("sp=")) ?? "";
}

test("I01 real UI: Space A archived/snoozed pending -> switch Space B -> release A -> Space B UI intact + logout & unmount abort", async () => {
  await using app = await open("./fixtures/batch14InboxHarness.tsx", {
    width: 1180,
    height: 760,
    reducedMotion: true,
  });

  // 1) Archived race: Space A archived request stays pending -> switch to Space B -> B loads -> release A
  await app.press("id:h-setup-i01-archived");
  await app.waitFor("id:team-inbox-view-archived");
  await app.press("id:team-inbox-view-archived");
  await app.waitFor("id:team-inbox-loading");

  // Switch to Space B while Space A's archived request is still in-flight
  await app.press("id:h-switch-space-b");
  await app.waitFor("id:team-inbox-row-title-b-iss-arch-1");
  expect(app.shows("id:team-inbox-load-more-btn")).toBe(true);
  expect(app.shows("id:team-inbox-error")).toBe(false);

  // Release Space A's late response (note: AbortController already aborted it on space switch!)
  await app.press("id:h-release-stale-a-archived");
  await app.wait(60);

  // Space B archived item & cursor must remain intact and stale Space A item must NOT appear
  expect(app.shows("id:team-inbox-row-title-b-iss-arch-1")).toBe(true);
  expect(app.shows("id:team-inbox-row-title-stale-a-iss")).toBe(false);
  expect(summaryText(app)).toContain("cur=b-arch-cur-2");
  expect(summaryText(app)).toContain("aborted=1");

  // 2) Snoozed race: switch back to Space A, open snoozed (held), switch to Space B, release A
  await app.press("id:h-switch-space-a");
  await app.waitUntil(() => summaryText(app).startsWith("sp=space-A|"));
  await app.press("id:team-inbox-view-snoozed");
  await app.waitFor("id:team-inbox-loading");

  await app.press("id:h-switch-space-b");
  await app.waitFor("id:team-inbox-row-title-b-iss-snz-1");
  await app.press("id:h-release-stale-a-snoozed");
  await app.wait(60);

  expect(app.shows("id:team-inbox-row-title-b-iss-snz-1")).toBe(true);
  expect(app.shows("id:team-inbox-row-title-stale-a-snz-iss")).toBe(false);

  // 3) Logout / re-login into Account B while Space A pending: zero cross-account residue
  await app.press("id:h-setup-i01-archived");
  await app.press("id:team-inbox-view-archived");
  await app.waitFor("id:team-inbox-loading");
  await app.press("id:h-logout-relogin-b");
  await app.waitUntil(() => summaryText(app).startsWith("sp=space-B|"));
  await app.press("id:h-release-stale-a-archived");
  await app.wait(60);
  expect(app.shows("id:team-inbox-row-title-stale-a-iss")).toBe(false);

  // 4) Unmount while pending aborts cleanly
  await app.press("id:h-setup-i01-archived");
  await app.press("id:team-inbox-view-archived");
  await app.waitFor("id:team-inbox-loading");
  await app.press("id:h-unmount-inbox");
  await app.waitUntil(() => summaryText(app).includes("aborted=1"));
  expect(summaryText(app)).toContain("aborted=1");
});

test("I02 (D-1855 / D-1856 / D-2291): 60-item first-screen windowing, pagination to acc-通知 00, live merge identity, and filter switch abort", async () => {
  await using app = await open("./fixtures/batch14InboxHarness.tsx", {
    width: 1180,
    height: 760,
    reducedMotion: true,
  });

  await app.press("id:h-setup-i02-60");
  await app.waitFor("id:team-inbox-item-space-A-iss-59");

  // D-1855: Initial window renders 20 rows (59..40); oldest item acc-通知 00 is NOT yet rendered
  expect(app.shows("id:team-inbox-item-space-A-iss-59")).toBe(true);
  expect(app.shows("id:team-inbox-item-space-A-iss-40")).toBe(true);
  expect(app.shows("id:team-inbox-item-space-A-iss-39")).toBe(false);
  expect(app.shows("id:team-inbox-item-space-A-iss-00")).toBe(false);
  expect(app.shows("id:team-inbox-load-more-main-btn")).toBe(true);

  // Select row 54, inject live SSE notification -> existing row ref preserved & selection stays on 54 (D-1856)
  await app.press("id:team-inbox-item-space-A-iss-54");
  await app.waitUntil(() => app.value("id:team-issue-title-input") === "acc-通知 54");
  await app.press("id:h-inject-live-sse");
  await app.waitFor("id:team-inbox-item-space-A-iss-live");
  expect(summaryText(app)).toContain("ref=same-ref");
  expect(summaryText(app)).toContain("iss=space-A-iss-54");
  expect(app.accessibility("id:team-inbox-item-space-A-iss-54")?.selected).toBe(true);

  // Page through windowed buffer (20 -> 40 -> 60) + fetch page 2 (cursor=page-2) until acc-通知 00 is visible
  await app.press("id:team-inbox-load-more-main-btn");
  await app.waitFor("id:team-inbox-item-space-A-iss-21");
  await app.press("id:team-inbox-load-more-main-btn");
  await app.waitFor("id:team-inbox-item-space-A-iss-10");
  await app.press("id:team-inbox-load-more-main-btn");
  await app.waitFor("id:team-inbox-item-space-A-iss-00");
  expect(app.texts()).toContain("acc-通知 00");

  // D-2291: Toggle unread filter (held in-flight) -> quickly clear back to all -> release stale unread error
  await app.press("id:team-inbox-filter-trigger");
  await app.waitFor("id:team-inbox-filter-unread");
  await app.press("id:team-inbox-filter-unread");
  await app.wait(40);
  await app.press("id:team-inbox-filter-all");
  await app.waitFor("id:team-inbox-item-space-A-iss-all");
  await app.press("id:h-release-unread-error");
  await app.wait(60);

  // Underlying AbortController cancelled the unread fetch; no stale error banner shown; fresh "all" result wins
  expect(summaryText(app)).toContain("aborted=1");
  expect(app.shows("id:team-inbox-error")).toBe(false);
  expect(app.shows("id:team-inbox-item-space-A-iss-all")).toBe(true);
});

test("I03 (D-1857): click row 1 + 5x ArrowDown -> highlight, detail title, and archive/undo all target row 6 even with slow row-1 detail", async () => {
  await using app = await open("./fixtures/batch14InboxHarness.tsx", {
    width: 1180,
    height: 760,
    reducedMotion: true,
  });

  await app.press("id:h-setup-i03-kbd");
  await app.waitFor("id:team-inbox-item-space-A-iss-01");

  // Click row 1 (its detail fetch is intentionally slow/held)
  await app.press("id:team-inbox-item-space-A-iss-01");
  await app.wait(30);

  // Press ArrowDown 5 times -> lands on row 6 (`space-A-iss-06` / `键盘项 6`)
  for (let i = 0; i < 5; i++) {
    await app.keyboard.press("down");
  }
  await app.waitUntil(() => app.value("id:team-issue-title-input") === "键盘项 6");
  expect(app.accessibility("id:team-inbox-item-space-A-iss-06")?.selected).toBe(true);
  expect(app.accessibility("id:team-inbox-item-space-A-iss-01")?.selected).not.toBe(true);

  // Late row-1 detail response arrives (or was aborted) -> MUST NOT overwrite row 6 detail!
  await app.press("id:h-release-slow-detail-1");
  await app.wait(60);
  expect(app.value("id:team-issue-title-input")).toBe("键盘项 6");
  expect(summaryText(app)).toContain("iss=space-A-iss-06");

  // Archive row 6 with keyboard `e` -> advances focus cleanly to row 7 (`键盘项 7`)
  await app.keyboard.press("e");
  await app.waitFor("id:team-inbox-undo-bar");
  expect(app.shows("id:team-inbox-item-space-A-iss-06")).toBe(false);
  expect(app.value("id:team-issue-title-input")).toBe("键盘项 7");

  // Keyboard navigation continues working seamlessly (down -> row 8)
  await app.keyboard.press("down");
  await app.waitUntil(() => app.value("id:team-issue-title-input") === "键盘项 8");

  // Undo restores row 6 cleanly
  await app.press("id:team-inbox-undo-btn");
  await app.waitFor("id:team-inbox-item-space-A-iss-06");
});

test("I01 state-layer A -> B -> A and same-space double-load sequencing (no credentials logged)", async () => {
  const { activeSpaceId, credentials, connectionMode } = await import("../state/app/coreSignals");
  const {
    archivedInboxItems,
    archivedInboxCursor,
    manageInboxP2Action,
    resetIssuesInboxP2State,
  } = await import("../state/teamP2/issuesInboxP2Store");
  const origFetch = globalThis.fetch;
  const origSpace = activeSpaceId();
  const origCreds = credentials();
  const origMode = connectionMode();

  const creds = {
    controlPlaneUrl: "https://cp.local.test",
    userId: "u-aba",
    username: "aba",
    displayName: "ABA",
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: "synthetic-aba",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  let releaseFirstA!: (r: Response) => void;
  const firstAPromise = new Promise<Response>((res) => {
    releaseFirstA = res;
  });
  let reqCount = 0;
  globalThis.fetch = (async (input: string | URL | { url: string }) => {
    reqCount += 1;
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (reqCount === 1) {
      return await firstAPromise;
    }
    const label = u.includes("/spaces/B/") ? "spaceB-cur" : "spaceA-second";
    return new Response(
      JSON.stringify({
        items: [{ id: label, issue_id: `${label}-iss` }],
        next_cursor: `${label}-cursor`,
        has_more: true,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    resetIssuesInboxP2State();
    connectionMode.set("real");
    credentials.set(creds);
    activeSpaceId.set("A");

    // 1st request for Space A stays pending (simulated out-of-order network ignoring AbortSignal)
    const pA1 = manageInboxP2Action("real", creds, { kind: "load-archived", spaceId: "A" });
    // Switch to B and finish B
    activeSpaceId.set("B");
    await manageInboxP2Action("real", creds, { kind: "load-archived", spaceId: "B" });
    expect(archivedInboxItems().map((x) => x.id)).toEqual(["spaceB-cur"]);

    // Switch back to A and finish 2nd A
    activeSpaceId.set("A");
    await manageInboxP2Action("real", creds, { kind: "load-archived", spaceId: "A" });
    expect(archivedInboxItems().map((x) => x.id)).toEqual(["spaceA-second"]);
    expect(archivedInboxCursor()).toBe("spaceA-second-cursor");

    // Release 1st Space A late response -> MUST be ignored as stale!
    releaseFirstA(
      new Response(
        JSON.stringify({
          items: [{ id: "spaceA-first-stale", issue_id: "stale-iss" }],
          next_cursor: "stale-cursor",
          has_more: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const rA1 = await pA1;
    expect(rA1.stale).toBe(true);
    expect(archivedInboxItems().map((x) => x.id)).toEqual(["spaceA-second"]);
    expect(archivedInboxCursor()).toBe("spaceA-second-cursor");
  } finally {
    globalThis.fetch = origFetch;
    resetIssuesInboxP2State();
    activeSpaceId.set(origSpace);
    credentials.set(origCreds);
    connectionMode.set(origMode);
  }
});
