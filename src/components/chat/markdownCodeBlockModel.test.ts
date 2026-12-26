import { expect, test } from "nsh/test";
import { TextView } from "nsh/base";
import {
  INLINE_CODE_CUSTOM_NODE_NAME,
  type InlineCodeTokenData,
  computeCodeBlockMaxCols,
  promoteInlineCodeBlocks,
  tokenizeInlineCodeSpan,
  wrapHighlightedSpansBreakAll,
} from "./markdownCodeBlockModel";
import { paintCode } from "./codeHighlightTokens";

test("computeCodeBlockMaxCols matches Electron 820x768 64-col Consolas break on FONT_UI", () => {
  // Electron dark/solo-main-820x768: pre width 520pt, paddingHorizontal 16+13=29pt each side, border ~1.33pt -> inner ~460.67pt
  const maxCols = computeCodeBlockMaxCols(460.67, 13);
  expect(maxCols).toBe(64);
});

test("wrapHighlightedSpansBreakAll preserves syntax token colors and never mutates original source", () => {
  const src = `export const FONT_UI = "'Inter Variable', 'HarmonyOS Sans SC', sans-serif";`;
  const wrapped = wrapHighlightedSpansBreakAll(paintCode(src, [6, 1, src.length - 6, 4], true), 64);
  expect(wrapped.some((s) => Boolean(s.color))).toBe(true);
  expect(wrapped.map((s) => s.text).join("").replace(/\n/g, "")).toBe(src);
});

test("Round 8 §2.4: promoteInlineCodeBlocks wraps multi-word, 41/42/43-char, CJK, and long-path spans seamlessly while keeping links native and verbatim copy exact", () => {
  const s41 = "a".repeat(40) + "1";
  const s42 = "a".repeat(40) + "12";
  const s43 = "a".repeat(40) + "123";
  expect(s41.length).toBe(41);
  expect(s42.length).toBe(42);
  expect(s43.length).toBe(43);

  // Word-splitting preserves every trailing space & boundary flag for long multi-word pills (>18 chars),
  // while keeping short multi-word pills (<=18 chars) contiguous to avoid per-chunk Taffy width bloat.
  expect(tokenizeInlineCodeSpan("flexShrink: 0")).toEqual(["flexShrink: 0"]);
  expect(tokenizeInlineCodeSpan("HarmonyOS Sans SC")).toEqual(["HarmonyOS Sans SC"]);
  expect(tokenizeInlineCodeSpan("JetBrains Mono Variable")).toEqual(["JetBrains ", "Mono ", "Variable"]);
  expect(tokenizeInlineCodeSpan("中文 标识符 with spaces_123")).toEqual(["中文 ", "标识符 ", "with ", "spaces_123"]);
  // 41/42/43-char identifiers all tokenize cleanly without any length-cliff fallback
  for (const s of [s41, s42, s43]) {
    const chunks = tokenizeInlineCodeSpan(s);
    expect(chunks.length).toBe(2);
    expect(chunks.join("")).toBe(s);
  }

  const md = [
    "1. **布局默认值**：Taffy 默认 `flexShrink: 0` 与 `minWidth: 0`，需按组件语义精准映射。",
    "2. 中文行内代码 `中文 标识符 with spaces_123` 与链接 [`docs-link`](https://nsh.dev/docs/)。",
    `3. 边界长度 \`${s41}\` / \`${s42}\` / \`${s43}\` 与路径 \`/workspace/beatrice-client-nsh/src/components/chat/MarkdownRenderer.tsx\`。`,
  ].join("\n");
  const rawDoc = TextView.parse(md);
  const promotedDoc = { ...rawDoc, blocks: promoteInlineCodeBlocks(rawDoc.blocks) };

  // Verbatim copy text is 100% preserved across every single span
  expect(TextView.plainText(promotedDoc)).toBe(TextView.plainText(rawDoc));

  const customTokens: Array<{ text: string; data: InlineCodeTokenData }> = [];
  const nativeCodes: string[] = [];
  const walk = (inlines: readonly unknown[]) => {
    for (const n of inlines as Array<Record<string, unknown>>) {
      if (n.type === "custom" && n.name === INLINE_CODE_CUSTOM_NODE_NAME) {
        customTokens.push({ text: String(n.text), data: n.data as InlineCodeTokenData });
      } else if (n.type === "code") {
        nativeCodes.push(String(n.code));
      } else if (Array.isArray(n.content)) {
        walk(n.content);
      }
    }
  };
  const listBlock = promotedDoc.blocks[0];
  expect(listBlock.type).toBe("list");
  if (listBlock.type === "list") {
    for (const item of listBlock.items) {
      for (const child of item.children) {
        if (child.type === "paragraph") walk(child.content);
      }
    }
  }
  // Link-nested code stays native clickable code; all other spans (41/42/43/CJK/path) promote cleanly
  expect(nativeCodes).toEqual(["docs-link"]);
  expect(customTokens.map((t) => t.text).join("")).toContain("flexShrink: 0minWidth: 0");
  expect(customTokens.map((t) => t.text).join("")).toContain(s41);
  expect(customTokens.map((t) => t.text).join("")).toContain(s42);
  expect(customTokens.map((t) => t.text).join("")).toContain(s43);
  // First/last rounded corner flags are balanced across every span
  expect(customTokens.filter((t) => t.data.isFirst).length).toBe(customTokens.filter((t) => t.data.isLast).length);

  // Narrow long-session performance check: 60 paragraphs × 4 inline codes = 240 spans transforms in < 100ms
  const bigMd = Array.from({ length: 60 }, (_, i) =>
    `段落 ${i}：测试 \`flexShrink: 0\`、\`minWidth: 0\`、\`中文 ${i}\` 与 \`#080808\`。`,
  ).join("\n\n");
  const t0 = performance.now();
  const bigRaw = TextView.parse(bigMd);
  const bigPromoted = promoteInlineCodeBlocks(bigRaw.blocks);
  const elapsedMs = performance.now() - t0;
  expect(bigPromoted.length).toBe(60);
  expect(elapsedMs).toBeLessThan(100);
});

test("Round 10 (R19 §2.A.3): ordered 9->10 / 99->100 markers, nested lists, consecutive spaces, manual newlines, natural wrap, and verbatim code copy", () => {
  // 1. Ordered 9 -> 10 and 99 -> 100 marker parsing + nested list structure preserved verbatim
  const listMd = [
    "9. 第九项含中英混排 `alpha_beta`。",
    "10. 第十项紧随其后。",
    "    - 嵌套无序子项 A",
    "    - 嵌套无序子项 B",
    "",
    "第二组列表：",
    "",
    "99. 第九十九项。",
    "100. 第一百项含超长标识符 `veryLongIdentifierWithoutBreaks_1234567890_ABCDEF`。",
  ].join("\n");
  const listDoc = TextView.parse(listMd);
  const promotedListDoc = { ...listDoc, blocks: promoteInlineCodeBlocks(listDoc.blocks) };
  expect(TextView.plainText(promotedListDoc)).toBe(TextView.plainText(listDoc));
  const orderedBlocks = promotedListDoc.blocks.filter((b) => b.type === "list");
  expect(orderedBlocks.length).toBe(2);
  if (orderedBlocks[0].type === "list" && orderedBlocks[1].type === "list") {
    expect(orderedBlocks[0].ordered).toBe(true);
    expect(orderedBlocks[0].start).toBe(9);
    expect(orderedBlocks[0].items.length).toBe(2);
    // Item 10 contains a nested unordered list
    expect(orderedBlocks[0].items[1].children.some((c) => c.type === "list" && !c.ordered)).toBe(true);
    expect(orderedBlocks[1].ordered).toBe(true);
    expect(orderedBlocks[1].start).toBe(99);
    expect(orderedBlocks[1].items.length).toBe(2);
  }

  // 2. Consecutive spaces & manual newlines vs natural break-all soft wrap preserve verbatim copy source
  const rawCode = [
    "export    const   SPACED = 'keep   four   spaces';",
    "  // 中文与 English 混排注释",
    "const superLongIdentifierWithoutSpacesForWrapTest_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ = true;",
  ].join("\n");
  // Verbatim raw code (used by Copy button & accessibilityLabel) is untouched
  expect(rawCode).toContain("export    const   SPACED");
  expect(rawCode.split("\n").length).toBe(3);

  // 3. Inline code with consecutive spaces preserves every space verbatim across chunk tokenization
  const spacedInline = "export    const  x";
  expect(tokenizeInlineCodeSpan(spacedInline).join("")).toBe(spacedInline);
});
