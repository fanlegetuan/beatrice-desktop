/** The record of a run: its steps in words, what is shown of them, the line of time, and why it failed. */
import { expect, test } from "nsh/test";
import { setAppLocale } from "../i18n";
import { entryText, failureOfRun, runLog, shownEntries, teamToolName, teamToolResult, timeline } from "../features/team/runLog";
import type { TeamRunMessageEntry } from "../transport/teamP2/issuesInboxApi";

const start = Date.parse("2026-12-24T02:00:00Z");
const message = (seq: number, type: string, more: Partial<TeamRunMessageEntry> = {}): TeamRunMessageEntry => ({ run_id: "r", seq, type, tool: null, call_id: null, content: null, input: null, output: null, created_at: new Date(start + seq * 1_000).toISOString(), ...more });

test("tools of the team space are told in words, with what they were about and what came of it", () => {
  setAppLocale("zh-CN");
  expect([teamToolName("issue_status"), teamToolName("issue_comment_add"), teamToolName("strange")]).toEqual(["修改任务状态", "添加任务、评论", "strange"]);
  expect(teamToolResult('{"ok":true,"data":{"identifier":"AB-7","title":"登录"}}')).toBe("完成 · AB-7");
  expect(teamToolResult('[{"type":"text","text":"{\\"issues\\":[{},{}]}"}]')).toBe("返回 2 条");
  expect(teamToolResult('{"ok":false,"error":"没有权限"}')).toBe("失败：没有权限");
  const [entry] = runLog([message(1, "tool_use", { call_id: "c", tool: "mcp__beatrice_team__call_tool", input: { name: "issue_status", args: { issue_id: "AB-7", status: "done" } } }), message(2, "tool_result", { call_id: "c", output: '{"ok":true}', output_truncated: true })], {}, start);
  expect([entry!.tool!.name.endsWith("__修改任务状态 AB-7"), entry!.tool!.output, entry!.tool!.truncated, entry!.tool!.done]).toEqual([true, "完成", true, true]);
  expect(entry!.tool!.raw.includes('"status": "done"')).toBe(true);
});

test("nothing is said twice: the error stands above, the result comes at the end unless it was said", () => {
  const messages = [message(1, "text", { content: "开始" }), message(2, "error", { content: "断开了" }), message(3, "error", { content: "断开了" }), message(4, "error", { content: "没有额度" }), message(5, "text", { content: "没有额度" })];
  const log = runLog(messages, { error: "没有额度", result_output: "交付如下", completed_at: "2026-12-24T02:00:10Z" }, start);
  expect(log.map((entry) => [entry.number, entry.kind, entry.text])).toEqual([[1, "text", "开始"], [2, "error", "断开了"], [3, "text", "交付如下"]]);
  expect(log.map((entry) => entry.tookMs)).toEqual([1_000, 8_000, 0]);
  expect(runLog(messages, { result_output: "开始" }, start).filter((entry) => entry.text === "开始")).toHaveLength(1);
});

test("a search looks at what went in and came out; the kinds and the order are kept beside it", () => {
  const log = runLog([message(1, "thinking", { content: "先看" }), message(2, "tool_use", { call_id: "c", tool: "Bash", input: { command: "npm test" } }), message(3, "tool_result", { call_id: "c", output: "3 FAILED" }), message(4, "text", { content: "改好了" })], {}, start + 5_000);
  const numbers = (kinds: Parameters<typeof shownEntries>[1]["kinds"], query = "", newestFirst = false) => shownEntries(log, { kinds, query, newestFirst }).map((entry) => entry.number);
  expect([numbers([]), numbers([], "", true), numbers(["tool", "text"]), numbers([], " failed"), numbers(["text"], "npm")]).toEqual([[1, 2, 3], [3, 2, 1], [2, 3], [2], []]);
  expect(entryText(log[1]!).startsWith("Bash\n")).toBe(true);
});

test("on the line of time the gravest of the steps that share a part gives it its kind", () => {
  const log = runLog(Array.from({ length: 6 }, (_, at) => message(at + 1, at === 3 ? "error" : "thinking", { content: `${at}` })), {}, start + 600_000);
  expect(timeline(log).map((part) => part.weight)).toEqual([1, 1, 1, 1, 1, 120]);
  expect(timeline(log, 3).map((part) => [part.number, part.kind])).toEqual([[1, "thinking"], [4, "error"], [5, "thinking"]]);
});

test("a failure says what is wrong and whether trying again is of any use", () => {
  setAppLocale("zh-CN");
  const quota = failureOfRun("agent_error.provider_quota_limit", "HTTP 402 request_id: req-12345678", "u");
  expect([quota.label, quota.cause, quota.code, quota.needsSettings, quota.requestId]).toEqual(["模型额度不足", "模型网关余额不足（402）", "provider_quota_limit", true, "req-12345678"]);
  const strange = failureOfRun("something_new", "", "u");
  expect([strange.label, strange.hint, strange.cause, strange.needsSettings]).toEqual(["something_new", "", "", false]);
  const mine = failureOfRun("quota.window_exhausted", "x [quota.window_exhausted resets_at=2026-01-02T03:04:00 payer=u]", "u");
  expect([mine.label.startsWith("你的"), mine.label.includes("1/2 03:04")]).toEqual([true, true]);
  expect(failureOfRun("quota.window_exhausted", null, "u").label.includes("稍后恢复")).toBe(true);
});
