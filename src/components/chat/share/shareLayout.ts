/**
 * [INPUT]:  Messages already read into Markdown blocks, sizes of their images, a text measurer and the colors.
 * [OUTPUT]: `layoutShareImage`: the height of the picture and what to draw where. Pure, so it is testable without
 *           a canvas; `shareImage.ts` does the measuring and drawing.
 * [POS]:    `src/components/chat/share/`. Upstream clones the message's DOM (`lib/shareConversationImage.ts`); there
 *           is no DOM here, so the same Markdown document is laid out a second time.
 */
import type { TextViewBlock, TextViewInline } from "nsh/base";

export interface ShareFonts {
  ui: string;
  code: string;
}

export interface ShareColors {
  background: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  border: string;
  userBubble: string;
  userBorder: string;
  userText: string;
  codeBackground: string;
  codeBorder: string;
  inlineCodeBackground: string;
  tableHeaderBackground: string;
}

export interface TextMeasure {
  width: number;
  ascent: number;
  descent: number;
}

export type Measure = (text: string, font: string) => TextMeasure;

export interface ShareImageRef {
  src: string;
  width: number;
  height: number;
}

export type ShareMessage =
  | { role: "assistant"; blocks: readonly TextViewBlock[]; images: readonly string[]; skippedBefore: boolean }
  | { role: "user"; text: string; files: readonly string[]; images: readonly string[]; skippedBefore: boolean };

export type DrawOp =
  | { kind: "box"; x: number; y: number; w: number; h: number; radius: number; fill?: string; stroke?: string }
  | { kind: "text"; x: number; baseline: number; text: string; font: string; color: string }
  | { kind: "image"; src: string; x: number; y: number; w: number; h: number };

export interface ShareLayoutInput {
  messages: readonly ShareMessage[];
  /** Width of the text column, as in the chat. */
  contentWidth: number;
  images: ReadonlyMap<string, ShareImageRef>;
  /** Pictures standing in for Mermaid sources. */
  diagrams: ReadonlyMap<string, string>;
  measure: Measure;
  fonts: ShareFonts;
  colors: ShareColors;
  /** Around everything, else `SHARE_PADDING`. */
  padding?: number;
  /** Tables with lines around every cell, as the chat shows them. */
  grid?: boolean;
}

export interface ShareLayout {
  width: number;
  height: number;
  ops: DrawOp[];
}

export const SHARE_PADDING = 40;
const MESSAGE_GAP = 24;
const BODY = { size: 15, line: 24 };
const CODE = { size: 13, line: 20 };
const BLOCK_GAP = 14;
const USER_MAX_WIDTH = 488;
const HEADINGS: Record<number, { size: number; line: number }> = {
  1: { size: 22, line: 32 },
  2: { size: 19, line: 28 },
  3: { size: 17, line: 25 },
};

interface Run {
  text: string;
  font: string;
  color: string;
  underline?: boolean;
  strike?: boolean;
  background?: string;
}

type Piece = Run | { image: string; alt: string } | "break";

interface Style {
  size: number;
  line: number;
  weight: number;
  italic: boolean;
  color: string;
  underline?: boolean;
  strike?: boolean;
}

const WIDE = "\\u2e80-\\u2fff\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff10-\\uff19\\uff21-\\uff3a\\uff41-\\uff5a";
const CLOSING = "，。、；：！？）》」』】”’…";
const OPENING = "（《「『【“‘";
/** Places a line may break: after a space, around a CJK character, but not before closing or after opening marks. */
const ATOMS = new RegExp(
  `\\s+|[${OPENING}]*(?:[${WIDE}]|[^\\s${WIDE}${OPENING}${CLOSING}]+)[${CLOSING}]*|[${OPENING}${CLOSING}]+`,
  "gu",
);

export function splitBreakable(text: string): string[] {
  return text.match(ATOMS) ?? [];
}

class Painter {
  readonly ops: DrawOp[] = [];
  y = 0;

  constructor(private readonly input: ShareLayoutInput) {}

  private font(style: Style, family = this.input.fonts.ui, size = style.size): string {
    return `${style.italic ? "italic " : ""}${style.weight} ${size}px ${family}`;
  }

  body(color = this.input.colors.text): Style {
    return { size: BODY.size, line: BODY.line, weight: 400, italic: false, color };
  }

  private inline(nodes: readonly TextViewInline[], style: Style): Piece[] {
    const { colors, fonts } = this.input;
    const code = (text: string): Run => ({
      text,
      font: this.font(style, fonts.code, style.size - 1),
      color: style.color,
      background: colors.inlineCodeBackground,
    });
    return nodes.flatMap((node): Piece[] => {
      switch (node.type) {
        case "text":
          return [{ text: node.text, font: this.font(style), color: style.color, underline: style.underline, strike: style.strike }];
        case "strong":
          return this.inline(node.content, { ...style, weight: 700 });
        case "emphasis":
          return this.inline(node.content, { ...style, italic: true });
        case "strikethrough":
          return this.inline(node.content, { ...style, strike: true });
        case "underline":
        case "link":
          return this.inline(node.content, { ...style, underline: true });
        case "superscript":
        case "subscript":
        case "small":
        case "highlight":
        case "textStyle":
          return this.inline(node.content, style);
        case "code":
          return [code(node.code)];
        case "keyboard":
          return [code(node.text)];
        case "math":
          return [code(node.tex)];
        case "image":
          return [{ image: node.src, alt: node.alt ?? "" }];
        case "footnoteReference":
          return [{ text: `[${node.index}]`, font: this.font(style), color: style.color }];
        case "break":
          return ["break"];
        case "custom":
          // Code in a line, as the chat has prepared it.
          return node.text ? [code(node.text)] : [];
        default:
          return [];
      }
    });
  }

  /** Breaks runs into lines no wider than `width`. */
  private wrap(pieces: readonly Piece[], width: number): Array<Array<{ run: Run; x: number; w: number }>> {
    const { measure } = this.input;
    const lines: Array<Array<{ run: Run; x: number; w: number }>> = [[]];
    let x = 0;
    const newLine = () => {
      const line = lines[lines.length - 1];
      const last = line[line.length - 1];
      if (last && /\s$/.test(last.run.text)) {
        const text = last.run.text.trimEnd();
        last.run = { ...last.run, text };
        last.w = text ? measure(text, last.run.font).width : 0;
      }
      lines.push([]);
      x = 0;
    };
    const put = (run: Run, text: string, w: number) => {
      const line = lines[lines.length - 1];
      const last = line[line.length - 1];
      if (last && last.run.font === run.font && last.run.color === run.color && last.run.background === run.background &&
        last.run.underline === run.underline && last.run.strike === run.strike) {
        last.run = { ...last.run, text: last.run.text + text };
        last.w += w;
      } else {
        line.push({ run: { ...run, text }, x, w });
      }
      x += w;
    };
    for (const piece of pieces) {
      if (piece === "break") {
        newLine();
        continue;
      }
      if ("image" in piece) continue;
      for (const [i, part] of piece.text.split("\n").entries()) {
        if (i > 0) newLine();
        for (const atom of splitBreakable(part)) {
          const w = measure(atom, piece.font).width;
          // Closing punctuation after a change of style hangs into the margin rather than starting a line.
          if (x + w <= width || (x > 0 && CLOSING.includes(atom[0]))) {
            put(piece, atom, w);
          } else if (/^\s+$/.test(atom)) {
            newLine();
          } else if (w <= width) {
            newLine();
            put(piece, atom, w);
          } else {
            // Wider than a whole line (a long path or URL): break it anywhere.
            for (const char of atom) {
              const cw = measure(char, piece.font).width;
              if (x + cw > width && x > 0) newLine();
              put(piece, char, cw);
            }
          }
        }
      }
    }
    return lines;
  }

  private drawLines(
    lines: ReturnType<Painter["wrap"]>,
    x: number,
    width: number,
    lineHeight: number,
    baseFont: string,
    align: "left" | "center" | "right" = "left",
  ): void {
    const { ascent, descent } = this.input.measure("Ag", baseFont);
    for (const line of lines) {
      const last = line[line.length - 1];
      const used = last ? last.x + last.w : 0;
      const left = x + (align === "right" ? width - used : align === "center" ? (width - used) / 2 : 0);
      const baseline = this.y + (lineHeight - ascent - descent) / 2 + ascent;
      for (const { run, x: dx, w } of line) {
        if (!run.text) continue;
        if (run.background) {
          this.ops.push({
            kind: "box", x: left + dx - 2, y: baseline - ascent - 1, w: w + 4, h: ascent + descent + 2, radius: 5,
            fill: run.background,
          });
        }
        this.ops.push({ kind: "text", x: left + dx, baseline, text: run.text, font: run.font, color: run.color });
        if (run.underline) this.rule(left + dx, baseline + 2, w, run.color);
        if (run.strike) this.rule(left + dx, baseline - ascent * 0.3, w, run.color);
      }
      this.y += lineHeight;
    }
  }

  private rule(x: number, y: number, w: number, color: string): void {
    this.ops.push({ kind: "box", x, y, w, h: 1, radius: 0, fill: color });
  }

  private naturalWidth(pieces: readonly Piece[]): number {
    return Math.max(
      0,
      ...this.wrap(pieces, Number.POSITIVE_INFINITY).map((line) => {
        const last = line[line.length - 1];
        return last ? last.x + last.w : 0;
      }),
    );
  }

  image(src: string, x: number, width: number, maxHeight = Number.POSITIVE_INFINITY, align: "left" | "right" = "left"): boolean {
    const ref = this.input.images.get(src);
    if (!ref || ref.width <= 0 || ref.height <= 0) return false;
    const scale = Math.min(1, width / ref.width, maxHeight / ref.height);
    const w = ref.width * scale;
    this.ops.push({ kind: "image", src, x: align === "right" ? x + width - w : x, y: this.y, w, h: ref.height * scale });
    this.y += ref.height * scale;
    return true;
  }

  private text(
    nodes: readonly TextViewInline[],
    x: number,
    width: number,
    style: Style,
    align?: "left" | "center" | "right",
  ): void {
    // Images stand on lines of their own, between the text around them.
    let pending: Piece[] = [];
    const flush = () => {
      if (pending.some((p) => p === "break" || ("text" in p && p.text.trim()))) {
        this.drawLines(this.wrap(pending, width), x, width, style.line, this.font(style), align);
      }
      pending = [];
    };
    for (const piece of this.inline(nodes, style)) {
      if (piece !== "break" && "image" in piece) {
        flush();
        if (!this.image(piece.image, x, width) && piece.alt) {
          pending.push({ text: `[${piece.alt}]`, font: this.font(style), color: this.input.colors.textTertiary });
        }
      } else {
        pending.push(piece);
      }
    }
    flush();
  }

  blocks(blocks: readonly TextViewBlock[], x: number, width: number, color?: string, gap = BLOCK_GAP): void {
    blocks.forEach((block, i) => {
      if (i > 0) this.y += block.type === "heading" ? gap + 6 : gap;
      this.block(block, x, width, color);
    });
  }

  private block(block: TextViewBlock, x: number, width: number, color?: string): void {
    const { colors, fonts } = this.input;
    const style = this.body(color);
    switch (block.type) {
      case "paragraph":
        this.text(block.content, x, width, style, block.align);
        return;
      case "heading": {
        const heading = HEADINGS[block.level];
        this.text(block.content, x, width, heading ? { ...style, ...heading, weight: 600 } : { ...style, weight: 600 }, block.align);
        return;
      }
      case "blockquote": {
        const top = this.y;
        this.blocks(block.children, x + 16, width - 16, colors.textSecondary);
        this.ops.push({ kind: "box", x, y: top, w: 2, h: this.y - top, radius: 0, fill: colors.border });
        return;
      }
      case "list":
        block.items.forEach((item, i) => {
          if (i > 0) this.y += block.loose ? 10 : 4;
          const top = this.y;
          this.blocks(item.children, x + 24, width - 24, color, 6);
          if (this.y === top) this.y += style.line;
          this.marker(item.checked, block.ordered ? `${(block.start ?? 1) + i}.` : "•", x, top, style);
        });
        return;
      case "codeBlock": {
        const diagram = block.language === "mermaid" ? this.input.diagrams.get(block.code) : undefined;
        if (diagram && this.image(diagram, x, width)) return;
        this.code(block.code.replace(/\n$/, ""), x, width);
        return;
      }
      case "math":
        this.code(block.tex, x, width);
        return;
      case "table":
        this.table(block, x, width, style);
        return;
      case "rule":
        this.y += 8;
        this.rule(x, this.y, width, colors.border);
        this.y += 9;
        return;
      case "details":
        this.text(block.summary, x, width, { ...style, weight: 600 });
        if (block.children.length > 0) {
          this.y += 8;
          this.blocks(block.children, x, width, color);
        }
        return;
      default: {
        const text = "text" in block && typeof block.text === "string" ? block.text : "";
        if (text) this.drawLines(this.wrap([{ text, font: this.font(style, fonts.ui), color: style.color }], width), x, width, style.line, this.font(style));
      }
    }
  }

  private marker(checked: boolean | undefined, label: string, x: number, top: number, style: Style): void {
    const { colors, measure } = this.input;
    const font = this.font(style);
    const { width, ascent, descent } = measure(checked === undefined ? label : "✓", font);
    const baseline = top + (style.line - ascent - descent) / 2 + ascent;
    if (checked !== undefined) {
      this.ops.push({ kind: "box", x: x + 2, y: top + (style.line - 14) / 2, w: 14, h: 14, radius: 3, stroke: colors.textTertiary });
      if (checked) {
        this.ops.push({ kind: "text", x: x + 9 - width / 2, baseline, text: "✓", font, color: style.color });
      }
      return;
    }
    this.ops.push({ kind: "text", x: x + Math.max(0, 18 - width), baseline, text: label, font, color: style.color });
  }

  private code(source: string, x: number, width: number): void {
    const { colors, fonts, measure } = this.input;
    const font = `400 ${CODE.size}px ${fonts.code}`;
    const inner = width - 32;
    const box: DrawOp = {
      kind: "box", x, y: this.y, w: width, h: 0, radius: 12, fill: colors.codeBackground, stroke: colors.codeBorder,
    };
    this.ops.push(box);
    this.y += 16;
    const { ascent, descent } = measure("Ag", font);
    for (const raw of source.split("\n")) {
      // Long lines go on below: a picture does not scroll.
      let line = raw.replace(/\t/g, "    ");
      do {
        let fit = line.length;
        if (measure(line, font).width > inner) {
          let low = 1;
          let high = line.length;
          while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (measure(line.slice(0, middle), font).width <= inner) low = middle;
            else high = middle - 1;
          }
          fit = low;
        }
        if (line.slice(0, fit).trim()) {
          this.ops.push({
            kind: "text", x: x + 16, baseline: this.y + (CODE.line - ascent - descent) / 2 + ascent,
            text: line.slice(0, fit), font, color: colors.text,
          });
        }
        this.y += CODE.line;
        line = line.slice(fit);
      } while (line);
    }
    this.y += 16;
    box.h = this.y - box.y;
  }

  private table(block: Extract<TextViewBlock, { type: "table" }>, x: number, width: number, style: Style): void {
    const { colors } = this.input;
    const cell = { ...style, size: 14, line: 21 };
    const rows = [block.head, ...(block.rows ?? [])].filter((row) => row.length > 0);
    const columns = Math.max(0, ...rows.map((row) => row.length));
    if (columns === 0) return;
    const headed = block.head.length > 0;
    const pad = 12;
    const natural = Array.from({ length: columns }, (_, c) =>
      Math.max(...rows.map((row, r) =>
        row[c] ? this.naturalWidth(this.inline(row[c].content, { ...cell, weight: headed && r === 0 ? 600 : 400 })) : 0,
      )) + pad * 2 + 1,
    );
    const widths = fitColumns(natural, width);
    const start = this.y;
    const line = this.input.grid ? 1 : 0;
    if (line) this.y += line;
    rows.forEach((row, r) => {
      const top = this.y;
      const header = headed && r === 0;
      const background: DrawOp = { kind: "box", x, y: top, w: widths.reduce((a, b) => a + b, 0), h: 0, radius: 0, fill: colors.tableHeaderBackground };
      if (header) this.ops.push(background);
      let bottom = top;
      let left = x;
      row.forEach((entry, c) => {
        this.y = top + 8;
        const align = block.align?.[c];
        this.text(entry.content, left + pad, widths[c] - pad * 2, { ...cell, weight: header ? 600 : 400 }, align === "none" ? undefined : align);
        bottom = Math.max(bottom, this.y, top + 8 + cell.line);
        left += widths[c];
      });
      this.y = bottom + 8;
      background.h = this.y - top;
      this.rule(x, this.y, background.w, colors.border);
      this.y += 1;
    });
    if (line) {
      const total = widths.reduce((a, b) => a + b, 0);
      this.rule(x, start, total, colors.border);
      let edge = x;
      for (const w of [0, ...widths]) {
        edge += w;
        this.ops.push({ kind: "box", x: edge === x ? x : edge - line, y: start, w: line, h: this.y - start, radius: 0, fill: colors.border });
      }
    }
  }

  user(message: Extract<ShareMessage, { role: "user" }>, x: number, width: number): void {
    const { colors, measure } = this.input;
    const start = this.y;
    const next = () => {
      if (this.y > start) this.y += 8;
    };
    for (const src of message.images) {
      const before = this.y;
      next();
      if (!this.image(src, x, Math.min(width, 320), 240, "right")) this.y = before;
      else {
        const op = this.ops[this.ops.length - 1];
        if (op.kind === "image") op.x = x + width - op.w;
      }
    }
    const chip = `500 13px ${this.input.fonts.ui}`;
    for (const name of message.files) {
      next();
      const { width: w, ascent, descent } = measure(name, chip);
      const box = Math.min(width, w + 24);
      this.ops.push({ kind: "box", x: x + width - box, y: this.y, w: box, h: 28, radius: 14, fill: colors.userBubble, stroke: colors.userBorder });
      this.ops.push({ kind: "text", x: x + width - box + 12, baseline: this.y + (28 - ascent - descent) / 2 + ascent, text: name, font: chip, color: colors.userText });
      this.y += 28;
    }
    if (!message.text.trim()) return;
    next();
    const style = this.body(colors.userText);
    const lines = this.wrap([{ text: message.text.trim(), font: this.font(style), color: style.color }], Math.min(width, USER_MAX_WIDTH) - 34);
    const inner = Math.max(...lines.map((line) => (line.length ? line[line.length - 1].x + line[line.length - 1].w : 0)));
    const w = inner + 34;
    this.ops.push({
      kind: "box", x: x + width - w, y: this.y, w, h: lines.length * style.line + 26, radius: 12,
      fill: colors.userBubble, stroke: colors.userBorder,
    });
    this.y += 13;
    this.drawLines(lines, x + width - w + 17, inner, style.line, this.font(style));
    this.y += 13;
  }

  /** Shows that messages between two chosen ones were left out. */
  gap(x: number, width: number): void {
    const font = `400 14px ${this.input.fonts.ui}`;
    const { width: w } = this.input.measure("⋯", font);
    this.ops.push({ kind: "text", x: x + (width - w) / 2, baseline: this.y + 12, text: "⋯", font, color: this.input.colors.textTertiary });
    this.y += 14;
  }
}

/** Shrinks only the columns wider than an even share, so short labels keep their words whole. */
export function fitColumns(natural: readonly number[], width: number): number[] {
  if (natural.reduce((a, b) => a + b, 0) <= width) return [...natural];
  const fixed = new Set<number>();
  for (;;) {
    const left = width - [...fixed].reduce((sum, i) => sum + natural[i], 0);
    const share = left / (natural.length - fixed.size);
    const narrow = natural.findIndex((w, i) => !fixed.has(i) && w <= share);
    if (narrow < 0) return natural.map((w, i) => (fixed.has(i) ? w : share));
    fixed.add(narrow);
  }
}

export function layoutShareImage(input: ShareLayoutInput): ShareLayout {
  const painter = new Painter(input);
  const x = input.padding ?? SHARE_PADDING;
  painter.y = x;
  input.messages.forEach((message, i) => {
    if (i > 0) painter.y += MESSAGE_GAP;
    if (i > 0 && message.skippedBefore) {
      painter.gap(x, input.contentWidth);
      painter.y += MESSAGE_GAP;
    }
    if (message.role === "user") {
      painter.user(message, x, input.contentWidth);
      return;
    }
    painter.blocks(message.blocks, x, input.contentWidth);
    message.images.forEach((src, n) => {
      if (n > 0 || message.blocks.length > 0) painter.y += BLOCK_GAP;
      if (!painter.image(src, x, input.contentWidth) && (n > 0 || message.blocks.length > 0)) painter.y -= BLOCK_GAP;
    });
  });
  return { width: input.contentWidth + x * 2, height: Math.ceil(painter.y + x), ops: painter.ops };
}

/** One edge and the whole picture stay within what a canvas can hold; below 1 the text would not be readable. */
export function shareImageScale(width: number, height: number): number {
  return Math.min(2, 16_384 / Math.max(width, height), Math.sqrt((4096 * 4096) / (width * height)));
}
