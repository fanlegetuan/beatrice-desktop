import { describe, expect, test } from "nsh/test";
import type { TextViewBlock } from "nsh/base";
import {
  BLOCK_GAP_CUSTOM_NODE_NAME,
  applyCssMarginCollapse,
  getBlockVerticalMargins,
} from "./markdownBlockSpacingModel";

function gapHeights(blocks: readonly TextViewBlock[]): Array<string | number> {
  return blocks.map((b) => {
    if (b.type === "custom" && b.name === BLOCK_GAP_CUSTOM_NODE_NAME) {
      return (b.data as { height: number }).height;
    }
    if (b.type === "heading") return `h${b.level}`;
    if (b.type === "custom") return b.name;
    return b.type;
  });
}

describe("markdownBlockSpacingModel (CSS margin collapse parity)", () => {
  test("collapses H1..H6 + P + Blockquote + OL + task UL + HR identically to Electron DOM", () => {
    const input: TextViewBlock[] = [
      { type: "heading", level: 1, content: [{ type: "text", text: "H1" }] },
      { type: "heading", level: 2, content: [{ type: "text", text: "H2" }] },
      { type: "heading", level: 3, content: [{ type: "text", text: "H3" }] },
      { type: "heading", level: 4, content: [{ type: "text", text: "H4" }] },
      { type: "heading", level: 5, content: [{ type: "text", text: "H5" }] },
      { type: "heading", level: 6, content: [{ type: "text", text: "H6" }] },
      { type: "paragraph", content: [{ type: "text", text: "P1" }] },
      { type: "paragraph", content: [{ type: "text", text: "P2" }] },
      { type: "blockquote", children: [{ type: "paragraph", content: [{ type: "text", text: "Q" }] }] },
      { type: "list", ordered: true, items: [{ children: [{ type: "paragraph", content: [{ type: "text", text: "1" }] }] }] },
      {
        type: "list",
        ordered: false,
        items: [
          { children: [{ type: "paragraph", content: [{ type: "text", text: "Item" }] }] },
          { checked: true, children: [{ type: "paragraph", content: [{ type: "text", text: "Done" }] }] },
        ],
      },
      { type: "rule" },
    ];
    const out = applyCssMarginCollapse(input);
    expect(gapHeights(out)).toEqual([
      12, "h1",
      12, "h2",
      12, "h3",
      8, "h4",
      "h5",      // 0px gap between h4 -> h5
      "h6",      // 0px gap between h5 -> h6
      8, "paragraph",
      8, "paragraph",
      8, "blockquote",
      8, "list",
      8, "list", // ol(mb=8) -> task-list(mt=0) => 8px
      16, "rule",
      16,        // hr(mb=16)
    ]);
  });

  test("collapses H3 + CodeBlock + H3 + Table + H3 + P(image) + Diff + Mermaid identically to Electron DOM", () => {
    const input: TextViewBlock[] = [
      { type: "heading", level: 3, content: [{ type: "text", text: "Code" }] },
      { type: "codeBlock", code: "x", language: "ts" },
      { type: "heading", level: 3, content: [{ type: "text", text: "Table" }] },
      { type: "table", head: [], rows: [] },
      { type: "heading", level: 3, content: [{ type: "text", text: "Img" }] },
      { type: "paragraph", content: [{ type: "text", text: "img" }] },
      { type: "custom", name: "diff", text: "- a\n+ b" },
      { type: "custom", name: "mermaid", text: "graph LR\nA-->B" },
    ];
    const out = applyCssMarginCollapse(input);
    expect(gapHeights(out)).toEqual([
      8, "h3",
      12, "codeBlock",
      12, "h3",
      12, "table",
      12, "h3",
      8, "paragraph",
      12, "diff",
      12, "mermaid",
      12,
    ]);
  });

  test("respects first:mt-0 last:mb-0 on standalone paragraph messages", () => {
    const p: TextViewBlock = { type: "paragraph", content: [{ type: "text", text: "Single" }] };
    expect(getBlockVerticalMargins(p, true, true)).toEqual({ top: 0, bottom: 0 });
    const out = applyCssMarginCollapse([p]);
    expect(gapHeights(out)).toEqual(["paragraph"]);
  });

  test("inserts 8pt top/bottom around nested lists and 0pt vs 4pt item gaps for task vs regular lists", () => {
    const input: TextViewBlock[] = [
      {
        type: "list",
        ordered: false,
        items: [
          {
            children: [
              { type: "paragraph", content: [{ type: "text", text: "Parent" }] },
              {
                type: "list",
                ordered: false,
                items: [
                  { children: [{ type: "paragraph", content: [{ type: "text", text: "Child A" }] }] },
                  { children: [{ type: "paragraph", content: [{ type: "text", text: "Child B" }] }] },
                ],
              },
            ],
          },
          { checked: true, children: [{ type: "paragraph", content: [{ type: "text", text: "Task 1" }] }] },
          { checked: false, children: [{ type: "paragraph", content: [{ type: "text", text: "Task 2" }] }] },
        ],
      },
    ];
    const out = applyCssMarginCollapse(input);
    const list = out[0] as Extract<TextViewBlock, { type: "list" }>;
    // Item 0 ends with nested non-task list: 8pt above + 8pt below before Task 1
    expect(gapHeights(list.items[0].children)).toEqual(["paragraph", 8, "list", 8]);
    // Inside nested non-task list: 4pt (`space-y-1`) between Child A and Child B
    const nested = list.items[0].children[2] as Extract<TextViewBlock, { type: "list" }>;
    expect(gapHeights(nested.items[0].children)).toEqual(["paragraph", 4]);
    expect(gapHeights(nested.items[1].children)).toEqual(["paragraph"]);
    // Inside parent task list (`.contains-task-list`): 0pt between Task 1 and Task 2
    expect(gapHeights(list.items[1].children)).toEqual(["paragraph"]);
    expect(gapHeights(list.items[2].children)).toEqual(["paragraph"]);
  });
});
