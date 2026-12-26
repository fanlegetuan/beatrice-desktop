/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff002DraftLifecycleHarness.tsx` in Real mode
 *         with deterministic Execution Node JSON-RPC + `/cc-mgr` NDJSON WS + real `BeatriceStore` SQLite.
 * OUTPUT: End-to-end UI regression tests verifying every `DIFF-002` New Session & Draft Lifecycle contract:
 *         1. Repeated clicks on `solo-new-session-btn` reuse the single empty draft, keep sidebar count
 *            free of phantom rows, persist 0 empty drafts to SQLite, and focus `solo-composer-input`.
 *         2. Unsaved Chinese text & attachments survive switching to an existing session and returning via
 *            `solo-new-session-btn`, and never bleed into existing sessions.
 *         3. Solo <-> Team mode switching via `ModeSwitcher` preserves active draft ID, unsaved text,
 *            attachments, and sidebar count.
 *         4. Alternating drafts across two workspaces (`ws-alpha` & `ws-beta`) via workspace `+` button
 *            and Home `FolderPickerPopover` keeps text, attachments, and send targets strictly isolated.
 *         5. First Chinese send via `solo-composer-input` + `solo-send-btn` executes `session_create` once,
 *            materializes exactly 1 session (same ID, 1 sidebar row, derived Chinese title, 1 user turn),
 *            and clears the draft so clicking `+ New` afterward opens a clean empty draft.
 *         6. First-send HTTP 500 failure surfaces real `ErrorBanner` and retrying via `error-banner-retry-btn`
 *            recovers cleanly with still 1 session, 1 sidebar row, 1 user turn (no duplicate user message),
 *            and bound `serverSessionId`.
 *         7. Cold-restart SQLite reload omits untouched empty drafts & unsaved in-memory composer input
 *            (matching Electron `composerDraftStore.ts`) while recovering the materialized Chinese session
 *            and its messages & `serverSessionId`.
 * POS:    Permanent `DIFF-002` UI E2E & persistence test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

interface Diff002Probe {
  appMode: "solo" | "team";
  activeWorkspaceId: string;
  activeSessionId: string;
  activeSessionTitle: string | null;
  activeSessionEphemeral: boolean;
  activeServerSessionId: string | null;
  totalSessionsInStore: number;
  sidebarAlphaCount: number;
  sidebarBetaCount: number;
  sidebarAlphaIds: string[];
  sidebarBetaIds: string[];
  composerDraft: string;
  composerAttachments: Array<{ id: string; name: string; remotePath: string }>;
  composerFocused: boolean;
  isStreaming: boolean;
  activeMessages: Array<{ id: string; role: string; content: string; hasError: boolean }>;
  sessionCreateLog: Array<{
    workspace: string;
    title: string;
    engine: string;
    succeeded: boolean;
    serverSessionId?: string;
  }>;
  querySendLog: Array<{ sessionId: string; content: string }>;
  sqliteSessionIds: string[];
  sqliteSessionTitles: Array<{ id: string; title: string; ws: string }>;
  sqliteMsgCounts: Record<string, number>;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Diff002Probe {
  const allTexts = app.texts();
  for (const t of allTexts) {
    if (t.startsWith('{"appMode":')) {
      return JSON.parse(t) as Diff002Probe;
    }
  }
  throw new Error(`diff002-probe-json not found in texts (count=${allTexts.length})`);
}

test("DIFF-002 UI E2E (1): Repeated New clicks reuse draft, keep sidebar/SQLite clean, preserve unsaved text+attachments on return, and survive Solo <-> Team", async () => {
  await using app = await open("./fixtures/diff002DraftLifecycleHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-new-session-btn");
  await app.waitFor("id:solo-home-view");
  await app.waitFor("id:solo-composer-input");

  const initial = readProbe(app);
  expect(initial.appMode).toBe("solo");
  expect(initial.activeWorkspaceId).toBe("ws-alpha");
  expect(initial.activeSessionEphemeral).toBe(true);
  expect(initial.sidebarAlphaCount).toBe(1); // Only the pre-seeded materialized session
  expect(initial.sidebarAlphaIds).toEqual(["sess-existing-alpha"]);
  expect(initial.sqliteSessionIds).toEqual(["sess-existing-alpha"]);
  const draftAlphaId = initial.activeSessionId;

  // 1. Click `solo-new-session-btn` 3 times consecutively -> same draft ID, 0 phantom rows, 0 SQLite drafts, composer focused
  await app.press("id:solo-new-session-btn");
  await app.press("id:solo-new-session-btn");
  await app.press("id:solo-new-session-btn");
  await app.host.send("flush-persist");
  await app.waitUntil(() => readProbe(app).composerFocused === true);

  const afterTripleNew = readProbe(app);
  expect(afterTripleNew.activeSessionId).toBe(draftAlphaId);
  expect(afterTripleNew.sidebarAlphaCount).toBe(1);
  expect(afterTripleNew.sidebarAlphaIds).toEqual(["sess-existing-alpha"]);
  expect(afterTripleNew.sqliteSessionIds).toEqual(["sess-existing-alpha"]);
  expect(afterTripleNew.composerFocused).toBe(true);
  expect(app.shows("id:solo-home-view")).toBe(true);
  expect(app.shows(`id:solo-session-${draftAlphaId}`)).toBe(false);

  // 2. Type unsaved Chinese text into `solo-composer-input` and attach a file on Draft Alpha
  await app.type("id:solo-composer-input", "未发送的中文草稿内容");
  await app.host.send("add-attachment", {
    attachment: {
      id: "att-alpha-1",
      name: "design-alpha.md",
      remotePath: "uploads/design-alpha.md",
      size: 128,
      mimeType: "text/markdown",
    },
  });
  await app.waitUntil(
    () =>
      readProbe(app).composerDraft === "未发送的中文草稿内容" &&
      readProbe(app).composerAttachments.length === 1,
  );

  // Clicking `+ New` while already on this draft must preserve the unsaved text & attachment (not wipe it!)
  await app.press("id:solo-new-session-btn");
  const afterNewWithDraft = readProbe(app);
  expect(afterNewWithDraft.activeSessionId).toBe(draftAlphaId);
  expect(afterNewWithDraft.composerDraft).toBe("未发送的中文草稿内容");
  expect(afterNewWithDraft.composerAttachments.map((a) => a.name)).toEqual(["design-alpha.md"]);
  expect(afterNewWithDraft.sidebarAlphaCount).toBe(1);

  // 3. Switch to existing session in sidebar -> draft text & attachment must NOT leak into existing session
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");
  const onExisting = readProbe(app);
  expect(onExisting.composerDraft).toBe("");
  expect(onExisting.composerAttachments).toEqual([]);
  expect(app.shows("id:solo-home-view")).toBe(false);

  // 4. Return to New Draft via `solo-new-session-btn` -> Draft Alpha ID, text, attachment, and focus all restored!
  await app.press("id:solo-new-session-btn");
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId === draftAlphaId &&
      readProbe(app).composerDraft === "未发送的中文草稿内容" &&
      readProbe(app).composerFocused === true,
  );
  const afterReturn = readProbe(app);
  expect(afterReturn.composerAttachments.map((a) => a.name)).toEqual(["design-alpha.md"]);
  expect(afterReturn.sidebarAlphaCount).toBe(1);

  // 5. Switch Solo -> Team -> Solo via real `ModeSwitcher` UI -> preserves active draft, text, attachment, sidebar count
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-team");
  await app.press("id:mode-switch-team");
  await app.waitUntil(() => readProbe(app).appMode === "team");

  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-solo");
  await app.press("id:mode-switch-solo");
  await app.waitFor("id:solo-home-view");
  await app.waitUntil(() => readProbe(app).appMode === "solo");

  const afterModeRoundTrip = readProbe(app);
  expect(afterModeRoundTrip.activeSessionId).toBe(draftAlphaId);
  expect(afterModeRoundTrip.composerDraft).toBe("未发送的中文草稿内容");
  expect(afterModeRoundTrip.composerAttachments.map((a) => a.name)).toEqual(["design-alpha.md"]);
  expect(afterModeRoundTrip.sidebarAlphaCount).toBe(1);
  expect(afterModeRoundTrip.sqliteSessionIds).toEqual(["sess-existing-alpha"]);
});

test("DIFF-002 UI E2E (2): Alternating two-workspace drafts stay strictly isolated (text, attachments, FolderPicker, and send target)", async () => {
  await using app = await open("./fixtures/diff002DraftLifecycleHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-home-view");
  const draftAlphaId = readProbe(app).activeSessionId;
  expect(readProbe(app).activeWorkspaceId).toBe("ws-alpha");

  // Enter text + attachment in Alpha draft
  await app.type("id:solo-composer-input", "Alpha专属草稿");
  await app.host.send("add-attachment", {
    attachment: {
      id: "att-alpha-only",
      name: "alpha-spec.txt",
      remotePath: "uploads/alpha-spec.txt",
      size: 64,
      mimeType: "text/plain",
    },
  });
  await app.waitUntil(
    () =>
      readProbe(app).composerDraft === "Alpha专属草稿" &&
      readProbe(app).composerAttachments.length === 1,
  );

  // Switch to Beta draft via Home `FolderPickerPopover` (must stay on New Chat Home draft, not jump to another session)
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-select-ws-beta");
  await app.press("id:folder-picker-select-ws-beta");
  await app.waitUntil(() => readProbe(app).activeWorkspaceId === "ws-beta");

  const onBetaEmpty = readProbe(app);
  const draftBetaId = onBetaEmpty.activeSessionId;
  expect(draftBetaId).not.toBe(draftAlphaId);
  expect(onBetaEmpty.composerDraft).toBe("");
  expect(onBetaEmpty.composerAttachments).toEqual([]);
  expect(onBetaEmpty.sidebarBetaCount).toBe(0);
  expect(app.shows("id:solo-home-view")).toBe(true);

  // Enter distinct Chinese text + attachment in Beta draft
  await app.type("id:solo-composer-input", "Beta工作区独立输入");
  await app.host.send("add-attachment", {
    attachment: {
      id: "att-beta-only",
      name: "beta-notes.md",
      remotePath: "uploads/beta-notes.md",
      size: 96,
      mimeType: "text/markdown",
    },
  });
  await app.waitUntil(
    () =>
      readProbe(app).composerDraft === "Beta工作区独立输入" &&
      readProbe(app).composerAttachments.length === 1,
  );

  // Hover Alpha workspace and click its `+` button (`solo-ws-new-session-ws-alpha`) -> returns to Alpha draft with Alpha text+attachment intact
  await app.hover("id:solo-ws-ws-alpha");
  await app.press("id:solo-ws-new-session-ws-alpha");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-alpha" &&
      readProbe(app).activeSessionId === draftAlphaId &&
      readProbe(app).composerDraft === "Alpha专属草稿",
  );
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["alpha-spec.txt"]);

  // Switch back to Beta via workspace `+` (`solo-ws-new-session-ws-beta`) -> Beta draft restored intact
  await app.hover("id:solo-ws-ws-beta");
  await app.press("id:solo-ws-new-session-ws-beta");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-beta" &&
      readProbe(app).activeSessionId === draftBetaId &&
      readProbe(app).composerDraft === "Beta工作区独立输入",
  );
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["beta-notes.md"]);

  // Clicking Alpha workspace row (`solo-ws-ws-alpha`) lands on its materialized session (not hidden draft) without leaking Beta text
  await app.press("id:solo-ws-ws-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");
  expect(readProbe(app).composerDraft).toBe("");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Clicking Beta workspace row (`solo-ws-ws-beta`, 0 materialized sessions) returns cleanly to Beta's unsaved draft + attachment
  await app.press("id:solo-ws-ws-beta");
  await app.waitUntil(
    () =>
      readProbe(app).activeWorkspaceId === "ws-beta" &&
      readProbe(app).activeSessionId === draftBetaId &&
      readProbe(app).composerDraft === "Beta工作区独立输入",
  );
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["beta-notes.md"]);

  // Send ONCE in Beta via real `solo-send-btn` -> creates ONLY Beta server session with Beta's attachment & Chinese prompt
  await app.press("id:solo-send-btn");
  await app.waitUntil(
    () =>
      !readProbe(app).isStreaming &&
      readProbe(app).activeMessages.some((m) => m.role === "assistant" && m.content.includes("Beta工作区独立输入")),
  );

  const afterBetaSend = readProbe(app);
  expect(afterBetaSend.activeSessionId).toBe(draftBetaId);
  expect(afterBetaSend.activeSessionEphemeral).toBe(false);
  expect(afterBetaSend.activeServerSessionId).toBe("srv-sess-1");
  expect(afterBetaSend.sidebarBetaCount).toBe(1);
  expect(afterBetaSend.sidebarBetaIds).toEqual([draftBetaId]);
  expect(afterBetaSend.sidebarAlphaCount).toBe(1); // Alpha still only has its pre-seeded session; Alpha draft not sent!
  expect(afterBetaSend.sessionCreateLog.length).toBe(1);
  expect(afterBetaSend.sessionCreateLog[0].workspace).toBe("beta-project");
  expect(afterBetaSend.querySendLog.length).toBe(1);
  expect(afterBetaSend.querySendLog[0].content).toContain("uploads/beta-notes.md");
  expect(afterBetaSend.querySendLog[0].content).toContain("Beta工作区独立输入");
  expect(afterBetaSend.querySendLog[0].content).not.toContain("Alpha专属草稿");
  expect(afterBetaSend.composerDraft).toBe("");
  expect(afterBetaSend.composerAttachments).toEqual([]);

  // Verify Alpha draft is STILL isolated and untouched when returning via Alpha `+`
  await app.hover("id:solo-ws-ws-alpha");
  await app.press("id:solo-ws-new-session-ws-alpha");
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId === draftAlphaId &&
      readProbe(app).composerDraft === "Alpha专属草稿",
  );
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["alpha-spec.txt"]);
});

test("DIFF-002 UI E2E (3): First Chinese send creates 1 session, first-send failure & retry avoids duplicates, and cold SQLite restart recovers accurately", async () => {
  await using app = await open("./fixtures/diff002DraftLifecycleHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  // Start with empty workspaces (no pre-seeded sessions)
  await app.host.send("reset", { withExistingAlphaSession: false });
  await app.waitUntil(
    () =>
      readProbe(app).sidebarAlphaCount === 0 &&
      readProbe(app).sqliteSessionIds.length === 0 &&
      readProbe(app).activeSessionEphemeral === true,
  );
  await app.waitFor("id:solo-home-view");

  const draftId = readProbe(app).activeSessionId;

  // Arm a deterministic HTTP 500 failure on the FIRST `session_create` call
  await app.host.send("fail-next-session-create", { count: 1 });

  // Type Chinese text into `solo-composer-input` and press `solo-send-btn` ONCE
  const promptText = "请核对新建草稿首条发送失败后重试链路";
  await app.type("id:solo-composer-input", promptText);
  await app.waitUntil(() => readProbe(app).composerDraft === promptText);
  await app.press("id:solo-send-btn");

  // Expect failure banner with retry button, 1 materialized session, derived Chinese title, 1 user turn + 1 error assistant row
  await app.waitFor("id:solo-error-retry-btn");
  await app.waitUntil(() => !readProbe(app).isStreaming && readProbe(app).sessionCreateLog.length === 1);

  const afterFail = readProbe(app);
  expect(afterFail.activeSessionId).toBe(draftId);
  expect(afterFail.activeSessionEphemeral).toBe(false);
  expect(afterFail.activeSessionTitle).toBe("请核对新建草稿首条发送失败后重试链路");
  expect(afterFail.activeServerSessionId).toBeNull();
  expect(afterFail.sidebarAlphaCount).toBe(1);
  expect(afterFail.sidebarAlphaIds).toEqual([draftId]);
  expect(afterFail.sessionCreateLog[0].succeeded).toBe(false);
  expect(afterFail.activeMessages.filter((m) => m.role === "user").length).toBe(1);
  expect(afterFail.activeMessages.filter((m) => m.role === "assistant" && m.hasError).length).toBe(1);
  expect(afterFail.composerDraft).toBe("");

  // Click real Retry button (`solo-error-retry-btn`) -> must NOT duplicate user message or create a second session
  await app.press("id:solo-error-retry-btn");
  await app.waitUntil(
    () =>
      !readProbe(app).isStreaming &&
      readProbe(app).activeServerSessionId === "srv-sess-1" &&
      readProbe(app).activeMessages.some((m) => m.role === "assistant" && m.content.includes(promptText)),
  );

  const afterRetry = readProbe(app);
  expect(afterRetry.activeSessionId).toBe(draftId);
  expect(afterRetry.sidebarAlphaCount).toBe(1);
  expect(afterRetry.sidebarAlphaIds).toEqual([draftId]);
  expect(afterRetry.sessionCreateLog.length).toBe(2); // 1 failed + 1 succeeded
  expect(afterRetry.sessionCreateLog[1].succeeded).toBe(true);
  expect(afterRetry.querySendLog.length).toBe(1);
  // Exactly 1 user message + 1 successful assistant reply (failed empty error row stripped cleanly!)
  expect(afterRetry.activeMessages.length).toBe(2);
  expect(afterRetry.activeMessages[0].role).toBe("user");
  expect(afterRetry.activeMessages[0].content).toBe(promptText);
  expect(afterRetry.activeMessages[1].role).toBe("assistant");
  expect(afterRetry.activeMessages[1].hasError).toBe(false);
  expect(afterRetry.activeMessages[1].content).toContain(promptText);
  expect(app.shows("id:solo-error-retry-btn")).toBe(false);

  // Click `+ New` after sending -> must open a brand-new empty draft with NO leftover sent text, and leave SQLite clean
  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-home-view");
  await app.waitUntil(() => readProbe(app).activeSessionId !== draftId);
  const secondDraftId = readProbe(app).activeSessionId;
  expect(readProbe(app).composerDraft).toBe("");
  expect(readProbe(app).activeSessionEphemeral).toBe(true);
  expect(readProbe(app).sidebarAlphaCount).toBe(1);

  // Type unsaved text in secondDraftId WITHOUT sending -> simulate cold app restart (SQLite reload)
  await app.type("id:solo-composer-input", "重启后不应落库的未发送草稿");
  await app.waitUntil(() => readProbe(app).composerDraft === "重启后不应落库的未发送草稿");
  await app.host.send("flush-persist");
  await app.waitUntil(() => readProbe(app).sqliteSessionIds.length === 1);

  // Before restart: SQLite contains ONLY `draftId` (NOT `secondDraftId`)
  expect(readProbe(app).sqliteSessionIds).toEqual([draftId]);
  expect(readProbe(app).sqliteMsgCounts[draftId]).toBe(2);

  // Simulate cold restart from real SQLite store
  await app.host.send("cold-restart");
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId === draftId &&
      readProbe(app).composerDraft === "" &&
      readProbe(app).activeMessages.length === 2,
  );

  const afterRestart = readProbe(app);
  expect(afterRestart.totalSessionsInStore).toBe(1);
  expect(afterRestart.sidebarAlphaCount).toBe(1);
  expect(afterRestart.sidebarAlphaIds).toEqual([draftId]);
  expect(afterRestart.activeSessionId).toBe(draftId);
  expect(afterRestart.activeSessionTitle).toBe(promptText);
  expect(afterRestart.activeServerSessionId).toBe("srv-sess-1");
  expect(afterRestart.activeMessages[0].content).toBe(promptText);
  expect(afterRestart.activeMessages[1].content).toContain(promptText);
  // Unsent in-memory composer draft is NOT persisted across restart (aligned with Electron composerDraftStore.ts)
  expect(afterRestart.composerDraft).toBe("");
  expect(afterRestart.sqliteSessionIds).toEqual([draftId]);
  expect(afterRestart.sqliteSessionIds).not.toContain(secondDraftId);
});
