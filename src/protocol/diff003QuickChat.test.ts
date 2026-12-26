/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff003QuickChatHarness.tsx`.
 * OUTPUT: End-to-end UI regression tests verifying all `DIFF-003` Ask Beatrice requirements:
 *         - All 4 matrix combinations: `(Solo | Team) × (RightSidebar open | closed)`
 *         - Clicking `quick-chat-ask-btn` opens independent floating popup (`solo-quick-chat-panel`)
 *         - `quick-chat-input` receives focus automatically and accepts immediate hardware key typing
 *         - Closing via `quick-chat-close-btn` AND real `Escape` (`app.keyboard.press("escape")`)
 *         - Focus returns cleanly to `solo-composer-input` (when launched from Solo composer) or
 *           `quick-chat-ask-btn` launcher (Team / non-composer), proved by immediate key typing / focus state
 *         - Original composer text, staged attachments, and `rightSidebarOpen` remain completely untouched
 *         - Layered Escape guard: Escape while Settings is open beneath QuickChat closes ONLY QuickChat
 * POS:    Permanent `DIFF-003` UI E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import { enableTeamBeatriceEmployee } from "../transport/team/employeesChatsApi";

interface Diff003Probe {
  appMode: "solo" | "team";
  quickChatOpen: boolean;
  teamFloatingChatOpen: boolean;
  quickChatInputFocused: boolean;
  teamFloatingChatInputFocused: boolean;
  quickChatLauncherFocused: boolean;
  composerFocused: boolean;
  rightSidebarOpen: boolean;
  rightSidebarTab: string;
  settingsOpen: boolean;
  composerDraft: string;
  composerAttachments: Array<{ id: string; name: string }>;
  sideChatDraft: string;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Diff003Probe {
  for (const t of app.texts()) {
    if (t.startsWith('{"appMode":')) {
      return JSON.parse(t) as Diff003Probe;
    }
  }
  throw new Error("diff003-probe-json not found");
}

const MATRIX: Array<{ mode: "solo" | "team"; rightSidebarOpen: boolean; label: string }> = [
  { mode: "solo", rightSidebarOpen: false, label: "Solo + RightSidebar closed" },
  { mode: "solo", rightSidebarOpen: true, label: "Solo + RightSidebar open" },
  { mode: "team", rightSidebarOpen: false, label: "Team + RightSidebar closed" },
  { mode: "team", rightSidebarOpen: true, label: "Team + RightSidebar open" },
];

for (const combo of MATRIX) {
  test(`DIFF-003 Ask Beatrice matrix: ${combo.label}`, async () => {
    await using app = await open("./fixtures/diff003QuickChatHarness.tsx", {
      platform: "linux",
      width: 1280,
      height: 820,
      colorScheme: "dark",
    });

    await app.waitFor("id:quick-chat-ask-btn");

    const preservedDraft = `主输入框草稿-${combo.mode}-${combo.rightSidebarOpen ? "open" : "closed"}`;
    const preservedAttachments = [
      { id: "att-keep-1", name: "architecture.pdf", size: 4096, mimeType: "application/pdf", remotePath: "uploads/architecture.pdf" },
    ];

    await app.host.send("configure", {
      mode: combo.mode,
      rightSidebarOpen: combo.rightSidebarOpen,
      composerDraft: combo.mode === "solo" ? "" : preservedDraft,
      attachments: preservedAttachments,
      focusComposer: false,
      resetSideChatDraft: true,
    });

    if (combo.mode === "solo") {
      await app.waitFor("id:solo-composer-input");
      await app.type("id:solo-composer-input", preservedDraft);
      await app.waitUntil(
        () => readProbe(app).composerFocused === true && readProbe(app).composerDraft === preservedDraft,
      );
    }

    const beforeOpen = readProbe(app);
    const isTeam = combo.mode === "team";
    const panelId = isTeam ? "id:team-floating-chat-panel" : "id:solo-quick-chat-panel";
    const inputId = isTeam ? "id:team-floating-chat-panel-input" : "id:quick-chat-input";
    const closeId = isTeam ? "id:team-floating-chat-panel-close-btn" : "id:quick-chat-close-btn";
    const isPopupOpen = (p: Diff003Probe) => (isTeam ? p.teamFloatingChatOpen : p.quickChatOpen);
    const isPopupFocused = (p: Diff003Probe) => (isTeam ? p.teamFloatingChatInputFocused : p.quickChatInputFocused);

    expect(beforeOpen.appMode).toBe(combo.mode);
    expect(beforeOpen.rightSidebarOpen).toBe(combo.rightSidebarOpen);
    expect(isPopupOpen(beforeOpen)).toBe(false);
    expect(app.shows(panelId)).toBe(false);

    // 1. Click quick-chat-ask-btn -> independent floating overlay appears & auto-focuses input
    await app.press("id:quick-chat-ask-btn");
    await app.waitFor(panelId);
    await app.waitFor(inputId);
    await app.waitUntil(() => isPopupFocused(readProbe(app)) === true);

    const afterOpen = readProbe(app);
    expect(isPopupOpen(afterOpen)).toBe(true);
    expect(isPopupFocused(afterOpen)).toBe(true);
    expect(afterOpen.rightSidebarOpen).toBe(combo.rightSidebarOpen);
    expect(afterOpen.composerDraft).toBe(preservedDraft);
    expect(afterOpen.composerAttachments).toEqual([{ id: "att-keep-1", name: "architecture.pdf" }]);

    // 2. Immediately type via hardware keyboard (no selector!) -> text goes into popup input, NOT solo composer
    await app.keyboard.press("a");
    await app.keyboard.press("b");
    if (isTeam) {
      await app.waitUntil(() => app.value(inputId) === "ab");
    } else {
      await app.waitUntil(() => readProbe(app).sideChatDraft === "ab");
    }

    const afterImmediateType = readProbe(app);
    if (!isTeam) expect(afterImmediateType.sideChatDraft).toBe("ab");
    expect(afterImmediateType.composerDraft).toBe(preservedDraft);
    expect(afterImmediateType.composerAttachments).toEqual([{ id: "att-keep-1", name: "architecture.pdf" }]);
    expect(afterImmediateType.rightSidebarOpen).toBe(combo.rightSidebarOpen);

    // 3. Close via close button -> overlay disappears, focus restores cleanly, composer & rightSidebar preserved
    await app.press(closeId);
    await app.waitFor(panelId, { state: "gone" });
    if (combo.mode === "solo") {
      await app.waitUntil(() => readProbe(app).composerFocused === true);
      // Prove focus truly returned to solo-composer-input by typing without selector
      await app.keyboard.press("z");
      await app.waitUntil(() => readProbe(app).composerDraft === `${preservedDraft}z`);
    } else {
      await app.waitUntil(() => readProbe(app).quickChatLauncherFocused === true);
      expect(readProbe(app).composerDraft).toBe(preservedDraft);
    }

    const afterCloseBtn = readProbe(app);
    expect(isPopupOpen(afterCloseBtn)).toBe(false);
    expect(isPopupFocused(afterCloseBtn)).toBe(false);
    expect(afterCloseBtn.rightSidebarOpen).toBe(combo.rightSidebarOpen);
    expect(afterCloseBtn.composerAttachments).toEqual([{ id: "att-keep-1", name: "architecture.pdf" }]);

    // 4. Reopen via quick-chat-ask-btn -> immediate typing works -> close via real Escape key
    await app.press("id:quick-chat-ask-btn");
    await app.waitFor(panelId);
    await app.waitUntil(() => isPopupFocused(readProbe(app)) === true);
    await app.keyboard.press("c");
    if (isTeam) {
      await app.waitUntil(() => app.value(inputId) === "c");
    } else {
      await app.waitUntil(() => readProbe(app).sideChatDraft === "abc");
    }

    await app.keyboard.press("escape");
    await app.waitFor(panelId, { state: "gone" });
    if (combo.mode === "solo") {
      await app.waitUntil(() => readProbe(app).composerFocused === true);
    } else {
      await app.waitUntil(() => readProbe(app).quickChatLauncherFocused === true);
    }

    const afterEscape = readProbe(app);
    expect(isPopupOpen(afterEscape)).toBe(false);
    expect(isPopupFocused(afterEscape)).toBe(false);
    expect(afterEscape.rightSidebarOpen).toBe(combo.rightSidebarOpen);
    expect(afterEscape.composerAttachments).toEqual([{ id: "att-keep-1", name: "architecture.pdf" }]);
    expect(afterEscape.composerDraft).toBe(combo.mode === "solo" ? `${preservedDraft}z` : preservedDraft);
  });
}

test("DIFF-003 Escape layering: Escape with Settings open under QuickChat closes only QuickChat and restores focus to launcher", async () => {
  await using app = await open("./fixtures/diff003QuickChatHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:quick-chat-ask-btn");
  await app.host.send("configure", {
    mode: "solo",
    rightSidebarOpen: true,
    composerDraft: "不应丢失的草稿",
    settingsOpen: true,
  });

  await app.waitUntil(() => readProbe(app).settingsOpen === true);
  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:solo-quick-chat-panel");
  await app.waitUntil(() => readProbe(app).quickChatInputFocused === true);

  await app.keyboard.press("escape");
  await app.waitFor("id:solo-quick-chat-panel", { state: "gone" });
  await app.waitUntil(() => readProbe(app).quickChatLauncherFocused === true);

  const probe = readProbe(app);
  expect(probe.quickChatOpen).toBe(false);
  expect(probe.settingsOpen).toBe(true);
  expect(probe.rightSidebarOpen).toBe(true);
  expect(probe.composerDraft).toBe("不应丢失的草稿");
});

test("DIFF-003 Solo non-composer launch toggles closed to launcher & sending in QuickChat preserves Solo composer", async () => {
  await using app = await open("./fixtures/diff003QuickChatHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:quick-chat-ask-btn");
  await app.host.send("configure", {
    mode: "solo",
    rightSidebarOpen: false,
    composerDraft: "原会话未发送正文",
    attachments: [
      { id: "att-keep-2", name: "spec.md", size: 256, mimeType: "text/markdown", remotePath: "uploads/spec.md" },
    ],
    focusComposer: false,
    resetSideChatDraft: true,
  });

  // 1. Open without composer focus -> immediate typing works -> toggle launcher closes & returns focus to launcher
  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:solo-quick-chat-panel");
  await app.waitUntil(() => readProbe(app).quickChatInputFocused === true);
  await app.keyboard.press("q");
  await app.waitUntil(() => readProbe(app).sideChatDraft === "q");

  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:solo-quick-chat-panel", { state: "gone" });
  await app.waitUntil(() => readProbe(app).quickChatLauncherFocused === true);
  expect(readProbe(app).composerFocused).toBe(false);
  expect(readProbe(app).rightSidebarOpen).toBe(false);
  expect(readProbe(app).composerDraft).toBe("原会话未发送正文");

  // 2. Reopen, submit quick chat message, Escape closes -> Solo composer & attachments untouched
  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:solo-quick-chat-panel");
  await app.waitUntil(() => readProbe(app).quickChatInputFocused === true);
  await app.press("id:quick-chat-send-btn");
  await app.waitUntil(() => readProbe(app).sideChatDraft === "");
  await app.keyboard.press("escape");
  await app.waitFor("id:solo-quick-chat-panel", { state: "gone" });

  const afterSendAndClose = readProbe(app);
  expect(afterSendAndClose.quickChatOpen).toBe(false);
  expect(afterSendAndClose.rightSidebarOpen).toBe(false);
  expect(afterSendAndClose.composerDraft).toBe("原会话未发送正文");
  expect(afterSendAndClose.composerAttachments).toEqual([{ id: "att-keep-2", name: "spec.md" }]);
});

test("Team Ask Beatrice FloatingChat: Amadeus offer banner, starters, lazy chat send, and enableBeatrice wire contract", async () => {
  // 1. Wire contract: POST /team/v1/spaces/{spaceId}/employees/beatrice with { engine, language }
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url?: string }, init?: { method?: string; body?: string }) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : undefined });
    return new Response(
      JSON.stringify({
        id: "emp-amadeus-real",
        name: "Amadeus",
        engine: "codex",
        system_key: "beatrice",
        starters: [],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    const emp = await enableTeamBeatriceEmployee(
      {
        controlPlaneUrl: "https://cp.test.local",
        userId: "usr-1",
        username: "alice",
        displayName: "Alice",
        nodeId: "node-1",
        nodeUrl: "https://node.test.local",
        nodeAccessToken: "tok",
        nodeExpiresAt: Date.now() + 3600_000,
      },
      "sp-demo",
      { engine: "codex", language: "zh" },
    );
    expect(emp.id).toBe("emp-amadeus-real");
    expect(emp.system_key).toBe("beatrice");
    expect(emp.engine).toBe("codex");
    expect(calls[0]).toEqual({
      url: "https://cp.test.local/team/v1/spaces/sp-demo/employees/beatrice",
      method: "POST",
      body: { engine: "codex", language: "zh" },
    });
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. UI E2E: Team Ask Beatrice shows Amadeus offer banner + starters + employee switcher + lazy chat creation
  await using app = await open("./fixtures/diff003QuickChatHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "light",
  });
  await app.waitFor("id:quick-chat-ask-btn");
  await app.host.send("configure", { mode: "team" });
  await app.waitUntil(() => readProbe(app).appMode === "team");

  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:team-floating-chat-panel");
  await app.waitFor("id:team-beatrice-offer-banner");
  await app.waitFor("id:team-floating-chat-panel-emp-trigger");
  await app.waitFor("id:team-floating-chat-panel-customize-starters-btn");

  // Enable Amadeus with Codex -> banner disappears and Amadeus becomes active employee
  await app.press("id:team-beatrice-engine-codex");
  await app.press("id:team-beatrice-enable-btn");
  await app.waitFor("id:team-beatrice-offer-banner", { state: "gone" });
  expect(app.texts().join("\n")).toContain("Amadeus");

  // Click starter prompt -> fills input, then send lazily creates chat and switches into active message stream
  await app.press("id:team-floating-chat-panel-starter-你能帮我做什么？");
  await app.waitUntil(() => (app.value("id:team-floating-chat-panel-input") ?? "").includes("擅长"));
  await app.press("id:team-floating-chat-panel-send-btn");
  await app.waitUntil(() => app.value("id:team-floating-chat-panel-input") === "");

  // New chat button returns cleanly to New Chat welcome state
  await app.press("id:team-floating-chat-panel-new-chat-btn");
  await app.waitFor("id:team-floating-chat-panel-emp-trigger");
});
