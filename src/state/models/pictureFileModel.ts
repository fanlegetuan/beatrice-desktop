/**
 * [INPUT]:  A picture as it is shown (data, an address, a file of a team space, a picture of a tool), strokes drawn on it.
 * [OUTPUT]: `readPicture`: its bytes; `drawPicture`: a PNG of it with the strokes; `copyPicture`: a PNG on the clipboard, with the text it
 *           stands for where the system can hold both; `pictureAsFile`, `savePicture`; `formulaUri`: a TeX formula as a picture; `pictureToSend`.
 * [POS]:    `src/state/models/`, canonical L4 home re-exported by `src/components/chat/pictureFile.ts`.
 */
import { Clipboard, Image, OffscreenCanvas } from "nsh";
import { Pictures } from "beatrice-native";
import { attachmentBlobId, loadBlobImageUri } from "./teamBlobImages";
import { credentials, refreshCurrentCredentials } from "../app/coreSignals";
import { isKeptImage, toolImageData } from "../toolImageStore";
import { base64ToBytes, bytesToBase64 } from "../../utils/base64";
import { saveBytesAs } from "../../utils/desktopDownload";
import { drawStrokes, strokeWidth, type Drawing, type Stroke } from "./pictureStrokes";

export interface PictureFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  /** What it was made of, so that it can be drawn on again. */
  drawing?: Drawing;
}

/** Puts a picture with the message being written. */
export type SendPicture = (picture: PictureFile) => Promise<void>;

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_SIDE = 16_384;
const MAX_PIXELS = 4096 * 4096;
/** So that text in it stays sharp when the picture is made larger. */
const EXPORT_SCALE = 3;

export const pngUri = (png: Uint8Array): string => `data:image/png;base64,${bytesToBase64(png)}`;

/** Files of a team space and pictures of tools have names of their own. */
export async function pictureUri(src: string): Promise<string> {
  const blobId = attachmentBlobId(src);
  const creds = credentials();
  if (blobId && creds) return loadBlobImageUri(creds, blobId, refreshCurrentCredentials);
  return isKeptImage(src) ? (toolImageData(src) ?? src) : src;
}

/** What a `data:` URI holds; `null` for any other address. */
export function readDataUri(uri: string): { mime: string; bytes: Uint8Array } | null {
  const head = /^data:([^,]*),/i.exec(uri);
  if (!head) return null;
  const [mime = "", ...rest] = head[1]!.split(";").map((part) => part.trim().toLowerCase());
  const body = uri.slice(head[0].length);
  return { mime, bytes: rest.includes("base64") ? base64ToBytes(body) : new TextEncoder().encode(decodeURIComponent(body)) };
}

export async function readPicture(src: string): Promise<{ mime: string; bytes: Uint8Array }> {
  const uri = await pictureUri(src);
  const known = readDataUri(uri);
  if (known) return known;
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) throw new Error("Picture too large");
  return { mime: (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(), bytes };
}

/** As sharp as wanted, as long as a canvas can hold it. */
export const exportScale = (width: number, height: number, wanted = EXPORT_SCALE): number =>
  Math.min(wanted, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));

export async function canvasPng(canvas: OffscreenCanvas, scale: number): Promise<Uint8Array> {
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png", scale })).arrayBuffer());
}

/** A drawing (an SVG) comes out larger than it is, on `background`; a photo keeps its size. */
export async function drawPicture(src: string, options: { strokes?: readonly Stroke[]; background?: string; margin?: number } = {}): Promise<Uint8Array> {
  const uri = await pictureUri(src);
  const { width, height } = await Image.getSize(uri);
  const margin = options.margin ?? 0;
  const canvas = new OffscreenCanvas(width + margin * 2, height + margin * 2);
  const cx = canvas.getContext("2d");
  if (options.background) {
    cx.fillStyle = options.background;
    cx.fillRect(0, 0, canvas.width, canvas.height);
  }
  cx.drawImage(uri, margin, margin, width, height);
  if (options.strokes?.length) drawStrokes(cx, options.strokes, width, height, strokeWidth(width, height));
  return canvasPng(canvas, exportScale(canvas.width, canvas.height, /^data:image\/svg/i.test(uri) ? EXPORT_SCALE : 1));
}

export async function copyPicture(png: Uint8Array, text = ""): Promise<void> {
  if (text && (await Pictures.copyWithText(png, text))) return;
  await Clipboard.writeImage(pngUri(png));
}

const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

/** What can be sent as it is; a model reads no other kinds. */
const SENT_AS_IS = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** `size` points per em. */
export async function formulaUri(tex: string, size: number, color: string): Promise<string> {
  return `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(await Pictures.formula(tex, size, color)))}`;
}

/** `stored`: where `src` is already. */
export async function pictureToSend(src: string, strokes: readonly Stroke[], stored?: string): Promise<PictureFile> {
  if (strokes.length === 0) {
    const { mime, bytes } = await readPicture(src);
    if (SENT_AS_IS.has(mime)) return { name: `image-${Date.now()}.${EXTENSION[mime]}`, mime, bytes };
  }
  const bytes = await drawPicture(src, { strokes });
  if (strokes.length === 0) return { name: `image-${Date.now()}.png`, mime: "image/png", bytes };
  return { name: `annotated-${Date.now()}.png`, mime: "image/png", bytes, drawing: { source: await pictureUri(src), strokes, ...(stored ? { stored } : {}) } };
}

/** It as a file, or a video, by the name it is shown with. */
export async function pictureAsFile(src: string, title: string, strokes: readonly Stroke[] = []): Promise<PictureFile> {
  const { mime, bytes } = strokes.length > 0 ? { mime: "image/png", bytes: await drawPicture(src, { strokes }) } : await readPicture(src);
  const [, stem = "", ending] = /^(.*?)(?:\.([a-z0-9]{1,5}))?$/is.exec((title.split(/[\\/]/).pop() ?? "").trim()) ?? [];
  return { name: `${stem || "image"}.${EXTENSION[mime] ?? ending ?? "png"}`, mime: mime || "application/octet-stream", bytes };
}

/** Where the user wants it. `false`: they gave up. */
export async function savePicture(src: string, title: string, strokes: readonly Stroke[] = []): Promise<boolean> {
  const { name, mime, bytes } = await pictureAsFile(src, title, strokes);
  return (await saveBytesAs(name, bytes, mime)) !== null;
}
