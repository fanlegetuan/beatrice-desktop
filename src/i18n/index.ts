/**
 * [INPUT]:  The texts of each language, and which one was chosen.
 * [OUTPUT]: `tr`, `trVars`, `trCount`, `zhText`; `textIn` a certain language; the chosen language and how to change it.
 * [POS]:    `src/i18n/`. Simplified Chinese comes with the app, the others are read when they are wanted
 *           (`loadTexts`): until then the language shown before stays. `localeReady` waits for that, tests that change
 *           the language import `./all` to have all of them at once.
 */
import { signal } from "nsh";
import { setLocale } from "nsh/i18n";
import { reportSilentError } from "../utils/diagnostics";
import { ZH_CN_TRANSLATIONS } from "./zh-CN";

export type AppLocale = "zh-CN" | "zh-TW" | "en-US";
export type LocalePreference = "system" | AppLocale;

export const currentLocale = signal<AppLocale>("zh-CN");
export const localePreference = signal<LocalePreference>("zh-CN");

export function resolveSystemLocale(overrideRaw?: string): AppLocale {
  let raw = overrideRaw;
  if (!raw) {
    try {
      raw = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      raw = undefined;
    }
  }
  if (!raw) {
    const nav = (globalThis as unknown as { navigator?: { language?: string } }).navigator;
    raw = nav?.language;
  }
  if (typeof raw === "string" && raw.trim().toLowerCase().startsWith("en")) {
    return "en-US";
  }
  const [language, ...rest] = (raw ?? "").trim().toLowerCase().split(/[-_]/);
  // The script says more than the region: zh-Hans-HK is Simplified.
  if (language === "zh" && !rest.includes("hans") && rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part))) return "zh-TW";
  return "zh-CN";
}

export const isAppLocale = (value: unknown): value is AppLocale => value === "zh-CN" || value === "zh-TW" || value === "en-US";

const APP_TITLE_RE = /\{app(?:Title|Name)\}/g;

export type Texts = Readonly<Record<string, string>>;

/** The texts of a language that are there. Traditional Chinese has those worth writing down, the others are converted one by one. */
const texts: Partial<Record<AppLocale, Texts>> = { "zh-CN": ZH_CN_TRANSLATIONS };
let toTraditional: (text: string) => string = (text) => text;

const LOADERS: Record<Exclude<AppLocale, "zh-CN">, () => Promise<void>> = {
  "en-US": async () => addTexts("en-US", (await import("./en-US")).EN_US_TRANSLATIONS),
  "zh-TW": async () => {
    const [own, convert] = await Promise.all([import("./zh-TW"), import("./traditional")]);
    addTexts("zh-TW", own.ZH_TW_TRANSLATIONS, convert.toTraditional);
  },
};
const loading = new Map<AppLocale, Promise<void>>();
/** Goes up as a language arrives, for those who read one that is not shown. */
const arrivals = signal(0);

export function addTexts(locale: AppLocale, own: Texts, convert?: (text: string) => string): void {
  if (texts[locale]) return;
  texts[locale] = own;
  if (convert) toTraditional = convert;
  arrivals.update((count) => count + 1);
}

export function loadTexts(locale: AppLocale): Promise<void> {
  if (locale === "zh-CN" || texts[locale]) return Promise.resolve();
  const known = loading.get(locale);
  if (known) return known;
  const load = LOADERS[locale]().finally(() => loading.delete(locale));
  loading.set(locale, load);
  return load;
}

/** As it is written, with its placeholders. */
function rawText(locale: AppLocale, key: string): string | undefined {
  const own = texts[locale]?.[key];
  if (own !== undefined || locale !== "zh-TW" || !texts["zh-TW"]) return own;
  const simplified = ZH_CN_TRANSLATIONS[key];
  return simplified === undefined ? undefined : toTraditional(simplified);
}

/** What was asked for before, with the name of the app in it. */
const shown: Record<AppLocale, Map<string, string>> = { "zh-CN": new Map(), "zh-TW": new Map(), "en-US": new Map() };

const withAppTitle = (locale: AppLocale, text: string): string =>
  text.includes("{app") ? text.replace(APP_TITLE_RE, rawText(locale, "app.title") ?? "") : text;

function shownText(locale: AppLocale, key: string): string | undefined {
  const known = shown[locale].get(key);
  if (known !== undefined) return known;
  const raw = rawText(locale, key);
  if (raw === undefined) return undefined;
  const text = key === "app.title" ? raw : withAppTitle(locale, raw);
  shown[locale].set(key, text);
  return text;
}

let initialized = false;

export function initI18n(): void {
  if (initialized) return;
  // The framework only learns the language, for its dates and menus: it would keep two more copies of all texts.
  setLocale("zh-CN");
  initialized = true;
}

// Initialize eagerly at module load so lazy `tr()` calls inside `effect()` never trigger signal writes.
initI18n();

/** The language that was asked for last; one that is still being read may be too late. */
let wanted: AppLocale = "zh-CN";
let ready: Promise<void> | null = null;

function show(locale: AppLocale): void {
  currentLocale.set(locale);
  setLocale(locale);
}

function use(locale: AppLocale): void {
  wanted = locale;
  ready = null;
  if (texts[locale]) return show(locale);
  const load = loadTexts(locale).then(
    () => {
      if (wanted === locale) show(locale);
    },
    (err) => reportSilentError(`i18n.${locale}`, err),
  );
  ready = load;
  void load.then(() => {
    if (ready === load) ready = null;
  });
}

/** While the chosen language is still being read; `null` when it is shown. */
export const localeReady = (): Promise<void> | null => ready;

export function setAppLocale(locale: AppLocale): void {
  initI18n();
  localePreference.set(locale);
  use(locale);
}

export function setLocalePreference(pref: LocalePreference, systemLocaleOverride?: string): AppLocale {
  initI18n();
  localePreference.set(pref);
  const resolved: AppLocale = pref === "system" ? resolveSystemLocale(systemLocaleOverride) : pref;
  use(resolved);
  return resolved;
}

export function tr(key: string, fallback?: string): string {
  const locale = currentLocale();
  return shownText(locale, key) ?? withAppTitle(locale, fallback || `${locale}.${key}`);
}

/** The raw (un-interpolated) text in a given language, empty when there is none or it was not read yet (`loadTexts`). */
export function textIn(locale: AppLocale, key: string): string {
  if (!texts[locale]) arrivals();
  return rawText(locale, key) ?? "";
}

/** A text that counts something. English says one thing and several differently, Chinese has the second form only. */
export function trCount(key: string, count: number, vars: Record<string, string | number> = {}): string {
  const locale = currentLocale();
  const forms = count === 1 ? ["_one", "_other"] : ["_other"];
  const form = forms.find((suffix) => rawText(locale, key + suffix) !== undefined) ?? "";
  return trVars(key + form, { count, ...vars });
}

export function trVars(key: string, vars: Record<string, string | number>): string {
  return tr(key).replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

export const isChinese = (): boolean => currentLocale() !== "en-US";

/** A Chinese text written in the code, in the characters of the chosen language. */
export const zhText = (text: string): string => (currentLocale() === "zh-TW" ? toTraditional(text) : text);
