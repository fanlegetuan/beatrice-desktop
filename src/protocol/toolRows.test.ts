/**
 * What a reply says about its work: the words of a tool call, the files it made, and the order of text and tools.
 */
import { expect, test } from "nsh/test";
import { translateCodexNotification } from "../agent/codexRuntime";
import { toolInputField } from "../agent/tasks/toolInput";
import { deriveGeneratedFilesFromToolCalls } from "../components/chat/chatCardsModel";
import { ambiguous, isDangerousFile, isTextFile, pathIn } from "../components/chat/fileTypes";
import { changedLines, diffFilesOf, inputText, resultText, rowText } from "../components/chat/toolCallModel";
import { groupSummary, keepSame, splitAnswer, timelineOf, type GroupItem, type Timeline } from "../features/solo/workGroupModel";
import { setAppLocale } from "../i18n";
import { addText, addThinking, addTool } from "../state/app/replySteps";
import { parseTranscriptJsonlToSoloMessages } from "../state/app/soloSessionHistory";
import type { SoloMessage, SoloToolCall } from "../transport/types";

setAppLocale("zh-CN");

const call = (name: string, input: unknown, output = "ok", patch: Partial<SoloToolCall> = {}): SoloToolCall => ({ id: "t1", name, summary: "", ...toolInputField(name, input), output, ...patch });
const says = (tool: SoloToolCall) => {
  const { verb, text } = rowText(tool);
  return [verb, text].filter(Boolean).join(" ");
};

test("a tool call says in words what it does", () => {
  expect(says(call("ToolSearch", { query: "select:mcp__beatrice_docs__make_docx" }))).toBe("调用 ToolSearch");
  expect(says(call("mcp__beatrice_docs__make_docx", { outPath: "a.docx", markdown: "x" }))).toBe("调用 beatrice_docs · make docx");
  expect(says(call("Bash", { command: "git status --short", description: "查看改动" }))).toBe("查看改动");
  expect(says(call("Bash", { command: "git status --short" }))).toBe("查看工作区状态");
  expect(says(call("Read", { file_path: "/w/src/a.ts" }))).toBe("读取 a.ts");
  expect(says(call("Grep", { pattern: "foo" }))).toBe("搜索 foo");
  // Nothing is known about it: the command stands on a line of its own.
  expect(rowText(call("Bash", { command: "frobnicate --now" }))).toEqual({ verb: "运行命令", text: null, file: null, rawCommand: "frobnicate --now" });
});

test("Codex's own names for its tools read the same", () => {
  const started = (item: Record<string, unknown>) => {
    const [event] = translateCodexNotification("item/started", { item: { id: "i", status: "inProgress", ...item } });
    const { type: _type, ...tool } = event as Extract<typeof event, { type: "tool_start" }>;
    return { ...tool, output: "" } as SoloToolCall;
  };
  expect(says(started({ type: "mcpToolCall", server: "beatrice_docs", tool: "make_xlsx", arguments: { outPath: "a.xlsx" } }))).toBe("调用 beatrice_docs · make xlsx");
  expect(says(started({ type: "commandExecution", command: "/bin/bash -lc 'git status'" }))).toBe("查看工作区状态");
  expect(says(started({ type: "webSearch", query: "天气" }))).toBe("访问 天气");
  expect(says(started({ type: "fileChange", changes: [{ path: "/w/new.ts", kind: { type: "add" }, diff: "a\nb" }] }))).toBe("创建 new.ts");
  expect(says(started({ type: "collabAgentToolCall", tool: "wait", receiverThreadIds: ["x"] }))).toBe("调用 等待子代理");
  // From a transcript.
  expect(says(call("exec_command", { cmd: "ls src" }))).toContain("src");
  const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-1\n+2\n+3\n*** End Patch";
  expect(says(call("apply_patch", patch))).toBe("编辑 a.ts");
  expect(changedLines(call("apply_patch", patch))).toEqual({ add: 2, del: 1 });
});

test("messages of older versions have only a shortened line", () => {
  const old = (name: string, summary: string): SoloToolCall => ({ id: "t", name, summary, output: "ok" });
  expect(says(old("mcp__beatrice_docs__make_docx", '{"outPath":"documents/a.docx","title":"W'))).toBe("调用 beatrice_docs · make docx");
  expect(says(old("Bash", "git status"))).toBe("查看工作区状态");
  expect(says(old("Read", "/w/a.ts"))).toBe("读取 a.ts");
  expect(says(old("mcpToolCall", "make_docx"))).toBe("调用 make_docx");
});

test("an edit counts its lines and shows them, unless its text was too long to keep", () => {
  const edit = call("Edit", { file_path: "a.ts", old_string: "a\nb\nc", new_string: "a\nB\nc\nd" });
  expect(changedLines(edit)).toEqual({ add: 3, del: 2 });
  expect(changedLines(call("Write", { file_path: "a.ts", content: "1\n2" }))).toEqual({ add: 2, del: 0 });
  expect(diffFilesOf(call("Read", { file_path: "a.ts" }))).toBe(null);
  const long = call("Write", { file_path: "a.ts", content: "x".repeat(200_000) });
  expect(long.argsCut).toBe(true);
  expect(JSON.stringify(long.args).length).toBeLessThan(70_000);
  expect(changedLines(long)).toBe(null);
});

test("what unfolds: a command as it is, other arguments as JSON, of a failed document tool the advice", () => {
  expect(inputText(call("ToolSearch", { query: "a" }))).toBe('{\n  "query": "a"\n}');
  expect(inputText(call("Bash", { command: "ls", description: "列出" }))).toBe("ls");
  expect(resultText(call("mcp__beatrice_docs__read_sheet", {}, '{"ok":false,"data":{"hint":"换一个文件"}}'))).toBe("换一个文件");
});

test("cards of documents say what is in them", () => {
  const sheet = { outPath: "documents/表.xlsx", sheets: [{ name: "测试数据", header: ["编号", "项目", "数量", "单价"], rows: [["T001", "笔记本", 3, 12.5], ["T002", { result: 7 }, null], ["T003"], ["T004"]] }] };
  const [excel] = deriveGeneratedFilesFromToolCalls([call("mcp__beatrice_docs__make_xlsx", sheet, '{"ok":true,"artifact":{"summary":{"kind":"sheets","value":1}}}')]);
  expect(excel!.path).toBe("documents/表.xlsx");
  expect(excel!.artifact).toEqual({
    format: "xlsx",
    title: "测试数据",
    summary: { kind: "sheets", value: 1 },
    preview: { kind: "sheet", hasHeader: true, rows: [["编号", "项目", "数量"], ["T001", "笔记本", "3"], ["T002", "7", ""], ["T003"]] },
  });
  const word = (output: string) => deriveGeneratedFilesFromToolCalls([call("mcp__beatrice_docs__make_docx", { outPath: "a.docx", markdown: "x", title: "下载测试文档" }, output)]);
  expect(word('{"ok":true,"bytes":10342,"artifact":{"title":"下载测试文档","summary":{"kind":"bytes","value":10342}}}')[0]!.artifact).toEqual({ format: "docx", title: "下载测试文档", summary: { kind: "bytes", value: 10342 } });
  expect(word('{"ok":false,"data":{"message":"x"}}')).toEqual([]);
  expect(word("no JSON")).toEqual([]);
  expect(word("")[0]!.ready).toBe(false);
  // Made and taken away again.
  const change = (path: string, type: string) => call("fileChange", { changes: [{ path, kind: { type }, diff: "" }] });
  expect(deriveGeneratedFilesFromToolCalls([change("a.ts", "add"), change("b.ts", "add"), change("a.ts", "delete")]).map((file) => file.path)).toEqual(["b.ts"]);
});

// ---------------------------------------------------------------------------
// The order of a reply
// ---------------------------------------------------------------------------

const empty = (): SoloMessage => ({ id: "a", sessionId: "s", role: "assistant", content: "", streaming: true, createdAt: 1000 });
const tool = (id: string, name: string, input: unknown): SoloToolCall => ({ ...call(name, input, ""), id });
const finish = (message: SoloMessage, id: string, at: number): SoloMessage => ({ ...message, toolCalls: message.toolCalls!.map((c) => (c.id === id ? { ...c, output: "ok", endedAt: at } : c)) });
const shape = (items: readonly (Timeline | GroupItem["children"][number])[]): unknown[] =>
  items.map((item) => (item.kind === "group" ? [groupSummary(item), shape(item.children)] : item.kind === "tools" ? item.toolCalls.map((c) => c.toolName) : item.kind === "text" ? item.text : item.kind));

function reply(): SoloMessage {
  let m = addThinking(empty(), "先想想", 1000);
  m = addTool(m, tool("1", "Write", { file_path: "a.txt", content: "x" }), 2000);
  m = finish(addTool(m, tool("2", "Read", { file_path: "a.txt" }), 3000), "2", 14_000);
  m = addText(m, "回读失败，", 15_000);
  m = addText(m, "换一种方式。", 15_100);
  m = finish(addTool(m, tool("3", "Bash", { command: "make all" }), 16_000), "3", 20_000);
  return addText(m, "\n\n都做好了。", 21_000);
}

test("work and text stand in the order they came; done, all but the answer is folded", () => {
  const running = timelineOf(reply());
  expect(shape(running)).toEqual([["已工作 14s", ["thinking", ["Write", "Read"]]], "回读失败，换一种方式。", ["已工作 6s", [["Bash"]]], "都做好了。"]);
  const done = timelineOf({ ...reply(), streaming: false, completedAt: 22_000 });
  expect(shape(done)).toEqual([["已工作 20s", [["已工作 14s", ["thinking", ["Write", "Read"]]], "回读失败，换一种方式。", ["已工作 6s", [["Bash"]]]]], "都做好了。"]);
  expect(splitAnswer(done).answer.map((item) => item.text)).toEqual(["都做好了。"]);
  // The first group keeps its name, so that it stays open when the reply ends.
  expect(((done[0] as GroupItem).children[0] as GroupItem).key).toBe((running[0] as GroupItem).key);
});

test("the last group runs until there is text after it; a result in between stays in sight", () => {
  let m = addTool(empty(), tool("1", "Bash", { command: "ls" }), 2000);
  expect((timelineOf(m)[0] as GroupItem).running).toBe(true);
  expect(groupSummary(timelineOf(m)[0] as GroupItem)).toBe("正在工作…");
  m = addText(finish(m, "1", 3000), "## 报告\n正文", 4000);
  expect((timelineOf(m)[0] as GroupItem).running).toBe(false);
  m = addText(finish(addTool(m, tool("2", "Bash", { command: "notify" }), 5000), "2", 6000), "已通知。", 7000);
  expect(timelineOf({ ...m, streaming: false }).map((item) => item.kind)).toEqual(["group", "text", "group", "text"]);
});

test("while text comes in, the work before it stays as it is", () => {
  let m = reply();
  const before = timelineOf(m);
  m = addText(m, "还有一句。", 21_100);
  const after = keepSame(before, timelineOf(m));
  expect(after.map((item, index) => item === before[index])).toEqual([true, true, true, false]);
  // A long turn is worked out anew with every word.
  let long = empty();
  for (let i = 0; i < 400; i += 1) long = addText(finish(addTool(long, tool(`c${i}`, "Bash", { command: `git log -${i} && ls src/${i}` }), 2000 + i), `c${i}`, 2000 + i), i % 5 ? "" : "继续。", 2000 + i);
  timelineOf(long);
  const start = Date.now();
  for (let i = 0; i < 20; i += 1) timelineOf(long);
  expect((Date.now() - start) / 20).toBeLessThan(10);
});

test("a message without an order shows its work first", () => {
  const old: SoloMessage = { id: "a", sessionId: "s", role: "assistant", content: "答案", createdAt: 1000, completedAt: 13_000, toolCalls: [call("Read", { file_path: "a" }), { ...call("Grep", { pattern: "x" }), id: "t2" }] };
  expect(shape(timelineOf(old))).toEqual([["已工作 12s · 读取 1 个文件 · 搜索 1 次", [["Read", "Grep"]]], "答案"]);
  expect(groupSummary(timelineOf({ ...old, completedAt: undefined })[0] as GroupItem)).toBe("工作过程 · 读取 1 个文件 · 搜索 1 次");
  expect(timelineOf({ ...old, content: "", toolCalls: [] })).toEqual([]);
  // It goes on without one.
  expect(addText({ ...old, steps: undefined }, "。").steps).toBe(undefined);
});

test("a transcript keeps the order too", () => {
  const line = (blocks: unknown[], id: string, second: number) => JSON.stringify({ type: "assistant", uuid: `u${second}`, timestamp: `2026-12-23T00:00:0${second}Z`, message: { id, content: blocks } });
  const jsonl = [
    line([{ type: "text", text: "先看看" }], "m1", 1),
    line([{ type: "tool_use", id: "x", name: "Read", input: { file_path: "a.ts" } }], "m1", 2),
    JSON.stringify({ type: "user", timestamp: "2026-12-23T00:00:05Z", message: { content: [{ type: "tool_result", tool_use_id: "x", content: "1" }] } }),
  ].join("\n");
  const [message] = parseTranscriptJsonlToSoloMessages(jsonl, "s");
  expect(message!.steps!.map((step) => step.kind)).toEqual(["text", "tool"]);
  expect(message!.toolCalls![0]!.args).toEqual({ file_path: "a.ts" });
  expect(timelineOf(message!).map((item) => item.kind)).toEqual(["text", "group"]);
});

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

test("paths are told from code", () => {
  expect(pathIn("/w/documents/测试文档-2026-12-23.docx")).toEqual({ path: "/w/documents/测试文档-2026-12-23.docx", directory: false });
  expect(pathIn("src/a.ts:12")).toEqual({ path: "src/a.ts", directory: false, line: 12 });
  expect(pathIn("notes.md:3-9")).toEqual({ path: "notes.md", directory: false, line: 3 });
  expect(pathIn("src/components/")).toEqual({ path: "src/components", directory: true });
  expect(pathIn("sandbox:/mnt/data/a.csv")!.path).toBe("/mnt/data/a.csv");
  for (const text of ["npm run build", "https://a.b/c.html", "foo()", "a: b", "", "--flag", "x => x/2", "beatrice://session/1"]) expect(pathIn(text)).toBe(null);
  expect(ambiguous(pathIn("array.map")!)).toBe(true);
  expect(ambiguous(pathIn("and/or")!)).toBe(true);
  expect(ambiguous(pathIn("src/a.ts")!)).toBe(false);
  expect([isTextFile("a.ts"), isTextFile("Makefile"), isTextFile("a.docx"), isTextFile("a.bin")]).toEqual([true, true, false, false]);
  expect([isDangerousFile("a.EXE"), isDangerousFile("b.url"), isDangerousFile("a.docx")]).toEqual([true, true, false]);
});
