/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff007WorkspaceGitStatusHarness.tsx`
 *         in Real mode with controllable deferred/failing Execution Node RPCs (`review_evidence`,
 *         `git_status`, `worktree_detect`, `worktree_branches`, `fs_list`).
 * OUTPUT: End-to-end UI regression tests verifying every `DIFF-007` Workspace Git Status race:
 *         1. Out-of-order A (Git) -> B (non-Git): delay A's RPCs, switch to non-Git B, resolve B
 *            first, then release A -> zero stale leakage into branch, Files panel, or Diff panel.
 *         2. Rapid A -> B -> A: stale A#1 delayed, B settles, switch back to A (A#2 resolves v2),
 *            then release stale A#1 (v1) -> monotonic sequence guards keep v2 intact across branch,
 *            Files panel, and Diff panel.
 *         3. Failure responses: current workspace HTTP 500 clears stale state and renders error cleanly;
 *            delayed failure from departing workspace B NEVER wipes valid Git state on active A.
 *         4. Account switch / sign-out (`bumpAuthEpoch`) discards in-flight Git/Worktree/Files responses.
 * POS:    Permanent `DIFF-007` out-of-order Git status & UI E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

interface Diff007Probe {
  activeWorkspaceId: string;
  rightSidebarTab: string;
  reviewBranch: string;
  reviewIsGitRepo: boolean;
  reviewDisabledReason: string | null;
  reviewUnstagedFiles: string[];
  gitStatusPaths: string[];
  filesEntryNames: string[];
  filesLoadError: string | null;
  wtIsGitRepo: boolean | null;
  wtCurrentBranch: string | null;
  wtBranches: string[];
  wtBranch: string;
  pendingCount: number;
  pendingTags: string[];
  settledCount: number;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Diff007Probe {
  for (const t of app.texts()) {
    if (t.startsWith('{"activeWorkspaceId":')) {
      return JSON.parse(t) as Diff007Probe;
    }
  }
  throw new Error("diff007-probe not found");
}

test("DIFF-007 (1): Out-of-order Git A -> non-Git B (delay A, resolve B first, release A) has zero branch/files/diff leakage", async () => {
  await using app = await open("./fixtures/diff007WorkspaceGitStatusHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-ws-ws-git-a");
  await app.waitFor("id:solo-ws-ws-nongit-b");

  // Hold all RPCs for Git workspace A, then click ws-git-a to initiate A's Git/Files/Worktree loads
  await app.host.send("hold", "ws-git-a:*");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => readProbe(app).pendingCount >= 4);

  // Switch to non-Git workspace B via real sidebar click (B is NOT held, so B resolves first!)
  await app.press("id:solo-ws-ws-nongit-b");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-nongit-b" &&
      readProbe(app).filesEntryNames.includes("notes-nongit-b.txt") &&
      readProbe(app).wtIsGitRepo === false &&
      readProbe(app).reviewDisabledReason === "non-git",
  );

  // Verify Diff panel shows non-Git state, zero branch, zero git status files
  await app.waitFor("id:right-sidebar-diff-empty");
  expect(app.shows("id:solo-header-branch-btn")).toBe(false);
  expect(readProbe(app).reviewBranch).toBe("");
  expect(readProbe(app).gitStatusPaths).toEqual([]);
  expect(readProbe(app).wtBranches).toEqual([]);
  expect(readProbe(app).wtCurrentBranch).toBeNull();

  // NOW release all delayed RPCs from Git workspace A!
  const beforeReleaseSettled = readProbe(app).settledCount;
  await app.host.send("release", "ws-git-a:*");
  await app.waitUntil(
    () => readProbe(app).pendingCount === 0 && readProbe(app).settledCount >= beforeReleaseSettled + 4,
  );

  // Branch, Diff panel, and Files panel MUST remain strictly non-Git B with ZERO A leakage!
  const afterRelease = readProbe(app);
  expect(afterRelease.activeWorkspaceId).toBe("ws-nongit-b");
  expect(afterRelease.reviewIsGitRepo).toBe(false);
  expect(afterRelease.reviewBranch).toBe("");
  expect(afterRelease.reviewDisabledReason).toBe("non-git");
  expect(afterRelease.reviewUnstagedFiles).toEqual([]);
  expect(afterRelease.gitStatusPaths).toEqual([]);
  expect(afterRelease.wtIsGitRepo).toBe(false);
  expect(afterRelease.wtCurrentBranch).toBeNull();
  expect(afterRelease.wtBranches).toEqual([]);
  expect(afterRelease.filesEntryNames).toEqual(["notes-nongit-b.txt"]);
  expect(app.shows("id:right-sidebar-diff-empty")).toBe(true);
  expect(app.shows("id:solo-header-branch-btn")).toBe(false);

  // Switch Right Sidebar to Files tab and verify ONLY non-Git B's file appears on screen
  await app.host.send("set-rsb-tab", "files");
  await app.waitUntil(() => app.texts().includes("notes-nongit-b.txt"));
  expect(app.texts()).not.toContain("alpha-only.ts");
  expect(app.texts()).not.toContain("feat/alpha-only");
});

test("DIFF-007 (2): Rapid A -> B -> A discards delayed stale A#1, plus failure isolation & authEpoch guard", async () => {
  await using app = await open("./fixtures/diff007WorkspaceGitStatusHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-ws-ws-git-a");
  await app.waitFor("id:solo-ws-ws-nongit-b");

  // 1. Start stale A#1 with v1 payload and hold it
  await app.host.send("set-variant-a", { branch: "feat/alpha-stale-v1", file: "stale-v1.ts" });
  await app.host.send("hold", "ws-git-a:*");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => readProbe(app).pendingCount >= 4);

  // 2. Switch to non-Git B (B settles cleanly)
  await app.press("id:solo-ws-ws-nongit-b");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-nongit-b" &&
      readProbe(app).filesEntryNames.includes("notes-nongit-b.txt"),
  );

  // 3. Unhold FUTURE A requests WITHOUT releasing pending stale A#1, switch back to A -> A#2 resolves v2!
  await app.host.send("set-variant-a", { branch: "feat/alpha-v2", file: "fresh-v2.ts" });
  await app.host.send("unhold", "ws-git-a:*");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-git-a" &&
      readProbe(app).reviewBranch === "feat/alpha-v2" &&
      readProbe(app).filesEntryNames.includes("fresh-v2.ts") &&
      readProbe(app).wtCurrentBranch === "feat/alpha-v2",
  );
  // Stale A#1 is STILL pending while activeWorkspaceId === "ws-git-a"! Now release stale A#1 (v1):
  expect(readProbe(app).pendingCount).toBeGreaterThanOrEqual(4);
  const beforeStaleA1Release = readProbe(app).settledCount;
  await app.host.send("release", "ws-git-a:*");
  await app.waitUntil(
    () => readProbe(app).pendingCount === 0 && readProbe(app).settledCount >= beforeStaleA1Release + 4,
  );

  // Monotonic seq guard MUST reject stale A#1 even though activeWorkspaceId === "ws-git-a"!
  await app.waitFor("id:rsb-diff-file-card-0");
  expect(readProbe(app).reviewBranch).toBe("feat/alpha-v2");
  expect(readProbe(app).gitStatusPaths).toEqual(["fresh-v2.ts"]);
  expect(readProbe(app).filesEntryNames).toEqual(["fresh-v2.ts"]);
  expect(readProbe(app).wtCurrentBranch).toBe("feat/alpha-v2");
  expect(app.texts()).toContain("feat/alpha-v2");
  expect(app.texts()).not.toContain("feat/alpha-stale-v1");

  // 4. Failure response on current workspace B clears stale A state & renders error cleanly
  await app.host.send("set-fail-workspace", { ws: "ws-nongit-b", fail: true });
  await app.press("id:solo-ws-ws-nongit-b");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-nongit-b" &&
      Boolean(readProbe(app).reviewDisabledReason) &&
      Boolean(readProbe(app).filesLoadError),
  );
  expect(readProbe(app).reviewBranch).toBe("");
  expect(readProbe(app).gitStatusPaths).toEqual([]);
  expect(readProbe(app).filesEntryNames).toEqual([]);
  expect(readProbe(app).wtCurrentBranch).toBeNull();
  expect(app.shows("id:right-sidebar-diff-empty")).toBe(true);

  // 5. Delayed failure from B released AFTER switching back to healthy Git A MUST NOT wipe A!
  await app.host.send("hold", "ws-nongit-b:*");
  await app.host.send("select-ws", "ws-nongit-b");
  await app.waitUntil(() => readProbe(app).pendingCount >= 3);

  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-git-a" &&
      readProbe(app).reviewBranch === "feat/alpha-v2" &&
      readProbe(app).filesEntryNames.includes("fresh-v2.ts"),
  );

  const settledBeforeFailRelease = readProbe(app).settledCount;
  await app.host.send("release", "ws-nongit-b:*");
  await app.waitUntil(
    () => readProbe(app).pendingCount === 0 && readProbe(app).settledCount >= settledBeforeFailRelease + 3,
  );

  // Healthy Git A remains 100% intact after B's delayed HTTP 500 settles!
  const afterLateError = readProbe(app);
  expect(afterLateError.activeWorkspaceId).toBe("ws-git-a");
  expect(afterLateError.reviewIsGitRepo).toBe(true);
  expect(afterLateError.reviewBranch).toBe("feat/alpha-v2");
  expect(afterLateError.reviewDisabledReason).toBeNull();
  expect(afterLateError.gitStatusPaths).toEqual(["fresh-v2.ts"]);
  expect(afterLateError.filesEntryNames).toEqual(["fresh-v2.ts"]);
  expect(afterLateError.filesLoadError).toBeNull();
  expect(afterLateError.wtCurrentBranch).toBe("feat/alpha-v2");

  // 6. Account epoch bump while Git A reload is in flight discards late stale response
  await app.host.send("set-variant-a", { branch: "feat/should-be-dropped", file: "dropped.ts" });
  await app.host.send("hold", "ws-git-a:*");
  await app.host.send("refresh-review");
  await app.waitUntil(() => readProbe(app).pendingCount >= 2);
  await app.host.send("bump-epoch");
  const beforeEpochRelease = readProbe(app).settledCount;
  await app.host.send("release", "ws-git-a:*");
  await app.waitUntil(
    () => readProbe(app).pendingCount === 0 && readProbe(app).settledCount >= beforeEpochRelease + 2,
  );
  expect(readProbe(app).reviewBranch).not.toBe("feat/should-be-dropped");
  expect(readProbe(app).gitStatusPaths).not.toContain("dropped.ts");
});
