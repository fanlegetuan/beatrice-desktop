import { expect, open, test } from "nsh/test";
import { setAppLocale } from "../i18n";
import { summarizeAutomationCron } from "../features/solo/AutomationsSubpanels";

test("Round 7 §3D: summarizeAutomationCron matches Electron cronCodexPreset zh-CN formatting", () => {
  setAppLocale("zh-CN");
  expect(summarizeAutomationCron("0 9 * * 1-5")).toBe("工作日 09:00");
  expect(summarizeAutomationCron("0 10 * * 1")).toBe("每周星期一 10:00");
  expect(summarizeAutomationCron("0 9 * * *")).toBe("每天 09:00");
  expect(summarizeAutomationCron("0 * * * *")).toBe("每小时");
  expect(summarizeAutomationCron("*/15 * * * *")).toBe("每 15 分钟运行");
  expect(summarizeAutomationCron("0 */3 * * *")).toBe("每 3 小时运行");
});

test("Round 7 §3C: solo-plugins-empty & solo-plugins separate 插件/Skills top tabs from Claude Code/Codex engine switcher, add dialog cancel, detail switch, and empty sidebar draft", async () => {
  await using app = await open("../../scripts/visual-parity-app.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    host: { params: { fixture: "empty", theme: "cindy-light" } },
  });

    // Empty mode left sidebar: draft session renders unindented without redundant single workspace folder header
    await app.waitFor("id:solo-unclassified-drafts");
    expect(app.shows("id:solo-ws-ws-beatrice")).toBe(false);

    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:solo-plugins-view");
    await app.waitFor("id:plugins-top-tab-plugins");
    await app.waitFor("id:plugins-tab-skills");
    await app.waitFor("id:plugins-tab-claude");
    await app.waitFor("id:plugins-tab-codex");
    await app.waitFor("id:plugins-empty-card");

    // Top content tabs (`插件 | Skills`) sit strictly above the engine switcher (`Claude Code | Codex`)
    const topTabRect = app.layout("id:plugins-top-tab-plugins");
    const engineRect = app.layout("id:plugins-engine-switcher");
    expect(topTabRect && engineRect && topTabRect.y + topTabRect.height < engineRect.y).toBe(true);

    const emptyTexts = app.texts().join("\n");
    expect(emptyTexts).toContain("已安装 0");
    expect(emptyTexts).toContain("添加插件");
    expect(emptyTexts).toContain("Claude Code");
    expect(emptyTexts).toContain("Codex");

    // Open Add Plugin dialog -> verifies real ZIP import entry, no fake buttons, and clean Cancel
    await app.press("id:plugins-add-btn");
    await app.waitFor("id:plugins-add-dialog");
    expect(app.shows("id:plugin-p2-zip-install-btn")).toBe(true);
    await app.press("id:plugins-add-cancel-btn");
    expect(app.shows("id:plugins-add-dialog")).toBe(false);

    // Switch engine to Codex and back to Claude Code
    await app.press("id:plugins-tab-codex");
    expect(app.texts().join("\n")).toContain("Codex 插件");
    await app.press("id:plugins-tab-claude");

    // Switch top-level tab to Skills -> engine switcher hidden, Skills form visible
    await app.press("id:plugins-tab-skills");
    await app.waitFor("id:skills-tab-section");
    expect(app.shows("id:plugins-engine-switcher")).toBe(false);
    await app.press("id:plugins-top-tab-plugins");
    await app.waitFor("id:plugins-engine-switcher");

    // Switch to populated fixture -> 2 cards, no switch on card face, clicking card opens detail with switch
    app.host.send("applyFixture", { fixture: "populated", theme: "cindy-light" });
    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:plugins-installed-grid");
    expect(app.texts().join("\n")).toContain("已安装 2");
    expect(app.texts().join("\n")).toContain("v1.2.0 · 远程个人");
    expect(app.shows("id:plugin-switch-git-workflow")).toBe(false);

    await app.press("id:plugin-open-git-workflow");
    await app.waitFor("id:plugin-detail-view");
    expect(app.shows("id:plugin-switch-git-workflow")).toBe(true);
    await app.press("id:plugin-detail-back-btn");
    await app.waitFor("id:plugins-installed-grid");

  });

  test("Round 7 §3D: solo-scheduled-empty (no templates & with templates) & solo-scheduled master-detail without starting real scheduler", async () => {
    await using app = await open("../../scripts/visual-parity-app.tsx", {
      width: 1440,
      height: 900,
      platform: "windows",
      host: { params: { fixture: "empty", theme: "cindy-light" } },
    });

    await app.press("id:solo-nav-automations");
    await app.waitFor("id:solo-automations-view");
    await app.waitFor("id:auto-empty-state");
    await app.waitFor("id:auto-template-heading");

    const emptyTexts = app.texts().join("\n");
    expect(emptyTexts).toContain("暂无自动化");
    expect(emptyTexts).toContain("从模板开始");
    expect(app.shows("id:auto-template-gallery")).toBe(false);

    // Exact upstream pt-12 (48pt) top offset under 68px header (no duplicate 24pt Scroll padding)
    const viewRect = app.layout("id:solo-automations-view");
    const emptyRect = app.layout("id:auto-empty-state");
    expect(viewRect && emptyRect).toBeTruthy();
    if (viewRect && emptyRect) {
      const offsetFromViewTop = emptyRect.y - viewRect.y;
      // 68px header + 48px pt-12 = 116px (tolerance +-4px)
      expect(offsetFromViewTop).toBeGreaterThanOrEqual(112);
      expect(offsetFromViewTop).toBeLessThanOrEqual(122);
    }

    // Populate isolated templates (no real scheduler started) -> template gallery renders & pre-fills form
    app.host.send("setAutomationTemplates", {
      templates: [
        {
          id: "weekly-work-draft",
          name: "每周工作周报草稿",
          description: "每周五汇总本周提交与关键进展，生成结构化草稿。",
          category: "workflow",
          categoryName: "研发效率",
          cron: "0 17 * * 5",
          prompt: "汇总本周关键代码提交与测试结果。",
          engine: "claude-code",
        },
      ],
    });
    await app.waitFor("id:auto-template-gallery");
    await app.press("id:auto-template-card-weekly-work-draft");
    await app.waitFor("id:auto-form-panel");
    expect(app.texts().join("\n")).toContain("创建自动化");
    await app.press("id:auto-cron-chip");
    await app.waitFor("id:auto-scheduler-host-toggle");
    expect(app.texts().join("\n")).toContain("启动常驻调度器");
    await app.press("id:auto-form-cancel");
    expect(app.shows("id:auto-form-panel")).toBe(false);

    // Switch to populated fixture -> wait for fixture reset (soloView -> "chat") before navigating to Automations
    await app.host.send("applyFixture", { fixture: "populated", theme: "cindy-light" });
    await app.waitFor("text:NSH 架构与流式渲染验证");
    await app.press("id:solo-nav-automations");
    await app.waitFor("id:auto-task-list-pane");
    await app.waitFor("id:auto-detail-pane");
    await app.waitFor("id:auto-runs-empty-state");

    const paneRect = app.layout("id:auto-task-list-pane");
    expect(paneRect && Math.abs(paneRect.width - 300) <= 2).toBe(true);

    const popTexts = app.texts().join("\n");
    expect(popTexts).toContain("工作日 09:00 · Claude · 新任务，位于 beatrice-client-nsh");
    expect(popTexts).toContain("最近运行 · 0");
    expect(popTexts).toContain("暂无运行记录");

    // Select second task -> detail pane updates
    await app.press("id:auto-card-auto-2");
    expect(app.texts().join("\n")).toContain("每周星期一 10:00 · Claude · 新任务，位于 beatrice-client-nsh");

    // Pause / Resume toggle + Edit open/cancel (without running real scheduler)
    await app.press("id:auto-toggle-pause-auto-2");
    expect(app.texts().join("\n")).toContain("已暂停");
    await app.press("id:auto-toggle-pause-auto-2");
    await app.press("id:auto-edit-auto-2");
    await app.waitFor("id:auto-form-panel");
    expect(app.texts().join("\n")).toContain("编辑自动化");
    await app.press("id:auto-cron-chip");
    await app.waitFor("id:auto-scheduler-host-toggle");
    expect(app.texts().join("\n")).toContain("启动常驻调度器");
    await app.press("id:auto-form-cancel");
    expect(app.shows("id:auto-form-panel")).toBe(false);

  });

test("R24 real-server UI: StandardModelDropdown renders non-collapsed list height with server defaultEffort", async () => {
  await using app = await open("../../scripts/visual-parity-app.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    host: { params: { fixture: "empty", theme: "cindy-light" } },
  });

  await app.waitFor("id:solo-model-select");
  await app.press("id:solo-model-select");
  await app.waitFor("id:model-selector-search");
  await app.waitFor("id:standard-model-list");
  const listRect = app.layout("id:standard-model-list");
  expect(listRect && listRect.height >= 100).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("id:model-selector-search")).toBe(false);
});
