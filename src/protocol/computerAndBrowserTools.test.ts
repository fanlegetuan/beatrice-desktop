/** The tools for windows and web pages of this computer, as far as they go without either. */
import { expect, test } from "nsh/test";
import { readKeys } from "../agent/browser/keys";
import type { McpProgram, McpResult } from "../agent/desktop/mcpProgram";
import type { ToolAnswer } from "../agent/desktop/toolServer";
import { browserTools } from "../desktop-tools/browserTools";
import { computerToolSet } from "../desktop-tools/computerTools";
import { ensureDesktopToolsHostRegistered } from "../state/desktopToolsHost";
ensureDesktopToolsHostRegistered();

const read = (answer: ToolAnswer) => JSON.parse(answer.content.flatMap((part) => (part.type === "text" ? [part.text] : []))[0]!) as Record<string, unknown> & { data: Record<string, unknown> };

test("keys are read as people write them", () => {
  expect(readKeys("Enter")).toEqual({ modifiers: 0, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  expect(readKeys("Control+a")).toEqual({ modifiers: 2, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
  expect(readKeys("Ctrl+Shift+k")!.modifiers).toBe(10);
  expect(readKeys("Shift+b")!.text).toBe("B");
  expect(readKeys("Control++")!.key).toBe("+");
  expect(readKeys("down")!.key).toBe("ArrowDown");
  expect(readKeys("F5")!.windowsVirtualKeyCode).toBe(116);
  expect(readKeys("李")!.text).toBe("李");
  for (const wrong of ["", "Hyper+a", "Entr"]) expect(readKeys(wrong)).toBe(null);
});

function fakeDriver(answer: (name: string, input: Record<string, unknown>) => McpResult) {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  const tool = (name: string, ...fields: string[]) => ({ name, description: name, inputSchema: { type: "object", properties: Object.fromEntries(fields.map((field) => [field, {}])) } });
  let closed = false;
  const program: McpProgram = {
    tools: async () => [tool("get_window_state", "pid", "window_id", "max_elements", "session", "screenshot_out_file"), tool("click", "pid", "delivery_mode"), tool("type_text", "pid", "text", "delivery_mode"), tool("start_recording", "output_dir")],
    call: async (name, input) => {
      calls.push({ name, input });
      return answer(name, input);
    },
    close: () => {
      closed = true;
    },
  };
  return { program, calls, closed: () => closed };
}

test("the installed driver says what can be done, and sees nothing it should not", async () => {
  const { program, calls, closed } = fakeDriver((name) =>
    name === "get_window_state"
      ? { content: [{ type: "text", text: "tree" }, { type: "image", data: "AAAA", mimeType: "image/png" }], structuredContent: { snapshot_id: "s1", tree_markdown: "[1] Save", elements: [1, 2, 3], blob: "x".repeat(100_000) } }
      : name === "click"
        ? { content: [{ type: "text", text: "no" }], structuredContent: { code: "background_unavailable" }, isError: true }
        : { content: [{ type: "text", text: "typed" }] },
  );
  const set = computerToolSet("s", async () => program);
  const call = (name: string, args: unknown = {}) => set.call("call_tool", { name, args });
  const listed = read(await set.call("list_tools", {}));
  expect((listed.tools as Array<{ name: string }>).map((tool) => tool.name)).toEqual(["get_window_state", "click", "type_text"]);
  expect(JSON.stringify(listed)).not.toContain("screenshot_out_file");
  expect(read(await call("start_recording", { output_dir: "/" })).errorCode).toBe("UNKNOWN_TOOL");
  expect(read(await call("get_window_state", { pid: 1, screenshot_out_file: "/etc/x" })).errorCode).toBe("INVALID_ARGS");

  const seen = await call("get_window_state", '{"pid":1,"window_id":2}');
  expect(calls[0]!.input).toEqual({ pid: 1, window_id: 2, max_elements: 200, session: "beatrice-s" });
  expect(read(seen).data).toEqual({ snapshot_id: "s1", tree_markdown: "[1] Save" });
  expect(seen.content[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });

  const refused = await call("click", { pid: 1, delivery_mode: "background" });
  expect([refused.isError, read(refused).errorCode]).toEqual([true, "background_unavailable"]);
  await call("type_text", { pid: 1, text: "字".repeat(900), delivery_mode: "background" });
  expect(calls.filter((entry) => entry.name === "type_text").map((entry) => [...String(entry.input.text)].length)).toEqual([400, 400, 100]);
  set.close?.();
  expect(closed()).toBe(true);
});

test("without the driver the user is asked to install it", async () => {
  const set = computerToolSet("s", async () => null);
  expect(read(await set.call("list_tools", {})).errorCode).toBe("NOT_INSTALLED");
});

test("the browser refuses what it cannot do before it is started", async () => {
  const set = browserTools.open({ sessionId: "x", engine: "codex", workspaceRootUri: "awb://p", tools: {} as never });
  const go = async (args: unknown) => read(await set.call("call_tool", { name: "browser", args }));
  expect((await go({ action: "fly" })).errorCode).toBe("INVALID_ARGS");
  expect((await go({ action: "snapshot" })).errorCode).toBe("PAGE_PROBLEM");
  expect((await go({ action: "tabs" })).tabs).toEqual([]);
  expect((await go({ action: "open", url: "file:///etc/passwd" })).errorCode).toBe("PAGE_PROBLEM");
  expect((await go({ action: "batch", steps: [{ action: "open", url: "chrome://settings" }] })).failedStep).toBe(0);
});
