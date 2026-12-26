import { expect, test } from "nsh/test";
import { picturesNote, spokenText } from "../state/app/agentText";
import { attachPictureToComposer, picturesForModel, sentPictureNow } from "../state/app/attachedPictures";
import { attachmentPicture } from "../state/attachmentPreviews";
import { messagesBySession, sendSoloMessage } from "../state/appStore";
import { liveErrorBySession } from "../state/chatBannersStore";
import { composerAttachments } from "../state/composerDraftStore";
import { errorRetryTextBySession } from "../state/soloInteractionStore";
import { attachmentPlace } from "../transport/nodeM3/workspaceFsApi";
import { wait, withClaudeNode } from "./fixtures/claudeNode";
import { waitUntil } from "./fixtures/waitUntil";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
type Block = { type: string; text?: string; source?: { media_type: string; data: string } };

/** Files arrive when the test lets them. */
async function withFolder(run: (folder: { files: string[]; open: () => void; broken: boolean }) => Promise<void>): Promise<void> {
  const before = globalThis.fetch;
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const folder = { files: [] as string[], open, broken: false };
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("/fs/upload?")) return before(input as string, init);
    await gate;
    if (folder.broken) return new Response(JSON.stringify({ error: "disk full" }), { status: 500 });
    folder.files.push(new URL(url).searchParams.get("path")!);
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    await run(folder);
  } finally {
    globalThis.fetch = before;
  }
}

test("a picture is there at once, the message goes when its file has arrived, and Claude gets the picture itself", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    await withFolder(async (folder) => {
      await attachPictureToComposer({ name: "image.png", mime: "image/png", bytes: PNG });
      const [attachment] = composerAttachments();
      expect(attachment!.remotePath).toMatch(/^uploads\/\d+-image\.png$/);
      expect(attachmentPicture(attachment!.id)).toContain("data:image/png;base64,");
      expect(folder.files.length).toBe(0);

      void sendSoloMessage("What is this?");
      await waitUntil(() => Boolean(messagesBySession()[lead.id]?.some((message) => message.role === "user")), {
        label: "user message recorded before upload finishes",
      });
      await wait(20);
      const said = messagesBySession()[lead.id]!.find((message) => message.role === "user")!;
      expect(said.attachedFiles?.[0]?.remotePath).toBe(attachment!.remotePath);
      expect(sentPictureNow(lead.id, attachment!.remotePath)).toBe(attachmentPicture(attachment!.id));
      expect(agents.flatMap((agent) => agent.heard).length).toBe(0);

      folder.open();
      await waitUntil(() => folder.files.length === 1 && (agents[0]?.heard.length ?? 0) >= 1, {
        label: "upload completed and picture delivered to Claude",
      });
      expect(folder.files.join()).toBe(attachment!.remotePath);
      const content = agents[0]!.heard[0] as unknown as Block[];
      expect(content.map((block) => block.type).join()).toBe("image,text");
      expect(content[0]!.source!.media_type).toBe("image/png");
      expect(content[1]!.text!).toContain("There is no need to read their files.");
      // What the server has written down is recognised as the message that is here.
      expect(spokenText(content[1]!.text!)).toBe(said.content);
      agents[0]!.finish();
      await waitUntil(() => !(messagesBySession()[lead.id] ?? []).some((m) => m.streaming), {
        label: "initial picture turn completed",
      });
    });
  });
});

test("a file that did not arrive holds the message back; trying again sends both", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    await withFolder(async (folder) => {
      folder.broken = true;
      folder.open();
      await attachPictureToComposer({ name: "image.png", mime: "image/png", bytes: PNG });
      await sendSoloMessage("Look");
      await waitUntil(() => Boolean(liveErrorBySession()[lead.id]?.message?.includes("disk full")), {
        label: "upload failure surfaced on session",
      });
      expect(agents.flatMap((agent) => agent.heard).length).toBe(0);
      expect(liveErrorBySession()[lead.id]?.message).toContain("disk full");
      folder.broken = false;
      await sendSoloMessage(errorRetryTextBySession()[lead.id]!, { sessionId: lead.id, independent: true, reuseTrailingUserTurn: true });
      await waitUntil(() => folder.files.length === 1 && Array.isArray(agents.at(-1)?.heard[0]), {
        label: "retry uploaded picture and sent to Claude",
      });
      expect(folder.files.length).toBe(1);
      expect(Array.isArray(agents.at(-1)!.heard[0])).toBe(true);
      expect(messagesBySession()[lead.id]!.filter((message) => message.role === "user").length).toBe(1);
      agents.at(-1)!.finish();
      await waitUntil(() => !(messagesBySession()[lead.id] ?? []).some((m) => m.streaming), {
        label: "retry picture turn completed",
      });
    });
  });
});

test("two files of the same name get places of their own", () => {
  const places = [1, 2, 3].map(() => attachmentPlace("awb://proj", "image.png"));
  expect(new Set(places).size).toBe(3);
});

test("a message without pictures says nothing of them", async () => {
  expect((await picturesForModel("nobody", [{ name: "a.txt", remotePath: "uploads/a.txt" }])).pictures.length).toBe(0);
  expect(spokenText(`Hello\n\n${picturesNote(["image.png"])}`)).toBe("Hello");
});
