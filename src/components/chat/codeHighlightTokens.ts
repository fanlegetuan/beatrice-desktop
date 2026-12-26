/**
 * [INPUT]:  Code and the language its fence names, or the name of the file it is in.
 * [OUTPUT]: `askCodeKinds`: what each piece of it is, once the native side has read it (`knownCodeKinds`: if it has already); `paintCode`:
 *           those pieces in the colors of highlight.js's GitHub themes; `languageOfFile`.
 * [POS]:    `src/components/chat/`, for `CodeText.tsx`. The syntaxes are in `ext/beatrice-native/src/code.rs`: reading them here would hold up
 *           the interface. Upstream: `rehypeHighlightShared.ts`, `highlight.js/styles/github.css`, `.dark .hljs-*` in `styles/globals.css`.
 */
import { CodeColors } from "beatrice-native";
import { reportSilentError } from "../../state/diagnosticsStore";
import type { HighlightedCodeSpan } from "./markdownCodeBlockModel";

export interface SyntaxPalette {
  text: string;
  comment: string;
  keyword: string;
  literal: string;
  string: string;
  variable: string;
  func: string;
  tag: string;
  section: string;
  bullet: string;
  addition: string;
  additionBg: string;
  deletion: string;
  deletionBg: string;
}

export const GITHUB_LIGHT_SYNTAX: SyntaxPalette = {
  text: "#24292e",
  comment: "#6a737d",
  keyword: "#d73a49",
  literal: "#005cc5",
  string: "#032f62",
  variable: "#e36209",
  func: "#6f42c1",
  tag: "#22863a",
  section: "#005cc5",
  bullet: "#735c0f",
  addition: "#22863a",
  additionBg: "#f0fff4",
  deletion: "#b31d28",
  deletionBg: "#ffeef0",
};

export const GITHUB_DARK_SYNTAX: SyntaxPalette = {
  text: "#c9d1d9",
  comment: "#8b949e",
  keyword: "#ff7b72",
  literal: "#79c0ff",
  string: "#a5d6ff",
  variable: "#ffa657",
  func: "#d2a8ff",
  tag: "#7ee787",
  section: "#2573ec",
  bullet: "#f2cc60",
  addition: "#aff5b4",
  additionBg: "#033a16",
  deletion: "#ffdcd7",
  deletionBg: "#67060c",
};

/** By the numbers of `Kind` in `code.rs`. */
const LOOKS: readonly ((palette: SyntaxPalette) => Omit<HighlightedCodeSpan, "text">)[] = [
  () => ({}),
  (p) => ({ color: p.keyword }),
  (p) => ({ color: p.func }),
  (p) => ({ color: p.literal }),
  (p) => ({ color: p.string }),
  (p) => ({ color: p.variable }),
  (p) => ({ color: p.comment }),
  (p) => ({ color: p.tag }),
  (p) => ({ color: p.section, bold: true }),
  (p) => ({ color: p.bullet }),
  () => ({ italic: true }),
  () => ({ bold: true }),
  (p) => ({ color: p.addition, background: p.additionBg }),
  (p) => ({ color: p.deletion, background: p.deletionBg }),
];

/** Length and kind of each piece in turn; empty for code that stays plain. */
export type CodeKinds = readonly number[];
const PLAIN: CodeKinds = [];

/** More would be thousands of pieces to lay out. */
const MAX_CHARS = 48_000;
const KEPT = 256;
const KEPT_CHARS = 2_000_000;
const known = new Map<string, CodeKinds>();
let chars = 0;
const keyOf = (code: string, language: string): string => `${language.trim().toLowerCase()}\n${code}`;

export function knownCodeKinds(code: string, language: string | null | undefined): CodeKinds | undefined {
  if (!code || !language?.trim() || code.length > MAX_CHARS) return PLAIN;
  const key = keyOf(code, language);
  const kinds = known.get(key);
  if (!kinds) return undefined;
  // The last of the map is the one used last.
  known.delete(key);
  known.set(key, kinds);
  return kinds;
}

/** Whether `kinds` tells of all of `code` and of nothing else. */
const fits = (kinds: CodeKinds, code: string): boolean => kinds.length % 2 === 0 && kinds.reduce((sum, value, at) => (at % 2 ? sum : sum + value), 0) === code.length;

/** Code that cannot be read stays plain. */
export async function askCodeKinds(code: string, language: string | null | undefined): Promise<CodeKinds> {
  const already = knownCodeKinds(code, language);
  if (already) return already;
  let kinds = PLAIN;
  try {
    const said = await CodeColors.kinds(code, language!.trim());
    const read = said ? said.split(",").map(Number) : PLAIN;
    if (fits(read, code)) kinds = read;
  } catch (err) {
    reportSilentError("chat.codeColors", err);
  }
  const key = keyOf(code, language!);
  if (!known.has(key)) chars += key.length;
  known.set(key, kinds);
  for (const oldest of known.keys()) {
    if (known.size <= KEPT && chars <= KEPT_CHARS) break;
    known.delete(oldest);
    chars -= oldest.length;
  }
  return kinds;
}

export function paintCode(code: string, kinds: CodeKinds, isDark: boolean): HighlightedCodeSpan[] {
  if (kinds.length === 0) return [{ text: code }];
  const palette = isDark ? GITHUB_DARK_SYNTAX : GITHUB_LIGHT_SYNTAX;
  const spans: HighlightedCodeSpan[] = [];
  let from = 0;
  for (let at = 0; at < kinds.length; at += 2) {
    const to = from + kinds[at]!;
    spans.push({ text: code.slice(from, to), ...LOOKS[kinds[at + 1]!]?.(palette) });
    from = to;
  }
  return spans;
}

const PLAIN_FILES = new Set("txt text log csv tsv srt vtt".split(" "));

/** The extension, or the whole name of a file such as `Makefile`; `undefined` for plain text. */
export function languageOfFile(path: string): string | undefined {
  const name = path.split(/[\\/]/).pop() ?? "";
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return PLAIN_FILES.has(extension) ? undefined : extension || name || undefined;
}
