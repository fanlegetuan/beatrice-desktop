/**
 * [INPUT] 隔离夹具 reviewDraftHarness、生产会话动作和模拟网络
 * [OUTPUT] 验证同工作区上传、跨工作区延迟上传及分叉隔离
 * [POS] 第五批复核补充测试。放在临时副本的 src/protocol/ 下。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
function state(app: App) {
  const s = app.texts().find(t => t.startsWith('{"appMode":'));
  if (!s) throw new Error("找不到草稿状态");
  return JSON.parse(s);
}

async function start(app: App) {
  await app.host.send("reset", { withExistingAlphaSession: true });
  await app.waitFor("id:solo-home-view");
  await app.waitUntil(() => state(app).activeWorkspaceId === "ws-alpha" && state(app).activeSessionEphemeral);
}
async function pick(app: App) {
  await app.host.send("review-pick");
  await app.waitUntil(() => state(app).review !== "ready");
  expect(state(app).review).toBe("waiting-alpha-project");
}
async function finish(app: App) {
  await app.host.send("review-finish");
  await app.waitUntil(() => state(app).review === "done");
}
const opts = { platform: "linux", width: 1280, height: 820, colorScheme: "dark" } as const;
test("正对照：留在 Alpha，选取文件后可见该附件", async () => {
  await using app = await open("./fixtures/reviewDraftHarness.tsx", opts);
  await start(app);
  await pick(app);
  await finish(app);
  expect(state(app).composerAttachments.map((a: any) => a.name)).toEqual(["alpha-only.txt"]);
});

test("Alpha 上传中切至 Beta，Beta 首发内容不得引用 Alpha 附件", async () => {
  await using app = await open("./fixtures/reviewDraftHarness.tsx", opts);
  await start(app);
  await pick(app);
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-select-ws-beta");
  await app.press("id:folder-picker-select-ws-beta");
  await app.waitUntil(() => state(app).activeWorkspaceId === "ws-beta");
  expect(state(app).composerAttachments).toEqual([]);
  await finish(app);
  const files = state(app).composerAttachments.map((a: any) => a.name);
  await app.type("id:solo-composer-input", "只发给乙");
  await app.waitUntil(() => state(app).composerDraft === "只发给乙");
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => state(app).querySendLog.length === 1 && !state(app).isStreaming);
  expect(state(app).sessionCreateLog[0].workspace).toBe("beta-project");
  const content = state(app).querySendLog[0].content;
  expect(content).toContain("只发给乙");
  expect({ files, includesAlpha: content.includes("alpha-only.txt") }).toEqual({ files: [], includesAlpha: false });
});

test("从助手回复分叉，原会话未发的附件和文本留在原处", async () => {
  await using app = await open("./fixtures/reviewDraftHarness.tsx", opts);
  await start(app);
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => state(app).activeSessionId === "sess-existing-alpha");
  await app.type("id:solo-composer-input", "仅原会话可见");
  await app.host.send("add-attachment", {attachment: {
    id: "origin", name: "origin.txt", remotePath: "uploads/origin.txt", size: 1, mimeType: "text/plain",
  }});
  await app.waitUntil(() => state(app).composerDraft === "仅原会话可见" && state(app).composerAttachments.length === 1);
  await app.host.send("review-fork");
  await app.waitUntil(() => state(app).activeSessionId.startsWith("sess-fork-"));
  const fork = state(app);
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => state(app).activeSessionId === "sess-existing-alpha");
  const original = state(app);
  const summary = (s: any) => [s.composerDraft, s.composerAttachments.map((a: any) => a.name)];
  expect([summary(fork), summary(original)]).toEqual([["", []], ["仅原会话可见", ["origin.txt"]]]);
});
