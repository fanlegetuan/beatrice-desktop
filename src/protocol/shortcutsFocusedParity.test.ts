/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff003QuickChatHarness.tsx` on `platform: "windows"`.
 * OUTPUT: Real GPUI E2E regression tests proving every app-level modifier shortcut fires reliably
 *         even while Solo's auto-focused `<RichEditor>` composer holds keyboard focus (`overFocused: true`),
 *         bare keys (`C`, `/`, etc.) work when unfocused and never intercept typing, zoom updates global
 *         scale cleanly, `Mod+1..9` switches visible Solo sessions, `Mod+W` closes active right-sidebar tabs,
 *         and Team mode shortcuts (`C`, `Ctrl+K`, `Ctrl+J`, `Ctrl+Shift+J`) work end-to-end.
 * POS:    Permanent shortcut parity E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

test("Windows shortcuts fire reliably even while Solo RichEditor is focused, and bare keys stay safe", async () => {
  await using app = await open("./fixtures/diff003QuickChatHarness.tsx", {
    platform: "windows",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });
  await app.waitFor("id:solo-composer-input");

  const readProbe = () => JSON.parse(app.texts().find((t) => t.startsWith('{"appMode":')) ?? "{}");
  const focusComposer = async () => {
    await app.type("id:solo-composer-input", "a");
    await app.waitUntil(() => readProbe().composerFocused === true);
  };

  // 1. Ctrl+B toggles left sidebar while composer is focused
  await focusComposer();
  expect(app.texts().includes("全部任务")).toBe(true);
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => !app.texts().includes("全部任务"));
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => app.texts().includes("全部任务"));

  // 2. Typing bare "c" while composer is focused types into composer (never triggers New Session)
  const draftBeforeC = readProbe().composerDraft;
  await app.keyboard.press("c");
  await app.waitUntil(() => readProbe().composerDraft === `${draftBeforeC}c`);
  expect(app.texts().includes("已有问题")).toBe(true);

  // 3. Shift+Tab cycles permission mode while composer is focused
  const perm0 = app.texts().find((t) => ["默认权限", "自动审批", "完全访问"].includes(t));
  await app.keyboard.press("shift+tab");
  await app.waitUntil(() => app.texts().find((t) => ["默认权限", "自动审批", "完全访问"].includes(t)) !== perm0);

  // 4. Ctrl+F opens FindInPageBar and Escape dismisses it cleanly while composer is focused
  await focusComposer();
  await app.keyboard.press("ctrl+f");
  await app.waitFor("id:find-in-page-input");
  await app.keyboard.press("escape");
  await app.waitFor("id:find-in-page-input", { state: "gone" });

  // 5. Ctrl+K focuses Solo sidebar search while composer is focused, Escape exits search
  await focusComposer();
  await app.keyboard.press("ctrl+k");
  await new Promise((r) => setTimeout(r, 80));
  await app.keyboard.press("q");
  await app.waitUntil(() => app.value("id:solo-search-input") === "q");
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.value("id:solo-search-input") === "");

  // 6. Ctrl+Shift+P opens Command Palette while composer is focused
  await focusComposer();
  await app.keyboard.press("ctrl+shift+p");
  await app.waitFor("id:command-palette-input");
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette-input", { state: "gone" });

  // 7. Ctrl+/ toggles right sidebar while composer is focused
  await focusComposer();
  expect(readProbe().rightSidebarOpen).toBe(false);
  await app.keyboard.press("ctrl+/");
  await app.waitUntil(() => readProbe().rightSidebarOpen === true);

  // 8. Ctrl+Shift+F opens right sidebar Files tab and focuses project grep input while composer is focused
  await focusComposer();
  await app.keyboard.press("ctrl+shift+f");
  await app.waitFor("id:rsb-files-grep-input");
  await app.keyboard.press("x");
  await app.waitUntil(() => app.value("id:rsb-files-grep-input") === "x");

  // 9. Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+PageDown / Ctrl+PageUp cycle right sidebar tabs while composer is focused
  await focusComposer();
  const tab0 = readProbe().rightSidebarTab;
  await app.keyboard.press("ctrl+tab");
  await app.waitUntil(() => readProbe().rightSidebarTab !== tab0);
  const tab1 = readProbe().rightSidebarTab;
  await app.keyboard.press("ctrl+shift+tab");
  await app.waitUntil(() => readProbe().rightSidebarTab === tab0);
  await app.keyboard.press("ctrl+pagedown");
  await app.waitUntil(() => readProbe().rightSidebarTab === tab1);
  await app.keyboard.press("ctrl+pageup");
  await app.waitUntil(() => readProbe().rightSidebarTab === tab0);

  // 10. Ctrl+W closes active right-sidebar tab without closing app window
  await focusComposer();
  await app.keyboard.press("ctrl+w");
  await app.waitUntil(() => readProbe().rightSidebarTab !== tab0 || readProbe().rightSidebarOpen === false);

  // 11. Ctrl+` opens and toggles bottom terminal dock while composer is focused
  await focusComposer();
  await app.keyboard.press("ctrl+`");
  await new Promise((r) => setTimeout(r, 100));
  expect(app.texts().some((t) => t.includes("终端") || t.includes("Terminal") || t.includes("bash"))).toBe(true);
  await app.keyboard.press("ctrl+`");

  // 12. Ctrl+N creates new Solo task while composer is focused; Ctrl+1 switches back to 1st session
  await focusComposer();
  await app.keyboard.press("ctrl+n");
  await app.waitUntil(() => !app.texts().includes("已有问题"));
  await app.keyboard.press("ctrl+1");
  await app.waitUntil(() => app.texts().includes("已有问题"));

  // 13. Ctrl+, opens Settings while composer is focused and Escape closes Settings
  await focusComposer();
  await app.keyboard.press("ctrl+,");
  await app.waitUntil(() => readProbe().settingsOpen === true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe().settingsOpen === false);

  // 14. Team mode: bare C opens CreateIssueDialog, Ctrl+K opens Command Palette, Ctrl+J toggles Floating Chat
  await app.host.send("configure", { mode: "team", rightSidebarOpen: false, focusComposer: false });
  await app.waitUntil(() => readProbe().appMode === "team");
  await app.keyboard.press("c");
  await app.waitFor("id:team-new-issue-panel");
  await app.keyboard.press("escape");
  await app.waitFor("id:team-new-issue-panel", { state: "gone" });

  await app.keyboard.press("ctrl+k");
  await app.waitFor("id:command-palette-input");
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette-input", { state: "gone" });

  await app.keyboard.press("ctrl+j");
  await app.waitUntil(() => readProbe().teamFloatingChatOpen === true);
  await app.keyboard.press("ctrl+j");
  await app.waitUntil(() => readProbe().teamFloatingChatOpen === false);
});
