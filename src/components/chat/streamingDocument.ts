/**
 * [INPUT]:  A reply as far as it has come, and how a piece of Markdown becomes blocks.
 * [OUTPUT]: `settledLength`: up to where nothing that follows can change what the text means; `createStreamingDocument`: the blocks of a text
 *           that grows at its end, of which only what may still change is read again.
 * [POS]:    `src/components/chat/`, for `MarkdownRenderer.tsx`. NSH reads its own `markdown` this way (`text_view/markdown/incremental.rs`),
 *           but not one whose blocks the app changes. The rules here are fewer and stricter: a piece ends before a paragraph, heading or
 *           fence at the start of a line after a blank one, when the block before was one of these too.
 */

/** Begins a block of its own after a blank line, whatever was before it. */
const PLAIN = /^(?:\p{L}|\p{Extended_Pictographic}|[“”‘’「『（《【]|#{1,6}[ \t]|\*\*[^\s*]|`{3,}[^`]*$)/u;
/** With a backtick behind it, it is code in a line. */
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
/** What a paragraph may be broken off by, or turn out to be. */
const NOT_TEXT = /^\s*(?:[-*+][ \t]|[-*+]$|\d{1,9}[.)](?:[ \t]|$)|>)|\|/;
const OPENS_FORMULA = /^ {0,3}\$\$[^$]*$/;
const HTML = /^ {0,3}</;
/** Names what other places refer to, those before it as well. */
const DEFINITION = /^\s{0,3}(?:>\s*)*\[[^\]\n]+\]:/m;

/** Such a text has to be read as a whole. */
export const refersBack = (text: string): boolean => DEFINITION.test(text);

const count = (text: string, part: string): number => text.split(part).length - 1;

export function settledLength(text: string): number {
  // What begins like this may be data about the text, up to a line that has not come yet.
  if (text.startsWith("---")) return 0;
  let settled = 0;
  let fence = "";
  let setIn = false;
  let blank = true;
  /** Of the block that is being read. */
  let kind: "text" | "strict" | "other" = "other";
  let quoted = false;
  let formula: "" | "$$" | "\\[" = "";
  for (let at = 0; at < text.length; ) {
    const end = text.indexOf("\n", at);
    const line = text.slice(at, end < 0 ? text.length : end).replace(/\r$/, "");
    const mark = FENCE.exec(line);
    if (fence) {
      // One in a list ends with it, one that is only set in does not: which it is, is not told apart here.
      if (setIn && /^\S/.test(line)) return settled;
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = "";
    } else if (formula === "$$") {
      if (/^ {0,3}\${2,}\s*$/.test(line)) formula = "";
      blank = false;
    } else if (!line.trim()) {
      blank = true;
    } else {
      // A tag may take in all that follows, up to where it is closed; so may a formula that begins or ends in the middle of a line.
      if (HTML.test(line) || line.includes("$$$") || (!OPENS_FORMULA.test(line) && count(line, "$$") % 2 === 1)) return settled;
      if (formula !== "\\[" && !/^\s*\\\[/.test(line) && count(line, "\\[") > count(line, "\\]")) return settled;
      const plain = blank && !formula && PLAIN.test(line);
      // After a list or a quote the next line is still read as one that might have gone on with it.
      if (plain && (kind === "text" || (kind === "strict" && !quoted))) {
        settled = at;
        quoted = false;
      }
      if (blank) kind = !plain ? "other" : line[0] === "#" || mark ? "strict" : "text";
      else if (NOT_TEXT.test(line)) kind = "other";
      if (/^\s*>/.test(line)) quoted = true;
      if (mark) {
        fence = mark[1]!;
        setIn = line[0] === " ";
      } else if (OPENS_FORMULA.test(line)) formula = "$$";
      else if (formula === "\\[" ? line.includes("\\]") : count(line, "\\[") > count(line, "\\]")) formula = formula ? "" : "\\[";
      blank = false;
    }
    if (end < 0) break;
    at = end + 1;
  }
  return settled;
}

/** `read` makes the blocks of a piece; the same objects come back as long as their piece is settled. `repair` closes what the end leaves open. */
export function createStreamingDocument<B>(read: (text: string) => B[], repair: (tail: string) => string = (tail) => tail): (text: string) => { blocks: B[]; tail: string } {
  let settled = "";
  let kept: B[] = [];
  return (text) => {
    if (!text.startsWith(settled) || refersBack(text.slice(settled.length))) {
      settled = "";
      kept = [];
    }
    let tail = text.slice(settled.length);
    const more = refersBack(tail) ? 0 : settledLength(tail);
    if (more > 0) {
      kept = [...kept, ...read(tail.slice(0, more))];
      settled = text.slice(0, settled.length + more);
      tail = tail.slice(more);
    }
    return { blocks: [...kept, ...read(repair(tail))], tail };
  };
}
