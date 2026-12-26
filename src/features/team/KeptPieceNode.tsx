/**
 * [INPUT]:  HTML, a formula, a mention, a link to a file, a chart or a page in fenced code in the box for comments, as it is written.
 * [OUTPUT]: `keptPieceExtensions`: it in the text as one piece. A formula is drawn, an `<img>` is the picture, other HTML stays as it is written.
 *           A mention or a file opens when it is pressed. A chart and a page are shown, with a pencil beside them.
 *           A press changes it in its place: Return (with Ctrl in a block) or leaving takes the new text, Escape the old one, and with nothing
 *           left it goes. One that is new begins with that.
 * [POS]:    `src/features/team/`, for `commentEditors.tsx`; the rules are in `keptPieces.ts`. Upstream: `comments/richMath.tsx`, `RawBlock` and
 *           `RawInline` in `comments/richNodes.tsx`.
 */
import { Image, Scroll, Text, View, cleanup, computed, keymap, signal, type InputRef, type JSX } from "nsh";
import { Button, Input, defineExtension, setTextSelection, type RichExtension, type RichNodeViewProps } from "nsh/base";
import { tr } from "../../i18n";
import { formulaUri, pictureUri } from "../../components/chat/pictureFile";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, FONT_CODE, RADIUS, SPACE } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";
import { mentionChip } from "./MentionChip";
import { openAttachmentReference } from "./TeamAttachmentPreview";
import { TeamMarkdown } from "./TeamMarkdown";
import { KEPT_BLOCK, KEPT_INLINE, fenceOf, mathOf, pictureOf, referenceOf } from "./keptPieces";
import { attachmentBlobId } from "./teamBlobImages";

const TEX_SIZE = 16;
const TALLEST_PICTURE = 320;
const LINE = 18;
/** Of a letter of the font for code; those of Chinese are two. */
const LETTER = 7.4;
const widthOf = (text: string): number => Math.min(480, Math.max(56, 14 + LETTER * [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e7f ? 2 : 1), 1)));

/** A formula or picture; `children` until it is there, and if it cannot be. */
function Drawing(props: { raw: string; children?: JSX.Element }): JSX.Element {
  const drawn = computed(async () => {
    const [formula, picture] = [mathOf(props.raw), pictureOf(props.raw)];
    const ink = paint.primary();
    if (!formula?.tex && !picture) return null;
    try {
      const uri = picture ? await pictureUri(picture.src) : await formulaUri(formula!.tex, TEX_SIZE, ink);
      const { width, height } = await Image.getSize(uri);
      const wanted = picture?.width ?? (picture?.height ? (width * picture.height) / height : width);
      return { uri, width: wanted, height: (height * wanted) / width, tallest: picture ? TALLEST_PICTURE : undefined };
    } catch (err) {
      reportSilentError("team.comment.drawPiece", err);
      return null;
    }
  });
  return (
    <If when={drawn()} else={props.children}>
      {(shown) => <Image src={shown().uri} style={{ width: shown().width, maxWidth: "100%", maxHeight: shown().tallest, aspectRatio: shown().width / shown().height, objectFit: "contain" }} />}
    </If>
  );
}

function KeptPieceView(props: { node: RichNodeViewProps; block: boolean }): JSX.Element {
  const raw = (): string => String(props.node.node.attrs.raw ?? "");
  const math = () => mathOf(raw());
  const fence = () => fenceOf(raw());
  /** What is being written; `null` while it is only shown. */
  const draft = signal<string | null>(mathOf(String(props.node.node.attrs.raw ?? ""))?.tex === "" ? "" : null);
  const liveFence = signal<string | null>(null);
  const livePicture = signal<string | null>(null);
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  const clearPreviewTimer = (): void => {
    if (previewTimer !== null) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
  };
  /** `draft` as it would be kept. */
  const next = (): string | null => {
    const text = draft() ?? "";
    const formula = math();
    if (formula) return formula.written(text);
    const code = fence();
    if (code) return code.written(text);
    return (props.block ? text : text.replace(/\n+/g, " ")).trim() || null;
  };

  /** Return and leaving both end it: the second time there is nothing to end. */
  function finish(take: boolean, back: boolean): void {
    if (draft() === null) return;
    clearPreviewTimer();
    liveFence.set(null);
    livePicture.set(null);
    const { node } = props;
    const text = take ? next() : math()?.tex === "" ? null : raw();
    draft.set(null);
    if (back) node.editor.focus();
    const at = node.getPos();
    if (text === null) return node.deleteNode();
    if (text !== raw()) node.updateAttributes({ raw: text });
    if (!back || at === null) return;
    // On after it.
    if (!props.block) node.editor.run(setTextSelection(at + 1));
    else if (node.editor.nodeAt(at + 1)?.type === "paragraph") node.editor.run(setTextSelection(at + 2));
  }

  let unbind: (() => void)[] = [];
  const release = (): void => {
    unbind.forEach((off) => off());
    unbind = [];
  };
  cleanup(() => {
    clearPreviewTimer();
    release();
  });
  let composing = false;
  function hold(): void {
    release();
    const over = { when: "always", overFocused: true } as const;
    const end = (take: boolean) => () => void (composing || finish(take, true));
    unbind = [keymap.bind("escape", end(false), over), keymap.bind("mod+enter", end(true), over)];
  }

  const field = (): JSX.Element => {
    let input: InputRef | null = null;
    return (
      // The press is this one's, or the editor would take the keys back.
      <View onPress={() => input?.focus()} focusable={false} style={props.block ? { width: "100%", gap: SPACE["1"] } : {}}>
        <Input
          autoCorrect={false}
          ref={(node) => {
            input = node;
            // Once the editor has done with the press or key that led here.
            if (node) setTimeout(() => input?.focus(), 0);
          }}
          testID="team-comment-kept-input"
          accessibilityLabel={tr(math() ? "teamIssues.math.source" : fence() ? "team.comment.editCode" : "team.comment.editHtml")}
          placeholder={math() ? tr("teamIssues.math.source") : ""}
          multiline={props.block}
          value={draft() ?? ""}
          onChange={({ value }) => {
            if (draft() === null) return;
            draft.set(value);
            if (props.block && fence()) {
              clearPreviewTimer();
              previewTimer = setTimeout(() => {
                previewTimer = null;
                if (draft() !== null) liveFence.set(next());
              }, 220);
            } else if (props.block && !math()) {
              clearPreviewTimer();
              previewTimer = setTimeout(() => {
                previewTimer = null;
                if (draft() === null) return;
                const candidate = next();
                livePicture.set(candidate && pictureOf(candidate) ? candidate : null);
              }, 220);
            }
          }}
          onSubmit={() => !props.block && !composing && finish(true, true)}
          onFocus={hold}
          onBlur={() => {
            release();
            finish(true, false);
          }}
          onCompositionChange={(event) => void (composing = event.composing)}
          style={{
            ...(props.block ? { width: "100%", minHeight: LINE * 3 + 10, maxHeight: 240 } : { width: widthOf(draft() || (math() ? tr("teamIssues.math.source") : "")), height: 24 }),
            paddingHorizontal: 6,
            paddingVertical: props.block ? SPACE["1"] : 0,
            borderRadius: RADIUS.sm,
            borderWidth: 1,
            borderColor: paint.border(),
            backgroundColor: paint.elevated(),
            fontFamily: FONT_CODE,
            fontSize: FONT.xs,
            lineHeight: LINE,
            color: paint.primary(),
            placeholderColor: paint.tertiary(),
          }}
        />
        <If when={props.block ? (math() ? next() : livePicture()) : null}>
          {(drawnRaw) => (
            <View testID="team-comment-kept-drawing-preview" style={{ width: "100%", alignItems: "center" }}>
              <Drawing raw={drawnRaw()} />
            </View>
          )}
        </If>
        <If when={props.block && fence() ? liveFence() : null}>
          {(previewRaw) => (
            <View
              testID="team-comment-kept-preview"
              style={{
                width: "100%",
                padding: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: paint.border(),
                backgroundColor: paint.elevated(),
                gap: SPACE["1"],
              }}
            >
              <Text style={{ fontSize: FONT["11"], color: paint.tertiary() }}>{tr("browse.preview")}</Text>
              <TeamMarkdown content={previewRaw()} />
            </View>
          )}
        </If>
      </View>
    );
  };

  const source = (): JSX.Element => (
    <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, lineHeight: LINE, color: paint.secondary(), ...(props.block ? {} : { numberOfLines: 1, textOverflow: "ellipsis" }) }}>{raw()}</Text>
  );

  const begin = (): void => {
    if (!props.node.editor.isEditable) return;
    if (props.block && fence()) liveFence.set(raw());
    else if (props.block && !math() && pictureOf(raw())) livePicture.set(raw());
    draft.set(math()?.tex ?? fence()?.code ?? raw());
  };
  /** What it draws takes presses of its own. */
  const drawn = (): JSX.Element => (
    <View testID="team-comment-kept-drawn" style={{ position: "relative", width: "100%", marginVertical: SPACE["1"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: props.node.selected ? paint.focus() : "transparent" }}>
      <TeamMarkdown content={raw()} />
      <If when={props.node.editor.isEditable}>
        <Button
          testID="team-comment-kept-edit"
          accessibilityLabel={tr("team.comment.editCode")}
          tooltip={beatriceTooltip(tr("team.comment.editCode"))}
          onPress={begin}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ alignSelf: "flex-end", width: 24, height: 24, marginTop: 2, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="pencil" size={13} color={paint.secondary()} />
        </Button>
      </If>
    </View>
  );

  return (
    <If when={draft() === null} else={field()}>
      <If when={!(props.block && fence())} else={drawn()}>
        <View
          testID={props.block ? "team-comment-kept-block" : "team-comment-kept"}
          role="button"
          accessibilityLabel={math() ? tr("teamIssues.math.edit") : raw()}
          tooltip={beatriceTooltip(tr(math() ? "teamIssues.math.edit" : "team.comment.editHtml"))}
          onPress={begin}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{
            maxWidth: "100%",
            cursor: "pointer",
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: props.node.selected ? paint.focus() : "transparent",
            ...(props.block ? { width: "100%", marginVertical: SPACE["1"], alignItems: math() ? "center" : "stretch" } : {}),
          }}
        >
          <Drawing raw={raw()}>
            <If when={props.block} else={<View style={{ maxWidth: 320, paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: themeColor("msg-md-inline-code-bg", paint.chip()) }}>{source()}</View>}>
              <Scroll style={{ width: "100%", maxHeight: 240, borderRadius: RADIUS.md, backgroundColor: themeColor("msg-code-block-bg", paint.chip()) }} contentStyle={{ padding: SPACE["3"] }}>
                {source()}
              </Scroll>
            </If>
          </Drawing>
        </View>
      </If>
    </If>
  );
}

function ReferenceView(props: { node: RichNodeViewProps; label: string; url: string }): JSX.Element {
  const type = { bodySize: FONT["15"], bodyLineHeight: 24 };
  const blob = (): string | null => attachmentBlobId(props.url);
  const words = (): JSX.Element => <Text style={{ flexShrink: 1, minWidth: 0, fontSize: type.bodySize, lineHeight: type.bodyLineHeight, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>;
  const plain = (): JSX.Element => (
    <Button
      testID={blob() ? "team-editor-file" : "team-editor-reference"}
      accessibilityLabel={props.label}
      disabled={!blob()}
      onPress={() => blob() && void openAttachmentReference(blob()!, props.label)}
      hoverStyle={{ opacity: 0.78 }}
      style={{ maxWidth: 320, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4, borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}
    >
      <If when={blob()}>
        <Icon name="paperclip" size={13} color={paint.secondary()} />
      </If>
      {words()}
    </Button>
  );
  return <View style={{ maxWidth: "100%", borderRadius: RADIUS.sm, borderWidth: 1, borderColor: props.node.selected ? paint.focus() : "transparent" }}>{mentionChip(props.url, props.label, type) ?? plain()}</View>;
}

/** Which of the two a piece is does not change. */
function pieceView(node: RichNodeViewProps, block: boolean): JSX.Element {
  const reference = block ? null : referenceOf(String(node.node.attrs.raw ?? ""));
  return reference ? <ReferenceView node={node} label={reference.label} url={reference.url} /> : <KeptPieceView node={node} block={block} />;
}

function piece(name: string, block: boolean): RichExtension {
  const tag = block ? "pre" : "span";
  return defineExtension({
    name,
    node: {
      ...(block ? { group: "block", defining: true } : { inline: true, group: "inline" }),
      atom: true,
      selectable: true,
      // As long in the text before the caret as in the document.
      leafText: "\ufffc",
      attrs: { raw: { default: "" } },
      parseDOM: [{ tag: `${tag}[data-kept-piece]`, getAttrs: { raw: "data-kept-piece" } }],
      toDOM: [tag, { "data-kept-piece": { attr: "raw" } }],
    },
    addNodeView: () => (node) => pieceView(node, block),
  });
}

export const keptPieceExtensions = (): RichExtension[] => [piece(KEPT_INLINE, false), piece(KEPT_BLOCK, true)];
