/**
 * Pure monospace character-level (`word-break: break-all`) wrapping model for
 * `MarkdownCodeBlock`, matching Electron `CodeBlockPre` (`whitespace-pre-wrap break-all`)
 * while keeping syntax-highlighted token spans intact.
 */
import type { TextViewBlock, TextViewInline } from "nsh/base";
import type { PathInText } from "./fileTypes";

export interface HighlightedCodeSpan {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** Of added and removed lines. */
  background?: string;
}

/** Windows Consolas advance-width ratio per em (measured via DirectWrite & Electron DOM: 7.147px / 13px). */
export const CONSOLAS_CHAR_ADVANCE_EM = 0.5498;

/** Returns approximate monospace column width of one Unicode code point (1 for ASCII/narrow, 2 for CJK/wide). */
export function codePointMonoColumns(cp: number): number {
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  ) {
    return 2;
  }
  return 1;
}

/** Computes exact monospace character column budget for a measured inner code area width. */
export function computeCodeBlockMaxCols(
  innerWidthPt: number,
  fontSizePt: number,
  charAdvanceEm: number = CONSOLAS_CHAR_ADVANCE_EM,
): number {
  if (!Number.isFinite(innerWidthPt) || innerWidthPt <= 0 || fontSizePt <= 0) return 0;
  const charW = fontSizePt * charAdvanceEm;
  return Math.max(8, Math.floor(innerWidthPt / charW));
}

/**
 * Applies `whitespace-pre-wrap break-all` soft line wrapping to styled monospace spans
 * at `maxCols` columns without modifying the underlying source string used for copying.
 *
 * When `maxCols <= 0`, returns the spans unchanged (before initial layout measurement).
 */
export function wrapHighlightedSpansBreakAll(
  spans: readonly HighlightedCodeSpan[],
  maxCols: number,
): HighlightedCodeSpan[] {
  if (maxCols <= 0 || spans.length === 0) return [...spans];
  const out: HighlightedCodeSpan[] = [];
  let col = 0;

  for (const span of spans) {
    const src = span.text;
    const len = src.length;
    if (len === 0) continue;
    let runStart = 0;
    let parts: string[] | null = null;
    let i = 0;
    while (i < len) {
      const cp = src.codePointAt(i) ?? 32;
      const step = cp > 0xffff ? 2 : 1;
      if (cp === 10) {
        col = 0;
        i += 1;
        continue;
      }
      const w = codePointMonoColumns(cp);
      if (col > 0 && col + w > maxCols) {
        if (!parts) parts = [];
        if (i > runStart) parts.push(src.slice(runStart, i));
        parts.push("\n");
        runStart = i;
        col = 0;
      }
      col += w;
      i += step;
    }
    if (!parts) {
      out.push(span);
    } else {
      if (runStart < len) parts.push(src.slice(runStart));
      out.push({ ...span, text: parts.join("") });
    }
  }

  return out;
}

/**
 * Chunking rules for inline code promoted to contiguous `inline-code` custom pills.
 * Short multi-word spans (`<= 18` chars, e.g. `flexShrink: 0`, `HarmonyOS Sans SC`) stay a single
 * contiguous `<View>` so adjacent pill chunks never accumulate per-view Taffy subpixel width bloat
 * (`+1.34pt` per split boundary). Longer multi-word spans (`> 18` chars, e.g. `JetBrains Mono Variable`)
 * split at spaces (`\S+\s*|\s+`) and long spaceless identifiers (`> 36` chars) split at delimiter/24-char
 * boundaries so `TextView` wraps naturally like HTML `<code>` with zero orphan gray fragments and
 * 100% verbatim plain-text copy reconstruction.
 */
export const INLINE_CODE_WORD_SPLIT_MIN_LEN = 18;
export const INLINE_CODE_CUSTOM_MAX_LEN = 36;
export const INLINE_CODE_CUSTOM_NODE_NAME = "inline-code";
export const FILE_LINK_CUSTOM_NODE_NAME = "inline-file-link";

export interface InlineCodeTokenData {
  isFirst: boolean;
  isLast: boolean;
  /** Set when the code is the path of a file that is there. */
  file?: PathInText;
}

/** The path in a piece of text, when it is to be shown as a file. */
export type FileFinder = (text: string) => PathInText | null;

/** A link with a menu of its own. */
export const OWN_LINK_CUSTOM_NODE_NAME = "inline-own-link";

/** `"whole"`: its text is not broken over lines. */
export type OwnLinkTest = (url: string) => boolean | "whole";

export interface InlineFileLinkData {
  url: string;
  label: string;
}

function inlineNodesToPlainText(inlines: readonly TextViewInline[]): string {
  let out = "";
  for (const node of inlines) {
    if (node.type === "text") out += node.text;
    else if (node.type === "code") out += node.code;
    else if ("content" in node && Array.isArray(node.content)) {
      out += inlineNodesToPlainText(node.content as readonly TextViewInline[]);
    }
  }
  return out;
}

/** True when a Markdown link href targets a local/workspace file path rather than a web/app URI or anchor. */
export function isInlineFileLinkHref(rawHref: string | undefined): boolean {
  const href = (rawHref ?? "").trim();
  if (!href || href.startsWith("#")) return false;
  if (/^(https?:|mailto:|tel:|beatrice:|cindy:|xdt-maker:|javascript:|data:)/i.test(href)) {
    return false;
  }
  if (/^file:\/\//i.test(href)) return true;
  // Unix absolute path (`/dir/file.ext`) or Windows drive path (`C:\dir\file.ext`)
  if (/^\/[^\s/][^\s]*$/.test(href) && href.includes("/", 1)) return true;
  if (/^[a-zA-Z]:[\\/][^\s]+$/.test(href)) return true;
  return false;
}

/** Splits a single-line inline code span into contiguous wrappable chunks preserving every character verbatim. */
export function tokenizeInlineCodeSpan(code: string): string[] {
  if (!code) return [];
  if (/\s/.test(code) && code.length > INLINE_CODE_WORD_SPLIT_MIN_LEN) {
    return code.match(/\S+\s*|\s+/g) ?? [code];
  }
  if (code.length > INLINE_CODE_CUSTOM_MAX_LEN) {
    return code.match(/[^/._-]{1,24}[/._-]?|[/._-]/g) ?? [code];
  }
  return [code];
}

export function promoteInlineCodeInlines(
  inlines: readonly TextViewInline[],
  inLink = false,
  findFile?: FileFinder,
  isOwnLink?: OwnLinkTest,
): TextViewInline[] {
  const out: TextViewInline[] = [];
  for (const node of inlines) {
    if (
      node.type === "code" &&
      !inLink &&
      node.code.length > 0 &&
      !node.code.includes("\n")
    ) {
      const chunks = tokenizeInlineCodeSpan(node.code);
      const file = findFile?.(node.code) ?? undefined;
      chunks.forEach((chunk, idx) => {
        const data: InlineCodeTokenData = {
          isFirst: idx === 0,
          isLast: idx === chunks.length - 1,
          ...(file ? { file } : {}),
        };
        out.push({
          type: "custom",
          name: INLINE_CODE_CUSTOM_NODE_NAME,
          text: chunk,
          data,
          content: [{ type: "text", text: chunk }],
        });
      });
      continue;
    }
    if (node.type === "link") {
      if (isInlineFileLinkHref(node.url) || findFile?.(node.url)) {
        const label = inlineNodesToPlainText(node.content).trim() || node.url;
        const data: InlineFileLinkData = { url: node.url, label };
        out.push({
          type: "custom",
          name: FILE_LINK_CUSTOM_NODE_NAME,
          text: label,
          data,
          content: [{ type: "text", text: label }],
        });
        continue;
      }
      const own = !node.content.some((inner) => inner.type === "image") && isOwnLink?.(node.url);
      if (own) {
        const label = inlineNodesToPlainText(node.content).trim() || node.url;
        // In pieces, for the lines to break between them.
        for (const piece of own === "whole" ? [label] : tokenizeInlineCodeSpan(label)) {
          const data: InlineFileLinkData = { url: node.url, label: piece };
          out.push({ type: "custom", name: OWN_LINK_CUSTOM_NODE_NAME, text: piece, data, content: [{ type: "text", text: piece }] });
        }
        continue;
      }
      out.push({ ...node, content: promoteInlineCodeInlines(node.content, true, findFile, isOwnLink) });
      continue;
    }
    if ("content" in node && Array.isArray(node.content)) {
      out.push({
        ...node,
        content: promoteInlineCodeInlines(node.content as readonly TextViewInline[], inLink, findFile, isOwnLink),
      } as TextViewInline);
      continue;
    }
    out.push(node);
  }
  return out;
}

/** Recursively promotes eligible inline code spans across paragraphs, headings, lists, blockquotes, and tables. */
export function promoteInlineCodeBlocks(blocks: readonly TextViewBlock[], findFile?: FileFinder, isOwnLink?: OwnLinkTest): TextViewBlock[] {
  return blocks.map((block): TextViewBlock => {
    if (block.type === "paragraph" || block.type === "heading") {
      return { ...block, content: promoteInlineCodeInlines(block.content, false, findFile, isOwnLink) };
    }
    if (block.type === "blockquote" || block.type === "details") {
      return { ...block, children: promoteInlineCodeBlocks(block.children, findFile, isOwnLink) };
    }
    if (block.type === "list") {
      return {
        ...block,
        items: block.items.map((item) => ({
          ...item,
          children: promoteInlineCodeBlocks(item.children, findFile, isOwnLink),
        })),
      };
    }
    if (block.type === "table") {
      return {
        ...block,
        head: block.head.map((cell) => ({ ...cell, content: promoteInlineCodeInlines(cell.content, false, findFile, isOwnLink) })),
        rows: block.rows?.map((row) =>
          row.map((cell) => ({ ...cell, content: promoteInlineCodeInlines(cell.content, false, findFile, isOwnLink) })),
        ),
      };
    }
    return block;
  });
}


/** Whether there is a link to a web page among them that the text itself draws. */
export function hasWebLink(nodes: readonly (TextViewBlock | TextViewInline)[]): boolean {
  return nodes.some((node) => {
    if (node.type === "link") return /^https?:/i.test(node.url);
    if (node.type === "custom") return false;
    if (node.type === "list") return node.items.some((item) => hasWebLink(item.children));
    if (node.type === "table") return [node.head, ...(node.rows ?? [])].some((row) => row.some((cell) => hasWebLink(cell.content)));
    if ("children" in node && Array.isArray(node.children)) return hasWebLink(node.children);
    return "content" in node && Array.isArray(node.content) && hasWebLink(node.content);
  });
}
