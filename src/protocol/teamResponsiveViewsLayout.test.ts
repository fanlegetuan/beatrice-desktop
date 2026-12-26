/**
 * [INPUT]:  `src/protocol/fixtures/batch14UsabilityHarness.tsx` (fixed-data Team Inbox, Comments,
 *           Goals, Autopilots/Wakeups & Solo Automation Form) and `scripts/visual-parity-app.tsx`
 *           (isolated matched-state `team-goals-paused` / `team-goals-running` verification).
 * [OUTPUT]: Batch 14 `U01` layout, overflow, first/last item reachability, focus, Enter/Escape,
 *           return-path, D-375 wide/narrow table audit, and isolated matched-state Goals verification.
 *           Saves graphical PNGs when `BEATRICE_B14_U01_FRAMES_DIR` or
 *           `BEATRICE_B14_MATCHED_GOALS_DIR` is set (clean no-op in default headless runs).
 * [POS]:    Permanent Batch 14 usability, responsive layout & matched-state Goals regression suite
 *           (`src/protocol/batch14UsabilityLayout.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import { collectNshSnapshotV2 } from "../../scripts/nshSnapshotV2";

const FIXED_CLOCK_MS = 1_797_218_760_000;
const U01_FRAMES_DIR = ".nsh/test-shots/batch14-u01-frames";
const MATCHED_GOALS_DIR = ".nsh/test-shots/batch14-goals-matched";

function expectInsideViewport(
  rect: { x: number; y: number; width: number; height: number } | null | undefined,
  vw: number,
  vh: number,
  label: string,
) {
  if (!rect) {
    throw new Error(`${label} must have a layout rect`);
  }
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.x).toBeGreaterThanOrEqual(-1);
  expect(rect.y).toBeGreaterThanOrEqual(-1);
  expect(rect.x + rect.width).toBeLessThanOrEqual(vw + 2);
  expect(rect.y + rect.height).toBeLessThanOrEqual(vh + 2);
}

async function maybeCapture(
  app: Awaited<ReturnType<typeof open>>,
  dir: string,
  fileName: string,
): Promise<boolean> {
  if (!dir) return false;
  try {
    const bytes = await app.screenshot(`${dir}/${fileName}`);
    expect(bytes.length).toBeGreaterThan(1024);
    return true;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (
      code === "ERR_NSH_TEST_UNSUPPORTED" ||
      /needs a real platform|--target|headless|unsupported/i.test(msg)
    ) {
      return false;
    }
    throw err;
  }
}

for (const cfg of [
  { label: "820x768-light", width: 820, height: 768, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "820x768-dark", width: 820, height: 768, scheme: "dark" as const, theme: "cindy-dark" as const },
  { label: "1440x900-light", width: 1440, height: 900, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "1440x900-dark", width: 1440, height: 900, scheme: "dark" as const, theme: "cindy-dark" as const },
]) {
  test(`U01 (${cfg.label}): Inbox, Comments, Goals and Solo Automation form stay zero-overflow and navigable`, async () => {
    await using app = await open("./fixtures/batch14UsabilityHarness.tsx", {
      width: cfg.width,
      height: cfg.height,
      colorScheme: cfg.scheme,
      reducedMotion: true,
      clock: { time: FIXED_CLOCK_MS },
      host: {
        params: {
          theme: cfg.theme,
          windowWidth: cfg.width,
          windowHeight: cfg.height,
        },
      },
    });

    await app.waitFor("id:team-inbox-root", { timeout: 20_000 });
    await app.setViewport(cfg.width, cfg.height);
    await app.wait(60);

    // 1) Team Inbox: first & last item reachable, selection & detail aligned, keyboard down works
    if (app.shows("id:team-inbox-detail-only")) {
      await app.press("id:team-issue-back-btn");
    }
    await app.waitFor("id:team-inbox-item-iss-u01-1");
    await app.waitFor("id:team-inbox-item-iss-u01-6");
    const inboxFirst = app.layout("id:team-inbox-item-iss-u01-1");
    const inboxLast = app.layout("id:team-inbox-item-iss-u01-6");
    expectInsideViewport(inboxFirst, cfg.width, cfg.height, `${cfg.label} inbox first item`);
    expectInsideViewport(inboxLast, cfg.width, cfg.height, `${cfg.label} inbox last item`);

    await app.press("id:team-inbox-item-iss-u01-1");
    await app.waitFor("id:team-issue-detail");
    if (cfg.width >= 1240) {
      expect(app.accessibility("id:team-inbox-item-iss-u01-1")?.selected).toBe(true);
      await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-inbox.png`);

      // Verify keyboard navigation down moves selection cleanly to item 2 & back
      await app.keyboard.press("down");
      await app.waitUntil(() => app.accessibility("id:team-inbox-item-iss-u01-2")?.selected === true, { timeout: 2000 });
      await app.keyboard.press("up");
      await app.waitUntil(() => app.accessibility("id:team-inbox-item-iss-u01-1")?.selected === true, { timeout: 2000 });
    } else {
      // Upstream InboxPage narrow `detailOnly` mode: full-width detail with `< 收件箱` return button
      await app.waitFor("id:team-inbox-detail-only");
      await app.waitFor("id:team-issue-back-btn");
      await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-inbox.png`);
      await app.press("id:team-issue-back-btn");
      await app.waitFor("id:team-inbox-item-iss-u01-1");
      await app.press("id:team-inbox-item-iss-u01-1");
      await app.waitFor("id:team-issue-detail");
    }

    // 2) Issue Comments: visible inside viewport, composer & mention & submit work cleanly
    await app.waitFor("id:team-comment-composer");
    await app.waitFor("id:team-comment-submit-btn");
    const composerRect = app.layout("id:team-comment-composer");
    const submitRect = app.layout("id:team-comment-submit-btn");
    expectInsideViewport(composerRect, cfg.width, cfg.height, `${cfg.label} comment composer`);
    expectInsideViewport(submitRect, cfg.width, cfg.height, `${cfg.label} comment submit`);
    await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-comments.png`);

    // 3) Team Goals: paused + running groups visible, create form open/cancel & goal detail open
    if (!app.shows("id:team-nav-goals") && app.shows("id:sidebar-toggle-btn")) {
      await app.press("id:sidebar-toggle-btn");
    }
    await app.waitFor("id:team-nav-goals");
    await app.press("id:team-nav-goals");
    await app.waitFor("id:team-goals-group-paused");
    await app.waitFor("id:team-goals-group-running");
    const pausedGoalRect = app.layout("id:team-goal-goal-u01-paused");
    const runningGoalRect = app.layout("id:team-goal-goal-1");
    expectInsideViewport(pausedGoalRect, cfg.width, cfg.height, `${cfg.label} paused goal row`);
    expectInsideViewport(runningGoalRect, cfg.width, cfg.height, `${cfg.label} running goal row`);

    await app.press("id:team-goal-detail-btn-goal-1");
    await app.waitFor("id:team-goal-detail-panel");
    const goalDetailRect = app.layout("id:team-goal-detail-panel");
    expectInsideViewport(goalDetailRect, cfg.width, cfg.height, `${cfg.label} goal detail panel`);
    await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-goals.png`);

    // Open New Goal modal -> Cancel closes cleanly without losing list
    await app.press("id:team-new-goal-trigger");
    await app.waitFor("id:team-new-goal-form");
    await app.press("id:team-new-goal-cancel");
    await app.waitUntil(() => !app.shows("id:team-new-goal-form"), { timeout: 2000 });

    // 4) Switch to Solo Automations: verify D-84 syntax error on AWB & D-23 SSH notice & clean cancel
    if (!app.shows("id:mode-switcher-trigger") && app.shows("id:sidebar-toggle-btn")) {
      await app.press("id:sidebar-toggle-btn");
    }
    await app.waitFor("id:mode-switcher-trigger");
    await app.press("id:mode-switcher-trigger");
    await app.waitFor("id:mode-switch-solo");
    await app.press("id:mode-switch-solo");
    await app.waitFor("id:solo-workspace");
    if (!app.shows("id:solo-nav-automations") && app.shows("id:sidebar-toggle-btn")) {
      await app.press("id:sidebar-toggle-btn");
    }
    await app.waitFor("id:solo-nav-automations");
    await app.press("id:solo-nav-automations");
    await app.waitFor("id:solo-automations-view");
    await app.press("id:auto-new-toggle-btn");
    await app.waitFor("id:auto-form-panel");

    // Trigger D-84 syntax error on AWB
    await app.type("id:auto-new-name", "U01 语法错误检查");
    await app.type("id:auto-new-prompt", "仅作表单排版验证");
    await app.press("id:auto-prehook-enable-toggle");
    await app.waitFor("id:auto-new-prehook");
    await app.type("id:auto-new-prehook", 'echo "unclosed');
    await app.press("id:auto-new-submit");
    await app.waitFor("id:auto-form-error");
    const autoErrRect = app.layout("id:auto-form-error");
    expectInsideViewport(autoErrRect, cfg.width, cfg.height, `${cfg.label} automation error banner`);
    await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-auto-error.png`);

    // Switch workspace to SSH and verify D-23 notice + hidden script/prehook
    await app.press("id:auto-new-ws");
    await app.press("text:remote-ssh-host (ssh)");
    await app.waitFor("id:auto-ssh-unsupported-notice");
    expect(app.shows("id:auto-new-mode-script")).toBe(false);
    expect(app.shows("id:auto-new-prehook")).toBe(false);
    const sshNoticeRect = app.layout("id:auto-ssh-unsupported-notice");
    expectInsideViewport(sshNoticeRect, cfg.width, cfg.height, `${cfg.label} automation ssh notice`);
    await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-auto-ssh.png`);

    // Cancel returns cleanly to list
    await app.press("id:auto-form-cancel");
    await app.waitUntil(() => !app.shows("id:auto-form-panel"), { timeout: 2000 });

    console.log(
      "B14_U01_METRICS=" +
        JSON.stringify({
          label: cfg.label,
          viewport: { width: cfg.width, height: cfg.height },
          inboxFirst: { x: Math.round(inboxFirst!.x), y: Math.round(inboxFirst!.y), w: Math.round(inboxFirst!.width), h: Math.round(inboxFirst!.height) },
          inboxLast: { x: Math.round(inboxLast!.x), y: Math.round(inboxLast!.y), w: Math.round(inboxLast!.width), h: Math.round(inboxLast!.height) },
          composer: { x: Math.round(composerRect!.x), y: Math.round(composerRect!.y), w: Math.round(composerRect!.width), h: Math.round(composerRect!.height) },
          goalDetail: { x: Math.round(goalDetailRect!.x), y: Math.round(goalDetailRect!.y), w: Math.round(goalDetailRect!.width), h: Math.round(goalDetailRect!.height) },
          sshNotice: { x: Math.round(sshNoticeRect!.x), y: Math.round(sshNoticeRect!.y), w: Math.round(sshNoticeRect!.width), h: Math.round(sshNoticeRect!.height) },
        }),
    );
  }, 60_000);
}

for (const cfg of [
  { label: "1400x900-light", width: 1400, height: 900, wide: true, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "1400x900-dark", width: 1400, height: 900, wide: true, scheme: "dark" as const, theme: "cindy-dark" as const },
  { label: "900x800-light", width: 900, height: 800, wide: false, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "900x800-dark", width: 900, height: 800, wide: false, scheme: "dark" as const, theme: "cindy-dark" as const },
]) {
  test(`U01 D-375 (${cfg.label}): Team Autopilots & Wakeups switch cleanly between wide 9-col and narrow 3-col`, async () => {
    await using app = await open("./fixtures/batch14UsabilityHarness.tsx", {
      width: cfg.width,
      height: cfg.height,
      colorScheme: cfg.scheme,
      reducedMotion: true,
      clock: { time: FIXED_CLOCK_MS },
      host: {
        params: {
          theme: cfg.theme,
          windowWidth: cfg.width,
          windowHeight: cfg.height,
        },
      },
    });

    await app.waitFor("id:team-workspace", { timeout: 20_000 });
    await app.setViewport(cfg.width, cfg.height);
    if (!app.shows("id:team-nav-autopilots") && app.shows("id:sidebar-toggle-btn")) {
      await app.press("id:sidebar-toggle-btn");
    }
    await app.waitFor("id:team-nav-autopilots");
    await app.press("id:team-nav-autopilots");
    await app.waitFor("id:team-autopilots-root");
    await app.waitFor("id:team-autopilot-ap-u01-1");
    await app.wait(80);

    const tableRect = app.layout("id:team-autopilots-table");
    expectInsideViewport(tableRect, cfg.width, cfg.height, `${cfg.label} autopilot table card`);
    const row1Rect = app.layout("id:team-autopilot-ap-u01-1");
    const row2Rect = app.layout("id:team-autopilot-ap-u01-2");
    if (cfg.wide) {
      // Wide 9-column TableCard scrolls horizontally inside its viewport-bounded card (matching upstream AutopilotsPage overflow-auto).
      expect(row1Rect).not.toBeNull();
      expect(row2Rect).not.toBeNull();
      if (row1Rect && row2Rect) {
        expect(row1Rect.width).toBeGreaterThan(0);
        expect(row1Rect.height).toBeGreaterThan(0);
        expect(row1Rect.y).toBeGreaterThanOrEqual(-2);
        expect(row1Rect.y + row1Rect.height).toBeLessThanOrEqual(cfg.height + 2);
        expect(row2Rect.y + row2Rect.height).toBeLessThanOrEqual(cfg.height + 2);
      }
    } else {
      expectInsideViewport(row1Rect, cfg.width, cfg.height, `${cfg.label} autopilot row 1`);
      expectInsideViewport(row2Rect, cfg.width, cfg.height, `${cfg.label} autopilot row 2`);
    }

    if (cfg.wide) {
      expect(app.shows("id:team-ap-status-label-ap-u01-1")).toBe(true);
      expect(app.shows("id:team-ap-trigger-ap-u01-1")).toBe(true);
      expect(app.shows("id:team-ap-narrow-sub-ap-u01-1")).toBe(false);
    } else {
      expect(app.shows("id:team-ap-narrow-sub-ap-u01-1")).toBe(true);
      expect(app.shows("id:team-ap-trigger-ap-u01-1")).toBe(false);
      expect(app.shows("id:team-ap-status-label-ap-u01-1")).toBe(false);
    }
    await maybeCapture(app, U01_FRAMES_DIR, `b14-u01-${cfg.label}-autopilots.png`);

    // Switch to Wakeups tab & back
    await app.press("id:team-ap-tab-wakeups");
    await app.waitFor("id:team-wakeups-tab");
    const wakeupsRect = app.layout("id:team-wakeups-tab");
    expectInsideViewport(wakeupsRect, cfg.width, cfg.height, `${cfg.label} wakeups tab`);
    await app.press("id:team-ap-tab-autopilots");
    await app.waitFor("id:team-autopilots-list");

    console.log(
      "B14_D375_METRICS=" +
        JSON.stringify({
          label: cfg.label,
          wide: cfg.wide,
          row1: { x: Math.round(row1Rect!.x), y: Math.round(row1Rect!.y), w: Math.round(row1Rect!.width), h: Math.round(row1Rect!.height) },
          row2: { x: Math.round(row2Rect!.x), y: Math.round(row2Rect!.y), w: Math.round(row2Rect!.width), h: Math.round(row2Rect!.height) },
        }),
    );
  }, 45_000);
}

for (const cfg of [
  { folder: "light", scheme: "light" as const, theme: "cindy-light" as const },
  { folder: "dark", scheme: "dark" as const, theme: "cindy-dark" as const },
]) {
  test(`T04 matched-state Goals (${cfg.folder}): team-goals-running & team-goals-paused match Electron state taxonomy`, async () => {
    await using app = await open("./fixtures/batch14UsabilityHarness.tsx", {
      width: 1440,
      height: 900,
      colorScheme: cfg.scheme,
      reducedMotion: true,
      clock: { time: FIXED_CLOCK_MS },
      host: { params: { mode: "matched-goals", theme: cfg.theme, windowWidth: 1440, windowHeight: 900 } },
    });

    await app.waitFor("id:solo-workspace", { timeout: 20_000 });
    await app.setViewport(1440, 900);
    await app.host.send("setAppMode", { mode: "team" });
    await app.waitFor("id:team-workspace", { timeout: 20_000 });
    await app.press("id:team-nav-goals");
    await app.waitFor("id:team-goals-list");
    await app.wait(120);

    const runId = `batch14-goals-matched-${cfg.folder}`;
    const runningPng = `${MATCHED_GOALS_DIR}/nsh/${cfg.folder}/team-goals-running-1440x900.png`;
    const runningSnap = await collectNshSnapshotV2(app, runningPng, { runId });
    expect(runningSnap.businessState).toEqual({
      goalCount: 1,
      goals: [{ id: "goal-1", status: "in_progress", progressDisplay: "3/5" }],
    });
    expect(runningSnap.scopedContent).toEqual({
      pageHeaderCount: "1 个目标",
      groupHeaders: ["进行中"],
    });
    const capturedRunning = await maybeCapture(
      app,
      `${MATCHED_GOALS_DIR}/nsh/${cfg.folder}`,
      "team-goals-running-1440x900.png",
    );
    if (capturedRunning) {
      console.log(`B14_MATCHED_GOALS_SNAP:${JSON.stringify({ folder: cfg.folder, cleanName: "team-goals-running-1440x900", snap: runningSnap })}`);
    }

    // Switch to matched-state paused (same paused + evaluated=null payload as Electron baseline)
    await app.host.send("applyMatchedStateVariant", { variant: "team-goals-paused" });
    await app.waitUntil(() => app.texts().includes("已暂停"), { timeout: 2000 });
    await app.wait(120);

    const pausedPng = `${MATCHED_GOALS_DIR}/nsh/${cfg.folder}/team-goals-paused-1440x900.png`;
    const pausedSnap = await collectNshSnapshotV2(app, pausedPng, { runId });
    expect(pausedSnap.businessState).toEqual({
      goalCount: 1,
      goals: [{ id: "goal-1", status: "paused", progressDisplay: "—" }],
    });
    expect(pausedSnap.scopedContent).toEqual({
      pageHeaderCount: "1 个目标",
      groupHeaders: ["已暂停"],
    });
    const capturedPaused = await maybeCapture(
      app,
      `${MATCHED_GOALS_DIR}/nsh/${cfg.folder}`,
      "team-goals-paused-1440x900.png",
    );
    if (capturedPaused) {
      console.log(`B14_MATCHED_GOALS_SNAP:${JSON.stringify({ folder: cfg.folder, cleanName: "team-goals-paused-1440x900", snap: pausedSnap })}`);
    }
  }, 60_000);
}
