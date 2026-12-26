/**
 * [INPUT]:  Names with Chinese characters and what the user types.
 * [OUTPUT]: `matchesText`: the name contains it, or begins with it when read aloud: in full, by initials or mixed.
 *           `romanize`: a name in Latin letters.
 *           `pinyinTable.ts` (58 KB) loads lazily via `ensurePinyinTableLoaded` or preloads in deferred UI chunks (`pinyinPreload.ts`).
 * [POS]:    `src/utils/`. Upstream: `employees/activity.ts` (`matchesPinyin`), `spaces/spaceForm.ts`; it chooses between
 *           several readings of a character by the word, here all of them match.
 */
import {
  getPinyinRevision,
  getPinyinTable,
  registerPinyinTable,
  type PinyinTableData,
} from "./pinyinRegistry";
import { reportSilentError } from "./diagnostics";

export { registerPinyinTable, type PinyinTableData };

const FIRST = 0x4e00;
const LAST = 0x9fff;

let othersForTable: PinyinTableData | null = null;
let others: Map<string, string[]> | null = null;
let loadPromise: Promise<void> | null = null;

export function ensurePinyinTableLoaded(): Promise<void> {
  if (getPinyinTable()) return Promise.resolve();
  loadPromise ??= import("./pinyinTable")
    .then(() => undefined)
    .catch((err) => {
      loadPromise = null;
      throw err;
    });
  return loadPromise;
}

const syllableAt = (t: PinyinTableData, digits: string): string => t.SYLLABLES[parseInt(digits, 36) - 1] ?? "";

function otherReadings(t: PinyinTableData, char: string): string[] {
  if (othersForTable !== t || !others) {
    othersForTable = t;
    others = new Map(
      t.OTHERS.split(" ").map((entry) => [
        entry[0]!,
        (entry.slice(1).match(/../g) ?? []).map((d) => syllableAt(t, d)),
      ]),
    );
  }
  return others.get(char) ?? [];
}

const isHan = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code >= FIRST && code <= LAST;
};

/** The usual reading first; none for characters without one. */
function readings(t: PinyinTableData, char: string): string[] {
  if (!isHan(char)) return [char.toLowerCase()];
  const at = (char.charCodeAt(0) - FIRST) * 2;
  const usual = syllableAt(t, t.READINGS.slice(at, at + 2));
  return usual ? [usual, ...otherReadings(t, char)] : [];
}

export function matchesPinyin(name: string, query: string): boolean {
  if (!query) return true;
  const wanted = query.toLowerCase();
  // Only letters are typed for a reading, so nothing else is worth the search.
  if (!/[a-z]/.test(wanted) || ![...name].some(isHan)) return false;
  const activeTable = getPinyinTable();
  if (!activeTable) {
    void getPinyinRevision();
    void ensurePinyinTableLoaded().catch((err) => reportSilentError("pinyin.loadTable", err));
    return false;
  }
  const chars = [...name].slice(0, wanted.length).map((ch) => readings(activeTable, ch));
  const dead = new Set<number>();
  const from = (char: number, typed: number): boolean => {
    if (typed >= wanted.length) return true;
    const place = char * (wanted.length + 1) + typed;
    if (char >= chars.length || dead.has(place)) return false;
    for (const reading of chars[char]!) {
      for (let length = reading.length; length >= 1; length -= 1) {
        if (wanted.startsWith(reading.slice(0, length), typed) && from(char + 1, typed + length)) return true;
      }
    }
    dead.add(place);
    return false;
  };
  return from(0, 0);
}

export function matchesText(name: string | null | undefined, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return true;
  return Boolean(name) && (name!.toLowerCase().includes(wanted) || matchesPinyin(name!, wanted));
}

/** Runs of Chinese characters become one word of their readings; everything else stays. */
export function romanize(name: string): string {
  const hasHan = [...name].some(isHan);
  const activeTable = getPinyinTable();
  if (hasHan && !activeTable) {
    void getPinyinRevision();
    void ensurePinyinTableLoaded().catch((err) => reportSilentError("pinyin.loadTable", err));
  }
  let out = "";
  let inHan = false;
  for (const char of name) {
    const reading = isHan(char) ? (activeTable ? (readings(activeTable, char)[0] ?? "") : "") : null;
    if ((reading !== null) !== inHan) out += " ";
    inHan = reading !== null;
    out += reading ?? char;
  }
  return out.trim();
}
