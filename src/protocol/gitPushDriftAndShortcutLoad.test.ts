/**
 * [INPUT]: 现有双 Git 夹具和生产快捷键配置函数
 * [OUTPUT]: 校验未同步分支时的推送，以及合法改键经加载后的值
 * [POS]: 仅放入隔离副本 src/protocol，夹具在内存中拦截 RPC
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { resetAllShortcutOverrides, sanitizeShortcutOverrides, setShortcutOverrideAction, shortcutOverrides } from "../state/settingsP1Store";

type App = Awaited<ReturnType<typeof open>>;
function state(app: App) {
  const raw = app.texts().find(t => t.startsWith('{"userId":'));
  if (!raw) throw new Error("未找到模拟状态");
  return JSON.parse(raw) as {
    reviewBranch: string; pendingCount: number;
    lastOp: { seq: number; status: string; committed: boolean; pushed: boolean } | null;
    writeRequests: Array<{ws: string; op: string; ref: string}>;
  };
}
for (const change of ["unchanged", "external", "detached", "synced"]) {
  test("分支复核 " + change, async () => {
    await using app = await open("./fixtures/batch7SupplementalGitHarness.tsx",
      { platform: "linux", width: 1280, height: 820, colorScheme: "dark" });
    await app.waitFor("id:solo-ws-ws-git-a");
    await app.press("id:solo-ws-ws-git-a");
    await app.waitUntil(() => state(app).reviewBranch === "feat/alpha-only");
    await app.press("id:rsb-diff-commit-trigger");
    await app.waitFor("id:rsb-diff-commit-msg");
    await app.type("id:rsb-diff-commit-msg", "review-test");
    const tag = "ws-git-a:git_exec";
    await app.host.send("hold", tag);
    await app.press("id:rsb-diff-commit-push-btn");
    await app.waitUntil(() => state(app).pendingCount === 1 && state(app).writeRequests.some(r => r.op === "commit"));
    const seq = state(app).lastOp!.seq;
    const branch = change === "detached" ? "" : "feat/alpha-rebased";
    if (change !== "unchanged") {
      await app.host.send("set-branch", { ws: "ws-git-a", branch, liveAlso: change === "synced" });
    }
    if (change === "synced") await app.waitUntil(() => state(app).reviewBranch === branch);
    expect(state(app).reviewBranch).toBe(change === "synced" ? branch : "feat/alpha-only");
    await app.host.send("release", tag);
    await app.waitUntil(() => {
      const op = state(app).lastOp;
      return op?.seq === seq && op.status !== "in-flight";
    });
    const s = state(app);
    const pushes = s.writeRequests.filter(r => r.op === "push").map(({ws, ref}) => ({ws, ref}));
    const expected = change === "unchanged" ? [{ws:"ws-git-a",ref:"refs/heads/feat/alpha-only:refs/heads/feat/alpha-only"}] : [];
    if (JSON.stringify(pushes) !== JSON.stringify(expected))
      throw new Error(JSON.stringify({change, after:s.reviewBranch, op:s.lastOp, requests:s.writeRequests}));
    expect(s.lastOp?.committed).toBe(true);
    expect(s.lastOp?.pushed).toBe(change === "unchanged");
  });
}

for (const os of ["linux", "windows", "macos"]) {
  for (const mode of ["control", "chain", "swap"]) {
    test(os + " 改键重载 " + mode, () => {
      resetAllShortcutOverrides();
      try {
        const palette = "command-palette";
        const search = "solo-sidebar-search";
        const bind = (id:string, key:string|null) => expect(setShortcutOverrideAction(id,key,os)).toEqual({ok:true});
        if (mode === "control") {
          bind(palette, null);
          bind(search, "Mod+K");
        } else {
          bind(search, "Mod+Shift+9");
          bind(palette, "Mod+/");
          if (mode === "swap") bind(search, "Mod+K");
        }
        const before = JSON.parse(JSON.stringify(shortcutOverrides()));
        const after = sanitizeShortcutOverrides(before, os);
        expect(after).toEqual(before);
      } finally { resetAllShortcutOverrides(); }
    });
  }
}
