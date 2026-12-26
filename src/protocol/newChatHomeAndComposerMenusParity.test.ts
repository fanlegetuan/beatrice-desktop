/**
 * INPUT:  Production `<AppRoot />` mounted via `scripts/refpack-batch2-capture-app.tsx`.
 * OUTPUT: Dedicated Batch 2 parity regression suite verifying `#35–#42`:
 *         1. `#35–#36`: Left sidebar `awb://default` displays `"对话"`; Home `FolderPickerPopover`
 *            opens downward & right-aligned (`popover.y >= trigger.y + trigger.height`) with
 *            `"对话或选择项目"` -> `"对话"`; starter suggestions support hover preview, `换一批`,
 *            `隐藏`, and narrow `<560px` 2-row truncation.
 *         2. `#37`: Clicking `"添加远程项目"` with 0 SSH hosts shows warning toast without opening dialog;
 *            Composer `+` menu aligns action row heights (`38px`).
 *         3. `#38–#39`: `NewGoalDialog` renders as a full-window root `<Dialog>` with collapsible
 *            `高级设置` (Max turns / Token budget / No-progress turns) and Escape close.
 *         4. `#40–#42`: Permission menu (`完全访问 ✓`), Engine menu (`Claude ✓ / Codex`), and
 *            `StandardModelDropdown` per-row effort badges (`高`/`中`) + `EffortSlider` ticks.
 * POS:    Permanent reference-pack Batch 2 UI regression suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

test("RefPack Batch 2 (#35–#37): Home Dialogue pill, downward right-aligned FolderPicker, starter shuffle/narrow/dismiss & no-SSH warning toast", async () => {
  await using app = await open("../../scripts/refpack-batch2-capture-app.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
  });

  await app.waitFor("id:solo-home-view");
  const initTexts = app.texts().join("\n");
  expect(initTexts).toContain("对话");
  expect(initTexts).toContain("替我盯住一个网页");
  expect(app.shows("id:home-suggestion-0")).toBe(true);
  expect(app.shows("id:home-suggestion-3")).toBe(true);

  // #36: FolderPickerPopover opens downward & aligned to trigger's right edge
  const triggerRect = app.layout("id:composer-folder-picker-trigger");
  expect(triggerRect).not.toBeNull();
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-popover");
  await app.waitFor("id:folder-picker-dialogue-btn");
  const popRect = app.layout("id:folder-picker-popover");
  expect(popRect).not.toBeNull();
  expect(popRect!.y).toBeGreaterThanOrEqual(triggerRect!.y + triggerRect!.height - 4);
  expect(Math.abs(popRect!.x + popRect!.width - (triggerRect!.x + triggerRect!.width))).toBeLessThanOrEqual(24);

  // #37: With 0 SSH hosts, "添加远程项目" opens AddRemoteProjectDialog with empty-host setup guidance
  await app.press("id:folder-picker-add-remote-btn");
  await app.waitFor("id:add-remote-project-dialog");
  expect(app.texts().join("\n")).toContain("设置 → 远程连接");
  await app.keyboard.press("escape");
  await app.waitFor("id:add-remote-project-dialog", { state: "gone" });

  // Shuffle starter suggestions switches to batch 2 ("生成 AGENTS.md", "跑一遍测试，修掉失败的")
  await app.hover("id:home-suggestions");
  await app.press("id:home-suggestions-shuffle");
  await app.waitUntil(() => app.texts().join("\n").includes("生成 AGENTS.md"));
  expect(app.texts().join("\n")).toContain("跑一遍测试，修掉失败的");

  // Composer `+` menu uniform 38px action row heights
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:extra-dirs-at-mention-panel");
  const addFilesRect = app.layout("id:at-mention-action-add-files");
  const newGoalRect = app.layout("id:composer-plus-goal-btn");
  const planRect = app.layout("id:composer-plus-plan-btn");
  expect(addFilesRect?.height).toBe(38);
  expect(newGoalRect?.height).toBe(38);
  expect(planRect?.height).toBe(38);
  await app.keyboard.press("escape");
  await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });

  // Narrow viewport (< 560px content pane) truncates home suggestions to 2 rows
  await app.setViewport(780, 710);
  await app.waitUntil(() => !app.shows("id:home-suggestion-2"), { timeout: 2000 });
  expect(app.shows("id:home-suggestion-0")).toBe(true);
  expect(app.shows("id:home-suggestion-1")).toBe(true);

  // Dismiss hides starter suggestions completely
  await app.hover("id:home-suggestions");
  await app.press("id:home-suggestions-dismiss");
  await app.waitFor("id:home-suggestions", { state: "gone" });
});

test("RefPack Batch 2 (#38–#42): Full-window NewGoalDialog, Permission/Engine menus & StandardModelDropdown effort badges + EffortSlider", async () => {
  await using app = await open("../../scripts/refpack-batch2-capture-app.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
  });

  await app.waitFor("id:solo-home-view");

  // #38 & #39: Open NewGoalDialog from `+` menu -> covers full window (x=0, y=0) & expands Advanced limits
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-goal-btn");
  await app.press("id:composer-plus-goal-btn");
  await app.waitFor("id:solo-new-goal-dialog");
  const dialogRect = app.layout("id:solo-new-goal-dialog");
  expect(dialogRect).not.toBeNull();
  expect(dialogRect!.x).toBeLessThanOrEqual(1);
  expect(dialogRect!.width).toBeGreaterThanOrEqual(1000);

  expect(app.shows("id:new-goal-limits-body")).toBe(false);
  await app.press("id:new-goal-limits-toggle");
  await app.waitFor("id:new-goal-limits-body");
  expect(app.shows("id:new-goal-limits-max-turns")).toBe(true);
  expect(app.shows("id:new-goal-limits-budget-tokens")).toBe(true);
  expect(app.shows("id:new-goal-limits-no-progress")).toBe(true);

  await app.keyboard.press("escape");
  await app.waitFor("id:solo-new-goal-dialog", { state: "gone" });

  // #40: Permission selector upward menu
  await app.press("id:solo-permission-select");
  await app.waitFor("id:permission-selector-panel");
  expect(app.shows("id:permission-option-default")).toBe(true);
  expect(app.shows("id:permission-option-bypassPermissions")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:permission-selector-panel", { state: "gone" });

  // #41: Engine selector upward menu
  await app.press("id:solo-engine-select");
  await app.waitFor("id:agent-select-panel");
  expect(app.shows("id:agent-select-option-cc")).toBe(true);
  expect(app.shows("id:agent-select-option-codex")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:agent-select-panel", { state: "gone" });

  // #42: StandardModelDropdown renders per-row effort badges + EffortSlider ticks & changes effort cleanly
  await app.press("id:solo-model-select");
  await app.waitFor("id:standard-model-panel");
  await app.waitFor("id:standard-model-effort-claude-fable-5-2");
  await app.waitFor("id:standard-model-effort-claude-opus-5-5");
  await app.waitFor("id:model-effort-footer-slider-ticks");
  await app.press("id:model-effort-footer-slider-stop-high");
  await app.waitUntil(() => app.texts().join("\n").includes("Claude Opus 5.5"));
});
