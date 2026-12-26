/**
 * [INPUT]: Solo AutomationsView, PluginsSkillsView, AddPackageDialog, fetchPackageArchiveFromUrl, and installPackageFromUrlAction.
 * [OUTPUT]: Wire contract & interactive UI parity tests covering Reference Pack Batch 4 (#01–#09).
 * [POS]: Protocol verification suite in `src/protocol/`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { buildManualSkillMd, installPackageFromUrlAction } from "../state/p2NodeStore";
import { fetchPackageArchiveFromUrl } from "../transport/teamP2/orgSpaceApi";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example.com",
  nodeUrl: "https://node.example.com",
  nodeId: "node-1",
  userId: "usr-b4",
  username: "alice",
  displayName: "Alice",
  nodeAccessToken: "tok-b4",
  nodeExpiresAt: Date.now() + 3_600_000,
};

test("Batch 4 contract: POST /team/v1/skills/fetch-url sends exact payload for plugin vs skill and handles conflict overwrite", async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const origFetch = globalThis.fetch;
  let pluginConflictOnce = true;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const isBinary = init?.body instanceof Uint8Array;
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ url, method, body });

    if (url.endsWith("/team/v1/skills/fetch-url")) {
      const name = body?.kind === "plugin" ? "my-plugin" : "my-skill";
      return new Response(
        JSON.stringify({ name, archive_base64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/fs/upload")) {
      return new Response(JSON.stringify({ result: { path: "uploads/.skill-package-test.zip" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("/rpc") && body) {
      const rpcMethod = String(body.method ?? "");
      const params = (body.params ?? {}) as Record<string, unknown>;
      if (rpcMethod === "plugin_install_package") {
        if (!params.overwrite && pluginConflictOnce) {
          pluginConflictOnce = false;
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32000, message: "package_exists: already installed" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { installed: true, name: params.name } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (rpcMethod === "workspace_get") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { path: "/home/awb/default" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (rpcMethod === "skill_install_package") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { installed: true, name: params.name } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (rpcMethod === "fs_delete") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { ok: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    if (isBinary) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  try {
    // 1. Direct fetchPackageArchiveFromUrl payload check for plugin
    const fetchedPlugin = await fetchPackageArchiveFromUrl(MOCK_CREDS, {
      url: "https://github.com/owner/repo/tree/main/plugins/my-plugin",
      kind: "plugin",
      agent: "claude-code",
    });
    expect(fetchedPlugin.name).toBe("my-plugin");
    expect(calls[0]).toEqual({
      url: "https://cp.example.com/team/v1/skills/fetch-url",
      method: "POST",
      body: {
        url: "https://github.com/owner/repo/tree/main/plugins/my-plugin",
        kind: "plugin",
        agent: "claude-code",
      },
    });

    // 2. installPackageFromUrlAction plugin: first attempt hits conflict, overwrite retry installs cleanly
    const conflictRes = await installPackageFromUrlAction("real", MOCK_CREDS, {
      kind: "plugin",
      agent: "claude-code",
      url: "https://github.com/owner/repo/tree/main/plugins/my-plugin",
      overwrite: false,
    });
    expect(conflictRes).toEqual({ ok: false, conflict: true, name: "my-plugin" });

    const overwriteRes = await installPackageFromUrlAction("real", MOCK_CREDS, {
      kind: "plugin",
      agent: "claude-code",
      url: "https://github.com/owner/repo/tree/main/plugins/my-plugin",
      overwrite: true,
    });
    expect(overwriteRes).toEqual({ ok: true, conflict: false, name: "my-plugin" });

    // 3. installPackageFromUrlAction skill: NO agent key on fetch-url body, uploads archive & calls skill_install_package
    const startIdx = calls.length;
    const skillRes = await installPackageFromUrlAction("real", MOCK_CREDS, {
      kind: "skill",
      url: "https://github.com/owner/repo/tree/main/skills/my-skill",
      overwrite: false,
    });
    expect(skillRes).toEqual({ ok: true, conflict: false, name: "my-skill" });
    const fetchSkillCall = calls[startIdx];
    expect(fetchSkillCall.method).toBe("POST");
    expect(fetchSkillCall.url).toBe("https://cp.example.com/team/v1/skills/fetch-url");
    expect(fetchSkillCall.body).toEqual({
      url: "https://github.com/owner/repo/tree/main/skills/my-skill",
      kind: "skill",
    });
    expect("agent" in (fetchSkillCall.body ?? {})).toBe(false);

    // 4. buildManualSkillMd wraps YAML frontmatter when description is provided
    const md = buildManualSkillMd("code-review", "Review diffs carefully", "## 适用场景\n\n测试");
    expect(md.startsWith("---\nname: \"code-review\"\ndescription: \"Review diffs carefully\"\n---\n\n")).toBe(true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Batch 4 UI parity (#01-#09): Automations 6 templates & 760px modal + Plugins/Skills 3/4-card AddPackageDialog", async () => {
  await using app = await open("../../scripts/refpack-batch4-capture-app.tsx", {
    width: 1018,
    height: 710,
    platform: "windows",
    reducedMotion: true,
  });

  // #03 Automations empty state + all 6 Electron templates & capability badges
  await app.waitFor("id:solo-automations-view");
  await app.waitFor("id:auto-empty-state");
  await app.waitFor("id:auto-template-card-nightly-test-heal");
  await app.waitFor("id:auto-template-card-pr-gatekeeper");
  await app.waitFor("id:auto-template-card-domain-radar");
  await app.waitFor("id:auto-template-card-competitor-watch");
  await app.waitFor("id:auto-template-card-weekly-work-draft");
  await app.waitFor("id:auto-template-card-knowledge-freshness");
  const autoTexts = app.texts().join("\n");
  expect(autoTexts).toContain("夜间自愈测试");
  expect(autoTexts).toContain("隔离 worktree");
  expect(autoTexts).toContain("PR 自动化");
  expect(autoTexts).toContain("Web 搜索");
  expect(autoTexts).toContain("可自定义");

  // #01–#02 Create Automation 760px modal over empty state + Blank/Guide switch + Escape close
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-form-panel");
  expect(app.shows("id:auto-empty-state")).toBe(true);
  const modalRect = app.layout("id:auto-form-panel");
  expect(modalRect && Math.abs(modalRect.width - 760) <= 4).toBe(true);
  expect(app.shows("id:auto-prehook-enable-toggle")).toBe(true);
  expect(app.shows("id:auto-new-prehook")).toBe(false);
  await app.press("id:auto-modal-tab-templates");
  await app.waitFor("id:auto-template-gallery");
  await app.press("id:auto-modal-tab-blank");
  await app.waitFor("id:auto-new-name");
  await app.keyboard.press("escape");
  await app.waitFor("id:auto-form-panel", { state: "gone" });

  // #04–#06 Plugins empty state + 3-card Add Plugin modal (no Manual) + URL import sub-view
  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:plugins-empty-card");
  expect(app.texts().join("\n")).toContain("从本地、GitHub 或这台电脑导入");
  await app.press("id:plugins-add-btn");
  await app.waitFor("id:plugins-add-dialog");
  expect(app.shows("id:add-pkg-method-manual")).toBe(false);
  expect(app.shows("id:plugin-p2-zip-install-btn")).toBe(true);
  expect(app.shows("id:add-pkg-method-url")).toBe(true);
  expect(app.shows("id:add-pkg-method-machine")).toBe(true);

  await app.press("id:add-pkg-method-url");
  await app.waitFor("id:add-pkg-url-input");
  expect(app.enabled("id:add-pkg-url-submit")).toBe(false);
  await app.type("id:add-pkg-url-input", "https://github.com/owner/repo/tree/main/plugins/demo-url-plug");
  expect(app.enabled("id:add-pkg-url-submit")).toBe(true);
  await app.press("id:add-pkg-back-btn");
  await app.waitFor("id:add-pkg-method-machine");
  await app.press("id:add-pkg-method-machine");
  await app.waitFor("id:add-pkg-machine-view");
  await app.press("id:plugins-add-cancel-btn");
  await app.waitFor("id:plugins-add-dialog", { state: "gone" });

  // #07–#09 Skills empty state + 4-card Add Skill modal + Manual SKILL.md creation
  await app.press("id:plugins-tab-skills");
  await app.waitFor("id:skills-empty-card");
  const skillEmptyTexts = app.texts().join("\n");
  expect(skillEmptyTexts).toContain("管理当前账号远程个人目录的 Skill。");
  expect(skillEmptyTexts).toContain("远程个人 Skill");
  expect(skillEmptyTexts).toContain("还没有远程个人 Skill");

  await app.press("id:skills-add-btn");
  await app.waitFor("id:skills-add-dialog");
  expect(app.shows("id:add-pkg-method-manual")).toBe(true);
  expect(app.shows("id:skill-p2-zip-install-btn")).toBe(true);
  expect(app.shows("id:add-pkg-method-url")).toBe(true);
  expect(app.shows("id:add-pkg-method-machine")).toBe(true);

  await app.press("id:add-pkg-method-manual");
  await app.waitFor("id:skill-new-name");
  expect(app.enabled("id:skill-new-submit")).toBe(false);
  await app.type("id:skill-new-name", "Invalid_Name");
  expect(app.texts().join("\n")).toContain("只能用小写字母、数字和连字符");
  await app.clear("id:skill-new-name");
  await app.type("id:skill-new-name", "code-review");
  await app.type("id:skill-new-desc", "评审 PR 改动");
  expect(app.enabled("id:skill-new-submit")).toBe(true);
  await app.press("id:skill-new-submit");
  await app.waitFor("id:skills-add-dialog", { state: "gone" });
  await app.waitFor("id:skill-card-code-review");
});
