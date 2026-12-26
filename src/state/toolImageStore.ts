/**
 * [INPUT]:  The data of pictures that tools gave back.
 * [OUTPUT]: A short name for each, which is what a message keeps; `toolImageData` gives the data for it. They stay in memory up
 *           to a limit, the oldest go first, and are gone after a restart.
 * [POS]:    `src/state/`, a leaf; filled by `app/replySteps.ts`, read by `components/chat/ToolImages.tsx`.
 */
const PREFIX = "tool-image:";
const MAX_CHARS = 80 * 1024 * 1024;

const kept = new Map<string, string>();
let chars = 0;

/** Pictures of the same length differ somewhere in these places. */
function nameOf(data: string): string {
  let hash = data.length;
  for (const from of [40, data.length >> 2, data.length >> 1, (data.length * 3) >> 2, data.length - 80])
    for (let i = Math.max(0, from); i < Math.min(data.length, from + 64); i += 1) hash = (Math.imul(hash, 31) + data.charCodeAt(i)) | 0;
  return `${PREFIX}${data.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** Anything but data is its own name. */
export function keepToolImage(src: string): string {
  if (!src.startsWith("data:")) return src;
  if (src.length > MAX_CHARS) return "";
  const name = nameOf(src);
  if (kept.has(name)) return name;
  kept.set(name, src);
  chars += src.length;
  for (const [oldest, data] of kept) {
    if (chars <= MAX_CHARS) break;
    kept.delete(oldest);
    chars -= data.length;
  }
  return name;
}

export const isKeptImage = (src: string): boolean => src.startsWith(PREFIX);
export const toolImageData = (name: string): string | undefined => kept.get(name);

/** Another account is in. */
export function forgetToolImages(): void {
  kept.clear();
  chars = 0;
}
