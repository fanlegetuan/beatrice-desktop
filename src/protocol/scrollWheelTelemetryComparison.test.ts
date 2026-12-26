/**
 * INPUT:  Minimal NSH `<Scroll>` control (`scripts/diff023MinScrollFixture.tsx`) and production
 *         `<SoloMessageStream>` / `<ChatMessageStream>` (`fixtures/batch8ScrollHarness.tsx`).
 * OUTPUT: Phase 2 Batch 9 (`DIFF-023` Rows 17–18) headless automated wheel & trackpad-momentum
 *         telemetry benchmarks comparing minimal control vs production streams:
 *         - Row 17: 3 rounds × 3 single-notch upward wheel steps + 3 rounds × fast reverse
 *           (recording logical pt, physical px via scaleFactor, viewport bounds, settle ms, workCounts)
 *         - Row 18: Trackpad decaying momentum burst + mid-momentum reverse interrupt + incoming
 *           streaming reply during momentum (verifying zero anchor theft & clean unread indicator)
 *         NOTE: Headless synthetic `app.wheel` evidence ONLY — never substitutes for physical
 *               Windows/macOS mouse/trackpad & Electron side-by-side measurements.
 * POS:    Permanent Batch 9 DIFF-023 automated telemetry suite (`src/protocol/`).
 */
import { describe, expect, open, test } from "nsh/test";

type OpenedApp = Awaited<ReturnType<typeof open>>;

interface StepSample {
  round: number;
  step: number;
  requestedDeltaPt: number;
  logicalDisplacementPt: number;
  physicalDisplacementPx: number;
  settleMs: number;
  deltaLayouts: number;
  deltaTextMeasures: number;
  deltaCommits: number;
  deltaOps: number;
}

async function safeScroll(app: OpenedApp, selector: string, delta: number): Promise<void> {
  try {
    await app.scroll(selector, delta);
  } catch {
    // Already at scroll boundary
  }
}

function getScaleFactor(app: OpenedApp): number {
  try {
    const sf = app.window("main").state()?.scaleFactor ?? 1;
    return Number.isFinite(sf) && sf > 0 ? sf : 1;
  } catch {
    return 1;
  }
}

function readRowOffset(app: OpenedApp, scrollSelector: string, rowSelector: string): number {
  const scrollBox = app.layout(scrollSelector);
  const rowBox = app.layout(rowSelector);
  expect(scrollBox).not.toBeNull();
  expect(rowBox).not.toBeNull();
  return Math.round((rowBox!.y - scrollBox!.y) * 100) / 100;
}

function readViewportBounds(app: OpenedApp, scrollSelector: string) {
  const b = app.layout(scrollSelector)!;
  return {
    x: Math.round(b.x * 100) / 100,
    y: Math.round(b.y * 100) / 100,
    width: Math.round(b.width * 100) / 100,
    height: Math.round(b.height * 100) / 100,
  };
}

async function runWheelStep(
  app: OpenedApp,
  scrollSelector: string,
  rowSelector: string,
  deltaY: number,
  round: number,
  step: number,
  scaleFactor: number,
): Promise<StepSample> {
  const beforeY = readRowOffset(app, scrollSelector, rowSelector);
  const wcBefore = app.workCounts();
  const t0 = Date.now();
  await app.wheel(scrollSelector, { y: deltaY });
  await app.wait(32);
  const settleMs = Date.now() - t0;
  const afterY = readRowOffset(app, scrollSelector, rowSelector);
  const wcAfter = app.workCounts();
  // Scrolling UP (deltaY < 0) moves rows DOWN on screen (afterY > beforeY), so scrollOffsetDelta = beforeY - afterY.
  const logicalDisplacementPt = Math.round((beforeY - afterY) * 100) / 100;
  return {
    round,
    step,
    requestedDeltaPt: deltaY,
    logicalDisplacementPt,
    physicalDisplacementPx: Math.round(logicalDisplacementPt * scaleFactor * 100) / 100,
    settleMs,
    deltaLayouts: wcAfter.layouts - wcBefore.layouts,
    deltaTextMeasures: wcAfter.textMeasures - wcBefore.textMeasures,
    deltaCommits: wcAfter.commits - wcBefore.commits,
    deltaOps: wcAfter.ops - wcBefore.ops,
  };
}

async function benchmarkMouseWheel(
  label: string,
  app: OpenedApp,
  scrollSelector: string,
  rowSelector: string,
  setupAtBottom: () => Promise<void>,
) {
  const scaleFactor = getScaleFactor(app);
  const viewport = readViewportBounds(app, scrollSelector);
  const notchSamples: StepSample[] = [];
  const reverseSamples: StepSample[] = [];

  for (let round = 1; round <= 3; round += 1) {
    await setupAtBottom();
    for (let step = 1; step <= 3; step += 1) {
      notchSamples.push(
        await runWheelStep(app, scrollSelector, rowSelector, -120, round, step, scaleFactor),
      );
    }
    // Fast reverse: 3 rounds of down (+120) / up (-120) pairs
    for (let step = 1; step <= 2; step += 1) {
      reverseSamples.push(
        await runWheelStep(
          app,
          scrollSelector,
          rowSelector,
          step % 2 === 1 ? 120 : -120,
          round,
          step,
          scaleFactor,
        ),
      );
    }
  }

  return {
    label,
    unit: "logical-points (pt) / physical-pixels (px = pt * scaleFactor)",
    scaleFactor,
    viewport,
    notchCount: notchSamples.length,
    notchAvgLogicalPt:
      Math.round(
        (notchSamples.reduce((acc, s) => acc + s.logicalDisplacementPt, 0) / notchSamples.length) * 100,
      ) / 100,
    notchAvgLayouts:
      Math.round((notchSamples.reduce((acc, s) => acc + s.deltaLayouts, 0) / notchSamples.length) * 100) /
      100,
    notchAvgTextMeasures:
      Math.round(
        (notchSamples.reduce((acc, s) => acc + s.deltaTextMeasures, 0) / notchSamples.length) * 100,
      ) / 100,
    notchMaxSettleMs: Math.max(...notchSamples.map((s) => s.settleMs)),
    reverseAvgAbsLogicalPt:
      Math.round(
        (reverseSamples.reduce((acc, s) => acc + Math.abs(s.logicalDisplacementPt), 0) /
          reverseSamples.length) *
          100,
      ) / 100,
    reverseAvgLayouts:
      Math.round(
        (reverseSamples.reduce((acc, s) => acc + s.deltaLayouts, 0) / reverseSamples.length) * 100,
      ) / 100,
    notchSamples,
    reverseSamples,
  };
}

describe("Batch 9 DIFF-023 — Wheel & Trackpad Telemetry (Headless Synthetic)", () => {
  test("Row 17: mouse wheel 3x single-notch + 3x fast reverse comparison (Minimal <Scroll> vs Solo vs Team)", async () => {
    // 1. Minimal NSH <Scroll> control (same 60-msg Solo slice, dark theme, 1280x820)
    await using minApp = await open("../../scripts/diff023MinScrollFixture.tsx", {
      width: 1280,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await minApp.host.send("seedSolo", {});
    await minApp.wait(120);
    const minReport = await benchmarkMouseWheel(
      "minimal-nsh-scroll",
      minApp,
      "id:diff023-min-scroll",
      "id:min-msg-row-sa-msg-159",
      async () => {
        await minApp.host.send("scrollToBottom", {});
        await minApp.wait(60);
      },
    );

    // 2. Production Solo <SoloMessageStream>
    await using soloApp = await open("./fixtures/batch8ScrollHarness.tsx", {
      width: 1280,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await soloApp.host.send("seedSoloLong", { mode: "demo" });
    await soloApp.wait(250);
    const soloReport = await benchmarkMouseWheel(
      "production-solo-stream",
      soloApp,
      "id:solo-message-scroll",
      "id:solo-msg-row-sa-msg-159",
      async () => {
        await safeScroll(soloApp, "id:solo-message-scroll", 50000);
        await soloApp.wait(80);
      },
    );

    // 3. Production Team <ChatMessageStream>
    await using teamApp = await open("./fixtures/batch8ScrollHarness.tsx", {
      width: 1280,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await teamApp.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
    await teamApp.wait(250);
    const teamReport = await benchmarkMouseWheel(
      "production-team-stream",
      teamApp,
      "id:team-chat-scroll",
      "id:team-chat-row-tm-a-a-6",
      async () => {
        await safeScroll(teamApp, "id:team-chat-scroll", 50000);
        await teamApp.wait(80);
      },
    );

    await minApp.host.send("flushTelemetry", {});
    await minApp.wait(20);
    console.log(
      "B9_DIFF023_ROW17_HEADLESS=" +
        JSON.stringify({
          minimal: {
            scaleFactor: minReport.scaleFactor,
            viewport: minReport.viewport,
            notchAvgLogicalPt: minReport.notchAvgLogicalPt,
            notchAvgLayouts: minReport.notchAvgLayouts,
            notchAvgTextMeasures: minReport.notchAvgTextMeasures,
            notchMaxSettleMs: minReport.notchMaxSettleMs,
            reverseAvgAbsLogicalPt: minReport.reverseAvgAbsLogicalPt,
            reverseAvgLayouts: minReport.reverseAvgLayouts,
          },
          solo: {
            scaleFactor: soloReport.scaleFactor,
            viewport: soloReport.viewport,
            notchAvgLogicalPt: soloReport.notchAvgLogicalPt,
            notchAvgLayouts: soloReport.notchAvgLayouts,
            notchAvgTextMeasures: soloReport.notchAvgTextMeasures,
            notchMaxSettleMs: soloReport.notchMaxSettleMs,
            reverseAvgAbsLogicalPt: soloReport.reverseAvgAbsLogicalPt,
            reverseAvgLayouts: soloReport.reverseAvgLayouts,
          },
          team: {
            scaleFactor: teamReport.scaleFactor,
            viewport: teamReport.viewport,
            notchAvgLogicalPt: teamReport.notchAvgLogicalPt,
            notchAvgLayouts: teamReport.notchAvgLayouts,
            notchAvgTextMeasures: teamReport.notchAvgTextMeasures,
            notchMaxSettleMs: teamReport.notchMaxSettleMs,
            reverseAvgAbsLogicalPt: teamReport.reverseAvgAbsLogicalPt,
            reverseAvgLayouts: teamReport.reverseAvgLayouts,
          },
          minRawTelemetry: minApp.accessibility("id:diff023-min-root")?.label ?? null,
        }),
    );

    // Every wheel notch must produce genuine upward displacement (no swallowed wheel, no global multiplier distortion)
    for (const report of [minReport, soloReport, teamReport]) {
      expect(report.notchAvgLogicalPt).toBeLessThan(-10);
      // Production displacement must match minimal <Scroll> control (no blind global multiplier applied)
      expect(Math.abs(report.notchAvgLogicalPt - minReport.notchAvgLogicalPt)).toBeLessThanOrEqual(4);
      // Fast reverse must move in both directions cleanly
      expect(report.reverseAvgAbsLogicalPt).toBeGreaterThan(10);
      // No message-list text re-measurement storm on simple wheel scrolling
      expect(report.notchAvgTextMeasures).toBeLessThanOrEqual(10);
    }
  }, 90_000);

  test("Row 18: trackpad decaying momentum + mid-momentum reverse interrupt + incoming reply during momentum (Solo & Team)", async () => {
    const momentumUp = [-90, -72, -54, -36, -20, -10];
    const reverseDown = [48, 64];

    // 1. Solo production stream
    await using soloApp = await open("./fixtures/batch8ScrollHarness.tsx", {
      width: 1280,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await soloApp.host.send("seedSoloLong", { mode: "demo" });
    await soloApp.wait(250);
    await safeScroll(soloApp, "id:solo-message-scroll", 50000);
    await soloApp.wait(80);

    const soloScale = getScaleFactor(soloApp);
    const soloFrames: Array<{ phase: string; deltaPt: number; row159Y: number; layouts: number }> = [];
    const soloStartRow = readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159");

    // Start upward momentum burst and inject incoming streaming reply midway!
    for (let i = 0; i < momentumUp.length; i += 1) {
      const wc0 = soloApp.workCounts();
      await soloApp.wheel("id:solo-message-scroll", { y: momentumUp[i] });
      await soloApp.wait(16);
      if (i === 2) {
        // Incoming streaming reply arrives right in the middle of momentum scrolling!
        await soloApp.host.send("appendSoloAssistantTurn", {
          sessionId: "sess-b8-a",
          id: "sa-msg-momentum-live",
          content:
            "【惯性滚动期间新到流式回复】这条回复在用户触控板惯性向上滑行期间到达，绝对不能抢走用户当前的阅读视口，也不能把用户拉回底部。",
          streaming: true,
        });
        await soloApp.wait(40);
      }
      const wc1 = soloApp.workCounts();
      soloFrames.push({
        phase: i < 2 ? "momentum-pre-reply" : "momentum-with-reply",
        deltaPt: momentumUp[i],
        row159Y: readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159"),
        layouts: wc1.layouts - wc0.layouts,
      });
    }

    // Record settled reading anchor before a follow-up streaming growth chunk lands
    const soloAnchorBeforeGrow = readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159");
    expect(soloAnchorBeforeGrow).toBeGreaterThan(soloStartRow + 150);
    // Unread indicator must be visible because we are scrolled away from bottom when live reply arrived
    expect(soloApp.shows("id:solo-new-message-indicator")).toBe(true);

    // Grow the live reply further while user stays paused: reading position must NOT drift!
    await soloApp.host.send("streamAppendSolo", {
      sessionId: "sess-b8-a",
      messageId: "sa-msg-momentum-live",
      chunk: "追加第二段长流式输出，确保视口锚点纹丝不动，物理位移与逻辑位移均为 0。",
      streaming: true,
    });
    await soloApp.wait(120);
    const soloAnchorAfterGrow = readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159");
    const soloGrowDriftPt = Math.round((soloAnchorAfterGrow - soloAnchorBeforeGrow) * 100) / 100;
    expect(Math.abs(soloGrowDriftPt)).toBeLessThanOrEqual(2);

    // Reverse interrupt mid-reading (scroll down cleanly, still away from bottom, without jumping to tail)
    const soloBeforeInterrupt = soloAnchorAfterGrow;
    for (const dy of reverseDown) {
      const wc0 = soloApp.workCounts();
      await soloApp.wheel("id:solo-message-scroll", { y: dy });
      await soloApp.wait(16);
      const wc1 = soloApp.workCounts();
      soloFrames.push({
        phase: "reverse-interrupt",
        deltaPt: dy,
        row159Y: readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159"),
        layouts: wc1.layouts - wc0.layouts,
      });
    }
    const soloAfterInterrupt = readRowOffset(soloApp, "id:solo-message-scroll", "id:solo-msg-row-sa-msg-159");
    const soloInterruptDeltaPt = Math.round((soloBeforeInterrupt - soloAfterInterrupt) * 100) / 100;
    // Interrupt moved downward by ~112pt (48 + 64), NOT slammed to bottom!
    expect(soloInterruptDeltaPt).toBeGreaterThan(80);
    expect(soloInterruptDeltaPt).toBeLessThan(160);
    expect(soloApp.shows("id:solo-new-message-indicator")).toBe(true);

    // 2. Team production stream
    await using teamApp = await open("./fixtures/batch8ScrollHarness.tsx", {
      width: 1280,
      height: 820,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await teamApp.host.send("seedTeamLong", { spaceId: "space-b8", view: "team" });
    await teamApp.wait(250);
    await safeScroll(teamApp, "id:team-chat-scroll", 50000);
    await teamApp.wait(80);

    const teamScale = getScaleFactor(teamApp);
    const teamStartRow = readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6");
    const teamFrames: Array<{ phase: string; deltaPt: number; rowA6Y: number; layouts: number }> = [];

    for (let i = 0; i < momentumUp.length; i += 1) {
      const wc0 = teamApp.workCounts();
      await teamApp.wheel("id:team-chat-scroll", { y: momentumUp[i] });
      await teamApp.wait(16);
      if (i === 2) {
        await teamApp.host.send("appendTeamReply", {
          chatId: "chat-b8-a",
          id: "tm-a-momentum-reply",
          content: "【Team 惯性期间新消息】在触控板惯性向上滑行期间到达的同事新回复，绝不能打断阅读位置。",
        });
        await teamApp.wait(40);
      }
      const wc1 = teamApp.workCounts();
      teamFrames.push({
        phase: i < 2 ? "momentum-pre-reply" : "momentum-with-reply",
        deltaPt: momentumUp[i],
        rowA6Y: readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6"),
        layouts: wc1.layouts - wc0.layouts,
      });
    }

    const teamAnchorBeforeGrow = readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6");
    expect(teamAnchorBeforeGrow).toBeGreaterThan(teamStartRow + 150);
    expect(teamApp.shows("id:team-new-message-indicator")).toBe(true);

    await teamApp.host.send("growTeamReply", {
      chatId: "chat-b8-a",
      messageId: "tm-a-momentum-reply",
      chunk: "追加 Team 流式续段，验证阅读锚点漂移 <= 2pt。",
    });
    await teamApp.wait(120);
    const teamAnchorAfterGrow = readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6");
    const teamGrowDriftPt = Math.round((teamAnchorAfterGrow - teamAnchorBeforeGrow) * 100) / 100;
    expect(Math.abs(teamGrowDriftPt)).toBeLessThanOrEqual(2);

    const teamBeforeInterrupt = teamAnchorAfterGrow;
    for (const dy of reverseDown) {
      const wc0 = teamApp.workCounts();
      await teamApp.wheel("id:team-chat-scroll", { y: dy });
      await teamApp.wait(16);
      const wc1 = teamApp.workCounts();
      teamFrames.push({
        phase: "reverse-interrupt",
        deltaPt: dy,
        rowA6Y: readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6"),
        layouts: wc1.layouts - wc0.layouts,
      });
    }
    const teamAfterInterrupt = readRowOffset(teamApp, "id:team-chat-scroll", "id:team-chat-row-tm-a-a-6");
    const teamInterruptDeltaPt = Math.round((teamBeforeInterrupt - teamAfterInterrupt) * 100) / 100;
    expect(teamInterruptDeltaPt).toBeGreaterThan(80);
    expect(teamInterruptDeltaPt).toBeLessThan(160);
    expect(teamApp.shows("id:team-new-message-indicator")).toBe(true);

    console.log(
      "B9_DIFF023_ROW18_HEADLESS=" +
        JSON.stringify({
          solo: {
            scaleFactor: soloScale,
            growDriftPt: soloGrowDriftPt,
            growDriftPhysicalPx: Math.round(soloGrowDriftPt * soloScale * 100) / 100,
            interruptDeltaPt: soloInterruptDeltaPt,
            unreadVisible: true,
            frames: soloFrames,
          },
          team: {
            scaleFactor: teamScale,
            growDriftPt: teamGrowDriftPt,
            growDriftPhysicalPx: Math.round(teamGrowDriftPt * teamScale * 100) / 100,
            interruptDeltaPt: teamInterruptDeltaPt,
            unreadVisible: true,
            frames: teamFrames,
          },
        }),
    );
  }, 90_000);
});
