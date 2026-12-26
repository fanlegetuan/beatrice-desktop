/**
 * [INPUT]:  Blob ids and signed-in credentials.
 * [OUTPUT]: `attachmentBlobId` / `hasAttachmentReference` (`attachment://` references), `imageDataUri`, and
 *           `loadBlobImageUri` — image bytes as a data URI, fetched once per account and blob;
 *           `rememberBlobImage` — a picture just uploaded, which need not be fetched back.
 * [POS]:    Leaf helper for images inside Team text (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { accountNamespace } from "../persistence";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { fetchTeamBlobBytes } from "../../transport/teamP2/issuesInboxApi";
import type { AwbSessionCredentials } from "../../transport/types";
import { bytesToBase64 } from "../../utils/base64";

const ATTACHMENT_REFERENCE = /^(?:attachment:\/\/|https:\/\/attachment\.beatrice\.invalid\/)([\w-]+)$/i;
const MAX_CACHED_IMAGES = 60;

export function attachmentBlobId(url: string | undefined): string | null {
  return ATTACHMENT_REFERENCE.exec((url ?? "").trim())?.[1] ?? null;
}

export function hasAttachmentReference(text: string): boolean {
  return /attachment:\/\/|\/\/attachment\.beatrice\.invalid\//i.test(text);
}

export function imageDataUri(bytes: Uint8Array, mime: string): string {
  return mime === "image/svg+xml"
    ? `data:image/svg+xml;utf8,${encodeURIComponent(new TextDecoder().decode(bytes))}`
    : `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/** Oldest first, so the entry to evict is the first key. */
const loadedImages = new Map<string, Promise<string>>();

function keepImage(key: string, image: Promise<string>): void {
  loadedImages.set(key, image);
  for (const oldest of loadedImages.keys()) {
    if (loadedImages.size <= MAX_CACHED_IMAGES) break;
    loadedImages.delete(oldest);
  }
}

export function rememberBlobImage(creds: AwbSessionCredentials, blobId: string, bytes: Uint8Array, mime: string): void {
  if (mime.startsWith("image/")) keepImage(`${accountNamespace(creds)}:${blobId}`, Promise.resolve(imageDataUri(bytes, mime)));
}

export function loadBlobImageUri(
  creds: AwbSessionCredentials,
  blobId: string,
  refreshToken: RefreshTokenFn,
): Promise<string> {
  const key = `${accountNamespace(creds)}:${blobId}`;
  const cached = loadedImages.get(key);
  if (cached) return cached;
  const loading = fetchTeamBlobBytes(creds, blobId, refreshToken).then(({ bytes, contentType }) => {
    const mime = contentType.split(";")[0].trim().toLowerCase();
    if (!mime.startsWith("image/")) throw new Error(`Not an image: ${mime}`);
    return imageDataUri(bytes, mime);
  });
  keepImage(key, loading);
  loading.catch(() => {
    // Evict failed image load from cache so later renders can retry; caller observes `loading`.
    if (loadedImages.get(key) === loading) loadedImages.delete(key);
  });
  return loading;
}
