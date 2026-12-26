import "../utils/pinyinPreload";
import { expect, test } from "nsh/test";
import { deriveSpaceSlug } from "../state/teamSpaceSettingsStore";
import { matchesPinyin, matchesText, romanize } from "../utils/pinyin";

test("names are found by their reading: in full, by initials and mixed", () => {
  for (const typed of ["zhangsan", "zs", "zhangs", "zsan", "Z", "张"]) expect(matchesText("张三", typed)).toBe(true);
  for (const typed of ["ls", "zhangsi", "san", "zss"]) expect(matchesText("张三", typed)).toBe(false);
  expect(matchesText("acc-proj-ab12cd张三", "acc-proj-ab12cdzs")).toBe(true);
  expect(matchesPinyin("Carol", "c")).toBe(false);
  expect(matchesText("Carol", "aro")).toBe(true);
  // Several readings: 重 is zhong and chong, 行 is xing and hang.
  expect(matchesText("重庆", "chongqing")).toBe(true);
  expect(matchesText("银行", "yh")).toBe(true);
  expect(matchesText("绿色", "lvse")).toBe(true);
  expect(matchesText(undefined, "a")).toBe(false);
  expect(matchesText(undefined, " ")).toBe(true);
});

test("a long name does not make the search slow", () => {
  const name = "行".repeat(60);
  const started = Date.now();
  expect(matchesPinyin(name, `${"h".repeat(59)}q`)).toBe(false);
  expect(Date.now() - started < 200).toBe(true);
});

test("a Chinese name of a space becomes a readable address", () => {
  expect(romanize("芯片 Space")).toBe("xinpian  Space");
  expect(deriveSpaceSlug("芯片 Space")).toBe("xinpian-space");
  expect(deriveSpaceSlug("🚀").startsWith("space-")).toBe(true);
});
