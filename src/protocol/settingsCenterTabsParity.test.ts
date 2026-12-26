/**
 * [INPUT] Full `<App />` mounted via `nsh/test` in Demo mode across all 11 AWB-safe Settings tabs (`#10–#34`)
 * [OUTPUT] End-to-end UI & persistence parity assertions for RefPack Batch 5 (Settings Center)
 * [POS] `src/protocol/` — regression guard verifying Electron 2.2.1 visual/UX parity and AWB red lines
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

import { expect, open, test } from "nsh/test";

test("RefPack Batch 5: Settings Center 11 AWB-safe tabs, Personalization, Model Catalog, Usage History, Shortcuts, Remote, Tools/MCP Dialog, Computer Use, Help & About", async () => {
  await using app = await open("../../App.tsx", {
    width: 1018,
    height: 710,
    platform: "windows",
  });

  await app.waitFor("id:login-view");
  expect(app.shows("id:login-demo-btn")).toBe(false);
  await app.waitFor("id:login-log-support-btn");
  await app.press("id:login-log-support-btn");
  await app.waitFor("id:login-log-support-dialog");
  await app.press("id:login-log-support-close-btn");
  await app.waitFor("id:login-log-support-dialog", { state: "gone" });

  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");

  // 1. Exact 12 AWB-safe sidebar tabs (including Task Import between Shortcuts & Remote Control);
  // legacy language/account & AWB-hidden tabs remain excluded.
  for (const id of [
    "general",
    "appearance",
    "personalization",
    "providers",
    "usage",
    "shortcuts",
    "import",
    "remote-control",
    "builtin-tools",
    "computer-use",
    "help",
    "about",
  ]) {
    expect(app.shows(`id:settings-tab-${id}`)).toBe(true);
  }
  expect(app.shows("id:settings-tab-language")).toBe(false);
  expect(app.shows("id:settings-tab-account")).toBe(false);
  expect(app.shows("id:settings-tab-im-bot")).toBe(false);
  expect(app.shows("id:settings-tab-voice-input")).toBe(false);
  expect(app.shows("id:settings-tab-billing")).toBe(false);

  // 2. Personalization (#12): custom prompt counter + explicit save CTA + 3-row Memory card
  await app.press("id:settings-tab-personalization");
  await app.waitFor("id:settings-personalization-panel");
  expect(app.texts().join("\n")).toContain("自定义提示词");
  expect(app.texts().join("\n")).toContain("0 / 8,000");
  expect(app.shows("id:settings-memory-switch")).toBe(true);
  expect(app.shows("id:settings-memory-claude-switch")).toBe(true);
  expect(app.shows("id:settings-memory-codex-switch")).toBe(true);
  await app.type("id:settings-user-prompt-input", "Use concise engineering replies.");
  await app.press("id:settings-user-prompt-save-btn");
  expect(app.texts().join("\n")).toContain("32 / 8,000");

  // 3. Model Catalog (#13-#14): page header "模型目录" + Claude/Codex segmented switcher + 3-col table
  await app.press("id:settings-tab-providers");
  await app.waitFor("id:settings-providers-panel");
  expect(app.texts().join("\n")).toContain("模型目录");
  expect(app.texts().join("\n")).toContain("推理强度");
  expect(app.shows("id:providers-engine-claude-code")).toBe(true);
  expect(app.shows("id:providers-engine-codex")).toBe(true);
  await app.press("id:providers-engine-codex");
  expect(app.texts().join("\n")).toContain("ChatGPT");

  // 4. Usage History (#15-#17): range selector, 5-KPI overview, heatmap, 30d bars, by-agent, by-model, top tasks
  await app.press("id:settings-tab-usage");
  await app.waitFor("id:settings-usage-panel");
  expect(app.shows("id:usage-range-trigger")).toBe(true);
  expect(app.shows("id:settings-usage-overview-card")).toBe(true);
  expect(app.shows("id:settings-usage-token-heatmap")).toBe(true);
  expect(app.shows("id:settings-usage-daily-bars-card")).toBe(true);
  expect(app.shows("id:settings-usage-by-agent-card")).toBe(true);
  expect(app.shows("id:settings-usage-by-model-card")).toBe(true);
  expect(app.shows("id:settings-usage-top-tasks-card")).toBe(true);

  // 5. Shortcuts (#18-#21): General + Team cards including newly added Electron shortcuts & unbound team-go-*
  await app.press("id:settings-tab-shortcuts");
  await app.waitFor("id:settings-keybinding-recorder");
  expect(app.shows("id:settings-shortcut-row-new-maker")).toBe(true);
  expect(app.shows("id:settings-shortcut-row-zoom-in")).toBe(true);
  expect(app.shows("id:settings-shortcut-row-browser-reload")).toBe(true);
  expect(app.shows("id:settings-shortcut-row-team-new-floating-chat")).toBe(true);
  expect(app.shows("id:settings-shortcut-row-team-go-inbox")).toBe(true);
  expect(app.texts().join("\n")).toContain("未设置");

  // 6. Remote Control (#24-#26): collapsible Add Machine form toggling Private Key <-> Password
  await app.press("id:settings-tab-remote-control");
  await app.waitFor("id:settings-ssh-panel");
  expect(app.shows("id:ssh-add-form-card")).toBe(false);
  await app.press("id:ssh-add-toggle-btn");
  await app.waitFor("id:ssh-add-form-card");
  expect(app.texts().join("\n")).toContain("添加一台远端机器");
  await app.press("id:ssh-add-auth-password");
  expect(app.texts().join("\n")).toContain("密码");
  await app.press("id:ssh-add-auth-key");
  expect(app.texts().join("\n")).toContain("私钥（粘贴 OPENSSH 私钥内容）");
  await app.press("id:ssh-add-cancel-btn");
  expect(app.shows("id:ssh-add-form-card")).toBe(false);

  // 7. Tools & MCP Dialog (#27-#30): 6 built-in rows + modal HTTP/STDIO + Escape closes dialog (not Settings)
  await app.press("id:settings-tab-builtin-tools");
  await app.waitFor("id:settings-builtin-tools-p1");
  expect(app.shows("id:settings-tool-browser-switch")).toBe(true);
  expect(app.shows("id:settings-tool-ssh-switch")).toBe(true);
  expect(app.shows("id:settings-tool-local-exec-switch")).toBe(true);
  expect(app.shows("id:settings-tool-docs-switch")).toBe(true);
  expect(app.shows("id:settings-tool-collab-switch")).toBe(true);
  expect(app.shows("id:settings-tool-solo-team-switch")).toBe(true);
  await app.press("id:settings-mcp-open-dialog-btn");
  await app.waitFor("id:settings-mcp-dialog");
  await app.press("id:settings-mcp-transport-stdio");
  expect(app.shows("id:settings-mcp-cmd-input")).toBe(true);
  expect(app.shows("id:settings-mcp-args-input")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:settings-mcp-dialog"), { timeout: 2000 });
  // Settings itself must remain open after Escape closes the top MCP dialog!
  expect(app.shows("id:settings-dialog")).toBe(true);

  // 8. Computer Use (#32-#33): what is not offered yet + collapsible CUA Driver details
  await app.press("id:settings-tab-computer-use");
  await app.waitFor("id:settings-computer-use-panel");
  expect(app.shows("id:settings-computer-browser-switch")).toBe(true);
  expect(app.shows("id:settings-tool-computer-switch")).toBe(true);
  expect(app.shows("id:settings-cua-details-body")).toBe(false);
  await app.press("id:settings-cua-details-toggle");
  await app.waitFor("id:settings-cua-details-body");
  expect(app.shows("id:settings-cua-opensource-btn")).toBe(true);
  await app.press("id:settings-cua-details-toggle");
  expect(app.shows("id:settings-cua-details-body")).toBe(false);

  // 9. Help (#31): 4 overview cards match Electron 1:1; clicking "直接提问" reveals Help Assistant
  await app.press("id:settings-tab-help");
  await app.waitFor("id:settings-help-panel");
  expect(app.texts().join("\n")).toContain("快速开始");
  expect(app.texts().join("\n")).toContain("推荐工作流");
  expect(app.texts().join("\n")).toContain("推荐的使用方式");
  expect(app.shows("id:settings-help-open-assistant-btn")).toBe(true);
  expect(app.shows("id:settings-help-assistant")).toBe(false);
  await app.press("id:settings-help-open-assistant-btn");
  await app.waitFor("id:settings-help-assistant");
  expect(app.shows("id:settings-help-assistant")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-help-assistant", { state: "gone" });

  // 10. About (#34): unified 7-row info card + switches + Open/Upload actions
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-about-panel");
  expect(app.texts().join("\n")).toContain("应用版本号");
  expect(app.shows("id:settings-about-autoupdate-switch")).toBe(true);
  expect(app.shows("id:settings-about-debuglog-switch")).toBe(true);
  expect(app.shows("id:settings-about-open-logs-btn")).toBe(true);
  expect(app.shows("id:diagnostics-upload-btn")).toBe(true);
});
