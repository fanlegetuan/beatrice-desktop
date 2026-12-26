/**
 * [INPUT]:  Pictures that go with the message being written, with what the user drew on them, and those that were sent.
 * [OUTPUT]: `fileToSend`: a file that was pasted or picked as an attachment, there at once while it is sent to the folder; `picturesForModel`:
 *           sent pictures as a model that takes them with the message gets them; `attachPictureToComposer`: a picture of the conversation put with the message; `redrawn`: the attachment with other strokes;
 *           `drawAttachments`: what is drawn put into the pictures and sent to the folder, once, when the message goes out;
 *           `recallAttachmentPicture`: one of a draft, read again after a restart;
 *           `putBack`: the message as it was when that failed; `sentPictureUri`: a sent picture, or what it was before it was drawn on; `sentPictureNow`: the same
 *           if it is here already, as one sent since the app was started is.
 * [POS]:    `src/state/app/`. Upstream: `lib/annotationBurnIn.ts` (`materializeAnnotatedAttachmentsForSend`), `ImageLightbox.tsx`.
 */
import { Pictures } from "beatrice-native";
import { ensureServerCwd } from "../../agent/agentManager";
import type { ModelPicture } from "../../agent/types";
import { pictureToSend, readPicture, type PictureFile } from "../models/pictureFileModel";
import type { Drawing } from "../models/pictureStrokes";
import { getRasterMimeForPath } from "../models/reviewDiffModel";
import { awbServerWorkdir } from "../../protocol/awbProfile";
import { attachmentPlace, downloadWorkspaceFile, uploadWorkspaceFile } from "../../transport/nodeM3/workspaceFsApi";
import type { AwbSessionCredentials, ComposerAttachment, ConnectionMode } from "../../transport/types";
import { base64ToBytes, bytesToBase64 } from "../../utils/base64";
import { messageOf } from "../../utils/errors";
import { showToast } from "../../utils/toast";
import { attachmentPicture, isPictureType, pictureTypeOf, rememberAttachmentPicture, wasAttachedNow } from "../attachmentPreviews";
import { sendFile } from "../attachmentUploads";
import { getAuthEpoch } from "../authEpoch";
import { getSessionComposerDraft, saveSessionComposerDraft, type SessionComposerDraft } from "../composerDraftStore";
import { reportSilentError } from "../diagnosticsStore";
import { captureComposerAttachmentUploadScope, connectionMode, credentials, deliverComposerAttachmentForScope, refreshCurrentCredentials, sessions, workspaces } from "./coreSignals";

interface Place {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  rootUri: string;
}

let attached = 0;

/** The bubble of the message shows it without asking the server for it. */
function keepSent(rootUri: string, { id, remotePath }: ComposerAttachment): void {
  const uri = attachmentPicture(id);
  if (uri) keepLoaded(keyOf(rootUri, remotePath), { uri, reading: Promise.resolve(uri) });
}

/** Is sent meanwhile; whoever sends the message waits for that (`allSent`). */
export function fileToSend({ name, mime, bytes }: PictureFile, place: Place): ComposerAttachment {
  const { mode, creds, rootUri } = place;
  const workdir = awbServerWorkdir(rootUri);
  const real = mode === "real" && creds;
  const attachment: ComposerAttachment = {
    id: `att-${Date.now()}-${++attached}-${name}`,
    name,
    remotePath: real ? attachmentPlace(workdir, name) : `uploads/${name}`,
    size: bytes.byteLength,
    mimeType: pictureTypeOf(bytes, mime) || "application/octet-stream",
  };
  rememberAttachmentPicture(attachment.id, bytes, attachment.mimeType);
  if (!real) return attachment;
  keepSent(rootUri, attachment);
  const epoch = getAuthEpoch();
  sendFile(attachment.remotePath, async () => {
    await ready(place);
    await uploadWorkspaceFile(credentials() ?? creds, workdir, name, bytes, attachment.mimeType, refreshCurrentCredentials, { place: attachment.remotePath });
  }).catch((err) => {
    reportSilentError("solo.sendFile", err);
    if (epoch === getAuthEpoch()) showToast({ title: `${name}: ${messageOf(err)}`, tone: "error" });
  });
  return attachment;
}

async function upload({ name, mime, bytes }: PictureFile, { mode, creds, rootUri }: Place): Promise<ComposerAttachment> {
  const attachment: ComposerAttachment =
    mode === "real" && creds
      ? await uploadWorkspaceFile(creds, awbServerWorkdir(rootUri), name, bytes, mime, refreshCurrentCredentials)
      : { id: `picture-${Date.now()}-${name}`, name, remotePath: `uploads/${name}`, size: bytes.byteLength, mimeType: mime };
  rememberAttachmentPicture(attachment.id, bytes, mime);
  keepSent(rootUri, attachment);
  return attachment;
}

async function ready({ mode, creds, rootUri }: Place): Promise<void> {
  if (mode !== "real" || !creds || !rootUri.startsWith("ssh://")) return;
  await ensureServerCwd(creds, rootUri, "", refreshCurrentCredentials).catch((err) => reportSilentError("solo.ensureServerCwd", err));
}

/** Puts a picture with the message being written in a task, else the open one. One that is drawn on goes to the folder with the message. */
export async function attachPictureToComposer(picture: PictureFile, sessionId?: string): Promise<void> {
  const scope = captureComposerAttachmentUploadScope(sessionId);
  if (!scope) throw new Error("No task is open");
  const { name, mime, bytes, drawing } = picture;
  const place = { mode: scope.mode, creds: scope.creds, rootUri: scope.workspaceRootUri };
  const attachment: ComposerAttachment = drawing
    ? { id: `drawn-${Date.now()}-${name}`, name, remotePath: "", size: bytes.byteLength, mimeType: mime, drawing }
    : fileToSend(picture, place);
  if (!deliverComposerAttachmentForScope(scope, attachment)) throw new Error("The message it was for is gone");
}

/** Asked for once; one that cannot be read stays a file. */
export async function recallAttachmentPicture({ id, remotePath }: ComposerAttachment, rootUri: string | undefined): Promise<void> {
  const mime = getRasterMimeForPath(remotePath);
  const creds = credentials();
  if (connectionMode() !== "real" || !creds || !rootUri || !mime || !isPictureType(mime) || /^https?:/i.test(remotePath) || wasAttachedNow(id)) return;
  const epoch = getAuthEpoch();
  try {
    const { bytes } = await downloadWorkspaceFile(creds, rootUri, remotePath, refreshCurrentCredentials);
    if (epoch === getAuthEpoch()) rememberAttachmentPicture(id, bytes, mime);
  } catch (err) {
    reportSilentError("solo.recallAttachmentPicture", err);
  }
}

/** Without strokes it is the picture it was. */
export function redrawn(attachment: ComposerAttachment, drawing: Drawing): ComposerAttachment {
  const { drawing: _before, ...plain } = attachment;
  return drawing.strokes.length === 0 && attachment.remotePath ? plain : { ...plain, drawing };
}

/** Enough for the largest picture. */
const rounded = (value: number): number => Math.round(value * 100_000) / 100_000;

async function drawn(attachment: ComposerAttachment, place: Place, draw: typeof pictureToSend): Promise<ComposerAttachment> {
  const { drawing, ...plain } = attachment;
  if (!drawing) return attachment;
  const { source, strokes, stored } = drawing;
  if (strokes.length === 0) {
    if (!stored || /^https?:/i.test(stored)) return upload(await draw(source, []), place);
    const { mime, bytes } = await readPicture(source);
    return { ...plain, remotePath: stored, mimeType: mime, size: bytes.byteLength };
  }
  const sent = await upload(await draw(source, strokes), place);
  let before = stored ?? (/^https?:/i.test(source) ? source : null);
  if (!before) {
    try {
      before = (await upload(await draw(source, []), place)).remotePath;
    } catch (err) {
      // What is drawn goes out all the same; it can only not be changed later.
      reportSilentError("solo.keepUndrawnPicture", err);
      return sent;
    }
  }
  return { ...sent, drawn: { before, strokes: strokes.map((stroke) => stroke.map(({ x, y }) => ({ x: rounded(x), y: rounded(y) }))) } };
}

export const isDrawnOn = (attachment: ComposerAttachment): boolean => attachment.drawing !== undefined;

export async function drawAttachments(attachments: readonly ComposerAttachment[], rootUri: string, draw = pictureToSend): Promise<ComposerAttachment[]> {
  const place = { mode: connectionMode(), creds: credentials(), rootUri };
  await ready(place);
  return Promise.all(attachments.map((attachment) => drawn(attachment, place, draw)));
}

/** Before whatever was written since. */
export function putBack(sessionId: string, before: SessionComposerDraft): void {
  const now = getSessionComposerDraft(sessionId);
  saveSessionComposerDraft(
    sessionId,
    now
      ? { text: [before.text, now.text].filter(Boolean).join("\n\n"), docJson: null, hasAtomChips: false, attachments: [...before.attachments, ...now.attachments] }
      : before,
  );
}

interface Loaded {
  /** Once it is there. */
  uri?: string;
  reading: Promise<string>;
}

const KEPT = 24;
const loaded = new Map<string, Loaded>();

const keyOf = (rootUri: string, path: string): string => `${getAuthEpoch()}|${rootUri}|${path}`;

function keepLoaded(key: string, picture: Loaded): void {
  loaded.set(key, picture);
  while (loaded.size > KEPT) loaded.delete(loaded.keys().next().value!);
}

/** A worktree lies below the folder of the project, which is what paths are seen from. */
function folderOf(sessionId: string): string | undefined {
  const session = sessions().find((s) => s.id === sessionId);
  return workspaces().find((w) => w.id === session?.workspaceId)?.rootUri;
}

export function sentPictureNow(sessionId: string, path: string): string | undefined {
  const rootUri = folderOf(sessionId);
  return /^https?:/i.test(path) ? path : rootUri && loaded.get(keyOf(rootUri, path))?.uri;
}

/** `path` as the message names it: below the folder of the task's project, even if the task works in a worktree; or an address. */
export function sentPictureUri(sessionId: string, path: string): Promise<string> {
  if (/^https?:/i.test(path)) return Promise.resolve(path);
  const rootUri = folderOf(sessionId);
  const creds = credentials();
  const mime = getRasterMimeForPath(path);
  if (!rootUri || !creds || !mime || connectionMode() !== "real") return Promise.reject(new Error("Not there"));
  const key = keyOf(rootUri, path);
  const known = loaded.get(key);
  if (known) return known.reading;
  const picture: Loaded = {
    reading: downloadWorkspaceFile(creds, rootUri, path, refreshCurrentCredentials).then(({ bytes }) => (picture.uri = `data:${mime};base64,${bytesToBase64(bytes)}`)),
  };
  picture.reading.catch(() => {
    // Evict failed download from dedupe cache so later renders can retry; caller observes picture.reading.
    loaded.delete(key);
  });
  keepLoaded(key, picture);
  return picture.reading;
}

/** Upstream `image-resizer.ts`: longer sides tell the model nothing more, small files go as they are. */
const MODEL_SIDE = 1568;
const SMALL = 500_000;
/** Upstream `CLAUDE_INLINE_IMAGE_MAX_ENCODED_BYTES`; all of a message have to fit into one frame of the connection, which takes 8 MiB. */
const MOST = 5 * 1024 * 1024;
const MOST_OF_ALL = 7 * 1024 * 1024;
const MODEL_TYPES = [
  ["iVBOR", "image/png"],
  ["/9j/", "image/jpeg"],
  ["R0lGOD", "image/gif"],
  ["UklGR", "image/webp"],
] as const;

async function forModel(uri: string): Promise<ModelPicture | null> {
  let data = uri.slice(uri.indexOf(",") + 1);
  if (!uri.startsWith("data:") || !data) return null;
  if ((data.length * 3) / 4 > SMALL) {
    try {
      data = bytesToBase64(await Pictures.forModel(base64ToBytes(data), MODEL_SIDE));
    } catch {
      // It goes as it is, if it is not too large.
    }
  }
  const mediaType = MODEL_TYPES.find(([begin]) => data.startsWith(begin))?.[1];
  return mediaType && data.length <= MOST ? { mediaType, data } : null;
}

/** Those of `files` that are here and fit, with their names. The agent reads the others by their paths. */
export async function picturesForModel(sessionId: string, files: readonly { name: string; remotePath: string }[]): Promise<{ names: string[]; pictures: ModelPicture[] }> {
  const made = await Promise.all(
    files.map(async ({ name, remotePath }) => {
      const uri = sentPictureNow(sessionId, remotePath);
      return { name, picture: uri ? await forModel(uri) : null };
    }),
  );
  const names: string[] = [];
  const pictures: ModelPicture[] = [];
  let size = 0;
  for (const { name, picture } of made) {
    if (!picture || size + picture.data.length > MOST_OF_ALL) continue;
    size += picture.data.length;
    names.push(name);
    pictures.push(picture);
  }
  return { names, pictures };
}

export const isSentPicture = (file: { remotePath: string }): boolean => getRasterMimeForPath(file.remotePath) !== null;
