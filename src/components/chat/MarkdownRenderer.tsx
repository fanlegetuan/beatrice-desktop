/**
 * MarkdownRenderer — shared Markdown surface for Solo chat, Team chat, Issues, and previews.
 *
 * Wraps `nsh/base` `TextView` with upstream DS-8 typography & theme tokens:
 *   - Headings (h1 20px/1.4, h2 18px/1.556, h3 16px/1.5, weight 500; optional md-hN-fg)
 *   - Strong (weight 700, optional md-strong-fg)
 *   - Inline code (`msg-md-inline-code-bg`, 6px radius, monospace)
 *   - Code blocks (`msg-code-block-bg` + `msg-code-block-border`, 12px radius, copy button)
 *   - Blockquotes (2px left rail `msg-blockquote-border`, `msg-blockquote-text`, non-italic for CJK)
 *   - Horizontal rules (`msg-hr-border`)
 *   - GFM tables (`msg-table-border` + `msg-table-header-bg`), formulas and lone pictures with their tools (`MarkdownBlocks.tsx`)
 *   - Fenced ```diff blocks → `MarkdownDiffBlock`
 *   - Fenced ```mermaid blocks → `MarkdownMermaidBlock` (auto-repair + streaming fence guard)
 *   - Streaming temporary Markdown repair (`repairStreamingMarkdown`) gated on `isStreamFadeActive`
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/MarkdownRenderer.tsx
 *   - client/apps/desktop/src/renderer/components/chat/StreamingMarkdownChunk.tsx
 *   - client/apps/desktop/src/renderer/components/chat/StreamFadeSpan.tsx
 *
 * Intentional NSH deviation (StreamingMarkdownChunk / StreamFadeSpan):
 *   Upstream splits markdown into chunks and runs per-word CSS keyframe opacity fades on DOM spans.
 *   NSH `TextView` owns incremental block diffing natively in Rust and does not expose per-word
 *   inline CSS keyframe animations; instead, when `isStreamFadeActive(reduceMotion())` is true
 *   during streaming, we run upstream `repairStreamingMarkdown` to prevent token-boundary flips
 *   and render a subtle inline `streamingCaret` dot following the tail of the stream.
 */
import { openUrl, Text, View, computed, effect, reduceMotion, signal, type JSX } from "nsh";
import {
  Button,
  TextView,
  type MarkdownExtension,
  type TextViewBlock,
  type TextViewCodeBlock,
  type TextViewContextMenuSelectEvent,
  type TextViewCustomNode,
  type TextViewDocument,
  type TextViewImage,
  type TextViewLinkPressEvent,
  type TextViewSelectionEvent,
  type TextViewStyles,
  type TextViewTable,
} from "nsh/base";
import { Icon } from "../Icon";
import { computeChatTypographyScale } from "../../state/models/chatLayoutModel";
import { reportSilentError } from "../../state/diagnosticsStore";
import { streamFadeEnabled } from "../../state/m3Store";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { BUNDLED_JETBRAINS_MONO_FAMILY, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { HIGHLIGHT_COLOR } from "../../theme/blend";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { GITHUB_DARK_SYNTAX, GITHUB_LIGHT_SYNTAX } from "./codeHighlightTokens";
import {
  BLOCK_GAP_CUSTOM_NODE_NAME,
  applyCssMarginCollapse,
  spacedBlock,
  withGaps,
  type BlockGapData,
} from "./markdownBlockSpacingModel";
import { classifyFileTypeIcon } from "./chatCardsModel";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock";
import type { PathInText } from "./fileTypes";
import {
  FILE_LINK_CUSTOM_NODE_NAME,
  INLINE_CODE_CUSTOM_NODE_NAME,
  OWN_LINK_CUSTOM_NODE_NAME,
  type FileFinder,
  type InlineCodeTokenData,
  type InlineFileLinkData,
  type OwnLinkTest,
  hasWebLink,
  promoteInlineCodeBlocks,
} from "./markdownCodeBlockModel";
import { MarkdownDiffBlock } from "./MarkdownDiffBlock";
import { MarkdownMermaidBlock } from "./MarkdownMermaidBlock";
import { MATH_NODE, MathBlock, PICTURE_NODE, TABLE_NODE, TableBlock, withTools } from "./MarkdownBlocks";
import { PictureReceiver } from "./pictureFile";
import { showToast } from "../ui";
import { tr } from "../../i18n";
import { findUnterminatedFenceBody, repairStreamingMarkdown } from "./mermaidAutofixModel";
import { createStreamingDocument, refersBack } from "./streamingDocument";

const MARKDOWN_EXTENSIONS: MarkdownExtension[] = [
  { name: "mermaid", language: "mermaid" },
  { name: "diff", language: "diff" },
];

const NO_KEYS = { control: false, alt: false, shift: false, platform: false, altGraph: false };

export interface MarkdownRendererProps {
  content: string;
  testID?: string;
  isStreaming?: boolean;
  railCompact?: boolean;
  /** Mirrors upstream `--cindy-markdown-table-width`: `"fit-content"` when pane `>= 1600` or wider than Standard. */
  shortTableFitContent?: boolean;
  /** Team comment/description image layout preference (`thumbnails` compacts inline images; `full` shows natural width). */
  imageLayout?: "thumbnails" | "full";
  selectable?: boolean;
  onLinkPress?: (event: TextViewLinkPressEvent) => void;
  /** Shows paths in the text as files; asked once the text is complete. */
  files?: { find: FileFinder; open: (file: PathInText) => void; menu: (path: string, position?: { x: number; y: number }) => void };
  onImagePress?: (event: { image: TextViewImage }) => void;
  /** Draws every image of the text in place of the default. */
  renderImage?: (image: TextViewImage) => JSX.Element;
  /** Opens the address of a web page where a right click on it asks for. */
  openIn?: (url: string, where: "sidebar" | "browser") => void;
  /** Links that open a menu of their own on a right click. */
  ownLinks?: { is: OwnLinkTest; /** Draws it in place of the underlined text; `null` leaves that. */ chip?: (url: string, label: string, type: { bodySize: number; bodyLineHeight: number }) => JSX.Element | null; menu: (url: string, position?: { x: number; y: number }) => void };
  /** Draws a picture that stands alone in the text, in place of the default. */
  picture?: (image: { src: string; alt?: string }) => JSX.Element;
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
  /** Draws a block of code in place of the default; `null` leaves it. */
  codeBlock?: (block: TextViewCodeBlock) => JSX.Element | null;
}

/** Recursively enables soft line wrapping on fenced code blocks (`MarkdownCodeBlock` owns syntax highlighting). */
function enhanceCodeBlocks(blocks: TextViewBlock[]): TextViewBlock[] {
  let changed = false;
  const next = blocks.map((block) => {
    if (block.type === "codeBlock") {
      if (block.wrap) return block;
      changed = true;
      return { ...block, wrap: true };
    }
    if (block.type === "blockquote" || block.type === "details") {
      const children = enhanceCodeBlocks(block.children);
      if (children === block.children) return block;
      changed = true;
      return { ...block, children };
    }
    if (block.type === "list") {
      let itemsChanged = false;
      const items = block.items.map((item) => {
        const children = enhanceCodeBlocks(item.children);
        if (children === item.children) return item;
        itemsChanged = true;
        return { ...item, children };
      });
      if (!itemsChanged) return block;
      changed = true;
      return { ...block, items };
    }
    return block;
  });
  return changed ? next : blocks;
}

/** Pure helper combining user stream-fade preference with system reduced-motion setting. */
export function isStreamFadeActive(prefEnabled: boolean, systemReducedMotion: boolean): boolean {
  return prefEnabled && !systemReducedMotion;
}

export function MarkdownRenderer(props: MarkdownRendererProps) {
  const tokens = () => activeTheme().tokens;
  const streaming = () => Boolean(props.isStreaming);
  const receiver = PictureReceiver();
  const fadeActive = computed(() => streaming() && isStreamFadeActive(streamFadeEnabled(), reduceMotion()));

  // Detect trailing unclosed code fence on raw content (before repair closes it) so streaming
  // Parse into a TextViewDocument with `wrap: true` on fenced code blocks so long lines wrap cleanly like Electron `whitespace-pre-wrap`.
  // While it streams, only what may still change is read again: everything else keeps its blocks (`streamingDocument.ts`).
  const grown = createStreamingDocument((text) => {
    const { blocks } = TextView.parse(text, { streaming: true, math: true, alerts: true }, MARKDOWN_EXTENSIONS);
    return promoteInlineCodeBlocks(enhanceCodeBlocks(blocks)).map((spaced) => {
      const block = spacedBlock(spaced);
      return { block, shown: withTools([block], Boolean(props.picture))[0]! };
    });
  }, (tail) => (fadeActive() ? repairStreamingMarkdown(tail) : tail));
  // Footnotes and the like are numbered over the whole text.
  const streamed = computed(() => (streaming() && !refersBack(props.content) ? grown(props.content) : null));
  const parsedDocument = computed<TextViewDocument>(() => {
    const growing = streamed();
    if (growing) {
      const shown = new Map(growing.blocks.map((one) => [one.block, one.shown]));
      return { blocks: withGaps([...shown.keys()], (block) => shown.get(block)!) };
    }
    const doc = TextView.parse(
      fadeActive() ? repairStreamingMarkdown(props.content) : props.content,
      { streaming: streaming(), math: true, alerts: true },
      MARKDOWN_EXTENSIONS,
    );
    return {
      ...doc,
      blocks: withTools(
        applyCssMarginCollapse(promoteInlineCodeBlocks(enhanceCodeBlocks(doc.blocks), streaming() ? undefined : props.files?.find, streaming() ? undefined : props.ownLinks?.is)),
        Boolean(props.picture),
      ),
    };
  });

  // Mermaid blocks stay in quiet source placeholder mode until their closing fence arrives.
  const unterminatedFenceBody = computed(() =>
    streaming() ? findUnterminatedFenceBody(streamed()?.tail ?? props.content) : null,
  );

  const textViewStyles = computed<TextViewStyles>((): TextViewStyles => {
    const baseText = themeColor("msg-assistant-text", tokens().textPrimary);
    const extraColors = activeTheme().colors as Record<string, string | undefined>;
    const optColor = (key: string): string => extraColors[key] || baseText;
    const codeBg = themeColor("msg-code-block-bg", tokens().surfaceCard);
    const codeBorder = themeColor("msg-code-block-border", tokens().borderDefault);
    const inlineCodeBg = themeColor("msg-md-inline-code-bg", tokens().surfaceElevated);
    const quoteBorder = themeColor("msg-blockquote-border", tokens().borderDefault);
    const quoteText = themeColor("msg-blockquote-text", tokens().textSecondary);
    const hrBorder = themeColor("msg-hr-border", tokens().borderSubtle);
    const tableBorder = themeColor("msg-table-border", tokens().borderSubtle);
    const tableHeaderBg = themeColor("msg-table-header-bg", tokens().surfaceElevated);

    const typo = computeChatTypographyScale(Boolean(props.railCompact));
    return {
      // Upstream chatChrome.ts CHAT_BODY_CLASS = 'text-15 font-normal leading-[1.6]' (14px/22px in .chat-rail-compact).
      // CSS margin-collapse spacers (`applyCssMarginCollapse`) own all vertical inter-block gaps, so `root.gap` stays 0.
      root: {
        color: baseText,
        fontSize: typo.bodySize,
        lineHeight: typo.bodyLineHeight,
        gap: 0,
      },
      paragraph: {
        marginVertical: 0,
        color: baseText,
      },
      // Upstream MarkdownRenderer.tsx:705,713: regular `<ul/ol>` use `space-y-1` (4pt) while
      // `remark-gfm` `.contains-task-list` uses 0pt; `applyCssMarginCollapse` emits exact item gaps.
      list: {
        marginVertical: 0,
        gap: 0,
      },
      unorderedList: {
        marginVertical: 0,
      },
      orderedList: {
        marginVertical: 0,
      },
      // Upstream `chatContentDirection.css:26-28`: `.msg-markdown li { margin-inline-start: 1.5rem; }` (24pt/level).
      // NSH `TextView` ignores `listItem.paddingLeft` and reserves a built-in 21pt marker indent per level,
      // so `marginLeft: 3` aligns list content to exact 24pt (and nested levels to 48pt).
      listItem: {
        marginLeft: 3,
        marginVertical: 0,
        paddingVertical: 0,
        color: baseText,
      },
      listItemContent: {
        gap: 0,
      },
      listMarker: {
        color: baseText,
      },
      taskMarker: {
        width: 13,
        height: 13,
        borderRadius: 2.5,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
      },
      taskMarkerChecked: {
        width: 13,
        height: 13,
        borderRadius: 2.5,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
        color: themeColor("text-secondary", tokens().textSecondary),
      },
      heading1: {
        marginVertical: 0,
        fontSize: typo.h1Size,
        lineHeight: typo.h1LineHeight,
        fontWeight: WEIGHT.medium,
        color: optColor("md-h1-fg"),
      },
      heading2: {
        marginVertical: 0,
        fontSize: typo.h2Size,
        lineHeight: typo.h2LineHeight,
        fontWeight: WEIGHT.medium,
        color: optColor("md-h2-fg"),
      },
      heading3: {
        marginVertical: 0,
        fontSize: typo.h3Size,
        lineHeight: typo.h3LineHeight,
        fontWeight: WEIGHT.medium,
        color: optColor("md-h3-fg"),
      },
      heading4: {
        marginVertical: 0,
        fontSize: typo.bodySize,
        lineHeight: typo.bodyLineHeight,
        fontWeight: WEIGHT.normal,
        color: optColor("md-h4-fg"),
      },
      heading5: {
        marginVertical: 0,
        fontSize: typo.bodySize,
        lineHeight: typo.bodyLineHeight,
        fontWeight: WEIGHT.normal,
        color: optColor("md-h5-fg"),
      },
      heading6: {
        marginVertical: 0,
        fontSize: typo.bodySize,
        lineHeight: typo.bodyLineHeight,
        fontWeight: WEIGHT.normal,
        color: optColor("md-h6-fg"),
      },
      strong: {
        fontWeight: "700",
        color: optColor("md-strong-fg"),
      },
      // Upstream MarkdownRenderer.tsx:361 INLINE_CODE_CLASS: text-14 (13px compact) rounded-[6px].
      // NSH TextView inline spans resolve bundled font families reliably while falling back to Inter for unbundled system fonts.
      code: {
        fontFamily: BUNDLED_JETBRAINS_MONO_FAMILY,
        fontSize: typo.inlineCodeSize,
        borderRadius: RADIUS.md,
        paddingHorizontal: 5,
        paddingVertical: SPACE["0.5"],
        backgroundColor: inlineCodeBg,
      },
      // Upstream MarkdownRenderer.tsx:590 (`p-4 pt-10`) + `highlight.js/styles/github.css` (`pre code.hljs { padding: 1em }`):
      // total top = 40 + 1em (54px / 53px compact), sides & bottom = 16 + 1em (30px / 29px compact).
      codeBlock: {
        marginVertical: 0,
        paddingHorizontal: SPACE["4"] + typo.codeBlockSize,
        paddingTop: 40 + typo.codeBlockSize,
        paddingBottom: SPACE["4"] + typo.codeBlockSize,
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: codeBorder,
        backgroundColor: codeBg,
      },
      // Upstream tokens.css:6 --app-code-font-size: 14px / 21px (13px / 20px in .chat-rail-compact),
      // with GitHub Light (#24292e) / Dark (#c9d1d9) base syntax color (`globals.css:1497`).
      codeBlockCode: {
        padding: 0,
        fontFamily: resolvedCodeFontFamily(),
        fontSize: typo.codeBlockSize,
        lineHeight: typo.codeBlockLineHeight,
        color: activeTheme().type === "dark" ? GITHUB_DARK_SYNTAX.text : GITHUB_LIGHT_SYNTAX.text,
      },
      codeBlockHeader: {
        opacity: 1,
      },
      blockquote: {
        marginVertical: 0,
        borderLeftWidth: 2,
        borderLeftColor: quoteBorder,
        paddingLeft: SPACE["4"],
        color: quoteText,
      },
      rule: {
        marginVertical: 0,
        borderTopColor: hrBorder,
      },
      highlight: {
        color: baseText,
        backgroundColor: HIGHLIGHT_COLOR,
      },
      // Upstream DESIGN.md: clickable links use body text color + persistent underline.
      link: {
        color: baseText,
        textDecorationLine: "underline",
      },
      // Upstream MarkdownRenderer.tsx:959 (`LightboxImage`): marginTop: 18, marginBottom: 18.
      image: props.imageLayout === "thumbnails"
        ? {
            marginVertical: 12,
            maxWidth: 260,
            maxHeight: 200,
          }
        : {
            marginVertical: 18,
          },
      table: props.shortTableFitContent
        ? {
            marginVertical: 0,
            alignSelf: "flex-start",
            maxWidth: "100%",
          }
        : {
            marginVertical: 0,
            width: "100%",
          },
      tableGrid: {
        borderColor: tableBorder,
      },
      tableHead: {
        backgroundColor: tableHeaderBg,
      },
      tableHeaderCell: {
        borderColor: tableBorder,
        backgroundColor: tableHeaderBg,
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2"],
        fontSize: typo.tableCellSize,
        fontWeight: WEIGHT.medium,
        color: baseText,
      },
      tableCell: {
        borderColor: tableBorder,
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2"],
        fontSize: typo.tableCellSize,
        color: baseText,
      },
    };
  });

  function renderCustomNode(node: TextViewCustomNode) {
    if (node.name === BLOCK_GAP_CUSTOM_NODE_NAME) {
      const gapHeight = Number((node.data as BlockGapData | undefined)?.height ?? 0);
      return <View copyText="" style={{ width: "100%", height: gapHeight, flexShrink: 0 }} />;
    }
    if (node.name === INLINE_CODE_CUSTOM_NODE_NAME) {
      const typo = () => computeChatTypographyScale(Boolean(props.railCompact));
      const baseText = () => themeColor("msg-assistant-text", tokens().textPrimary);
      const inlineCodeBg = () => themeColor("msg-md-inline-code-bg", tokens().surfaceElevated);
      const codeText = node.text ?? "";
      const meta = (node.data ?? { isFirst: true, isLast: true }) as InlineCodeTokenData;
      // Upstream `INLINE_CODE_CLASS`: `px-[0.4em] py-[0.2em]` (5.2x2.6 compact @13px, 5.6x2.8 normal @14px).
      // Keep vertical padding fitted inside `22.4pt / 24pt` line boxes so inline pills match Electron box height
      // (20.52px compact / 21.58px normal) without inflating multi-line list cadence.
      const px = () => (Boolean(props.railCompact) ? 5.2 : 5.6);
      const py = () => (Boolean(props.railCompact) ? 2.2 : 2.3);
      const file = meta.file;
      const box = {
        paddingLeft: meta.isFirst ? px() : 0,
        paddingRight: meta.isLast ? px() : 0,
        paddingVertical: py(),
        borderTopLeftRadius: meta.isFirst ? RADIUS.md : 0,
        borderBottomLeftRadius: meta.isFirst ? RADIUS.md : 0,
        borderTopRightRadius: meta.isLast ? RADIUS.md : 0,
        borderBottomRightRadius: meta.isLast ? RADIUS.md : 0,
        backgroundColor: inlineCodeBg(),
      };
      const text = (
        <Text
          style={{
            fontFamily: FONT_CODE,
            fontSize: typo().inlineCodeSize,
            lineHeight: typo().inlineCodeSize + 3,
            color: baseText(),
            ...(file ? { textDecorationLine: "underline" as const } : {}),
          }}
        >
          {codeText}
        </Text>
      );
      if (!file) return <View copyText={codeText} style={box}>{text}</View>;
      return (
        <View copyText={codeText}>
          <Button
            testID={meta.isFirst ? "markdown-inline-file-code" : undefined}
            accessibilityLabel={file.path}
            onPress={() => props.files?.open(file)}
            onContextMenu={(event) => props.files?.menu(file.path, event.pagePosition)}
            hoverStyle={{ opacity: 0.78 }}
            style={{ ...box, flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            <If when={meta.isFirst && !file.directory}>
              <Icon name={classifyFileTypeIcon(file.path)} size={14} color={baseText()} />
            </If>
            {text}
          </Button>
        </View>
      );
    }
    if (node.name === OWN_LINK_CUSTOM_NODE_NAME) {
      const typo = () => computeChatTypographyScale(Boolean(props.railCompact));
      const { url, label } = node.data as InlineFileLinkData;
      const chip = props.ownLinks?.chip?.(url, label, typo());
      if (chip) return chip;
      return (
        <View copyText={label}>
          <Button
            testID="markdown-own-link"
            role="link"
            onPress={() => pressLink({ url, modifiers: NO_KEYS })}
            onContextMenu={(event) => props.ownLinks?.menu(url, event.pagePosition)}
            hoverStyle={{ opacity: 0.78 }}
          >
            <Text style={{ fontSize: typo().bodySize, lineHeight: typo().bodyLineHeight, color: themeColor("msg-assistant-text", tokens().textPrimary), textDecorationLine: "underline" }}>{label}</Text>
          </Button>
        </View>
      );
    }
    if (node.name === FILE_LINK_CUSTOM_NODE_NAME) {
      const typo = () => computeChatTypographyScale(Boolean(props.railCompact));
      const baseText = () => themeColor("msg-assistant-text", tokens().textPrimary);
      const meta = (node.data ?? { url: node.text ?? "", label: node.text ?? "" }) as InlineFileLinkData;
      return (
        <View copyText={meta.label}>
          <Button
            testID="markdown-inline-file-link"
            onPress={() => {
              if (props.onLinkPress) {
                props.onLinkPress({
                  url: meta.url,
                  modifiers: NO_KEYS,
                });
              }
            }}
            onContextMenu={(event) => props.files?.menu(meta.url, event.pagePosition)}
            hoverStyle={{ opacity: 0.78 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 2,
            }}
          >
            <Icon name={classifyFileTypeIcon(meta.url)} size={14} color={baseText()} />
            <Text
              style={{
                fontSize: typo().bodySize,
                lineHeight: typo().bodyLineHeight,
                color: baseText(),
                textDecorationLine: "underline",
              }}
            >
              {meta.label}
            </Text>
          </Button>
        </View>
      );
    }
    if (node.name === TABLE_NODE) {
      const table = node.data as TextViewTable;
      return (
        <TableBlock table={table} fitContent={props.shortTableFitContent} send={receiver()}>
          {plainText({ blocks: [{ type: "table", ...table }] }, props.shortTableFitContent)}
        </TableBlock>
      );
    }
    if (node.name === MATH_NODE) {
      const tex = node.text ?? "";
      return <MathBlock tex={tex} send={receiver()}>{plainText({ blocks: [{ type: "math", tex }] })}</MathBlock>;
    }
    if (node.name === PICTURE_NODE) {
      return <View style={{ paddingVertical: 18 }}>{props.picture?.(node.data as { src: string; alt?: string })}</View>;
    }
    if (node.name === "diff") {
      return <MarkdownDiffBlock raw={node.text ?? ""} streaming={streaming()} railCompact={props.railCompact} flush />;
    }
    if (node.name === "mermaid") {
      return (
        <MarkdownMermaidBlock
          raw={node.text ?? ""}
          streaming={streaming()}
          unterminatedSource={unterminatedFenceBody()}
        />
      );
    }
    return <View />;
  }

  function pressLink(event: TextViewLinkPressEvent): void {
    const { shift, control, platform } = event.modifiers;
    if (props.openIn && (shift || control || platform) && /^https?:/i.test(event.url)) return props.openIn(event.url, "browser");
    if (props.onLinkPress) {
      props.onLinkPress(event);
      return;
    }
    const href = event.url?.trim() ?? "";
    if (/^https?:\/\//i.test(href)) {
      void openUrl(href).catch((err) => reportSilentError("MarkdownRenderer.openUrl", err));
    }
  }
  /**
   * A text view shows items of ours outside links too, unless it was made without any: they come after. One without a link to a web page
   * is spared being made again for them.
   */
  function linkMenu(document: () => TextViewDocument) {
    let hasLink = false;
    const made = computed(() => {
      if (hasLink) return true;
      if (props.openIn && hasWebLink(document().blocks)) hasLink = true;
      return hasLink;
    });
    return () => [
      ...(made()
        ? [
            { id: "sidebar", label: tr("chat.markdownRenderer.openInSidebarBrowser") },
            { id: "browser", label: tr("chat.markdownRenderer.openInDefaultBrowser") },
          ]
        : [{ id: "openLink", label: tr("chat.markdownRenderer.openLink") }]),
      { id: "copyLink", label: tr("chat.markdownRenderer.copyLink") },
    ];
  }
  function linkMenuChosen({ id, url }: TextViewContextMenuSelectEvent): void {
    if (id === "copyLink") showToast({ title: tr("chat.markdownRenderer.linkCopied"), tone: "success" });
    if (!url || (id !== "sidebar" && id !== "browser")) return;
    // The menu is the same for every link of the text.
    if (/^https?:/i.test(url)) props.openIn?.(url, id);
    else pressLink({ url, modifiers: NO_KEYS });
  }

  /** One block inside a frame of ours: as it looks in the text around it. */
  const plainText = (document: TextViewDocument, fitContent = false): JSX.Element => {
    const menu = linkMenu(() => document);
    return (
      <TextView
        document={document}
        styles={textViewStyles()}
        renderCustom={renderCustomNode}
        selectable={props.selectable ?? true}
        tableScrollbar
        links="report"
        contextMenu={menu()}
        onContextMenuSelect={linkMenuChosen}
        onLinkPress={pressLink}
        onImagePress={props.onImagePress}
        renderImage={props.renderImage}
        style={fitContent ? { maxWidth: "100%", minWidth: 0 } : { width: "100%", minWidth: 0 }}
      />
    );
  };

  const menu = linkMenu(parsedDocument);
  return (
    <TextView
      testID={props.testID}
      document={parsedDocument()}
      styles={textViewStyles()}
      renderCustom={renderCustomNode}
      renderCodeBlock={(block) => {
        const own = props.codeBlock?.(block);
        if (own) return own;
        const blocks = parsedDocument().blocks;
        const last = blocks.length > 0 ? blocks[blocks.length - 1] : null;
        const isLastBlock =
          last !== null &&
          last.type === "codeBlock" &&
          last.code === block.code &&
          last.language === block.language;
        return (
          <MarkdownCodeBlock
            code={block.code}
            language={block.language}
            railCompact={props.railCompact}
            selectable={props.selectable ?? true}
            isLastBlock={isLastBlock}
            isStreamingOpen={streaming() && isLastBlock && unterminatedFenceBody() !== null}
          />
        );
      }}
      selectable={props.selectable ?? true}
      codeBlockScrollbar={false}
      streamingCaret={
        fadeActive() ? (
          <View
            testID="markdown-streaming-caret"
            style={{
              width: 6,
              height: 14,
              borderRadius: RADIUS.sm,
              backgroundColor: themeColor("msg-tool-text", tokens().textSecondary),
              marginLeft: SPACE["1"],
            }}
          />
        ) : undefined
      }
      links="report"
      contextMenu={menu()}
      onContextMenuSelect={linkMenuChosen}
      onLinkPress={pressLink}
      onImagePress={props.onImagePress}
      renderImage={props.renderImage}
      onSelectionChange={props.onSelectionChange}
      style={{ width: "100%", minWidth: 0 }}
    />
  );
}
