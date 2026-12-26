/**
 * [INPUT]:  The document of an editor for comments, as JSON.
 * [OUTPUT]: Places in it, as the editor counts them. `placeOf`: of an upload. `flatText`: the document as one string with a character for each
 *           place; `changedRange`, `refsIn` and `movedTo` find in it the numbers of issues that were just written, and where one is later on.
 * [POS]:    `src/features/team/`, no parts of the interface; for `commentEditors.tsx`. Upstream: `comments/issueAutolink.ts`.
 */
import type { RichNodeJSON } from "nsh/base";

/** A file on its way into the text (`EditorFileNodes.tsx`). */
export const UPLOAD = "upload";
/** These have no content, whatever their JSON says of it: a paragraph without any takes two places, they take one. */
const LEAVES = new Set(["hardBreak", "horizontalRule", "image", "keptPiece", "keptBlock", UPLOAD]);

/** Ends a word and is none of the text: where a block begins or ends, or something that is no text. */
const EDGE = "\n";
/** Is part of a word: in code and links no number is one of an issue. */
const TAKEN = "_";

/** The position before the node of that upload; `null` if it was deleted. */
export function placeOf(doc: RichNodeJSON, key: string): number | null {
  let found: number | null = null;
  walk(doc, (node, at) => {
    if (node.type === UPLOAD && node.attrs?.key === key) found ??= at;
  });
  return found;
}

/** Each node in the document with the position before it. */
function walk(doc: RichNodeJSON, visit: (node: RichNodeJSON, at: number, parent: RichNodeJSON) => void): void {
  const inside = (parent: RichNodeJSON, start: number): number => {
    let at = start;
    for (const node of parent.content ?? []) {
      visit(node, at, parent);
      if (node.text !== undefined) at += node.text.length;
      else at = LEAVES.has(node.type) ? at + 1 : inside(node, at + 1) + 1;
    }
    return at;
  };
  inside(doc, 0);
}

/** What is at position `n` is its character `n`. */
export function flatText(doc: RichNodeJSON): string {
  let out = "";
  walk(doc, (node, at, parent) => {
    out = out.padEnd(at, EDGE);
    if (node.text !== undefined) out += parent.type === "codeBlock" || node.marks?.some((mark) => mark.type === "code" || mark.type === "link") ? TAKEN.repeat(node.text.length) : node.text;
  });
  return `${out}${EDGE}`;
}

export interface Range {
  from: number;
  to: number;
}

/** What of `now` was not in `before`. */
export function changedRange(before: string, now: string): Range {
  const most = Math.min(before.length, now.length);
  let from = 0;
  while (from < most && before[from] === now[from]) from += 1;
  let same = 0;
  while (same < most - from && before[before.length - 1 - same] === now[now.length - 1 - same]) same += 1;
  return { from, to: now.length - same };
}

const NUMBER = /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9]*-\d+(?![A-Za-z0-9_-])/g;

/** The numbers that were pasted, or those a sign was just typed after; one at the end of its text may go on. */
export function refsIn(flat: string, changed: Range, how: "typed" | "pasted"): { from: number; number: string }[] {
  const found: { from: number; number: string }[] = [];
  // As far back as the number itself may begin.
  NUMBER.lastIndex = Math.max(0, flat.lastIndexOf(EDGE, changed.from - 1));
  for (let match = NUMBER.exec(flat); match && match.index < changed.to; match = NUMBER.exec(flat)) {
    const end = match.index + match[0].length;
    if (flat[end] === EDGE || end >= flat.length) continue;
    if (how === "pasted" ? end > changed.from : end >= changed.from && end < changed.to) found.push({ from: match.index, number: match[0] });
  }
  return found;
}

/** Where the number that stood at `from` is by now; `null` if it was changed itself. */
export function movedTo(then: string, now: string, from: number, number: string): number | null {
  const { from: start, to } = changedRange(then, now);
  const end = from + number.length;
  const shift = now.length - then.length;
  const at = end < start || then === now ? from : from >= to - shift ? from + shift : null;
  if (at === null || now.slice(at, at + number.length) !== number) return null;
  const word = /[A-Za-z0-9_-]/;
  return word.test(now[at - 1] ?? "") || word.test(now[at + number.length] ?? "") ? null : at;
}
