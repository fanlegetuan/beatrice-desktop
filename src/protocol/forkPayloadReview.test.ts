/**
 * [INPUT] 第五批补充夹具、模拟文件选择和发送日志
 * [OUTPUT] 复核删除后上传归属及用户提问分叉的预填与首发正文
 * [POS] 仅在隔离副本的 src/protocol 下运行，复用生产会话动作
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { spokenText } from "../state/app/agentText";

const opts = { platform: "linux", width: 1280, height: 820, colorScheme: "dark" } as const;
type App = Awaited<ReturnType<typeof open>>;
function state(app: App) {
  const raw = app.texts().find(t => t.startsWith('{"userId":'));
  if (!raw) throw new Error("找不到输入框状态");
  return JSON.parse(raw);
}
async function start(app: App, autoResolve: boolean) {
  await app.waitFor("id:solo-home-view");
  await app.host.send("reset", { autoResolve });
  await app.waitFor("id:solo-home-view");
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => state(app).activeSessionId === "sess-existing-alpha");
}
test("上传中删除原会话，迟到结果丢弃，新会话保持干净", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", opts);
  await start(app, false);
  await app.host.send("pick-files", { files: [{ name: "first.txt" }, { name: "second.txt" }] });
  // Background sendFile attaches both immediately and starts both uploads in parallel.
  await app.waitUntil(() => state(app).pendingUploads.length === 2 && state(app).pickerStatus === "done");
  await app.host.send("delete-session", { sessionId: "sess-existing-alpha" });
  await app.waitUntil(() => state(app).activeSessionId !== "sess-existing-alpha");
  await app.host.send("release-next-upload");
  await app.host.send("release-next-upload");
  await app.waitUntil(() => state(app).pendingUploads.length === 0);
  expect(state(app).composerAttachments).toEqual([]);
  expect(state(app).uploadLog.length).toBe(2);
});

async function forkAndResend(app: App, message: string, addFile: boolean) {
  await start(app, true);
  if (addFile) {
    await app.host.send("pick-files", { files: [{ name: "source-only.txt", text: "A" }] });
    await app.waitUntil(() => state(app).pickerStatus === "done");
    expect(state(app).composerAttachments.length).toBe(1);
  }
  await app.type("id:solo-composer-input", message);
  await app.waitUntil(() => state(app).composerDraft === message);
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => state(app).querySendLog.length === 1 && !state(app).isStreaming);
  const before = state(app);
  const original = before.querySendLog[0].content;
  expect(original).toContain(message);
  if (addFile) expect(original).toContain("source-only.txt");
  const sent = before.activeMessages.filter((m: any) => m.role === "user").at(-1);
  expect(sent.content).toContain(message);
  await app.host.send("fork-at", { sessionId: before.activeSessionId, messageId: sent.id });
  await app.waitUntil(() => state(app).activeSessionId.startsWith("sess-fork-") && state(app).composerFocused);
  const fork = state(app);
  expect(fork.composerAttachments).toEqual([]);
  expect(fork.composerDraft).toContain(message);
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => state(app).querySendLog.length === 2 && !state(app).isStreaming);
  const resent = spokenText(state(app).querySendLog[1].content);
  expect({ prefill: fork.composerDraft, resent }).toEqual({ prefill: message, resent: message });
}

test("正对照：保留用户手写的同格式文本", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", opts);
  await forkAndResend(app, "[附件: uploads/1700000000000-manual.txt (1 B)]\n\n这是我手写的示例", false);
});

test("已发文件的提问分叉，输入框与分支首发只保留正文", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", opts);
  await forkAndResend(app, "只保留这句提问", true);
});
