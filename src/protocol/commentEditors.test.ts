/** The editor for comments gives back what it was given, HTML and formulas too. */
import { insertText } from "nsh/base";
import { expect, test } from "nsh/test";
import { commentEditorFor, richCommentEditor } from "../features/team/commentEditors";
import { isAnnotationSourceChanged } from "../features/team/commentAnnotations";
import { EMPTY_MATH, KEPT_BLOCK, KEPT_INLINE, markAnnotatedQuotes, markSearchMatches } from "../features/team/keptPieces";

test("a comment that was sent is shown as it looks and written back with every piece as it was", () => {
  for (const written of [
    "**a** [@Eve](mention://employee/e1)",
    "ask <b>you</b> about $a_b$",
    '<div align="center">\n  x\n</div>\n\nafter',
    "$$\na_b\n$$\n\nend",
    "> <details>\n> <summary>s</summary>\n> </details>",
    "| a | b |\n| --- | --- |\n| <i>1</i> | $x$ |",
    "```html\n<b>$x$</b>\n```",
    "see [AB-1](mention://issue/i1) and [a.pdf](attachment://f1)\n\n```mermaid\ngraph TD\n```",
    "a ==b **c** `d==e`== and ==**f**==",
  ]) {
    const editor = commentEditorFor(written);
    expect(editor.rich === null).toBe(false);
    expect(editor.getMarkdown().trim()).toBe(written);
    editor.dispose();
  }
});

test("Return makes a formula of two signs, and code of three backticks, at the end of a paragraph", () => {
  const editor = richCommentEditor(false);
  const type = (text: string): void => {
    editor.setContent("");
    editor.rich.run(insertText(text));
  };
  type("$$");
  expect(editor.opens()).toBe(true);
  editor.open();
  expect(editor.rich.getJSON().content![0]).toMatchObject({ type: KEPT_BLOCK, attrs: { raw: EMPTY_MATH } });
  expect(editor.getMarkdown().trim()).toBe("");
  type("```ts");
  editor.open();
  expect(editor.rich.getJSON().content![0]).toMatchObject({ type: "codeBlock", attrs: { language: "ts" } });
  expect(editor.inBlock()).toBe(true);
  type("a $$");
  expect(editor.opens()).toBe(false);
  editor.dispose();
});

test("pieces are nodes of their own, and what is put in beside them is read alike", () => {
  const editor = richCommentEditor(true);
  editor.setContent("<div>x</div>\n\nand $y$");
  const [first, second] = editor.rich.getJSON().content!;
  expect(first).toMatchObject({ type: KEPT_BLOCK, attrs: { raw: "<div>x</div>" } });
  expect(second!.content![1]).toMatchObject({ type: KEPT_INLINE, attrs: { raw: "$y$" } });
  editor.setContent("");
  editor.insert("a <u>b</u>");
  expect(editor.getMarkdown().trim()).toBe("a <u>b</u>");
  editor.dispose();
});

test("a mention is one piece, also where it takes the place of what was typed", () => {
  const editor = richCommentEditor(false);
  editor.setContent("");
  editor.rich.run(insertText("ask @ev"));
  editor.replaceBefore(3, "[@Eve](mention://employee/e1) ");
  expect(editor.rich.getJSON().content![0]!.content![1]).toMatchObject({ type: KEPT_INLINE, attrs: { raw: "[@Eve](mention://employee/e1)" } });
  expect(editor.before()!.endsWith(" ")).toBe(true);
  expect(editor.getMarkdown().trim()).toBe("ask [@Eve](mention://employee/e1)");
  editor.dispose();
});

test("markSearchMatches highlights prose hits without corrupting code, html, math, mentions, or link URLs", () => {
  const md = "Find target and TARGET here, `target`, [@target](mention://employee/t1), [label](https://target.test/target), $target$,\n\n```ts\nconst target = 1;\n```";
  const out = markSearchMatches(md, "target");
  expect(out).toContain("Find <mark>target</mark> and <mark>TARGET</mark> here");
  expect(out).toContain("`target`");
  expect(out).toContain("[@target](mention://employee/t1)");
  expect(out).toContain("[label](https://target.test/target)");
  expect(out).toContain("$target$");
  expect(out).toContain("const target = 1;");
  expect(markSearchMatches("plain text", "   ")).toBe("plain text");
});

test("markAnnotatedQuotes highlights quotes with inline [n] numbers without disturbing protected spans", () => {
  const md = "First sentence and second sentence.\n\n```js\nconst First sentence = 0;\n```";
  const out = markAnnotatedQuotes(md, [
    { index: 1, quote: "First sentence" },
    { index: 2, quote: "second sentence" },
  ]);
  expect(out).toContain("<mark>First sentence</mark>\u00a0`[1]`");
  expect(out).toContain("<mark>second sentence</mark>\u00a0`[2]`");
  expect(out).toContain("const First sentence = 0;");
});

test("isAnnotationSourceChanged detects edited or deleted description/comment sources while tolerating inline markdown", () => {
  const issue = {
    id: "iss-42",
    description: "Review **important** rollout plan before launch.",
    comments: [
      { id: "c-1", content: "Check [API docs](https://example.test/api) and `retry_count`." },
      { id: "c-del", content: "Deleted comment body", deleted_at: "2026-12-24T00:00:00Z" },
    ],
  };
  expect(isAnnotationSourceChanged({ sourceId: "description:iss-42", quote: "rollout plan" }, issue)).toBe(false);
  expect(isAnnotationSourceChanged({ sourceId: "description:iss-42", quote: "ROLLOUT PLAN" }, issue)).toBe(false);
  expect(isAnnotationSourceChanged({ sourceId: "description:iss-42", quote: "Review important rollout plan" }, issue)).toBe(false);
  expect(isAnnotationSourceChanged({ sourceId: "description:iss-42", quote: "removed paragraph" }, issue)).toBe(true);

  expect(isAnnotationSourceChanged({ sourceId: "c-1", quote: "Check API docs and retry_count" }, issue)).toBe(false);
  expect(isAnnotationSourceChanged({ sourceId: "c-1", quote: "edited away text" }, issue)).toBe(true);
  expect(isAnnotationSourceChanged({ sourceId: "c-del", quote: "Deleted comment body" }, issue)).toBe(true);
  expect(isAnnotationSourceChanged({ sourceId: "c-missing", quote: "anything" }, issue)).toBe(true);
  expect(isAnnotationSourceChanged({ sourceId: "description:iss-42", quote: "   " }, issue)).toBe(false);
});
