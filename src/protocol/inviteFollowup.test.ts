/**
 * [INPUT] 第四批现有 UI 夹具与本地模拟 HTTP 响应
 * [OUTPUT] 验证邀请目标、生成反馈和撤销后的常规页
 * [POS] 独立复核用例。仅在隔离副本中运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import {
  credentials, connectionMode, spaces, activeSpaceId,
  settingsOpen, settingsSpaceId, resetAccountScopedStores, bumpAuthEpoch,
} from "../state/app/coreSignals";
import { generateActiveSpaceInviteLink } from "../state/app/teamShellActions";


test("有效目标和失效目标分别验证生成请求", async () => {
  const savedFetch = globalThis.fetch;
  const posts: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(String(input));
    return new Response(JSON.stringify({ id: "test", url: "https://example.invalid/link" }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set({
      controlPlaneUrl: "https://cp.test", nodeId: "node-1", nodeUrl: "https://node.test",
      nodeAccessToken: "fake", nodeExpiresAt: Date.now() + 3600000,
      userId: "u", username: "u", displayName: "U",
    });
    spaces.set([{ id: "space-b", name: "B", slug: "beta", issue_prefix: "BET", role: "owner", pinned: false }]);
    activeSpaceId.set("space-b");
    settingsOpen.set(true);
    settingsSpaceId.set("space-b");
    const valid = await generateActiveSpaceInviteLink("member", 168, "space-b", {
      expectedSpaceContext: "settings",
    });
    expect(posts).toEqual(["https://cp.test/team/v1/spaces/space-b/share-links"]);
    expect(valid).toBe("https://example.invalid/link");
    posts.length = 0;
    const url = await generateActiveSpaceInviteLink("member", 168, "space-a", {
      expectedSpaceContext: "settings",
    }).catch(() => "");
    expect(posts).toEqual([]);
    expect(url).toBe("");

  } finally {
    globalThis.fetch = savedFetch;
    bumpAuthEpoch();
    resetAccountScopedStores();
    settingsOpen.set(false);
    credentials.set(null);
  }
});

for (const scenario of ["生成后文案", "撤销后常规页"]) {
  test(scenario, async () => {
    await using app = await open("./fixtures/accountSpaceIsolationHarness.tsx", {
      width: 1440, height: 900, colorScheme: "dark",
    });
    await app.waitFor("id:solo-workspace");
    await app.host.send("configure", { mode: "profile-ui-switch" });
    await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
    await app.waitFor("id:team-members-subtab-links");
    await app.press("id:team-members-subtab-links");
    await app.waitFor("id:team-share-link-generate-btn");
    await app.press("id:team-share-link-generate-btn");
    await app.waitFor("id:team-share-link-submit");
    await app.press("id:team-share-link-submit");
    const revoke = "id:team-share-link-revoke-link-space-a";
    await app.waitFor(revoke);
    if (scenario === "生成后文案") {
      await app.host.send("settle", {});
      await app.waitUntil(() => app.texts().includes("ack:1"), {timeout: 2000});
      expect(app.texts().filter(t => t.includes("已复制空间邀请链接"))).toEqual([]);
      return;
    }
    await app.press(revoke);
    await app.waitUntil(() => !app.shows(revoke), {timeout: 2000});
    await app.press("id:settings-team-tab-general");
    await app.waitFor("id:team-settings-general");
    await app.host.send("settle", {});
    await app.waitUntil(() => app.texts().includes("ack:1"), {timeout: 2000});
    const cached = app.texts().find(t => t.startsWith("invite:"));
    expect(cached).toBe("invite:empty");
  });
}
