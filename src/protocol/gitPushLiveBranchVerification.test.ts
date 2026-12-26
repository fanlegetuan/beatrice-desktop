/**
 * INPUT:  `batch7SupplementalGitHarness.tsx`, `batch7ShortcutReloadHarness.tsx`, and
 *         `sanitizeShortcutOverrides` / `setShortcutOverrideAction` from `settingsP1Store.ts`.
 * OUTPUT: Deep edge regression tests for Batch 7 final wrap-up:
 *         1. Standalone Push button live repo branch verification (external drift, detached HEAD, unchanged).
 *         2. Mid-read races during pre-push `fetchReviewEvidence`: switch to B (no B pollution),
 *            account switch (no cross-account toast), read HTTP 500 failure (committed, no push, no commit retry),
 *            and stale response returning after live branch already drifted.
 *         3. Shortcut whole-set sanitization cascade resolution, 3-way rotation, and live keyboard dispatch
 *            after chain/swap persistence + account switch + re-hydration.
 * POS:    Permanent protocol & headless UI E2E suite (`src/protocol/`). In-memory mocks only; zero real Git push.
 */
import { expect, open, test } from "nsh/test";
import {
  resetAllShortcutOverrides,
  sanitizeShortcutOverrides,
} from "../state/settingsP1Store";

type App = Awaited<ReturnType<typeof open>>;
const LINUX_OPTS = { platform: "linux", width: 1280, height: 820, colorScheme: "dark" } as const;

function gitState(app: App) {
  const raw = app.texts().find((t) => /^\{"userId":/.test(t));
  if (!raw) throw new Error("Missing b7-supp-state");
  return JSON.parse(raw) as {
    userId: string | null;
    activeWorkspaceId: string;
    reviewBranch: string;
    pendingCount: number;
    pendingTags: string[];
    writeRequests: Array<{ ws: string; op: string; ref: string; includeUnstaged: boolean }>;
    lastOp: {
      seq: number;
      kind: string;
      status: string;
      reason?: string;
      committed: boolean;
      pushed: boolean;
    } | null;
  };
}

function reloadState(app: App) {
  const raw = app.texts().find((t) => /^\{"focused":/.test(t));
  if (!raw) throw new Error("Missing b7-shortcut-reload-state");
  return JSON.parse(raw) as {
    focused: boolean;
    commandPaletteOpen: boolean;
    leftSidebarCollapsed: boolean;
    paletteCombo: string | null;
    searchCombo: string | null;
    toggleSidebarCombo: string | null;
    overrides: Record<string, string | null>;
    lastStoredOverrides: Record<string, string | null> | null;
  };
}

test("Batch7 Final (1): Standalone Push button re-verifies live repo branch (external drift, detached, unchanged)", async () => {
  await using app = await open("./fixtures/batch7SupplementalGitHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-push-btn");

  // 1) External branch drift without UI sync -> standalone Push aborts with 0 push RPCs
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-rebased", liveAlso: false });
  expect(gitState(app).reviewBranch).toBe("feat/alpha-only");
  await app.press("id:rsb-diff-push-btn");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.kind === "push" && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    kind: "push",
    status: "aborted",
    reason: "branch-changed",
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(0);
  // UI safely reflects fresh branch after abort
  expect(gitState(app).reviewBranch).toBe("feat/alpha-rebased");

  // 2) Detached HEAD without UI sync -> standalone Push aborts with 0 push RPCs
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "", liveAlso: false });
  const seqBeforeDetached = gitState(app).lastOp!.seq;
  if (!app.shows("id:rsb-diff-push-btn")) {
    await app.press("id:rsb-diff-commit-trigger");
    await app.waitFor("id:rsb-diff-push-btn");
  }
  await app.press("id:rsb-diff-push-btn");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return (op?.seq ?? 0) > seqBeforeDetached && op?.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    kind: "push",
    status: "aborted",
    reason: "missing-branch",
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(0);

  // 3) Unchanged branch -> standalone Push executes exactly 1 push to ws-git-a
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-only", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");
  const seqBeforeOk = gitState(app).lastOp!.seq;
  if (!app.shows("id:rsb-diff-push-btn")) {
    await app.press("id:rsb-diff-commit-trigger");
    await app.waitFor("id:rsb-diff-push-btn");
  }
  await app.press("id:rsb-diff-push-btn");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return (op?.seq ?? 0) > seqBeforeOk && op?.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({ kind: "push", status: "completed", pushed: true });
  expect(gitState(app).writeRequests).toEqual([
    { ws: "ws-git-a", op: "push", ref: "refs/heads/feat/alpha-only:refs/heads/feat/alpha-only", includeUnstaged: false },
  ]);
});

test("Batch7 Final (2): Pre-push fetchReviewEvidence mid-read races (switch to B, account switch, HTTP 500 failure, stale response)", async () => {
  await using app = await open("./fixtures/batch7SupplementalGitHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");

  // 1) Read failure (HTTP 500) during pre-push verification -> committed, 0 pushes, NO commit retry, clear warning toast
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-verify-fail");
  await app.host.send("set-evidence-fail", true);
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.kind === "commit-push" && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "branch-verify-failed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toEqual([
    { ws: "ws-git-a", op: "commit", ref: "", includeUnstaged: true },
  ]);
  expect(app.texts().some((t) => t.includes("已提交变更") && t.includes("无法核实当前仓库分支状态"))).toBe(true);

  // 2) Switch to B DURING pre-push review_evidence read -> 0 pushes, ZERO contamination of B's branch
  await app.host.send("clear-writes", true);
  await app.type("id:rsb-diff-commit-msg", "commit-switch-during-read");
  await app.host.send("hold", "ws-git-a:review_evidence");
  const seqBeforeSwitch = gitState(app).lastOp!.seq;
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingTags.includes("ws-git-a:review_evidence"));
  const opSwitchSeq = gitState(app).lastOp!.seq;
  expect(opSwitchSeq).toBeGreaterThan(seqBeforeSwitch);

  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b" && gitState(app).reviewBranch === "feat/beta-only");
  await app.host.send("release", "ws-git-a:review_evidence");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === opSwitchSeq && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "workspace-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);
  expect(gitState(app).activeWorkspaceId).toBe("ws-git-b");
  expect(gitState(app).reviewBranch).toBe("feat/beta-only");

  // 3) Stale review_evidence returning old branch after live UI already drifted -> 0 pushes, live branch NOT rolled back
  await app.host.send("clear-writes", true);
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-a" && gitState(app).reviewBranch === "feat/alpha-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-stale-read");
  await app.host.send("hold", "ws-git-a:review_evidence");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingTags.includes("ws-git-a:review_evidence"));
  const opStaleSeq = gitState(app).lastOp!.seq;

  // Live UI updates to a newer branch BEFORE the held old review_evidence (capturing feat/alpha-only) returns
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-newer", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-newer");

  await app.host.send("release", "ws-git-a:review_evidence");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === opStaleSeq && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "branch-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);
  expect(gitState(app).reviewBranch).toBe("feat/alpha-newer");

  // 4) Switch account DURING pre-push review_evidence read -> 0 pushes, auth-changed, no cross-account toast
  await app.host.send("clear-writes", true);
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-only", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");
  await app.type("id:rsb-diff-commit-msg", "commit-auth-during-read");
  await app.host.send("hold", "ws-git-a:review_evidence");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingTags.includes("ws-git-a:review_evidence"));
  const opAuthSeq = gitState(app).lastOp!.seq;

  await app.host.send("switch-account", "b");
  await app.waitUntil(() => gitState(app).userId === "user-beta");
  await app.host.send("release", "ws-git-a:review_evidence");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === opAuthSeq && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "auth-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);
});

test("Batch7 Final (3): Shortcut whole-set sanitization cascade conflicts, 3-way rotation & alias normalization", () => {
  resetAllShortcutOverrides();
  for (const os of ["linux", "windows", "macos"] as const) {
    // 1) 3-way rotation of overlapping app defaults preserved completely
    const rotation = {
      "toggle-sidebar": "Mod+F",
      "find-in-page": "Mod+N",
      "new-maker": "Mod+B",
    };
    expect(sanitizeShortcutOverrides(rotation, os)).toEqual(rotation);

    // 2) Cascade conflict: find-in-page illegally takes new-maker's default Mod+N,
    //    while solo-sidebar-search takes find-in-page's Mod+F -> dropping find-in-page
    //    restores Mod+F, which must cascade and drop solo-sidebar-search too!
    expect(
      sanitizeShortcutOverrides(
        {
          "find-in-page": "Mod+N",
          "solo-sidebar-search": "Mod+F",
        },
        os,
      ),
    ).toEqual({});

    // 3) Priority conflict between two custom overrides: higher-priority toggle-sidebar keeps Mod+/,
    //    conflicting find-in-page drops cleanly back to default Mod+F, while solo-sidebar-search keeps Mod+Shift+9
    expect(
      sanitizeShortcutOverrides(
        {
          "toggle-sidebar": "Mod+/",
          "find-in-page": "Mod+/",
          "solo-sidebar-search": "Mod+Shift+9",
        },
        os,
      ),
    ).toEqual({
      "toggle-sidebar": "Mod+/",
      "solo-sidebar-search": "Mod+Shift+9",
    });
  }

  // 4) Platform alias swap on Linux/Windows: Ctrl+F <-> Control+B preserved cleanly & canonicalized
  expect(
    sanitizeShortcutOverrides(
      { "toggle-sidebar": "ctrl+f", "find-in-page": "Control+b" },
      "linux",
    ),
  ).toEqual({
    "toggle-sidebar": "Ctrl+F",
    "find-in-page": "Ctrl+B",
  });
});

test("Batch7 Final (4): Live keymap dispatch honors rotated Mod+/ <-> Mod+B <-> Mod+K after account switch & re-hydration", async () => {
  await using app = await open("./fixtures/batch7ShortcutReloadHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-search-shortcut-badge");

  await app.host.send("apply-swap-and-reload", {
    owner: "b7-final-swap-owner",
    otherOwner: "b7-final-other-owner",
    mode: "swap",
  });
  await app.waitUntil(
    () =>
      reloadState(app).paletteCombo === "Mod+/" &&
      reloadState(app).searchCombo === "Mod+B" &&
      reloadState(app).toggleSidebarCombo === "Mod+K",
  );
  expect(reloadState(app).lastStoredOverrides).toEqual({
    "command-palette": "Mod+/",
    "solo-sidebar-search": "Mod+B",
    "toggle-sidebar": "Mod+K",
  });
  expect(reloadState(app).overrides).toEqual({
    "command-palette": "Mod+/",
    "solo-sidebar-search": "Mod+B",
    "toggle-sidebar": "Mod+K",
  });

  // Swapped dispatch: Ctrl+/ now opens Command Palette (NOT sidebar search)
  await app.keyboard.press("ctrl+/");
  await app.waitUntil(() => reloadState(app).commandPaletteOpen === true);
  expect(reloadState(app).focused).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => reloadState(app).commandPaletteOpen === false);

  // Swapped dispatch: Ctrl+B now focuses Sidebar Search (NOT toggle sidebar)
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => reloadState(app).focused === true);
  expect(reloadState(app).leftSidebarCollapsed).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => reloadState(app).focused === false);

  // Swapped dispatch: Ctrl+K now collapses Left Sidebar (NOT search / palette)
  await app.keyboard.press("ctrl+k");
  await app.waitUntil(() => reloadState(app).leftSidebarCollapsed === true);
  expect(reloadState(app).focused).toBe(false);
  expect(reloadState(app).commandPaletteOpen).toBe(false);
});
