/**
 * Hover cards and "share as image" (docs handoff §35): what the engines report about a turn, how it is worded and
 * charted, and how chosen messages are laid out in a picture.
 */
import { expect, test } from "nsh/test";
import type { TextViewBlock } from "nsh/base";
import { emptyRateHistory, recordTokenSpeed } from "../agent/usage/runningTokenRateHistory";
import { ClaudeTurnUsage, CodexTurnUsage, totalUsageTokens, usageContextTokens } from "../agent/usage/turnUsage";
import { extensionLabel, fileVisualKind } from "../components/new-chat/fileVisual";
import { attachmentPicture, isPictureType, pictureTypeOf, rememberAttachmentPicture, wasAttachedNow } from "../state/attachmentPreviews";
import { layoutTraceChart, pickTracePoint, traceThinkingShare } from "../components/chat/GenerationTraceChart";
import { buildUsageTooltipLines, formatTurnDuration } from "../components/chat/messageActionBarModel";
import {
  fitColumns,
  layoutShareImage,
  shareImageScale,
  splitBreakable,
  type DrawOp,
  type ShareLayoutInput,
  type ShareMessage,
} from "../components/chat/share/shareLayout";
import { resolveRunningRate } from "../features/solo/RunningTokenRate";
import { trVars } from "../i18n";
import {
  chosenShareMessages,
  enterShareSelection,
  exitShareSelection,
  isShareableMessage,
  shareSelectedIds,
  toggleShareSelection,
} from "../state/shareSelectionStore";
import type { SoloMessage } from "../transport/types";

const stream = (event: Record<string, unknown>, parent?: string) => ({
  type: "stream_event",
  event,
  ...(parent ? { parent_tool_use_id: parent } : {}),
});

/** One Claude request: 4 s of text, then its real usage. */
function claudeRequest(usage: ClaudeTurnUsage, at: number, output: number, thinking: number, tool?: string): number {
  usage.observe(
    stream({
      type: "message_start",
      message: { model: "claude-opus-5-6", usage: { input_tokens: 4, cache_read_input_tokens: 900, cache_creation_input_tokens: 100, output_tokens: 1 } },
    }),
    at,
  );
  for (let i = 1; i <= 40; i += 1) {
    usage.observe(stream({ type: "content_block_delta", delta: { type: "text_delta", text: "hello world, " } }), at + 500 + i * 100);
  }
  if (tool) usage.observe(stream({ type: "content_block_start", content_block: { type: "tool_use", id: tool } }), at + 4_550);
  const end = at + 4_600;
  usage.observe(
    stream({ type: "message_delta", usage: { output_tokens: output, output_tokens_details: { thinking_tokens: thinking } } }),
    end,
  );
  usage.observe(stream({ type: "message_stop" }), end);
  return end;
}

test("a Claude turn adds up its requests, leaves tool time out of its speed and counts only its own cost", () => {
  const usage = new ClaudeTurnUsage();
  usage.startTurn(0);
  const first = claudeRequest(usage, 1_000, 300, 60, "tool-1");
  const speed = usage.takeSpeed();
  expect(speed?.tokens).toBe(300);
  // The tool runs for a minute.
  usage.observe({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool-1" }] } }, first + 60_000);
  const second = claudeRequest(usage, first + 60_500, 200, 0);
  const done = usage.finish({ type: "result", total_cost_usd: 0.5, usage: { input_tokens: 9_999, output_tokens: 9_999 } }, second + 100);
  expect([done.inputTokens, done.outputTokens, done.cacheReadTokens, done.cacheCreateTokens]).toEqual([8, 500, 1800, 200]);
  expect(totalUsageTokens(done)).toBe(2508);
  expect(usageContextTokens(done)).toBe(1004);
  expect(done.model).toBe("claude-opus-5-6");
  expect(done.costUsd).toBe(0.5);
  expect(done.turnDurationMs).toBe(second + 100);
  // Two requests of about five seconds, not the minute the tool took.
  expect(done.durationMs! > 9_000 && done.durationMs! < 12_000).toBe(true);
  expect(done.trace?.requests).toBe(2);
  expect(traceThinkingShare(done.trace!)).toBe("12%");

  // The reported cost is the query's running total.
  usage.startTurn(200_000);
  const third = claudeRequest(usage, 200_100, 100, 0);
  expect(usage.finish({ type: "result", total_cost_usd: 0.75 }, third).costUsd).toBe(0.25);

  // After resuming, the first total may include earlier turns, so it only sets where to count from.
  const resumed = new ClaudeTurnUsage({ resumed: true });
  expect(resumed.finish({ total_cost_usd: 3, usage: { output_tokens: 5 } }).costUsd).toBe(undefined);
  expect(resumed.finish({ total_cost_usd: 3.5, usage: { output_tokens: 5 } }).costUsd).toBe(0.5);
});

test("a subagent counts towards the turn's tokens but not its speed", () => {
  const usage = new ClaudeTurnUsage();
  usage.startTurn(0);
  const end = claudeRequest(usage, 100, 300, 0, "agent-1");
  usage.observe(stream({ type: "message_start", message: { model: "claude-haiku-5-5", usage: { input_tokens: 50 } } }, "agent-1"), end + 100);
  usage.observe(stream({ type: "message_delta", usage: { output_tokens: 1_000 } }, "agent-1"), end + 9_000);
  const done = usage.finish({ type: "result" }, end + 9_100);
  expect(done.outputTokens).toBe(1300);
  expect(done.model).toBe("claude-opus-5-6");
  expect(done.durationMs).toBe(undefined);
  expect(usageContextTokens(done)).toBe(1004);
});

test("a Codex turn counts each usage report once and splits off cached input", () => {
  const usage = new CodexTurnUsage("gpt-5.4");
  usage.startTurn(0);
  usage.observe("item/started", { item: { type: "agentMessage", id: "m" } }, 1_000);
  for (let i = 1; i <= 40; i += 1) usage.observe("item/agentMessage/delta", { delta: "some more words here " }, 1_000 + i * 100);
  const report = {
    tokenUsage: { last: { inputTokens: 1_000, cachedInputTokens: 800, outputTokens: 200, reasoningOutputTokens: 50 }, total: { totalTokens: 1_200 } },
  };
  usage.observe("thread/tokenUsage/updated", report, 5_100);
  usage.observe("thread/tokenUsage/updated", report, 5_200);
  expect(usage.takeSpeed()?.tokens).toBe(200);
  const done = usage.finish(6_000)!;
  expect([done.inputTokens, done.cacheReadTokens, done.outputTokens, done.contextTokens]).toEqual([200, 800, 200, 1_000]);
  expect([done.durationMs, done.turnDurationMs, done.model]).toEqual([5_100, 6_000, "gpt-5.4"]);
  expect(traceThinkingShare(done.trace!)).toBe("25%");
  usage.startTurn(10_000);
  expect(usage.finish(11_000)).toBe(undefined);
});

test("usage details read like the original's card", () => {
  const lines = buildUsageTooltipLines(
    {
      inputTokens: 44, outputTokens: 32_300, cacheReadTokens: 13_900_000, cacheCreateTokens: 765_100,
      durationMs: 564_600, turnDurationMs: 564_000, model: "claude-opus-5-6[1m]",
    },
    (key, vars) => trVars(key, vars ?? {}),
  );
  expect(lines).toEqual([
    "Tokens：共 14.7M · 输入 44 · 输出 32.3k",
    "缓存拆分：读取 13.9M · 写入 765.1k · 命中率 94.8%",
    "速度 57.3 tokens/秒 · 耗时 9分 24秒",
    "模型：claude-opus-5-6[1m]",
    "本轮费用暂不可用，仅显示用量",
  ]);
  expect(formatTurnDuration(12_340, (key, vars) => trVars(key, vars ?? {}))).toBe("12.3秒");
});

test("the running status shows the newest speed of this turn only, and drops it when stale", () => {
  const speed = { rate: 100, average: 121, tokens: 31_000, elapsedMs: 256_000, streaming: true, peak: 1593 };
  const history = recordTokenSpeed(emptyRateHistory(null), { startedAt: 5, speed, now: 1_000 });
  const entry = { history, speed };
  expect(resolveRunningRate(entry, 5, 2_000)).toEqual({ rate: "100", average: "121", peak: "1593", outputTokens: 31_000 });
  expect(resolveRunningRate(entry, 5, 70_000)?.rate).toBe(null);
  expect(resolveRunningRate(entry, 6, 2_000)).toBe(null);
  // While a tool runs the last speed of the turn stays.
  const paused = { ...speed, streaming: false, rate: 121 };
  const later = { history: recordTokenSpeed(history, { startedAt: 5, speed: paused, now: 1_100 }), speed: paused };
  expect(resolveRunningRate(later, 5, 90_000)?.rate).toBe("100");
});

test("the chart picks measured readings and the reasoning of the same moment", () => {
  const input = {
    points: [{ at: 0, rate: 50 }, { at: 1_000, rate: 100 }],
    marks: [{ durationMs: 1_000, thinkingTokens: 40, requests: 1 }],
    fromMs: 0, toMs: 1_000, width: 288, speedHeight: 48, strokeHeight: 22,
  };
  const geometry = layoutTraceChart(input);
  expect(geometry.line.map((p) => p.y)).toEqual([28, 8]);
  expect(geometry.strokes.length).toBe(1);
  expect(pickTracePoint(input.points, geometry, 280, 288)).toEqual({ index: 1, column: 27, thinkingTokens: 40 });
  expect(pickTracePoint(input.points, geometry, 0, 288)?.index).toBe(0);
  // Without any reasoning report the lower half goes.
  expect(layoutTraceChart({ ...input, marks: [] }).height).toBe(52);
});

const message = (id: string, role: "user" | "assistant", extra: Partial<SoloMessage> = {}): SoloMessage => ({
  id, sessionId: "s", role, content: id, createdAt: 0, ...extra,
});

test("choosing messages keeps the conversation's order and marks what was skipped", () => {
  const list = [
    message("a", "user"),
    message("tool", "assistant", { content: "" }),
    message("b", "assistant"),
    message("c", "user"),
    message("d", "assistant"),
    message("err", "assistant", { errorRecord: { rawMessage: "x", reason: null, kind: "reply-error" } as SoloMessage["errorRecord"] }),
  ];
  expect(list.filter(isShareableMessage).map((m) => m.id)).toEqual(["a", "b", "c", "d"]);
  enterShareSelection("s", "d", () => list);
  toggleShareSelection("a");
  toggleShareSelection("b");
  // Nothing was left out between a and b: the tool call in between is never part of a picture.
  expect(chosenShareMessages(list).map((m) => [m.message.id, m.skippedBefore])).toEqual([["a", false], ["b", false], ["d", true]]);
  toggleShareSelection("a");
  expect([...shareSelectedIds()].sort()).toEqual(["b", "d"]);
  exitShareSelection();
  expect(shareSelectedIds().size).toBe(0);
});

/** Ten points a character, twenty for a wide one. */
const measure: ShareLayoutInput["measure"] = (text) => ({
  width: [...text].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 20 : 10), 0),
  ascent: 11,
  descent: 4,
});
const colors = Object.fromEntries(
  ["background", "text", "textSecondary", "textTertiary", "border", "userBubble", "userBorder", "userText", "codeBackground", "codeBorder", "inlineCodeBackground", "tableHeaderBackground"].map((k) => [k, k]),
) as unknown as ShareLayoutInput["colors"];
const layout = (messages: ShareMessage[], contentWidth = 400) =>
  layoutShareImage({
    messages, contentWidth, measure, colors, fonts: { ui: "UI", code: "Code" }, diagrams: new Map(),
    images: new Map([["pic", { src: "pic", width: 800, height: 400 }]]),
  });
const texts = (ops: DrawOp[]) => ops.flatMap((op) => (op.kind === "text" ? [op.text] : []));
const paragraph = (text: string): TextViewBlock => ({ type: "paragraph", content: [{ type: "text", text }] });

test("shared text wraps like prose: no line starts with closing punctuation, and nothing is cut off", () => {
  expect(splitBreakable("你好，world. 再见！")).toEqual(["你", "好，", "world.", " ", "再", "见！"]);
  const { ops } = layout([{ role: "assistant", skippedBefore: false, images: [], blocks: [paragraph(`${"字".repeat(19)}中，后面`)] }]);
  expect(texts(ops)).toEqual(["字".repeat(19), "中，后面"]);
  const url = `https://example.com/${"x".repeat(60)}`;
  const long = layout([{ role: "assistant", skippedBefore: false, images: [], blocks: [paragraph(url)] }]);
  expect(texts(long.ops).join("")).toBe(url);
  const code = `const value = "${"y".repeat(70)}";`;
  const block = layout([{ role: "assistant", skippedBefore: false, images: [], blocks: [{ type: "codeBlock", code }] }]);
  expect(texts(block.ops).join("")).toBe(code);
  for (const op of [...long.ops, ...block.ops]) {
    if (op.kind === "text") expect(op.x + measure(op.text, "").width <= 440).toBe(true);
  }
});

test("a shared picture places bubbles right, images to scale and a mark where messages were skipped", () => {
  const { ops, width, height } = layout([
    { role: "user", skippedBefore: false, text: "你好", files: ["report.md"], images: [] },
    { role: "assistant", skippedBefore: true, images: ["pic", "gone"], blocks: [paragraph("ok")] },
  ]);
  expect(width).toBe(480);
  const bubble = ops.find((op) => op.kind === "box" && op.fill === "userBubble" && op.radius === 12);
  expect(bubble?.kind === "box" && [bubble.w, bubble.x + bubble.w]).toEqual([74, 440]);
  expect(texts(ops)).toEqual(["report.md", "你好", "⋯", "ok"]);
  const picture = ops.find((op) => op.kind === "image");
  expect(picture?.kind === "image" && [picture.w, picture.h]).toEqual([400, 200]);
  expect(picture?.kind === "image" && height - (picture.y + picture.h)).toBe(40);
});

test("a table alone has a line around every cell and nothing around itself", () => {
  const cell = (text: string) => ({ content: [{ type: "text" as const, text }] });
  const { ops, height } = layoutShareImage({
    messages: [{ role: "assistant", skippedBefore: false, images: [], blocks: [{ type: "table", head: [cell("A"), cell("B")], rows: [[{ content: [{ type: "custom", name: "code", text: "x" }] }, cell("")]] }] }],
    contentWidth: 400, measure, colors, fonts: { ui: "UI", code: "Code" }, diagrams: new Map(), images: new Map(), padding: 0, grid: true,
  });
  expect(texts(ops)).toEqual(["A", "B", "x"]);
  const upright = ops.flatMap((op) => (op.kind === "box" && op.w === 1 ? [op] : []));
  expect(upright.map((op) => [op.y, op.h])).toEqual([[0, height], [0, height], [0, height]]);
  const right = Math.max(...ops.map((op) => (op.kind === "text" ? 0 : op.x + op.w)));
  expect(upright[2]!.x + 1).toBe(right);
});

test("lists, quotes and tables keep every word", () => {
  const cell = (text: string) => ({ content: [{ type: "text" as const, text }] });
  const { ops } = layout([
    {
      role: "assistant", skippedBefore: false, images: [],
      blocks: [
        { type: "list", ordered: true, start: 3, items: [{ children: [paragraph("one")] }, { children: [paragraph("two")] }] },
        { type: "list", items: [{ checked: true, children: [paragraph("done")] }] },
        { type: "blockquote", children: [paragraph("said")] },
        { type: "table", head: [cell("Name"), cell("What it does")], rows: [[cell("a"), cell("a much longer description that has to wrap")]] },
      ],
    },
  ]);
  expect(texts(ops).join(" ")).toBe("one 3. two 4. done ✓ said Name What it does a a much longer description that has to wrap");
  expect(fitColumns([60, 900], 400)).toEqual([60, 340]);
  expect(fitColumns([60, 100], 400)).toEqual([60, 100]);
  expect(shareImageScale(800, 1_000)).toBe(2);
  expect(shareImageScale(800, 40_000) < 1).toBe(true);
});

test("a single request is picked wherever the pointer is", () => {
  const input = { points: [{ at: 500, rate: 80, settled: true }], marks: [], fromMs: 0, toMs: 1_000, width: 288, speedHeight: 48, strokeHeight: 22 };
  const geometry = layoutTraceChart(input);
  expect([0, 150, 280].map((x) => pickTracePoint(input.points, geometry, x, 288)?.column)).toEqual([14, 14, 14]);
});

test("files above the input are told by their name, then by their type", () => {
  expect(["a.MD", "x/Dockerfile", "a.tar.gz", "报告.docx", "noext"].map((name) => fileVisualKind(name))).toEqual(["text", "code", "archive", "document", "file"]);
  expect([fileVisualKind("a.ts", "video/mp2t"), fileVisualKind("scan", "application/pdf"), fileVisualKind("b", "image/png; x=1")]).toEqual(["code", "pdf", "image"]);
  expect(["f4fe10c-report.md", ".env", "Makefile"].map(extensionLabel)).toEqual(["MD", "", ""]);
});

test("a picture is known by its first bytes when the system names no type", () => {
  const start = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
  expect([pictureTypeOf(start("\x89PNG\r\n"), ""), pictureTypeOf(start("BM\x10\0\0\0\0\0\0\0"), "application/octet-stream"), pictureTypeOf(start("BMW 与奥迪"), ""), pictureTypeOf(start("GIF89a"), "text/plain")]).toEqual(["image/png", "image/bmp", "", "text/plain"]);
  expect(["image/bmp", "image/x-icon", "image/webp", "image/heic", "image/svg+xml"].map(isPictureType)).toEqual([true, true, true, false, false]);
});

test("a picture is kept for its card, other files are not", () => {
  rememberAttachmentPicture("p", new Uint8Array([1, 2, 3]), "image/png");
  rememberAttachmentPicture("t", new Uint8Array([1]), "text/plain");
  expect(attachmentPicture("p")).toBe("data:image/png;base64,AQID");
  expect(attachmentPicture("t")).toBe(null);
  expect([wasAttachedNow("t"), wasAttachedNow("other")]).toEqual([true, false]);
});
