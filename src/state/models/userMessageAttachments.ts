/** Files sent with a user message, as its pills and the shared picture name them. */
import type { SoloAttachedFile, SoloMessage } from "../../transport/types";

/** Strips timestamp upload prefix (`uploads/1797837845319-foo.txt` → `foo.txt`) for clean attachment pill display (`#16`). */
export function displayAttachmentFilename(remotePath: string, explicitName?: string): string {
  const cleanExplicit = (explicitName ?? "").trim();
  if (cleanExplicit) return cleanExplicit;
  const leaf = remotePath.split("/").filter(Boolean).pop() ?? remotePath;
  const stripped = leaf.replace(/^\d{10,16}-/, "");
  return stripped || leaf;
}

/** Parses legacy client-prepended `[附件: <path> (<size> B)]` tags ONLY when `userPromptText !== undefined`. */
export function resolveUserMessageAttachedFiles(msg: SoloMessage): SoloAttachedFile[] {
  if (msg.attachedFiles && msg.attachedFiles.length > 0) {
    return msg.attachedFiles;
  }
  if (msg.userPromptText === undefined) return [];
  const raw = msg.content;
  const parsed: SoloAttachedFile[] = [];
  const re = /\[附件:\s*([^\]]+?)(?:\s*\((\d+)\s*B\))?\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const remotePath = (match[1] ?? "").trim();
    if (!remotePath) continue;
    const size = match[2] ? Number(match[2]) : undefined;
    parsed.push({
      name: displayAttachmentFilename(remotePath),
      remotePath,
      size: Number.isFinite(size) ? size : undefined,
    });
  }
  return parsed;
}
