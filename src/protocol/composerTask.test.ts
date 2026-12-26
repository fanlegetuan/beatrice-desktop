/** A side chat has the composer of the open task for itself: its own draft, menus and editor. */
import { expect, test } from "nsh/test";
import { appendComposerQuoteChip, insertComposerMentionChip } from "../components/new-chat/composerEditorCommands";
import { openTaskComposer } from "../components/new-chat/composerTask";
import { sendSideChat, sideChatComposer } from "../features/right-sidebar/sidechat/sideChatActions";
import { acceptOpenComposerPalette, stepOpenComposerPalette } from "../features/solo/ComposerPalettes";
import { activeSessionId, activeWorkspaceId, connectionMode, credentials, messagesBySession, sendSoloMessage, sessions, workspaces } from "../state/appStore";
import { putBack } from "../state/app/attachedPictures";
import { appendAttachmentToSessionDraft, composerDraft, getSessionComposerDraft, resetAllSessionComposerDrafts, saveSessionComposerDraft } from "../state/composerDraftStore";
import { composerSlashOpen } from "../state/m3Store";
import type { SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

async function beside(run: () => Promise<void> | void): Promise<void> {
  const before = [workspaces(), sessions(), activeWorkspaceId(), activeSessionId(), messagesBySession(), connectionMode(), credentials()] as const;
  const task = (id: string, more: Partial<SoloSessionItem> = {}) => ({ id, workspaceId: "w", title: id, engine: "claude-code", model: "m", permissionMode: "default", updatedAt: 1, ...more }) as SoloSessionItem;
  workspaces.set([{ id: "w", name: "w", rootUri: "awb://w", kind: "awb" }] as SoloWorkspaceItem[]);
  sessions.set([task("host"), task("side", { sideChat: { hostSessionId: "host" } })]);
  messagesBySession.set({ host: [], side: [] });
  activeWorkspaceId.set("w");
  activeSessionId.set("host");
  connectionMode.set("demo");
  resetAllSessionComposerDrafts();
  try {
    await run();
  } finally {
    resetAllSessionComposerDrafts();
    workspaces.set(before[0]);
    sessions.set(before[1]);
    activeWorkspaceId.set(before[2]);
    activeSessionId.set(before[3]);
    messagesBySession.set(before[4]);
    connectionMode.set(before[5]);
    credentials.set(before[6]);
  }
}

test("its menus and its draft are its own", () =>
  beside(() => {
    const side = sideChatComposer("side");
    expect(sideChatComposer("side")).toBe(side);
    expect([side.main, side.id(), side.session()?.id, side.workspace()?.id]).toEqual([false, "side", "side", "w"]);
    composerDraft.set("for the task");
    side.draft.set("/he");
    side.slashOpen.set(true);
    expect(composerSlashOpen()).toBe(false);
    expect(stepOpenComposerPalette(openTaskComposer, 1)).toBe(false);
    expect(stepOpenComposerPalette(side, 1)).toBe(true);
    expect(acceptOpenComposerPalette(side)).toBe(true);
    expect([side.slashOpen(), side.draft().startsWith("/help "), composerDraft()]).toEqual([false, true, "for the task"]);

    side.draft.set("see @re");
    insertComposerMentionChip({ kind: "file", label: "readme.md", path: "docs/readme.md" }, "@", side);
    expect(side.draft()).toBe("see @docs/readme.md ");
    appendComposerQuoteChip({ text: "a passage", sourceRole: "assistant" } as Parameters<typeof appendComposerQuoteChip>[0], side);
    expect(side.draft().includes("a passage")).toBe(true);
    expect(composerDraft()).toBe("for the task");
  }));

test("sending and its commands leave the draft of the open task alone", () =>
  beside(async () => {
    const side = sideChatComposer("side");
    composerDraft.set("for the task");
    appendAttachmentToSessionDraft("host", { id: "a", name: "a.txt", remotePath: "uploads/a.txt", size: 1, mimeType: "text/plain" });
    side.draft.set("/pwd");
    await sendSideChat("side");
    expect(messagesBySession().side?.at(-1)?.systemCard?.cardType).toBe("pwd");
    expect(messagesBySession().host).toEqual([]);
    side.draft.set("/plan");
    await sendSideChat("side");
    expect(sessions().map((task) => Boolean(task.planModeEnabled))).toEqual([false, true]);
    expect([side.draft(), composerDraft(), getSessionComposerDraft("host")?.attachments.length]).toEqual(["", "for the task", 1]);
  }));

const picture = { id: "p", name: "p.png", remotePath: "uploads/p.png", size: 3, mimeType: "image/png" };
const strokes = [[{ x: 0, y: 0 }]];

test("a message whose picture could not be drawn is back where it was written, before what was written since", () =>
  beside(async () => {
    // It cannot be read.
    const draft = { text: "look", docJson: null, hasAtomChips: false, attachments: [{ ...picture, remotePath: "", drawing: { source: "data:image/png,%", strokes: [] } }] };
    saveSessionComposerDraft("host", draft);
    await sendSoloMessage();
    expect([messagesBySession().host, getSessionComposerDraft("host")]).toEqual([[], draft]);
    putBack("host", { text: "first", docJson: null, hasAtomChips: false, attachments: [picture] });
    expect([getSessionComposerDraft("host")?.text, getSessionComposerDraft("host")?.attachments.map((one) => Boolean(one.drawing))]).toEqual(["first\n\nlook", [false, true]]);
  }));

test("what is written while a picture is on its way stays; the message keeps what was drawn", () =>
  beside(async () => {
    const drawn = { before: "uploads/p.png", strokes };
    // Taken back before it was sent, but the picture is in the folder already.
    const waits = { ...picture, id: "q", remotePath: "", drawing: { source: "data:image/png;base64,AAEC", strokes: [], stored: "uploads/q.png" } };
    saveSessionComposerDraft("host", { text: "look", docJson: null, hasAtomChips: false, attachments: [{ ...picture, drawn }, waits] });
    const sending = sendSoloMessage();
    expect(getSessionComposerDraft("host")).toBe(null);
    composerDraft.set("next");
    await sending;
    const [message] = messagesBySession().host ?? [];
    expect([message?.userPromptText, message?.attachedFiles?.map((file) => [file.remotePath, file.drawn?.before])]).toEqual(["look", [["uploads/p.png", "uploads/p.png"], ["uploads/q.png", undefined]]]);
    expect(composerDraft()).toBe("next");
  }));
