/** Upstream: `maker-shared/src/filePreview.ts`, `pathText.ts`. */
export function basenameRemotePath(remotePath: string): string {
  let end = remotePath.length;
  while (end > 0 && (remotePath[end - 1] === "/" || remotePath[end - 1] === "\\")) end -= 1;
  const path = remotePath.slice(0, end);
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}
