/**
 * [INPUT] 第七批搜索、员工夹具与新增的双 Git 工作区夹具
 * [OUTPUT] 检查改键冲突、折叠侧栏、员工切换和提交说明隔离
 * [POS] 在临时副本的 src/protocol 内运行，所有数据均为合成数据
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
const opts = { platform: "linux", width: 1280, height: 820, colorScheme: "dark" } as const;
type App = Awaited<ReturnType<typeof open>>;
const readRebind = (app: App): boolean =>
  (state(app) as { lastRebindResult?: { ok: boolean } | null }).lastRebindResult?.ok === true;

function state(app: App) {
  const raw = app.texts().find(t => /^\{"(appMode|selectedEmployeeId|activeWorkspaceId)":/.test(t));
  if (!raw) throw new Error("缺少夹具状态");
  return JSON.parse(raw);
}

test("折叠侧栏后，Ctrl+K 能再次打开搜索并立即输入", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", opts);
  await app.waitFor("id:solo-search-shortcut-badge");
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:sidebar-inline-search", { state: "gone" });
  await app.keyboard.press("ctrl+k");
  await app.waitUntil(() => state(app).focused);
  await app.keyboard.press("x");
  await app.waitUntil(() => state(app).query === "x");
  expect(state(app).commandPaletteOpen).toBe(false);
});

test("Linux 默认折叠侧栏使用 Mod+B 时，侧栏搜索拒绝显式 Ctrl+B", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", opts);
  await app.waitFor("id:solo-search-shortcut-badge");
  expect(state(app).toggleSidebarCombo).toBe("Mod+B");
  await app.host.send("set-settings-open", true);
  await app.waitFor("id:settings-keybinding-recorder");
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Ctrl+B" });
  const rejected = !readRebind(app);
  await app.host.send("set-settings-open", false);
  await app.waitUntil(() => !state(app).settingsOpen);
  const after = state(app);
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => state(app).leftSidebarCollapsed || state(app).focused);
  expect({ accepted: !rejected, search: after.searchCombo,
    collapsed: state(app).leftSidebarCollapsed, focused: state(app).focused })
    .toEqual({ accepted: false, search: "Mod+K", collapsed: true, focused: false });
});

test("从员工 A 的工位回到列表，用菜单编辑 B，再打开 A", async () => {
  await using app = await open("./fixtures/diff005EmployeeDetailsHarness.tsx", opts);
  await app.waitFor("id:team-emp-avatar-emp-alpha");
  await app.press("id:team-emp-avatar-emp-alpha");
  await app.waitFor("id:team-emp-sec-workspace");
  await app.press("id:team-emp-sec-workspace");
  await app.waitFor("id:team-emp-workspace-section");
  expect(state(app).selectedEmployeeId).toBe("emp-alpha");
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-menu-emp-beta");
  await app.press("id:team-emp-menu-emp-beta");
  await app.waitFor("id:team-emp-menu-manage-emp-beta");
  await app.press("id:team-emp-menu-manage-emp-beta");
  await app.waitFor("id:team-emp-view-general");
  expect(state(app).selectedEmployeeId).toBe("emp-beta");
  expect(app.texts()).toContain("Codex · gpt-5.4");
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-name-emp-alpha");
  await app.press("id:team-emp-name-emp-alpha");
  await app.waitUntil(() => state(app).selectedEmployeeId === "emp-alpha");
  expect(app.texts()).toContain("Claude Code · claude-sonnet-4-6");
});

test("Git A 写入提交说明，切到 Git B 再打开时不显示 A 的草稿", async () => {
  await using app = await open("./fixtures/reviewTwoGitHarness.tsx", opts);
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => state(app).reviewBranch === "feat/alpha-only");
  await app.waitFor("id:rsb-diff-commit-trigger");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "only-for-project-A");
  expect(app.value("id:rsb-diff-commit-msg")).toBe("only-for-project-A");
  await app.press("id:solo-ws-ws-git-b");
  await app.waitUntil(() => state(app).reviewBranch === "feat/beta-only" &&
    state(app).gitStatusPaths.includes("beta-only.ts"));
  expect(state(app).activeWorkspaceId).toBe("ws-git-b");
  expect(app.shows("id:rsb-diff-commit-box")).toBe(false);
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  expect({ workspace: state(app).activeWorkspaceId, message: app.value("id:rsb-diff-commit-msg") })
    .toEqual({ workspace: "ws-git-b", message: "" });
});

// 两个场景中，测试夹具在本地拦截所有请求。只断言发给模拟传输层的参数。
async function checkWriteTarget(app: App, changeWorkspace: boolean) {
  await app.waitFor("id:solo-ws-ws-git-a");
  await app.press("id:solo-ws-ws-git-a");
  await app.waitUntil(() => state(app).reviewBranch === "feat/alpha-only");
  await app.waitFor("id:rsb-diff-commit-trigger");
  await app.press("id:rsb-diff-commit-trigger");
  await app.waitFor("id:rsb-diff-commit-msg");
  await app.type("id:rsb-diff-commit-msg", "test-A");
  await app.host.send("hold", "ws-git-a:git_exec");
  await app.press("id:rsb-diff-commit-push-btn");
  await app.waitUntil(() => state(app).pendingCount >= 1 && state(app).writeRequests.length === 1);
  expect(state(app).writeRequests[0]).toEqual({ ws: "ws-git-a", op: "commit", ref: "" });
  if (changeWorkspace) {
    await app.press("id:solo-ws-ws-git-b");
    await app.waitUntil(() => state(app).reviewBranch === "feat/beta-only" &&
      state(app).gitStatusPaths.includes("beta-only.ts"));
    expect(state(app).activeWorkspaceId).toBe("ws-git-b");
  }
  await app.host.send("release", "ws-git-a:git_exec");
  await app.waitUntil(() => state(app).pendingCount === 0);
  await app.wait(300);
  const writes = state(app).writeRequests;
  const target = { ws: "ws-git-a", op: "push", ref: "refs/heads/feat/alpha-only:refs/heads/feat/alpha-only" };
  if (!changeWorkspace) expect(writes.slice(1)).toEqual([target]);
  // 切换后中止后续操作也符合隔离要求，禁止改向当前项目。
  if (changeWorkspace && writes.length > 1) expect(writes.slice(1)).toEqual([target]);
}

test("模拟正对照：留在 A，提交和后续推送都指向 A", async () => {
  await using app = await open("./fixtures/reviewTwoGitHarness.tsx", opts);
  await checkWriteTarget(app, false);
});

test("模拟提交 A 等待中切换到 B，后续推送不能改向 B", async () => {
  await using app = await open("./fixtures/reviewTwoGitHarness.tsx", opts);
  await checkWriteTarget(app, true);
});
