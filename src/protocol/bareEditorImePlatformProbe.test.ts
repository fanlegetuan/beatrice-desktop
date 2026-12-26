/**
 * [INPUT]: 最小编辑器 (batch9BareEditor.tsx) 和生产 Solo 测试场景 (batch9ImeComposerHarness.tsx)
 * [OUTPUT]: 拆分直接取消（不按 Enter）、按 Enter 确认及确认后再发送；最小控件仅用于诊断平台行为，Solo 显式校验文本、组合状态、换行数与发送数
 * [POS]: src/protocol 跨平台（WSL 无头 & Windows 原生）IME 行为对照验收测试
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

const PREEDIT = "zhongwen";
const HEADLESS_COMMIT_TEXT = "中文确认发送";

function countNewlines(text: string | null | undefined): number {
  if (!text) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") count += 1;
  }
  return count;
}

function observeSolo(app: Awaited<ReturnType<typeof open>>, sel: string) {
  const raw = app.texts().find((t) => t.startsWith('{"b9ImeProbe":true'));
  const state = raw ? JSON.parse(raw) : null;
  const value = app.value(sel);
  const draft = typeof state?.draft === "string" ? state.draft : "";
  return {
    value,
    draft,
    composing: Boolean(state?.composing),
    newlines: countNewlines(value),
    draftNewlines: countNewlines(draft),
    sent: Array.isArray(state?.userMessages) ? state.userMessages.length : 0,
    userMessages: Array.isArray(state?.userMessages) ? (state.userMessages as string[]) : [],
  };
}

test("最小编辑器 直接取消（平台基线探针）", async () => {
  await using app = await open("./batch9BareEditor.tsx", {
    width: 1120,
    height: 760,
    colorScheme: "dark",
  });
  const sel = "id:bare";
  await app.waitFor(sel);
  const initial = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  await app.compose(sel, PREEDIT);
  await app.wait(60);
  const marked = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  await app.compose(sel, "");
  await app.wait(120);
  const afterCancel = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  console.log("IME_BARE_CANCEL=" + JSON.stringify({ initial, marked, afterCancel }));
  expect(afterCancel.value).toBe("");
  expect(afterCancel.newlines).toBe(0);
}, 45000);

test("最小编辑器 回车确认（平台行为诊断探针）", async () => {
  await using app = await open("./batch9BareEditor.tsx", {
    width: 1120,
    height: 760,
    colorScheme: "dark",
  });
  const sel = "id:bare";
  await app.waitFor(sel);
  const initial = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  await app.compose(sel, PREEDIT);
  await app.wait(60);
  const marked = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  await app.keyboard.press("enter");
  await app.wait(60);
  const afterEnter = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  await app.compose(sel, "");
  await app.wait(120);
  const afterEnd = { value: app.value(sel), newlines: countNewlines(app.value(sel)) };
  const platformBehavior =
    afterEnter.value === PREEDIT
      ? "native-commit-on-enter"
      : afterEnter.value === "\n" || afterEnd.value === "\n"
        ? "headless-bare-newline"
        : "other";
  console.log("IME_BARE_ENTER=" + JSON.stringify({ platformBehavior, initial, marked, afterEnter, afterEnd }));
  // Bare editor serves strictly as a platform classifier: Windows commits PREEDIT; headless inserts "\n" on end.
  expect([PREEDIT, "\n", ""]).toContain(afterEnter.value);
  expect([PREEDIT, "\n", ""]).toContain(afterEnd.value);
}, 45000);

test("Solo 直接取消（不按 Enter）", async () => {
  await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", {
    width: 1120,
    height: 760,
    colorScheme: "dark",
  });
  const sel = "id:solo-composer-input";
  await app.waitFor(sel);
  const initial = observeSolo(app, sel);
  await app.compose(sel, PREEDIT);
  await app.waitUntil(() => observeSolo(app, sel).composing === true);
  const marked = observeSolo(app, sel);
  expect(marked.sent).toBe(0);
  expect(marked.newlines).toBe(0);

  // Cancel composition directly without pressing Enter
  await app.compose(sel, "");
  await app.waitUntil(() => observeSolo(app, sel).composing === false);
  await app.wait(100);
  const afterCancel = observeSolo(app, sel);
  console.log("IME_SOLO_CANCEL=" + JSON.stringify({ initial, marked, afterCancel }));
  expect(afterCancel.composing).toBe(false);
  expect(afterCancel.value).toBe("");
  expect(afterCancel.draft).toBe("");
  expect(afterCancel.newlines).toBe(0);
  expect(afterCancel.sent).toBe(0);
}, 45000);

test("Solo 按 Enter 确认并在确认后再发送（跨平台显式期望）", async () => {
  await using app = await open("./fixtures/batch9ImeComposerHarness.tsx", {
    width: 1120,
    height: 760,
    colorScheme: "dark",
  });
  const sel = "id:solo-composer-input";
  await app.waitFor(sel);
  const initial = observeSolo(app, sel);
  await app.compose(sel, PREEDIT);
  await app.waitUntil(() => observeSolo(app, sel).composing === true);
  const marked = observeSolo(app, sel);

  // First Enter during composition: MUST NOT send and MUST NOT insert extra newlines!
  await app.keyboard.press("enter");
  await app.wait(120);
  const afterEnter = observeSolo(app, sel);
  expect(afterEnter.sent).toBe(0);
  expect(afterEnter.newlines).toBe(0);
  expect(afterEnter.draftNewlines).toBe(0);

  let expectedSentText: string;
  if (!afterEnter.composing) {
    // Windows native target commits PREEDIT directly on Enter — preserve exact PREEDIT without clearing!
    expect(afterEnter.value).toBe(PREEDIT);
    expect(afterEnter.draft).toBe(PREEDIT);
    expectedSentText = PREEDIT;
  } else {
    // Headless target keeps composing=true with empty committed text — end compose and type explicit text.
    expect(afterEnter.value).toBe("");
    expect(afterEnter.draft).toBe("");
    await app.compose(sel, "");
    await app.waitUntil(() => observeSolo(app, sel).composing === false);
    await app.type(sel, HEADLESS_COMMIT_TEXT);
    await app.waitUntil(() => observeSolo(app, sel).draft === HEADLESS_COMMIT_TEXT);
    expectedSentText = HEADLESS_COMMIT_TEXT;
  }

  // Second Enter after composition ends: MUST send exactly once with the explicit expected text!
  const beforeSend = observeSolo(app, sel);
  expect(beforeSend.sent).toBe(0);
  await app.keyboard.press("enter");
  await app.waitUntil(() => observeSolo(app, sel).sent === 1);
  await app.wait(100);
  const afterSend = observeSolo(app, sel);
  console.log(
    "IME_SOLO_CONFIRM=" +
      JSON.stringify({
        initial,
        marked,
        afterEnter,
        beforeSend,
        afterSend,
        expectedSentText,
      }),
  );
  expect(afterSend.sent).toBe(1);
  expect(afterSend.userMessages).toEqual([expectedSentText]);
}, 45000);
