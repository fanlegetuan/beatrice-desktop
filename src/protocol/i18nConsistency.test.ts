import { expect, test } from "nsh/test";
import { EN_US_TRANSLATIONS } from "../i18n/en-US";
import { ZH_CN_TRANSLATIONS } from "../i18n/zh-CN";

function extractPlaceholders(value: string): string[] {
  const names = new Set<string>();
  for (const match of value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    // `tr` puts the name of the app in by itself.
    if (match[1] !== "appTitle") names.add(match[1]);
  }
  return [...names].sort();
}

test("i18n zh-CN and en-US have identical key sets, non-empty values, and matching placeholders", () => {
  // Counted texts have one form in Chinese and two in English; `trCount` finds the right one.
  const base = (key: string) => key.replace(/_(one|other)$/, "");
  const zhKeys = Object.keys(ZH_CN_TRANSLATIONS).sort();
  const known = { zh: new Set(zhKeys.map(base)), en: new Set(Object.keys(EN_US_TRANSLATIONS).map(base)) };
  expect([...known.zh].filter((key) => !known.en.has(key))).toEqual([]);
  expect([...known.en].filter((key) => !known.zh.has(key))).toEqual([]);
  expect(zhKeys.length).toBeGreaterThan(0);

  const emptyZh: string[] = [];
  const emptyEn: string[] = [];
  const placeholderMismatches: string[] = [];
  const hardcodedBrand: string[] = [];

  for (const key of zhKeys) {
    const zhVal = ZH_CN_TRANSLATIONS[key];
    const enVal = EN_US_TRANSLATIONS[key] ?? EN_US_TRANSLATIONS[`${base(key)}_other`];
    if (typeof zhVal !== "string" || zhVal.trim().length === 0) emptyZh.push(key);
    // What Chinese says after a number ("分") English upstream leaves out.
    if (enVal.trim().length === 0 && !key.endsWith("Suffix")) emptyEn.push(key);
    if (key !== "app.title") {
      if (/\bBeatrice\b/.test(zhVal)) hardcodedBrand.push(`zh-CN:${key}`);
      if (/\bBeatrice\b/.test(enVal)) hardcodedBrand.push(`en-US:${key}`);
    }
    const zhPh = extractPlaceholders(zhVal).join(",");
    const enPh = extractPlaceholders(enVal).join(",");
    if (zhPh !== enPh) {
      placeholderMismatches.push(`${key} (zh={${zhPh}} vs en={${enPh}})`);
    }
  }

  expect(emptyZh).toEqual([]);
  expect(emptyEn).toEqual([]);
  expect(placeholderMismatches).toEqual([]);
  expect(hardcodedBrand).toEqual([]);
});
