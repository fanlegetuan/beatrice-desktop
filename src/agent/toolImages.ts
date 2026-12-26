/**
 * [INPUT]:  What a tool gave back, in the blocks of Claude, of MCP and of Codex.
 * [OUTPUT]: The pictures in it: their data, or the path or address they are at. `delivered` ones are what was asked for and not
 *           only looked at on the way. The rest of the result without them.
 * [POS]:    `src/agent/`, pure; read by both translators. Upstream: `maker-shared/tool-process-media.ts`,
 *           `shared/conversationProjection.ts` (`generatedImageMedia`), `codex/translator.ts` (`handleImageGeneration`).
 */
export interface ToolImage {
  /** `data:image/…`, an address, or a path where the agent works. */
  src: string;
  delivered?: boolean;
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});

const RASTER = /^image\/(?:png|jpeg|gif|webp|avif)$/i;
/** How each kind of picture begins when written as base64. */
const BASE64_KINDS = [
  ["iVBOR", "image/png"],
  ["/9j/", "image/jpeg"],
  ["UklGR", "image/webp"],
  ["R0lGOD", "image/gif"],
] as const;

function imageOf(value: unknown): ToolImage | null {
  const block = fields(value);
  const source = fields(block.source);
  const resource = fields(block.resource);
  const mime = source.media_type ?? block.mimeType ?? resource.mimeType;
  if (block.type !== "image" && block.type !== "inputImage" && !(typeof mime === "string" && mime.startsWith("image/"))) return null;
  const data = source.data ?? block.data ?? resource.blob;
  if (typeof data === "string" && typeof mime === "string") return RASTER.test(mime) ? { src: `data:${mime};base64,${data}` } : null;
  const url = source.url ?? block.imageUrl ?? resource.uri ?? block.uri;
  return typeof url === "string" && url ? { src: url } : null;
}

export const imagesIn = (blocks: unknown): ToolImage[] => (Array.isArray(blocks) ? blocks.flatMap((block) => imageOf(block) ?? []) : []);
/** The blocks that can be read as text. */
export const withoutImages = (blocks: readonly unknown[]): unknown[] => blocks.filter((block) => !imageOf(block));

/** The app's own tool for pictures names the files it made in the first line. */
export function generatedPaths(tool: string, output: string): ToolImage[] {
  if (!/(?:^|__|:)beatrice_image(?:__|:)/.test(tool)) return [];
  try {
    const { paths } = fields(JSON.parse(output.split("\n", 1)[0] ?? ""));
    return Array.isArray(paths) ? paths.flatMap((path) => (typeof path === "string" && path.startsWith("/") ? [{ src: path, delivered: true }] : [])) : [];
  } catch {
    // Non-JSON tool output contains no structured image paths.
    return [];
  }
}

/** A picture Codex made, by its data first: the path is on the computer it ran on. */
export function codexPicture(item: Fields): ToolImage[] {
  const result = typeof item.result === "string" ? item.result : "";
  if (/^(?:https?:|data:image\/)/i.test(result)) return [{ src: result, delivered: true }];
  const kind = BASE64_KINDS.find(([begin]) => result.startsWith(begin));
  if (kind) return [{ src: `data:${kind[1]};base64,${result}`, delivered: true }];
  const path = typeof item.savedPath === "string" && item.savedPath ? item.savedPath : result;
  return path.startsWith("/") ? [{ src: path, delivered: true }] : [];
}
