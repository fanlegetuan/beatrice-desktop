/**
 * [INPUT]: Extended R2 gap fixture (batch9FinalGapHarness.tsx) exercising pre-POST Storage write and chat creation delays
 * [OUTPUT]: Comprehensive R2 edge verification: pre-debounce (<250ms) edit + 500, active clear + 500, identical retype + 200, old message retry request_id reuse, create failure (with & without edit), create handoff with active clear / identical retype / external newer version / account switch
 * [POS]: Protocol test suite under src/protocol/ for Batch 9 Final R2
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

const PAGE_INPUT = "id:team-chat-input";
const PAGE_SEND = "id:team-chat-send-btn";
const SPACE_ID = "space-b9-1";
const CHAT_A = "chat-b9-1";

interface FinalGapProbe {
  b9FinalGapProbe: true;
  blockedAt: string;
  createFailed: number;
  userId: string | null;
  activeChatId: string;
  savedA: string | null;
  savedNew: string | null;
  savedChatNew1: string | null;
  savedCur: string | null;
  savedCurPendingReqId: string | null;
  posts: Array<{ idx: number; chatId: string; content: string; requestId: string | null }>;
  previewCur: string | null;
  reloadSeq: number;
  reloadedDrafts: Record<string, { content: string; pendingRequestId: string | null }>;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): FinalGapProbe {
  const txt = app.texts().find((s) => s.startsWith('{"b9FinalGapProbe":true'));
  if (!txt) throw new Error("b9FinalGapProbe missing");
  return JSON.parse(txt) as FinalGapProbe;
}

async function flushAndReload(app: Awaited<ReturnType<typeof open>>): Promise<FinalGapProbe> {
  const prev = readProbe(app).reloadSeq;
  await app.host.send("reloadStorage", {});
  await app.waitUntil(() => readProbe(app).reloadSeq > prev);
  return readProbe(app);
}

test("R2 write-stage: pre-250ms debounce edit + message 500 preserves new edit without cancelling timer or attaching old requestId", async () => {
  await using app = await open("./fixtures/batch9FinalGapHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);
  await app.type(PAGE_INPUT, "first");
  await app.waitUntil(() => readProbe(app).savedCur === "first");

  await app.host.send("delayWrite", {});
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "write");
  expect(readProbe(app).posts.length).toBe(0);

  // Edit immediately and release BEFORE 250ms debounce timer fires!
  await app.clear(PAGE_INPUT);
  await app.type(PAGE_INPUT, "pre-debounce-next");
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  await app.waitUntil(() => readProbe(app).savedCur === "pre-debounce-next");

  const visible = app.value(PAGE_INPUT);
  const r = await flushAndReload(app);
  expect(r.posts[0].content).toBe("first");
  expect(r.posts[0].requestId).toBeTruthy();
  expect(visible).toBe("pre-debounce-next");
  expect(r.savedCur).toBe("pre-debounce-next");
  expect(r.savedCurPendingReqId).toBeNull();
  expect(r.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]).toEqual({
    content: "pre-debounce-next",
    pendingRequestId: null,
  });
}, 25_000);

test("R2 write-stage: active clear + 500 never resurrects first; identical retype + 200 never wipes first; old message retry reuses request_id", async () => {
  await using app = await open("./fixtures/batch9FinalGapHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);

  // 1) Active clear during delayed write + 500 -> stays empty (no resurrection!)
  await app.type(PAGE_INPUT, "first");
  await app.waitUntil(() => readProbe(app).savedCur === "first");
  await app.host.send("delayWrite", {});
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "write");
  await app.clear(PAGE_INPUT);
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  const firstReqId = readProbe(app).posts[0].requestId;
  expect(firstReqId).toBeTruthy();
  await app.host.send("resolvePost", { idx: 0, status: 500 });
  await app.wait(350);
  const r1 = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("");
  expect(r1.savedCur).toBeNull();
  expect(r1.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]).toBeUndefined();

  // 2) Failed unedited send restores "first" + requestId across reload; retry reuses exact requestId,
  //    and retyping identical "first" during retry survives 200 without inheriting pendingRequestId!
  await app.type(PAGE_INPUT, "retry-target");
  await app.waitUntil(() => readProbe(app).savedCur === "retry-target");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 2);
  const retryReqId = readProbe(app).posts[1].requestId;
  expect(retryReqId).toBeTruthy();
  await app.host.send("resolvePost", { idx: 1, status: 500 });
  await app.waitUntil(
    () =>
      app.value(PAGE_INPUT) === "retry-target" &&
      readProbe(app).savedCurPendingReqId === retryReqId,
  );
  const afterFailReload = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("retry-target");
  expect(afterFailReload.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]).toEqual({
    content: "retry-target",
    pendingRequestId: retryReqId,
  });

  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).posts.length === 3);
  expect(readProbe(app).posts[2].requestId).toBe(retryReqId);

  await app.type(PAGE_INPUT, "retry-target");
  await app.host.send("resolvePost", { idx: 2, status: 200, replyContent: "ok-retry" });
  await app.waitUntil(() => readProbe(app).previewCur === "ok-retry");
  await app.wait(350);
  const r2 = await flushAndReload(app);
  expect(app.value(PAGE_INPUT)).toBe("retry-target");
  expect(r2.savedCur).toBe("retry-target");
  expect(r2.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("retry-target");
  expect(r2.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.pendingRequestId).toBeNull();
}, 25_000);

test("R2 create-stage: pre-debounce edit + message 500 hands off cleanly and clears space:new; active clear + 500 stays empty; identical retype + 200 stays intact", async () => {
  // Case A: pre-250ms edit during create + message 500
  await using appA = await open("./fixtures/batch9FinalGapHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await appA.waitFor(PAGE_INPUT);
  await appA.host.send("seed", { startAsNewChat: true });
  await appA.waitUntil(() => readProbe(appA).activeChatId === "");
  await appA.type(PAGE_INPUT, "first");
  await appA.waitUntil(() => readProbe(appA).savedNew === "first");
  await appA.press(PAGE_SEND);
  await appA.waitUntil(() => readProbe(appA).blockedAt === "create");

  await appA.clear(PAGE_INPUT);
  await appA.type(PAGE_INPUT, "fast-create-next");
  await appA.host.send("release", {});
  await appA.waitUntil(() => readProbe(appA).posts.length === 1);
  await appA.host.send("resolvePost", { idx: 0, status: 500 });
  await appA.waitUntil(() => readProbe(appA).savedCur === "fast-create-next");
  const rA = await flushAndReload(appA);
  expect(rA.posts[0].content).toBe("first");
  expect(rA.activeChatId).toBe("chat-new-1");
  expect(appA.value(PAGE_INPUT)).toBe("fast-create-next");
  expect(rA.savedCur).toBe("fast-create-next");
  expect(rA.savedNew).toBeNull();
  expect(rA.reloadedDrafts[`${SPACE_ID}:chat-new-1`]).toEqual({
    content: "fast-create-next",
    pendingRequestId: null,
  });
  expect(rA.reloadedDrafts[`${SPACE_ID}:new`]).toBeUndefined();

  // Case B: active clear during create + message 500 -> stays empty, space:new cleared
  await appA.host.send("seed", { startAsNewChat: true });
  await appA.waitUntil(() => readProbe(appA).activeChatId === "");
  await appA.type(PAGE_INPUT, "first");
  await appA.waitUntil(() => readProbe(appA).savedNew === "first");
  await appA.press(PAGE_SEND);
  await appA.waitUntil(() => readProbe(appA).blockedAt === "create");
  await appA.clear(PAGE_INPUT);
  await appA.host.send("release", {});
  await appA.waitUntil(() => readProbe(appA).posts.length === 1);
  await appA.host.send("resolvePost", { idx: 0, status: 500 });
  await appA.wait(350);
  const rB = await flushAndReload(appA);
  expect(appA.value(PAGE_INPUT)).toBe("");
  expect(rB.savedCur).toBeNull();
  expect(rB.savedNew).toBeNull();

  // Case C: retype identical "first" during create + message 200 -> preserved on chat-new-1, space:new cleared
  await appA.host.send("seed", { startAsNewChat: true });
  await appA.waitUntil(() => readProbe(appA).activeChatId === "");
  await appA.type(PAGE_INPUT, "first");
  await appA.waitUntil(() => readProbe(appA).savedNew === "first");
  await appA.press(PAGE_SEND);
  await appA.waitUntil(() => readProbe(appA).blockedAt === "create");
  await appA.clear(PAGE_INPUT);
  await appA.type(PAGE_INPUT, "first");
  await appA.host.send("release", {});
  await appA.waitUntil(() => readProbe(appA).posts.length === 1);
  await appA.host.send("resolvePost", { idx: 0, status: 200, replyContent: "ok-new" });
  await appA.waitUntil(() => readProbe(appA).previewCur === "ok-new");
  await appA.wait(350);
  const rC = await flushAndReload(appA);
  expect(appA.value(PAGE_INPUT)).toBe("first");
  expect(rC.savedCur).toBe("first");
  expect(rC.savedNew).toBeNull();
  expect(rC.reloadedDrafts[`${SPACE_ID}:chat-new-1`]?.content).toBe("first");
}, 30_000);

test("R2 create-stage failure (500): unedited keeps first; edited keeps next without reverting to first", async () => {
  await using app = await open("./fixtures/batch9FinalGapHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);

  // 1) Create fails without subsequent edit -> "first" preserved on space:new
  await app.host.send("seed", { startAsNewChat: true, createStatus: 500 });
  await app.waitUntil(() => readProbe(app).activeChatId === "");
  await app.type(PAGE_INPUT, "first");
  await app.waitUntil(() => readProbe(app).savedNew === "first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "create");
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).createFailed === 1);
  await app.wait(350);
  const r1 = await flushAndReload(app);
  expect(r1.posts.length).toBe(0);
  expect(app.value(PAGE_INPUT)).toBe("first");
  expect(r1.savedNew).toBe("first");
  expect(r1.reloadedDrafts[`${SPACE_ID}:new`]?.content).toBe("first");

  // 2) Create fails while user typed "next" -> "next" preserved (never reverted to "first")
  await app.host.send("seed", { startAsNewChat: true, createStatus: 500 });
  await app.waitUntil(() => readProbe(app).activeChatId === "");
  await app.type(PAGE_INPUT, "first");
  await app.waitUntil(() => readProbe(app).savedNew === "first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "create");
  await app.clear(PAGE_INPUT);
  await app.type(PAGE_INPUT, "next-after-create-fail");
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).createFailed === 1);
  await app.wait(350);
  const r2 = await flushAndReload(app);
  expect(r2.posts.length).toBe(0);
  expect(app.value(PAGE_INPUT)).toBe("next-after-create-fail");
  expect(r2.savedNew).toBe("next-after-create-fail");
  expect(r2.reloadedDrafts[`${SPACE_ID}:new`]?.content).toBe("next-after-create-fail");
}, 25_000);

test("R2 create-stage isolation: account switch or external window newer version is never overwritten by handoff", async () => {
  await using app = await open("./fixtures/batch9FinalGapHarness.tsx", {
    width: 1720,
    height: 860,
    colorScheme: "dark",
  });
  await app.waitFor(PAGE_INPUT);

  // 1) Another window already wrote a newer draft onto chat-new-1 before creation resolves -> handoff must NOT overwrite it!
  await app.host.send("seed", { startAsNewChat: true });
  await app.waitUntil(() => readProbe(app).activeChatId === "");
  await app.type(PAGE_INPUT, "first");
  await app.waitUntil(() => readProbe(app).savedNew === "first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "create");
  await app.clear(PAGE_INPUT);
  await app.type(PAGE_INPUT, "page-edit");
  await app.host.send("seedExternalWindowDraft", { chatId: "chat-new-1", content: "external-newer" });
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  await app.host.send("resolvePost", { idx: 0, status: 200, replyContent: "done-ext" });
  await app.waitUntil(() => readProbe(app).previewCur === "done-ext");
  await app.wait(350);
  const rExt = await flushAndReload(app);
  expect(rExt.savedChatNew1).toBe("external-newer");
  expect(rExt.savedNew).toBeNull();
  expect(rExt.reloadedDrafts[`${SPACE_ID}:chat-new-1`]?.content).toBe("external-newer");

  // 2) Account switches during create -> zero migration or pollution on Account B!
  await app.host.send("seed", { startAsNewChat: true, userId: "u-b9-1" });
  await app.waitUntil(() => readProbe(app).activeChatId === "");
  await app.type(PAGE_INPUT, "acct-a-first");
  await app.waitUntil(() => readProbe(app).savedNew === "acct-a-first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "create");
  await app.clear(PAGE_INPUT);
  await app.type(PAGE_INPUT, "acct-a-next");
  await app.host.send("switchAccount", { userId: "u-b9-2" });
  await app.waitUntil(() => readProbe(app).userId === "u-b9-2");
  await app.type(PAGE_INPUT, "acct-b-draft");
  await app.waitUntil(() => readProbe(app).savedA === "acct-b-draft");
  await app.host.send("release", {});
  await app.wait(350);
  const rB = await flushAndReload(app);
  expect(rB.posts.length).toBe(0);
  expect(app.value(PAGE_INPUT)).toBe("acct-b-draft");
  expect(rB.savedA).toBe("acct-b-draft");
  expect(rB.savedNew).toBeNull();
  expect(rB.reloadedDrafts[`${SPACE_ID}:${CHAT_A}`]?.content).toBe("acct-b-draft");
  // 3) User switches to another chat during create -> other chat's draft is never overwritten by creation handoff!
  await app.host.send("seed", { startAsNewChat: true, userId: "u-b9-3" });
  await app.waitUntil(() => readProbe(app).activeChatId === "");
  await app.type(PAGE_INPUT, "new-first");
  await app.waitUntil(() => readProbe(app).savedNew === "new-first");
  await app.press(PAGE_SEND);
  await app.waitUntil(() => readProbe(app).blockedAt === "create");
  await app.host.send("injectOtherChatAndSwitch", { chatId: "chat-other-9" });
  await app.waitUntil(() => readProbe(app).activeChatId === "chat-other-9");
  await app.type(PAGE_INPUT, "other-chat-draft");
  await app.waitUntil(() => readProbe(app).savedCur === "other-chat-draft");
  await app.host.send("release", {});
  await app.waitUntil(() => readProbe(app).posts.length === 1);
  await app.host.send("resolvePost", { idx: 0, status: 200, replyContent: "done-other" });
  await app.wait(350);
  const rOther = await flushAndReload(app);
  expect(rOther.posts[0].content).toBe("new-first");
  expect(rOther.savedNew).toBeNull();
  expect(rOther.reloadedDrafts[`${SPACE_ID}:chat-other-9`]?.content).toBe("other-chat-draft");
  expect(rOther.reloadedDrafts[`${SPACE_ID}:new`]).toBeUndefined();
}, 30_000);
