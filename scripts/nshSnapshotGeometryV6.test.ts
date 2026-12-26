import { expect, test } from "nsh/test";
import { extractDynamicSoloGeometry, type BoxRect } from "./nshSnapshotGeometryV6";

test("R20 §3: extractDynamicSoloGeometry extracts multi-paragraph, 2-digit/3-digit markers, and nested lists dynamically with zero hardcoded reply text", () => {
  const boxes: Record<string, BoxRect> = {
    "第一段动态正文说明：": { x: 393, y: 193, width: 914, height: 24 },
    "9.": { x: 400, y: 225, width: 17, height: 24 },
    "10.": { x: 393, y: 253, width: 24, height: 24 },
    "嵌套子项 A": { x: 441, y: 281, width: 120, height: 24 },
    "100.": { x: 386, y: 309, width: 31, height: 24 },
    "id:markdown-code-block": { x: 393, y: 345, width: 914, height: 106 },
    "id:markdown-code-block-text": { x: 422, y: 398, width: 600, height: 21 },
  };
  const geom = extractDynamicSoloGeometry(
    (sel) => boxes[sel] ?? null,
    ["user", "assistant"],
    [
      [{ kind: "prose", text: "任意用户提问" }],
      [
        { kind: "prose", text: "第一段动态正文说明：" },
        { kind: "prose", text: "第二段补充说明。" },
        { kind: "list_item", ordered: true, depth: 0, marker: "9.", text: "第九项" },
        { kind: "list_item", ordered: true, depth: 0, marker: "10.", text: "第十项" },
        { kind: "list_item", ordered: false, depth: 1, marker: "•", text: "嵌套子项 A" },
        { kind: "list_item", ordered: true, depth: 0, marker: "100.", text: "第一百项" },
      ],
    ],
    false,
  );

  expect(geom.introParagraphBox?.y).toBe(193);
  expect(geom.orderedList?.listStartX).toBe(417);
  expect(geom.orderedList?.indentFromIntroPt).toBe(24);
  expect(geom.orderedList?.items.length).toBe(4);
  expect(geom.orderedList?.items.map((i) => i.marker)).toEqual(["9.", "10.", "•", "100."]);
  expect(geom.orderedList?.items.map((i) => i.depth)).toEqual([0, 0, 1, 0]);
  expect(geom.orderedList?.items[2].textStartX).toBe(441);
  expect(geom.orderedList?.items[2].markerBoxExposed).toBe(false);
  expect(geom.orderedList?.items[3].markerRightX).toBe(417);
  expect(geom.codeBlockBox?.y).toBe(345);
  expect(geom.codeBlockWrappedLineCount).toBe(1);

  const finalized = extractDynamicSoloGeometry(
    (sel) => boxes[sel] ?? null,
    ["user", "assistant"],
    [
      [{ kind: "prose", excerpt: "任意用户提问" }],
      [
        { kind: "prose", excerpt: "第一段动态正文说明：" },
        { kind: "list_item", ordered: true, depth: 0, marker: "9.", excerpt: "第九项" },
      ],
    ],
    false,
  );
  expect(finalized.introParagraphBox?.y).toBe(193);
  expect(finalized.orderedList?.indentFromIntroPt).toBe(24);
});

test("R21 §4.1: separates headings from <p> intro paragraphs on solo-long (present) and solo-plan (structurally_absent)", () => {
  // 1. solo-long pattern: H2 heading + <p> intro + table + code -> extracts BOTH firstHeadingBox AND introParagraphBox!
  const longBoxes: Record<string, BoxRect> = {
    "第三轮视觉等价迁移核查清单": { x: 393.333, y: -51.333, width: 914, height: 28 },
    "以下为跨渲染引擎关键子系统的对齐进度：": { x: 393.333, y: -11.333, width: 914, height: 24 },
  };
  const longGeom = extractDynamicSoloGeometry(
    (sel) => longBoxes[sel] ?? null,
    ["assistant"],
    [[{ kind: "prose", excerpt: "第三轮视觉等价迁移核查清单以下为跨渲染引擎关键子系统的对齐进度：维度 Elect" }]],
    false,
    {
      rawMessageLines: [["第三轮视觉等价迁移核查清单", "以下为跨渲染引擎关键子系统的对齐进度：", "维度"]],
      headingTexts: [["第三轮视觉等价迁移核查清单"]],
      taskTexts: [[]],
      codeTexts: [[]],
    },
  );
  expect(longGeom.firstHeadingBox?.y).toBe(-51.333);
  expect(longGeom.introParagraphStatus).toBe("present");
  expect(longGeom.introParagraphBox?.y).toBe(-11.333);

  // 2. solo-plan pattern: H3 heading + GFM task items only (ZERO <p> blocks) -> structurally_absent, NEVER fabricates introParagraphBox!
  const planBoxes: Record<string, BoxRect> = {
    "第三轮视觉精修执行计划": { x: 393.333, y: 182, width: 914, height: 28 },
  };
  const planGeom = extractDynamicSoloGeometry(
    (sel) => planBoxes[sel] ?? null,
    ["user", "assistant"],
    [
      [{ kind: "prose", excerpt: "请先生成第三轮视觉精修计划，经我确认后再执行修改。" }],
      [
        { kind: "prose", excerpt: "第三轮视觉精修执行计划" },
        { kind: "task_item", excerpt: "P0：建立双端 100% 一致的 Visual Parity Fixtures" },
      ],
    ],
    false,
    {
      rawMessageLines: [
        ["请先生成第三轮视觉精修计划，经我确认后再执行修改。"],
        ["第三轮视觉精修执行计划", "✓", "P0：建立双端 100% 一致的 Visual Parity Fixtures"],
      ],
      headingTexts: [[], ["第三轮视觉精修执行计划"]],
      taskTexts: [[], ["P0：建立双端 100% 一致的 Visual Parity Fixtures"]],
      codeTexts: [[], []],
    },
  );
  expect(planGeom.firstHeadingBox?.y).toBe(182);
  expect(planGeom.introParagraphStatus).toBe("structurally_absent");
  expect(planGeom.introParagraphBox).toBeUndefined();
});
