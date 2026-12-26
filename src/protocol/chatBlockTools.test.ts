/** What can be done with the blocks and pictures of a reply: tables, formulas, lone pictures, drawing on one, files of a diagram. */
import { expect, test } from "nsh/test";
import type { TextViewBlock } from "nsh/base";
import { MATH_NODE, PICTURE_NODE, TABLE_NODE, withTools } from "../components/chat/MarkdownBlocks";
import { diagramName, standaloneSvg } from "../components/chat/diagramFile";
import { hasWebLink } from "../components/chat/markdownCodeBlockModel";
import { tableToTsv } from "../components/chat/markdownTableModel";
import { exportScale, readDataUri } from "../components/chat/pictureFile";
import { drawStrokes, extended, pointIn, strokeWidth, type StrokeContext } from "../components/chat/pictureStrokes";
import { fenceTitle, htmlPage, pageHeight } from "../features/team/htmlBlockModel";
import { drawAttachments, redrawn } from "../state/app/attachedPictures";
import { connectionMode } from "../state/app/coreSignals";
import { closeMediaLightbox, dismissMediaLightbox, lightboxAnnotating, lightboxStrokes, mediaLightboxState, openImageLightbox, stepLightboxGallery, zoomMediaLightbox } from "../state/lightboxStore";

const text = (value: string) => ({ type: "text" as const, text: value });
const image = (src: string) => ({ type: "image" as const, src, alt: "a" });

test("tables and formulas get their tools wherever they are; a picture only where it stands alone", () => {
  const table: TextViewBlock = { type: "table", head: [{ content: [text("A")] }], rows: [[{ content: [text("1")] }]] };
  const names = (blocks: TextViewBlock[]): string[] => blocks.map((block) => (block.type === "custom" ? block.name : block.type));
  const lone: TextViewBlock = { type: "paragraph", content: [image("https://a/b.png")] };
  const blocks: TextViewBlock[] = [
    table,
    { type: "math", tex: "x^2" },
    lone,
    { type: "paragraph", content: [text("see "), image("https://a/b.png")] },
    { type: "paragraph", content: [{ type: "link", url: "https://a", content: [image("https://a/b.png")] }] },
    { type: "paragraph", content: [image("out/b.png")] },
  ];
  expect(names(withTools(blocks, true))).toEqual([TABLE_NODE, MATH_NODE, PICTURE_NODE, "paragraph", "paragraph", "paragraph"]);
  expect(names(withTools([lone], false))).toEqual(["paragraph"]);
  const [quote, list] = withTools([{ type: "blockquote", children: [table] }, { type: "list", items: [{ children: [table] }] }], true);
  expect(quote?.type === "blockquote" && names(quote.children)).toEqual([TABLE_NODE]);
  expect(list?.type === "list" && names(list.items[0]!.children)).toEqual([TABLE_NODE]);
  // What it was is all there for the view that draws it.
  const [made] = withTools([table], true);
  expect(made?.type === "custom" && { type: "table", ...(made.data as object) }).toEqual(table);
});

test("a table is copied as cells: no tab or line break inside one", () => {
  expect(tableToTsv(["A", "B"], [["1\n2", "x\ty"], ["", "z"]])).toBe("A\tB\n1 2\tx y\n\tz");
  expect(tableToTsv([], [["1"]])).toBe("1");
});

test("strokes stay on the picture, drop points that tell nothing and are drawn with their outline below", () => {
  const box = { x: 100, y: 50, width: 200, height: 100 };
  expect(pointIn({ x: 200, y: 100 }, box)).toEqual({ x: 0.5, y: 0.5 });
  expect(pointIn({ x: 0, y: 500 }, box)).toEqual({ x: 0, y: 1 });
  expect(pointIn({ x: 0, y: 0 }, { ...box, width: 0 })).toBe(null);
  const one = extended([], { x: 0.5, y: 0.5 });
  expect(extended(one, { x: 0.5005, y: 0.5 })).toBe(one);
  expect(extended(one, { x: 0.6, y: 0.5 })).toHaveLength(2);
  expect([strokeWidth(100, 100), strokeWidth(2000, 1000), strokeWidth(9000, 9000)]).toEqual([4, 5, 24]);

  const drawn: string[] = [];
  const cx: StrokeContext = {
    lineCap: "", lineJoin: "", strokeStyle: "", lineWidth: 0,
    beginPath: () => {},
    moveTo: (x, y) => void drawn.push(`${cx.strokeStyle} ${x},${y}`),
    lineTo: () => {},
    stroke: () => {},
  };
  drawStrokes(cx, [one, [{ x: 0, y: 0 }, { x: 1, y: 1 }]], 200, 100, 4);
  expect(drawn).toEqual(["rgba(255,255,255,0.9) 100,50", "rgba(255,255,255,0.9) 0,0", "#FF3B30 100,50", "#FF3B30 0,0"]);
});

test("Escape gives up the drawing before the picture, except where it was opened to be drawn on", () => {
  const send = async () => {};
  openImageLightbox("a", "a", [{ src: "a" }, { src: "b" }], 0, { send });
  expect(lightboxAnnotating()).toBe(false);
  lightboxAnnotating.set(true);
  lightboxStrokes.set([[{ x: 0, y: 0 }]]);
  zoomMediaLightbox(2);
  expect(lightboxStrokes()).toHaveLength(1);
  dismissMediaLightbox();
  expect([lightboxAnnotating(), lightboxStrokes().length, mediaLightboxState()?.src]).toEqual([false, 0, "a"]);
  lightboxStrokes.set([[{ x: 0, y: 0 }]]);
  stepLightboxGallery(1);
  expect([lightboxStrokes().length, mediaLightboxState()?.src, mediaLightboxState()?.send]).toEqual([0, "b", send]);
  dismissMediaLightbox();
  expect(mediaLightboxState()).toBe(null);

  openImageLightbox("t", "t", undefined, 0, { send, annotate: true });
  expect(lightboxAnnotating()).toBe(true);
  dismissMediaLightbox();
  expect([mediaLightboxState(), lightboxAnnotating()]).toEqual([null, false]);
  closeMediaLightbox();
});

test("a diagram becomes a file of its own, and the bytes of a picture are read from either kind of data", () => {
  const svg = '<svg viewBox="-8 -8 120 60" width="100%" class="x"><g/></svg>';
  const file = standaloneSvg(svg, "#fff");
  expect(file).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 120 60" class="x" width="120" height="60"><rect x="-8" y="-8" width="120" height="60" fill="#fff"/><g/></svg>');
  expect(diagramName("%% note\n\nflowchart LR; A-->B\n")).toBe("flowchart-lr-a-b");
  expect(diagramName("图")).toBe("diagram");

  expect(readDataUri("https://a/b.png")).toBe(null);
  const plain = readDataUri(`data:image/svg+xml;charset=utf-8,${encodeURIComponent("<svg>图</svg>")}`);
  expect([plain?.mime, new TextDecoder().decode(plain?.bytes)]).toEqual(["image/svg+xml", "<svg>图</svg>"]);
  expect([...(readDataUri("data:image/png;base64,AQID")?.bytes ?? [])]).toEqual([1, 2, 3]);
  expect([exportScale(100, 100), exportScale(4096, 4096), exportScale(40_000, 10) < 1]).toEqual([3, 1, true]);
});

test("a picture that waits to be sent opens with what was drawn on it; giving up brings that back", () => {
  const before = [[{ x: 0, y: 0 }]];
  openImageLightbox("data:image/png;base64,AA", "a", undefined, 0, { strokes: before, save: () => {} });
  expect([lightboxStrokes(), lightboxAnnotating()]).toEqual([before, false]);
  lightboxAnnotating.set(true);
  lightboxStrokes.set([]);
  dismissMediaLightbox();
  expect([lightboxStrokes(), lightboxAnnotating(), Boolean(mediaLightboxState())]).toEqual([before, false, true]);
  dismissMediaLightbox();
  expect([mediaLightboxState(), lightboxStrokes()]).toEqual([null, []]);
});

const PNG = "data:image/png;base64,AAEC";
const stroke = [{ x: 0.1234567, y: 0.5 }];
const waiting = { id: "p", name: "p.png", remotePath: "uploads/p.png", size: 3, mimeType: "image/png" };
/** What the canvas does. */
const drawing = (sent: string[]) => async (source: string, strokes: readonly unknown[]) => {
  sent.push(`${source.slice(0, 12)} ${strokes.length}`);
  return { name: `${strokes.length ? "annotated" : "image"}.png`, mime: "image/png", bytes: new Uint8Array(strokes.length ? 9 : 3) };
};

test("what is drawn waits with the message and goes into the picture once, as it is sent", async () => {
  connectionMode.set("demo");
  const once = redrawn(waiting, { source: PNG, strokes: [stroke], stored: waiting.remotePath });
  const twice = redrawn(once, { ...once.drawing!, strokes: [stroke, stroke] });
  expect([twice.id, twice.remotePath, twice.drawing?.strokes.length]).toEqual(["p", "uploads/p.png", 2]);
  // All taken back: the picture that is there already.
  expect(redrawn(twice, { ...twice.drawing!, strokes: [] })).toEqual(waiting);

  const sent: string[] = [];
  const [plain, drawn] = await drawAttachments([waiting, twice], "awb://default", drawing(sent));
  expect([plain, sent]).toEqual([waiting, ["data:image/p 2"]]);
  expect([drawn?.remotePath, drawn?.size, drawn?.drawing, drawn?.drawn]).toEqual(["uploads/annotated.png", 9, undefined, { before: "uploads/p.png", strokes: [[{ x: 0.12346, y: 0.5 }], [{ x: 0.12346, y: 0.5 }]] }]);
});

test("a picture of the conversation that was drawn on is sent with the one below it, unless that is there already", async () => {
  connectionMode.set("demo");
  const fresh = { ...waiting, remotePath: "", drawing: { source: PNG, strokes: [stroke] } };
  const sent: string[] = [];
  const send = async (attachment: Parameters<typeof redrawn>[0]) => (await drawAttachments([attachment], "awb://default", drawing(sent)))[0]!;
  expect((await send(fresh)).drawn?.before).toBe("uploads/image.png");
  expect((await send({ ...fresh, drawing: { ...fresh.drawing, source: "https://a/b.png" } })).drawn?.before).toBe("https://a/b.png");
  expect((await send({ ...fresh, drawing: { ...fresh.drawing, stored: "uploads/x.png" } })).drawn?.before).toBe("uploads/x.png");
  expect(sent).toHaveLength(4);
  // Nothing is left of what was drawn: the picture itself goes, and is not sent again where it is known.
  expect((await send(redrawn(fresh, { source: PNG, strokes: [] }))).remotePath).toBe("uploads/image.png");
  expect(await send(redrawn(fresh, { source: PNG, strokes: [], stored: "uploads/x.png" }))).toEqual({ ...waiting, remotePath: "uploads/x.png" });
  expect(sent).toHaveLength(5);
});

test("links to web pages are found wherever they are, but not those that are drawn by us", () => {
  const web = { type: "link" as const, url: "https://a", content: [text("a")] };
  const said = (content: Parameters<typeof hasWebLink>[0]) => hasWebLink(content);
  expect(said([{ type: "paragraph", content: [{ type: "strong", content: [web] }] }])).toBe(true);
  expect(said([{ type: "list", items: [{ children: [{ type: "paragraph", content: [web] }] }] }])).toBe(true);
  expect(said([{ type: "table", head: [{ content: [text("A")] }], rows: [[{ content: [web] }]] }])).toBe(true);
  expect(said([{ type: "paragraph", content: [{ ...web, url: "beatrice://session/1" }, { type: "custom", name: "x", content: [web] }] }])).toBe(false);
});

test("a page in the text may load scripts but send nothing, and tells its height", () => {
  expect(['title="Q3 趋势"', "title='a b'", "title=chart", 'title=""', undefined].map(fenceTitle)).toEqual(["Q3 趋势", "a b", "chart", null, null]);
  const page = htmlPage("<!DOCTYPE html><p>x</p>", 1)!.html;
  expect(page.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
  expect(page.includes("connect-src 'none'") && page.includes("<p>x</p>")).toBe(true);
  expect(page === htmlPage("<!DOCTYPE html><p>x</p>", 2)!.html).toBe(false);
  // Too large to be handed over as it is, then too large at all.
  expect([1, 3, 5].map((mb) => htmlPage("x".repeat(mb * 1024 * 1024), 0)).map((made) => made && Boolean(made.baseUrl))).toEqual([false, true, null]);
  expect([pageHeight('{"__beatriceHtmlBlock":1,"height":12.2}'), pageHeight('{"__beatriceHtmlBlock":1,"height":1e9}'), pageHeight('{"height":10}'), pageHeight("x"), pageHeight("null")]).toEqual([13, 481, null, null, null]);
});
