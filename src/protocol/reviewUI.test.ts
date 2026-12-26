/**
 * [INPUT] fixtures/reviewEntry.tsx 的模拟网络和界面
 * [OUTPUT] 识别跨空间、失效空间、跨账号的错误回写
 * [POS] 项目外独立验收探针。仅用于隔离测试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { test, expect, open } from "nsh/test";

for (const scenario of ["race", "gone", "profile"]) {
  test("UI " + scenario, async () => {
    await using app = await open("./fixtures/reviewEntry.tsx", { width: 1440, height: 900 });
    await app.waitFor("id:solo-workspace");
    await app.host.send("setup", { scenario });
    const read = async () => {
      await app.host.send("sample", {});
      const sample = app.texts().find(t => t.startsWith("probe/"));
      if (!sample) throw new Error("未读到界面状态");
      return JSON.parse(sample.slice(6));
    };

    if (scenario === "profile") {
      await app.press("id:open-settings-btn");
      await app.press("id:settings-tab-general");
      await app.press("id:settings-profile-edit-btn");
      await app.waitFor("id:settings-profile-edit-popover");
      await app.clear("id:settings-profile-edit-name-input");
      await app.type("id:settings-profile-edit-name-input", "A-saved");
      await app.press("id:settings-profile-edit-save-btn");
      const state = await read();
      expect([state.hit, state.user, state.display, state.profile].join("/")).toBe("true/B/B/B");
      return;
    }

    await app.host.send("openMembers", { spaceId: "space-a" });
    if (scenario === "gone") {
      const state = await read();
      const nav = app.shows("id:settings-team-space-nav");
      expect([state.hit, state.context, state.scope, nav].join("/")).toBe("true//app/false");
      return;
    }

    await app.press("id:settings-close-btn");
    await app.host.send("openMembers", { spaceId: "space-b" });
    const before = await read();
    expect([before.context, before.detail, before.member].join("/")).toBe("space-b/space-b/only-b");
    await app.host.send("finishA", {});
    const after = await read();
    const staleVisible = app.texts().includes("only-a");
    expect([after.context, after.detail, after.member, staleVisible].join("/"))
      .toBe("space-b/space-b/only-b/false");
  });
}
