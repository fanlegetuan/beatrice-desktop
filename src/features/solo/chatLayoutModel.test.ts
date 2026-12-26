import { expect, test } from "nsh/test";
import { isNarrowWindowWidth } from "../../components/layout/QuickChatBar";
import {
  AUTO_COMPACT_THRESHOLD,
  STANDARD_CHAT_MESSAGE_WIDTH,
  computeChatTypographyScale,
  computeComposerToolbarCompactness,
  formatSidebarRelativeTime,
  getChatColumnWidths,
} from "./chatLayoutModel";

test("the chat column never narrows while the pane widens past AUTO_COMPACT_THRESHOLD", () => {
  expect(AUTO_COMPACT_THRESHOLD).toBe(700);

  // Monotonic non-decreasing column & input width across every 1pt step in 695..825
  let prevMsgW = 0;
  let prevInpW = 0;
  for (let w = 695; w <= 825; w += 1) {
    const col = getChatColumnWidths(w, STANDARD_CHAT_MESSAGE_WIDTH, null, false);
    expect(col.messageWidth).toBeGreaterThanOrEqual(prevMsgW);
    expect(col.inputWidth).toBeGreaterThanOrEqual(prevInpW);
    expect(col.inputWidth - col.messageWidth).toBe(20);
    prevMsgW = col.messageWidth;
    prevInpW = col.inputWidth;
  }
});

test("computeChatTypographyScale reduces chat sizes by 1px in compact rail mode", () => {
  const normal = computeChatTypographyScale(false);
  const compact = computeChatTypographyScale(true);
  expect(normal.bodySize).toBe(15);
  expect(normal.bodyLineHeight).toBe(24);
  expect(compact.bodySize).toBe(14);
  expect(compact.bodyLineHeight).toBe(22.4);
  expect(normal.inlineCodeSize).toBe(14);
  expect(compact.inlineCodeSize).toBe(13);
  expect(normal.codeBlockSize).toBe(14);
  expect(normal.codeBlockLineHeight).toBe(21);
  expect(compact.codeBlockSize).toBe(13);
  expect(compact.codeBlockLineHeight).toBe(19.5);
  expect(normal.diffCodeSize).toBe(13);
  expect(compact.diffCodeSize).toBe(12);
});

test("computeComposerToolbarCompactness mirrors upstream 520px and 448px thresholds", () => {
  expect(computeComposerToolbarCompactness(540)).toEqual({ dense: false, compact: false });
  expect(computeComposerToolbarCompactness(520)).toEqual({ dense: false, compact: false });
  expect(computeComposerToolbarCompactness(519)).toEqual({ dense: true, compact: false });
  expect(computeComposerToolbarCompactness(448)).toEqual({ dense: true, compact: false });
  expect(computeComposerToolbarCompactness(447)).toEqual({ dense: true, compact: true });
});

test("formatSidebarRelativeTime produces deterministic Chinese & English relative timestamps", () => {
  const now = Date.parse("2026-12-14T03:26:00.000Z");
  expect(formatSidebarRelativeTime("2026-12-14T03:26:00.000Z", now, "zh-CN")).toBe("刚刚");
  expect(formatSidebarRelativeTime("2026-12-14T02:56:00.000Z", now, "zh-CN")).toBe("30 分钟");
  expect(formatSidebarRelativeTime("2026-12-14T02:26:00.000Z", now, "zh-CN")).toBe("1 小时");
  expect(formatSidebarRelativeTime("2026-12-13T03:26:00.000Z", now, "zh-CN")).toBe("1 天");
  expect(formatSidebarRelativeTime("2026-12-14T02:56:00.000Z", now, "en")).toBe("30m");
});

test("isNarrowWindowWidth matches CSS (max-width: 1099px) across integer and fractional DPI widths", () => {
  expect(isNarrowWindowWidth(1098)).toBe(true);
  expect(isNarrowWindowWidth(1099)).toBe(true);
  expect(isNarrowWindowWidth(1100)).toBe(false);
  expect(isNarrowWindowWidth(1101)).toBe(false);
  expect(isNarrowWindowWidth(1646 / 1.5)).toBe(true);
  expect(isNarrowWindowWidth(1647 / 1.5)).toBe(true);
  expect(isNarrowWindowWidth(1649 / 1.5)).toBe(false);
  expect(isNarrowWindowWidth(1650 / 1.5)).toBe(false);
  expect(isNarrowWindowWidth(1374 / 1.25)).toBe(false);
  expect(isNarrowWindowWidth(1923 / 1.75)).toBe(true);
});
