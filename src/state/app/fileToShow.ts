/**
 * [INPUT]:  A file in a folder on the server or on an SSH host, and the access to that folder.
 * [OUTPUT]: What an editor or a preview shows of it: its text, its picture, or why it cannot be changed here.
 * [POS]:    `src/state/app/`. The file tab and the workspace of a digital employee read files with it.
 */
import { getRasterMimeForPath } from "../models/reviewDiffModel";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { downloadWorkspaceFile, readWorkspaceFileWithLargeFallback } from "../../transport/nodeM3Client";
import type { AwbSessionCredentials } from "../../transport/types";
import { bytesToBase64 } from "../../utils/base64";

const MAX_TEXT_CHARS = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const megabytes = (bytes: number, digits: number) => (bytes / (1024 * 1024)).toFixed(digits);

export interface ReadOnlyReason {
  kind: "truncated" | "binary" | "large-image";
  totalBytes?: number;
  message: string;
}

export interface FileToShow {
  content: string;
  /** Set when saving `content` would damage the file. */
  readOnly: ReadOnlyReason | null;
}

export async function readFileToShow(
  creds: AwbSessionCredentials,
  rootUri: string,
  relPath: string,
  refreshToken: RefreshTokenFn,
  onLargeFetchStart?: () => void,
): Promise<FileToShow> {
  const mime = getRasterMimeForPath(relPath);
  if (mime) {
    const { bytes, contentType } = await downloadWorkspaceFile(creds, rootUri, relPath, refreshToken);
    const totalBytes = bytes.byteLength;
    if (totalBytes > MAX_IMAGE_BYTES) {
      return { content: "", readOnly: { kind: "large-image", totalBytes, message: `图片 ${relPath} 体积过大（${megabytes(totalBytes, 1)} MB），暂不支持内嵌预览。` } };
    }
    const type = contentType.startsWith("image/") ? contentType.split(";")[0].trim() : mime;
    return { content: `data:${type};base64,${bytesToBase64(bytes)}`, readOnly: null };
  }
  if (/\.(pdf|zip)$/i.test(relPath)) return { content: "", readOnly: null };
  const res = await readWorkspaceFileWithLargeFallback(creds, rootUri, relPath, refreshToken, { maxInlineEditChars: MAX_TEXT_CHARS, onLargeFetchStart });
  if (res.kind === "binary") {
    return { content: "", readOnly: { kind: "binary", totalBytes: res.size, message: `${relPath} 为二进制文件，无法作为文本编辑预览。` } };
  }
  if (res.kind === "truncated") {
    return {
      content: res.content,
      readOnly: { kind: "truncated", totalBytes: res.totalBytes, message: `大文件仅预览前段内容（共 ${megabytes(res.totalBytes, 2)} MB），为避免截断原文已锁定为只读。` },
    };
  }
  return { content: res.content, readOnly: null };
}
