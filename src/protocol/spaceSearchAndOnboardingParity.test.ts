/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/refPackBatch1Harness.tsx`.
 * OUTPUT: Dedicated Batch 1 parity regression suite verifying `#48–#52` + cross-cutting shell:
 *         1. `#48` Solo inline search cards (`标题+内容` / `内容` badges, snippets, `还有 2 处相关` expand, click-to-jump Find-in-Page).
 *         2. `#49` Compact 5-row cascading search filter popover & single-Escape full close.
 *         3. `#50–#52` Single `+ 新建团队空间` entry -> full-page `TeamOnboardingView` (`StartPicker`,
 *            `修改` slug/prefix reveal, `Claude Code` 4/5-step vs `Codex` 6-step incl. `xhigh`, upward `ModelSelector`).
 *         4. Shell `#01/#03/#35/#43/#47/#53/#60`: wide vs narrow `SidebarQuotaEntry` + `QuotaHoverCard`,
 *            narrow Team `TeamFloatingChatFab` shown on Inbox & hidden on `对话`, and 2-step `确认归档`.
 * POS:    Permanent reference-pack Batch 1 UI regression suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

interface Batch1Probe {
  appMode: "solo" | "team";
  activeTeamNav: string;
  activeSessionId: string;
  findBarOpen: boolean;
  findBarQuery: string;
  archivedIds: string[];
  teamFloatingChatOpen: boolean;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Batch1Probe {
  const raw = app.texts().find((t) => t.startsWith('{"appMode":'));
  if (!raw) throw new Error("refpack-b1-probe not found");
  return JSON.parse(raw) as Batch1Probe;
}

test("RefPack Batch 1 (#48/#49): Search cards with badges, snippets, expand more hits, jump-to-find & cascading filter", async () => {
  await using app = await open("./fixtures/refPackBatch1Harness.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
  });

  await app.waitFor("id:sidebar-inline-search");
  await app.keyboard.press("ctrl+k");
  await app.type("id:solo-search-input", "GitHub");

  await app.waitFor("id:solo-sidebar-search-results");
  expect(app.shows("id:solo-search-kind-sess-gh-token")).toBe(true);
  expect(app.shows("id:solo-search-kind-sess-nsh-advice")).toBe(true);
  const texts = app.texts().join("\n");
  expect(texts).toContain("标题+内容");
  expect(texts).toContain("内容");
  expect(texts).toContain("还有 2 处相关");

  // Expand hidden hits (3 -> 5 hits visible)
  await app.waitFor("id:solo-search-more-hits-sess-nsh-advice");
  await app.press("id:solo-search-more-hits-sess-nsh-advice");
  await app.waitFor("id:solo-search-hit-sess-nsh-advice-m-nsh-5");

  // Open #49 5-row cascading filter popover & verify 1-Escape closes everything cleanly
  await app.press("id:solo-search-filter-toggle-btn");
  await app.waitFor("id:solo-search-filter-menu-body");
  await app.press("id:solo-search-filter-row-projects");
  await app.waitFor("id:solo-search-project-ws-nsh");
  await app.keyboard.press("escape");
  await app.waitFor("id:solo-search-filter-menu-body", { state: "gone" });

  // Clicking a hit switches to that session and opens Find-in-Page pre-filled with the search query
  await app.press("id:solo-search-hit-sess-gh-token-m-gh-2");
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId === "sess-gh-token" &&
      readProbe(app).findBarOpen === true &&
      readProbe(app).findBarQuery === "GitHub",
  );
});

test("RefPack Batch 1 (#50/#51/#52): Space switcher single CTA -> TeamOnboardingView StartPicker, slug reveal & Codex upward ModelSelector", async () => {
  await using app = await open("./fixtures/refPackBatch1Harness.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
  });

  await app.waitFor("id:mode-switcher-trigger");
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:team-new-space-btn");
  // No duplicate wizard button or inline create mini-form
  expect(app.shows("id:team-new-space-wizard-btn")).toBe(false);
  expect(app.shows("id:team-new-space-popover")).toBe(false);

  // Single CTA opens full-page TeamOnboardingView (#51)
  await app.press("id:team-new-space-btn");
  await app.waitFor("id:team-onboarding-view");
  await app.waitFor("id:team-onboarding-start-trigger");
  await app.waitFor("id:team-onboarding-amadeus-switch");

  // Collapsed URL/prefix hint expands on clicking `修改`
  expect(app.shows("id:team-onboarding-slug-input")).toBe(false);
  await app.press("id:team-onboarding-advanced-toggle");
  await app.waitFor("id:team-onboarding-slug-input");
  await app.waitFor("id:team-onboarding-prefix-input");

  // Switch engine Claude Code -> Codex (#52): effort gains `xhigh`, upward ModelSelector opens cleanly
  await app.press("id:team-onboarding-engine-codex");
  await app.waitFor("id:team-onboarding-effort-xhigh");
  await app.press("id:team-onboarding-model-selector");
  await app.waitFor("id:standard-model-panel");
  expect(app.texts().join("\n")).toContain("GPT-5.4");
});

test("RefPack Batch 1 (Shell #01/#03/#35/#43/#47/#53/#60): Narrow vs wide quota placement, Team FAB visibility & 2-step archive", async () => {
  // 1. Wide window (1280x800): quota in bottom QuickChatBar, hidden in sidebar
  await using wideApp = await open("./fixtures/refPackBatch1Harness.tsx", {
    platform: "windows",
    width: 1280,
    height: 800,
    colorScheme: "light",
  });
  await wideApp.waitFor("id:quick-chat-bar");
  await wideApp.waitFor("id:shell-quota-badge");
  expect(wideApp.shows("id:sidebar-quota-entry")).toBe(false);
  expect(wideApp.texts().join("\n")).toContain("5h 100%");
  expect(wideApp.texts().join("\n")).toContain("周 94%");

  // 2. Narrow window (1018x710): quota moves into sidebar above user card + hover/click opens QuotaHoverCard
  await using narrowApp = await open("./fixtures/refPackBatch1Harness.tsx", {
    platform: "windows",
    width: 1018,
    height: 710,
    colorScheme: "light",
  });
  await narrowApp.waitFor("id:sidebar-quota-entry");
  expect(narrowApp.shows("id:quick-chat-bar")).toBe(false);
  expect(narrowApp.texts().join("\n")).toContain("5h 100%");
  expect(narrowApp.texts().join("\n")).toContain("周 94%");
  await narrowApp.press("id:sidebar-quota-entry");
  await narrowApp.waitFor("id:quota-hover-card");
  await narrowApp.waitFor("id:quota-hover-open-usage-btn");
  await narrowApp.keyboard.press("escape");

  // 3. 2-step Archive confirmation on Solo session row hover (#43/#47)
  await narrowApp.hover("id:solo-session-sess-nsh-advice");
  await narrowApp.waitFor("id:solo-archive-sess-nsh-advice");
  await narrowApp.press("id:solo-archive-sess-nsh-advice");
  await narrowApp.waitFor("id:solo-archive-confirm-sess-nsh-advice");
  expect(readProbe(narrowApp).archivedIds).toEqual([]);
  await narrowApp.press("id:solo-archive-confirm-sess-nsh-advice");
  await narrowApp.waitUntil(() => readProbe(narrowApp).archivedIds.includes("sess-nsh-advice"));

  // 4. Narrow Team mode: TeamFloatingChatFab visible on Inbox (#53) and hidden on `对话` (#60)
  await narrowApp.host.send("set-mode", "team");
  await narrowApp.host.send("set-team-nav", "inbox");
  await narrowApp.waitFor("id:team-floating-chat-fab");
  await narrowApp.host.send("set-team-nav", "chat");
  await narrowApp.waitFor("id:team-floating-chat-fab", { state: "gone" });
});
