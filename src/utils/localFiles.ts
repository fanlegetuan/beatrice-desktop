/**
 * [INPUT]:  What was pasted into a field or let go over a view: files with their bytes, or `file:` addresses of files on this computer.
 * [OUTPUT]: `pastedFiles`, `droppedFiles`: those files as a file dialog gives them (`LocalFile`), read when asked for. Folders are left out;
 *           `foldersOf` names them. `pastedText`: a text as a file. A picture that Windows has on its clipboard as a bitmap becomes a PNG:
 *           no model reads bitmaps.
 * [POS]:    `src/utils/`, a leaf. NSH lets an app read what was pasted or dropped, and nothing beside it.
 */
import { stat, readFile } from "fs/promises";
import type { PasteEvent } from "nsh";
import type { RichEditorPastedFiles } from "nsh/base";
import { Pictures } from "beatrice-native";
import { fileAt, type FolderFile } from "./folderPicker";

export type LocalFile = Omit<FolderFile, "relativePath">;

/** `file:///C:/a%20b.txt` is `C:\a b.txt`, `file://host/share/x` is `\\host\share\x`. */
export function pathOfUri(uri: string): string | null {
  const [, host, path] = /^file:\/\/([^/]*)(\/.*)$/i.exec(uri) ?? [];
  if (path === undefined) return null;
  let plain: string;
  try {
    plain = decodeURIComponent(path);
  } catch {
    plain = path;
  }
  if (/^\/[a-z]:/i.test(plain)) return plain.slice(1).replace(/\//g, "\\");
  return host && host.toLowerCase() !== "localhost" ? `\\\\${host}${plain.replace(/\//g, "\\")}` : plain;
}

const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

async function atUris(uris: readonly string[]): Promise<LocalFile[]> {
  const found = await Promise.all(
    uris.map(async (uri): Promise<LocalFile | null> => {
      const path = pathOfUri(uri);
      if (path === null) return null;
      const name = nameOf(path);
      try {
        const about = await stat(path);
        return about.isFile() ? fileAt(name, about.size, () => readFile(path)) : null;
      } catch (err) {
        // Whoever reads it hears why it cannot be read.
        return fileAt(name, 0, () => Promise.reject(err));
      }
    }),
  );
  return found.flatMap((file) => file ?? []);
}

/** The folders among them. */
export async function foldersOf(uris: readonly string[]): Promise<string[]> {
  const paths = uris.flatMap((uri) => pathOfUri(uri) ?? []);
  const folders = await Promise.all(paths.map((path) => stat(path).then((about) => about.isDirectory(), () => false)));
  return paths.filter((_, at) => folders[at]);
}

const unread = ({ name, size, ...file }: { name: string; size: number; type?: string; mime?: string }): LocalFile => ({ name, type: file.type ?? file.mime ?? "", size, status: "tooLarge", file: null });

/** Longer sides are not made into a PNG. */
const MAX_SIDE = 12_000;

/** NSH names a picture without a file `image.…`; a bitmap copied as a file has a name of its own and stays what it is. */
async function pasted(file: (RichEditorPastedFiles | PasteEvent)["files"][number]): Promise<LocalFile> {
  const name = file.name || "image.png";
  if (name === "image.bmp") {
    try {
      const png = await Pictures.upright("data" in file ? file.data : new Uint8Array(await file.arrayBuffer()), MAX_SIDE);
      return fileAt("image.png", png.byteLength, () => Promise.resolve(png), "image/png");
    } catch {
      // It goes as it is.
    }
  }
  return "data" in file ? fileAt(name, file.data.byteLength, () => Promise.resolve(file.data), file.mime) : { name, type: file.type, size: file.size, status: "read", file };
}

/** A file copied in a file manager may come both with its bytes and by its address. */
export async function pastedFiles(paste: RichEditorPastedFiles | PasteEvent): Promise<LocalFile[]> {
  const read = await Promise.all(paste.files.map(pasted));
  const known = new Set([...paste.files, ...paste.tooLarge].map((file) => file.name));
  return [...read, ...paste.tooLarge.map(unread), ...(await atUris(paste.uris.filter((uri) => !known.has(nameOf(pathOfUri(uri) ?? "")))))];
}

/** A text as a file. */
export const pastedText = (text: string): LocalFile => {
  const bytes = new TextEncoder().encode(text);
  return fileAt("pasted-text.txt", bytes.byteLength, () => Promise.resolve(bytes), "text/plain");
};

export interface FileDrop {
  uris: readonly string[];
  files: readonly { file: File | null; name: string; type: string; size: number; status: "read" | "tooLarge" }[];
}

export const droppedFiles = async ({ uris, files }: FileDrop): Promise<LocalFile[]> => (files.length > 0 ? files.map((file): LocalFile => ({ ...file })) : atUris(uris));
