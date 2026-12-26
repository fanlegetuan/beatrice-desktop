/**
 * [INPUT]:  The chosen messages, the chat's column width and the active theme.
 * [OUTPUT]: `buildShareImage`: a PNG of them, with secrets masked and the brand below. `buildTableImage`: one table alone.
 * [POS]:    `src/components/chat/share/`: reads, measures and draws; `shareLayout.ts` decides what goes where.
 */
import { Image, OffscreenCanvas, type CanvasRenderingContext2D } from "nsh";
import { TextView, type TextViewBlock, type TextViewInline, type TextViewTable } from "nsh/base";
import { Mermaid } from "beatrice-native";
import character from "../../../../assets/brand/share-character.jpg";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { buildPreviewFontFamily, uiFontFamily } from "../../../theme/fontPreferences";
import { FONT_CODE, FONT_UI } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { SoloMessage } from "../../../transport/types";
import { BRAND_ASSETS } from "../../BrandLockup";
import { hasExplicitQuoteMarkers, stripChatQuoteMarkerLines } from "../chatQuotesModel";
import { redactSensitiveText } from "../errorRedactionModel";
import { stripAgentReferenceSpans } from "../inlineChipsModel";
import { canvasPng, exportScale, pictureUri } from "../pictureFile";
import { hasRichAnswer, richAnswerText } from "../richAnswerModel";
import { displayAttachmentFilename, resolveUserMessageAttachedFiles } from "../userMessageAttachments";
import {
  layoutShareImage,
  shareImageScale,
  type DrawOp,
  type Measure,
  type ShareColors,
  type ShareImageRef,
  type ShareLayout,
  type ShareMessage,
} from "./shareLayout";

export class ShareImageTooLargeError extends Error {}

const FOOTER_GAP = 48;
const CHARACTER_SIZE = 40;
const LOGO_HEIGHT = 24;
const LOGO_RATIO = 2541 / 607;

function shareColors(): ShareColors {
  const tokens = activeTheme().tokens;
  return {
    background: themeColor("background", tokens.surface),
    text: themeColor("msg-assistant-text", tokens.textPrimary),
    textSecondary: themeColor("msg-blockquote-text", tokens.textSecondary),
    textTertiary: themeColor("text-tertiary", tokens.textTertiary),
    border: themeColor("border-default", tokens.borderDefault),
    userBubble: themeColor("msg-user-bg", tokens.surfaceCard),
    userBorder: themeColor("msg-user-border", tokens.borderSubtle),
    userText: themeColor("msg-user-text", tokens.textPrimary),
    codeBackground: themeColor("msg-code-block-bg", tokens.surfaceCard),
    codeBorder: themeColor("msg-code-block-border", tokens.borderDefault),
    inlineCodeBackground: themeColor("msg-md-inline-code-bg", tokens.surfaceElevated),
    tableHeaderBackground: themeColor("msg-table-header-bg", tokens.surfaceElevated),
  };
}

function inlineImages(nodes: readonly TextViewInline[]): string[] {
  return nodes.flatMap((node) =>
    node.type === "image" ? [node.src] : "content" in node && Array.isArray(node.content) ? inlineImages(node.content) : [],
  );
}

/** Image URLs and Mermaid sources anywhere in a document. */
export function collectBlockAssets(blocks: readonly TextViewBlock[]): { images: string[]; diagrams: string[] } {
  const images: string[] = [];
  const diagrams: string[] = [];
  const visit = (block: TextViewBlock): void => {
    if (block.type === "paragraph" || block.type === "heading") images.push(...inlineImages(block.content));
    else if (block.type === "blockquote") block.children.forEach(visit);
    else if (block.type === "details") {
      images.push(...inlineImages(block.summary));
      block.children.forEach(visit);
    } else if (block.type === "list") block.items.forEach((item) => item.children.forEach(visit));
    else if (block.type === "table") {
      for (const row of [block.head, ...(block.rows ?? [])]) for (const cell of row) images.push(...inlineImages(cell.content));
    } else if (block.type === "codeBlock" && block.language === "mermaid") diagrams.push(block.code);
  };
  blocks.forEach(visit);
  return { images, diagrams };
}

function toShareMessage(message: SoloMessage, skippedBefore: boolean): ShareMessage {
  const images = (message.mediaItems ?? []).flatMap((item) => (item.kind === "image" ? [item.src] : []));
  if (message.role === "user") {
    const raw = message.userPromptText ?? message.content;
    const spoken = stripAgentReferenceSpans(raw, message.agentReferences);
    const text = message.quotesEncoded || hasExplicitQuoteMarkers(raw) ? stripChatQuoteMarkerLines(spoken) : spoken;
    return {
      role: "user",
      skippedBefore,
      images,
      text: redactSensitiveText(text),
      files: resolveUserMessageAttachedFiles(message).map((f) => displayAttachmentFilename(f.remotePath, f.name)),
    };
  }
  const source = hasRichAnswer(message.content) ? richAnswerText(message.content) : message.content;
  // Masked before it is read as Markdown, so that no formatting inside a secret can keep part of it.
  const document = TextView.parse(redactSensitiveText(source), { math: true, alerts: true });
  return { role: "assistant", skippedBefore, images, blocks: document.blocks };
}

async function loadImages(sources: Iterable<string>): Promise<Map<string, ShareImageRef>> {
  const loaded = new Map<string, ShareImageRef>();
  await Promise.all(
    [...new Set(sources)].map(async (src) => {
      try {
        const uri = await pictureUri(src);
        const size = await Image.getSize(uri);
        loaded.set(src, { src: uri, width: size.width, height: size.height });
      } catch (err) {
        // The picture goes without it, showing its description where it has one.
        reportSilentError("chat.shareImage.loadImage", err);
      }
    }),
  );
  return loaded;
}

function createMeasure(cx: CanvasRenderingContext2D): Measure {
  const known = new Map<string, ReturnType<Measure>>();
  return (text, font) => {
    const key = `${font}\0${text}`;
    let result = known.get(key);
    if (!result) {
      cx.font = font;
      const metrics = cx.measureText(text);
      result = { width: metrics.width, ascent: metrics.fontBoundingBoxAscent, descent: metrics.fontBoundingBoxDescent };
      known.set(key, result);
    }
    return result;
  };
}

function draw(cx: CanvasRenderingContext2D, ops: readonly DrawOp[]): void {
  cx.textBaseline = "alphabetic";
  cx.textAlign = "left";
  for (const op of ops) {
    if (op.kind === "text") {
      cx.font = op.font;
      cx.fillStyle = op.color;
      cx.fillText(op.text, op.x, op.baseline);
    } else if (op.kind === "image") {
      cx.drawImage(op.src, op.x, op.y, op.w, op.h);
    } else {
      cx.beginPath();
      if (op.radius > 0) cx.roundRect(op.x, op.y, op.w, op.h, op.radius);
      else cx.rect(op.x, op.y, op.w, op.h);
      if (op.fill) {
        cx.fillStyle = op.fill;
        cx.fill();
      }
      if (op.stroke) {
        cx.strokeStyle = op.stroke;
        cx.lineWidth = 1;
        cx.stroke();
      }
    }
  }
}

async function drawFooter(cx: CanvasRenderingContext2D, layout: ShareLayout): Promise<void> {
  const logo = activeTheme().type === "dark" ? BRAND_ASSETS.logoDark : BRAND_ASSETS.logoLight;
  const [face] = await Promise.all([Image.getSize(character), Image.prefetch(logo)]);
  const logoWidth = LOGO_HEIGHT * LOGO_RATIO;
  const x = (layout.width - CHARACTER_SIZE - 8 - logoWidth) / 2;
  const y = layout.height - 40 + FOOTER_GAP;
  const side = Math.min(face.width, face.height);
  cx.save();
  cx.beginPath();
  cx.roundRect(x, y, CHARACTER_SIZE, CHARACTER_SIZE, 8);
  cx.clip();
  cx.drawImage(character, (face.width - side) / 2, (face.height - side) / 2, side, side, x, y, CHARACTER_SIZE, CHARACTER_SIZE);
  cx.restore();
  cx.drawImage(logo, x + CHARACTER_SIZE + 8, y + (CHARACTER_SIZE - LOGO_HEIGHT) / 2, logoWidth, LOGO_HEIGHT);
}

const shareFonts = () => ({ ui: buildPreviewFontFamily(uiFontFamily(), FONT_UI), code: FONT_CODE });
const createLayoutMeasure = (): Measure => createMeasure(new OffscreenCanvas(1, 1).getContext("2d"));

/** `width`: how wide it is in the chat; it becomes no wider than its text needs. */
export async function buildTableImage(table: TextViewTable, width: number): Promise<Uint8Array> {
  const block: TextViewBlock = { type: "table", ...table };
  const colors = shareColors();
  const layout = layoutShareImage({
    messages: [{ role: "assistant", blocks: [block], images: [], skippedBefore: false }],
    contentWidth: Math.max(320, Math.round(width)),
    images: await loadImages(collectBlockAssets([block]).images),
    diagrams: new Map(),
    measure: createLayoutMeasure(),
    fonts: shareFonts(),
    colors,
    padding: 0,
    grid: true,
  });
  const used = Math.ceil(Math.max(1, ...layout.ops.map((op) => (op.kind === "text" ? 0 : op.x + op.w))));
  const height = Math.max(1, layout.height);
  const canvas = new OffscreenCanvas(used, height);
  const cx = canvas.getContext("2d");
  cx.fillStyle = colors.background;
  cx.fillRect(0, 0, used, height);
  draw(cx, layout.ops);
  return canvasPng(canvas, exportScale(used, height));
}

export async function buildShareImage(
  chosen: ReadonlyArray<{ message: SoloMessage; skippedBefore: boolean }>,
  contentWidth: number,
): Promise<Uint8Array> {
  const messages = chosen.map(({ message, skippedBefore }) => toShareMessage(message, skippedBefore));
  const sources: string[] = [];
  const diagrams = new Map<string, string>();
  for (const message of messages) {
    sources.push(...message.images);
    if (message.role !== "assistant") continue;
    const assets = collectBlockAssets(message.blocks);
    sources.push(...assets.images);
    for (const code of assets.diagrams) {
      try {
        diagrams.set(code, Mermaid.renderDataUri(code));
      } catch (err) {
        // A diagram that cannot be drawn is shown as its source, as in the chat.
        reportSilentError("chat.shareImage.mermaid", err);
      }
    }
  }
  const images = await loadImages([...sources, ...diagrams.values()]);
  const colors = shareColors();
  const layout = layoutShareImage({
    messages,
    contentWidth: Math.max(320, Math.round(contentWidth)),
    images,
    diagrams,
    measure: createLayoutMeasure(),
    fonts: shareFonts(),
    colors,
  });
  const height = layout.height + FOOTER_GAP + CHARACTER_SIZE;
  const scale = shareImageScale(layout.width, height);
  if (scale < 1) throw new ShareImageTooLargeError("selection too large for one image");
  const canvas = new OffscreenCanvas(layout.width, height);
  const cx = canvas.getContext("2d");
  cx.fillStyle = colors.background;
  cx.fillRect(0, 0, layout.width, height);
  draw(cx, layout.ops);
  await drawFooter(cx, layout);
  const blob = await canvas.convertToBlob({ type: "image/png", scale });
  return new Uint8Array(await blob.arrayBuffer());
}
