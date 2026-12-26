/**
 * [INPUT]:  Events of team chats as the server keeps and sends them.
 * [OUTPUT]: The replies read from them, the rows made of them, and how they are fetched and followed.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import { expect, test } from "nsh/test";
import { waitUntil } from "./fixtures/waitUntil";
import { groupSummary, splitAnswer, timelineOf, type GroupItem } from "../features/solo/workGroupModel";
import { createChatRows } from "../features/team/chatRows";
import { runStatusText } from "../features/team/ChatRunStatus";
import { suggestedReply } from "../features/team/SuggestedReply";
import { changeRunFiles } from "../features/team/teamChatCommands";
import { codexPicture, generatedPaths, imagesIn, withoutImages } from "../agent/toolImages";
import { connectionMode, credentials } from "../state/appStore";
import { toolImageData } from "../state/toolImageStore";
import { chatFileFor } from "../state/teamP2/chatFileStore";
import { ConversationReplies } from "../state/teamP2/conversationReplies";
import { chatCallSeq, chatChangesOf, chatRepliesOf, loadChatConversation, resetChatConversations, takeChatEvent } from "../state/teamP2/chatConversationStore";
import { fetchChatFile, type TeamRawConversationEvent } from "../transport/teamP2/chatApi";
import { createSseParser } from "../transport/team/core";
import type { AwbSessionCredentials, TeamChatMessage } from "../transport/types";

const CREDS: AwbSessionCredentials = { controlPlaneUrl: "https://cp.test", nodeUrl: "https://node.test", nodeId: "n-1", userId: "u-1", username: "me", displayName: "Me", nodeAccessToken: "t", nodeExpiresAt: Date.now() + 3_600_000 };
const START = Date.parse("2026-12-23T13:27:00Z");

/** `second` is when it came. */
const raw = (seq: number, second: number, event: Record<string, unknown>, more: Partial<TeamRawConversationEvent> = {}): TeamRawConversationEvent => ({
  chat_id: "c-1", run_id: "r-1", engine: "claude", seq, run_seq: seq, generation: "g-1", direction: "inbound", event, created_at: new Date(START + second * 1000).toISOString(), ...more,
});
const block = (value: Record<string, unknown>) => ({ type: "assistant", uuid: "a", message: { content: [value] } });
const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const CLAUDE = [
  raw(1, 0, { type: "team_run_started", model: "claude" }),
  raw(2, 1, { type: "user", uuid: "u", message: { content: "Make two files" } }, { direction: "outbound" }),
  raw(3, 5, block({ type: "tool_use", id: "t-1", name: "mcp__beatrice_docs__make_docx", input: { title: "Test" } })),
  raw(4, 9, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t-1", content: "ok" }] } }),
  raw(5, 18, delta("Both are ")),
  raw(6, 18, delta("made.")),
  raw(7, 19, block({ type: "text", text: "Both are made." })),
  raw(8, 19, { type: "team_run_finished", status: "completed" }),
];
const message = (more: Partial<TeamChatMessage>): TeamChatMessage => ({ id: "m-2", chat_id: "c-1", role: "assistant", author_name: "", content: "Both are made.", run_id: "r-1", created_at: "2026-12-23T13:27:19Z", ...more });

test("the events of Claude become a reply with its work, its times and its text only once", () => {
  const conversation = new ConversationReplies("c-1");
  conversation.add(CLAUDE.slice(0, 6));
  expect(conversation.replies().get("r-1")!.streaming).toBe(true);
  expect(conversation.replies().get("r-1")!.content).toBe("Both are made.");
  conversation.add(CLAUDE.slice(6));
  const reply = conversation.replies().get("r-1")!;
  expect([reply.content, reply.streaming, reply.toolCalls?.length]).toEqual(["Both are made.", false, 1]);
  const { work, answer } = splitAnswer(timelineOf(reply));
  expect(answer.map((part) => part.text)).toEqual(["Both are made."]);
  expect((work[0] as GroupItem).durationMs).toBe(18_000);
  expect(groupSummary(work[0] as GroupItem)).toContain("18");
});

test("of Codex only the root thread speaks; its messages are parted and its changes kept", () => {
  const codex = (seq: number, event: Record<string, unknown>, more: Partial<TeamRawConversationEvent> = {}) => raw(seq, seq, event, { engine: "codex", ...more });
  const conversation = new ConversationReplies("c-1");
  conversation.add([
    codex(1, { id: 1, method: "thread/start", params: {} }, { direction: "outbound" }),
    codex(2, { id: 1, result: { thread: { id: "root" } } }),
    codex(3, { method: "item/started", params: { threadId: "root", item: { id: "x", type: "commandExecution", command: "ls" } } }),
    codex(4, { method: "item/completed", params: { threadId: "root", item: { id: "x", type: "commandExecution", command: "ls", aggregatedOutput: "a.txt", exitCode: 0 } } }),
    codex(5, { method: "item/agentMessage/delta", params: { threadId: "child", itemId: "z", delta: "not mine" } }),
    codex(6, { method: "item/agentMessage/delta", params: { threadId: "root", itemId: "m1", delta: "One" } }),
    codex(7, { method: "item/completed", params: { threadId: "root", item: { id: "m2", type: "agentMessage", text: "Two" } } }),
    codex(8, { method: "turn/diff/updated", params: { threadId: "root", diff: "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n" } }),
  ]);
  const reply = conversation.replies().get("r-1")!;
  expect(reply.content).toBe("One\n\nTwo");
  expect(reply.toolCalls?.map((call) => call.id)).toEqual(["x"]);
  expect(conversation.changes().get("r-1")?.files.map((file) => file.path)).toEqual(["a.txt"]);
});

test("old records and rolled-back runs", () => {
  const conversation = new ConversationReplies("c-1");
  const old = (seq: number, record: Record<string, unknown>) => raw(seq, seq, { type: "team_history_message", message: record }, { run_id: "r-old" });
  conversation.add([
    old(1, { role: "user", type: "text", content: "Hi" }),
    old(2, { type: "tool_use", tool: "Read", call_id: "c", input: { file_path: "a" } }),
    old(3, { type: "tool_result", call_id: "c", output: "text" }),
    raw(4, 4, delta("gone")),
    raw(5, 5, { type: "team_branch_reset", cutoff_seq: 4, mode: "before", anchor_run_id: "r-1" }),
  ]);
  expect([...conversation.replies().keys()]).toEqual(["r-old"]);
  const reply = conversation.replies().get("r-old")!;
  expect([reply.content, reply.streaming, reply.toolCalls?.[0]?.name, reply.toolCalls?.[0]?.output]).toEqual(["", false, "Read", "text"]);
});

test("rows: the server's entries with the work of the engine, what is written now last, dismissed failures not at all", () => {
  const conversation = new ConversationReplies("c-1");
  conversation.add(CLAUDE);
  const rows = createChatRows();
  const asked = message({ id: "m-1", role: "user", content: "Ask [@Ann](mention://member/u-2)" });
  const first = rows([asked, message({})], conversation.replies(), null);
  expect(first.messages.map((row) => [row.id, row.content])).toEqual([["m-1", "Ask @Ann"], ["m-2", "Both are made."]]);
  expect(first.messages[1]!.toolCalls?.length).toBe(1);
  // Nothing changed: the same objects, so that nothing is drawn again.
  const second = rows([{ ...asked }, message({})], conversation.replies(), null);
  expect(second.messages[1]).toBe(first.messages[1]);

  const live = rows([asked], conversation.replies(), "r-1");
  expect(live.messages.map((row) => [row.id, Boolean(row.streaming)])).toEqual([["m-1", false], ["run:r-1", true]]);
  // Without events the text of the entry is all there is.
  expect(rows([message({ run_id: "r-9" })], conversation.replies(), null).messages[0]!.content).toBe("Both are made.");
  const failed = message({ failure_reason: "quota", content: "No quota", run_id: "r-9" });
  expect(rows([failed], new Map(), null).messages[0]!.content).toBe("");
  expect(rows([{ ...failed, failure_dismissed: true }], new Map(), null).messages).toEqual([]);
});

test("events are read page by page, then followed as they come; a gap is read again", async () => {
  resetChatConversations();
  const asked: number[] = [];
  let known = CLAUDE.slice(0, 4);
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    // What a finished run used is asked for on its own.
    if (!String(input).includes("after_seq=")) return new Response(JSON.stringify({ runs: [] }), { status: 200 });
    const after = Number(/after_seq=(\d+)/.exec(String(input))?.[1]);
    asked.push(after);
    const events = known.filter((event) => event.seq > after).slice(0, 3);
    return new Response(JSON.stringify({ events, next_cursor: events.at(-1)?.seq ?? after, high_watermark: known.at(-1)!.seq, generation: "g-1", revision: 1 }), { status: 200 });
  }) as typeof fetch;
  try {
    expect(takeChatEvent(CLAUDE[4] as never)).toBe(false);
    await loadChatConversation(CREDS, "c-1");
    expect(asked).toEqual([0, 3]);
    expect(chatRepliesOf("c-1").get("r-1")!.toolCalls?.[0]?.output).toBe("ok");
    expect(takeChatEvent(CLAUDE[4] as never)).toBe(true);
    await waitUntil(() => chatRepliesOf("c-1").get("r-1")?.content === "Both are ", { label: "delta applied" });
    expect(chatRepliesOf("c-1").get("r-1")!.content).toBe("Both are ");
    expect(asked.length).toBe(2);
    // The sixth is missing.
    known = CLAUDE;
    expect(takeChatEvent(CLAUDE[6] as never)).toBe(true);
    await waitUntil(() => asked.length >= 3 && chatRepliesOf("c-1").get("r-1")?.streaming === false, {
      label: "missing event fetched and stream ended",
    });
    expect(asked.slice(2)).toEqual([5]);
    expect(chatRepliesOf("c-1").get("r-1")!.streaming).toBe(false);
  } finally {
    globalThis.fetch = real;
    resetChatConversations();
  }
});

test("a reply suggests an answer unless something runs or it failed", () => {
  const last = message({ quick_actions: [{ label: "", prompt: "Thanks" }] });
  expect(suggestedReply([last], false)).toBe("Thanks");
  expect(suggestedReply([last], true)).toBe("");
  expect(suggestedReply([{ ...last, failure_reason: "x" }], false)).toBe("");
});

const DIFF = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n";
const PNG = "iVBORw0KGgoAAAA";

test("pictures are taken out of what a tool gave back; those that were asked for are marked", () => {
  const blocks = [{ type: "text", text: "Here" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }, { type: "image", mimeType: "image/svg+xml", data: "PHN2Zz4=" }];
  expect(imagesIn(blocks)).toEqual([{ src: `data:image/png;base64,${PNG}` }]);
  expect(imagesIn([{ type: "inputImage", imageUrl: "https://x.test/a.png" }, "text"])).toEqual([{ src: "https://x.test/a.png" }]);
  expect(withoutImages(blocks).length).toBe(2);
  expect(generatedPaths("mcp__beatrice_image__image_generate", '{"paths":["/w/a.png","b"]}\nDone')).toEqual([{ src: "/w/a.png", delivered: true }]);
  expect(generatedPaths("Bash", '{"paths":["/w/a.png"]}')).toEqual([]);
  expect(codexPicture({ result: PNG, savedPath: "/w/a.png" })).toEqual([{ src: `data:image/png;base64,${PNG}`, delivered: true }]);
  expect(codexPicture({ savedPath: "/w/a.png" })).toEqual([{ src: "/w/a.png", delivered: true }]);
});

test("a picture in a result stays out of the text and is kept by name", () => {
  const conversation = new ConversationReplies("c-1");
  conversation.add([
    raw(1, 0, block({ type: "tool_use", id: "t-1", name: "Read", input: { file_path: "/w/a.png" } })),
    raw(2, 1, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t-1", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }] }] } }),
  ]);
  const call = conversation.replies().get("r-1")!.toolCalls![0]!;
  expect(call.output).toBe("");
  expect(call.images?.length).toBe(1);
  expect(toolImageData(call.images![0]!.src)).toBe(`data:image/png;base64,${PNG}`);
});

test("what a run changed can be taken back turn by turn while the server allows it; each turn names the state it is in", async () => {
  resetChatConversations();
  const state = (seq: number, turn: string, workspace: string) => raw(seq, seq, { type: "team_turn_change_state", native_turn_id: turn, record_id: turn, digest: "d", workspace_state: workspace, is_reversible: true, incomplete_reasons: [] });
  const set = (seq: number, turn: string, diff: string) => raw(seq, seq, { type: "team_turn_change_set", native_turn_id: turn, cwd: "/w", diff, isComplete: true });
  const known = [raw(1, 0, { type: "team_run_started" }), set(2, "n-1", DIFF), state(3, "n-1", "applied"), set(4, "n-2", DIFF.replaceAll("a.txt", "b.txt")), state(5, "n-2", "applied")];
  const commands: Array<Record<string, unknown>> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input);
    if (init?.method === "POST" && url.endsWith("/commands")) {
      const body = JSON.parse(init.body!) as { change_set: { native_turn_id: string }; expected_revision: number };
      commands.push(body);
      known.push(state(known.length + 1, body.change_set.native_turn_id, "undone"));
      return new Response(JSON.stringify({ command_id: "x", status: "completed", revision: body.expected_revision + 1, generation: "g-1" }), { status: 200 });
    }
    const after = Number(/after_seq=(\d+)/.exec(url)?.[1]);
    return new Response(JSON.stringify({ events: known.filter((event) => event.seq > after), next_cursor: known.length, high_watermark: known.length, generation: "g-1", revision: 1 + commands.length }), { status: 200 });
  }) as typeof fetch;
  connectionMode.set("real");
  credentials.set(CREDS);
  try {
    await loadChatConversation(CREDS, "c-1");
    const before = chatChangesOf("c-1").get("r-1")!;
    expect([before.files.map((file) => file.path), before.reversible, before.undone]).toEqual([["a.txt", "b.txt"], true, false]);
    expect((await changeRunFiles("c-1", "r-1", true)).ok).toBe(true);
    // The last turn first.
    expect(commands.map(({ type, change_set: turn, action, expected_state: at, expected_revision: revision }) => [type, (turn as { native_turn_id: string }).native_turn_id, action, at, revision])).toEqual([
      ["turn_change", "n-2", "undo", "applied", 1],
      ["turn_change", "n-1", "undo", "applied", 2],
    ]);
    expect(chatChangesOf("c-1").get("r-1")!.undone).toBe(true);
  } finally {
    globalThis.fetch = real;
    connectionMode.set("demo");
    credentials.set(null);
    resetChatConversations();
  }
});

test("a path in a reply stands for the copy its call made; it is read with a ticket for the folder of the chat", async () => {
  resetChatConversations();
  const media = (seq: number, path: string) => raw(seq, seq, { type: "team_media", source_path: "/w/a.md", path, mime: "text/plain", blob_id: null });
  const known = [
    raw(1, 0, block({ type: "tool_use", id: "t-1", name: "Read", input: { file_path: "/w/a.md" } })), media(2, "/chat/1.md"),
    raw(3, 3, block({ type: "tool_use", id: "t-2", name: "Read", input: { file_path: "/w/a.md" } })), media(4, "/chat/2.md"),
  ];
  const asked: Array<[string, string | undefined, string | undefined]> = [];
  let ticket: Record<string, unknown> = { node: { id: "n", url: "https://other-node.test" }, token: "chat-ticket", root: "/chat", path: "/chat/1.md" };
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
    const url = String(input);
    if (url.includes("/events")) return new Response(JSON.stringify({ events: known, next_cursor: 4, high_watermark: 4, generation: "g-1", revision: 1 }), { status: 200 });
    asked.push([url, init?.headers?.Authorization, init?.body]);
    return url.endsWith("/file-access") ? new Response(JSON.stringify(ticket), { status: 200 }) : new Response("# Hi", { status: 200 });
  }) as typeof fetch;
  try {
    await loadChatConversation(CREDS, "c-1");
    expect(chatFileFor("c-1", "r-1", "/w/a.md", chatCallSeq("c-1", "r-1", "t-1"))?.path).toBe("/chat/1.md");
    expect(chatFileFor("c-1", "r-1", "/w/a.md", chatCallSeq("c-1", "r-1", "t-2"))?.path).toBe("/chat/2.md");
    expect(chatFileFor("c-1", "r-1", "/w/a.md")?.path).toBe("/chat/2.md");
    expect(chatFileFor("c-1", "r-1", "/w/other.md")).toBe(undefined);
    expect(new TextDecoder().decode(await fetchChatFile(CREDS, "c-1", "/chat/1.md"))).toBe("# Hi");
    expect(asked[0]![2]).toBe(JSON.stringify({ path: "/chat/1.md" }));
    expect(asked[1]!.slice(0, 2)).toEqual(["https://other-node.test/fs/download?path=%2Fchat%2F1.md", "Bearer chat-ticket"]);
    // Nothing outside the folder of the chat is asked for.
    ticket = { ...ticket, path: "/etc/passwd" };
    await fetchChatFile(CREDS, "c-1", "/chat/1.md").then(() => expect("read").toBe("refused"), () => undefined);
    expect(asked.length).toBe(3);
  } finally {
    globalThis.fetch = real;
    resetChatConversations();
  }
});

test("a picture an employee made comes whole through the stream of events and is in the reply; meanwhile its line says what is done", () => {
  const codex = (seq: number, event: Record<string, unknown>) => raw(seq, seq, event, { engine: "codex" });
  const item = (more: Record<string, unknown>) => ({ params: { threadId: "root", item: { id: "p", type: "imageGeneration", ...more } } });
  const events = [
    codex(1, { id: 1, result: { thread: { id: "root" } } }),
    codex(2, { method: "item/completed", params: { threadId: "root", item: { id: "m", type: "agentMessage", text: "我会生成" } } }),
    codex(3, { method: "item/started", ...item({ status: "", result: "" }) }),
    codex(4, { method: "item/completed", ...item({ status: "completed", result: `iVBOR${"A".repeat(3_000_000)}` }) }),
    codex(5, { type: "team_run_finished", status: "completed" }),
  ];
  const conversation = new ConversationReplies("c-1");
  const reply = () => conversation.replies().get("r-1");
  const status = () => runStatusText("starting", null, reply());
  const said: string[] = [status()];
  const read = createSseParser((frame) => {
    conversation.add([(frame as unknown as { payload: TeamRawConversationEvent }).payload]);
    said.push(status());
  });
  const wire = events.map((payload) => `data: ${JSON.stringify({ type: "chat:engine_event", payload })}\n\n`).join("");
  for (let at = 0; at < wire.length; at += 16_384) read(wire.slice(at, at + 16_384));
  expect(said).toEqual(["正在启动", "正在启动", "正在生成…", "正在生成图片…", "正在生成…", "正在启动"]);
  const [picture] = reply()!.toolCalls![0]!.images!;
  expect([picture!.delivered, toolImageData(picture!.src)?.length]).toEqual([true, 3_000_027]);
});
