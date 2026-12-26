import "../i18n/all";
import { expect, test } from "nsh/test";
import { formatSidebarRelativeTime } from "../features/solo/chatLayoutModel";
import { currentLocale, resolveSystemLocale, setAppLocale, setLocalePreference, textIn, tr, trCount, zhText } from "../i18n";
import { ZH_CN_TRANSLATIONS } from "../i18n/zh-CN";
import { ZH_TW_TRANSLATIONS } from "../i18n/zh-TW";

const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();

test("the language of the system tells Traditional from Simplified Chinese", () => {
  for (const tag of ["zh-TW", "zh-Hant", "zh-HK", "zh-Hant-CN", "zh_MO"]) expect(resolveSystemLocale(tag)).toBe("zh-TW");
  for (const tag of ["zh-CN", "zh", "zh-Hans-HK", "zh-SG"]) expect(resolveSystemLocale(tag)).toBe("zh-CN");
  expect(resolveSystemLocale("en-GB")).toBe("en-US");
});

test("every text exists in Traditional Chinese and keeps its places", () => {
  for (const [key, text] of Object.entries(ZH_CN_TRANSLATIONS)) {
    const traditional = textIn("zh-TW", key);
    expect(Boolean(traditional) || text === "").toBe(true);
    expect(`${key} ${holes(traditional)}`).toBe(`${key} ${holes(text)}`);
  }
  for (const key of Object.keys(ZH_TW_TRANSLATIONS)) expect(ZH_CN_TRANSLATIONS[key] === undefined ? key : "").toBe("");
});

test("switching to Traditional Chinese changes texts, counts and texts in the code", () => {
  setLocalePreference("system", "zh-Hant-TW");
  expect(currentLocale()).toBe("zh-TW");
  expect(tr("settings.tabs.appearance")).toBe("外觀");
  expect(trCount("teamWorkflows.settings.statuses", 1)).toContain("1");
  expect(trCount("teamWorkflows.settings.statuses", 1)).not.toContain("teamWorkflows");
  expect(zhText("分钟")).toBe("分鐘");
  const now = Date.parse("2026-12-22T10:30:00Z");
  expect(formatSidebarRelativeTime("2026-12-22T10:00:00Z", now, "zh-CN")).toBe("30 分鐘");
  setAppLocale("zh-CN");
  expect(zhText("分钟")).toBe("分钟");
});
