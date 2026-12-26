/**
 * INPUT:  Live `batch10LayoutHarness.tsx` driven strictly via cross-platform native-supported NSH
 *         test primitives (`setViewport`, `layout`, `scroll`, `press`, `host.send`, `value`) with zero
 *         headless-only APIs (`wheel`, `layoutTree`).
 * OUTPUT: Repeatable verification across headless, Linux WSLg `--target gpui`, and Windows 150% DPI
 *         `--target windows` for Batch 11 `P05` & `P06`:
 *         1. 53-step actual-pane formula, left/right edge, monotonicity, return symmetry, goal/queue
 *            alignment, and zero-clipping verification (tight `<= 1.001 pt` physical rounding bound).
 *         2. Native `app.scroll` reading-position & Find-bar verification recording exact
 *            `(messageId, row.y - vp.y)` before Find, after NO-MATCH Find + close (preserves original
 *            anchor & relative Y), after HIT Find + close (stays on hit message & exact relative Y
 *            with zero secondary jump), draft isolation, unread pill, and jump-to-bottom.
 * POS:    Phase 3 Batch 11 cross-platform native/Windows-repeatable suite (`src/protocol/`).
 */
import { describe, expect, open, test } from "nsh/test";
import { STANDARD_CHAT_MESSAGE_WIDTH, getChatColumnWidths } from "../features/solo/chatLayoutModel";

const HARNESS = "./fixtures/batch10LayoutHarness.tsx";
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

describe("Batch 11 P05 & P06: Cross-platform native/Windows-repeatable layout & reading-anchor verification", () => {
  test("P05/P06: 53-step actual-pane formula, edge落点, monotonicity, return symmetry & zero clipping", async () => {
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
      withGoalAndQueue: true,
      activeSessionId: "sess-b10-a",
    });
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.waitFor("id:solo-goal-banner");
    await app.waitFor("id:solo-pending-queue-bar");

    let maxWidthDeltaPt = 0;
    let maxEdgeDeltaPt = 0;
    let stepCount = 0;

    const assertStep = async (reqW: number, pct: number | null) => {
      await app.setViewport(reqW, 820);
      if (pct === null) {
        await app.host.send("setLayoutPref", { mode: "standard" });
      } else {
        await app.host.send("setLayoutPref", { mode: "wide", width: pct });
      }
      await app.wait(110);
      const pane = rect(app, "solo-message-scroll");
      const col = rect(app, "solo-stream-comfortable");
      const inp = rect(app, "solo-composer-card");
      const goal = rect(app, "solo-goal-banner");
      const queue = rect(app, "solo-pending-queue-bar");
      const expected = getChatColumnWidths(pane.width, STANDARD_CHAT_MESSAGE_WIDTH, pct, false);

      // 1. Separate width check against actual measured pane width (single physical pixel rounding bound).
      const colWDelta = Math.abs(col.width - expected.messageWidth);
      const inpWDelta = Math.abs(inp.width - expected.inputWidth);
      maxWidthDeltaPt = Math.max(maxWidthDeltaPt, colWDelta, inpWDelta);
      expect(colWDelta).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(inpWDelta).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);

      // 2. Separate left/right edge check (centered inside pane).
      const expColLeft = pane.x + (pane.width - expected.messageWidth) / 2;
      const expInpLeft = pane.x + (pane.width - expected.inputWidth) / 2;
      const colEdgeDelta = Math.abs(col.x - expColLeft);
      const inpEdgeDelta = Math.abs(inp.x - expInpLeft);
      maxEdgeDeltaPt = Math.max(maxEdgeDeltaPt, colEdgeDelta, inpEdgeDelta);
      expect(colEdgeDelta).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);
      expect(inpEdgeDelta).toBeLessThanOrEqual(PHYSICAL_ROUND_EPS_PT);

      // 3. Exact alignment of the goal banner with the composer, of the queue with the conversation it ends, + zero horizontal clipping.
      expect(Math.abs(goal.width - inp.width)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(queue.width - col.width)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(goal.x - inp.x)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(queue.x - col.x)).toBeLessThanOrEqual(0.01);
      expect(col.x).toBeGreaterThanOrEqual(pane.x - 1e-3);
      expect(col.x + col.width).toBeLessThanOrEqual(pane.x + pane.width + 1e-3);
      expect(inp.x).toBeGreaterThanOrEqual(pane.x - 1e-3);
      expect(inp.x + inp.width).toBeLessThanOrEqual(pane.x + pane.width + 1e-3);

      stepCount += 1;
      return { paneW: pane.width, colW: col.width, inpW: inp.width };
    };

    // 42 steps: 695->705->695 and 815->825->815 with strict monotonic forward/reverse & return symmetry.
    for (const start of [695, 815]) {
      const fwdCols = new Map<number, number>();
      let prevColW = -1;
      let prevInpW = -1;
      for (let i = 0; i <= 10; i += 1) {
        const w = start + i;
        const m = await assertStep(w, null);
        expect(m.colW).toBeGreaterThanOrEqual(prevColW - 1e-4);
        expect(m.inpW).toBeGreaterThanOrEqual(prevInpW - 1e-4);
        fwdCols.set(w, m.colW);
        prevColW = m.colW;
        prevInpW = m.inpW;
      }
      for (let i = 9; i >= 0; i -= 1) {
        const w = start + i;
        const m = await assertStep(w, null);
        expect(m.colW).toBeLessThanOrEqual(prevColW + 1e-4);
        expect(m.inpW).toBeLessThanOrEqual(prevInpW + 1e-4);
        expect(Math.abs(m.colW - fwdCols.get(w)!)).toBeLessThanOrEqual(1e-3);
        prevColW = m.colW;
        prevInpW = m.inpW;
      }
    }

    // 5 Standard cap steps + 6 Wide steps = 53 steps total.
    for (const w of [1013, 1014, 1015, 1180, 1440]) {
      await assertStep(w, null);
    }
    for (const w of [1180, 1440]) {
      for (const pct of [50, 75, 100]) {
        await assertStep(w, pct);
      }
    }

    expect(stepCount).toBe(53);
    console.log(
      "B11_53STEP_SUMMARY=" +
        JSON.stringify({
          steps: stepCount,
          maxWidthDeltaPt: Number(maxWidthDeltaPt.toFixed(4)),
          maxEdgeDeltaPt: Number(maxEdgeDeltaPt.toFixed(4)),
        }),
    );
  }, 90_000);

  test("P06: native app.scroll reading anchor + Find no-match restore & hit-stay exact relative-Y verification", async () => {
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

    // Native app.scroll works across headless, Linux WSLg GPUI, and Windows 150% DPI.
    // Note: native app.scroll verifies programmatic/layout anchor stability, NOT physical mouse-wheel feel.
    await app.scroll("id:solo-message-scroll", -2520);
    await app.wait(450);

    const measureRow = (id: string | null) => {
      const vp = rect(app, "solo-message-scroll");
      const row = id ? app.layout(`id:solo-msg-row-${id}`) : null;
      return {
        id,
        vpY: vp.y,
        rowY: row?.y ?? null,
        relativeY: row ? Number((row.y - vp.y).toFixed(2)) : null,
        rowH: row?.height ?? null,
      };
    };

    const startDiag = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(startDiag.nearBottom).toBe(false);
    expect(startDiag.anchorMessageId).not.toBeNull();
    const lockedAnchor = startDiag.anchorMessageId!;
    const posStart = measureRow(lockedAnchor);
    expect(posStart.relativeY).not.toBeNull();

    // Draft in session A to verify zero draft bleed across session switch.
    await queryHost(app, "setComposerDraft", "composerDraft", { text: "B11-草稿-A" });

    // Resize + Wide switch + Incoming reply + Session B roundtrip -> exact anchor & relative Y preserved!
    for (const w of [702, 820, 1440]) {
      await app.setViewport(w, 820);
      await app.wait(220);
    }
    await app.host.send("setLayoutPref", { mode: "wide", width: 75 });
    await app.wait(220);
    await app.host.send("setLayoutPref", { mode: "wide", width: 100 });
    await app.wait(220);
    await app.host.send("appendIncomingReply", {
      sessionId: "sess-b10-a",
      id: "b11-incoming-1",
      content: "Batch 11 原生滚动新回复校验。",
    });
    await app.wait(200);
    expect(app.layout("id:solo-new-message-indicator")).not.toBeNull();

    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-b" });
    await app.wait(220);
    expect((await queryHost<{ draft: string }>(app, "getComposerDraft", "composerDraft")).draft).toBe("");
    await queryHost(app, "selectSession", "selectedSession", { sessionId: "sess-b10-a" });
    await app.wait(300);
    expect((await queryHost<{ draft: string }>(app, "getComposerDraft", "composerDraft")).draft).toBe("B11-草稿-A");

    const posBeforeFind = measureRow(lockedAnchor);
    expect(posBeforeFind.relativeY).not.toBeNull();
    expect(Math.abs(posBeforeFind.relativeY! - posStart.relativeY!)).toBeLessThanOrEqual(2.0);

    // Case A: Open Find with NO MATCH query, then close -> exact pre-Find reading anchor & relative Y stay intact!
    await app.host.send("findControl", { open: true, query: "NO_SUCH_MATCH_B11_XYZ" });
    await app.wait(160);
    await app.host.send("findControl", { open: false });
    await app.wait(160);
    const afterNoMatchDiag = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    const posAfterNoMatch = measureRow(afterNoMatchDiag.anchorMessageId);
    expect(afterNoMatchDiag.nearBottom).toBe(false);
    expect(afterNoMatchDiag.anchorMessageId).toBe(lockedAnchor);
    expect(posAfterNoMatch.relativeY).not.toBeNull();
    expect(Math.abs(posAfterNoMatch.relativeY! - posBeforeFind.relativeY!)).toBeLessThanOrEqual(2.0);

    // Case B: Open Find with HIT query, record hit ID & relative Y, then close -> stays on hit with zero secondary jump!
    await app.host.send("findControl", { open: true, query: "b10a" });
    await app.wait(200);
    const hitDiag = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(hitDiag.anchorMessageId).not.toBeNull();
    const posAtHit = measureRow(hitDiag.anchorMessageId);
    expect(posAtHit.relativeY).not.toBeNull();

    await app.host.send("findControl", { open: false });
    await app.wait(200);
    const afterHitCloseDiag = await queryHost<{ anchorMessageId: string | null; nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    const posAfterHitClose = measureRow(afterHitCloseDiag.anchorMessageId);
    expect(afterHitCloseDiag.nearBottom).toBe(false);
    expect(afterHitCloseDiag.anchorMessageId).toBe(hitDiag.anchorMessageId);
    expect(posAfterHitClose.relativeY).not.toBeNull();
    expect(Math.abs(posAfterHitClose.relativeY! - posAtHit.relativeY!)).toBeLessThanOrEqual(1.001);

    // Click unread indicator -> jumps cleanly to bottom.
    await app.press("id:solo-new-message-indicator");
    await app.wait(260);
    const afterJump = await queryHost<{ nearBottom: boolean }>(
      app,
      "getScrollDiagnostics",
      "scrollDiagnostics",
      { sessionId: "sess-b10-a" },
    );
    expect(afterJump.nearBottom).toBe(true);

    console.log(
      "B11_FIND_POSITIONS=" +
        JSON.stringify({
          posStart,
          posBeforeFind,
          posAfterNoMatch,
          posAtHit,
          posAfterHitClose,
        }),
    );
  }, 60_000);
});
