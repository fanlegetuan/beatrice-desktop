/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff004SidebarSearchHarness.tsx`.
 * OUTPUT: End-to-end UI regression tests verifying every `DIFF-004` Sidebar Search contract:
 *         1. Clicking the EMPTY area of `sidebar-inline-search` focuses `solo-search-input`
 *            immediately so hardware keyboard typing works without clicking the input directly.
 *         2. Title-only dataset matches only the title-matching session and hides Automations/Plugins nav rows.
 *         3. Body-only dataset matches loaded user/assistant message bodies (case-insensitive & Chinese),
 *            temporarily surfaces matching sessions inside collapsed workspaces without mutating
 *            persisted collapse state, searches pinned sessions, and excludes client-prepended `[附件: ...]` metadata.
 *         4. Unloaded remote-history boundary (matching Electron `localDb/conversationSearch.ts` scope):
 *            unloaded remote sessions match by title only until hydrated; after hydration, body search matches them.
 *         5. Zero-match dataset (unknown keyword & model name `claude-sonnet`) renders `solo-search-no-results`
 *            with 0 session rows.
 *         6. Clear button (`solo-search-clear-btn`) and real `Escape` key clear the query, exit search focus,
 *            and restore the full session list, nav rows, and original workspace collapse state.
 * POS:    Permanent `DIFF-004` UI E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

interface Diff004Probe {
  query: string;
  focused: boolean;
  activeSessionId: string;
  collapsedWs: boolean;
  mainIds: string[];
  collapsedIds: string[];
  pinnedIds: string[];
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Diff004Probe {
  for (const t of app.texts()) {
    if (t.startsWith('{"query":')) {
      return JSON.parse(t) as Diff004Probe;
    }
  }
  throw new Error("diff004-probe-json not found");
}

test("DIFF-004 (1): Clicking empty space of sidebar-inline-search focuses immediately and filters title-only dataset, clear & Escape restore all sessions", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:sidebar-inline-search");
  await app.waitFor("id:solo-session-sess-title-only");
  await app.waitFor("id:solo-session-sess-body-only");
  await app.waitFor("id:solo-pinned-sess-pinned-body");
  expect(app.shows("id:solo-nav-automations")).toBe(true);
  expect(app.shows("id:solo-session-sess-collapsed-body")).toBe(false); // ws-collapsed starts collapsed

  // 1. Click the EMPTY left padding area of `sidebar-inline-search` (x=4, NOT the icon or input)
  const searchRowLayout = app.layout("id:sidebar-inline-search");
  expect(searchRowLayout).not.toBeNull();
  await app.press("id:sidebar-inline-search", {
    position: { x: 4, y: Math.floor((searchRowLayout?.height ?? 32) / 2) },
  });
  await app.waitUntil(() => readProbe(app).focused === true);

  // Immediately type hardware keys WITHOUT targeting `solo-search-input`
  for (const ch of ["a", "l", "p", "h", "a"]) {
    await app.keyboard.press(ch);
  }
  await app.waitUntil(() => readProbe(app).query === "alpha");

  // Title-only match: ONLY `sess-title-only` remains visible; nav rows hide while searching
  expect(app.shows("id:solo-session-sess-title-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(false);
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(false);
  expect(app.shows("id:solo-pinned-sess-pinned-body")).toBe(false);
  expect(app.shows("id:solo-nav-automations")).toBe(false);
  expect(app.shows("id:solo-search-no-results")).toBe(false);

  // 2. Click clear button -> clears query, exits focus, restores full session list & nav rows
  await app.waitFor("id:solo-search-clear-btn");
  await app.press("id:solo-search-clear-btn");
  await app.waitUntil(() => readProbe(app).query === "" && readProbe(app).focused === false);

  expect(app.shows("id:solo-nav-automations")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(true);
  expect(app.shows("id:solo-pinned-sess-pinned-body")).toBe(true);
  expect(readProbe(app).collapsedWs).toBe(true);
  expect(app.shows("id:solo-session-sess-collapsed-body")).toBe(false);

  // 3. Click the blank middle-right area of `sidebar-inline-search` -> focuses immediately -> type -> Escape exits cleanly
  await app.press("id:sidebar-inline-search", {
    position: { x: Math.max(40, Math.floor((searchRowLayout?.width ?? 200) * 0.62)), y: Math.floor((searchRowLayout?.height ?? 32) / 2) },
  });
  await app.waitUntil(() => readProbe(app).focused === true);
  await app.keyboard.press("a");
  await app.keyboard.press("l");
  await app.waitUntil(() => readProbe(app).query === "al");
  expect(app.shows("id:solo-session-sess-title-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(false);

  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).query === "" && readProbe(app).focused === false);
  expect(app.shows("id:solo-nav-automations")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(true);
});

test("DIFF-004 (2): Body-only match (loaded local messages, collapsed workspace auto-surface, pinned, attachment metadata exclusion) & remote-unloaded boundary", async () => {
  await using app = await open("./fixtures/diff004SidebarSearchHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-search-input");

  // 1. Body-only match (case-insensitive): hits `sess-body-only` AND `sess-collapsed-body` inside collapsed ws
  await app.host.send("set-query", "quantumcachetoken");
  await app.waitFor("id:solo-session-sess-body-only");
  await app.waitFor("id:solo-session-sess-collapsed-body");

  expect(app.shows("id:solo-session-sess-body-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-collapsed-body")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-only")).toBe(false);
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(false);
  expect(app.shows("id:solo-search-no-results")).toBe(false);

  // Persisted collapsed state of ws-collapsed must NOT be mutated while searching
  expect(readProbe(app).collapsedWs).toBe(true);

  // Clicking a body-matched session selects it cleanly
  await app.press("id:solo-session-sess-body-only");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-body-only");

  // 2. Chinese body-only match
  await app.host.send("set-query", "量子缓存");
  await app.waitUntil(() => readProbe(app).query === "量子缓存");
  expect(app.shows("id:solo-session-sess-body-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-title-only")).toBe(false);

  // 3. Pinned session body-only match
  await app.host.send("set-query", "PinBodyOnlyKeyword");
  await app.waitUntil(() => readProbe(app).query === "PinBodyOnlyKeyword");
  expect(app.shows("id:solo-pinned-sess-pinned-body")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(false);
  expect(app.shows("id:solo-search-no-results")).toBe(false);

  // 4. Attachment-prefixed message: visible userPromptText matches, client-prepended upload path does NOT
  await app.host.send("set-query", "正文可见词条");
  await app.waitUntil(() => readProbe(app).query === "正文可见词条");
  expect(app.shows("id:solo-session-sess-attached-meta")).toBe(true);

  await app.host.send("set-query", "secret-meta-path.txt");
  await app.waitUntil(() => readProbe(app).query === "secret-meta-path.txt");
  expect(app.shows("id:solo-session-sess-attached-meta")).toBe(false);
  expect(app.shows("id:solo-search-no-results")).toBe(true);

  // 5. Unloaded remote-history boundary (matches Electron localDb-only search scope)
  await app.host.send("set-query", "RemoteTranscriptOnlyKeyword");
  await app.waitUntil(() => readProbe(app).query === "RemoteTranscriptOnlyKeyword");
  // Before hydration: unloaded remote body is NOT matched
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(false);
  expect(app.shows("id:solo-search-no-results")).toBe(true);

  // Title of unloaded remote session IS still searchable
  await app.host.send("set-query", "远端历史待拉取");
  await app.waitUntil(() => readProbe(app).query === "远端历史待拉取");
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(true);
  expect(app.shows("id:solo-search-no-results")).toBe(false);

  // After remote history hydrates locally: body keyword now matches
  await app.host.send("hydrate-remote-session");
  await app.host.send("set-query", "RemoteTranscriptOnlyKeyword");
  await app.waitUntil(() => app.shows("id:solo-session-sess-remote-unloaded"));
  expect(app.shows("id:solo-search-no-results")).toBe(false);

  // 6. Zero-match dataset (nonsense query & model name must not false-match)
  await app.host.send("set-query", "不存在的词条XYZ999");
  await app.waitFor("id:solo-search-no-results");
  expect(app.texts()).toContain("没有匹配的任务");
  expect(app.shows("id:solo-session-sess-title-only")).toBe(false);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(false);

  await app.host.send("set-query", "claude-sonnet");
  await app.waitFor("id:solo-search-no-results");
  expect(app.shows("id:solo-session-sess-title-only")).toBe(false);

  // Escape restores all sessions and keeps ws-collapsed collapsed
  await app.keyboard.press("escape");
  await app.waitUntil(() => readProbe(app).query === "");
  expect(app.shows("id:solo-search-no-results")).toBe(false);
  expect(app.shows("id:solo-session-sess-title-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-body-only")).toBe(true);
  expect(app.shows("id:solo-session-sess-remote-unloaded")).toBe(true);
  expect(app.shows("id:solo-session-sess-collapsed-body")).toBe(false);
  expect(readProbe(app).collapsedWs).toBe(true);
});
