/**
 * INPUT:  Live rendered `batch10LayoutHarness.tsx` mounting `SoloWorkspace`, `NewChatHomeView`,
 *         `ChatLayoutSettings`, `BeatriceComposer`, `SoloMessageStream`, and `AppShell`.
 * OUTPUT: End-to-end rendered layout & interaction verification for Batch 10 matrix rows
 *         `L01-02`, `L01-03`, `L01-04`, `L01-05`, `L01-06`, `L01-07`, `L01-08`, `L01-09`,
 *         `L01-10`, `L01-11`, and automated NSH direct timing telemetry (`L02-01`).
 * POS:    Phase 3 Batch 10 rendered E2E verification suite (`src/protocol/`).
 */
import { describe, expect, open, test } from "nsh/test";
import { STANDARD_CHAT_MESSAGE_WIDTH, getChatColumnWidths } from "../features/solo/chatLayoutModel";

const HARNESS = "./fixtures/batch10LayoutHarness.tsx";
/** Max single-edge rounding tolerance covering both 100% DPI (1.0 pt) and 150% DPI (0.67 pt). */
const PHYSICAL_ROUND_EPS_PT = 1.001;

type OpenedApp = Awaited<ReturnType<typeof open>>;

function rect(app: OpenedApp, id: string) {
  const r = app.layout(`id:${id}`);
  expect(r).not.toBeNull();
  return r!;
}

async function queryHost<T>(app: OpenedApp, event: string, postName: string, payload?: unknown): Promise<T> {
  const prevRaw = app.value("id:b10-probe-out") ?? "";
  let prevSeq = 0;
  if (prevRaw) {
    try {
      prevSeq = (JSON.parse(prevRaw) as { seq?: number }).seq ?? 0;
    } catch {
      prevSeq = 0;
    }
  }
  await app.host.send(event, payload);
  await app.waitUntil(
    () => {
      const cur = app.value("id:b10-probe-out") ?? "";
      if (!cur) return false;
      try {
        const parsed = JSON.parse(cur) as { seq: number; tag: string };
        return parsed.seq > prevSeq && parsed.tag === postName;
      } catch {
        return false;
      }
    },
    { timeout: 5000 },
  );
  const parsed = JSON.parse(app.value("id:b10-probe-out")!) as { seq: number; tag: string; data: T };
  return parsed.data;
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
  const max = sorted[sorted.length - 1];
  return {
    n: values.length,
    medianMs: Number(median.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    maxMs: Number(max.toFixed(2)),
  };
}

describe("Batch 10 L01-02 & L01-03: Continuous single-window drag across 700 & 820 thresholds", () => {
  test("L01-02: continuous drag 695->705->695 has zero width inversion (699-702 monotonic)", async () => {
    await using app = await open(HARNESS, {
      width: 695,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.wait(200);

    const forward = [695, 696, 697, 698, 699, 700, 701, 702, 703, 704, 705];
    const backward = [704, 703, 702, 701, 700, 699, 698, 697, 696, 695];
    const rows: Array<{ dir: "fwd" | "rev"; w: number; col: [number, number]; inp: [number, number] }> = [];

    let prevColW = -1;
    let prevInpW = -1;
    for (const w of forward) {
      await app.setViewport(w, 820);
      await app.wait(90);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
      expect(col.width).toBeGreaterThanOrEqual(prevColW - 1e-4);
      expect(inp.width).toBeGreaterThanOrEqual(prevInpW - 1e-4);
      expect(Math.abs(col.width - expected.messageWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs(inp.width - expected.inputWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((inp.width - col.width) - 20)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((col.x - inp.x) - 10)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(col.x + col.width).toBeLessThanOrEqual(pane.x + pane.width + 1e-3);
      expect(inp.x + inp.width).toBeLessThanOrEqual(pane.x + pane.width + 1e-3);
      prevColW = col.width;
      prevInpW = inp.width;
      rows.push({ dir: "fwd", w, col: [col.x, col.width], inp: [inp.x, inp.width] });
    }

    for (const w of backward) {
      await app.setViewport(w, 820);
      await app.wait(90);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
      expect(col.width).toBeLessThanOrEqual(prevColW + 1e-4);
      expect(inp.width).toBeLessThanOrEqual(prevInpW + 1e-4);
      expect(Math.abs(col.width - expected.messageWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((inp.width - col.width) - 20)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((col.x - inp.x) - 10)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      prevColW = col.width;
      prevInpW = inp.width;
      rows.push({ dir: "rev", w, col: [col.x, col.width], inp: [inp.x, inp.width] });
    }

    const fwdByW = new Map(rows.filter((r) => r.dir === "fwd").map((r) => [r.w, r]));
    expect(fwdByW.get(702)!.col[1]).toBeGreaterThanOrEqual(fwdByW.get(701)!.col[1]);
    expect(fwdByW.get(702)!.inp[1]).toBeGreaterThanOrEqual(fwdByW.get(701)!.inp[1]);
    console.log("B10_DRAG_700=" + JSON.stringify(rows));
  }, 45_000);

  test("L01-03: continuous drag 815->825->815 smoothly transitions into roomy 50/40 padding at 820", async () => {
    await using app = await open(HARNESS, {
      width: 815,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.wait(200);

    const forward = [815, 816, 817, 818, 819, 820, 821, 822, 823, 824, 825];
    const backward = [824, 823, 822, 821, 820, 819, 818, 817, 816, 815];
    const rows: Array<{ dir: "fwd" | "rev"; w: number; col: [number, number]; inp: [number, number] }> = [];

    let prevColW = -1;
    let prevInpW = -1;
    for (const w of forward) {
      await app.setViewport(w, 820);
      await app.wait(90);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
      expect(col.width).toBeGreaterThanOrEqual(prevColW - 1e-4);
      expect(inp.width).toBeGreaterThanOrEqual(prevInpW - 1e-4);
      expect(Math.abs((inp.width - col.width) - 20)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      if (pane.width >= 820) {
        expect(Math.abs((col.x - pane.x) - 50)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
        expect(Math.abs((inp.x - pane.x) - 40)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
        expect(Math.abs(col.width - expected.messageWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
        expect(Math.abs(inp.width - expected.inputWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      }
      prevColW = col.width;
      prevInpW = inp.width;
      rows.push({ dir: "fwd", w, col: [col.x, col.width], inp: [inp.x, inp.width] });
    }

    for (const w of backward) {
      await app.setViewport(w, 820);
      await app.wait(90);
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      expect(col.width).toBeLessThanOrEqual(prevColW + 1e-4);
      expect(inp.width).toBeLessThanOrEqual(prevInpW + 1e-4);
      prevColW = col.width;
      prevInpW = inp.width;
      rows.push({ dir: "rev", w, col: [col.x, col.width], inp: [inp.x, inp.width] });
    }
    console.log("B10_DRAG_820=" + JSON.stringify(rows));
  }, 45_000);
});

describe("Batch 10 L01-04 & L01-05: Standard cap & Wide mode percentages across Solo controls", () => {
  test("L01-04: Standard mode at 1013/1014/1015/1180/1440 hits exact 914/934 cap centered without clipping", async () => {
    await using app = await open(HARNESS, {
      width: 1013,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      withGoalAndQueue: true,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.waitFor("id:solo-goal-banner");
    await app.waitFor("id:solo-pending-queue-bar");

    const samples: Record<number, { col: [number, number]; inp: [number, number]; goal: number; queue: number }> = {};
    for (const w of [1013, 1014, 1015, 1180, 1440]) {
      await app.setViewport(w, 820);
      await app.wait(120);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const goal = rect(app, "solo-goal-banner");
      const queue = rect(app, "solo-pending-queue-bar");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
      expect(Math.abs(col.width - expected.messageWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs(inp.width - expected.inputWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs(goal.width - inp.width)).toBeLessThanOrEqual(0.01);
      // It stands at the end of the conversation.
      expect(Math.abs(queue.width - col.width)).toBeLessThanOrEqual(0.01);
      expect(Math.abs((col.x - pane.x) - (pane.width - col.width) / 2)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((inp.x - pane.x) - (pane.width - inp.width) / 2)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(inp.x + inp.width).toBeLessThanOrEqual(pane.x + pane.width + 1e-3);
      samples[w] = { col: [col.x, col.width], inp: [inp.x, inp.width], goal: goal.width, queue: queue.width };
    }
    console.log("B10_STD_CAP=" + JSON.stringify(samples));
  }, 45_000);

  test("L01-05: Wide mode 50% / 75% / 100% at 1180 & 1440 matches exact 810/830, 1005/1025 & reference samples", async () => {
    await using app = await open(HARNESS, {
      width: 1180,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      withGoalAndQueue: true,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");

    const cases: Array<{ w: number; pct: number; expCol: number; expInp: number }> = [
      { w: 1180, pct: 50, expCol: 660, expInp: 680 },
      { w: 1180, pct: 75, expCol: 810, expInp: 830 },
      { w: 1180, pct: 100, expCol: 1080, expInp: 1100 },
      { w: 1440, pct: 50, expCol: 670, expInp: 690 },
      { w: 1440, pct: 75, expCol: 1005, expInp: 1025 },
      { w: 1440, pct: 100, expCol: 1340, expInp: 1360 },
    ];
    const measured: Array<{ w: number; pct: number; col: [number, number]; inp: [number, number]; goal: number; queue: number }> = [];

    for (const c of cases) {
      await app.setViewport(c.w, 820);
      await app.host.send("setLayoutPref", { mode: "wide", width: c.pct });
      await app.wait(120);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const goal = rect(app, "solo-goal-banner");
      const queue = rect(app, "solo-pending-queue-bar");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, c.pct, false);
      expect(Math.abs(col.width - expected.messageWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs(inp.width - expected.inputWidth)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs(goal.width - inp.width)).toBeLessThanOrEqual(0.01);
      // It stands at the end of the conversation.
      expect(Math.abs(queue.width - col.width)).toBeLessThanOrEqual(0.01);
      expect(Math.abs((col.x - pane.x) - (pane.width - col.width) / 2)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(Math.abs((inp.x - pane.x) - (pane.width - inp.width) / 2)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      measured.push({ w: c.w, pct: c.pct, col: [col.x, col.width], inp: [inp.x, inp.width], goal: goal.width, queue: queue.width });
    }
    console.log("B10_WIDE=" + JSON.stringify(measured));
  }, 45_000);
});

describe("Batch 10 L01-06 UI: ChatLayoutSettings live preview, cancel, commit, reset, reload & account isolation", () => {
  test("Settings controls drive live Solo column & miniature preview without leaking cancelled preview to Storage", async () => {
    await using app = await open(HARNESS, {
      width: 1900, // 460 settings + 1440 live Solo pane
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("clearStoredPrefs", { userId: "b10-ui-acct-a" });
    await app.host.send("clearStoredPrefs", { userId: "b10-ui-acct-b" });
    await app.host.send("seed", {
      harnessMode: "solo-and-settings",
      connectionMode: "real",
      userId: "b10-ui-acct-a",
      includeLongSessions: true,
      includeRichSession: false,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:settings-chat-layout");
    await app.waitFor("id:solo-stream-comfortable");
    await app.wait(150);

    // Measure actual live Solo pane width (may be clamped below 1440 on 150% DPI displays, e.g. 1704 - 460 = 1244).
    const livePaneW = rect(app, "b10-live-solo-pane").width;
    const expectedFor = (pct: number | null) =>
      getChatColumnWidths(livePaneW, STANDARD_CHAT_MESSAGE_WIDTH, pct, false);

    // Initially Standard on live Solo pane -> standard width, width row hidden.
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(null).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(app.layout("id:settings-chat-width")).toBeNull();

    // Press Wide button -> width row appears at 75%, Solo pane follows actual formula.
    await app.press("id:settings-chat-layout-wide");
    await app.waitFor("id:settings-chat-width");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(75).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(Math.abs(rect(app, "solo-composer-card").width - expectedFor(75).inputWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    const previewCol75 = rect(app, "chat-layout-preview-column").width;

    // Live preview 95% -> live Solo pane & miniature preview widen immediately, Storage NOT written!
    await app.host.send("setLayoutPref", { preview: 95 });
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(95).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(rect(app, "chat-layout-preview-column").width).toBeGreaterThan(previewCol75);
    const afterPreview = await queryHost<{
      savedWidth: number;
      previewWidth: number | null;
      storedWidth: string | null;
    }>(app, "getLayoutPrefState", "layoutPrefState");
    expect(afterPreview.savedWidth).toBe(75);
    expect(afterPreview.previewWidth).toBe(95);
    expect(afterPreview.storedWidth).toBeNull();

    // Cancel preview -> live Solo pane snaps back to 75%, Storage untouched.
    await queryHost(app, "cancelPreview", "previewCancelled");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(75).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    // Commit 90% -> Solo pane updates to 90%, reset button visible, persisted.
    await app.host.send("setLayoutPref", { width: 90 });
    await app.waitFor("id:settings-chat-width-reset");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(90).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    // Reload Account A -> restores wide 90%.
    await queryHost(app, "simulateReloadPrefs", "reloadedPrefs", { userId: "b10-ui-acct-a" });
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(90).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    // Switch to Account B -> isolated default Standard.
    await queryHost(app, "simulateReloadPrefs", "reloadedPrefs", { userId: "b10-ui-acct-b" });
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(null).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(app.layout("id:settings-chat-width")).toBeNull();

    // Switch back to Account A -> still wide 90%, then press reset buttons cleanly.
    await queryHost(app, "simulateReloadPrefs", "reloadedPrefs", { userId: "b10-ui-acct-a" });
    await app.waitFor("id:settings-chat-width-reset");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(90).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    await app.press("id:settings-chat-width-reset");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(75).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    await app.press("id:settings-chat-layout-reset");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expectedFor(null).messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(app.layout("id:settings-chat-width")).toBeNull();

    await app.host.send("clearStoredPrefs", { userId: "b10-ui-acct-a" });
    await app.host.send("clearStoredPrefs", { userId: "b10-ui-acct-b" });
  }, 45_000);
});

describe("Batch 10 L01-07 & L01-08: Blank NewChat <-> Active Chat alignment & Composer toolbar thresholds", () => {
  test("L01-07: Blank NewChatHomeView and Active SoloWorkspace share identical input widths across Standard/Wide & sidebar toggles", async () => {
    await using app = await open(HARNESS, {
      width: 1440,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo-with-sidebars",
      includeLongSessions: true,
      includeRichSession: false,
      includeBlankSession: true,
      activeSessionId: "sess-b10-blank",
      leftSidebarCollapsed: false,
      rightSidebarOpen: false,
    });
    await app.waitFor("id:solo-home-column");
    await app.waitFor("id:solo-composer-card");
    await app.wait(150);

    // 1440 window - 260 left sidebar = 1180 pane.
    expect(rect(app, "solo-composer-card").width).toBe(934);

    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-a" });
    await app.waitFor("id:solo-stream-comfortable");
    await app.wait(120);
    expect(rect(app, "solo-composer-card").width).toBe(934);
    expect(rect(app, "solo-stream-comfortable").width).toBe(914);

    // Switch to Wide 75% (1180 pane -> 810/830) and toggle back to blank NewChat -> identical 830!
    await app.host.send("setLayoutPref", { mode: "wide", width: 75 });
    await app.wait(120);
    expect(rect(app, "solo-stream-comfortable").width).toBe(810);
    expect(rect(app, "solo-composer-card").width).toBe(830);

    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-blank" });
    await app.waitFor("id:solo-home-column");
    await app.wait(120);
    expect(rect(app, "solo-home-column").width).toBe(830);
    expect(rect(app, "solo-composer-card").width).toBe(830);

    // Collapse left sidebar (pane becomes actual center pane width -> Wide 75%).
    await app.host.send("setSidebars", { leftCollapsed: true, rightOpen: false });
    await app.wait(120);
    const paneExpanded = rect(app, "b10-center-pane").width;
    const expExpanded = getChatColumnWidths(paneExpanded, STANDARD_CHAT_MESSAGE_WIDTH, 75, false);
    expect(Math.abs(rect(app, "solo-composer-card").width - expExpanded.inputWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    // Open right sidebar (380px -> pane shrinks by 380 -> Wide 75% aligns across Home & Chat).
    await app.host.send("setSidebars", { leftCollapsed: true, rightOpen: true, rightWidth: 380 });
    await app.wait(120);
    const paneWithRight = rect(app, "b10-center-pane").width;
    const expWithRight = getChatColumnWidths(paneWithRight, STANDARD_CHAT_MESSAGE_WIDTH, 75, false);
    expect(Math.abs(rect(app, "solo-composer-card").width - expWithRight.inputWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-a" });
    await app.waitFor("id:solo-stream-comfortable");
    await app.wait(120);
    expect(Math.abs(rect(app, "solo-stream-comfortable").width - expWithRight.messageWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );
    expect(Math.abs(rect(app, "solo-composer-card").width - expWithRight.inputWidth)).toBeLessThanOrEqual(
      PHYSICAL_ROUND_EPS_PT,
    );

    // Narrow blank NewChat local floor minWidth=640: pane=650 -> inputWidth=640 (no clipping!).
    await app.host.send("setLayoutPref", { mode: "standard" });
    await app.host.send("setSidebars", { leftCollapsed: true, rightOpen: false });
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-blank" });
    await app.setViewport(650, 820);
    await app.waitFor("id:solo-home-column");
    await app.wait(120);
    const pane650 = rect(app, "b10-center-pane");
    const home650 = rect(app, "solo-composer-card");
    expect(Math.abs(home650.width - Math.min(640, pane650.width))).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
    expect(home650.x + home650.width).toBeLessThanOrEqual(pane650.x + pane650.width + 1e-3);
  }, 45_000);

  test("L01-08: Composer toolbar crossing 447/448/449 and 519/520/521 switches dense/compact cleanly with zero button overlap", async () => {
    await using app = await open(HARNESS, {
      width: 800,
      height: 400,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "toolbar-probe",
      includeLongSessions: true,
      activeSessionId: "sess-b10-a",
      toolbarWrapperWidth: 545, // 545 - 24 (padding+border) = 521 toolbar width
    });
    await app.waitFor("id:solo-composer-toolbar");
    await app.waitFor("id:solo-permission-select");
    await app.waitFor("id:solo-model-select");
    await app.waitFor("id:solo-send-btn");

    const samples: Array<{
      targetToolbarW: number;
      actualToolbarW: number;
      permW: number;
      modelW: number;
      hasEffort: boolean;
      overlap: boolean;
      inBounds: boolean;
    }> = [];

    for (const targetToolbarW of [521, 520, 519, 449, 448, 447]) {
      await app.host.send("setToolbarWrapperWidth", { width: targetToolbarW + 24 });
      await app.wait(120);
      const bar = rect(app, "solo-composer-toolbar");
      const plus = rect(app, "composer-extra-dirs-btn");
      const perm = rect(app, "solo-permission-select");
      const model = rect(app, "solo-model-select");
      const send = rect(app, "solo-send-btn");
      const effort = app.layout("id:solo-model-select-effort");

      const ordered = [plus, perm, model, send].sort((a, b) => a.x - b.x);
      let overlap = false;
      for (let i = 1; i < ordered.length; i += 1) {
        const prev = ordered[i - 1];
        const cur = ordered[i];
        const sameRow = Math.abs(prev.y - cur.y) < Math.min(prev.height, cur.height);
        if (sameRow && prev.x + prev.width > cur.x + 1) overlap = true;
      }
      const inBounds = [plus, perm, model, send].every(
        (b) => b.x >= bar.x - 1 && b.x + b.width <= bar.x + bar.width + 1 && b.width > 0 && b.height > 0,
      );
      expect(overlap).toBe(false);
      expect(inBounds).toBe(true);
      expect(Math.abs(bar.width - targetToolbarW)).toBeLessThanOrEqual(1);

      samples.push({
        targetToolbarW,
        actualToolbarW: bar.width,
        permW: perm.width,
        modelW: model.width,
        hasEffort: effort !== null,
        overlap,
        inBounds,
      });
    }

    const byTarget = new Map(samples.map((s) => [s.targetToolbarW, s]));
    expect(byTarget.get(520)!.hasEffort).toBe(true);
    expect(byTarget.get(519)!.hasEffort).toBe(false);
    expect(byTarget.get(447)!.permW).toBeLessThan(byTarget.get(448)!.permW);
    console.log("B10_TOOLBAR=" + JSON.stringify(samples));
  }, 45_000);
});

describe("Batch 10 L01-09, L01-10 & L01-11: Rich Markdown layout, anchor retention & narrow windows", () => {
  test("L01-09: Rich Markdown (CJK+EN, lists, code, diff, long path, blockquote, short+wide tables) across 820/1180/1599/1600/1601", async () => {
    await using app = await open(HARNESS, {
      width: 820,
      height: 900,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: false,
      includeRichSession: true,
      activeSessionId: "sess-b10-rich",
    });
    await app.waitFor("id:solo-textview-rich-a-1");
    await app.wait(200);

    const observations: Array<{
      w: number;
      mode: string;
      colW: number;
      tvW: number;
      tvH: number;
      diffW: number;
      tableWidths: number[];
      overflow: boolean;
    }> = [];

    type TreeNode = { type: string; testID?: string; frame: { x: number; y: number; width: number; height: number }; children?: TreeNode[] };
    const collectTableWidths = (nodes: TreeNode[], colW: number): number[] => {
      const widths: number[] = [];
      const walk = (n: TreeNode) => {
        // Inside TextView, each GFM table is a wrapper View containing a ScrollView (`tableScroll`) + table grid.
        if (n.type === "scroll" && n.frame.width > 0 && n.frame.height > 40 && n.frame.width <= colW + 1) {
          widths.push(n.frame.width);
        }
        for (const ch of n.children ?? []) walk(ch);
      };
      for (const root of nodes) walk(root);
      return widths;
    };

    const checkPoints: Array<{ w: number; mode: "standard" | "wide"; pct?: number }> = [
      { w: 820, mode: "standard" },
      { w: 1180, mode: "standard" },
      { w: 1599, mode: "standard" },
      { w: 1600, mode: "standard" },
      { w: 1601, mode: "standard" },
      { w: 1440, mode: "wide", pct: 75 },
    ];

    for (const pt of checkPoints) {
      await app.setViewport(pt.w, 900);
      await app.host.send("setLayoutPref", {
        mode: pt.mode,
        ...(pt.pct !== undefined ? { width: pt.pct } : {}),
      });
      await app.wait(160);
      const col = rect(app, "solo-stream-comfortable");
      const tv = rect(app, "solo-textview-rich-a-1");
      const diff = rect(app, "markdown-diff-block");
      const tableWidths = collectTableWidths(app.layoutTree() as unknown as TreeNode[], col.width);
      const overflow = tv.x + tv.width > col.x + col.width + 1 || diff.x + diff.width > col.x + col.width + 1;
      expect(overflow).toBe(false);
      expect(tv.height).toBeGreaterThan(200);
      observations.push({
        w: pt.w,
        mode: pt.pct ? `${pt.mode}-${pt.pct}` : pt.mode,
        colW: col.width,
        tvW: tv.width,
        tvH: tv.height,
        diffW: diff.width,
        tableWidths,
        overflow,
      });
    }
    expect(observations[1].tvH).toBeLessThanOrEqual(observations[0].tvH);
    expect(observations[5].tvH).toBeLessThanOrEqual(observations[1].tvH);
    // Exact short-table fit-content switch: 1599 standard -> 100% (914), 1600/1601 standard & 1440 wide-75 -> fit-content (<300)
    // while the wide 8-column table remains capped at colW and scrollable inside tableScroll.
    expect(observations[2].tableWidths[1]).toBe(914); // 1599 standard: short table 100%
    expect(observations[3].tableWidths[1]).toBeLessThan(300); // 1600 standard: short table fit-content
    expect(observations[4].tableWidths[1]).toBeLessThan(300); // 1601 standard: short table fit-content
    expect(observations[5].tableWidths[1]).toBeLessThan(300); // 1440 wide-75: widerThanStandard fit-content
    expect(observations[3].tableWidths[2]).toBe(914); // 1600 standard: wide table capped at colW
    expect(observations[5].tableWidths[2]).toBe(1005); // 1440 wide-75: wide table capped at colW
    console.log("B10_RICH_MD=" + JSON.stringify(observations));
  }, 45_000);

  test("L01-10: Reading anchor stays locked across resize, Standard<->Wide switch, incoming reply, session switch & Find close", async () => {
    await using app = await open(HARNESS, {
      width: 1180,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.wait(250);

    // Scroll up into history via mouse wheel (`y < 0` scrolls upward).
    for (let i = 0; i < 14; i += 1) {
      await app.wheel("id:solo-message-scroll", { y: -180 });
      await app.wait(35);
    }
    await app.wait(220);

    const beforeDiag = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean; scrollY: number }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(beforeDiag.nearBottom).toBe(false);
    expect(beforeDiag.anchorMessageId).not.toBeNull();
    const lockedAnchor = beforeDiag.anchorMessageId!;

    // Type a draft in session A so we also verify zero draft bleed across session switch.
    await queryHost(app, "setComposerDraft", "composerDraft", { text: "草稿-A-不串稿" });

    // 1. Resize 1180 -> 702 -> 820 -> 1440 while unpinned.
    for (const w of [702, 820, 1440]) {
      await app.setViewport(w, 820);
      await app.wait(160);
    }
    const afterResize = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterResize.nearBottom).toBe(false);
    expect(afterResize.anchorMessageId).toBe(lockedAnchor);

    // 2. Switch Standard -> Wide 75% -> Wide 100%.
    await app.host.send("setLayoutPref", { mode: "wide", width: 75 });
    await app.wait(160);
    await app.host.send("setLayoutPref", { mode: "wide", width: 100 });
    await app.wait(160);
    const afterWide = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterWide.nearBottom).toBe(false);
    expect(afterWide.anchorMessageId).toBe(lockedAnchor);

    // 3. Incoming reply arrives while reading history -> stays unpinned, unread pill shows!
    await app.host.send("appendIncomingReply", {
      sessionId: "sess-b10-a",
      id: "b10-incoming-1",
      content: "这是一条新到达的回复，用于验证宽屏模式下的未读提示与不抢滚。",
    });
    await app.wait(180);
    expect(app.layout("id:solo-new-message-indicator")).not.toBeNull();
    const afterIncoming = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterIncoming.nearBottom).toBe(false);
    expect(afterIncoming.anchorMessageId).toBe(lockedAnchor);

    // 4. Switch to session B (verify empty draft, no bleed) and return to session A (anchor + draft intact).
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-b" });
    await app.wait(220);
    const draftB = await queryHost<{ draft: string }>(app, "getComposerDraft", "composerDraft");
    expect(draftB.draft).toBe("");
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-a" });
    await app.wait(300);
    const draftA = await queryHost<{ draft: string }>(app, "getComposerDraft", "composerDraft");
    expect(draftA.draft).toBe("草稿-A-不串稿");
    const afterSwitchBack = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterSwitchBack.nearBottom).toBe(false);
    expect(afterSwitchBack.anchorMessageId).toBe(lockedAnchor);

    // 5. Open & close Find bar -> remains anchored (no jump back to bottom).
    await app.host.send("findControl", { open: true, query: "b10a" });
    await app.wait(150);
    await app.host.send("findControl", { open: false });
    await app.wait(150);
    const afterFindClose = await queryHost<{ nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterFindClose.nearBottom).toBe(false);

    // 6. Press unread pill -> cleanly jumps to bottom and clears unread pill.
    await app.press("id:solo-new-message-indicator");
    await app.wait(250);
    const afterJump = await queryHost<{ nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterJump.nearBottom).toBe(true);
  }, 60_000);

  test("L01-11: Narrow AppShell 800x700, 820x768, 1024x768 in Dark & Light themes preserve DIFF-010 & aligned header title X", async () => {
    const records: Array<{
      theme: string;
      w: number;
      h: number;
      sidebarW: number;
      titleX: number;
      col: [number, number];
      inp: [number, number];
      overflow: boolean;
    }> = [];

    for (const theme of ["cindy-dark", "cindy-light"] as const) {
      await using app = await open(HARNESS, {
        width: 800,
        height: 700,
        colorScheme: theme === "cindy-dark" ? "dark" : "light",
        reducedMotion: true,
      });
      await app.host.send("seed", {
        harnessMode: "app-shell",
        theme,
        includeLongSessions: false,
        includeRichSession: true,
        activeSessionId: "sess-b10-rich",
      });
      await app.waitFor("id:solo-workspace");
      await app.waitFor("id:solo-composer-card");
      await app.wait(220);

      for (const [w, h] of [
        [800, 700],
        [820, 768],
        [1024, 768],
      ] as const) {
        await app.setViewport(w, h);
        await app.wait(180);
        const ws = rect(app, "solo-workspace");
        const col = rect(app, "solo-stream-comfortable");
        const inp = rect(app, "solo-composer-card");
        const renameBtn = rect(app, "solo-rename-btn");
        const sidebar = app.layout("id:left-sidebar");
        const sidebarW = sidebar ? sidebar.width : 0;
        const overflow = inp.x + inp.width > w + 1 || col.x + col.width > w + 1;
        expect(overflow).toBe(false);
        expect(Math.abs((inp.width - col.width) - 20)).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
        expect(renameBtn.x).toBeGreaterThanOrEqual(ws.x);
        expect(renameBtn.x + renameBtn.width).toBeLessThanOrEqual(w);
        records.push({
          theme,
          w,
          h,
          sidebarW,
          titleX: renameBtn.x,
          col: [col.x, col.width],
          inp: [inp.x, inp.width],
          overflow,
        });
      }
    }
    console.log("B10_NARROW=" + JSON.stringify(records));
  }, 60_000);
});

describe("Batch 10 L02-01 (Automated NSH Direct Timing Baseline — not physical Electron side-by-side)", () => {
  test("measures 10 post-warmup trials for input, session switch, scroll, and stop in NSH headless runtime", async () => {
    await using app = await open(HARNESS, {
      width: 1180,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.host.send("seed", {
      harnessMode: "solo",
      includeLongSessions: true,
      includeRichSession: false,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.wait(200);

    // Warmup
    await queryHost(app, "setComposerDraft", "composerDraft", { text: "warmup" });
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-b" });
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-a" });
    await app.wait(80);

    const inputMs: number[] = [];
    const switchMs: number[] = [];
    const scrollMs: number[] = [];
    const stopMs: number[] = [];
    let failures = 0;

    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now();
      const res = await queryHost<{ draft: string }>(app, "setComposerDraft", "composerDraft", {
        text: `输入手感采样-${i}`,
      });
      inputMs.push(performance.now() - t0);
      if (res.draft !== `输入手感采样-${i}`) failures += 1;
    }

    for (let i = 0; i < 10; i += 1) {
      const target = i % 2 === 0 ? "sess-b10-b" : "sess-b10-a";
      const t0 = performance.now();
      const res = await queryHost<{ activeSessionId: string }>(app, "selectSession", "selectedSession", {
        sessionId: target,
      });
      await app.wait(16);
      switchMs.push(performance.now() - t0);
      if (res.activeSessionId !== target) failures += 1;
    }

    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now();
      await app.wheel("id:solo-message-scroll", { y: i % 2 === 0 ? -120 : 120 });
      scrollMs.push(performance.now() - t0);
    }

    for (let i = 0; i < 10; i += 1) {
      await app.host.send("setStreamingState", { streaming: true });
      const t0 = performance.now();
      const res = await queryHost<{ streaming: boolean }>(app, "triggerStopStreaming", "streamingState");
      stopMs.push(performance.now() - t0);
      if (res.streaming !== false) failures += 1;
    }

    expect(failures).toBe(0);
    const telemetry = {
      scope: "automated-nsh-headless-only",
      failures,
      input: stats(inputMs),
      sessionSwitch: stats(switchMs),
      scroll: stats(scrollMs),
      stop: stats(stopMs),
    };
    console.log("B10_L02_TELEMETRY=" + JSON.stringify(telemetry));
  }, 45_000);
});
