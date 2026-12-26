/** `streamingDocument.ts`: where a growing text may be cut, and that only its end is read again. */
import { expect, test } from "nsh/test";
import { createStreamingDocument, settledLength } from "../components/chat/streamingDocument";

const cut = (text: string): string => text.slice(0, settledLength(text));

test("a text is cut before a paragraph, heading or fence whose neighbour is settled", () => {
  expect(cut("One.\n\nTwo.\n\nThr")).toBe("One.\n\nTwo.\n\n");
  expect(cut("# A\r\n\r\n正文\r\n\r\n```ts\r\na\r\n\r\nb\r\n")).toBe("# A\r\n\r\n正文\r\n\r\n");
  expect(cut("```\na\n```\n\nText")).toBe("```\na\n```\n\n");
});

test("it is not cut where what follows may still belong to what is before", () => {
  for (const text of [
    "One.\nTwo.",
    "- a\n\n- b\n\n  c",
    "- a\n\nText",
    "Text:\n- a\n\nText",
    "> a\n\n# B",
    "```\na\n\nb\n\nc",
    "- a\n  ```\n\nb\n\nc",
    "$$\nx\n\ny\n\nz",
    "\\[\nx\n\ny",
    "<details>\n\nOne.\n\nTwo.",
    "| a |\n| - |\n\nText",
    "---\ntitle: x\n\nOne.\n\nTwo.",
  ])
    expect(cut(text)).toBe("");
  // After a paragraph of its own a list is over.
  expect(cut("- a\n\nText\n\nMore")).toBe("- a\n\nText\n\n");
});

test("what is settled is read once and keeps its blocks; a definition has the whole text read", () => {
  const read: string[] = [];
  const doc = createStreamingDocument(
    (text) => {
      read.push(text);
      return [{ text }];
    },
    (tail) => `${tail}*`,
  );
  const first = doc("One.\n\nTwo.\n\nThree").blocks;
  expect(first.map(({ text }) => text)).toEqual(["One.\n\nTwo.\n\n", "Three*"]);
  read.length = 0;
  const next = doc("One.\n\nTwo.\n\nThree more");
  expect(read).toEqual(["Three more*"]);
  expect(next.blocks[0]).toBe(first[0]);
  expect(next.tail).toBe("Three more");
  read.length = 0;
  doc("One.\n\nTwo.\n\nThree more\n\n[One]: http://x");
  expect(read).toEqual(["One.\n\nTwo.\n\nThree more\n\n[One]: http://x*"]);
  // Another text begins anew.
  expect(doc("Other").blocks.map(({ text }) => text)).toEqual(["Other*"]);
});
