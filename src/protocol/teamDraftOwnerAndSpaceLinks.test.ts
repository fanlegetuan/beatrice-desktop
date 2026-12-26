/**
 * [INPUT] batch4ReviewHarness 的模拟响应与登录代次切换
 * [OUTPUT] 复核跨账号编辑草稿和空间邀请数据
 * [POS] 项目外复核用例，仅在隔离测试副本中运行
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

{
  test("Draft owner", async () => {
    await using app = await open("./fixtures/batch4ReviewHarness.tsx", { width: 1440, height: 900 });
    await app.host.send("configure", { mode: "profile-ui-switch" });
    await app.press("id:open-settings-btn");
    await app.press("id:settings-tab-general");
    await app.press("id:settings-profile-edit-btn");
    const input = "id:settings-profile-edit-name-input";
    const save = "id:settings-profile-edit-save-btn";
    await app.waitFor(input);
    await app.clear(input);
    await app.type(input, "DraftOnlyA");
    await app.press(save);
    await app.waitUntil(() => app.texts().includes("patch:user-a:DraftOnlyA"), { timeout: 2000 });
    await app.host.send("switchToAccountB", {});
    await app.host.send("releaseProfileSaveA", { ok: true, displayName: "DraftOnlyA" });
    await app.waitUntil(() => app.texts().includes("ack:1"), { timeout: 2000 });

    // --- B 不输入字符。若旧面板仍可用，验证它不会发送 A 的草稿。 ---
    if (app.shows(save)) await app.press(save);
    await app.host.send("settle", {});
    await app.waitUntil(() => app.texts().includes("ack:2"), { timeout: 2000 });
    const body = app.texts().find(t => t.startsWith("patch:user-b:")) ?? "no B patch";
    expect(app.texts().some(t => t.startsWith("patch:unknown:"))).toBe(false);
    expect(body).not.toBe("patch:user-b:DraftOnlyA");
  });
}

for (const route of ["active", "direct"]) {
  for (const scenario of ["generate", "cached", "return"]) {
    test("Space links / " + route + " / " + scenario, async () => {
      await using app = await open("./fixtures/batch4ReviewHarness.tsx", { width: 1440, height: 900 });
      await app.host.send("configure", { mode: "profile-ui-switch" });
      await app.host.send("scenario", { scenario });
      await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
      await app.waitFor("id:team-members-subtab-links");
      await app.press("id:team-members-subtab-links");
      if (scenario === "generate") {
        await app.press("id:team-share-link-generate-btn");
        await app.press("id:team-share-link-submit");
      }
      if (scenario === "cached") await app.waitFor("id:team-share-link-revoke-A-old");
      await app.waitUntil(() => app.texts().includes("hit:" + scenario), { timeout: 2000 });
      if (scenario === "generate" && app.shows("id:team-share-link-cancel") && !app.accessibility("id:team-share-link-cancel")?.disabled) {
        await app.press("id:team-share-link-cancel");
      }
      if (scenario !== "generate" && app.shows("id:settings-close-btn")) {
        await app.press("id:settings-close-btn");
      }
      if (route === "active") await app.host.send("switchSpace", { id: "space-b" });
      await app.host.send("openSpace", { spaceId: "space-b", tab: scenario === "generate" ? "general" : "members" });
      await app.waitUntil(() => app.texts().includes("Team Beta"), { timeout: 2000 });

      if (scenario === "cached") {
        await app.press("id:team-members-subtab-links");
        await app.waitUntil(() => app.texts().includes("hit:waiting-b"), { timeout: 2000 });
        const stale = app.shows("id:team-share-link-revoke-A-old");
        await app.host.send("releaseLink", {});
        await app.waitFor("id:team-share-link-revoke-B");
        expect(stale).toBe(false);
        return;
      }
      if (scenario === "return") {
        await app.press("id:settings-close-btn");
        if (route === "active") await app.host.send("switchSpace", { id: "space-a" });
        await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
        await app.press("id:team-members-subtab-links");
        await app.waitFor("id:team-share-link-revoke-A-new");
      }
      await app.host.send("releaseLink", {});
      await app.waitUntil(() => app.texts().includes("ack:1"), { timeout: 2000 });
      if (scenario === "generate") {
        const shared = app.texts().find(t => t.startsWith("invite:"));
        const visible = app.texts().includes("https://example.invalid/A-created");
        expect([shared, visible].join("/")).toBe("invite:clean/false");
      } else {
        const oldVisible = app.shows("id:team-share-link-revoke-A-old");
        const newVisible = app.shows("id:team-share-link-revoke-A-new");
        expect([oldVisible, newVisible].join("/")).toBe("false/true");
      }
    });
  }
}
