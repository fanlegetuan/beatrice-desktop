/**
 * [INPUT]:  Markdown to write or change in the box for comments.
 * [OUTPUT]: `richCommentEditor`: shown as it will look, mentions, HTML and formulas as pieces of their own (`keptPieces.ts`), and the number of an issue
 *           that is written becomes a mention of it; `sourceCommentEditor`: as it
 *           is written, for a text the first would not give back whole. `commentEditorFor` tells which. Both are a `CommentEditor`: what the box asks of either, at the caret too. `CommentEditorView` shows one.
 * [POS]:    `src/features/team/`, for `IssueCommentComposer.tsx`.
 */
import { signal, type JSX, type InputRef, type PasteEvent } from "nsh";
import { Input, RichEditor, StarterKit, TableKit, createRichEditor, insertText, markdown, richExtension, setTextSelection, type RichEditorPastedFiles, type RichNodeJSON } from "nsh/base";
import { showToast } from "../../components/ui";
import { reportSilentError } from "../../state/diagnosticsStore";
import { themeColor } from "../../theme/themeStore";
import { FONT } from "../../theme/scale";
import { messageOf } from "../../utils/errors";
import { pastedFiles, type LocalFile } from "../../utils/localFiles";
import { paint } from "../settings/SettingsKit";
import { fileNodeExtensions } from "./EditorFileNodes";
import { keptPieceExtensions } from "./KeptPieceNode";
import { editorStyles } from "./editorStyles";
import { createSelectionMenu, type SelectionTools } from "./SelectionMenu";
import { UPLOAD, changedRange, flatText, movedTo, placeOf, refsIn } from "./editorPlaces";
import { EMPTY_MATH, KEPT_BLOCK, KEPT_INLINE, cutPieces, hasPieces, keepsPieces, putBack, referenceTo, typedMath, withPieces, withoutPieces } from "./keptPieces";

export interface CommentEditor {
  getMarkdown(): string;
  getText(): string;
  setContent(text: string): void;
  /** Over what is selected. */
  insert(text: string): void;
  focus(): void;
  blur(): void;
  readonly composing: boolean;
  /** What stands before the caret in its paragraph or, as written, its line; `null` while something is selected. */
  before(): string | null;
  /** Puts `text` and a space in place of so many characters before the caret. */
  replaceBefore(count: number, text: string): void;
  /** Return makes something of this paragraph: a formula of `$$`, code of three backticks. */
  opens(): boolean;
  open(): void;
  /** The caret is in a list, a quote or code: Return belongs to the text. */
  inBlock(): boolean;
  onChange(listener: () => void): () => void;
  onCaret(listener: () => void): () => void;
  dispose(): void;
}

export type RichCommentEditor = CommentEditor & {
  rich: ReturnType<typeof createRichEditor>;
  /** Puts a picture into the text once `upload` has sent it: at the caret, or where it was let go. Until then its name stands there. */
  embed: (name: string, upload: () => Promise<{ id: string; filename: string }>, at?: { x: number; y: number }) => Promise<void>;
  /** Some are on their way. */
  embedding: () => boolean;
};
export type SourceCommentEditor = CommentEditor & { rich: null; text: () => string; input: { ref: (node: InputRef | null) => void; type: (text: string) => void; select: (start: number, end: number) => void; composing: (on: boolean) => void } };

const BLOCKS = ["listItem", "taskItem", "blockquote", "codeBlock", "tableCell", "tableHeader"];
/** Without what Markdown has no words for, and what would change the text of a formula as it is typed. */
const Basics = StarterKit.configure({ code: false, underline: false, subscript: false, superscript: false, image: false, typography: { superscriptTwo: false, superscriptThree: false, oneHalf: false, oneQuarter: false, threeQuarters: false } });

/** The id of the issue that has this number. */
export type IssueFinder = (number: string) => Promise<string | null>;

/** Unlike the usual one it can be bold or highlighted too. */
const Code = richExtension("code").extend({ mark: { excludes: "", code: true, exitable: true, parseDOM: [{ tag: "code" }], toDOM: ["code", 0] } });

/** `tables`: for what was sent, which may have some. */
export function richCommentEditor(tables: boolean, findIssue?: IssueFinder): RichCommentEditor {
  const known = () => [Basics, Code, ...(tables ? [TableKit] : []), ...keptPieceExtensions(), ...fileNodeExtensions()];
  const rich = createRichEditor({ extensions: known(), plugins: [markdown()] });
  /** Reads and writes the Markdown around the pieces; made when there are some. */
  let around: ReturnType<typeof createRichEditor> | null = null;
  let closed = false;
  let lastMarkdown = "";
  const between = () => (around ??= createRichEditor({ extensions: known(), plugins: [] }));

  /** Strip HTML-entity spaces (`&#32;`) that Prosemirror/Markdown serializers emit at line edges outside code fences. */
  function unescapeEdgeSpaces(md: string): string {
    if (!md.includes("&#32;")) return md;
    let inFence: string | null = null;
    return md
      .split("\n")
      .map((line) => {
        const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
        if (fenceMatch) {
          const ch = fenceMatch[1]![0]!;
          if (inFence === null) inFence = ch;
          else if (inFence === ch) inFence = null;
          return line;
        }
        if (inFence !== null) return line;
        return line
          .replace(/^(?:&#32;)+/, (all) => " ".repeat(all.length / 5))
          .replace(/(?:&#32;)+$/, (all) => " ".repeat(all.length / 5));
      })
      .join("\n");
  }

  function safeGetJSON(): RichNodeJSON | null {
    if (closed) return null;
    try {
      return rich.getJSON();
    } catch {
      closed = true;
      return null;
    }
  }

  function read(text: string): RichNodeJSON | null {
    const { text: rest, pieces, lit } = cutPieces(text);
    if (pieces.length === 0 && !lit) return null;
    between().setContent(rest, "markdown");
    return withPieces(between().getJSON(), pieces);
  }
  function written(): string {
    const doc = safeGetJSON();
    if (!doc) return lastMarkdown;
    try {
      const md = !hasPieces(doc)
        ? unescapeEdgeSpaces(rich.getMarkdown())
        : (() => {
            const { doc: rest, pieces } = withoutPieces(doc);
            between().setContent(rest, "json");
            return putBack(unescapeEdgeSpaces(between().getMarkdown()), pieces);
          })();
      lastMarkdown = md;
      return md;
    } catch {
      closed = true;
      return lastMarkdown;
    }
  }
  const caret = (): number | null => {
    if (closed) return null;
    try {
      const { type, anchor, head } = rich.selection as { type?: string; anchor?: number; head?: number };
      return type === "text" && typeof anchor === "number" && (head === undefined || head === anchor) ? anchor : null;
    } catch {
      closed = true;
      return null;
    }
  };
  const beforeCaret = (): string | null => {
    const at = caret();
    if (at === null || closed) return null;
    try {
      const { start } = rich.resolve(at) as { start: number };
      return rich.textBetween(start, at);
    } catch {
      closed = true;
      return null;
    }
  };

  // A formula becomes one as its last `$` is typed. Taking that back leaves the text: it was not typed then.
  let last = "";
  const stop = rich.on("update", () => {
    if (closed) return;
    const before = beforeCaret() ?? "";
    let composing = false;
    try {
      composing = rich.composing;
    } catch {
      closed = true;
      return;
    }
    const typed = before === `${last}$` && !composing ? typedMath(before) : null;
    last = before;
    const at = caret();
    if (typed === null || at === null || closed) return;
    try {
      if (rich.isActive("code") || rich.isActive("codeBlock")) return;
      rich.run(setTextSelection(at - typed.length, at));
      rich.insertContent([{ type: KEPT_INLINE, attrs: { raw: typed } }], "json");
    } catch {
      closed = true;
    }
  });

  let shown = "";
  const stopLinking = findIssue
    ? rich.on("transaction", (change) => {
        const { origin, docChanged } = change as { origin?: string; docChanged?: boolean };
        if (closed || !docChanged) return;
        const doc = safeGetJSON();
        if (!doc) return;
        const before = shown;
        const then = (shown = flatText(doc));
        // Not what is taken back: it was a number again by the user's will.
        const how = origin === "input" ? "typed" : origin === "paste" || origin === "drop" ? "pasted" : null;
        if (how === null) return;
        for (const { from, number } of refsIn(then, changedRange(before, then), how)) {
          void findIssue(number).then((id) => {
            if (!id || closed) return;
            const curDoc = safeGetJSON();
            if (!curDoc) return;
            const at = movedTo(then, flatText(curDoc), from, number);
            if (at === null) return;
            try {
              rich.dispatch({ steps: [{ stepType: "replace", from: at, to: at + number.length, slice: { content: [{ type: KEPT_INLINE, attrs: { raw: referenceTo(number, `mention://issue/${id}`) } }] } }] });
            } catch {
              closed = true;
            }
          });
        }
      })
    : () => {};

  const onTheWay = signal(0);
  let uploads = 0;
  async function embed(name: string, upload: () => Promise<{ id: string; filename: string }>, at?: { x: number; y: number }): Promise<void> {
    const key = `up-${++uploads}`;
    const place = at ? rich.posAtPageCoords(at) : null;
    if (place !== null) rich.run(setTextSelection(place));
    rich.insertContent([{ type: UPLOAD, attrs: { key, name } }], "json");
    // Nothing of this is taken back with the text: an upload cannot be.
    const settle = (node: RichNodeJSON): void => {
      const curDoc = safeGetJSON();
      if (!curDoc) return;
      const now = placeOf(curDoc, key);
      if (now !== null) {
        try {
          rich.dispatch({ steps: [{ stepType: "replace", from: now, to: now + 1, slice: { content: [node] } }], meta: { addToHistory: false } });
        } catch {
          closed = true;
        }
      }
    };
    onTheWay.update((count) => count + 1);
    try {
      const { id, filename } = await upload();
      settle({ type: "image", attrs: { src: `attachment://${id}`, alt: filename.replace(/[[\]]/g, "") } });
    } catch (err) {
      settle({ type: UPLOAD, attrs: { key, name, failed: true } });
      throw err;
    } finally {
      onTheWay.update((count) => count - 1);
    }
  }

  /** The paragraph the caret is at the end of, if it is in nothing else. */
  const paragraph = (): { from: number; to: number; text: string } | null => {
    const at = caret();
    if (at === null) return null;
    const place = rich.resolve(at) as { depth: number; parent: string; start: number; end: number };
    return place.depth === 1 && place.parent === "paragraph" && place.end === at ? { from: place.start - 1, to: place.end + 1, text: rich.textBetween(place.start, at) } : null;
  };
  const made = (text: string): RichNodeJSON | null => {
    if (text === "$$") return { type: KEPT_BLOCK, attrs: { raw: EMPTY_MATH } };
    const code = /^```([\w+#-]*)$/.exec(text);
    return code ? { type: "codeBlock", attrs: { language: code[1] || null } } : null;
  };

  return {
    rich,
    embed,
    embedding: () => onTheWay() > 0,
    getMarkdown: written,
    getText: () => {
      if (closed) return "";
      try {
        return rich.getText();
      } catch {
        closed = true;
        return "";
      }
    },
    setContent: (text) => {
      const doc = read(text);
      if (doc) rich.setContent(doc, "json");
      else rich.setContent(text, "markdown");
    },
    insert: (text) => {
      const doc = read(text);
      if (doc) rich.insertContent(doc.content ?? [], "json");
      else rich.insertContent(text, "markdown");
    },
    focus: () => rich.focus(),
    blur: () => rich.blur(),
    get composing() {
      return rich.composing;
    },
    before: beforeCaret,
    replaceBefore: (count, text) => {
      const at = caret();
      if (at !== null && count > 0) rich.run(setTextSelection(at - count, at));
      const doc = read(text.trimEnd());
      if (doc) rich.insertContent(doc.content ?? [], "json");
      else rich.insertContent(text.trimEnd(), "markdown");
      // Markdown has no space at its end.
      rich.run(insertText(" "));
    },
    opens: () => made(paragraph()?.text ?? "") !== null,
    open: () => {
      const place = paragraph();
      const node = place && made(place.text);
      if (!place || !node) return;
      rich.dispatch({ steps: [{ stepType: "replace", from: place.from, to: place.to, slice: { content: [node] } }] });
      if (node.type === "codeBlock") rich.run(setTextSelection(place.from + 1));
    },
    inBlock: () => {
      const { type, anchor } = rich.selection as { type?: string; anchor?: number };
      if (type !== "text" || typeof anchor !== "number") return false;
      return BLOCKS.some((block) => {
        try {
          return Boolean(rich.findParentNode(block, anchor));
        } catch {
          // The schema has no such node.
          return false;
        }
      });
    },
    onChange: (listener) => rich.on("update", listener),
    onCaret: (listener) => rich.on("selectionUpdate", listener),
    dispose: () => {
      closed = true;
      stop();
      stopLinking();
      rich.dispose();
      around?.dispose();
    },
  };
}

/** For a comment that was sent. */
export function commentEditorFor(content: string, findIssue?: IssueFinder): RichCommentEditor | SourceCommentEditor {
  const editor = richCommentEditor(true, findIssue);
  try {
    editor.setContent(content);
    if (keepsPieces(content, editor.getMarkdown())) return editor;
  } catch (err) {
    reportSilentError("team.comment.readForEditing", err);
  }
  editor.dispose();
  return sourceCommentEditor();
}

export function sourceCommentEditor(): SourceCommentEditor {
  const text = signal("");
  let field: InputRef | null = null;
  let [start, end] = [0, 0];
  let composing = false;
  const changed = new Set<() => void>();
  const moved = new Set<() => void>();
  const listen = (all: Set<() => void>) => (listener: () => void) => {
    all.add(listener);
    return () => void all.delete(listener);
  };
  function write(next: string, caret: number): void {
    text.set(next);
    [start, end] = [caret, caret];
    setTimeout(() => field?.setSelection(caret), 0);
    changed.forEach((listener) => listener());
  }
  const put = (from: number, to: number, words: string): void => write(text().slice(0, from) + words + text().slice(to), from + words.length);
  return {
    rich: null,
    text,
    input: {
      ref: (node) => void (field = node),
      type: (next) => {
        // Where the caret went may only be told afterwards.
        const caret = Math.max(0, end + next.length - text().length);
        [start, end] = [caret, caret];
        text.set(next);
        changed.forEach((listener) => listener());
      },
      select: (from, to) => {
        [start, end] = [from, to];
        moved.forEach((listener) => listener());
      },
      composing: (on) => void (composing = on),
    },
    getMarkdown: () => text(),
    getText: () => text(),
    setContent: (next) => write(next, next.length),
    insert: (words) => put(start, end, words),
    focus: () => field?.focus(),
    blur: () => field?.blur(),
    get composing() {
      return composing;
    },
    before: () => (start === end ? text().slice(text().lastIndexOf("\n", start - 1) + 1, start) : null),
    replaceBefore: (count, words) => put(Math.max(0, start - count), end, `${words.trimEnd()} `),
    opens: () => false,
    open: () => {},
    inBlock: () => false,
    onChange: listen(changed),
    onCaret: listen(moved),
    dispose: () => {
      changed.clear();
      moved.clear();
    },
  };
}

export function CommentEditorView(props: {
  testID: string;
  editor: RichCommentEditor | SourceCommentEditor;
  placeholder: string;
  autoFocus: boolean;
  style: { minHeight: number; maxHeight?: number };
  onFiles?: (files: LocalFile[]) => void;
  /** More of them over a selection. */
  tools?: SelectionTools;
  onFocus: () => void;
  onBlur: () => void;
  onComposing: (on: boolean) => void;
}): JSX.Element {
  const { editor } = props;
  const take = (paste: RichEditorPastedFiles | PasteEvent): void => {
    if (!props.onFiles) return;
    pastedFiles(paste).then(
      (files) => files.length > 0 && props.onFiles?.(files),
      (err) => showToast({ title: messageOf(err), tone: "error" }),
    );
  };
  if (editor.rich) {
    const menu = createSelectionMenu(editor, () => props.tools ?? {});
    return (
      <RichEditor
        testID={props.testID}
        editor={editor.rich}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        onFocus={() => {
          menu.focus(true);
          props.onFocus();
        }}
        onBlur={() => {
          menu.focus(false);
          props.onBlur();
        }}
        bubbleMenu={menu.open() ? menu.menu() : undefined}
        onPasteFiles={({ paste }) => take(paste)}
        onCompositionChange={({ composing }) => props.onComposing(composing)}
        styles={editorStyles()}
        style={props.style}
      />
    );
  }
  return (
    <Input
      autoCorrect={false}
      ref={(node) => editor.input.ref(node)}
      testID={props.testID}
      multiline
      autoFocus={props.autoFocus}
      value={editor.text()}
      placeholder={props.placeholder}
      onChange={({ value }) => editor.input.type(value)}
      onSelectionChange={({ start, end }) => editor.input.select(start, end)}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      onPaste={take}
      onCompositionChange={({ composing }) => {
        editor.input.composing(composing);
        props.onComposing(composing);
      }}
      style={{ ...props.style, maxHeight: props.style.maxHeight ?? 320, fontSize: FONT["15"], lineHeight: 24, color: paint.primary(), placeholderColor: themeColor("text-tertiary", paint.tertiary()), backgroundColor: "transparent" }}
    />
  );
}
