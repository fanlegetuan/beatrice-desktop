/**
 * INPUT:  `chatLayoutModel.ts` pure column math & `chatLayoutPreferenceStore.ts` persistence store.
 * OUTPUT: Verifies all 504 upstream reference width samples (`L01-01`), floating-point monotonicity
 *         across `695..825` at 100% & 150% DPI rounding, explicit compact vs auto-compact behavior,
 *         short-table `fit-content` vs `100%` rules, and full `L01-06` preference preview/cancel/
 *         commit/reset/legacy-migration/cold-restart/account-isolation lifecycle.
 * POS:    Phase 3 Batch 10 formula & persistence test suite (`src/protocol/`).
 */
import { describe, expect, test } from "nsh/test";
import { Storage } from "nsh";
import {
  AUTO_COMPACT_THRESHOLD,
  COMPACT_COLUMN_WIDTH,
  COMPACT_MESSAGE_PAD,
  DEFAULT_MESSAGE_PAD,
  INPUT_OUTSET,
  NEW_CHAT_MIN_INPUT_WIDTH,
  ROOMY_PADDING_THRESHOLD,
  SHORT_TABLE_FIT_PANE_WIDTH,
  STANDARD_CHAT_MESSAGE_WIDTH,
  computeComposerToolbarCompactness,
  getChatColumnWidths,
  resolveChatColumnLayout,
} from "../features/solo/chatLayoutModel";
import {
  CHAT_LAYOUT_MODE_SUFFIX,
  CHAT_LAYOUT_WIDTH_SUFFIX,
  CHAT_WIDTH_PERCENT,
  LEGACY_CHAT_LAYOUT_MODE_SUFFIX,
  activeWideChatWidthPercent,
  cancelChatLayoutPreview,
  chatLayoutMode,
  chatLayoutPreviewWidthPercent,
  chatLayoutSavedWidthPercent,
  effectiveChatLayoutWidthPercent,
  flushChatLayoutWritesForTests,
  isValidChatLayoutWidthPercent,
  loadChatLayoutPrefsFromStorage,
  normalizeSavedChatLayoutWidthPercent,
  previewChatLayoutWidth,
  resetChatLayoutPrefsState,
  revokeChatLayoutOwnerWrites,
  setChatLayoutModePref,
  setChatLayoutWidthPref,
} from "../state/chatLayoutPreferenceStore";
import { connectionMode, credentials } from "../state/app/coreSignals";
import {
  getActivePersistenceOwner,
  scopedStorageKey,
  setActivePersistenceOwner,
} from "../state/persistence";

const REFERENCE_SAMPLE_WIDTHS = [
  560, 640, 699, 700, 701, 702, 703, 704, 760, 819, 820, 821, 900, 1013, 1014, 1015, 1180, 1440,
  1599, 1600, 1601,
] as const;

const REFERENCE_SAMPLE_MODES: ReadonlyArray<{ label: string; widePercent: number | null }> = [
  { label: "standard", widePercent: null },
  { label: "wide-50", widePercent: 50 },
  { label: "wide-55", widePercent: 55 },
  { label: "wide-60", widePercent: 60 },
  { label: "wide-65", widePercent: 65 },
  { label: "wide-70", widePercent: 70 },
  { label: "wide-75", widePercent: 75 },
  { label: "wide-80", widePercent: 80 },
  { label: "wide-85", widePercent: 85 },
  { label: "wide-90", widePercent: 90 },
  { label: "wide-95", widePercent: 95 },
  { label: "wide-100", widePercent: 100 },
];

/** Exact upstream reference formula from `beatrice/client/.../useProportionalWidth.ts:53-71`. */
function upstreamReferenceFormula(
  containerWidth: number,
  standardCap: number,
  widePercent: number | null,
  explicitCompact: boolean,
) {
  const padProgress = explicitCompact
    ? 0
    : Math.min(
        1,
        Math.max(0, (containerWidth - AUTO_COMPACT_THRESHOLD) / (ROOMY_PADDING_THRESHOLD - AUTO_COMPACT_THRESHOLD)),
      );
  const messagePad = COMPACT_MESSAGE_PAD + (DEFAULT_MESSAGE_PAD - COMPACT_MESSAGE_PAD) * padProgress;
  const available = Math.max(0, containerWidth - messagePad * 2);
  const standardWidth = Math.min(standardCap, available);
  const messageWidth =
    widePercent === null
      ? standardWidth
      : Math.min(available, Math.max(COMPACT_COLUMN_WIDTH, (available * widePercent) / 100));
  const inputWidth = messageWidth + INPUT_OUTSET;
  const inputPad = messagePad - INPUT_OUTSET / 2;
  const widerThanStandard = messageWidth > standardWidth;
  const shortTableWidthMode =
    containerWidth >= SHORT_TABLE_FIT_PANE_WIDTH || widerThanStandard ? "fit-content" : "100%";
  const isRailCompact = explicitCompact || containerWidth < AUTO_COMPACT_THRESHOLD;
  return {
    messageWidth,
    inputWidth,
    messagePad,
    inputPad,
    widerThanStandard,
    shortTableWidthMode,
    isRailCompact,
  };
}

function makeAccountCreds(userId: string) {
  return {
    controlPlaneUrl: "https://cp.test",
    nodeId: "node-b10",
    nodeUrl: "https://node.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
    userId,
    username: userId,
    displayName: userId,
  };
}

describe("Batch 10 L01-01: Unified chat layout formula & 504 reference samples", () => {
  test("matches all 504 upstream combinations (21 widths x 2 compact x 12 modes) with zero float drift", () => {
    let checked = 0;
    for (const width of REFERENCE_SAMPLE_WIDTHS) {
      for (const explicitCompact of [false, true]) {
        for (const mode of REFERENCE_SAMPLE_MODES) {
          const got = getChatColumnWidths(
            width,
            STANDARD_CHAT_MESSAGE_WIDTH,
            mode.widePercent,
            explicitCompact,
          );
          const expected = upstreamReferenceFormula(
            width,
            STANDARD_CHAT_MESSAGE_WIDTH,
            mode.widePercent,
            explicitCompact,
          );
          expect(Math.abs(got.messageWidth - expected.messageWidth)).toBeLessThan(1e-9);
          expect(Math.abs(got.inputWidth - expected.inputWidth)).toBeLessThan(1e-9);
          expect(Math.abs(got.messagePad - expected.messagePad)).toBeLessThan(1e-9);
          expect(Math.abs(got.inputPad - expected.inputPad)).toBeLessThan(1e-9);
          expect(got.widerThanStandard).toBe(expected.widerThanStandard);
          expect(got.shortTableWidthMode).toBe(expected.shortTableWidthMode);
          expect(got.isRailCompact).toBe(expected.isRailCompact);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(504);

    // Explicit anchor samples required by Batch 10 matrix (L01-01, L01-04, L01-05, L01-09).
    expect(getChatColumnWidths(701, 914, null, false)).toMatchObject({
      messagePad: 20.25,
      inputPad: 10.25,
      messageWidth: 660.5,
      inputWidth: 680.5,
      isRailCompact: false,
    });
    expect(getChatColumnWidths(702, 914, null, false)).toMatchObject({
      messagePad: 20.5,
      inputPad: 10.5,
      messageWidth: 661,
      inputWidth: 681,
      isRailCompact: false,
    });
    expect(getChatColumnWidths(1013, 914, null, false).messageWidth).toBe(913);
    expect(getChatColumnWidths(1014, 914, null, false).messageWidth).toBe(914);
    expect(getChatColumnWidths(1015, 914, null, false).messageWidth).toBe(914);
    expect(getChatColumnWidths(1180, 914, 75, false)).toMatchObject({
      messageWidth: 810,
      inputWidth: 830,
      widerThanStandard: false,
      shortTableWidthMode: "100%",
    });
    expect(getChatColumnWidths(1440, 914, 75, false)).toMatchObject({
      messageWidth: 1005,
      inputWidth: 1025,
      widerThanStandard: true,
      shortTableWidthMode: "fit-content",
    });
    // Wide mode narrower than Standard at 1180 @ 50% (660 < 914) and 1440 @ 50% (670 < 914).
    expect(getChatColumnWidths(1180, 914, 50, false)).toMatchObject({
      messageWidth: 660,
      inputWidth: 680,
      widerThanStandard: false,
      shortTableWidthMode: "100%",
    });
    expect(getChatColumnWidths(1440, 914, 50, false)).toMatchObject({
      messageWidth: 670,
      inputWidth: 690,
      widerThanStandard: false,
      shortTableWidthMode: "100%",
    });
    // Short-table pane threshold 1599 vs 1600 vs 1601 in Standard mode.
    expect(getChatColumnWidths(1599, 914, null, false).shortTableWidthMode).toBe("100%");
    expect(getChatColumnWidths(1600, 914, null, false).shortTableWidthMode).toBe("fit-content");
    expect(getChatColumnWidths(1601, 914, null, false).shortTableWidthMode).toBe("fit-content");
  });

  test("preserves strict non-decreasing monotonicity across 695..825 in float, 100% DPI, and 150% DPI rounding", () => {
    for (const scale of [1, 1.5]) {
      let prevMsgPx = -1;
      let prevInputPx = -1;
      for (let w = 695; w <= 825; w += 1) {
        const lay = getChatColumnWidths(w, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
        const msgLeft = Math.round(lay.messagePad * scale);
        const msgRight = Math.round((w - lay.messagePad) * scale);
        const msgPx = msgRight - msgLeft;
        const inputLeft = Math.round(lay.inputPad * scale);
        const inputRight = Math.round((w - lay.inputPad) * scale);
        const inputPx = inputRight - inputLeft;
        expect(msgPx).toBeGreaterThanOrEqual(prevMsgPx);
        expect(inputPx).toBeGreaterThanOrEqual(prevInputPx);
        expect(inputPx - msgPx).toBe(Math.round(INPUT_OUTSET * scale));
        prevMsgPx = msgPx;
        prevInputPx = inputPx;
      }
    }
  });

  test("honors caller minInputWidth (640 on blank New Chat) and toolbar compactness boundaries 447/448/449 & 519/520/521", () => {
    const at650 = resolveChatColumnLayout({
      containerWidth: 650,
      minInputWidth: NEW_CHAT_MIN_INPUT_WIDTH,
    });
    expect(at650.inputWidth).toBe(640);
    expect(at650.outerInputPad).toBe(5);
    expect(at650.outerInputPad * 2 + at650.inputWidth).toBeLessThanOrEqual(650);

    const at560 = resolveChatColumnLayout({
      containerWidth: 560,
      minInputWidth: NEW_CHAT_MIN_INPUT_WIDTH,
    });
    expect(at560.inputWidth).toBe(560);
    expect(at560.outerInputPad).toBe(10);

    expect(computeComposerToolbarCompactness(447)).toEqual({ dense: true, compact: true });
    expect(computeComposerToolbarCompactness(448)).toEqual({ dense: true, compact: false });
    expect(computeComposerToolbarCompactness(449)).toEqual({ dense: true, compact: false });
    expect(computeComposerToolbarCompactness(519)).toEqual({ dense: true, compact: false });
    expect(computeComposerToolbarCompactness(520)).toEqual({ dense: false, compact: false });
    expect(computeComposerToolbarCompactness(521)).toEqual({ dense: false, compact: false });
  });
});

describe("Batch 10 L01-06: Chat layout preference preview, cancel, commit, legacy fallback, restart & account isolation", () => {
  test("enforces upstream range 50..100 step 5, preview without write, cancel rollback, legacy migration, and A->B->A isolation", async () => {
    const prevMode = connectionMode();
    const prevCreds = credentials();
    const prevOwner = getActivePersistenceOwner();
    try {
      // Valid & normalized width helper coverage.
      expect(isValidChatLayoutWidthPercent(50)).toBe(true);
      expect(isValidChatLayoutWidthPercent(75)).toBe(true);
      expect(isValidChatLayoutWidthPercent(100)).toBe(true);
      expect(isValidChatLayoutWidthPercent(45)).toBe(false);
      expect(isValidChatLayoutWidthPercent(63)).toBe(false);
      expect(isValidChatLayoutWidthPercent(105)).toBe(false);
      expect(normalizeSavedChatLayoutWidthPercent("25")).toBe(50);
      expect(normalizeSavedChatLayoutWidthPercent("45")).toBe(50);
      expect(normalizeSavedChatLayoutWidthPercent("63")).toBe(75);
      expect(normalizeSavedChatLayoutWidthPercent("not-a-number")).toBe(75);
      expect(normalizeSavedChatLayoutWidthPercent("85")).toBe(85);

      // Account A: start clean.
      connectionMode.set("real");
      credentials.set(makeAccountCreds("b10-acct-a"));
      setActivePersistenceOwner("b10-acct-a");
      resetChatLayoutPrefsState();
      const modeKeyA = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX)!;
      const widthKeyA = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX)!;
      const legacyKeyA = scopedStorageKey(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)!;
      await Storage.removeItem(modeKeyA);
      await Storage.removeItem(widthKeyA);
      await Storage.removeItem(legacyKeyA);

      await loadChatLayoutPrefsFromStorage();
      expect(chatLayoutMode()).toBe("standard");
      expect(chatLayoutSavedWidthPercent()).toBe(CHAT_WIDTH_PERCENT.defaultValue);
      expect(activeWideChatWidthPercent()).toBeNull();

      // Switch to Wide -> persists "wide" (override-only); width still default so widthKeyA absent.
      setChatLayoutModePref("wide");
      await flushChatLayoutWritesForTests();
      expect(await Storage.getItem(modeKeyA)).toBe("wide");
      expect(await Storage.getItem(widthKeyA)).toBeNull();
      expect(activeWideChatWidthPercent()).toBe(75);

      // Live preview 95% -> updates effective/active width immediately WITHOUT writing to Storage!
      previewChatLayoutWidth(95);
      await flushChatLayoutWritesForTests();
      expect(chatLayoutPreviewWidthPercent()).toBe(95);
      expect(effectiveChatLayoutWidthPercent()).toBe(95);
      expect(activeWideChatWidthPercent()).toBe(95);
      expect(chatLayoutSavedWidthPercent()).toBe(75);
      expect(await Storage.getItem(widthKeyA)).toBeNull();

      // Cancel preview -> restores saved 75%, Storage untouched.
      cancelChatLayoutPreview();
      expect(chatLayoutPreviewWidthPercent()).toBeNull();
      expect(effectiveChatLayoutWidthPercent()).toBe(75);
      expect(await Storage.getItem(widthKeyA)).toBeNull();

      // Invalid commit ignored.
      setChatLayoutWidthPref(63);
      await flushChatLayoutWritesForTests();
      expect(chatLayoutSavedWidthPercent()).toBe(75);
      expect(await Storage.getItem(widthKeyA)).toBeNull();

      // Valid commit 90% persists and clears any preview.
      previewChatLayoutWidth(85);
      setChatLayoutWidthPref(90);
      await flushChatLayoutWritesForTests();
      expect(chatLayoutPreviewWidthPercent()).toBeNull();
      expect(chatLayoutSavedWidthPercent()).toBe(90);
      expect(await Storage.getItem(widthKeyA)).toBe("90");

      // Switch back to Standard -> modeKeyA removed (override-only), saved width 90% preserved!
      setChatLayoutModePref("standard");
      await flushChatLayoutWritesForTests();
      expect(await Storage.getItem(modeKeyA)).toBeNull();
      expect(activeWideChatWidthPercent()).toBeNull();
      expect(chatLayoutSavedWidthPercent()).toBe(90);

      // Re-enable Wide -> immediately resumes 90%.
      setChatLayoutModePref("wide");
      await flushChatLayoutWritesForTests();
      expect(activeWideChatWidthPercent()).toBe(90);

      // Simulated cold restart on Account A -> restores wide + 90%.
      resetChatLayoutPrefsState();
      expect(chatLayoutMode()).toBe("standard");
      expect(chatLayoutSavedWidthPercent()).toBe(75);
      await loadChatLayoutPrefsFromStorage();
      expect(chatLayoutMode()).toBe("wide");
      expect(chatLayoutSavedWidthPercent()).toBe(90);

      // Account B isolation + legacy migration (`beatrice.chat-width = "wide"` + legacy `40% -> 50%`).
      credentials.set(makeAccountCreds("b10-acct-b"));
      setActivePersistenceOwner("b10-acct-b");
      resetChatLayoutPrefsState();
      const modeKeyB = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX)!;
      const widthKeyB = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX)!;
      const legacyKeyB = scopedStorageKey(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)!;
      await Storage.removeItem(modeKeyB);
      await Storage.setItem(legacyKeyB, "wide");
      await Storage.setItem(widthKeyB, "40");

      await loadChatLayoutPrefsFromStorage();
      await flushChatLayoutWritesForTests();
      expect(chatLayoutMode()).toBe("wide");
      expect(chatLayoutSavedWidthPercent()).toBe(50);
      expect(await Storage.getItem(modeKeyB)).toBe("wide");
      expect(await Storage.getItem(legacyKeyB)).toBeNull();

      // Switch back to Account A -> still wide 90% (no contamination from Account B's 50%).
      credentials.set(makeAccountCreds("b10-acct-a"));
      setActivePersistenceOwner("b10-acct-a");
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage();
      expect(chatLayoutMode()).toBe("wide");
      expect(chatLayoutSavedWidthPercent()).toBe(90);

      // Cleanup test storage keys.
      await Storage.removeItem(modeKeyA);
      await Storage.removeItem(widthKeyA);
      await Storage.removeItem(legacyKeyA);
      await Storage.removeItem(modeKeyB);
      await Storage.removeItem(widthKeyB);
      await Storage.removeItem(legacyKeyB);
    } finally {
      resetChatLayoutPrefsState();
      setActivePersistenceOwner(prevOwner);
      connectionMode.set(prevMode);
      credentials.set(prevCreds);
    }
  });
});

function createGate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release };
}

describe("Batch 11 P01–P04: Deterministic async storage race, field-level dirty guard & error recovery", () => {
  test("P01 & P02: queued committed writes survive A->B account switch without cross-account leak, while explicit revocation cancels deleted-owner writes", async () => {
    const a = "b11-race-a";
    const b = "b11-race-b";
    const modeKeyA = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, a)!;
    const widthKeyA = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, a)!;
    const values = new Map<string, string>();
    const origGet = Storage.getItem;
    const origSet = Storage.setItem;
    const origRemove = Storage.removeItem;
    let blockModeWrite = false;
    let blocked = createGate();
    let unblock = createGate();

    try {
      Storage.getItem = async (k: string) => values.get(k) ?? null;
      Storage.setItem = async (k: string, v: string) => {
        if (blockModeWrite && k === modeKeyA && v === "wide") {
          blocked.release();
          await unblock.ready;
        }
        values.set(k, v);
      };
      Storage.removeItem = async (k: string) => {
        values.delete(k);
      };

      // P02: Slow mode write for A -> commit 90% -> switch to B -> release write -> switch back to A.
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      blockModeWrite = true;
      setChatLayoutModePref("wide", a);
      await blocked.ready;
      setChatLayoutWidthPref(90, a);
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["wide", 90]);

      // Switch to B while A's writes are still in-flight: B stays clean default without blocking.
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(b);
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["standard", 75]);

      // Release A's blocked write and switch back to A (rapid A->B->A without manual flush too!).
      unblock.release();
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["wide", 90]);
      expect(values.get(modeKeyA)).toBe("wide");
      expect(values.get(widthKeyA)).toBe("90");

      // Destructive revocation cancels pending queued writes for a deleted owner.
      values.clear();
      blocked = createGate();
      unblock = createGate();
      blockModeWrite = true;
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      setChatLayoutModePref("wide", a);
      await blocked.ready;
      setChatLayoutWidthPref(95, a);
      revokeChatLayoutOwnerWrites(a);
      unblock.release();
      await flushChatLayoutWritesForTests(a);
      // In-flight write #1 finished, but queued write #2 (95%) was revoked before execution.
      expect(values.get(widthKeyA)).toBeUndefined();
    } finally {
      blockModeWrite = false;
      unblock.release();
      await flushChatLayoutWritesForTests();
      resetChatLayoutPrefsState();
      Storage.getItem = origGet;
      Storage.setItem = origSet;
      Storage.removeItem = origRemove;
    }
  });

  test("P03: late same-account read never clobbers manually committed field while still restoring untouched field (both orders + legacy migration)", async () => {
    const a = "b11-read-a";
    const b = "b11-read-b";
    const modeKeyA = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, a)!;
    const widthKeyA = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, a)!;
    const legacyKeyA = scopedStorageKey(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, a)!;
    const values = new Map<string, string>();
    const origGet = Storage.getItem;
    const origSet = Storage.setItem;
    const origRemove = Storage.removeItem;
    let blockKey = "";
    let blocked = createGate();
    let unblock = createGate();

    try {
      Storage.getItem = async (k: string) => {
        const snap = values.get(k) ?? null;
        if (k === blockKey) {
          blocked.release();
          await unblock.ready;
        }
        return snap;
      };
      Storage.setItem = async (k: string, v: string) => {
        values.set(k, v);
      };
      Storage.removeItem = async (k: string) => {
        values.delete(k);
      };

      // Case 1: Slow width read (60%) resolves AFTER user commits width 90%; untouched mode ("wide") still restores!
      values.set(modeKeyA, "wide");
      values.set(widthKeyA, "60");
      blockKey = widthKeyA;
      resetChatLayoutPrefsState();
      const load1 = loadChatLayoutPrefsFromStorage(a);
      await blocked.ready;
      setChatLayoutWidthPref(90, a);
      await flushChatLayoutWritesForTests(a);
      unblock.release();
      await load1;
      expect(values.get(widthKeyA)).toBe("90");
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["wide", 90]);

      // Case 2 (opposite order): Slow mode read (standard/null) resolves AFTER user commits mode "wide"; untouched width (85%) still restores!
      values.clear();
      values.set(widthKeyA, "85");
      blocked = createGate();
      unblock = createGate();
      blockKey = modeKeyA;
      resetChatLayoutPrefsState();
      const load2 = loadChatLayoutPrefsFromStorage(a);
      await blocked.ready;
      setChatLayoutModePref("wide", a);
      await flushChatLayoutWritesForTests(a);
      unblock.release();
      await load2;
      expect(values.get(modeKeyA)).toBe("wide");
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["wide", 85]);

      // Case 3: Legacy key ("wide") read races with explicit user commit ("standard") -> explicit "standard" wins and legacy migration does not overwrite!
      values.clear();
      values.set(legacyKeyA, "wide");
      blocked = createGate();
      unblock = createGate();
      blockKey = legacyKeyA;
      resetChatLayoutPrefsState();
      const load3 = loadChatLayoutPrefsFromStorage(a);
      await blocked.ready;
      setChatLayoutModePref("standard", a);
      await flushChatLayoutWritesForTests(a);
      unblock.release();
      await load3;
      await flushChatLayoutWritesForTests(a);
      expect(chatLayoutMode()).toBe("standard");
      expect(values.get(modeKeyA)).toBeUndefined();
      expect(values.get(legacyKeyA)).toBeUndefined();

      // Case 4: Legacy key read for A races with account switch to B -> A's stale read is discarded and never touches B!
      values.clear();
      values.set(legacyKeyA, "wide");
      blocked = createGate();
      unblock = createGate();
      blockKey = legacyKeyA;
      resetChatLayoutPrefsState();
      const load4 = loadChatLayoutPrefsFromStorage(a);
      await blocked.ready;
      blockKey = "";
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(b);
      unblock.release();
      await load4;
      await flushChatLayoutWritesForTests();
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["standard", 75]);
      expect(values.get(modeKeyA)).toBeUndefined();
    } finally {
      blockKey = "";
      unblock.release();
      await flushChatLayoutWritesForTests();
      resetChatLayoutPrefsState();
      Storage.getItem = origGet;
      Storage.setItem = origSet;
      Storage.removeItem = origRemove;
    }
  });

  test("P04: ordered 80->95->90 commits, preview cancel, default key deletion, fast A->B->A & write-failure recovery", async () => {
    const a = "b11-order-a";
    const b = "b11-order-b";
    const modeKeyA = scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, a)!;
    const widthKeyA = scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, a)!;
    const values = new Map<string, string>();
    const writeTrace: string[] = [];
    const origGet = Storage.getItem;
    const origSet = Storage.setItem;
    const origRemove = Storage.removeItem;
    let firstWriteGate: ReturnType<typeof createGate> | null = null;
    let failOnce = false;

    try {
      Storage.getItem = async (k: string) => values.get(k) ?? null;
      Storage.setItem = async (k: string, v: string) => {
        writeTrace.push(`set:${k.slice(-10)}=${v}`);
        if (firstWriteGate && v === "80") {
          const g = firstWriteGate;
          firstWriteGate = null;
          await g.ready;
        }
        if (failOnce) {
          failOnce = false;
          throw new Error("simulated-storage-write-failure");
        }
        values.set(k, v);
      };
      Storage.removeItem = async (k: string) => {
        writeTrace.push(`del:${k.slice(-10)}`);
        values.delete(k);
      };

      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);

      // Ordered sequential commits 80 -> 95 -> 90 while 80 is initially delayed.
      firstWriteGate = createGate();
      setChatLayoutModePref("wide", a);
      setChatLayoutWidthPref(80, a);
      setChatLayoutWidthPref(95, a);
      setChatLayoutWidthPref(90, a);
      // Preview & cancel never touch Storage.
      previewChatLayoutWidth(100);
      expect(effectiveChatLayoutWidthPercent()).toBe(100);
      cancelChatLayoutPreview();
      expect(effectiveChatLayoutWidthPercent()).toBe(90);

      // Fast A->B->A while 80->95->90 is still draining: B unaffected, returning to A drains & reads 90.
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(b);
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["standard", 75]);

      resetChatLayoutPrefsState();
      const reloadA = loadChatLayoutPrefsFromStorage(a);
      firstWriteGate.release();
      await reloadA;
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["wide", 90]);
      expect(values.get(widthKeyA)).toBe("90");

      // Write failure on 85% does NOT poison the owner queue: subsequent 95% commit succeeds cleanly!
      failOnce = true;
      setChatLayoutWidthPref(85, a);
      setChatLayoutWidthPref(95, a);
      await flushChatLayoutWritesForTests(a);
      expect(values.get(widthKeyA)).toBe("95");
      expect(chatLayoutSavedWidthPercent()).toBe(95);

      // Reset to default deletes both override keys cleanly.
      setChatLayoutWidthPref(CHAT_WIDTH_PERCENT.defaultValue, a);
      setChatLayoutModePref("standard", a);
      await flushChatLayoutWritesForTests(a);
      expect(values.get(widthKeyA)).toBeUndefined();
      expect(values.get(modeKeyA)).toBeUndefined();
      expect([chatLayoutMode(), chatLayoutSavedWidthPercent()]).toEqual(["standard", 75]);
      expect(writeTrace.some((e) => e.includes("=80"))).toBe(true);
      expect(writeTrace.some((e) => e.includes("=95"))).toBe(true);
      expect(writeTrace.some((e) => e.includes("=90"))).toBe(true);
    } finally {
      firstWriteGate?.release();
      await flushChatLayoutWritesForTests();
      resetChatLayoutPrefsState();
      Storage.getItem = origGet;
      Storage.setItem = origSet;
      Storage.removeItem = origRemove;
    }
  });
});
