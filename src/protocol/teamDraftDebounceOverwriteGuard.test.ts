/**
 * [INPUT]: Extended Team draft fixture exercising EmployeeChatView, TeamFloatingChatPanel, TeamDockedChatPanel, and employeesChatModel
 * [OUTPUT]: Exhaustive edge tests for Batch 9 Supplemental Task B (pre/post-250ms debounce, active clear, identical retype, account switch, chat switch, new chat first send, retry requestId decoupling, multi-window ownership, and Storage reload)
 * [POS]: Protocol test suite under src/protocol/ for Batch 9 Supplemental Task B
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

const PAGE_INPUT = "id:team-chat-input";
const PAGE_SEND = "id:team-chat-send-btn";
const FLOAT_INPUT = "id:team-floating-chat-panel-input";
const FLOAT_SEND = "id:team-floating-chat-panel-send-btn";
const SPACE_ID = "space-b9-1";
const CHAT_A = "chat-b9-1";

interface SuppDraftProbe {
  b9SuppDraftProbe: true;
  userId: string | null;
  activeChatId: string;
  savedA: string | null;
  savedAPendingReqId: string | null;
  savedB: string | null;
  savedNew: string | null;
  savedCur: string | null;
  savedCurPendingReqId: string | null;
  posts: Array<{ idx: number; chatId: string; content: string; requestId: string | null }>;
  previewA: string | null;
  previewCur: string | null;
  reloadSeq: number;
  reloadedDrafts: Record<string, { content: string; pendingRequestId: string | null }>;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): SuppDraftProbe {
  const txt = app.texts().find((s) => s.startsWith('{"b9SuppDraftProbe":true'));
  if (!txt) throw new Error("b9SuppDraftProbe missing");
  return JSON.parse(txt) as SuppDraftProbe;
}

async function flushAndReload(app: Awaited<ReturnType<typeof open>>): Promise<SuppDraftProbe> {
  const prev = readProbe(app).reloadSeq;
  await app.host.send("reloadStorage", {});
  await app.waitUntil(() => readProbe(app).reloadSeq > prev);
  return readProbe(app);
}

for (const status of [200, 500] as const) {
  test(`Task B pre-250ms debounce gap: late ${status} must not overwrite new edit typed before debounce fires`, async () => {
    await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
      width: 1720,
      height: 860,
      colorScheme: "dark",
    });
    await app.waitFor(PAGE_INPUT);
    await app.type(PAGE_INPUT, "first");
    await app.press(PAGE_SEND);
    await app.waitUntil(() => readProbe(app).posts.length === 1);

    // Type immediately and resolve BEFORE the 250ms debounce timer fires.
    await app.type(PAGE_INPUT, "fast-edit");
    await app.host.send("resolvePost", { idx: 0, status, replyContent: "ok-fast" });
    await app.waitUntil(() =>
      status === 200
        ? readProbe(app).previewA === "ok-fast" && readProbe(app).savedA === "fast-edit"
        : readProbe(app).savedA === "fast-edit",
    );

    const visible = app.value(PAGE_INPUT);
    const reloaded = await flushAndReload(app);
    expect(visible).toBe("fast-edit");
    expect(reloaded.savedA).toBe("fast-edit");
    expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("fast-edit");
  }, 30000);
}

test("Task B active clear while in-flight: 500 must NOT resurrect sent text", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);
  await app.type(PAGE_INPUT, "first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);

  // User types something then actively clears input to "" (still counts as a new edit!).
  await app.type(PAGE_INPUT, "x");
  await app.clear(PAGE_INPUT);
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  // Negative settle wait verifying 500 response does not resurrect the cleared draft.
  await app.wait(400);

  const reloaded = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("");
  expect(reloaded.savedA).toBeNull();
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]).toBeUndefined();
}, 30000);

test("Task B retyping identical text while in-flight: late 200 must NOT wipe newly typed identical text", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);
  await app.type(PAGE_INPUT, "same-text");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);

  // User retypes exact same string "same-text" as a brand new edit.
  await app.type(PAGE_INPUT, "same-text");
  await app.host.send("resolvePost", { idx: 0, status: 200, replyContent: "done" });
  await app.waitUntil(() => readProbe(app).previewA === "done");
  // Negative settle wait verifying late 200 + debounce does not wipe retyped identical text.
  await app.wait(400);

  const reloaded = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("same-text");
  expect(reloaded.savedA).toBe("same-text");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("same-text");
}, 30000);

test("Task B account switch while in-flight: old account late 500/200 must NOT pollute Account B", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);
  await app.type(PAGE_INPUT, "acct-A-secret");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);

  // Switch to Account B using the exact same spaceId + chatId!
  await app.host.send("switchAccount", { userId: "u-b9-2" });
  await app.waitUntil(() => readProbe(app).userId === "u-b9-2");
  await app.type(PAGE_INPUT, "acct-B-draft");
  await app.waitUntil(() => readProbe(app).savedA === "acct-B-draft");

  // Late 500 for Account A's send arrives while on Account B.
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  // Negative settle wait verifying Account A's late 500 does not pollute Account B.
  await app.wait(400);

  const reloadedB = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("acct-B-draft");
  expect(reloadedB.savedA).toBe("acct-B-draft");
  expect(reloadedB.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("acct-B-draft");
}, 30000);

test("Task B chat switch A -> B -> A: unedited send restores on 500; edited send before 250ms flushes & stays preserved", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);

  // Case 1: Send in A, switch to B immediately without editing A, 500 arrives while on B -> switch back to A sees restored draft!
  await app.type(PAGE_INPUT, "restore-after-switch");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  await app.host.send("switchChat", { chatId: "chat-b9-2" });
  await app.waitUntil(() => readProbe(app).activeChatId === "chat-b9-2");
  await app.type(PAGE_INPUT, "draft-on-B");
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  await app.waitUntil(() => readProbe(app).savedA === "restore-after-switch");
  expect(app.value(PAGE_INPUT)).toBe("draft-on-B");

  await app.host.send("switchChat", { chatId: CHAT_A });
  await app.waitUntil(() => readProbe(app).activeChatId === CHAT_A);
  expect(app.value(PAGE_INPUT)).toBe("restore-after-switch");

  // Case 2: Send again, type new draft BEFORE 250ms, switch to B (flushing new draft), late 200 arrives -> switch back to A still keeps new draft!
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 2);
  // Retrying the exact same failed text must reuse the decoupled request_id!
  const p2 = readProbe(app);
  expect(p2.posts[0].requestId).toBeTruthy();
  expect(p2.posts[1].requestId).toBe(p2.posts[0].requestId);

  await app.type(PAGE_INPUT, "new-A-before-switch");
  await app.host.send("switchChat", { chatId: "chat-b9-2" });
  await app.waitUntil(() => readProbe(app).activeChatId === "chat-b9-2");
  await app.host.send("resolvePost", { idx: 1, status: 200, replyContent: "replied-A" });
  // Negative settle wait verifying late 200 on A does not clobber A's flushed draft or B.
  await app.wait(400);

  await app.host.send("switchChat", { chatId: CHAT_A });
  await app.waitUntil(() => readProbe(app).activeChatId === CHAT_A);
  const reloaded = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("new-A-before-switch");
  expect(reloaded.savedA).toBe("new-A-before-switch");
  expect(reloaded.savedB).toBe("draft-on-B");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("new-A-before-switch");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:chat-b9-2`]?.content).toBe("draft-on-B");
}, 30000);

test("Task B new chat first send clears space:new and protects subsequent draft on newly created chat", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.host.send("seed", { startAsNewChat: true });
  await app.waitUntil(() => readProbe(app).activeChatId === "");

  await app.type(PAGE_INPUT, "brand-new-first");
  await app.waitUntil(() => readProbe(app).savedNew === "brand-new-first");
  expect(readProbe(app).savedNew).toBe("brand-new-first");

  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  const afterSend = readProbe(app);
  expect(afterSend.activeChatId).toBe("chat-new-1");
  expect(afterSend.savedNew).toBeNull();

  // Type a follow-up draft in the newly created chat while first send is in flight, then fail first send with 500.
  await app.type(PAGE_INPUT, "brand-new-second");
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  await app.waitUntil(() => readProbe(app).savedCur === "brand-new-second");

  const reloaded = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("brand-new-second");
  expect(reloaded.savedNew).toBeNull();
  expect(reloaded.savedCur).toBe("brand-new-second");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:chat-new-1`]?.content).toBe("brand-new-second");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:new`]).toBeUndefined();
}, 30000);

test("Task B multi-window ownership & retry identity decoupling: Floating fail restores only Floating; Page edit stays isolated", async () => {
  await using app = await open("./fixtures/batch9SuppDraftHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);
  await app.waitFor(FLOAT_INPUT);

  // Page has its own active draft; Floating sends a message and fails.
  await app.type(PAGE_INPUT, "page-owned-draft");
  await app.type(FLOAT_INPUT, "float-msg-1");
  await app.press(FLOAT_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 1);

  await app.host.send("resolvePost", { idx: 0, status: 500 });
  await app.waitUntil(() => app.value(FLOAT_INPUT) === "float-msg-1");
  expect(app.value(FLOAT_INPUT)).toBe("float-msg-1");
  expect(app.value(PAGE_INPUT)).toBe("page-owned-draft");

  // Floating sends again, then user actively clears Floating before 500 -> Floating stays empty, Page stays untouched.
  await app.press(FLOAT_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 2);
  await app.type(FLOAT_INPUT, "temp");
  await app.clear(FLOAT_INPUT);
  await app.host.send("resolvePost", { idx: 1, status: 500 });
  // Negative settle wait verifying cleared Floating input does not resurrect on 500.
  await app.wait(400);
  expect(app.value(FLOAT_INPUT)).toBe("");
  expect(app.value(PAGE_INPUT)).toBe("page-owned-draft");

  // Page sends "page-owned-draft", gets a distinct requestId, fails, while user types "page-next-draft" ->
  // "page-next-draft" is preserved without inheriting the old failed requestId on reload!
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 3);
  await app.type(PAGE_INPUT, "page-next-draft");
  await app.host.send("resolvePost", { idx: 2, status: 500 });
  await app.waitUntil(() => readProbe(app).savedA === "page-next-draft");

  const reloaded = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("page-next-draft");
  expect(reloaded.savedA).toBe("page-next-draft");
  expect(reloaded.savedAPendingReqId).toBeNull();
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("page-next-draft");
  expect(reloaded.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.pendingRequestId).toBeNull();
}, 30000);
