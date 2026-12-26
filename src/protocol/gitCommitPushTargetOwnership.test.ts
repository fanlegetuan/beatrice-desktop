/**
 * INPUT:  Batch 7 supplemental Git write/draft fixtures (`batch7SupplementalGitHarness.tsx`),
 *         sidebar search & Settings keybinding fixture (`diff004SidebarSearchParityHarness.tsx`),
 *         and pure functions from `gitReviewActions.ts`, `gitCommitDraftStore.ts`, `settingsP1Store.ts`.
 * OUTPUT: Permanent deterministic regression suite verifying all 3 Batch 7 supplemental fixes:
 *         1. Cross-workspace Git commit/push target ownership (stay A, A->B, A->B->A, branch change,
 *            detached/missing branch without guessing "main", commit failure, account switch/logout).
 *         2. Per-account & per-workspace commit draft + includeUnstaged + late suggest/commit callback isolation.
 *         3. Platform-unified physical shortcut conflict detection, modifier ordering, casing, unbind,
 *            single-reset conflict guard, legacy config sanitization, and macOS Ctrl vs Cmd distinction.
 * POS:    Permanent protocol & headless UI E2E suite (`src/protocol/`). Strictly in-memory mocks; zero real Git push.
 */
import { expect, open, test } from "nsh/test";
import { formatShortcutCombo } from "../components/ui/AppTooltip";
import {
  captureGitCommitDraftToken,
  clearGitCommitMessageIfTokenCurrent,
  getGitCommitDraft,
  resetAllGitCommitDrafts,
  setGitCommitIncludeUnstaged,
  setGitCommitMessageDraft,
} from "../state/gitCommitDraftStore";
import { pushReviewBranchAction, verifyGitPushTarget } from "../state/gitReviewActions";
import {
  findShortcutConflict,
  isSystemReservedShortcut,
  normalizeShortcutCombo,
  resetAllShortcutOverrides,
  resetSingleShortcutOverride,
  resolvePlatformShortcutCombo,
  sanitizeShortcutOverrides,
  setShortcutOverrideAction,
  shortcutOverrides,
} from "../state/settingsP1Store";

type App = Awaited<ReturnType<typeof open>>;

const LINUX_OPTS = { platform: "linux", width: 1280, height: 820, colorScheme: "dark" } as const;
const MACOS_OPTS = { platform: "macos", width: 1280, height: 820, colorScheme: "dark" } as const;

function gitState(app: App) {
  const raw = app.texts().find((t) => /^\{"userId":/.test(t));
  if (!raw) throw new Error("Missing b7-supp-state telemetry");
  return JSON.parse(raw) as {
    userId: string | null;
    activeWorkspaceId: string;
    reviewBranch: string;
    draftMessage: string;
    includeUnstaged: boolean;
    pendingCount: number;
    pendingTags: string[];
    writeRequests: Array<{ ws: string; op: string; ref: string; includeUnstaged: boolean }>;
    lastOp: {
      seq: number;
      kind: string;
      owner: string;
      workspaceId: string;
      branch: string;
      status: string;
      reason?: string;
      committed: boolean;
      pushed: boolean;
    } | null;
  };
}

const readRebind = (app: App): boolean =>
  (searchState(app) as { lastRebindResult?: { ok: boolean } | null }).lastRebindResult?.ok === true;

function searchState(app: App) {
  const raw = app.texts().find((t) => /^\{"appMode":/.test(t));
  if (!raw) throw new Error("Missing diff004 parity state telemetry");
  return JSON.parse(raw) as {
    focused: boolean;
    commandPaletteOpen: boolean;
    settingsOpen: boolean;
    searchCombo: string | null;
    paletteCombo: string | null;
    toggleSidebarCombo: string | null;
    leftSidebarCollapsed: boolean;
  };
}

test("Batch7 Supp Unit (1): verifyGitPushTarget, no-'main' branch fallback & per-account commit draft store", async () => {
  // pushReviewBranchAction MUST refuse empty/whitespace branch — NEVER guess "main"
  const emptyRes = await pushReviewBranchAction("   ", {
    mode: "demo",
    creds: null,
    workdir: "awb://ws-git-a",
  });
  expect(emptyRes.ok).toBe(false);
  expect(emptyRes.message.toLowerCase()).toContain("branch");

  const baseArgs = {
    capturedAuthValid: true,
    capturedWorkspaceId: "ws-git-a",
    capturedWorkdir: "awb://ws-git-a",
    capturedBranch: "feat/alpha-only",
    capturedVisitSeq: 3,
    liveActiveWorkspaceId: "ws-git-a",
    liveVisitSeq: 3,
    liveWorkspace: { id: "ws-git-a", rootUri: "awb://ws-git-a" },
    liveReviewEvidence: { isGitRepo: true, branch: "feat/alpha-only", disabledReason: null },
  };
  expect(verifyGitPushTarget(baseArgs)).toEqual({
    ok: true,
    branch: "feat/alpha-only",
    workdir: "awb://ws-git-a",
  });
  expect(verifyGitPushTarget({ ...baseArgs, capturedAuthValid: false })).toEqual({
    ok: false,
    reason: "auth-changed",
  });
  expect(verifyGitPushTarget({ ...baseArgs, liveActiveWorkspaceId: "ws-git-b" })).toEqual({
    ok: false,
    reason: "workspace-changed",
  });
  // A -> B -> A increments liveVisitSeq even though activeWorkspaceId returned to ws-git-a
  expect(verifyGitPushTarget({ ...baseArgs, liveVisitSeq: 5 })).toEqual({
    ok: false,
    reason: "workspace-changed",
  });
  expect(verifyGitPushTarget({ ...baseArgs, capturedBranch: "" })).toEqual({
    ok: false,
    reason: "missing-branch",
  });
  expect(
    verifyGitPushTarget({
      ...baseArgs,
      liveReviewEvidence: { isGitRepo: true, branch: "feat/other", disabledReason: null },
    }),
  ).toEqual({ ok: false, reason: "branch-changed" });
  expect(verifyGitPushTarget({ ...baseArgs, liveWorkspace: null })).toEqual({
    ok: false,
    reason: "target-invalid",
  });

  // Draft isolation by (owner, workspaceId) + generation guard
  resetAllGitCommitDrafts();
  setGitCommitMessageDraft("acct-a", "ws-1", "msg-a-1");
  setGitCommitIncludeUnstaged("acct-a", "ws-1", false);
  setGitCommitMessageDraft("acct-a", "ws-2", "msg-a-2");
  setGitCommitMessageDraft("acct-b", "ws-1", "msg-b-1");

  expect(getGitCommitDraft("acct-a", "ws-1")).toEqual({ message: "msg-a-1", includeUnstaged: false });
  expect(getGitCommitDraft("acct-a", "ws-2")).toEqual({ message: "msg-a-2", includeUnstaged: true });
  expect(getGitCommitDraft("acct-b", "ws-1")).toEqual({ message: "msg-b-1", includeUnstaged: true });

  const tokA1 = captureGitCommitDraftToken("acct-a", "ws-1");
  // User starts typing a new edit before commit returns -> stale clear must NOT wipe it
  setGitCommitMessageDraft("acct-a", "ws-1", "newer-edit-a-1");
  expect(clearGitCommitMessageIfTokenCurrent(tokA1)).toBe(false);
  expect(getGitCommitDraft("acct-a", "ws-1").message).toBe("newer-edit-a-1");

  const tokFresh = captureGitCommitDraftToken("acct-a", "ws-1");
  expect(clearGitCommitMessageIfTokenCurrent(tokFresh)).toBe(true);
  expect(getGitCommitDraft("acct-a", "ws-1")).toEqual({ message: "", includeUnstaged: false });
  expect(getGitCommitDraft("acct-a", "ws-2").message).toBe("msg-a-2");

  resetAllGitCommitDrafts();
  expect(getGitCommitDraft("acct-a", "ws-2")).toEqual({ message: "", includeUnstaged: true });
});

test("Batch7 Supp E2E (1): Commit & Push target ownership across A->B, A->B->A, branch change, detached HEAD, failure & account switch", async () => {
  await using app = await open("./fixtures/batch7SupplementalGitHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");

  // 1) A -> B while commit A is held: B has its own draft, commit A resolves -> push aborted with deterministic status, 0 pushes, B draft intact
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-a-then-leave");
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingCount === 1 && gitState(app).writeRequests.length === 1);
  const seq1 = gitState(app).lastOp!.seq;

  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b" && gitState(app).reviewBranch === "feat/beta-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "keep-B-draft-alive");

  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === seq1 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "workspace-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toEqual([
    { ws: "ws-git-a", op: "commit", ref: "", includeUnstaged: true },
  ]);
  expect(app.value("id:rsb-diff-commit-msg")).toBe("keep-B-draft-alive");
  expect(app.texts().some((t) => t.includes("已提交变更") && t.includes("已取消推送"))).toBe(true);

  // 2) A -> B -> A while commit A is held: visiting B and returning to A still aborts auto-push deterministically
  await app.host.send("clear-writes", true);
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-a" && gitState(app).reviewBranch === "feat/alpha-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-aba");
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingCount === 1 && gitState(app).writeRequests.length === 1);
  const seq2 = gitState(app).lastOp!.seq;

  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-a" && gitState(app).reviewBranch === "feat/alpha-only");

  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === seq2 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "workspace-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);

  // 3) Branch changes while commit A is in flight -> push aborted, 0 pushes
  await app.host.send("clear-writes", true);
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-branch-drift");
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingCount === 1);
  const seq3 = gitState(app).lastOp!.seq;

  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-rebased", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-rebased");

  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === seq3 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "branch-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);

  // 4) Detached HEAD / missing branch -> NEVER guesses "main" for Push-only or Commit & Push
  await app.host.send("clear-writes", true);
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "");

  if (!app.shows("id:rsb-diff-push-btn")) {
    await app.press("id:rsb-diff-commit-trigger");
    await app.waitFor("id:rsb-diff-push-btn");
  }
  const beforePushOnlySeq = gitState(app).lastOp?.seq ?? 0;
  await app.press("id:rsb-diff-push-btn");
  await app.wait(80);
  // Push button is blocked on detached HEAD (no-op with disabledReason tooltip): 0 pushes, NEVER guesses "main"
  expect(gitState(app).lastOp?.seq ?? 0).toBe(beforePushOnlySeq);
  expect(gitState(app).writeRequests).toHaveLength(0);

  await app.type("id:rsb-diff-commit-msg", "commit-detached-head");
  const beforeDetachedCommitSeq = gitState(app).lastOp?.seq ?? 0;
  await app.press("id:rsb-diff-commit-push-btn");
  await app.wait(80);
  // Detached HEAD enters read-only write gate ("detached HEAD"): blocks both Push and Commit & Push with 0 writes
  expect(app.texts().some((t) => t.includes("detached HEAD"))).toBe(true);
  expect(gitState(app).lastOp?.seq ?? 0).toBe(beforeDetachedCommitSeq);
  expect(gitState(app).writeRequests).toHaveLength(0);

  // 5) Commit failure -> NEVER pushes and preserves draft
  await app.host.send("clear-writes", true);
  await app.host.send("set-branch", { ws: "ws-git-a", branch: "feat/alpha-only", liveAlso: true });
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");
  if (!app.shows("id:rsb-diff-commit-msg")) {
    await app.press("id:rsb-diff-commit-trigger");
    await app.waitFor("id:rsb-diff-commit-msg");
  }
  await app.clear("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "commit-will-fail");
  await app.host.send("set-git-fail", true);
  const beforeFailSeq = gitState(app).lastOp?.seq ?? 0;
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return (op?.seq ?? 0) > beforeFailSeq && op?.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "failed",
    reason: "commit-failed",
    committed: false,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);
  expect(app.value("id:rsb-diff-commit-msg")).toBe("commit-will-fail");

  // 6) Account switch while commit A is held -> push aborted on authEpoch mismatch, 0 pushes
  await app.host.send("clear-writes", true);
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => gitState(app).pendingCount === 1);
  const seq6 = gitState(app).lastOp!.seq;

  await app.host.send("switch-account", "b");
  await app.waitUntil(() => gitState(app).userId === "user-beta");
  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === seq6 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({
    status: "committed-push-aborted",
    reason: "auth-changed",
    committed: true,
    pushed: false,
  });
  expect(gitState(app).writeRequests).toHaveLength(1);
});

test("Batch7 Supp E2E (2): Per-workspace/account commit draft, includeUnstaged, late suggest & late commit callback isolation", async () => {
  await using app = await open("./fixtures/batch7SupplementalGitHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).reviewBranch === "feat/alpha-only");

  // 1) Set draft & toggle includeUnstaged=false on A -> switch to B -> B starts clean ("" & true) -> switch back to A -> A preserved!
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "unsent-A-draft");
  await app.press("id:rsb-diff-include-unstaged");
  expect(gitState(app).includeUnstaged).toBe(false);

  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b" && gitState(app).reviewBranch === "feat/beta-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("");
  expect(gitState(app).includeUnstaged).toBe(true);
  await app.type("id:rsb-diff-commit-msg", "unsent-B-draft");

  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-a" && gitState(app).reviewBranch === "feat/alpha-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("unsent-A-draft");
  expect(gitState(app).includeUnstaged).toBe(false);
  // Re-enable includeUnstaged now that persistence across A->B->A is verified so AI suggest has unstaged diff to describe
  await app.press("id:rsb-diff-include-unstaged");
  expect(gitState(app).includeUnstaged).toBe(true);

  // 2) Late AI suggest from A does NOT leak into B when switching mid-flight
  await app.host.send("set-suggest-text", "chore(alpha): late AI suggestion");
  await app.host.send("hold", "model_oneshot");
  const beforeSuggest1 = gitState(app).lastOp?.seq ?? 0;
  await app.press("id:rsb-diff-commit-suggest");
  await app.waitUntil(() => gitState(app).pendingCount === 1);
  const suggestSeq1 = gitState(app).lastOp!.seq;
  expect(suggestSeq1).toBeGreaterThan(beforeSuggest1);

  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("unsent-B-draft");

  await app.host.send("release", "model_oneshot");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === suggestSeq1 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({ kind: "suggest", status: "aborted", reason: "stale-discarded" });
  expect(app.value("id:rsb-diff-commit-msg")).toBe("unsent-B-draft");

  // 3) Late AI suggest while staying in A does NOT clobber newer manual user typing
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-a");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("unsent-A-draft");

  await app.host.send("hold", "model_oneshot");
  await app.press("id:rsb-diff-commit-suggest");
  await app.waitUntil(() => gitState(app).pendingCount === 1);
  const suggestSeq2 = gitState(app).lastOp!.seq;
  await app.clear("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "manual-wins-over-late-ai");
  await app.host.send("release", "model_oneshot");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === suggestSeq2 && op.status !== "in-flight";
  });
  expect(gitState(app).lastOp).toMatchObject({ kind: "suggest", status: "aborted", reason: "stale-discarded" });
  expect(app.value("id:rsb-diff-commit-msg")).toBe("manual-wins-over-late-ai");

  // 4) Late commit success on A clears A's untouched draft ONLY, without touching B, AND account switch isolates same ws-git-a ID
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-btn");
  await app.waitUntil(() => gitState(app).pendingCount === 1);
  const commitSeq = gitState(app).lastOp!.seq;
  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => {
    const op = gitState(app).lastOp;
    return op?.seq === commitSeq && op.status !== "in-flight";
  });
  expect(app.value("id:rsb-diff-commit-msg")).toBe("unsent-B-draft");

  // Switching to Account B with identical workspace IDs sees completely empty drafts
  await app.host.send("switch-account", "b");
  await app.waitUntil(() => gitState(app).userId === "user-beta");
  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => gitState(app).activeWorkspaceId === "ws-git-b" && gitState(app).reviewBranch === "feat/beta-only");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("");
  expect(gitState(app).includeUnstaged).toBe(true);
});

test("Batch7 Supp Unit (2): Platform-unified shortcut conflict detection, order/case, macOS Ctrl vs Cmd, legacy sanitize & single-reset guard", () => {
  // Portable normalization enforces fixed modifier order & case
  expect(normalizeShortcutCombo("shift+mod+k")).toBe("Mod+Shift+K");
  expect(normalizeShortcutCombo("k+SHIFT+control")).toBe("Ctrl+Shift+K");
  expect(normalizeShortcutCombo("cmd+shift+p")).toBe("Shift+Meta+P");
  expect(normalizeShortcutCombo("Ctrl+A+B")).toBe("");

  // Linux / Windows: Mod === Ctrl, Meta stays distinct
  expect(resolvePlatformShortcutCombo("Mod+K", "linux")).toBe("ctrl+k");
  expect(resolvePlatformShortcutCombo("Ctrl+K", "linux")).toBe("ctrl+k");
  expect(resolvePlatformShortcutCombo("k+Control", "windows")).toBe("ctrl+k");
  expect(resolvePlatformShortcutCombo("Shift+Ctrl+K", "linux")).toBe("ctrl+shift+k");
  expect(resolvePlatformShortcutCombo("Mod+Shift+K", "windows")).toBe("ctrl+shift+k");
  expect(resolvePlatformShortcutCombo("Meta+K", "linux")).toBe("meta+k");

  // macOS: Mod === Cmd/Meta, Ctrl stays distinct!
  expect(resolvePlatformShortcutCombo("Mod+K", "macos")).toBe("meta+k");
  expect(resolvePlatformShortcutCombo("Cmd+K", "macos")).toBe("meta+k");
  expect(resolvePlatformShortcutCombo("Ctrl+K", "macos")).toBe("ctrl+k");
  expect(resolvePlatformShortcutCombo("Shift+Cmd+K", "macos")).toBe("shift+meta+k");
  expect(resolvePlatformShortcutCombo("Mod+Shift+K", "macos")).toBe("shift+meta+k");

  // Display formatting preserves Windows/Linux Ctrl and macOS glyphs
  expect(formatShortcutCombo("Mod+K", "windows")).toBe("Ctrl+K");
  expect(formatShortcutCombo("Mod+/", "linux")).toBe("Ctrl+/");
  expect(formatShortcutCombo("Ctrl+`", "macos")).toBe("⌃`");
  expect(formatShortcutCombo("Meta+K", "macos")).toBe("⌘K");

  // System reserved combos resolved per platform
  expect(isSystemReservedShortcut("Ctrl+Q", "linux")).toBe(true);
  expect(isSystemReservedShortcut("Mod+Q", "windows")).toBe(true);
  expect(isSystemReservedShortcut("Delete+Alt+Ctrl", "linux")).toBe(true);
  expect(isSystemReservedShortcut("Cmd+Q", "macos")).toBe(true);
  expect(isSystemReservedShortcut("Ctrl+Q", "macos")).toBe(false);

  // Conflict detection per platform (disjoint solo/team scopes share Mod+K cleanly; overlapping app scope conflicts!)
  expect(findShortcutConflict("solo-sidebar-search", "Ctrl+K", {}, "linux")).toBeNull();
  expect(findShortcutConflict("solo-sidebar-search", "Ctrl+B", {}, "linux")?.id).toBe("toggle-sidebar");
  expect(findShortcutConflict("solo-sidebar-search", "ctrl+b", {}, "windows")?.id).toBe("toggle-sidebar");
  expect(findShortcutConflict("solo-sidebar-search", "PageUp+Ctrl", {}, "linux")?.id).toBe("right-tab-prev");
  expect(findShortcutConflict("solo-sidebar-search", "Shift+Cmd+[", {}, "macos")?.id).toBe("right-tab-prev");
  expect(findShortcutConflict("solo-sidebar-search", "Cmd+B", {}, "macos")?.id).toBe("toggle-sidebar");
  expect(findShortcutConflict("solo-sidebar-search", "Ctrl+B", {}, "macos")).toBeNull();

  // Legacy config sanitization
  expect(
    sanitizeShortcutOverrides({ "solo-sidebar-search": "Ctrl+B" }, "linux"),
  ).toEqual({});
  expect(
    sanitizeShortcutOverrides(
      { "toggle-sidebar": null, "solo-sidebar-search": "shift+ctrl+k" },
      "linux",
    ),
  ).toEqual({
    "toggle-sidebar": null,
    "solo-sidebar-search": "Ctrl+Shift+K",
  });
  // Same legacy Ctrl+B override is VALID on macOS because Cmd+B !== Ctrl+B
  expect(
    sanitizeShortcutOverrides({ "solo-sidebar-search": "Ctrl+B" }, "macos"),
  ).toEqual({ "solo-sidebar-search": "Ctrl+B" });

  // Single-reset conflict guard
  resetAllShortcutOverrides();
  expect(setShortcutOverrideAction("toggle-sidebar", null, "linux")).toEqual({ ok: true });
  expect(setShortcutOverrideAction("solo-sidebar-search", "Ctrl+B", "linux")).toEqual({ ok: true });
  const badReset = resetSingleShortcutOverride("toggle-sidebar", "linux");
  expect(badReset.ok).toBe(false);
  expect(shortcutOverrides()["toggle-sidebar"]).toBeNull();
  resetAllShortcutOverrides();
  expect(shortcutOverrides()).toEqual({});
});

test("Batch7 Supp E2E (3): Linux Settings UI rejects Ctrl+B & reordered modifier conflicts, supports unbind->rebind, blocks conflicting single-reset & restores unified Mod+K", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", LINUX_OPTS);
  await app.waitFor("id:solo-search-shortcut-badge");

  await app.host.send("set-settings-open", true);
  await app.waitFor("id:settings-keybinding-recorder");

  // Rejects reversed-modifier pageup+ctrl (right-tab-prev on Linux) and conflicting Ctrl+B (toggle-sidebar)
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "pageup+ctrl" });
  expect(readRebind(app)).toBe(false);
  expect(searchState(app).searchCombo).toBe("Mod+K");

  // Unbind toggle-sidebar -> assign Ctrl+B to solo-sidebar-search -> accepted!
  await app.press("id:settings-shortcut-unbind-toggle-sidebar");
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Ctrl+B" });
  expect(readRebind(app)).toBe(true);
  expect(searchState(app).searchCombo).toBe("Ctrl+B");
  expect(searchState(app).toggleSidebarCombo).toBeNull();

  // Single-reset toggle-sidebar back to Mod+B MUST be rejected while solo-sidebar-search holds Ctrl+B
  await app.press("id:settings-shortcut-reset-toggle-sidebar");
  expect(app.shows("id:settings-shortcut-error")).toBe(true);
  expect(searchState(app).toggleSidebarCombo).toBeNull();

  // Exit Settings (wait for "Shortcut saved" toast exit if mounted so ToastStack doesn't consume Escape)
  await app.host.send("set-settings-open", false);
  await app.waitUntil(() => !searchState(app).settingsOpen);
  if (app.shows("id:app-toast-stack")) {
    await app.keyboard.press("escape");
    await app.waitFor("id:app-toast-stack", { state: "gone" });
  }
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => searchState(app).focused);
  expect(searchState(app).leftSidebarCollapsed).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !searchState(app).focused);

  // Reset All restores unified defaults (Mod+K -> sidebar search in Solo, Mod+B -> toggle-sidebar)
  await app.host.send("set-settings-open", true);
  await app.waitFor("id:settings-shortcuts-reset-all");
  await app.press("id:settings-shortcuts-reset-all");
  expect(searchState(app).paletteCombo).toBe("Mod+K");
  expect(searchState(app).searchCombo).toBe("Mod+K");
  expect(searchState(app).toggleSidebarCombo).toBe("Mod+B");

  await app.host.send("set-settings-open", false);
  await app.waitUntil(() => !searchState(app).settingsOpen);
  await app.keyboard.press("ctrl+k");
  await app.waitUntil(() => searchState(app).focused);
  expect(searchState(app).commandPaletteOpen).toBe(false);
});

test("Batch7 Supp E2E (4): macOS preserves Control vs Command distinction in Settings conflict check & live dispatch", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", MACOS_OPTS);
  await app.waitFor("id:solo-search-shortcut-badge");

  await app.host.send("set-settings-open", true);
  await app.waitFor("id:settings-keybinding-recorder");

  // On macOS, Mod+B === Cmd+B -> Cmd+B MUST be rejected (conflicts with app-scoped toggle-sidebar)
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Cmd+B" });
  expect(readRebind(app)).toBe(false);
  expect(searchState(app).searchCombo).toBe("Mod+K");

  // On macOS, Ctrl+B is physically distinct from Cmd+B -> MUST be accepted!
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Ctrl+B" });
  expect(readRebind(app)).toBe(true);
  expect(searchState(app).searchCombo).toBe("Ctrl+B");

  await app.host.send("set-settings-open", false);
  await app.waitUntil(() => !searchState(app).settingsOpen);
  if (app.shows("id:app-toast-stack")) {
    await app.keyboard.press("escape");
    await app.waitFor("id:app-toast-stack", { state: "gone" });
  }

  // Ctrl+B triggers sidebar search (NOT toggle sidebar)
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => searchState(app).focused);
  expect(searchState(app).leftSidebarCollapsed).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !searchState(app).focused);

  // Cmd+B triggers toggle-sidebar (NOT sidebar search)
  await app.keyboard.press("cmd+b");
  await app.waitUntil(() => searchState(app).leftSidebarCollapsed);
  expect(searchState(app).focused).toBe(false);
});
