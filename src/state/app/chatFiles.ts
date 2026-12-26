/**
 * [INPUT]:  Paths a reply names: of files in the folder the task works in, or elsewhere on its machine.
 * [OUTPUT]: `chatPathKind`: whether there is such a file or folder. `openChatFile`: text and pictures show in the app, a
 *           folder in the sidebar, anything else is copied to this computer and opened with its own program there; scripts
 *           and installers are only saved. `popupChatFileMenu`: the other things to do with it. `revealPicture`, `openPictureHere`:
 *           a picture of the conversation as a file in its folder, or in the program for pictures.
 * [POS]:    `src/state/app/`. Upstream: `lib/remoteFileOpen.ts`, `lib/filePreview.ts`, `useFileChipContextMenu.tsx`,
 *           `main/file-browser/{chat-file,remote-file-cache}.ts`. The folder of the copies is the only one `nsh.json`
 *           lets the app open files from.
 */
import { Clipboard, signal, untracked, type Signal } from "nsh";
import { HostTools } from "beatrice-native";
import { Menu, openPath, revealPath } from "nsh/desktop";
import { readdir, rmdir, stat, unlink } from "fs/promises";
import process from "process";
import { ambiguous, isDangerousFile, isTextFile, nameOf, type PathInText } from "../models/fileTypes";
import { showToast } from "../../utils/toast";
import { getRasterMimeForPath } from "../models/reviewDiffModel";
import { tr, trVars } from "../../i18n";
import { buildSshProjectWorkingDir, parseAwbWorkdir, parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import { nodeRpc } from "../../transport/nodeClient";
import { downloadWorkspaceFile, fetchWorkspaceStat, operatorGetFile } from "../../transport/nodeM3/workspaceFsApi";
import { bytesToBase64 } from "../../utils/base64";
import { saveBytesLocally } from "../../utils/desktopDownload";
import { getAuthEpoch } from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import { filesTreeOpen, revealInTree } from "../filesTreeStore";
import { openImageLightbox, openTextLightbox } from "../lightboxStore";
import { activeSessionWorkspaceForeign, connectionMode, credentials, ensureRightSidebarVisible, filesDirPath, refreshCurrentCredentials, workFolder } from "./coreSignals";
import { openWorkspaceFile } from "./workspaceActions";
import { thisWindow } from "../windowState";
import { localFileName } from "../../utils/text";

export type PathKind = "file" | "directory" | "nonfile" | "unknown";

const MAX_BYTES = 2 * 1024 ** 3;
/** Whoever waits longer is told so. */
const NOTICE_MS = 600;
/** What could not be asked is asked again after this. */
const RETRY_MS = 30_000;
/** What was not there may have been made since. */
const GONE_MS = 10_000;
const KEPT_COPIES = 200;

interface Place {
  rootUri: string;
  /** In the folder of the task. */
  rel: string | null;
  /** Elsewhere, or in it when that cannot be told. */
  abs: string | null;
}

/** `folder`: that of the open task, unless it is said. */
function placeOf(path: string, folder?: string): Place | null {
  const rootUri = folder ?? workFolder()?.rootUri;
  if (!rootUri || (folder === undefined && activeSessionWorkspaceForeign())) return null;
  const clean = path.trim().replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (!clean || clean.split("/").includes("..")) return null;
  if (!clean.startsWith("/")) return /^[A-Za-z]:\//.test(clean) || clean.startsWith("~") ? null : { rootUri, rel: clean, abs: null };
  const ssh = parseSshProjectWorkingDir(rootUri);
  const { workspace, rel } = parseAwbWorkdir(rootUri);
  const root = ssh ? `${ssh.dir.replace(/\/+$/, "")}/` : `/workspaces/${[workspace, rel].filter(Boolean).join("/")}/`;
  const at = ssh ? (clean.startsWith(root) ? 0 : -1) : clean.indexOf(root);
  return at >= 0 ? { rootUri, rel: clean.slice(at + root.length), abs: null } : { rootUri, rel: null, abs: clean };
}

interface Facts {
  directory: boolean;
  size: number;
  mtime: number;
}

/** `null` when there is no such file, or none this account may see. */
async function factsOf(place: Place): Promise<Facts | null> {
  const creds = credentials();
  if (!creds) throw new Error("not signed in");
  try {
    const ssh = parseSshProjectWorkingDir(place.rootUri);
    if (place.rel !== null || ssh) {
      const root = place.rel !== null ? place.rootUri : buildSshProjectWorkingDir(ssh!.host, "/");
      const found = await fetchWorkspaceStat(creds, root, place.rel ?? place.abs!.slice(1), refreshCurrentCredentials);
      return found && { directory: found.type === "dir", size: found.size, mtime: found.mtime };
    }
    const found = await nodeRpc<{ type?: string; size?: number; mtime?: number }>(creds, "personal_stat", { path: place.abs }, refreshCurrentCredentials);
    return { directory: found.type === "dir", size: found.size ?? 0, mtime: found.mtime ?? 0 };
  } catch (err) {
    const { code = "", message = "" } = err as { code?: string; message?: string };
    if (/^fs_(?:not_found|path_escape|path_invalid|not_dir|not_a_directory)$/.test(code) || /ENOENT|no such file|not found|does not exist|traversal|Invalid path/i.test(message)) return null;
    throw err;
  }
}

async function bytesOf(place: Place): Promise<Uint8Array> {
  const creds = credentials();
  if (!creds) throw new Error("not signed in");
  const ssh = parseSshProjectWorkingDir(place.rootUri);
  if (place.rel !== null) return (await downloadWorkspaceFile(creds, place.rootUri, place.rel, refreshCurrentCredentials)).bytes;
  if (ssh) return (await downloadWorkspaceFile(creds, buildSshProjectWorkingDir(ssh.host, "/"), place.abs!.slice(1), refreshCurrentCredentials)).bytes;
  return operatorGetFile(creds, place.abs!, MAX_BYTES, refreshCurrentCredentials);
}

// ---------------------------------------------------------------------------
// Whether there is such a file
// ---------------------------------------------------------------------------

interface Known {
  kind: Signal<PathKind | undefined>;
  /** Rises when an unknown one may be asked about again, so that whoever shows it does. */
  again: Signal<number>;
  askedAt: number;
}

const known = new Map<string, Known>();

/** `undefined` until it has been answered. Whoever reads it is told of changes. */
export function chatPathKind(path: string): PathKind | undefined {
  if (connectionMode() !== "real") return undefined;
  const place = placeOf(path);
  if (!place) return "nonfile";
  const key = `${getAuthEpoch()}|${place.rootUri}|${place.rel ?? place.abs}`;
  let entry = known.get(key);
  if (!entry) {
    if (known.size >= 1000) known.delete(known.keys().next().value!);
    entry = { kind: signal<PathKind | undefined>(undefined), again: signal(0), askedAt: 0 };
    known.set(key, entry);
  }
  const { kind, again } = entry;
  again();
  if (Date.now() - entry.askedAt > (untracked(kind) === "nonfile" ? GONE_MS : entry.askedAt ? Number.POSITIVE_INFINITY : 0)) {
    entry.askedAt = Date.now();
    const asking = entry;
    void untracked(() => factsOf(place)).then(
      (facts) => kind.set(facts ? (facts.directory ? "directory" : "file") : "nonfile"),
      () => {
        kind.set("unknown");
        setTimeout(() => {
          asking.askedAt = 0;
          again.set(again() + 1);
        }, RETRY_MS);
      },
    );
  }
  return kind();
}

/** Whether a path in the text of a reply is shown as one. */
export function isShownAsFile(found: PathInText): boolean {
  const kind = chatPathKind(found.path);
  return kind === "file" || kind === "directory" || (kind === "unknown" && !ambiguous(found));
}

// ---------------------------------------------------------------------------
// A copy on this computer
// ---------------------------------------------------------------------------

const SEPARATOR = process.platform === "windows" ? "\\" : "/";
const copiesFolder = (): string | null => (process.cacheDir ? `${process.cacheDir}${SEPARATOR}chat-files` : null);

/** Short and the same for the same text (FNV-1a, twice). */
function hash(text: string): string {
  const half = (seed: number) => {
    let sum = seed;
    for (let i = 0; i < text.length; i += 1) sum = Math.imul(sum ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return sum.toString(16).padStart(8, "0");
  };
  return half(0x811c9dc5) + half(0x01234567);
}

/** A name Windows accepts too. */

/** The oldest copies go; one that is open in a program stays until the next time. */
async function dropOldCopies(folder: string): Promise<void> {
  const names = await readdir(folder);
  if (names.length <= KEPT_COPIES) return;
  const dated = await Promise.all(names.map(async (name) => ({ path: `${folder}${SEPARATOR}${name}`, at: (await stat(`${folder}${SEPARATOR}${name}`)).mtimeMs })));
  for (const { path } of dated.sort((a, b) => a.at - b.at).slice(0, names.length - KEPT_COPIES)) {
    for (const file of await readdir(path)) await unlink(`${path}${SEPARATOR}${file}`);
    await rmdir(path);
  }
}

const say = (key: string, tone: "error" | "info" = "error") => showToast({ title: tr(key), tone });

/** Tells the user when there is none to open. */
async function readable(path: string, folder?: string): Promise<{ place: Place; facts: Facts } | null> {
  const place = placeOf(path, folder);
  const facts = place && (await factsOf(place));
  if (facts) return { place, facts };
  say("chat.remoteFile.notFound");
  return null;
}

async function withNotice<T>(work: Promise<T>): Promise<T> {
  const timer = setTimeout(() => say("chat.remoteFile.fetching", "info"), NOTICE_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
  }
}

/** Each version of a file has a folder of its own, under the file's own name. */
async function copyHere(place: Place, facts: Facts): Promise<string> {
  const folder = copiesFolder();
  if (!folder) throw new Error("there is no place for copies on this computer");
  const path = place.rel ?? place.abs!;
  const version = hash([credentials()?.controlPlaneUrl, credentials()?.userId, place.rootUri, path, facts.size, facts.mtime].join("|"));
  return keepCopy(folder, version, nameOf(path), () => withNotice(bytesOf(place)));
}

async function keepCopy(folder: string, version: string, name: string, read: () => Promise<Uint8Array>): Promise<string> {
  const local = [folder, version, localFileName(name)].join(SEPARATOR);
  if (await stat(local).then(() => true, () => false)) return local;
  await HostTools.writeBytes("chat-files", local, await read());
  void dropOldCopies(folder).catch((err) => reportSilentError("chatFiles.dropOldCopies", err));
  return local;
}

/** Enough of a picture to tell it from another of the same size. */
const SAMPLES = 4096;

/** A picture of the conversation, which may be nowhere but in memory, as a file of this computer. */
async function pictureCopy({ name, bytes }: { name: string; bytes: Uint8Array }): Promise<string> {
  const folder = copiesFolder();
  if (!folder) throw new Error("there is no place for copies on this computer");
  const step = Math.max(1, Math.floor(bytes.length / SAMPLES));
  const some: number[] = [];
  for (let at = 0; at < bytes.length; at += step) some.push(bytes[at]!);
  return keepCopy(folder, hash(`${bytes.length}|${String.fromCharCode(...some.slice(0, SAMPLES))}`), name, async () => bytes);
}

export const revealPicture = async (picture: { name: string; bytes: Uint8Array }): Promise<void> => revealPath(await pictureCopy(picture));
export const openPictureHere = async (picture: { name: string; bytes: Uint8Array }): Promise<void> => openPath(await pictureCopy(picture));

// ---------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------

/** What goes wrong is said to the user; nothing is thrown. */
async function attempt(source: string, work: () => Promise<void>, failed = "chat.remoteFile.fetchFailed"): Promise<void> {
  try {
    await work();
  } catch (err) {
    reportSilentError(source, err);
    say(failed);
  }
}

async function saveOnly(place: Place): Promise<void> {
  const name = nameOf(place.rel ?? place.abs!);
  showToast({ title: trVars("chat.remoteFile.dangerousSaveOnly", { name }), tone: "info" });
  const saved = await saveBytesLocally(name, await withNotice(bytesOf(place)));
  showToast({ title: trVars("team.proj.files.downloaded", { path: saved.path }), tone: "success" });
}

async function openHere(path: string, folder?: string): Promise<void> {
  const found = await readable(path, folder);
  if (!found) return;
  if (isDangerousFile(path)) return saveOnly(found.place);
  const local = await copyHere(found.place, found.facts);
  await attempt("chatFiles.openPath", () => openPath(local), "chat.markdownRenderer.openWithAppFailed");
}

export async function showInSidebar(path: string, directory = false): Promise<void> {
  const rel = placeOf(path)?.rel;
  if (!rel) {
    say(directory ? "chat.remoteFile.outsideWorkdir" : "chat.markdownRenderer.openInSidebarFileBrowserOutsideWorkdir");
    return;
  }
  ensureRightSidebarVisible("files");
  if (directory) {
    filesDirPath.set(rel);
    filesTreeOpen.set(true);
    await revealInTree(rel, true);
  } else await openWorkspaceFile(rel);
}

/** `folder`: where `path` is, if that is not the folder the open task works in. */
export function openChatFile(path: string, line?: number, folder?: string): Promise<void> {
  const here = thisWindow();
  return attempt("chatFiles.open", async () => {
    // The demo has no machine to copy from.
    if (connectionMode() !== "real") return showInSidebar(path);
    if (isTextFile(path) && !/\.html?$/i.test(path)) {
      const found = await readable(path, folder);
      if (found?.facts.directory) return here(() => showInSidebar(path, true));
      if (found) openTextLightbox({ filePath: found.place.rel ?? found.place.abs!, fileName: nameOf(path), ...(line ? { initialLine: line } : {}) });
      return;
    }
    const mime = getRasterMimeForPath(path);
    const found = await readable(path, folder);
    if (!found) return;
    if (found.facts.directory) return here(() => showInSidebar(path, true));
    if (mime) {
      openImageLightbox(`data:${mime};base64,${bytesToBase64(await withNotice(bytesOf(found.place)))}`, nameOf(path));
      return;
    }
    await openHere(path, folder);
  });
}

/** A picture a reply names, as `data:`. */
export async function chatImageUri(path: string): Promise<string> {
  const mime = getRasterMimeForPath(path);
  const place = placeOf(path);
  if (!mime || !place) throw new Error(tr("chat.remoteFile.notFound"));
  return `data:${mime};base64,${bytesToBase64(await bytesOf(place))}`;
}

/** For the text preview, which reads files of the task's folder itself. */
export async function readTextElsewhere(absPath: string): Promise<{ content: string; size: number }> {
  const place = placeOf(absPath);
  if (!place) throw new Error(tr("chat.remoteFile.notFound"));
  const bytes = await bytesOf(place);
  return { content: new TextDecoder().decode(bytes), size: bytes.byteLength };
}

export function popupChatFileMenu(path: string, position?: { x: number; y: number }): void {
  const directory = connectionMode() === "real" && untracked(() => chatPathKind(path)) === "directory";
  const items = [
    { label: tr("chat.markdownRenderer.openInSidebarFileBrowser"), onSelect: () => void attempt("chatFiles.sidebar", () => showInSidebar(path, directory), "chat.markdownRenderer.openInSidebarFileBrowserFailed") },
    ...(directory || isDangerousFile(path) ? [] : [{ label: tr("chat.media.openWithApp"), onSelect: () => void attempt("chatFiles.open", () => openHere(path)) }]),
    ...(directory
      ? []
      : [
          {
            label: tr("chat.remoteFile.revealLocalCopy"),
            onSelect: () =>
              void attempt("chatFiles.reveal", async () => {
                const found = await readable(path);
                if (found) await revealPath(await copyHere(found.place, found.facts));
              }),
          },
        ]),
    {
      label: tr("chat.markdownRenderer.copyFilePath"),
      onSelect: () =>
        void Clipboard.writeText(path).then(
          () => showToast({ title: tr("chat.markdownRenderer.pathCopied"), tone: "success" }),
          () => say("chat.media.copyFailed"),
        ),
    },
  ];
  void Menu.popup(items, position).catch((err) => reportSilentError("chatFiles.menu", err));
}
