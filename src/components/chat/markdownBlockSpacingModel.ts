/**
 * Pure CSS margin-collapse block spacing model for `MarkdownRenderer`.
 *
 * Chromium collapses adjacent vertical margins (`max(prev.mb, next.mt)`) across
 * sibling blocks inside `.msg-markdown`, whereas NSH `TextView` uses Taffy flex
 * layout where `root.gap` adds unconditionally to every sibling pair (including
 * zero-margin `h4`/`h5`/`h6`) and never collapses adjacent margins.
 *
 * This module reproduces upstream `MarkdownRenderer.tsx` (`my-3` / `my-2` / `my-4`
 * / `first:mt-0 last:mb-0` / `contains-task-list`) deterministically via zero-text
 * spacer blocks (`block-gap`) while keeping `TextView`'s `root.gap: 0` and all
 * native selection, link, table, and copy semantics intact.
 */
import type { TextViewBlock, TextViewListItem } from "nsh/base";

export const BLOCK_GAP_CUSTOM_NODE_NAME = "block-gap";

export interface BlockGapData {
  height: number;
}

export interface VerticalMargins {
  top: number;
  bottom: number;
}

/** True when a GFM list contains task items (`- [x]` / `- [ ]`), matching `remark-gfm`'s `.contains-task-list`. */
export function isTaskListBlock(block: Extract<TextViewBlock, { type: "list" }>): boolean {
  return block.items.some((item) => typeof item.checked === "boolean");
}

/**
 * Exact upstream Tailwind vertical margins (`MarkdownRenderer.tsx:583-795`,
 * `MarkdownDiffBlock.tsx:169`, `MarkdownMermaidBlock.tsx:239`).
 */
export function getBlockVerticalMargins(
  block: TextViewBlock,
  isFirst: boolean,
  isLast: boolean,
): VerticalMargins {
  switch (block.type) {
    case "heading":
      if (block.level === 1 || block.level === 2) return { top: 12, bottom: 12 }; // my-3
      if (block.level === 3) return { top: 8, bottom: 8 }; // my-2
      return { top: 0, bottom: 0 }; // h4-h6 preflight reset
    case "paragraph":
      return { top: isFirst ? 0 : 8, bottom: isLast ? 0 : 8 }; // my-2 first:mt-0 last:mb-0
    case "blockquote":
      return { top: 8, bottom: 8 }; // my-2
    case "list":
      return isTaskListBlock(block) ? { top: 0, bottom: 0 } : { top: 8, bottom: 8 };
    case "codeBlock":
    case "table":
      return { top: 12, bottom: 12 }; // my-3
    case "rule":
      return { top: 16, bottom: 16 }; // my-4
    case "custom":
      if (block.name === "diff" || block.name === "mermaid") return { top: 12, bottom: 12 }; // my-3
      if (block.name === BLOCK_GAP_CUSTOM_NODE_NAME) return { top: 0, bottom: 0 };
      return { top: 8, bottom: 8 };
    default:
      return { top: 8, bottom: 8 };
  }
}

function makeGapBlock(height: number): TextViewBlock {
  return {
    type: "custom",
    name: BLOCK_GAP_CUSTOM_NODE_NAME,
    text: "",
    data: { height } satisfies BlockGapData,
  };
}

function normalizeListItem(item: TextViewListItem, siblingItemGap: number, isLastItem: boolean): TextViewListItem {
  const children = item.children;
  const out: TextViewBlock[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    const mapped: TextViewBlock =
      child.type === "list"
        ? normalizeListBlock(child)
        : child.type === "blockquote"
          ? { ...child, children: applyCssMarginCollapse(child.children, false) }
          : child;
    if (i > 0) {
      const prev = children[i - 1];
      const prevMb = prev.type === "list" && !isTaskListBlock(prev) ? 8 : 4;
      const curMt = child.type === "list" && !isTaskListBlock(child) ? 8 : 4;
      const gap = Math.max(prevMb, curMt);
      if (gap > 0) out.push(makeGapBlock(gap));
    }
    out.push(mapped);
    // A trailing non-task nested list carries `mb-2` (8pt), collapsing into the gap before the next sibling `<li>`.
    if (i === children.length - 1 && child.type === "list" && !isTaskListBlock(child)) {
      if (!isLastItem) {
        out.push(makeGapBlock(Math.max(8, siblingItemGap)));
      }
    }
  }
  const endedWithNonTaskList =
    children.length > 0 &&
    children[children.length - 1].type === "list" &&
    !isTaskListBlock(children[children.length - 1] as Extract<TextViewBlock, { type: "list" }>);
  // Regular `ol`/`ul` carry Tailwind `space-y-1` (4pt between sibling `<li>`), while `remark-gfm`'s
  // `.contains-task-list` omits `space-y-1` (0pt between sibling task items).
  if (!isLastItem && !endedWithNonTaskList && siblingItemGap > 0) {
    out.push(makeGapBlock(siblingItemGap));
  }
  return { ...item, children: out };
}

function normalizeListBlock(block: Extract<TextViewBlock, { type: "list" }>): TextViewBlock {
  const siblingItemGap = isTaskListBlock(block) ? 0 : 4;
  return {
    ...block,
    items: block.items.map((item, idx) =>
      normalizeListItem(item, siblingItemGap, idx === block.items.length - 1),
    ),
  };
}

/**
 * Applies CSS vertical margin collapse across a sibling block list, returning a
 * `TextViewBlock[]` with exact `block-gap` spacers inserted where margins are non-zero.
 */
export function applyCssMarginCollapse(
  blocks: readonly TextViewBlock[],
  includeOuterMargins = true,
): TextViewBlock[] {
  const filtered = blocks.filter(
    (b) => !(b.type === "custom" && b.name === BLOCK_GAP_CUSTOM_NODE_NAME),
  );
  if (filtered.length === 0) return [];

  return withGaps(filtered.map(spacedBlock), (block) => block, includeOuterMargins);
}

/** A block with the gaps in it. */
export function spacedBlock(block: TextViewBlock): TextViewBlock {
  if (block.type === "list") return normalizeListBlock(block);
  if (block.type === "blockquote" || block.type === "details") return { ...block, children: applyCssMarginCollapse(block.children, false) };
  return block;
}

/** The blocks with the gaps between them. `shown` is what stands in the text for one whose margins count. */
export function withGaps(recursed: readonly TextViewBlock[], shown: (block: TextViewBlock) => TextViewBlock, includeOuterMargins = true): TextViewBlock[] {
  if (recursed.length === 0) return [];
  const margins = recursed.map((block, idx) =>
    getBlockVerticalMargins(block, idx === 0, idx === recursed.length - 1),
  );

  const out: TextViewBlock[] = [];
  if (includeOuterMargins && margins[0].top > 0) {
    out.push(makeGapBlock(margins[0].top));
  }
  for (let i = 0; i < recursed.length; i += 1) {
    if (i > 0) {
      const collapsed = Math.max(margins[i - 1].bottom, margins[i].top);
      if (collapsed > 0) out.push(makeGapBlock(collapsed));
    }
    out.push(shown(recursed[i]));
  }
  if (includeOuterMargins && margins[margins.length - 1].bottom > 0) {
    out.push(makeGapBlock(margins[margins.length - 1].bottom));
  }
  return out;
}
