/**
 * [INPUT]:  Pictures the user attaches, before they are sent.
 * [OUTPUT]: `rememberAttachmentPicture`, `attachmentPicture`: the picture itself, for the card above the input. They are
 *           not kept with the draft, which only knows where the file went on the server; `wasAttachedNow` tells those that
 *           were attached or read since the app started. `pictureTypeOf`; `isPictureType`: whether a type is shown as a picture; a bitmap is
 *           made into a PNG for it, not every system draws one. `forgetAttachmentPictures` with the account.
 * [POS]:    `src/state/`, below the stores that use it. One that is not known any more is shown as a file.
 */
import { signal } from "nsh";
import { Pictures } from "beatrice-native";
import { bytesToBase64 } from "../utils/base64";
import { reportSilentError } from "./diagnosticsStore";

const MAX_BYTES = 10 * 1024 * 1024;
/** A bitmap of a large screen; it is far smaller as a PNG. */
const MAX_BITMAP = 100 * 1024 * 1024;
const MAX_SIDE = 12_000;
const MAX_PICTURES = 24;

const DRAWN = /^image\/(?:a?png|jpe?g|gif|webp)$/i;
const BITMAP = /^image\/(?:bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon)$/i;
/** The first bytes of files the system names no type for. */
const BEGINNINGS: readonly (readonly [RegExp, string])[] = [
  [/^\x89PNG/, "image/png"],
  [/^\xff\xd8\xff/, "image/jpeg"],
  [/^GIF8/, "image/gif"],
  [/^RIFF[^]{4}WEBP/, "image/webp"],
  [/^BM[^]{4}\0{4}/, "image/bmp"],
];

export const isPictureType = (mimeType: string): boolean => DRAWN.test(mimeType) || BITMAP.test(mimeType);

/** That of a picture is found out if the system did not name it. */
export function pictureTypeOf(bytes: Uint8Array, mimeType: string): string {
  if (mimeType && mimeType !== "application/octet-stream") return mimeType;
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  return BEGINNINGS.find(([beginning]) => beginning.test(start))?.[1] ?? mimeType;
}

const pictures = signal<ReadonlyMap<string, string>>(new Map());
/** Also those that were too many to keep. */
let attached = new Set<string>();

export function forgetAttachmentPictures(): void {
  pictures.set(new Map());
  attached = new Set();
}

function keep(id: string, bytes: Uint8Array, mimeType: string): void {
  if (bytes.byteLength > MAX_BYTES) return;
  const next = new Map(pictures());
  next.set(id, `data:${mimeType};base64,${bytesToBase64(bytes)}`);
  while (next.size > MAX_PICTURES) next.delete(next.keys().next().value!);
  pictures.set(next);
}

export function rememberAttachmentPicture(id: string, bytes: Uint8Array, mimeType: string): void {
  attached.add(id);
  const type = pictureTypeOf(bytes, mimeType);
  if (DRAWN.test(type)) return keep(id, bytes, type.toLowerCase() === "image/apng" ? "image/png" : type);
  if (!BITMAP.test(type) || bytes.byteLength > MAX_BITMAP) return;
  const mine = attached;
  Pictures.upright(bytes, MAX_SIDE).then(
    (png) => mine === attached && keep(id, png, "image/png"),
    (err) => reportSilentError("attachmentPreviews.bitmap", err),
  );
}

export const wasAttachedNow = (id: string): boolean => attached.has(id);

export const attachmentPicture = (id: string): string | null => pictures().get(id) ?? null;
