/**
 * [INPUT]: `fixtures/batch9ImeComposerHarness.tsx` mounting real `BeatriceComposer`, `IssueCommentComposer`, and `registerAppShortcuts` (actual platform default; no hardcoded platform override)
 * [OUTPUT]: Split, cross-platform (WSL headless & Windows native) Phase 2 Batch 9 §2 / Supplemental Task D suite covering direct IME cancel, IME Enter confirm + second-Enter send, blur/refocus, Shift+Enter/Alt+Enter, Home/Chat Mod+Enter, @ mention palette, Escape guard, Chinese editing/selection/paste/undo/right-click, Team comment IME/multiline/submit, Quote/@file/code/attachment isolation & queue ownership
 * [POS]: Permanent Batch 9 IME & Composer test suite (`src/protocol/`)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { describe, expect, open, test, type Platform } from "nsh/test";
import { bumpAuthEpoch } from "../state/app/coreSignals";
import {
  activeSessionId,
  activeWorkspaceId,
  composerDraft,
  connectionMode,
  isStreaming,
  messagesBySession,
  resetAccountScopedStores,
  resumeQueuedDrain,
  sendSoloMessage,
  sessions,
  stopStreaming,
  workspaces,
} from "../state/appStore";
import { composerAttachments } from "../state/m3Store";
import {
  followUpBehavior,
  queuedMessagesBySession,
  resetSoloInteractionState,
} from "../state/soloInteractionStore";
import { handleGlobalEscape } from "../app/shortcuts";
import { composerComposing, teamCommentComposing } from "../state/app/coreSignals";

interface ImeProbe {
  b9ImeProbe: true;
  mode: "solo" | "team-comment";
  soloView: "home" | "chat";
  sendKey: "enter" | "mod+enter";
  sessionId: string;
  sessionTitle: string;
  draft: string;
  hasAtomChips: boolean;
  attachments: string[];
  composing: boolean;
  teamCommentComposing: boolean;
  focused: boolean;
  mentionOpen: boolean;
  slashOpen: boolean;
  isStreaming: boolean;
  userMessages: string[];
  queued: Array<{ text: string; attachments: string[] }>;
  issueComments: string[];
}

function readProbe(app: Awaited<ReturnType<typeof open>>): ImeProbe {
  for (const t of app.texts()) {
    if (t.startsWith('{"b9ImeProbe":true')) {
      return JSON.parse(t) as ImeProbe;
    }
  }
  throw new Error("b9-ime-probe not found");
}

function countNewlines(text: string | null | undefined): number {
  if (!text) return 0;
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") n += 1;
  }
  return n;
}

function hostDesktopPlatform(): Platform {
  const plat = typeof process !== "undefined" ? process.platform : "linux";
  if (plat === "win32") return "windows";
  if (plat === "darwin") return "macos";
  return "linux";
}

const HARNESS_OPTS = {
  width: 1120,
  height: 760,
  colorScheme: "dark" as const,
};

/**
 * NSH headless defaults to mobile `"ios"` idiom when `platform` is omitted (which rejects
 * mouse `rightClick` and does not transfer desktop click-focus on Button press).
 * Only desktop-mouse / click-blur cases pass the host's real desktop platform (`windows` on
 * Windows, `macos` on macOS, `linux` on Linux); with `--target`, NSH runs on the real target OS.
 */
const DESKTOP_HARNESS_OPTS = {
  ...HARNESS_OPTS,
  platform: hostDesktopPlatform(),
};

describe("Batch 9 §2 — DIFF-034 & S02 IME, Editing, Shortcuts, Team Comment & Rich Text (Rows 7–11)", () => {
  test("Row 7a: Direct IME cancel without Enter resets composing, leaves draft empty with 0 sends & 0 newlines", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const input = "id:solo-composer-input";
    await app.waitFor(input);

    await app.compose(input, "zhongwen");
    await app.waitUntil(() => readProbe(app).composing === true);
    expect(app.shows("id:solo-ime-indicator")).toBe(false);
    expect(readProbe(app).userMessages).toEqual([]);

    // Cancel directly without pressing Enter
    await app.compose(input, "");
    await app.waitUntil(() => readProbe(app).composing === false);
    expect(app.value(input)).toBe("");
    expect(readProbe(app).draft).toBe("");
    expect(countNewlines(app.value(input))).toBe(0);
    expect(readProbe(app).userMessages).toEqual([]);
  }, 45_000);

  test("Row 7b: IME Enter confirm causes 0 premature sends & 0 extra newlines; confirmed text is preserved and second Enter sends exact expected text once", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const input = "id:solo-composer-input";
    const PREEDIT = "zhongwen";
    const HEADLESS_TEXT = "中文候选确认后再发送";
    await app.waitFor(input);

    await app.compose(input, PREEDIT);
    await app.waitUntil(() => readProbe(app).composing === true);

    // First Enter while composing: MUST NOT send and MUST NOT leak "\n"
    await app.keyboard.press("enter");
    await app.wait(120);
    const afterConfirm = readProbe(app);
    const valueAfterConfirm = app.value(input);
    expect(afterConfirm.userMessages).toEqual([]);
    expect(countNewlines(valueAfterConfirm)).toBe(0);
    expect(countNewlines(afterConfirm.draft)).toBe(0);

    let expectedSent: string;
    if (!afterConfirm.composing) {
      // Windows native commits PREEDIT directly on Enter: preserve exact PREEDIT (never force-clear!)
      expect(valueAfterConfirm).toBe(PREEDIT);
      expect(afterConfirm.draft).toBe(PREEDIT);
      expectedSent = PREEDIT;
    } else {
      // Headless target keeps composing=true with empty committed text: end compose, type explicit text
      expect(valueAfterConfirm).toBe("");
      expect(afterConfirm.draft).toBe("");
      await app.compose(input, "");
      await app.waitUntil(() => readProbe(app).composing === false);
      await app.type(input, HEADLESS_TEXT);
      await app.waitUntil(() => readProbe(app).draft === HEADLESS_TEXT);
      expectedSent = HEADLESS_TEXT;
    }

    // Second Enter sends exact expected text once
    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).userMessages.length === 1);
    await app.wait(100);
    expect(readProbe(app).userMessages).toEqual([expectedSent]);
  }, 45_000);

  test("Row 9a: Blur during IME composition resets composing state and refocusing restores normal editing & send", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", DESKTOP_HARNESS_OPTS);
    const input = "id:solo-composer-input";
    await app.waitFor(input);

    await app.compose(input, "shijiao");
    await app.waitUntil(() => readProbe(app).composing === true);
    await app.press("id:b9-blur-sink-btn");
    await app.waitUntil(() => readProbe(app).composing === false && readProbe(app).focused === false);
    expect(readProbe(app).userMessages).toEqual([]);

    // Refocus and send fresh text cleanly
    await app.type(input, "恢复焦点后发送");
    await app.waitUntil(() => readProbe(app).draft.endsWith("恢复焦点后发送"));
    const expectedText = readProbe(app).draft === "shijiao恢复焦点后发送" ? "shijiao恢复焦点后发送" : "恢复焦点后发送";
    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).userMessages.length === 1);
    expect(readProbe(app).userMessages).toEqual([expectedText]);
  }, 45_000);

  test("Row 9b: Shift+Enter and Alt+Enter insert newlines (0 sends) and Enter sends exact multiline text once", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const input = "id:solo-composer-input";
    await app.waitFor(input);

    await app.type(input, "第一行");
    await app.keyboard.press("shift+enter");
    await app.type(input, "第二行");
    await app.keyboard.press("alt+enter");
    await app.type(input, "第三行");
    await app.waitUntil(() => readProbe(app).draft === "第一行\n第二行\n第三行");
    expect(readProbe(app).userMessages).toEqual([]);

    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).userMessages.length === 1);
    expect(readProbe(app).userMessages).toEqual(["第一行\n第二行\n第三行"]);
  }, 45_000);

  for (const view of ["home", "chat"] as const) {
    test(`Row 9c (${view}): Custom Mod+Enter mode inserts newline on Enter, guards Mod+Enter while composing, and sends once on Mod+Enter`, async () => {
      await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
      const input = "id:solo-composer-input";
      await app.waitFor(input);

      // Part 1: While composing in mod+enter mode, Mod+Enter must NOT send
      await app.host.send("seedSolo", { view, sendKey: "mod+enter" });
      await app.waitUntil(() => readProbe(app).soloView === view && readProbe(app).sendKey === "mod+enter");
      await app.compose(input, "zuhe");
      await app.waitUntil(() => readProbe(app).composing === true);
      await app.keyboard.press("mod+enter");
      await app.wait(80);
      expect(readProbe(app).userMessages).toEqual([]);
      if (readProbe(app).composing) {
        await app.compose(input, "");
        await app.waitUntil(() => readProbe(app).composing === false);
      }

      // Part 2: Re-seed cleanly to verify Enter newline + Mod+Enter single send with explicit expected text
      await app.host.send("seedSolo", { view, sendKey: "mod+enter" });
      await app.waitUntil(
        () => readProbe(app).soloView === view && readProbe(app).sendKey === "mod+enter" && readProbe(app).draft === "",
      );
      await app.type(input, `模式-${view}`);
      await app.keyboard.press("enter");
      await app.type(input, "换行不发");
      const expectedMultiline = `模式-${view}\n换行不发`;
      await app.waitUntil(() => readProbe(app).draft === expectedMultiline);
      expect(readProbe(app).userMessages).toEqual([]);

      await app.keyboard.press("mod+enter");
      await app.waitUntil(() => readProbe(app).userMessages.length === 1);
      expect(readProbe(app).userMessages).toEqual([expectedMultiline]);
    }, 45_000);
  }

  test("Row 9e: @ mention candidate palette accepts on Enter without premature send", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const input = "id:solo-composer-input";
    await app.waitFor(input);

    await app.type(input, "请查看 @app");
    await app.waitUntil(() => readProbe(app).mentionOpen === true);
    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).mentionOpen === false);
    expect(readProbe(app).userMessages).toEqual([]);
    expect(readProbe(app).hasAtomChips).toBe(true);
    expect(readProbe(app).draft).toContain("@src/app.ts");
  }, 45_000);

  test("Row 9f: Escape while composing in Solo or Team comment does NOT dismiss overlays", () => {
    resetAccountScopedStores();
    resetSoloInteractionState();
    bumpAuthEpoch();

    composerComposing.set(true);
    expect(handleGlobalEscape()).toBeNull();
    composerComposing.set(false);
    teamCommentComposing.set(true);
    expect(handleGlobalEscape()).toBeNull();
    teamCommentComposing.set(false);
  });

  test("Row 8: Chinese cursor editing, selection replacement, paste, undo/redo, and right-click probe", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", DESKTOP_HARNESS_OPTS);
    const input = "id:solo-composer-input";

    await app.waitFor(input);
    await app.type(input, "你好世界");
    await app.waitUntil(() => readProbe(app).draft === "你好世界");

    // Move caret 2 Chinese characters left and insert "美丽" -> "你好美丽世界"
    await app.keyboard.press("arrowleft");
    await app.keyboard.press("arrowleft");
    await app.type(input, "美丽");
    await app.waitUntil(() => readProbe(app).draft === "你好美丽世界");

    // Select "美丽" with Shift+ArrowLeft x2 and replace via paste("新词") -> "你好新词世界"
    await app.keyboard.press("shift+arrowleft");
    await app.keyboard.press("shift+arrowleft");
    await app.paste(input, { text: "新词" });
    await app.waitUntil(() => readProbe(app).draft === "你好新词世界");

    // Undo restores prior text before paste; Redo reapplies it
    await app.keyboard.press("mod+z");
    await app.waitUntil(() => readProbe(app).draft !== "你好新词世界");
    const afterUndo = readProbe(app).draft;
    expect(afterUndo).toContain("你好");
    await app.keyboard.press("mod+shift+z");
    await app.waitUntil(() => readProbe(app).draft === "你好新词世界");

    // Right-click opens Cut / Copy / Paste / Select All context menu and Copy works cleanly
    await app.keyboard.press("shift+arrowleft");
    await app.keyboard.press("shift+arrowleft");
    await app.rightClick(input);
    await app.wait(40);
    const menuItems = app.menu();
    console.log("B9_ROW8_RIGHTCLICK_MENU=" + JSON.stringify(menuItems));
    expect(menuItems && menuItems.length >= 4).toBe(true);
    const copyItem = menuItems!.find((m) => m.label === "复制" || m.label === "Copy");
    expect(copyItem?.disabled).toBe(false);
    await app.chooseMenuItem(copyItem!.label);
    await app.wait(40);
    expect(app.clipboard()).toBe("新词");
    expect(readProbe(app).draft).toBe("你好新词世界");
  }, 60_000);

  test("Row 10a (blur): Team IssueCommentComposer blur while composing resets composing state with 0 submits", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", DESKTOP_HARNESS_OPTS);
    const editorSel = "id:team-comment-editor";

    await app.host.send("seedTeamComment", { sendKey: "enter" });
    await app.waitFor(editorSel);
    await app.compose(editorSel, "pinglun");
    await app.waitUntil(() => readProbe(app).teamCommentComposing === true);
    expect(app.shows("id:team-ime-indicator")).toBe(false);
    await app.press("id:b9-blur-sink-btn");
    await app.waitUntil(() => readProbe(app).teamCommentComposing === false);
    expect(readProbe(app).issueComments).toEqual([]);
  }, 60_000);

  test("Row 10b (confirm): Team IssueCommentComposer IME Enter confirm causes 0 premature submits & 0 extra newlines, then submits explicit text once", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const editorSel = "id:team-comment-editor";

    await app.host.send("seedTeamComment", { sendKey: "enter" });
    await app.waitFor(editorSel);
    await app.compose(editorSel, "pinglun");
    await app.waitUntil(() => readProbe(app).teamCommentComposing === true);
    await app.keyboard.press("enter");
    await app.wait(120);
    const afterEnter = readProbe(app);
    expect(afterEnter.issueComments).toEqual([]);
    expect(countNewlines(app.value(editorSel))).toBe(0);

    let expectedComment: string;
    if (!afterEnter.teamCommentComposing) {
      expect(app.value(editorSel)).toBe("pinglun");
      expectedComment = "pinglun";
    } else {
      await app.compose(editorSel, "");
      await app.waitUntil(() => readProbe(app).teamCommentComposing === false);
      await app.type(editorSel, "评论确认发送");
      expectedComment = "评论确认发送";
    }
    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).issueComments.length === 1);
    expect(readProbe(app).issueComments[0]).toContain(expectedComment);
  }, 60_000);

  test("Row 10c (multiline & mod+enter): Team IssueCommentComposer Shift+Enter multiline, Enter submit & Mod+Enter mode", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);
    const editorSel = "id:team-comment-editor";

    await app.host.send("seedTeamComment", { sendKey: "enter" });
    await app.waitFor(editorSel);

    await app.type(editorSel, "评论第一行");
    await app.keyboard.press("shift+enter");
    await app.type(editorSel, "评论第二行");
    await app.wait(50);
    expect(readProbe(app).issueComments).toEqual([]);
    await app.keyboard.press("enter");
    await app.waitUntil(() => readProbe(app).issueComments.length === 1);
    expect(readProbe(app).issueComments[0]).toContain("评论第一行");
    expect(readProbe(app).issueComments[0]).toContain("评论第二行");

    // In `mod+enter` mode: Enter adds newline (0 submit), Mod+Enter submits once
    await app.host.send("setSendKey", { key: "mod+enter" });
    await app.waitUntil(() => readProbe(app).sendKey === "mod+enter");
    await app.type(editorSel, "改键第一行");
    await app.keyboard.press("enter");
    await app.type(editorSel, "改键第二行");
    await app.wait(50);
    expect(readProbe(app).issueComments.length).toBe(1);
    await app.keyboard.press("mod+enter");
    await app.waitUntil(() => readProbe(app).issueComments.length === 2);
    expect(readProbe(app).issueComments[1]).toContain("改键第一行");
    expect(readProbe(app).issueComments[1]).toContain("改键第二行");
  }, 60_000);

  test("Row 11: Quote chip, @file chip, fenced code block, session switch draft isolation, attachment-only & queued attachment ownership", async () => {
    await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", HARNESS_OPTS);

    await app.waitFor("id:solo-composer-input");

    // 1) Compose Quote chip + @file chip + fenced code block + attachment in Session A
    await app.host.send("insertQuoteChip", {
      text: "引用的一段日志",
      sourcePath: "src/app.ts",
      startLine: 10,
      endLine: 12,
    });
    await app.host.send("insertMentionChip", { label: "app.ts", path: "src/app.ts" });
    await app.paste("id:solo-composer-input", { text: "\n```ts\nconst ok = true;\n```" });
    await app.host.send("addAttachment", {
      id: "att-a-1",
      name: "spec-a.png",
      remotePath: "uploads/spec-a.png",
      size: 256,
      mimeType: "image/png",
    });
    await app.waitUntil(() => {
      const p = readProbe(app);
      return p.hasAtomChips && p.attachments.includes("spec-a.png") && p.draft.includes("const ok = true;");
    });
    const sessionADraftBeforeSwitch = readProbe(app).draft;
    expect(sessionADraftBeforeSwitch).toContain("引用的一段日志");
    expect(sessionADraftBeforeSwitch).toContain("@src/app.ts");
    expect(sessionADraftBeforeSwitch).toContain("```ts");

    // 2) Switch to Session B -> completely clean (zero cross-session bleed!)
    await app.host.send("switchSession", { sessionId: "sess-b9-b" });
    await app.waitUntil(() => readProbe(app).sessionId === "sess-b9-b");
    const sessionBProbe = readProbe(app);
    expect(sessionBProbe.draft).toBe("");
    expect(sessionBProbe.hasAtomChips).toBe(false);
    expect(sessionBProbe.attachments).toEqual([]);

    // 3) Switch back to Session A -> Quote, @file, code block, and attachment are 100% restored
    await app.host.send("switchSession", { sessionId: "sess-b9-a" });
    await app.waitUntil(() => readProbe(app).sessionId === "sess-b9-a");
    const sessionARestored = readProbe(app);
    expect(sessionARestored.draft).toBe(sessionADraftBeforeSwitch);
    expect(sessionARestored.hasAtomChips).toBe(true);
    expect(sessionARestored.attachments).toEqual(["spec-a.png"]);
  }, 60_000);

  test("Row 11 (state contract): attachment-only send, queued attachment ownership, independent drain & steer", async () => {
    resetAccountScopedStores();
    resetSoloInteractionState();
    bumpAuthEpoch();

    connectionMode.set("demo");
    followUpBehavior.set("queue");
    workspaces.set([{ id: "ws-att", name: "ws-att", rootUri: "/workspace/att", kind: "awb", updatedAt: Date.now() }]);
    activeWorkspaceId.set("ws-att");
    sessions.set([
      {
        id: "sess-att-only",
        workspaceId: "ws-att",
        title: "New Session",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        ephemeralDraft: true,
        updatedAt: Date.now(),
      },
    ]);
    messagesBySession.set({ "sess-att-only": [] });
    activeSessionId.set("sess-att-only");

    // 1) Attachment-only send while idle (empty text + 1 attachment)
    composerDraft.set("");
    composerAttachments.set([
      { id: "att-1", name: "only-image.png", remotePath: "uploads/only-image.png", size: 512, mimeType: "image/png" },
    ]);
    await sendSoloMessage();
    expect(composerAttachments()).toEqual([]);
    expect(sessions().find((s) => s.id === "sess-att-only")?.title).toBe("only-image.png");
    const afterFirst = (messagesBySession()["sess-att-only"] ?? []).filter((m) => m.role === "user");
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]?.content).toBe("[附件: uploads/only-image.png (512 B)]");
    expect(afterFirst[0]?.userPromptText).toBe("");

    // 2) While turn 1 is streaming: enqueue (a) attachment-only Q1 and (b) text+attachment Q2
    expect(isStreaming()).toBe(true);
    composerDraft.set("");
    composerAttachments.set([
      { id: "att-q1", name: "queued-only.png", remotePath: "uploads/queued-only.png", size: 128, mimeType: "image/png" },
    ]);
    await sendSoloMessage();
    expect(composerAttachments()).toEqual([]);

    composerDraft.set("带附件的排队跟进");
    composerAttachments.set([
      { id: "att-q2", name: "queued-log.txt", remotePath: "uploads/queued-log.txt", size: 64, mimeType: "text/plain" },
    ]);
    await sendSoloMessage();
    expect(composerDraft()).toBe("");
    expect(composerAttachments()).toEqual([]);

    const queued = queuedMessagesBySession()["sess-att-only"] ?? [];
    expect(queued).toHaveLength(2);
    expect(queued[0]?.text).toBe("");
    expect(queued[0]?.attachments?.map((a) => a.name)).toEqual(["queued-only.png"]);
    expect(queued[1]?.text).toBe("带附件的排队跟进");
    expect(queued[1]?.attachments?.map((a) => a.name)).toEqual(["queued-log.txt"]);

    // 3) User types a NEW unsent draft + NEW attachment F3 while Q1/Q2 are waiting
    composerDraft.set("尚未发送的新草稿");
    composerAttachments.set([
      { id: "att-unsent", name: "unsent-draft.md", remotePath: "uploads/unsent-draft.md", size: 99, mimeType: "text/markdown" },
    ]);

    stopStreaming();
    expect(queuedMessagesBySession()["sess-att-only"]?.length).toBe(2);
    resumeQueuedDrain("sess-att-only");
    expect(composerDraft()).toBe("尚未发送的新草稿");
    expect(composerAttachments().map((a) => a.name)).toEqual(["unsent-draft.md"]);
    const userMsgsAfterQ1 = (messagesBySession()["sess-att-only"] ?? []).filter((m) => m.role === "user");
    expect(userMsgsAfterQ1[userMsgsAfterQ1.length - 1]?.content).toBe("[附件: uploads/queued-only.png (128 B)]");

    // 4) While Q1 is streaming, steer with an attachment -> clears only steered attachment and formats [Steer]
    composerDraft.set("插话检查");
    composerAttachments.set([
      { id: "att-steer", name: "steer.patch", remotePath: "uploads/steer.patch", size: 42, mimeType: "text/plain" },
    ]);
    await sendSoloMessage(undefined, { delivery: "steer" });
    expect(composerDraft()).toBe("");
    expect(composerAttachments()).toEqual([]);
    const userMsgsAfterSteer = (messagesBySession()["sess-att-only"] ?? []).filter((m) => m.role === "user");
    expect(userMsgsAfterSteer[userMsgsAfterSteer.length - 1]?.content).toBe(
      "[Steer] [附件: uploads/steer.patch (42 B)]\n\n插话检查",
    );

    stopStreaming();
  });
});
