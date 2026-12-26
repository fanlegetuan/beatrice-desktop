/**
 * INPUT:  `sidebarSearchStore.ts` pure matcher/sorter AND production `<AppShell />` mounted via
 *         `fixtures/diff004SidebarSearchParityHarness.tsx`.
 * OUTPUT: Comprehensive regression tests closing all 4 Batch 6 review findings on `DIFF-004`:
 *         1. Pure Electron-exact `fuzzyTitleMatch` & body substring boundary (CN/EN, case-insensitive,
 *            consecutive & prefix ranking, reverse-order rejection, body strictly contiguous substring).
 *         2. Default search includes archived sessions even when normal list `showArchivedSessions === false`.
 *         3. Real-click Search Options Popover (`solo-search-filter-toggle-btn`): Sort, Status, Agent,
 *            Last Activity, Projects, combined filters, Reset, zero-match, layered Escape, and strict
 *            preservation of normal-list `showArchivedSessions`, `collapsedWorkspaceIds`, and `activeSessionId`.
 *         4. Electron 2.2.1 unified `Mod+K` shortcuts (`solo-sidebar-search` in Solo, `command-palette`
 *            in Team, `Mod+Shift+P` fallback in Solo): dynamic badge rendering, single-action exclusivity,
 *            Solo/Team/Terminal/Settings guards, conflict rejection, and live custom rebinding.
 * POS:    Permanent `DIFF-004` parity & shortcut E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import {
  evaluateSidebarSearchSession,
  fuzzyTitleMatch,
  hasLoadedBodySubstringMatch,
} from "../state/sidebarSearchStore";
import type { SoloMessage, SoloSessionItem } from "../transport/types";

interface ParityProbe {
  appMode: "solo" | "team";
  query: string;
  focused: boolean;
  menuOpen: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  terminalInputFocused: boolean;
  showArchivedSessions: boolean;
  collapsedBeta: boolean;
  activeSessionId: string;
  sortBy: string;
  statusFilter: string;
  agentFilter: string;
  activityFilter: string;
  projectFilter: "all" | string[];
  activeFilterCount: number;
  searchCombo: string | null;
  paletteCombo: string | null;
  lastRebindResult: { ok: boolean; error?: string } | null;
  mainOrder: string[];
  collapsedOrder: string[];
  pinnedOrder: string[];
}

function readProbe(app: Awaited<ReturnType<typeof open>>): ParityProbe {
  for (const t of app.texts()) {
    if (t.startsWith('{"appMode":')) {
      return JSON.parse(t) as ParityProbe;
    }
  }
  throw new Error("diff004-parity-probe not found");
}

test("DIFF-004 Unit: Electron-exact fuzzyTitleMatch (CN/EN/case/consecutive/reverse) & contiguous body boundary", () => {
  // Ordered non-contiguous English & Chinese matches
  const enSubseq = fuzzyTitleMatch("Alpha 架构评审", "apa");
  expect(enSubseq).not.toBeNull();
  expect(enSubseq?.indices).toEqual([0, 2, 4]);

  const zhSubseq = fuzzyTitleMatch("Alpha 架构评审", "a架评");
  expect(zhSubseq).not.toBeNull();
  expect(zhSubseq?.indices).toEqual([0, 6, 8]);

  // Reverse order MUST NOT match
  expect(fuzzyTitleMatch("Alpha 架构评审", "paa")).toBeNull();
  expect(fuzzyTitleMatch("Alpha 架构评审", "评架")).toBeNull();

  // Contiguous prefix outranks scattered subsequence
  const prefixMatch = fuzzyTitleMatch("Alpha 架构评审", "alp");
  const scatteredMatch = fuzzyTitleMatch("A note about planning app", "alp");
  expect(prefixMatch).not.toBeNull();
  expect(scatteredMatch).not.toBeNull();
  expect(prefixMatch!.score).toBeGreaterThan(scatteredMatch!.score);

  // Body search MUST stay contiguous substring (never fuzzy subsequence on message body)
  const msgs: SoloMessage[] = [
    {
      id: "m1",
      sessionId: "s1",
      role: "assistant",
      content: "排查 QuantumCacheToken 缓存穿透",
      createdAt: 1,
    },
  ];
  expect(hasLoadedBodySubstringMatch(msgs, "qct")).toBe(false);
  expect(hasLoadedBodySubstringMatch(msgs, "quantumcachetoken")).toBe(true);
  expect(hasLoadedBodySubstringMatch([], "QuantumCacheToken")).toBe(false);

  // Unloaded remote session (empty messages) does not match body
  const remoteSess: SoloSessionItem = {
    id: "s-remote",
    workspaceId: "ws-main",
    title: "远端会话",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    serverSessionId: "srv-1",
    updatedAt: 1,
  };
  expect(evaluateSidebarSearchSession(remoteSess, [], "QuantumCacheToken")).toBeNull();
});

test("DIFF-004 Parity (1): Default archived search, independent filter/sort popover, combined filters, reset & exact normal-list restoration", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:sidebar-inline-search");
  const init = readProbe(app);
  expect(init.showArchivedSessions).toBe(false);
  expect(init.collapsedBeta).toBe(true);
  expect(init.activeSessionId).toBe("sess-title-alpha");
  // Archived session is hidden in normal list while showArchivedSessions === false
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(false);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(false);

  // 1. Default search includes archived sessions & fuzzy title match (`apa` -> Alpha 架构评审)
  await app.press("id:sidebar-inline-search", { position: { x: 4, y: 14 } });
  await app.waitUntil(() => readProbe(app).focused === true);
  for (const ch of "archivedsample") await app.keyboard.press(ch);
  await app.waitUntil(() => readProbe(app).query === "archivedsample");
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(true);
  expect(app.shows("id:solo-search-no-results")).toBe(false);
  expect(readProbe(app).showArchivedSessions).toBe(false); // normal list flag untouched!

  // 2. Clear & search "CommonHitTerm" (hits active, archived, pinned, Claude, Codex, 1h/2h/2d/5d/40d, both workspaces)
  await app.host.send("set-query", "CommonHitTerm");
  await app.waitUntil(() => readProbe(app).query === "CommonHitTerm");
  expect(app.shows("id:solo-sidebar-search-results")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(true);
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-old")).toBe(true);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(true);
  expect(app.shows("id:solo-pinned-sess-pinned-active")).toBe(true);

  // 3. Open independent 5-row cascading search filter/sort popover (#49) via real click
  await app.waitFor("id:solo-search-filter-toggle-btn");
  await app.press("id:solo-search-filter-toggle-btn");
  await app.waitFor("id:solo-search-filter-menu-body");
  expect(readProbe(app).menuOpen).toBe(true);
  expect(readProbe(app).showArchivedSessions).toBe(false); // opening menu NEVER flips showArchivedSessions!

  // 3a. Status filter: Active -> hides archived; Archived -> shows ONLY archived
  await app.press("id:solo-search-filter-row-status");
  await app.waitFor("id:solo-search-status-active");
  await app.press("id:solo-search-status-active");
  await app.waitUntil(() => readProbe(app).statusFilter === "active");
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(false);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(true);
  expect(readProbe(app).activeFilterCount).toBe(1);
  expect(app.shows("id:solo-search-filter-active-dot")).toBe(true);

  await app.press("id:solo-search-status-archived");
  await app.waitUntil(() => readProbe(app).statusFilter === "archived");
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(false);
  expect(app.shows("id:solo-pinned-sess-pinned-active")).toBe(false);
  expect(readProbe(app).showArchivedSessions).toBe(false);

  // 3b. Status back to All + Agent filter: Codex only
  await app.press("id:solo-search-status-all");
  await app.press("id:solo-search-filter-row-agent");
  await app.waitFor("id:solo-search-agent-codex");
  await app.press("id:solo-search-agent-codex");
  await app.waitUntil(() => readProbe(app).agentFilter === "codex");
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(true);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(false);

  // 3c. Combine Agent=Codex + LastActivity=1d -> only 2h-old collapsed Codex remains (5d archived excluded)
  await app.press("id:solo-search-filter-row-activity");
  await app.waitFor("id:solo-search-activity-1d");
  await app.press("id:solo-search-activity-1d");
  await app.waitUntil(() => readProbe(app).activityFilter === "1d");
  expect(readProbe(app).activeFilterCount).toBe(2);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(true);
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(false);

  // 3d. Combine + Project=ws-main -> empty intersection shows zero-match empty state!
  await app.press("id:solo-search-filter-row-projects");
  await app.waitFor("id:solo-search-project-ws-main");
  await app.press("id:solo-search-project-ws-main");
  await app.waitUntil(() => readProbe(app).activeFilterCount === 3);
  expect(app.shows("id:solo-search-no-results")).toBe(true);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(false);

  // 3e. Reset button restores all filters to default (count=0) without touching showArchivedSessions
  await app.waitFor("id:solo-search-filter-reset-btn");
  await app.press("id:solo-search-filter-reset-btn");
  await app.waitUntil(() => readProbe(app).activeFilterCount === 0);
  expect(app.shows("id:solo-search-no-results")).toBe(false);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(true);
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-old")).toBe(true);

  // 3f. Sort order: activityAsc (oldest first: body-old 40d -> archived 5d -> pinned 2d -> title-alpha 1h) vs activityDesc
  await app.press("id:solo-search-filter-row-sort");
  await app.waitFor("id:solo-search-sort-activityAsc");
  await app.press("id:solo-search-sort-activityAsc");
  await app.waitUntil(() => readProbe(app).sortBy === "activityAsc");
  expect(readProbe(app).mainOrder).toEqual([
    "sess-body-old",
    "sess-archived-codex",
    "sess-pinned-active",
    "sess-title-alpha",
  ]);
  await app.press("id:solo-search-sort-activityDesc");
  await app.waitUntil(() => readProbe(app).sortBy === "activityDesc");
  expect(readProbe(app).mainOrder).toEqual([
    "sess-title-alpha",
    "sess-pinned-active",
    "sess-archived-codex",
    "sess-body-old",
  ]);

  // Relevance sort: non-contiguous "apa" hits Alpha 架构评审; contiguous prefix "alp" outranks scattered "A note about planning app"
  await app.press("id:solo-search-sort-relevance");
  await app.host.send("set-query", "apa");
  await app.waitUntil(() => readProbe(app).query === "apa");
  expect(readProbe(app).mainOrder).toContain("sess-title-alpha");

  await app.host.send("set-query", "alp");
  await app.waitUntil(() => readProbe(app).query === "alp");
  expect(readProbe(app).mainOrder).toEqual([
    "sess-title-alpha",
    "sess-pinned-active",
    "sess-scattered-alpha",
  ]);

  // 4. Layered Escape: 1st Escape closes filter popover (keeps query); 2nd Escape clears & exits search
  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).menuOpen === false);
  expect(readProbe(app).query).toBe("alp");

  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).query === "" && readProbe(app).focused === false);

  // Normal list restored with exact pre-search state: showArchivedSessions=false, ws-collapsed still collapsed, activeSessionId unchanged
  const restored = readProbe(app);
  expect(restored.showArchivedSessions).toBe(false);
  expect(restored.collapsedBeta).toBe(true);
  expect(restored.activeSessionId).toBe("sess-title-alpha");
  expect(app.shows("id:solo-session-sess-archived-codex")).toBe(false);
  expect(app.shows("id:solo-session-sess-codex-collapsed")).toBe(false);
  expect(app.shows("id:solo-session-sess-title-alpha")).toBe(true);
});

test("DIFF-004 Parity (2): Unified Mod+K (Solo sidebar search vs Team command palette, guards, conflict check & custom rebind)", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchParityHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-search-shortcut-badge");
  expect(readProbe(app).searchCombo).toBe("Mod+K");
  expect(readProbe(app).paletteCombo).toBe("Mod+K");
  expect(app.texts()).toContain("Ctrl+K");

  // 1. Solo default Ctrl+K focuses sidebar search (NOT command palette); immediate keystroke types into search
  await app.keyboard.press("ctrl+k");
  await app.waitUntil(() => readProbe(app).focused === true);
  expect(readProbe(app).commandPaletteOpen).toBe(false);
  await app.keyboard.press("a");
  await app.waitUntil(() => readProbe(app).query === "a");
  expect(readProbe(app).commandPaletteOpen).toBe(false);

  // Clear search cleanly via Escape
  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).query === "" && readProbe(app).focused === false);

  // 2. Solo secondary Ctrl+Shift+P opens Command Palette (NOT sidebar search) -> single action only
  await app.keyboard.press("ctrl+shift+p");
  await app.waitFor("id:command-palette");
  expect(readProbe(app).commandPaletteOpen).toBe(true);
  expect(readProbe(app).focused).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette", { state: "gone" });

  // 3. Terminal focus guard: Ctrl+K does NOT hijack focus while workspace terminal is focused
  await app.host.send("focus-terminal", true);
  await app.waitUntil(() => readProbe(app).terminalInputFocused === true);
  await app.keyboard.press("ctrl+k");
  expect(readProbe(app).focused).toBe(false);
  expect(readProbe(app).commandPaletteOpen).toBe(false);
  await app.host.send("focus-terminal", false);

  // 4. Settings / Dialog guard: Ctrl+K does NOT hijack focus while Settings overlay is open
  await app.host.send("set-settings-open", true);
  await app.waitUntil(() => readProbe(app).settingsOpen === true);
  await app.keyboard.press("ctrl+k");
  expect(readProbe(app).focused).toBe(false);
  await app.host.send("set-settings-open", false);

  // 5. Team mode guard: Ctrl+K opens Command Palette (NOT Solo sidebar search)
  await app.host.send("set-mode", "team");
  await app.waitUntil(() => readProbe(app).appMode === "team");
  await app.keyboard.press("ctrl+k");
  await app.waitFor("id:command-palette");
  expect(readProbe(app).focused).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("id:command-palette", { state: "gone" });

  // 6. Conflict check & user custom rebind:
  //    Direct rebind to Mod+B rejected while app-scoped toggle-sidebar holds Mod+B
  await app.host.send("set-mode", "solo");
  await app.waitUntil(() => readProbe(app).appMode === "solo");
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Mod+B" });
  expect(readProbe(app).lastRebindResult?.ok).toBe(false);

  //    Rebind solo-sidebar-search -> Mod+/ and command-palette -> Mod+Shift+8
  await app.host.send("rebind-shortcut", { id: "solo-sidebar-search", combo: "Mod+/" });
  expect(readProbe(app).lastRebindResult?.ok).toBe(true);
  await app.host.send("rebind-shortcut", { id: "command-palette", combo: "Mod+Shift+8" });
  expect(readProbe(app).lastRebindResult?.ok).toBe(true);

  //    Badge dynamically updates to Ctrl+/; Ctrl+/ triggers ONLY sidebar search; Ctrl+Shift+8 triggers ONLY command palette
  await app.waitUntil(() => app.texts().includes("Ctrl+/"));
  await app.keyboard.press("ctrl+/");
  await app.waitUntil(() => readProbe(app).focused === true);
  expect(readProbe(app).commandPaletteOpen).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).focused === false);

  await app.keyboard.press("ctrl+shift+8");
  await app.waitFor("id:command-palette");
  expect(readProbe(app).focused).toBe(false);
});
