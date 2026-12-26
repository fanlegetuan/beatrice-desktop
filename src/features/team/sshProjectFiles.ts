/**
 * [INPUT]:  Files of a project that lies on a computer reached over SSH.
 * [OUTPUT]: `readSshFile`: one, piece by piece, for the server gives only small ones at once; `zipSshFolder`: all that is in a folder as a
 *           ZIP, which the server does not make of such a one.
 * [POS]:    `src/features/team/`, for `ProjectFilesPage.tsx`. Upstream: `main/team/projectSshDownload.ts`.
 */
import { tr } from "../../i18n";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { teamRequest } from "../../transport/team/core";
import { listProjectResourceFiles } from "../../transport/teamP1Client";
import type { AwbSessionCredentials } from "../../transport/types";
import { base64ToBytes } from "../../utils/base64";
import { buildStoreZip, type ZipStoreEntry } from "../../utils/zipStore";

/** All is put together in memory. */
const MAX_FILES = 5000;
const MAX_BYTES = 1024 ** 3;

interface Piece {
  size: number;
  mtime: number;
  data_b64: string;
  eof: boolean;
}

interface File {
  bytes: Uint8Array;
  contentType: string;
}

const tooLarge = () => new Error(tr("teamProjects.files.error.team_project_archive_too_large"));

export async function readSshFile(creds: AwbSessionCredentials, resourceId: string, path: string, refreshToken?: RefreshTokenFn): Promise<File> {
  const piece = (offset: number): Promise<Piece> =>
    teamRequest(creds, "GET", `/team/v1/project-resources/${encodeURIComponent(resourceId)}/ssh/chunk?path=${encodeURIComponent(path)}&offset=${offset}`, undefined, refreshToken);
  const first = await piece(0);
  if (first.size > MAX_BYTES) throw tooLarge();
  const bytes = new Uint8Array(first.size);
  let offset = 0;
  for (let next = first; ; next = await piece(offset)) {
    const data = base64ToBytes(next.data_b64);
    const end = offset + data.byteLength;
    // Someone writes to it: half of this and half of that would be no file.
    if (next.size !== first.size || next.mtime !== first.mtime || end > first.size || next.eof !== (end === first.size) || (data.byteLength === 0 && !next.eof)) {
      throw new Error(tr("teamProjects.files.error.team_project_file_changed"));
    }
    bytes.set(data, offset);
    offset = end;
    if (next.eof) return { bytes, contentType: "application/octet-stream" };
  }
}

export async function zipSshFolder(creds: AwbSessionCredentials, resourceId: string, path: string, refreshToken?: RefreshTokenFn): Promise<File> {
  const above = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  const files: string[] = [];
  const folders = [path];
  let size = 0;
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    for (const entry of await listProjectResourceFiles(creds, resourceId, "ssh", folder, refreshToken)) {
      if (entry.kind === "dir") folders.push(entry.path);
      else {
        files.push(entry.path);
        size += entry.size_bytes ?? 0;
      }
      if (files.length + folders.length > MAX_FILES || size > MAX_BYTES) throw tooLarge();
    }
  }
  const entries: ZipStoreEntry[] = [];
  for (const file of files) entries.push({ path: file.slice(above.length), bytes: (await readSshFile(creds, resourceId, file, refreshToken)).bytes });
  return { bytes: buildStoreZip(entries), contentType: "application/zip" };
}
