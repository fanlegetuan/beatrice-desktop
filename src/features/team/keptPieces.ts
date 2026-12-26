/**
 * [INPUT]:  Markdown with what the editor for comments has no words for: HTML, formulas, mentions, links to files, charts and pages in fenced code,
 *           and `==highlighted==` text; or a document of that editor.
 * [OUTPUT]: `cutPieces` puts a mark in place of each, `withPieces` turns the marks of the document made of the rest into nodes of our own;
 *           `withoutPieces` and `putBack` are the way back, which leaves every piece as it was written. `mathOf`, `pictureOf`, `referenceOf`, `fenceOf`: what one shows. `withMarks`:
 *           highlighted text as HTML, for reading.
 * [POS]:    `src/features/team/`, no parts of the interface; for `commentEditors.tsx`, shown by `KeptPieceNode.tsx`. Upstream: `rawBlock`,
 *           `rawInline`, `inlineMath`, `blockMath`, `highlight` in `comments/richMarkdown.tsx`, `comments/highlightMatch.ts`.
 */
import type { RichNodeJSON } from "nsh/base";

/** Within a line, and in place of a paragraph. Both have the piece as it is written in `raw`. */
export const KEPT_INLINE = "keptPiece";
export const KEPT_BLOCK = "keptBlock";

export interface KeptPiece {
  raw: string;
  /** Stands by itself, if there is nothing beside it. */
  block: boolean;
}

/** No text has these two, and Markdown takes them for letters. */
const mark = (at: number): string => `\ue000${at}\ue001`;
const MARK = /\ue000(\d+)\ue001/g;
/** Where highlighted text begins and ends, and an equals sign that is none of that. */
const LIT = "\ue002";
const UNLIT = "\ue003";
const EQUALS = "\ue004";
const HIGHLIGHT = "highlight";

// ---------------------------------------------------------------------------
// 1. Finding them
// ---------------------------------------------------------------------------

const TAG = /^<(?:\/[A-Za-z][A-Za-z0-9-]*\s*|[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?)>/;
/** CommonMark: one of these at the start of a line begins HTML that goes on to an empty line. */
const HTML_BLOCK =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$)/i;
const HTML_WHOLE = /^<(pre|script|style|textarea)(?=[\s>])[\s\S]*?<\/\1>[^\n]*/i;
const HTML_ASIDE = /^(?:<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![A-Za-z][^>]*>)/;
const MATH_FENCED = /^\$\$[ \t]*\n[\s\S]*?\n[ \t>]*\$\$(?=[ \t]*(?:\n|$))/;
const MATH_DISPLAY = /^\$\$[^$\n]+\$\$/;
/** The `$` stand close to the formula, and what follows is no number: "$5 and $10" is none. */
const MATH_INLINE = /^\$[^\s$`](?:[^$\n`]*[^\s$`])?\$(?!\d)/;
const MATH_TEX = /^\\(?:\([^\n]+?\\\)|\[[\s\S]+?\\\])/;
/** Someone or something of the team, or a file. */
const REFERENCE = /^\[((?:\\.|[^[\]\\\n])+)\]\(((?:mention|slash):\/\/[a-z]+\/[\w-]+|attachment:\/\/[\w-]+)\)/;
/** Code that is shown as what it draws. */
const DRAWN_FENCE = /^[ \t]*(?:mermaid|html)(?:[ \t][^\n]*)?\n/i;
/** Only what quotes and lists begin a line with. */
const LINE_START = /^[ \t]*(?:(?:>|[-+*]|\d{1,9}[.)])[ \t]*)*$/;
const EMPTY_LINE = /\n[ \t>]*(?=\n|$)/;

/** As far as the next empty line, or the end of the quote or list item it is in; `prefix` is what stands before it. */
function paragraphOf(rest: string, prefix: string): string {
  const end = EMPTY_LINE.exec(rest);
  const lines = (end ? rest.slice(0, end.index) : rest).split("\n");
  const quotes = prefix.split(">").length - 1;
  const quoted = quotes > 0 ? new RegExp(`^(?:[ \\t]*>){${quotes}} ?`) : /^/;
  const own = quotes > 0 ? prefix.slice(prefix.lastIndexOf(">") + 1).replace(/^ /, "") : prefix;
  const goesOn = (line: string): boolean => {
    if (!quoted.test(line)) return false;
    const inner = line.replace(quoted, "");
    const indent = /^[ \t]*/.exec(inner)![0].length;
    return indent >= own.length || !(own.trim() || /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]/.test(inner));
  };
  const last = lines.findIndex((line, at) => at > 0 && !goesOn(line));
  return (last < 0 ? lines : lines.slice(0, last)).join("\n").trimEnd();
}

function htmlAt(rest: string, prefix: string | null, afterEmpty: boolean): KeptPiece | null {
  if (prefix !== null) {
    const whole = HTML_WHOLE.exec(rest)?.[0] ?? (HTML_BLOCK.test(rest) ? paragraphOf(rest, prefix) : null);
    if (whole !== null) return { raw: whole.trimEnd(), block: true };
    const aside = HTML_ASIDE.exec(rest);
    if (aside) return { raw: aside[0], block: true };
    const tag = TAG.exec(rest);
    // Any other tag that has a line of its own.
    if (tag && afterEmpty && /^[ \t]*(?:\n|$)/.test(rest.slice(tag[0].length))) return { raw: paragraphOf(rest, prefix), block: true };
  }
  const found = HTML_ASIDE.exec(rest) ?? TAG.exec(rest);
  return found ? { raw: found[0], block: false } : null;
}

function mathAt(rest: string, lineStart: boolean): KeptPiece | null {
  const fenced = lineStart ? MATH_FENCED.exec(rest) : null;
  if (fenced) return { raw: fenced[0], block: true };
  const display = MATH_DISPLAY.exec(rest);
  if (display) return { raw: display[0], block: true };
  const inline = MATH_INLINE.exec(rest);
  return inline ? { raw: inline[0], block: false } : null;
}

type Range = readonly [from: number, to: number];

/** The rules of upstream: the signs stand close to the text, which has no empty line in it; those within code are code. */
function markLit(text: string, literal: readonly Range[]): string {
  const within = (at: number): boolean => literal.some(([from, to]) => at >= from && at < to);
  let out = "";
  let from = 0;
  for (let open = text.indexOf("=="); open >= 0; open = text.indexOf("==", open)) {
    const inner = open + 2;
    const empty = text.slice(inner).search(/\n[ \t>]*\n/);
    const limit = empty < 0 ? text.length : inner + empty;
    let close = -1;
    if (!within(open) && inner < text.length && !/\s/.test(text[inner]!)) {
      for (let at = inner + 1; at < limit && close < 0; at += 1) if (text.startsWith("==", at) && !within(at) && !/\s/.test(text[at - 1]!)) close = at;
    }
    if (close < 0) {
      open += 1;
      continue;
    }
    out += text.slice(from, open) + LIT + text.slice(inner, close) + UNLIT;
    from = open = close + 2;
  }
  return out + text.slice(from);
}

/** `lit`: some of the text is highlighted. */
export function cutPieces(text: string): { text: string; pieces: KeptPiece[]; lit: boolean } {
  const pieces: KeptPiece[] = [];
  const literal: Range[] = [];
  const places = /`+|~{3,}|\\|<|\$|\[/g;
  let out = "";
  let from = 0;
  const keep = (start: number, end: number): void => void literal.push([out.length + start - from, out.length + end - from]);
  for (let found = places.exec(text); found; found = places.exec(text)) {
    const [sign] = found;
    const at = found.index;
    const begin = at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
    const lineStart = LINE_START.test(text.slice(begin, at));
    if (sign[0] === "`" || sign[0] === "~") {
      // Code is code, whatever is in it.
      const fence = lineStart && sign.length >= 3;
      const closing = fence ? new RegExp(`\\n[ \\t>]*[${sign[0]}]{${sign.length},}[ \\t]*(?=\\n|$)`, "g") : new RegExp(`(?:^|[^\`])${sign}(?!\`)`, "g");
      closing.lastIndex = at + sign.length;
      const end = closing.exec(text);
      if (end) places.lastIndex = end.index + end[0].length;
      if (end && fence && at === begin && DRAWN_FENCE.test(text.slice(at + sign.length)) && /(?:^|\n[ \t]*\n)$/.test(text.slice(0, at)) && /^[ \t]*(?:\n[ \t]*(?:\n|$)|$)/.test(text.slice(places.lastIndex))) {
        out += text.slice(from, at) + mark(pieces.length);
        pieces.push({ raw: text.slice(at, places.lastIndex), block: true });
        from = places.lastIndex;
        continue;
      }
      if (end || fence) keep(at, end ? places.lastIndex : text.length);
      if (!end && fence) break;
      continue;
    }
    const rest = text.slice(at);
    let piece: KeptPiece | null;
    if (sign === "\\") {
      const tex = MATH_TEX.exec(rest);
      piece = tex ? { raw: tex[0], block: rest[1] === "[" } : null;
      if (!piece) {
        places.lastIndex = at + 2;
        keep(at, at + 2);
      }
    } else if (sign === "[") {
      const reference = text[at - 1] === "!" ? null : REFERENCE.exec(rest);
      piece = reference && { raw: reference[0], block: false };
    } else {
      const before = text.slice(0, begin).split("\n").at(-2);
      piece = sign === "<" ? htmlAt(rest, lineStart ? text.slice(begin, at) : null, before === undefined || /^[ \t>]*$/.test(before)) : mathAt(rest, lineStart);
      if (!piece && rest.startsWith("$$")) places.lastIndex = at + 2;
    }
    if (!piece) continue;
    out += text.slice(from, at) + mark(pieces.length);
    pieces.push(piece);
    from = at + piece.raw.length;
    places.lastIndex = from;
  }
  const rest = out + text.slice(from);
  // The line below a title is none.
  for (const line of rest.matchAll(/^ {0,3}=+[ \t]*$/gm)) literal.push([line.index, line.index + line[0].length]);
  const marked = rest.includes("==") ? markLit(rest, literal) : rest;
  return { text: marked, pieces, lit: marked.includes(LIT) };
}

/** Highlighted text as `<mark>`, which the view for reading knows. */
export function withMarks(text: string): string {
  if (!text.includes("==")) return text;
  const cut = cutPieces(text);
  return cut.lit ? putBack(cut.text.replaceAll(LIT, "<mark>").replaceAll(UNLIT, "</mark>"), cut.pieces.map((piece) => piece.raw)) : text;
}

/** Collects character ranges in `cut.text` that must never be wrapped by search/annotation marks. */
function protectedRanges(text: string): Range[] {
  const ranges: Range[] = [];
  for (const m of text.matchAll(/(?:^|\n)[ \t>]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t>]*\1[ \t]*(?=\n|$)|$)|(`+)[^`]*?\2|\ue000\d+\ue001|<mark>[\s\S]*?<\/mark>|\ue002[\s\S]*?\ue003|\]\([^)\n]*\)/g)) {
    const start = m.index;
    ranges.push([m[0].startsWith("](") ? start + 1 : start, start + m[0].length]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function overlapsRange(ranges: readonly Range[], start: number, end: number): boolean {
  return ranges.some(([from, to]) => start < to && end > from);
}

/** Wraps case-insensitive occurrences of `query` in prose with `<mark>`, skipping code/HTML/math/mentions/links. */
export function markSearchMatches(markdown: string, query: string): string {
  const needle = query.trim();
  if (!needle) return markdown;
  const cut = cutPieces(markdown);
  const blocked = protectedRanges(cut.text);
  const lower = cut.text.toLowerCase();
  const needleLower = needle.toLowerCase();
  let out = "";
  let pos = 0;
  let changed = false;
  for (let idx = lower.indexOf(needleLower, 0); idx >= 0; idx = lower.indexOf(needleLower, idx + needleLower.length)) {
    const end = idx + needleLower.length;
    if (overlapsRange(blocked, idx, end)) continue;
    out += `${cut.text.slice(pos, idx)}<mark>${cut.text.slice(idx, end)}</mark>`;
    pos = end;
    changed = true;
  }
  if (!changed) return markdown;
  out += cut.text.slice(pos);
  const restored = cut.lit ? out.replaceAll(LIT, "<mark>").replaceAll(UNLIT, "</mark>") : out;
  return putBack(restored, cut.pieces.map((piece) => piece.raw));
}

/** Highlights annotated quotes in prose and appends inline `[n]` badge markers without disturbing protected spans. */
export function markAnnotatedQuotes(
  markdown: string,
  annotations: readonly { index: number; quote: string }[],
): string {
  const valid = annotations
    .map((a) => ({ index: a.index, quote: a.quote.trim() }))
    .filter((a) => a.quote.length > 0 && a.index > 0);
  if (valid.length === 0) return markdown;
  const cut = cutPieces(markdown);
  const blocked = protectedRanges(cut.text);
  const lower = cut.text.toLowerCase();
  const hits: Array<{ start: number; end: number; index: number }> = [];
  for (const ann of valid) {
    let idx = cut.text.indexOf(ann.quote);
    let end = idx >= 0 ? idx + ann.quote.length : -1;
    while (idx >= 0 && overlapsRange(blocked, idx, end)) {
      idx = cut.text.indexOf(ann.quote, idx + 1);
      end = idx >= 0 ? idx + ann.quote.length : -1;
    }
    if (idx < 0) {
      const qLower = ann.quote.toLowerCase();
      idx = lower.indexOf(qLower);
      end = idx >= 0 ? idx + qLower.length : -1;
      while (idx >= 0 && overlapsRange(blocked, idx, end)) {
        idx = lower.indexOf(qLower, idx + 1);
        end = idx >= 0 ? idx + qLower.length : -1;
      }
    }
    if (idx < 0) continue;
    hits.push({ start: idx, end, index: ann.index });
    blocked.push([idx, end]);
  }
  if (hits.length === 0) return markdown;
  hits.sort((a, b) => a.start - b.start);
  let out = "";
  let pos = 0;
  for (const hit of hits) {
    if (hit.start < pos) continue;
    out += `${cut.text.slice(pos, hit.start)}<mark>${cut.text.slice(hit.start, hit.end)}</mark>\u00a0\`[${hit.index}]\``;
    pos = hit.end;
  }
  out += cut.text.slice(pos);
  const restored = cut.lit ? out.replaceAll(LIT, "<mark>").replaceAll(UNLIT, "</mark>") : out;
  return putBack(restored, cut.pieces.map((piece) => piece.raw));
}

// ---------------------------------------------------------------------------
// 2. In the document
// ---------------------------------------------------------------------------

export const putBack = (text: string, pieces: readonly string[]): string =>
  text
    .replace(/[\ue002\ue003]/g, "==")
    .replace(/\ue004/g, "\\=")
    .replace(MARK, (all, at: string) => pieces[Number(at)] ?? all);

const LINE_BREAK = /^<br\s*\/?>$/i;
const ITEMS = new Set(["listItem", "taskItem"]);
const CELLS = new Set(["tableCell", "tableHeader"]);
const has = (node: RichNodeJSON, mark: string): boolean => Boolean(node.marks?.some((one) => one.type === mark));

/** The text between two signs of a block is highlighted; one without the other is no sign. */
function lit(children: RichNodeJSON[]): RichNodeJSON[] {
  if (!children.some((node) => node.text && /[\ue002\ue003]/.test(node.text))) return children;
  const out: RichNodeJSON[] = [];
  let begun = -1;
  const put = (node: RichNodeJSON): void => void out.push(begun < 0 ? node : { ...node, marks: [...(node.marks ?? []), { type: HIGHLIGHT }] });
  for (const node of children) {
    for (const part of node.type === "text" ? node.text!.split(/([\ue002\ue003])/) : [null]) {
      if (part === null) put(node);
      else if (part === LIT) begun = out.length;
      else if (part === UNLIT) {
        if (begun < 0) put({ ...node, text: "==" });
        begun = -1;
      } else if (part) put({ ...node, text: part });
    }
  }
  if (begun < 0) return out;
  const open = out.slice(begun).map((node) => ({ ...node, marks: node.marks?.filter((one) => one.type !== HIGHLIGHT) }));
  return [...out.slice(0, begun), { type: "text", text: "==" }, ...open];
}

export function withPieces(doc: RichNodeJSON, pieces: readonly KeptPiece[]): RichNodeJSON {
  const raws = pieces.map((piece) => piece.raw);

  function textOf(node: RichNodeJSON): RichNodeJSON[] {
    const text = node.text ?? "";
    const out: RichNodeJSON[] = [];
    let from = 0;
    for (const found of text.matchAll(MARK)) {
      const raw = raws[Number(found[1])];
      if (raw === undefined) continue;
      if (found.index > from) out.push({ ...node, text: text.slice(from, found.index) });
      out.push({ type: KEPT_INLINE, attrs: { raw }, ...(node.marks ? { marks: node.marks } : {}) });
      from = found.index + found[0].length;
    }
    if (from < text.length) out.push({ ...node, text: text.slice(from) });
    return out;
  }

  /** `<br>` is a line break of the editor where one can be written: with something after it, and not in a table. */
  function broken(children: RichNodeJSON[]): RichNodeJSON[] {
    const out: RichNodeJSON[] = [];
    for (let at = 0; at < children.length; at += 1) {
      const node = children[at]!;
      const next = children[at + 1];
      if (node.type !== KEPT_INLINE || !LINE_BREAK.test(String(node.attrs?.raw)) || !next) {
        out.push(node);
        continue;
      }
      const rest = next.type === "text" ? next.text!.replace(/^[ \t]*\n/, "") : null;
      if (rest === "") {
        out.push(node);
        continue;
      }
      out.push({ type: "hardBreak", ...(node.marks ? { marks: node.marks } : {}) });
      if (rest !== null) children[at + 1] = { ...next, text: rest };
    }
    return out;
  }

  function dressed(node: RichNodeJSON, parent: RichNodeJSON | null, at: number): RichNodeJSON {
    // An address can have one too.
    const attrs = node.attrs && Object.fromEntries(Object.entries(node.attrs).map(([name, value]) => [name, typeof value === "string" ? putBack(value, raws) : value]));
    const marks = node.marks?.map((one) => (one.attrs ? { ...one, attrs: Object.fromEntries(Object.entries(one.attrs).map(([name, value]) => [name, typeof value === "string" ? putBack(value, raws) : value])) } : one));
    const own: RichNodeJSON = { ...node, ...(attrs ? { attrs } : {}), ...(marks ? { marks } : {}) };
    if (!node.content) return own;
    if (node.type === "codeBlock") return { ...own, content: node.content.map((text) => ({ ...text, text: putBack(text.text ?? "", raws) })) };
    const children = node.content.flatMap((child, index) => {
      const next = dressed(child, node, index);
      if (next.type !== "text") return [next];
      return next.marks?.some((one) => one.type === "code") ? [{ ...next, text: putBack(next.text ?? "", raws) }] : textOf(next);
    });
    const shown = lit(children);
    const [only] = shown;
    const alone = node.type === "paragraph" && shown.length === 1 && only!.type === KEPT_INLINE;
    // The first thing in a list item has to be a paragraph.
    if (alone && parent && !CELLS.has(parent.type) && !(ITEMS.has(parent.type) && at === 0) && pieces.some((piece) => piece.block && piece.raw === only!.attrs!.raw)) return { type: KEPT_BLOCK, attrs: only!.attrs };
    return { ...own, content: node.type === "paragraph" && parent && !CELLS.has(parent.type) ? broken(shown) : shown };
  }

  return dressed(doc, null, 0);
}

/** Whether there is something in the document that Markdown has no words for, or that would be read as something else. */
export const hasPieces = (node: RichNodeJSON): boolean =>
  node.type === KEPT_INLINE || node.type === KEPT_BLOCK || has(node, HIGHLIGHT) || (node.text?.includes("==") && !has(node, "code")) || Boolean(node.type !== "codeBlock" && node.content?.some(hasPieces));

/** The document in words Markdown has, and the pieces its marks stand for. */
export function withoutPieces(doc: RichNodeJSON): { doc: RichNodeJSON; pieces: string[] } {
  const pieces: string[] = [];
  const marked = (node: RichNodeJSON): RichNodeJSON => ({ type: "text", text: mark(pieces.push(String(node.attrs?.raw ?? "")) - 1), ...(node.marks ? { marks: node.marks } : {}) });
  /** A formula nothing was written in is not there. */
  const isEmpty = (node: RichNodeJSON): boolean => (node.type === KEPT_INLINE || node.type === KEPT_BLOCK) && mathOf(String(node.attrs?.raw ?? ""))?.tex === "";
  const bare = (node: RichNodeJSON): RichNodeJSON => {
    if (node.type === KEPT_INLINE) return marked(node);
    if (node.type === KEPT_BLOCK) return { type: "paragraph", content: [marked(node)] };
    if (node.text !== undefined) return has(node, "code") ? node : { ...node, text: node.text.replaceAll("==", EQUALS.repeat(2)) };
    if (!node.content || node.type === "codeBlock") return node;
    const children = node.content.filter((child) => !isEmpty(child));
    return { ...node, content: children.some((child) => has(child, HIGHLIGHT)) ? signed(children) : children.map(bare) };
  };

  /** With the signs around what is highlighted. Those stand close to the text, and in the marks that go on across them. */
  function signed(children: RichNodeJSON[]): RichNodeJSON[] {
    const out: RichNodeJSON[] = [];
    const sign = (text: string, inside: RichNodeJSON, outside: RichNodeJSON | undefined): RichNodeJSON => {
      const beside = new Set(outside?.marks?.map((one) => JSON.stringify(one)));
      const marks = (inside.marks ?? []).filter((one) => one.type !== HIGHLIGHT && one.type !== "code" && beside.has(JSON.stringify(one)));
      return { type: "text", text, ...(marks.length > 0 ? { marks } : {}) };
    };
    for (let at = 0; at < children.length; ) {
      if (!has(children[at]!, HIGHLIGHT)) {
        out.push(bare(children[at]!));
        at += 1;
        continue;
      }
      let end = at;
      // Code takes no such mark, but the text goes on after it.
      for (let next = at + 1; next < children.length && (has(children[next]!, HIGHLIGHT) || has(children[next]!, "code") || children[next]!.type !== "text"); next += 1) if (has(children[next]!, HIGHLIGHT)) end = next;
      const run = children.slice(at, end + 1);
      const spaces = (first: boolean): RichNodeJSON[] => {
        const taken: RichNodeJSON[] = [];
        for (;;) {
          const node = first ? run[0] : run.at(-1);
          if (node?.type !== "text" || has(node, "code")) return taken;
          const space = (first ? /^\s*/ : /\s*$/).exec(node.text!)![0];
          if (!space) return taken;
          if (first) taken.push({ ...node, text: space });
          else taken.unshift({ ...node, text: space });
          const rest = first ? node.text!.slice(space.length) : node.text!.slice(0, node.text!.length - space.length);
          if (rest) {
            run[first ? 0 : run.length - 1] = { ...node, text: rest };
            return taken;
          }
          if (first) run.shift();
          else run.pop();
        }
      };
      const before = spaces(true);
      const after = spaces(false);
      out.push(...before.map(bare));
      if (run.length > 0) out.push(sign(LIT, run[0]!, before.at(-1) ?? children[at - 1]), ...run.map(bare), sign(UNLIT, run.at(-1)!, after[0] ?? children[end + 1]));
      out.push(...after.map(bare));
      at = end + 1;
    }
    return out;
  }
  return { doc: bare(doc), pieces };
}

/** Whether each piece of `text` is in what was written of it, in the same order, and as much is highlighted; line breaks are written in another way. */
export function keepsPieces(text: string, written: string): boolean {
  const cut = cutPieces(text);
  if (cut.text.split(LIT).length !== cutPieces(written).text.split(LIT).length) return false;
  let from = 0;
  for (const { raw } of cut.pieces) {
    if (LINE_BREAK.test(raw)) continue;
    const at = written.indexOf(raw, from);
    if (at < 0) return false;
    from = at + raw.length;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 3. What one shows
// ---------------------------------------------------------------------------

export interface KeptMath {
  tex: string;
  display: boolean;
  /** The same formula with another text, as Markdown; `null` if nothing is left. */
  written: (tex: string) => string | null;
}

export function mathOf(raw: string): KeptMath | null {
  const [, open, inner, close] = /^(\$\$|\$|\\\(|\\\[)([\s\S]*?)(\$\$|\$|\\\)|\\\])$/.exec(raw) ?? [];
  if (open === undefined || inner === undefined || close === undefined) return null;
  const display = open === "$$" || open === "\\[";
  const fenced = display && /^[ \t]*\n/.test(inner);
  return {
    tex: inner.replace(/\n[ \t]*>[ \t]?/g, "\n").trim(),
    display,
    written: (next) => {
      const tex = (display ? next : next.replace(/[\n$`]+/g, " ")).trim();
      if (!tex) return null;
      return fenced || (display && tex.includes("\n")) ? `${open}\n${tex}\n${close}` : `${open}${tex}${close}`;
    },
  };
}

/** The words and the address of a mention or a link to a file. */
export function referenceOf(raw: string): { label: string; url: string } | null {
  const [whole, label, url] = REFERENCE.exec(raw) ?? [];
  return whole === raw && label && url ? { label: label.replace(/\\(.)/g, "$1"), url } : null;
}

export const referenceTo = (label: string, url: string): string => `[${label.replace(/[[\]\\]/g, "")}](${url})`;

/** Code in a fence, and the same fence around other code; `null` if nothing is left. */
export function fenceOf(raw: string): { code: string; written: (code: string) => string | null } | null {
  const [, fence, info, code] = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n?[ \t]*\1[`~]*[ \t]*$/.exec(raw) ?? [];
  if (fence === undefined || info === undefined || code === undefined) return null;
  return {
    code,
    written: (next) => {
      if (!next.trim()) return null;
      const longest = Math.max(0, ...[...next.matchAll(fence[0] === "`" ? /`+/g : /~+/g)].map((run) => run[0].length));
      const around = fence[0]!.repeat(Math.max(fence.length, longest >= 3 ? longest + 1 : 3));
      return `${around}${info}\n${next.replace(/\n+$/, "")}\n${around}`;
    },
  };
}

/** Before anything is written in it. */
export const EMPTY_MATH = "$$\n\n$$";

/** A formula whose last `$` was just typed: how it is written, else `null`. */
export function typedMath(before: string): string | null {
  const found = /(?:^|[^\\$])(\$\$[^$\n]+\$\$|\$[^\s$`](?:[^$\n`]*[^\s$`])?\$)$/.exec(before);
  return found?.[1] ?? null;
}

const entities = (text: string): string => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** An `<img>` by itself. */
export function pictureOf(raw: string): { src: string; alt: string; width: number | null; height: number | null } | null {
  if (!/^<img\s/i.test(raw) || TAG.exec(raw)?.[0] !== raw) return null;
  const attribute = (name: string): string => {
    const [, double, single, plain] = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(raw) ?? [];
    return entities(double ?? single ?? plain ?? "");
  };
  const src = attribute("src");
  const size = (name: string): number | null => (/^\d+(?:px)?$/.test(attribute(name)) ? Number.parseInt(attribute(name), 10) || null : null);
  return /^(?:https?:|attachment:|data:image\/)/i.test(src) ? { src, alt: attribute("alt"), width: size("width"), height: size("height") } : null;
}
