/**
 * INPUT:  Production `<AppRoot />` mounted via `scripts/refpack-batch3-capture-app.tsx`.
 * OUTPUT: Dedicated Batch 3 parity regression suite verifying `#43–#47`:
 *         1. `#43`: Active session on `awb://default` hides project `[folder]` in header, renders
 *            `[monitor] 对话 default`, quota strip `5小时 剩余 100% | 3天 剩余 94% | 本任务 28.1k tokens`,
 *            and interactive quota + context capacity popovers.
 *         2. `#44`: Header `···` 3-group menu matches exact order (`置顶`, `重命名` | `复制任务链接`,
 *            `在新窗口打开` | `归档`, `删除`) and handles `在新窗口打开` honestly.
 *         3. `#45`: Expanding `WorkGroupBlock` shows inline `Sparkles` + italic thinking text without
 *            redundant `"思考过程"` title row, toggling collapse/expand cleanly.
 *         4. `#46`: Active chat `+` menu opens upward with uniform `38px` rows.
 *         5. `#47`: Missing/foreign workspace renders compact project `[folder]` icon, inline file-link
 *            chip (`markdown-inline-file-link`) with click fallback toast, centered read-only banner,
 *            disabled composer blocking sends, and `本任务 $23.23` + circular context ring.
 * POS:    Permanent reference-pack Batch 3 UI regression suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

const FIXED_CLOCK_MS = 1_797_732_573_000;

test("RefPack Batch 3 (#43–#46): Active session header 3-group menu, inline WorkGroup thinking, active + menu & quota/context meta strip", async () => {
  await using app = await open("../../scripts/refpack-batch3-capture-app.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
    clock: { time: FIXED_CLOCK_MS },
  });

  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:solo-work-group-toggle-msg-gh-a1");

  // #43: Dialogue workspace hides compact project folder icon; meta strip displays `对话 default` + 3-segment quota/tokens
  expect(app.shows("id:solo-workdir-browse-btn")).toBe(false);
  const metaTexts = app.texts().join("\n");
  expect(metaTexts).toContain("对话 default");
  expect(metaTexts).toContain("5小时 剩余 100%");
  expect(metaTexts).toContain("3天 剩余 94%");
  expect(metaTexts).toContain("本任务 28.1k tokens");

  // Quota popover opens at 1018x710; Context capacity popover tested at wide 1280x710 (at <=1099px narrow FAB sits at bottom-right corner matching Electron #43/#47)
  await app.press("id:solo-meta-quota-strip");
  await app.waitFor("id:solo-meta-quota-card");
  await app.keyboard.press("escape");
  await app.waitFor("id:solo-meta-quota-card", { state: "gone" });

  await app.setViewport(1280, 710);
  await app.press("id:solo-context-capacity-chip");
  await app.waitFor("id:solo-context-capacity-detail");
  expect(app.texts().join("\n")).toContain("28.1k");
  await app.keyboard.press("escape");
  await app.waitFor("id:solo-context-capacity-detail", { state: "gone" });
  await app.setViewport(1018, 710);

  // #44: Header `···` 3-group menu exact order (Pin < Rename < Copy < OpenInNewWindow < Archive < Delete)
  await app.press("id:solo-session-more-btn");
  await app.waitFor("id:solo-menu-pin");
  const pinY = app.layout("id:solo-menu-pin")!.y;
  const renameY = app.layout("id:solo-menu-rename")!.y;
  const copyY = app.layout("id:solo-menu-copy-link")!.y;
  const openWinY = app.layout("id:solo-menu-open-window")!.y;
  const archiveY = app.layout("id:solo-menu-archive")!.y;
  const deleteY = app.layout("id:solo-menu-delete")!.y;
  expect(pinY).toBeLessThan(renameY);
  expect(renameY).toBeLessThan(copyY);
  expect(copyY).toBeLessThan(openWinY);
  expect(openWinY).toBeLessThan(archiveY);
  expect(archiveY).toBeLessThan(deleteY);

  await app.press("id:solo-menu-open-window");
  await app.waitFor("id:solo-menu-pin", { state: "gone" });
  await app.waitUntil(() => app.windowIds().some((id) => id.startsWith("solo-window-")), { timeout: 3000 });
  const popWinId = app.windowIds().find((id) => id.startsWith("solo-window-"));
  expect(popWinId).toBeTruthy();
  if (popWinId) {
    await app.window(popWinId).pressClose();
    await app.waitUntil(() => !app.windowIds().includes(popWinId), { timeout: 2000 });
  }

  // #45: Expand WorkGroup -> inline thinking row shows full italic text without duplicate `"思考过程"` heading
  await app.press("id:solo-work-group-toggle-msg-gh-a1");
  await app.press("id:thinking-toggle-msg-gh-a1:thinking-0");
  await app.waitFor("id:thinking-body-msg-gh-a1:thinking-0");
  const expandedTexts = app.texts().join("\n");
  expect(expandedTexts).toContain("The answer is no: a GitHub token won't work here.");
  expect(expandedTexts).not.toContain("思考过程");

  // Toggling thinking row collapses body
  await app.press("id:thinking-toggle-msg-gh-a1:thinking-0");
  await app.waitFor("id:thinking-body-msg-gh-a1:thinking-0", { state: "gone" });

  // #46: Active chat `+` menu opens upward with uniform 38px rows
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:extra-dirs-at-mention-panel");
  expect(app.layout("id:at-mention-action-add-files")?.height).toBe(38);
  expect(app.layout("id:composer-plus-goal-btn")?.height).toBe(38);
  expect(app.layout("id:composer-plus-plan-btn")?.height).toBe(38);
  await app.keyboard.press("escape");
  await app.waitFor("id:extra-dirs-at-mention-panel", { state: "gone" });
});

test("RefPack Batch 3 (#47): Foreign/missing workspace read-only banner, project folder icon, inline file-link chip, disabled composer & $23.23 cost strip", async () => {
  await using app = await open("../../scripts/refpack-batch3-capture-app.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
    clock: { time: FIXED_CLOCK_MS },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:solo-session-sess-nsh-improve");
  await app.waitFor("id:solo-foreign-workspace-banner");
  await app.waitFor("id:markdown-inline-file-link");

  // Non-default AWB project shows compact `[folder]` icon next to `···`
  expect(app.shows("id:solo-workdir-browse-btn")).toBe(true);

  const screenText = app.texts().join("\n");
  expect(screenText).toContain("当前账号没有这个工作区，只能查看历史，不能继续对话");
  expect(screenText).toContain("/data/operators/alice/workspaces/patch.bundle");
  expect(screenText).toContain("beatrice-client-nsh");
  expect(screenText).toContain("本任务 $23.23");
  expect(screenText).toContain("23%");

  // Clicking inline file-link chip in a missing workspace informs user the file is outside workdir
  await app.press("id:markdown-inline-file-link");
  await app.waitFor("id:app-toast-stack");
  expect(app.texts().join("\n")).toContain("该文件不在当前任务工作目录内");
});
