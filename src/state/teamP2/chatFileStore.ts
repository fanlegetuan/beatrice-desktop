/**
 * [INPUT]:  The files the server put aside for a team chat as its tools read, wrote or made them (`team_media`).
 * [OUTPUT]: `chatFileFor`: the one a path in a reply stands for. `loadChatImage` and `openChatCopy` read it with a ticket for the
 *           folder of this chat: a picture is enlarged, a text shown.
 * [POS]:    `src/state/teamP2/`. Upstream: `main/team/teamConversationFiles.ts`, `chat/TeamConversationMedia.tsx`,
 *           `chat/ChatWindow.tsx` (`mediaUrl`).
 */
import { showToast } from "../../utils/toast";
import { loadBlobImageUri } from "../models/teamBlobImages";
import { tr } from "../../i18n";
import { fetchChatFile } from "../../transport/teamP2/chatApi";
import { bytesToBase64 } from "../../utils/base64";
import { credentials, refreshCurrentCredentials } from "../app/coreSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import { openImageLightbox, openToolPayloadLightbox } from "../lightboxStore";
import { chatFilesOf } from "./chatConversationStore";
import type { ConversationFile } from "./conversationReplies";

const MAX_TEXT = 1024 * 1024;
const MAX_IMAGE = 30 * 1024 * 1024;
const MAX_KEPT = 40;

/** By what the file begins with: its name says nothing certain, and nothing that can run may be shown as a picture. */
function imageKind(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

/** The copy made by the call itself where the call is known (`after`), else the latest one of the run. */
export function chatFileFor(chatId: string, runId: string, path: string, after?: number): ConversationFile | undefined {
  const copies = chatFilesOf(chatId).filter((file) => file.runId === runId && file.sourcePath === path);
  return after === undefined ? copies.at(-1) : copies.find((file) => file.seq >= after);
}

type Read = { kind: "image"; uri: string } | { kind: "text"; text: string };
const reads = new Map<string, Promise<Read>>();

async function read(chatId: string, file: ConversationFile): Promise<Read> {
  const creds = credentials();
  if (!creds) throw new Error("not signed in");
  if (file.blobId) return { kind: "image", uri: await loadBlobImageUri(creds, file.blobId, refreshCurrentCredentials) };
  const bytes = await fetchChatFile(creds, chatId, file.path, refreshCurrentCredentials);
  const kind = imageKind(bytes);
  if (kind && bytes.length <= MAX_IMAGE) return { kind: "image", uri: `data:${kind};base64,${bytesToBase64(bytes)}` };
  if (kind || bytes.length > MAX_TEXT || bytes.includes(0)) throw new Error("this file cannot be shown");
  return { kind: "text", text: new TextDecoder().decode(bytes) };
}

function readOnce(chatId: string, file: ConversationFile): Promise<Read> {
  const key = `${getAuthEpoch()}|${chatId}|${file.blobId ?? file.path}`;
  const known = reads.get(key);
  if (known) return known;
  const reading = read(chatId, file);
  reads.set(key, reading);
  reading.catch(() => {
    // Evict failed file read from dedupe cache so retries run; caller observes `reading`.
    reads.delete(key);
  });
  for (const oldest of reads.keys()) {
    if (reads.size <= MAX_KEPT) break;
    reads.delete(oldest);
  }
  return reading;
}

export async function loadChatImage(chatId: string, file: ConversationFile): Promise<string> {
  const found = await readOnce(chatId, file);
  if (found.kind !== "image") throw new Error("not a picture");
  return found.uri;
}

export async function openChatCopy(chatId: string, file: ConversationFile): Promise<void> {
  const epoch = getAuthEpoch();
  const name = file.sourcePath.split(/[/\\]/).pop() || file.sourcePath;
  try {
    const found = await readOnce(chatId, file);
    if (!isAuthEpochCurrent(epoch)) return;
    if (found.kind === "image") openImageLightbox(found.uri, name);
    else openToolPayloadLightbox({ payload: { kind: "text", title: name, text: found.text } });
  } catch (err) {
    // It may name a folder of the server or a ticket: only that it failed is said.
    reportSilentError("chat.file", err);
    showToast({ title: tr("chat.remoteFile.fetchFailed"), tone: "error" });
  }
}
