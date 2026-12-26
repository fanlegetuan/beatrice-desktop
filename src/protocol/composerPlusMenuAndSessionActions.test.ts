/**
 * INPUT:  Live `AppShell` via `batch11MenusHarness.tsx` using purely native-compatible NSH test
 *         primitives (`setViewport`, `press`, `rightClick`, `hover`, `keyboard.press`, `type`,
 *         `layout`, `shows`, `value`, `clipboard`, `host.send`).
 * OUTPUT: End-to-end trigger-to-exit verification for Phase 3 Batch 11 `M01`–`M05`:
 *         - M01 (`DIFF-019` Plus Menu): Plan / Goal / Collab / ExtraDirs across Draft & Active,
 *           Claude Code & Codex, `awb://` / `ssh://` / local, capability disabled reason,
 *           Escape focus return & draft retention.
 *         - M02 (`D-1913` Collab & Worker Panel): Enable/disable in Draft & Active, Create / Switch /
 *           Archive / Settings reachability, Worker sub-session nesting guard.
 *         - M03 (Narrow NewChat): `800×700`, `820×768`, `1440×900` zero extra HomeUsageDashboard,
 *           zero header overlap, `+` menu bottom item reachable, Escape exit & draft preserved.
 *         - M04 (`DIFF-020` & `D-56` Session Context Menu): `0 / 7 / 8 / 20` tags -> max 7 quick
 *           color dots + "More tags" editor, menu width `<= 260`, bottom-edge right-click clamp,
 *           Escape close.
 *         - M05 (`D-1958` Message Action Bar): User & assistant hover zone, horizontal move onto
 *           buttons without switching target or shifting body (`0pt`), timestamp & token usage.
 * POS:    Permanent Phase 3 Batch 11 high-frequency menu & action E2E suite (`src/protocol/`).
 */
import { describe, expect, open, test } from "nsh/test";
import { waitUntil } from "./fixtures/waitUntil";

const HARNESS = "./fixtures/batch11MenusHarness.tsx";

type OpenedApp = Awaited<ReturnType<typeof open>>;

interface HarnessSnapshot {
  activeSessionId: string | null;
  activeWorkspaceRoot: string;
  engine: "claude-code" | "codex" | null;
  isDraft: boolean;
  permissionMode: string | null;
  planModeEnabled: boolean;
  goalObjective: string | null;
  composerDraft: string;
  composerInputFocused: boolean;
  composerExtraDirsOpen: boolean;
  rightSidebarOpen: boolean;
  rightSidebarTab: string;
  settingsOpen: boolean;
  settingsTab: string;
  orcaTeamStatus: string | null;
  orcaWorkers: Array<{ id: string; label: string; engine: string; focused: boolean; archived: boolean }>;
  tagCatalogCount: number;
  sessionTags: string[];
  allSessionTagIds: Record<string, string[]>;
  refDirs: string[];
  lastCopiedText: string | null;
}

async function sendCmd(
  app: OpenedApp,
  op: string,
  payload?: Record<string, unknown>,
): Promise<HarnessSnapshot> {
  const prevRaw = app.value("id:b11-probe-out") ?? "";
  let prevSeq = 0;
  if (prevRaw) {
    try {
      prevSeq = (JSON.parse(prevRaw) as { seq?: number }).seq ?? 0;
    } catch {
      prevSeq = 0;
    }
  }
  await app.host.send("cmd", { op, payload });
  await app.waitUntil(
    () => {
      const cur = app.value("id:b11-probe-out") ?? "";
      if (!cur) return false;
      try {
        const parsed = JSON.parse(cur) as { seq: number; tag: string };
        return parsed.seq > prevSeq && parsed.tag === op;
      } catch {
        return false;
      }
    },
    { timeout: 4000 },
  );
  const parsed = JSON.parse(app.value("id:b11-probe-out") ?? "{}") as { data: HarnessSnapshot };
  return parsed.data;
}

async function waitState(
  app: OpenedApp,
  predicate: (state: HarnessSnapshot) => boolean,
  label: string,
): Promise<HarnessSnapshot> {
  let latest = await sendCmd(app, "read-state");
  if (predicate(latest)) return latest;
  await waitUntil(
    async () => {
      latest = await sendCmd(app, "read-state");
      return predicate(latest);
    },
    { timeoutMs: 4000, intervalMs: 20, label },
  );
  return latest;
}

async function waitCopiedText(app: OpenedApp, expected: string): Promise<string | null> {
  let text: string | null = null;
  await waitUntil(
    async () => {
      text = (await sendCmd(app, "read-state")).lastCopiedText ?? (await app.clipboard());
      return text === expected;
    },
    { timeoutMs: 4000, intervalMs: 20, label: `copied text: ${expected}` },
  );
  return text;
}

async function seedAndSettle(
  app: OpenedApp,
  payload: Record<string, unknown>,
): Promise<HarnessSnapshot> {
  const snap = await sendCmd(app, "seed", payload);
  if (payload.mode === "draft") {
    await app.waitFor("id:solo-home-view");
  } else {
    await app.waitFor("id:solo-msg-user-box-b11-msg-u1");
  }
  await app.wait(80);
  return snap;
}

describe("Batch 11 M01-M05: DIFF-019 Plus Menu, D-1913 Collab, Narrow NewChat, DIFF-020/D-56 & D-1958", () => {
  test("M01: DIFF-019 plus menu actions, engine/capability gating, AWB/SSH extraDirs gate, Escape focus & draft", async () => {
    await using app = await open(HARNESS, { width: 1440, height: 900, platform: "windows", locale: "zh-CN" });
    await app.waitFor("id:solo-composer-card");

    // 1) Active session + Claude Code + AWB workspace
    await seedAndSettle(app, { mode: "active", engine: "claude-code", workspace: "awb" });
    await sendCmd(app, "set-draft", { text: "M01 保留草稿" });
    await waitState(app, (s) => s.composerDraft === "M01 保留草稿", "draft set for M01");

    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-quick-actions")).toBe(false);
    expect(app.shows("id:at-mention-action-add-files")).toBe(true);
    expect(app.shows("id:composer-plus-goal-btn")).toBe(true);
    expect(app.shows("id:composer-plus-plan-btn")).toBe(true);
    expect(app.shows("id:composer-plus-collab-btn")).toBe(true);
    // Upstream CCAgentSessionView.tsx:5198: AWB workspaces hide local host extraDirs
    expect(app.shows("id:at-mention-action-add-ref-dir")).toBe(false);
    expect(app.shows("id:composer-plus-plan-btn-check")).toBe(false);

    // Enable Plan Mode on Claude Code (orthogonal to permissionMode per upstream ChatInput.tsx:508)
    await app.press("id:composer-plus-plan-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
    let state = await waitState(
      app,
      (s) => !s.composerExtraDirsOpen && s.planModeEnabled && s.composerInputFocused,
      "claude plan mode enabled and focused",
    );
    expect(state.composerExtraDirsOpen).toBe(false);
    expect(state.planModeEnabled).toBe(true);
    expect(state.permissionMode).toBe("default");
    expect(state.composerDraft).toBe("M01 保留草稿");
    expect(state.composerInputFocused).toBe(true);

    // Reopen + menu: checked mark shown; toggle back off restores default permission
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-plan-btn-check")).toBe(true);
    await app.press("id:composer-plus-plan-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
    state = await waitState(app, (s) => !s.planModeEnabled, "claude plan mode disabled");
    expect(state.planModeEnabled).toBe(false);
    expect(state.permissionMode).toBe("default");
    expect(state.composerDraft).toBe("M01 保留草稿");

    // Open New Goal dialog from + menu -> Escape cancels, preserves draft & restores focus
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    await app.press("id:composer-plus-goal-btn");
    await app.waitFor("id:solo-new-goal-dialog");
    await app.keyboard.press("Escape");
    await app.waitFor("id:solo-new-goal-dialog", { state: "gone" });
    expect(app.shows("id:solo-new-goal-dialog")).toBe(false);
    state = await waitState(app, (s) => s.composerInputFocused, "composer focused after goal dialog Escape");
    expect(state.composerDraft).toBe("M01 保留草稿");
    expect(state.composerInputFocused).toBe(true);

    // 2) Draft session + Codex + SSH workspace
    await seedAndSettle(app, { mode: "draft", engine: "codex", workspace: "ssh" });
    await sendCmd(app, "set-draft", { text: "Codex 计划草稿" });
    await waitState(app, (s) => s.composerDraft === "Codex 计划草稿", "codex draft set");
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:at-mention-action-add-ref-dir")).toBe(false);

    // Toggle Plan Mode ON for Codex (must set planModeEnabled without breaking permissionMode)
    await app.press("id:composer-plus-plan-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
    state = await waitState(
      app,
      (s) => s.planModeEnabled && s.composerInputFocused,
      "codex plan mode enabled and focused",
    );
    expect(state.planModeEnabled).toBe(true);
    expect(state.permissionMode).toBe("default");
    expect(state.composerDraft).toBe("Codex 计划草稿");
    expect(state.composerInputFocused).toBe(true);

    // Reopen and verify checked, then exit via Escape -> focus returns & draft preserved
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-plan-btn-check")).toBe(true);
    await app.keyboard.press("Escape");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
    state = await waitState(
      app,
      (s) => !s.composerExtraDirsOpen && s.composerInputFocused,
      "codex plus menu closed and focused",
    );
    expect(state.composerExtraDirsOpen).toBe(false);
    expect(state.composerInputFocused).toBe(true);
    expect(state.composerDraft).toBe("Codex 计划草稿");

    // 3) Capability-disabled Plan Mode exposes explicit disabled reason
    await sendCmd(app, "set-engine", { engine: "codex", planModeSupported: false });
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-plan-btn-reason")).toBe(true);
    await app.keyboard.press("Escape");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });

    // 4) Non-remote local workspace exposes reference directories entry
    await seedAndSettle(app, { mode: "active", engine: "claude-code", workspace: "local" });
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:at-mention-action-add-ref-dir")).toBe(true);
    await app.keyboard.press("Escape");
    await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });

    // 5) Worker sub-session hides collaboration entry (upstream collabEntryPolicy.ts:71)
    await sendCmd(app, "mark-active-as-worker");
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-collab-btn")).toBe(false);
    await app.keyboard.press("Escape");
  });

  test("M02: D-1913 collaboration enable/disable in draft & active sessions with Worker Create/Switch/Archive/Settings", async () => {
    await using app = await open(HARNESS, { width: 1440, height: 900, platform: "windows", locale: "zh-CN" });
    await app.waitFor("id:solo-composer-card");

    // 1) Enable collaboration from blank Draft -> opens OrcaCreateWorkerModal, submitting creates Worker 1 ("alpha") & opens panel
    await seedAndSettle(app, { mode: "draft", engine: "claude-code", workspace: "awb" });
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    await app.press("id:composer-plus-collab-btn");
    await app.waitFor("id:orca-create-worker-modal");
    await app.type("id:orca-modal-label-input", "alpha");
    await app.type("id:orca-modal-custom-role-input", "backend");
    await app.press("id:orca-modal-submit");
    await app.waitFor("id:orca-collab-panel");
    await app.waitFor("id:orca-worker-pill-alpha");

    let state = await waitState(
      app,
      (s) => s.orcaTeamStatus === "active" && s.rightSidebarOpen && s.rightSidebarTab === "orca",
      "orca collab active",
    );
    expect(state.orcaTeamStatus).toBe("active");
    expect(state.rightSidebarOpen).toBe(true);
    expect(state.rightSidebarTab).toBe("orca");

    // Create Worker 2 ("beta", Codex) via + button -> modal
    await app.press("id:orca-new-worker-toggle");
    await app.waitFor("id:orca-create-worker-modal");
    await app.type("id:orca-modal-label-input", "beta");
    await app.press("id:orca-modal-engine-codex");
    await app.press("id:orca-modal-submit");
    await app.waitFor("id:orca-worker-pill-beta");

    state = await sendCmd(app, "read-state");
    expect(state.orcaWorkers.map((w) => w.label)).toEqual(["alpha", "beta"]);
    expect(state.orcaWorkers.find((w) => w.label === "beta")?.focused).toBe(true);

    // Switch focus to Worker 1 ("alpha")
    await app.press("id:orca-worker-pill-alpha");
    state = await waitState(
      app,
      (s) => s.orcaWorkers.find((w) => w.label === "alpha")?.focused === true,
      "worker alpha focused",
    );
    expect(state.orcaWorkers.find((w) => w.label === "alpha")?.focused).toBe(true);
    expect(state.orcaWorkers.find((w) => w.label === "beta")?.focused).toBe(false);

    // Archive focused worker ("alpha") with confirmation dialog -> only "beta" remains
    await app.press("id:orca-worker-archive");
    await app.waitFor("id:confirm-dialog-confirm");
    await app.press("id:confirm-dialog-confirm");
    await app.waitFor("id:orca-worker-pill-alpha", { state: "gone" });
    state = await waitState(app, (s) => s.orcaWorkers.length === 1, "worker alpha archived");
    expect(state.orcaWorkers.map((w) => w.label)).toEqual(["beta"]);

    // Settings entry reachable from Worker panel -> opens Collaboration Settings card on General tab
    await app.press("id:orca-settings-btn");
    await app.waitFor("id:settings-collaboration-card");
    state = await sendCmd(app, "read-state");
    expect(state.settingsOpen).toBe(true);
    expect(state.settingsTab).toBe("general");
    await sendCmd(app, "close-settings");

    // 2) Active session toggle ON via modal -> checked in + menu -> toggle OFF with confirm
    await seedAndSettle(app, { mode: "active", engine: "claude-code", workspace: "awb" });
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-collab-btn-check")).toBe(false);
    await app.press("id:composer-plus-collab-btn");
    await app.waitFor("id:orca-create-worker-modal");
    await app.press("id:orca-modal-submit");
    await app.waitFor("id:orca-collab-panel");
    state = await sendCmd(app, "read-state");
    expect(state.orcaTeamStatus).toBe("active");

    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:extra-dirs-at-mention-panel");
    expect(app.shows("id:composer-plus-collab-btn-check")).toBe(true);
    await app.press("id:composer-plus-collab-btn");
    await app.waitFor("id:confirm-dialog-confirm");
    await app.press("id:confirm-dialog-confirm");
    await app.waitFor("id:confirm-dialog-confirm", { state: "gone" });
    state = await waitState(app, (s) => s.orcaTeamStatus === "completed", "orca team completed");
    expect(state.orcaTeamStatus).toBe("completed");
  });

  test("M03: narrow NewChat at 800x700, 820x768, 1440x900 — no extra card, no overlap, last menu item reachable", async () => {
    const cases: Array<[number, number]> = [
      [800, 700],
      [820, 768],
      [1440, 900],
    ];
    for (const [w, h] of cases) {
      await using app = await open(HARNESS, { width: w, height: h, platform: "windows", locale: "zh-CN" });
      await app.waitFor("id:solo-composer-card");
      await sendCmd(app, "seed", { mode: "draft", engine: "claude-code", workspace: "awb" });
      await app.waitFor("id:solo-home-view");
      await app.wait(80);

      // Upstream newMakerCreateAgentVisualContract.test.ts:39: no HomeUsageDashboard card on Home
      expect(app.shows("id:home-usage-dashboard")).toBe(false);

      const homeRect = app.layout("id:solo-home-view")!;
      const actualRight = homeRect.x + homeRect.width;
      const actualBottom = homeRect.y + homeRect.height;

      const brand = app.layout("id:home-brand-lockup")!;
      const controls = app.layout("id:home-header-controls")!;
      expect(brand).not.toBeNull();
      expect(controls).not.toBeNull();
      // Header lockup and folder/worktree controls must NEVER overlap
      const separatedVertically = controls.y >= brand.y + brand.height - 1;
      const separatedHorizontally = controls.x >= brand.x + brand.width - 1;
      expect(separatedVertically || separatedHorizontally).toBe(true);

      // Preserve draft across + menu open & Escape close, and verify last item is inside actual viewport
      const draft = `窄窗草稿-${w}x${h}`;
      await sendCmd(app, "set-draft", { text: draft });
      await app.press("id:composer-extra-dirs-btn");
      await app.waitFor("id:extra-dirs-at-mention-panel");
      await app.wait(60);

      const panel = app.layout("id:extra-dirs-at-mention-panel")!;
      const lastItem = app.layout("id:composer-plus-collab-btn")!;
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(actualRight + 1);
      expect(panel.y + panel.height).toBeLessThanOrEqual(actualBottom + 1);
      expect(lastItem.y).toBeGreaterThanOrEqual(0);
      expect(lastItem.y + lastItem.height).toBeLessThanOrEqual(actualBottom + 1);

      await app.keyboard.press("Escape");
      await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
      const state = await waitState(
        app,
        (s) => !s.composerExtraDirsOpen && s.composerInputFocused,
        "narrow menu closed and focused",
      );
      expect(state.composerExtraDirsOpen).toBe(false);
      expect(state.composerInputFocused).toBe(true);
      expect(state.composerDraft).toBe(draft);
    }
  });

  test("M04: DIFF-020 & D-56 session right-click menu with 0/7/8/20 tags (<=7 dots + More, width<=260, bottom clamp, Escape)", async () => {
    await using app = await open(HARNESS, { width: 1440, height: 760, platform: "windows", locale: "zh-CN" });
    await app.waitFor("id:solo-composer-card");

    await sendCmd(app, "seed", {
      mode: "active",
      engine: "claude-code",
      workspace: "awb",
      tagCount: 0,
      extraSidebarSessions: 14,
    });
    await app.waitFor("id:solo-session-sess-b11-active");

    for (const tagCount of [0, 7, 8, 20]) {
      await sendCmd(app, "set-tag-count", { count: tagCount });
      await waitState(app, (s) => s.tagCatalogCount === tagCount, `tag count ${tagCount}`);

      await app.rightClick("id:solo-session-sess-b11-active");
      await app.waitFor("id:solo-session-menu-panel-sess-b11-active");
      await app.wait(40);

      const panel = app.layout("id:solo-session-menu-panel-sess-b11-active")!;
      expect(panel.width).toBeLessThanOrEqual(260);
      expect(app.shows("id:session-menu-tag-section")).toBe(true);
      expect(app.shows("id:session-menu-tag-more")).toBe(true);

      let visibleDots = 0;
      for (let i = 1; i <= Math.max(tagCount, 10); i += 1) {
        const id = `b11-tag-${String(i).padStart(2, "0")}`;
        if (app.shows(`id:session-menu-tag-dot-${id}`)) visibleDots += 1;
      }
      expect(visibleDots).toBe(Math.min(tagCount, 7));

      // Clicking a quick dot attaches tag WITHOUT closing the context menu
      if (tagCount > 0) {
        await app.press("id:session-menu-tag-dot-b11-tag-01");
        const state = await waitState(app, (s) => s.sessionTags.includes("b11-tag-01"), "tag 01 attached");
        expect(app.shows("id:solo-session-menu-panel-sess-b11-active")).toBe(true);
        expect(state.sessionTags).toContain("b11-tag-01");
      }

      // Escape exits cleanly
      await app.keyboard.press("Escape");
      await app.waitFor("id:solo-session-menu-panel-sess-b11-active", { state: "gone" });
      expect(app.shows("id:solo-session-menu-panel-sess-b11-active")).toBe(false);
    }

    // With 20 tags: "More tags" opens 260px tag editor showing tag #20; toggling attaches & Escape closes
    await app.rightClick("id:solo-session-sess-b11-active");
    await app.waitFor("id:session-menu-tag-more");
    await app.press("id:session-menu-tag-more");
    await app.waitFor("id:session-tag-editor-panel");
    const editorPanel = app.layout("id:session-tag-editor-panel")!;
    expect(editorPanel.width).toBeLessThanOrEqual(260);
    expect(app.shows("id:session-tag-editor-row-b11-tag-20")).toBe(true);
    await app.press("id:session-tag-editor-toggle-b11-tag-20");
    const afterEditorToggle = await waitState(app, (s) => s.sessionTags.includes("b11-tag-20"), "tag 20 attached");
    expect(afterEditorToggle.sessionTags).toContain("b11-tag-20");
    await app.keyboard.press("Escape");
    await app.waitFor("id:session-tag-editor-panel", { state: "gone" });
    expect(app.shows("id:session-tag-editor-panel")).toBe(false);

    // Bottom-edge right-click clamping: find lowest visible session row near bottom of 760px window
    let bottomRowId = "sess-b11-active";
    let maxRowY = -1;
    for (let i = 1; i <= 14; i += 1) {
      const sid = `sess-b11-row-${String(i).padStart(2, "0")}`;
      const r = app.layout(`id:solo-session-${sid}`);
      if (r && r.y > maxRowY && r.y + r.height <= 700) {
        maxRowY = r.y;
        bottomRowId = sid;
      }
    }
    expect(maxRowY).toBeGreaterThan(420);
    await app.rightClick(`id:solo-session-${bottomRowId}`);
    await app.waitFor(`id:solo-session-menu-panel-${bottomRowId}`);
    await app.wait(40);
    const bottomPanel = app.layout(`id:solo-session-menu-panel-${bottomRowId}`)!;
    expect(bottomPanel.width).toBeLessThanOrEqual(260);
    expect(bottomPanel.y).toBeGreaterThanOrEqual(0);
    expect(bottomPanel.y + bottomPanel.height).toBeLessThanOrEqual(760 + 1);
    await app.keyboard.press("Escape");
    await app.waitFor(`id:solo-session-menu-panel-${bottomRowId}`, { state: "gone" });
    expect(app.shows(`id:solo-session-menu-panel-${bottomRowId}`)).toBe(false);
  });

  test("M05: D-1958 user & assistant hover zone, horizontal move onto buttons, zero body shift, time & usage", async () => {
    await using app = await open(HARNESS, { width: 1280, height: 800, platform: "windows", locale: "zh-CN" });
    await app.waitFor("id:solo-msg-user-box-b11-msg-u1");

    const u1Before = app.layout("id:solo-msg-user-box-b11-msg-u1")!;
    const u2Before = app.layout("id:solo-msg-user-box-b11-msg-u2")!;
    const a1Before = app.layout("id:solo-msg-row-b11-msg-a1")!;

    // 1) User message #1 ("你好"): hover bubble -> move horizontally/down to copy button -> zero body shift -> exact copy
    await app.hover("id:solo-msg-user-box-b11-msg-u1");
    await app.wait(80);
    const u1Hover = app.layout("id:solo-msg-user-box-b11-msg-u1")!;
    expect(Math.abs(u1Hover.y - u1Before.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(u1Hover.height - u1Before.height)).toBeLessThanOrEqual(0.5);
    expect(app.shows("id:solo-msg-time-b11-msg-u1")).toBe(true);

    await app.hover("id:solo-msg-copy-b11-msg-u1");
    await app.wait(80);
    await app.press("id:solo-msg-copy-b11-msg-u1");
    const clipU1 = await waitCopiedText(app, "你好");
    expect(clipU1).toBe("你好");

    // 2) User message #2: hover bubble -> traverse horizontally across Copy -> Fork -> Edit -> More -> zero shift -> exact copy
    await app.hover("id:solo-msg-user-box-b11-msg-u2");
    await app.wait(80);
    await app.hover("id:solo-msg-copy-b11-msg-u2");
    await app.hover("id:solo-msg-fork-b11-msg-u2");
    await app.hover("id:solo-msg-edit-b11-msg-u2");
    await app.hover("id:solo-msg-more-b11-msg-u2");
    await app.wait(60);
    const u2After = app.layout("id:solo-msg-user-box-b11-msg-u2")!;
    expect(Math.abs(u2After.y - u2Before.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(u2After.height - u2Before.height)).toBeLessThanOrEqual(0.5);
    await app.press("id:solo-msg-copy-b11-msg-u2");
    const clipU2 = await waitCopiedText(app, "请再检查一下第二条用户消息的悬停区域、横移按钮和正文稳定性。");
    expect(clipU2).toBe("请再检查一下第二条用户消息的悬停区域、横移按钮和正文稳定性。");

    // 3) Assistant message #1: hover body -> verify time & 3.3k tokens usage -> move onto Copy & More -> Escape closes More
    await app.hover("id:solo-msg-row-b11-msg-a1");
    await app.wait(80);
    const a1Hover = app.layout("id:solo-msg-row-b11-msg-a1")!;
    expect(Math.abs(a1Hover.y - a1Before.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(a1Hover.height - a1Before.height)).toBeLessThanOrEqual(0.5);
    expect(app.shows("id:solo-msg-time-b11-msg-a1")).toBe(true);
    expect(app.shows("id:solo-msg-usage-b11-msg-a1")).toBe(true);
    expect(app.shows("text:3.3k tokens")).toBe(true);

    await app.hover("id:solo-msg-copy-b11-msg-a1");
    await app.wait(60);
    await app.press("id:solo-msg-copy-b11-msg-a1");
    const clipA1 = await waitCopiedText(
      app,
      "收到，已完成第一轮核对，下面是详细说明与结构化对比结论，用于验证悬停操作条、时间与 Token 用量显示是否准确。",
    );
    expect(clipA1).toBe(
      "收到，已完成第一轮核对，下面是详细说明与结构化对比结论，用于验证悬停操作条、时间与 Token 用量显示是否准确。",
    );

    await app.press("id:solo-msg-more-b11-msg-a1");
    await app.waitFor("id:solo-msg-copy-link-b11-msg-a1");
    expect(app.shows("id:solo-msg-delete-b11-msg-a1")).toBe(true);
    await app.keyboard.press("Escape");
    await app.waitFor("id:solo-msg-copy-link-b11-msg-a1", { state: "gone" });
    expect(app.shows("id:solo-msg-copy-link-b11-msg-a1")).toBe(false);
  });
});
