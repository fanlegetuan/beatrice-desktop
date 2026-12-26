import { expect, test } from "nsh/test";
import { attachPictureToComposer } from "../state/app/attachedPictures";
import { beginQueueEdit, cancelQueueEdit, saveQueueEdit } from "../state/app/queueEdit";
import { appendAttachmentToSessionDraft, captureComposerDraftToken, composerAttachments, composerDocJson, composerDraft, getSessionComposerDraft, isComposerDraftTokenCurrent } from "../state/composerDraftStore";
import { editLastUserMessageAndResend, isStreaming, messagesBySession, resumeQueuedDrain, sendSoloMessage, stopStreaming } from "../state/appStore";
import { moveQueuedMessage, queueEditOf, queuePausedBySession, queuedMessagesBySession, removeQueuedMessage } from "../state/soloInteractionStore";
import { resolvePendingQueueRowMeta } from "../state/models/worktreeQueueModel";
import { wait, withClaudeNode } from "./fixtures/claudeNode";
import { waitUntil } from "./fixtures/waitUntil";

const file = (name: string) => ({ id: name, name, remotePath: `uploads/${name}`, size: 1, mimeType: "text/plain" });
const waiting = (id: string) => (queuedMessagesBySession()[id] ?? []).map((item) => item.text);
const said = (id: string) => messagesBySession()[id]!.filter((message) => message.role === "user").map((message) => message.userPromptText ?? message.content);

/** A turn runs and `texts` wait for it. */
const withQueue = (texts: readonly string[], run: Parameters<typeof withClaudeNode>[0]) =>
  withClaudeNode(async (node) => {
    void sendSoloMessage("Begin");
    await waitUntil(() => isStreaming() && node.agents.length > 0, { label: "initial turn streaming" });
    expect(isStreaming()).toBe(true);
    for (const text of texts) {
      composerDraft.set(text);
      await sendSoloMessage(undefined, { delivery: "queue" });
    }
    expect(waiting(node.lead.id)).toEqual(texts);
    await run(node);
  });

test("a queued message is edited in the composer, whose own draft waits meanwhile", () =>
  withQueue(["first", "second"], async ({ agents, lead }) => {
    const [first, second] = queuedMessagesBySession()[lead.id]!;
    composerDraft.set("something new");
    appendAttachmentToSessionDraft(lead.id, file("mine.txt"));
    const token = captureComposerDraftToken(lead.id);

    beginQueueEdit(lead.id, second!.id);
    expect([composerDraft(), composerAttachments().length]).toEqual(["second", 0]);
    // One at a time.
    beginQueueEdit(lead.id, first!.id);
    expect(queueEditOf(lead.id)?.id).toBe(second!.id);
    // A file that was picked before belongs to the message it was picked for.
    expect(isComposerDraftTokenCurrent(token)).toBe(true);
    appendAttachmentToSessionDraft(token.key, file("late.txt"));
    expect(composerAttachments().length).toBe(0);

    composerDraft.set("second, changed");
    composerAttachments.set([file("added.txt")]);
    await sendSoloMessage("second, changed", { fromComposer: true });
    expect(waiting(lead.id)).toEqual(["first", "second, changed"]);
    expect(queuedMessagesBySession()[lead.id]![1]!.attachments?.map((item) => item.name)).toEqual(["added.txt"]);
    expect([queueEditOf(lead.id), composerDraft(), composerAttachments().map((item) => item.name).join()]).toEqual([null, "something new", "mine.txt,late.txt"]);

    beginQueueEdit(lead.id, second!.id);
    expect([composerDraft(), composerAttachments().length]).toEqual(["second, changed", 1]);
    const edited = captureComposerDraftToken(lead.id);
    composerDraft.set("never mind");
    cancelQueueEdit(lead.id);
    expect(waiting(lead.id)).toEqual(["first", "second, changed"]);
    expect(composerDraft()).toBe("something new");
    expect(isComposerDraftTokenCurrent(edited)).toBe(false);

    // Nothing is no message.
    beginQueueEdit(lead.id, first!.id);
    composerDraft.set("  ");
    await saveQueueEdit(lead.id);
    expect(queueEditOf(lead.id)?.id).toBe(first!.id);
    cancelQueueEdit(lead.id);
    expect(getSessionComposerDraft(lead.id)?.text).toBe("something new");
    stopStreaming(lead.id);
    for (const item of queuedMessagesBySession()[lead.id]!) removeQueuedMessage(lead.id, item.id);
    agents[0]!.finish();
  }));

test("the next message is not sent while it is edited, and goes once that is done", () =>
  withQueue(["next"], async ({ agents, lead }) => {
    beginQueueEdit(lead.id, queuedMessagesBySession()[lead.id]![0]!.id);
    agents[0]!.finish();
    await waitUntil(() => !isStreaming(), { label: "first turn ended while editing queue" });
    await wait(60);
    expect([isStreaming(), waiting(lead.id).join()]).toEqual([false, "next"]);
    composerDraft.set("next, changed");
    await sendSoloMessage();
    await waitUntil(() => waiting(lead.id).length === 0 && said(lead.id).length === 2, { label: "edited queued message drained" });
    expect(waiting(lead.id).length).toBe(0);
    expect(said(lead.id)).toEqual(["Begin", "next, changed"]);
    agents.at(-1)!.finish();
    await wait();
  }));

test("a message from elsewhere takes nothing along that belongs to the edited one", () =>
  withQueue(["next"], async ({ agents, lead }) => {
    beginQueueEdit(lead.id, queuedMessagesBySession()[lead.id]![0]!.id);
    await attachPictureToComposer({ name: "image.png", mime: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]) });
    expect(composerAttachments().length).toBe(1);
    await sendSoloMessage("from a button", { delivery: "queue" });
    expect(waiting(lead.id)).toEqual(["next", "from a button"]);
    expect(queuedMessagesBySession()[lead.id]![1]!.attachments).toBe(undefined);
    expect([queueEditOf(lead.id)?.text, composerAttachments().length]).toEqual(["next", 1]);
    cancelQueueEdit(lead.id);
    stopStreaming(lead.id);
    for (const item of queuedMessagesBySession()[lead.id]!) removeQueuedMessage(lead.id, item.id);
    agents[0]!.finish();
  }));

test("chips come back when a queued message is edited", () =>
  withQueue([], async ({ agents, lead }) => {
    const docJson = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "see it" }] }] };
    composerDraft.set("see it ");
    composerDocJson.set(docJson);
    await sendSoloMessage("see it ", { fromComposer: true, delivery: "queue" });
    const [item] = queuedMessagesBySession()[lead.id]!;
    expect(item!.text).toBe("see it");
    beginQueueEdit(lead.id, item!.id);
    expect(composerDocJson()).toEqual(docJson);
    cancelQueueEdit(lead.id);
    // A tool wrote another text.
    queuedMessagesBySession.set({ [lead.id]: [{ ...item!, text: "see that" }] });
    beginQueueEdit(lead.id, item!.id);
    expect([composerDraft(), composerDocJson()]).toEqual(["see that", null]);
    cancelQueueEdit(lead.id);
    stopStreaming(lead.id);
    removeQueuedMessage(lead.id, item!.id);
    agents[0]!.finish();
  }));

test("queued messages change places, and a queue that was emptied is not paused", () =>
  withQueue(["a", "b", "c"], async ({ agents, lead }) => {
    const idOf = (text: string) => queuedMessagesBySession()[lead.id]!.find((item) => item.text === text)!.id;
    const moved = (text: string, before: number) => {
      moveQueuedMessage(lead.id, idOf(text), before);
      return waiting(lead.id).join("");
    };
    expect([moved("a", 3), moved("a", 0), moved("b", 1), moved("b", 2), moved("c", 1), moved("b", 0)]).toEqual(["bca", "abc", "abc", "abc", "acb", "bac"]);
    stopStreaming(lead.id);
    expect(queuePausedBySession()[lead.id]).toBe(true);
    for (const text of ["a", "b", "c"]) removeQueuedMessage(lead.id, idOf(text));
    expect(queuePausedBySession()[lead.id]).toBe(false);
    resumeQueuedDrain(lead.id);
    agents[0]!.finish();
    await wait();
  }));

test("a row keeps the lines of its message; the small list shows it in one", () => {
  const meta = resolvePendingQueueRowMeta({ id: "q", text: "> <!-- cindy-composer-quote -->\n> quoted\n\none\ntwo", createdAt: 0 });
  expect(meta.body).toContain("one\ntwo");
  expect(meta.displayText).toBe("> quoted one two");
});

test("a message that is edited and sent again keeps its files, and the composer what is written there", () =>
  withClaudeNode(async ({ agents, lead }) => {
    composerDraft.set("Compare them");
    composerAttachments.set([file("one.png"), file("two.png")]);
    void sendSoloMessage();
    await waitUntil(() => isStreaming() && agents.length > 0, { label: "initial send started" });
    agents[0]!.finish();
    await waitUntil(() => !isStreaming(), { label: "initial send finished" });
    const user = () => messagesBySession()[lead.id]!.filter((message) => message.role === "user");
    composerDraft.set("for later");

    // What waits comes first.
    queuedMessagesBySession.set({ [lead.id]: [{ id: "q", text: "waits", createdAt: 0 }] });
    let refused = "";
    await editLastUserMessageAndResend(lead.id, user()[0]!.id, "Compare both", false).catch((err: Error) => (refused = err.message));
    expect(refused).toBe("EDIT_QUEUE_NOT_EMPTY");
    removeQueuedMessage(lead.id, "q");

    void editLastUserMessageAndResend(lead.id, user()[0]!.id, "Compare both", false);
    await waitUntil(() => user().length === 1 && user()[0]!.userPromptText === "Compare both", { label: "edited message resent" });
    expect(user().length).toBe(1);
    expect(user()[0]!.userPromptText).toBe("Compare both");
    expect(user()[0]!.attachedFiles?.map((item) => item.remotePath)).toEqual(["uploads/one.png", "uploads/two.png"]);
    expect(composerDraft()).toBe("for later");
    agents.at(-1)!.finish();
    await wait();
  }));
