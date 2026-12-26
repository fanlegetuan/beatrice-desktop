/**
 * INPUT:  Production `<AppShell />` mounted via `fixtures/diff002DraftIsolationHarness.tsx` in Real mode
 *         with controllable `/fs/upload` gates, `attachFilesToComposer`, real `app.paste` (`ComposerRichInput`),
 *         and `forkSessionAtMessage`.
 * OUTPUT: Batch 5 supplemental regression suite covering every draft-isolation edge case:
 *         1. File picker (`attachFilesToComposer`): same-workspace completion (no duplicate), cross-workspace
 *            delayed completion routed strictly back to Alpha draft, and same-workspace session switch.
 *         2. File picker multi-file batch, mid-upload send invalidation (aborts remaining uploads & discards
 *            late completion), and account switch / sign-out invalidation.
 *         3. Clipboard paste (`ComposerRichInput.handlePasteFiles`): verified independently from file picker
 *            for same-workspace completion, cross-workspace delayed completion, and mid-upload send discard.
 *         4. Both fork paths (`forkSessionAtMessage`): assistant-reply fork (empty composer, 0 attachments,
 *            copied history through reply, lineage intact) and user-message fork (prefills ONLY target prompt,
 *            0 carried attachments, copies strictly before target) — preserving original unsaved text,
 *            mention chip, and attachments on return & verifying actual subsequent send payloads.
 * POS:    Permanent Batch 5 supplemental draft-isolation test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import { spokenText } from "../state/app/agentText";

interface IsolationProbe {
  userId: string | null;
  activeWorkspaceId: string;
  activeSessionId: string;
  sidebarAlphaIds: string[];
  sidebarBetaIds: string[];
  composerDraft: string;
  composerHasAtomChips: boolean;
  composerFocused: boolean;
  composerAttachments: Array<{ id: string; name: string; remotePath: string }>;
  isStreaming: boolean;
  activeMessages: Array<{ id: string; role: string; content: string }>;
  activeLineage: {
    parentSessionId: string;
    forkedAtMessageId: string;
    forkedFromResumeId: string | null;
    pendingNativeFork: boolean;
  } | null;
  pickerStatus: string;
  pendingUploads: Array<{ id: number; workspace: string; name: string }>;
  uploadLog: Array<{ workspace: string; relPath: string; name: string }>;
  sessionCreateLog: Array<{ workspace: string; title: string; serverSessionId: string }>;
  querySendLog: Array<{ sessionId: string; content: string }>;
}

const OPTS = {
  platform: "linux",
  width: 1280,
  height: 820,
  colorScheme: "dark",
} as const;

function readProbe(app: Awaited<ReturnType<typeof open>>): IsolationProbe {
  const raw = app.texts().find((t) => t.startsWith('{"userId":'));
  if (!raw) throw new Error("diff002-iso-probe not found");
  return JSON.parse(raw) as IsolationProbe;
}

test("DIFF-002 Isolation (1): File picker — same-workspace, cross-workspace delayed return, and same-workspace session switch", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", OPTS);
  await app.waitFor("id:solo-home-view");

  // 1a. Same-workspace normal completion
  await app.host.send("reset", { autoResolve: true });
  await app.waitFor("id:solo-home-view");
  const draftAlphaId = readProbe(app).activeSessionId;

  await app.host.send("pick-files", { files: [{ name: "same-ws.txt", text: "alpha" }] });
  await app.waitUntil(() => readProbe(app).pickerStatus === "done");
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["same-ws.txt"]);
  expect(readProbe(app).uploadLog.length).toBe(1);
  expect(readProbe(app).uploadLog[0].workspace).toBe("alpha-project");

  // 1b. Cross-workspace delayed completion -> Beta stays clean, Alpha draft receives it when returning
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");
  const crossAlphaId = readProbe(app).activeSessionId;
  expect(crossAlphaId).not.toBe(draftAlphaId);

  await app.type("id:solo-composer-input", "甲区未发草稿");
  await app.waitUntil(() => readProbe(app).composerDraft === "甲区未发草稿");
  await app.host.send("pick-files", { files: [{ name: "alpha-delayed.txt" }] });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);
  expect(readProbe(app).pendingUploads[0].workspace).toBe("alpha-project");

  // Switch to Beta via Home FolderPicker
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-select-ws-beta");
  await app.press("id:folder-picker-select-ws-beta");
  await app.waitUntil(() => readProbe(app).activeWorkspaceId === "ws-beta");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Release Alpha upload while on Beta -> Beta MUST stay clean
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pickerStatus === "done");
  expect(readProbe(app).activeWorkspaceId).toBe("ws-beta");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Send in Beta -> payload MUST exclude Alpha attachment
  await app.type("id:solo-composer-input", "只发给乙区");
  await app.waitUntil(() => readProbe(app).composerDraft === "只发给乙区");
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 1 && !readProbe(app).isStreaming);
  expect(readProbe(app).sessionCreateLog[0].workspace).toBe("beta-project");
  expect(spokenText(readProbe(app).querySendLog[0].content)).toBe("只发给乙区");
  expect(readProbe(app).querySendLog[0].content).not.toContain("alpha-delayed.txt");

  // Return to Alpha draft via workspace `+` -> Alpha text + delayed attachment are both waiting in Alpha!
  await app.hover("id:solo-ws-ws-alpha");
  await app.press("id:solo-ws-new-session-ws-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === crossAlphaId);
  expect(readProbe(app).composerDraft).toBe("甲区未发草稿");
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["alpha-delayed.txt"]);

  // 1c. Same-workspace session switch while uploading -> existing session stays clean, draft receives file
  await app.host.send("pick-files", { files: [{ name: "alpha-same-ws-switch.txt" }] });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);

  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pickerStatus === "done");
  expect(readProbe(app).activeSessionId).toBe("sess-existing-alpha");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Return to Alpha draft -> both Alpha attachments present, zero duplicates
  await app.press("id:solo-new-session-btn");
  await app.waitUntil(() => readProbe(app).activeSessionId === crossAlphaId);
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual([
    "alpha-delayed.txt",
    "alpha-same-ws-switch.txt",
  ]);
});

test("DIFF-002 Isolation (2): File picker — multi-file staged batch, mid-upload send waits for allSent, and account switch/sign-out", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", OPTS);
  await app.waitFor("id:solo-home-view");

  // 2a. Multi-file background upload: pick 2 files on Alpha, switch to Beta while both uploads are in flight -> Beta stays clean
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");
  const draftAId = readProbe(app).activeSessionId;

  await app.host.send("pick-files", {
    files: [{ name: "batch-1.txt" }, { name: "batch-2.txt" }],
  });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 2 && readProbe(app).pickerStatus === "done");
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["batch-1.txt", "batch-2.txt"]);

  // Release file 1 while still on Alpha, then switch to Beta while file 2 is still in flight
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);

  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-select-ws-beta");
  await app.press("id:folder-picker-select-ws-beta");
  await app.waitUntil(() => readProbe(app).activeWorkspaceId === "ws-beta");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Release file 2 -> Beta remains empty; Alpha draft has [batch-1.txt, batch-2.txt]
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 0);
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.hover("id:solo-ws-ws-alpha");
  await app.press("id:solo-ws-new-session-ws-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === draftAId);
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["batch-1.txt", "batch-2.txt"]);

  // 2b. Mid-upload send holds delivery until `allSent()` finishes background uploads, then leaves post-send composer clean
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");

  await app.type("id:solo-composer-input", "不等上传先发送");
  await app.waitUntil(() => readProbe(app).composerDraft === "不等上传先发送");
  await app.host.send("pick-files", {
    files: [{ name: "late-after-send-1.txt" }, { name: "late-after-send-2.txt" }],
  });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 2);

  // Send while uploads are still in flight -> turn waits in `allSent()`, post-send composer clears immediately
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).isStreaming && readProbe(app).composerAttachments.length === 0);
  expect(readProbe(app).querySendLog.length).toBe(0);

  // Release both uploads -> turn completes cleanly with attachments included and post-send composer stays empty
  await app.host.send("release-next-upload");
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 1 && !readProbe(app).isStreaming);
  expect(spokenText(readProbe(app).querySendLog[0].content)).toContain("不等上传先发送");
  expect(readProbe(app).querySendLog[0].content).toContain("late-after-send-1.txt");
  expect(readProbe(app).querySendLog[0].content).toContain("late-after-send-2.txt");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // 2c. Account switch & sign-out while upload in-flight -> late completion discarded, Account B stays clean
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");

  await app.host.send("pick-files", {
    files: [{ name: "acct-a-secret-1.txt" }, { name: "acct-a-secret-2.txt" }],
  });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 2);

  await app.host.send("switch-account", { userId: "acct-b", displayName: "Account B" });
  await app.waitUntil(() => readProbe(app).userId === "acct-b");
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.host.send("release-next-upload");
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 0);
  expect(readProbe(app).userId).toBe("acct-b");
  expect(readProbe(app).composerAttachments).toEqual([]);

  // Also check sign-out mid-upload
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");
  await app.host.send("pick-files", { files: [{ name: "before-logout.txt" }] });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);
  await app.host.send("sign-out");
  await app.waitUntil(() => readProbe(app).userId === null);
  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 0);
  expect(readProbe(app).composerAttachments).toEqual([]);
});

test("DIFF-002 Isolation (3): Clipboard paste entry — same-workspace, cross-workspace delayed return, and mid-paste send discard", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", OPTS);
  await app.waitFor("id:solo-home-view");

  // 3a. Same-workspace normal paste upload via real `app.paste` on `solo-composer-input`
  await app.host.send("reset", { autoResolve: true });
  await app.waitFor("id:solo-home-view");

  await app.paste("id:solo-composer-input", { files: ["nsh.json"] });
  await app.waitUntil(() => readProbe(app).composerAttachments.length === 1);
  expect(readProbe(app).composerAttachments[0].name).toBe("nsh.json");
  expect(readProbe(app).uploadLog[0].workspace).toBe("alpha-project");

  // 3b. Cross-workspace delayed paste upload -> Beta stays clean & Beta send excludes Alpha pasted file; returning to Alpha has it!
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");
  const alphaDraftId = readProbe(app).activeSessionId;

  await app.paste("id:solo-composer-input", { files: ["nsh.json"] });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);
  expect(readProbe(app).pendingUploads[0].workspace).toBe("alpha-project");

  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-select-ws-beta");
  await app.press("id:folder-picker-select-ws-beta");
  await app.waitUntil(() => readProbe(app).activeWorkspaceId === "ws-beta");
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.host.send("release-next-upload");
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 0);
  // Wait a micro-cycle by typing in Beta and sending
  await app.type("id:solo-composer-input", "乙区不包含粘贴文件");
  await app.waitUntil(() => readProbe(app).composerDraft === "乙区不包含粘贴文件");
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 1 && !readProbe(app).isStreaming);
  expect(readProbe(app).sessionCreateLog[0].workspace).toBe("beta-project");
  expect(spokenText(readProbe(app).querySendLog[0].content)).toBe("乙区不包含粘贴文件");
  expect(readProbe(app).querySendLog[0].content).not.toContain("nsh.json");

  // Returning to Alpha draft shows the pasted file delivered to Alpha
  await app.hover("id:solo-ws-ws-alpha");
  await app.press("id:solo-ws-new-session-ws-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === alphaDraftId);
  expect(readProbe(app).composerAttachments.map((a) => a.name)).toEqual(["nsh.json"]);

  // 3c. Mid-paste send waits for `allSent()` background upload before dispatching to agent, and leaves new draft clean
  await app.host.send("reset", { autoResolve: false });
  await app.waitFor("id:solo-home-view");

  await app.type("id:solo-composer-input", "粘贴未完成先发");
  await app.waitUntil(() => readProbe(app).composerDraft === "粘贴未完成先发");
  await app.paste("id:solo-composer-input", { files: ["nsh.json"] });
  await app.waitUntil(() => readProbe(app).pendingUploads.length === 1);

  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).isStreaming && readProbe(app).composerAttachments.length === 0);
  expect(readProbe(app).querySendLog.length).toBe(0);

  await app.host.send("release-next-upload");
  await app.waitUntil(
    () =>
      readProbe(app).pendingUploads.length === 0 &&
      readProbe(app).querySendLog.length === 1 &&
      !readProbe(app).isStreaming,
  );
  expect(spokenText(readProbe(app).querySendLog[0].content)).toContain("粘贴未完成先发");
  expect(readProbe(app).querySendLog[0].content).toContain("nsh.json");
  // Trigger a harmless state read after release to confirm zero late attachment written to new draft
  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-home-view");
  expect(readProbe(app).composerAttachments).toEqual([]);
});

test("DIFF-002 Isolation (4): Assistant & User forks preserve original draft (text + mention chip + attachment), focus, history boundary, lineage, and send isolation", async () => {
  await using app = await open("./fixtures/diff002DraftIsolationHarness.tsx", OPTS);
  await app.waitFor("id:solo-home-view");

  // 4a. Assistant-reply fork (`msg-existing-2`)
  await app.host.send("reset", { autoResolve: true });
  await app.waitFor("id:solo-home-view");

  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");

  await app.type("id:solo-composer-input", "仅原会话可见 ");
  await app.host.send("insert-mention", { path: "src/App.tsx", label: "App.tsx" });
  await app.host.send("add-attachment", {
    attachment: {
      id: "att-origin-a",
      name: "origin-assistant.txt",
      remotePath: "uploads/origin-assistant.txt",
      size: 12,
      mimeType: "text/plain",
    },
  });
  await app.waitUntil(
    () =>
      readProbe(app).composerDraft.includes("仅原会话可见") &&
      readProbe(app).composerHasAtomChips === true &&
      readProbe(app).composerAttachments.length === 1,
  );
  const savedOriginDraft = readProbe(app).composerDraft;

  // Fork from assistant message `msg-existing-2` -> copies through msg-existing-2 (2 msgs), empty composer, 0 attachments, focused!
  await app.host.send("fork-at", { sessionId: "sess-existing-alpha", messageId: "msg-existing-2" });
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId.startsWith("sess-fork-") &&
      readProbe(app).composerFocused === true,
  );
  const assistantFork = readProbe(app);
  expect(assistantFork.activeMessages.length).toBe(2);
  expect(assistantFork.activeMessages[1].content).toBe("第一条助手回复");
  expect(assistantFork.activeLineage).toEqual({
    parentSessionId: "sess-existing-alpha",
    forkedAtMessageId: "msg-existing-2",
    forkedFromResumeId: "res-existing-alpha",
    pendingNativeFork: true,
  });
  expect(assistantFork.composerDraft).toBe("");
  expect(assistantFork.composerHasAtomChips).toBe(false);
  expect(assistantFork.composerAttachments).toEqual([]);

  // Send in assistant fork -> sends ONLY fork prompt, zero original draft/attachments
  await app.type("id:solo-composer-input", "助手分支追问");
  await app.waitUntil(() => readProbe(app).composerDraft === "助手分支追问");
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 1 && !readProbe(app).isStreaming);
  expect(spokenText(readProbe(app).querySendLog[0].content)).toBe("助手分支追问");
  expect(readProbe(app).querySendLog[0].content).not.toContain("origin-assistant.txt");

  // Return to original session -> restores exact text + mention chip + attachment, and sending sends original payload
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");
  const backFromAssistantFork = readProbe(app);
  expect(backFromAssistantFork.composerDraft).toBe(savedOriginDraft);
  expect(backFromAssistantFork.composerHasAtomChips).toBe(true);
  expect(backFromAssistantFork.composerAttachments.map((a) => a.name)).toEqual(["origin-assistant.txt"]);

  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 2 && !readProbe(app).isStreaming);
  expect(readProbe(app).querySendLog[1].content).toContain("uploads/origin-assistant.txt");
  expect(readProbe(app).querySendLog[1].content).toContain("仅原会话可见");
  expect(readProbe(app).querySendLog[1].content).not.toContain("助手分支追问");

  // 4b. User-message fork (`msg-existing-3`: "待改写的第二条提问")
  await app.host.send("reset", { autoResolve: true });
  await app.waitFor("id:solo-home-view");

  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");

  await app.type("id:solo-composer-input", "原会话未发草稿 ");
  await app.host.send("insert-mention", { path: "src/main.ts", label: "main.ts" });
  await app.host.send("add-attachment", {
    attachment: {
      id: "att-origin-u",
      name: "origin-user.txt",
      remotePath: "uploads/origin-user.txt",
      size: 16,
      mimeType: "text/plain",
    },
  });
  await app.waitUntil(
    () =>
      readProbe(app).composerDraft.includes("原会话未发草稿") &&
      readProbe(app).composerHasAtomChips === true &&
      readProbe(app).composerAttachments.length === 1,
  );
  const savedOriginUserForkDraft = readProbe(app).composerDraft;

  // Fork from user message `msg-existing-3` -> copies strictly BEFORE msg-existing-3 (2 msgs),
  // pre-fills ONLY "待改写的第二条提问", 0 carried attachments, focused!
  await app.host.send("fork-at", { sessionId: "sess-existing-alpha", messageId: "msg-existing-3" });
  await app.waitUntil(
    () =>
      readProbe(app).activeSessionId.startsWith("sess-fork-") &&
      readProbe(app).composerFocused === true,
  );
  const userFork = readProbe(app);
  const userForkId = userFork.activeSessionId;
  expect(userFork.activeMessages.length).toBe(2);
  expect(userFork.activeMessages[1].content).toBe("第一条助手回复");
  expect(userFork.activeLineage).toEqual({
    parentSessionId: "sess-existing-alpha",
    forkedAtMessageId: "msg-existing-3",
    forkedFromResumeId: "res-existing-alpha",
    pendingNativeFork: true,
  });
  expect(userFork.composerDraft).toBe("待改写的第二条提问");
  expect(userFork.composerHasAtomChips).toBe(false);
  expect(userFork.composerAttachments).toEqual([]);

  // Return to original session -> original text + mention chip + attachment restored intact!
  await app.press("id:solo-session-sess-existing-alpha");
  await app.waitUntil(() => readProbe(app).activeSessionId === "sess-existing-alpha");
  const backFromUserFork = readProbe(app);
  expect(backFromUserFork.composerDraft).toBe(savedOriginUserForkDraft);
  expect(backFromUserFork.composerHasAtomChips).toBe(true);
  expect(backFromUserFork.composerAttachments.map((a) => a.name)).toEqual(["origin-user.txt"]);

  // Send in original session -> sends original draft + origin-user.txt
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 1 && !readProbe(app).isStreaming);
  expect(readProbe(app).querySendLog[0].content).toContain("uploads/origin-user.txt");
  expect(readProbe(app).querySendLog[0].content).toContain("原会话未发草稿");
  expect(readProbe(app).querySendLog[0].content).not.toContain("待改写的第二条提问");

  // Switch back to user fork -> prefilled prompt still intact (0 attachments) -> send sends ONLY prefilled prompt!
  await app.press(`id:solo-session-${userForkId}`);
  await app.waitUntil(() => readProbe(app).activeSessionId === userForkId);
  expect(readProbe(app).composerDraft).toBe("待改写的第二条提问");
  expect(readProbe(app).composerAttachments).toEqual([]);

  await app.press("id:solo-send-btn");
  await app.waitUntil(() => readProbe(app).querySendLog.length === 2 && !readProbe(app).isStreaming);
  expect(spokenText(readProbe(app).querySendLog[1].content)).toBe("待改写的第二条提问");
  expect(readProbe(app).querySendLog[1].content).not.toContain("origin-user.txt");
});
