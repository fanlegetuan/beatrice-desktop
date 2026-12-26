import { expect, test } from "nsh/test";
import { currentLocale, loadTexts, localePreference, localeReady, setAppLocale, textIn, tr, trCount, zhText } from "../i18n";

// Must not import `../i18n/all`: this is about the languages that are not there at first.

test("another language is read when it is chosen; until then the one before stays", async () => {
  expect(tr("settings.tabs.appearance")).toBe("外观");
  expect(localeReady()).toBe(null);
  expect(textIn("en-US", "settings.tabs.appearance")).toBe("");

  setAppLocale("en-US");
  expect(localePreference()).toBe("en-US");
  expect(currentLocale()).toBe("zh-CN");
  expect(tr("settings.tabs.appearance")).toBe("外观");
  await localeReady();
  expect(localeReady()).toBe(null);
  expect(currentLocale()).toBe("en-US");
  expect(tr("settings.tabs.appearance")).toBe("Appearance");
  expect(tr("no.such.text")).toBe("en-US.no.such.text");
  expect(tr("no.such.text", "Fallback")).toBe("Fallback");

  setAppLocale("zh-CN");
  expect(tr("settings.tabs.appearance")).toBe("外观");
  // Known by now, so it changes at once.
  setAppLocale("en-US");
  expect(currentLocale()).toBe("en-US");
  setAppLocale("zh-CN");
});

test("of two languages chosen one after the other the last one is shown", async () => {
  setAppLocale("zh-TW");
  const waiting = localeReady();
  setAppLocale("zh-CN");
  await waiting;
  await loadTexts("zh-TW");
  expect(currentLocale()).toBe("zh-CN");
  expect(zhText("分钟")).toBe("分钟");
  setAppLocale("zh-TW");
  expect(tr("settings.tabs.appearance")).toBe("外觀");
  expect(trCount("teamWorkflows.settings.statuses", 1)).toContain("1");
  setAppLocale("zh-CN");
});
