/**
 * [INPUT]:  The SVG of a diagram as it is shown, and its source.
 * [OUTPUT]: `standaloneSvg`: the SVG as a file of its own, on a background; `diagramName`: a name for its files.
 * [POS]:    `src/components/chat/`, for `MediaLightboxModal.tsx`. Upstream: `lib/mermaidExport.ts`.
 */

/** In the chat it has none of these: it lies on the card there and is laid out by it. */
export function standaloneSvg(svg: string, background: string): string {
  const open = /<svg\b[^>]*>/i.exec(svg);
  if (!open) return svg;
  let tag = open[0];
  const box = /viewBox=["']\s*([\d.+-]+)[\s,]+([\d.+-]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
  const [x, y, width, height] = box ? box.slice(1) : ["0", "0", "100%", "100%"];
  if (box) {
    tag = tag.replace(/\s(?:width|height)=(["'])[^"']*\1/gi, "").replace(/>$/, ` width="${width}" height="${height}">`);
  }
  if (!/\sxmlns=/.test(tag)) tag = tag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const rect = `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${tag}${rect}${svg.slice(open.index + open[0].length)}`;
}

/** After the first line that says something. */
export function diagramName(source: string): string {
  const first = source.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("%%")) ?? "";
  return first.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "diagram";
}
