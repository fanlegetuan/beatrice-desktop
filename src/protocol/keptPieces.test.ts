/** HTML and formulas in a comment that is edited: found in its Markdown, put into the document as pieces, and written back as they were. */
import { expect, test } from "nsh/test";
import type { RichNodeJSON } from "nsh/base";
import { EMPTY_MATH, KEPT_BLOCK, KEPT_INLINE, cutPieces, fenceOf, hasPieces, keepsPieces, mathOf, pictureOf, putBack, referenceOf, referenceTo, typedMath, withMarks, withPieces, withoutPieces } from "../features/team/keptPieces";

const raws = (text: string): string[] => cutPieces(text).pieces.map((piece) => piece.raw);
const text = (words: string, ...marks: string[]): RichNodeJSON => ({ type: "text", text: words, ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}) });
const paragraph = (...content: RichNodeJSON[]): RichNodeJSON => ({ type: "paragraph", content });

test("every piece is found, and the text around it can be put together again", () => {
  const cases: [string, string[]][] = [
    ["plain **text** a < b, 3 > 2 and $5 to $10", []],
    ["ask <b>you</b> now", ["<b>", "</b>"]],
    ['<div align="center">\n  x\n</div>\n\nafter', ['<div align="center">\n  x\n</div>']],
    ["<details>\n<summary>s</summary>\n\nin **it**\n\n</details>", ["<details>\n<summary>s</summary>", "</details>"]],
    ["<!-- a\n\nb -->\ntext", ["<!-- a\n\nb -->"]],
    ["energy $E=mc^2$, then\n\n$$\na_b\n$$\n\nend $$x_1$$", ["$E=mc^2$", "$$\na_b\n$$", "$$x_1$$"]],
    ["\\(a_b\\) but \\<b> and \\$a$", ["\\(a_b\\)"]],
    ["`<b>` ``a`<i>`` and\n\n```html\n<b>$x$</b>\n```\n\n<i>", ["```html\n<b>$x$</b>\n```", "<i>"]],
    ["~~~\n<b>", []],
    ["> <div>\n> x\n> </div>\n>\n> y", ["<div>\n> x\n> </div>"]],
    ["- <div>\n  x\n  </div>\n- two", ["<div>\n  x\n  </div>"]],
    ["- a\n\n  <div>\n  x\n- two", ["<div>\n  x"]],
    ["> <div>\nx", ["<div>"]],
    ["<https://a.b/c> [x](https://a.b)", []],
  ];
  for (const [written, expected] of cases) {
    const { text: rest, pieces } = cutPieces(written);
    expect(pieces.map((piece) => piece.raw)).toEqual(expected);
    expect(putBack(rest, pieces.map((piece) => piece.raw))).toBe(written);
  }
});

test("a piece alone in a paragraph takes its place, others stand in the line with its marks", () => {
  const { pieces, text: rest } = cutPieces("<div>x</div>\n\n**a $b$ c**\n\n`$d$`");
  const marks = [...rest.matchAll(/\ue000\d+\ue001/g)].map(String);
  expect(marks.length).toBe(2);
  const doc = withPieces({ type: "doc", content: [paragraph(text(marks[0]!)), paragraph(text(`a ${marks[1]} c`, "bold")), paragraph(text(`${marks[1]}`, "code"))] }, pieces);
  expect(doc.content).toEqual([
    { type: KEPT_BLOCK, attrs: { raw: "<div>x</div>" } },
    paragraph(text("a ", "bold"), { type: KEPT_INLINE, attrs: { raw: "$b$" }, marks: [{ type: "bold" }] }, text(" c", "bold")),
    paragraph(text("$b$", "code")),
  ]);
  expect(hasPieces(doc)).toBe(true);
  const back = withoutPieces(doc);
  expect(hasPieces(back.doc)).toBe(false);
  expect(back.pieces).toEqual(["<div>x</div>", "$b$"]);
  expect(back.doc.content![0]).toEqual(paragraph(text(marks[0]!)));
});

test("a list item begins with a paragraph, a cell has nothing else, and an address keeps what looks like a piece", () => {
  const { pieces, text: rest } = cutPieces("<div>x</div>");
  const alone = paragraph(text(rest));
  const within = (type: string, ...content: RichNodeJSON[]) => withPieces({ type: "doc", content: [{ type, content }] }, pieces).content![0]!.content!.map((node) => node.type);
  expect(within("listItem", alone, alone)).toEqual(["paragraph", KEPT_BLOCK]);
  expect(within("tableCell", alone)).toEqual(["paragraph"]);
  expect(within("blockquote", alone)).toEqual([KEPT_BLOCK]);
  const link = cutPieces("[a](https://x.y/$b$)");
  const linked = withPieces(paragraph({ type: "text", text: "a", marks: [{ type: "link", attrs: { href: link.text.slice(4, -1) } }] }), link.pieces);
  expect(linked.content![0]!.marks![0]!.attrs!.href).toBe("https://x.y/$b$");
});

test("a written line break is one of the editor, except where it could not be written", () => {
  const { pieces, text: rest } = cutPieces("a<br>\nb");
  const doc = withPieces({ type: "doc", content: [paragraph(text(rest))] }, pieces);
  expect(doc.content![0]!.content).toEqual([text("a"), { type: "hardBreak" }, text("b")]);
  const last = cutPieces("a<br>");
  expect(withPieces({ type: "doc", content: [paragraph(text(last.text))] }, last.pieces).content![0]!.content![1]!.type).toBe(KEPT_INLINE);
  const cell = withPieces({ type: "doc", content: [{ type: "tableCell", content: [paragraph(text(rest))] }] }, pieces);
  expect(cell.content![0]!.content![0]!.content![1]!.type).toBe(KEPT_INLINE);
});

test("what was written is compared with what it was made of", () => {
  expect(keepsPieces("a <b>x</b> $y$", "a <b>x</b> $y$!")).toBe(true);
  expect(keepsPieces("a <b>x</b> $y$", "a x $y$")).toBe(false);
  expect(keepsPieces("a<br>b", "a\\\nb")).toBe(true);
});

/** As a paragraph of the editor, and back; for texts with no other Markdown. */
const shown = (written: string): RichNodeJSON[] => {
  const cut = cutPieces(written);
  return withPieces({ type: "doc", content: [paragraph(text(cut.text))] }, cut.pieces).content![0]!.content!;
};
const back = (...content: RichNodeJSON[]): string => {
  const { doc, pieces } = withoutPieces({ type: "doc", content: [paragraph(...content)] });
  return putBack(doc.content![0]!.content!.map((node) => node.text ?? "\\\n").join(""), pieces);
};
const lit = (words: string, ...marks: string[]) => text(words, ...marks, "highlight");

test("highlighted text is found by upstream's rules", () => {
  expect(withMarks("a ==b== c")).toBe("a <mark>b</mark> c");
  for (const none of ["a == no == b", "a ==== b", "a ==x", "a = b"]) expect(withMarks(none)).toBe(none);
  expect(withMarks("==a `b==c` d==")).toBe("<mark>a `b==c` d</mark>");
  expect(withMarks("==a $x==y$ <b title='=='>d</b>==")).toBe("<mark>a $x==y$ <b title='=='>d</b></mark>");
  expect(withMarks("==a\n\nb==")).toBe("==a\n\nb==");
  expect(withMarks("```\n==a==\n```\n\\=\\=b\\=\\=")).toBe("```\n==a==\n```\n\\=\\=b\\=\\=");
  expect(withMarks("Title\n=====\n\n==**b**==")).toBe("Title\n=====\n\n<mark>**b**</mark>");
});

test("highlighted text is a mark in the editor and written with its signs", () => {
  expect(shown("a ==b $x$== c")).toEqual([text("a "), lit("b "), { type: KEPT_INLINE, attrs: { raw: "$x$" }, marks: [{ type: "highlight" }] }, text(" c")]);
  for (const written of ["a ==b $x$== c", "==a==", "==a== b ==c=="]) expect(back(...shown(written))).toBe(written);
  // Typed, not meant as signs.
  expect(back(text("a == b"))).toBe("a \\=\\= b");
  expect(back(text("a==b", "code"))).toBe("a==b");
  // Spaces stay outside, code within.
  expect(back(text("a"), lit(" b "), text("c"))).toBe("a ==b== c");
  expect(back(lit("a "), text("x", "code"), lit(" b"))).toBe("==a x b==");
  expect(back(lit("  "))).toBe("  ");
  const { doc } = withoutPieces({ type: "doc", content: [paragraph(text("a ", "bold"), lit("b", "bold"), text(" c"))] });
  expect(doc.content![0]!.content!.map((node) => node.marks?.map((one) => one.type) ?? [])).toEqual([["bold"], ["bold"], ["bold", "highlight"], [], []]);
  // A sign without the other in its block.
  const cell = withPieces({ type: "doc", content: [paragraph(text("a \ue002b")), paragraph(text("c\ue003 d"))] }, []);
  expect(cell.content!.map((node) => node.content!.map((one) => one.text).join(""))).toEqual(["a ==b", "c== d"]);
  expect(cell.content!.some(hasPieces)).toBe(true);
  expect(cell.content!.flatMap((node) => node.content!.flatMap((one) => one.marks ?? [])).length).toBe(0);
  expect(keepsPieces("a ==b==", "a b")).toBe(false);
});

test("a formula nothing was written in is not sent", () => {
  expect(mathOf(EMPTY_MATH)).toMatchObject({ tex: "", display: true });
  expect(mathOf(EMPTY_MATH)!.written("x")).toBe("$$\nx\n$$");
  expect(withoutPieces({ type: "doc", content: [paragraph(text("a")), { type: KEPT_BLOCK, attrs: { raw: EMPTY_MATH } }] }).doc.content!.length).toBe(1);
});

test("a formula keeps the way it is written, a picture its size", () => {
  expect(mathOf("$x_1$")).toMatchObject({ tex: "x_1", display: false });
  expect(mathOf("$x$")!.written("a\nb$")).toBe("$a b$");
  expect(mathOf("$$\nx\n$$")!.written(" y ")).toBe("$$\ny\n$$");
  expect(mathOf("$$x$$")!.written("y")).toBe("$$y$$");
  expect(mathOf("\\[x\\]")!.written("y\nz")).toBe("\\[\ny\nz\n\\]");
  expect(mathOf("$x$")!.written("  ")).toBe(null);
  expect(mathOf("<b>")).toBe(null);
  expect(pictureOf('<img width="80" alt="a &amp; b" src="https://a.b/c?x=1&amp;y=2">')).toEqual({ src: "https://a.b/c?x=1&y=2", alt: "a & b", width: 80, height: null });
  expect(pictureOf('<img src="attachment://b1" />')?.src).toBe("attachment://b1");
  expect(pictureOf('<img src="/etc/x">')).toBe(null);
  expect(pictureOf("<img src='https://a.b/c'></p>")).toBe(null);
});

test("typing the last sign makes a formula, prices do not", () => {
  expect(typedMath("so $x^2$")).toBe("$x^2$");
  expect(typedMath("$$x^2$")).toBe(null);
  expect(typedMath("$$x^2$$")).toBe("$$x^2$$");
  expect(typedMath("costs $5 or $")).toBe(null);
  expect(typedMath("a\\$b$")).toBe(null);
  expect(raws("$5 and 6$ or $7")).toEqual(["$5 and 6$"]);
});

test("mentions and files are pieces, other links and pictures are not", () => {
  expect(raws("**[@Eve](mention://employee/e1)** [a\\]b](attachment://f-1) ![p](attachment://f-2) `[x](mention://issue/i)` [y](https://a.b)")).toEqual(["[@Eve](mention://employee/e1)", "[a\\]b](attachment://f-1)"]);
  expect(referenceOf("[a\\]b](attachment://f-1)")).toEqual({ label: "a]b", url: "attachment://f-1" });
  expect(referenceOf("$x$")).toBe(null);
  expect(raws(referenceTo("[AB]-1", "mention://issue/i"))).toEqual(["[AB-1](mention://issue/i)"]);
});

test("a chart or a page in a fence of its own is a piece; other code, and that in a list or in a paragraph, stays code", () => {
  const chart = "```mermaid\ngraph TD\n```";
  expect(cutPieces(`a\n\n${chart}\n\nb`).pieces).toEqual([{ raw: chart, block: true }]);
  expect(raws('~~~html title="x"\n<p>\n~~~')).toHaveLength(1);
  for (const other of ["```ts\nx\n```", "```htmlx\nx\n```", `a\n${chart}`, `${chart}\nb`, "- ```mermaid\n  x\n  ```", "```mermaid\nopen"]) expect(raws(other)).toEqual([]);
  expect(fenceOf(chart)!.code).toBe("graph TD");
  expect(fenceOf(chart)!.written("graph LR\n")).toBe("```mermaid\ngraph LR\n```");
  expect(fenceOf(chart)!.written("a\n```\nb")).toBe("````mermaid\na\n```\nb\n````");
  expect(fenceOf(chart)!.written(" \n")).toBe(null);
});
