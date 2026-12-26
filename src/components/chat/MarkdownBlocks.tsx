/**
 * [INPUT]:  A document already prepared for the chat.
 * [OUTPUT]: `withTools`: its tables, formulas and lone pictures as nodes of our own; `TableBlock`, `MathBlock` draw the first two with what
 *           can be done with them: enlarge, copy (a picture and the cells or the TeX), draw on it for the message being written.
 * [POS]:    `src/components/chat/`, for `MarkdownRenderer.tsx`. Upstream: `table` and `div[data-math-block]` in `MarkdownRenderer.tsx`,
 *           `CopyAsImageBlock.tsx`. NSH shows formulas but leaves out what KaTeX's fonts do not have, Chinese among it: such a
 *           formula is shown as the picture of it.
 */
import { Image, View, computed, type JSX } from "nsh";
import type { TextViewBlock, TextViewImage, TextViewTable } from "nsh/base";
import { tr } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { openImageLightbox } from "../../state/lightboxStore";
import { openMarkdownTableModal } from "../../state/markdownTableModalStore";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { showToast } from "../ui";
import { BlockTools, useCopied } from "./BlockTools";
import { normalizeTextViewTable, tableToTsv } from "./markdownTableModel";
import { copyPicture, drawPicture, formulaUri, pngUri, type SendPicture } from "./pictureFile";

export const TABLE_NODE = "beatrice-table";
export const MATH_NODE = "beatrice-math";
export const PICTURE_NODE = "beatrice-picture";

/** A picture that stands alone, from the network or in the text itself; not one in a link, which opens the link. */
function lonePicture(block: TextViewBlock): TextViewImage | null {
  if (block.type !== "paragraph" || block.content.length !== 1) return null;
  const [only] = block.content;
  return only?.type === "image" && /^(?:https?:|data:image\/)/i.test(only.src) ? only : null;
}

export function withTools(blocks: readonly TextViewBlock[], pictures: boolean): TextViewBlock[] {
  return blocks.map((block): TextViewBlock => {
    if (block.type === "table") {
      const { type: _type, ...table } = block;
      return { type: "custom", name: TABLE_NODE, data: table };
    }
    if (block.type === "math") return { type: "custom", name: MATH_NODE, text: block.tex };
    if (block.type === "blockquote" || block.type === "details") return { ...block, children: withTools(block.children, pictures) };
    if (block.type === "list") return { ...block, items: block.items.map((item) => ({ ...item, children: withTools(item.children, pictures) })) };
    const image = pictures ? lonePicture(block) : null;
    return image ? { type: "custom", name: PICTURE_NODE, data: { src: image.src, alt: image.alt } } : block;
  });
}

/** Says that it failed. */
function failed(where: string, err: unknown): void {
  reportSilentError(where, err);
  showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
}

/** Opens a picture to be drawn on; what comes of it goes with the message being written. */
export function annotate(picture: Promise<Uint8Array>, title: string, send: SendPicture): void {
  void picture.then((png) => openImageLightbox(pngUri(png), title, undefined, 0, { send, annotate: true })).catch((err) => failed("chat.annotate", err));
}

export function TableBlock(props: { table: TextViewTable; fitContent?: boolean; send: SendPicture | null; children?: JSX.Element }): JSX.Element {
  const { copied, done } = useCopied();
  let width = 0;
  let busy = false;
  const image = () => import("./share/shareImage").then((mod) => mod.buildTableImage(props.table, width));
  async function copy(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const { headerText, rowText } = normalizeTextViewTable(props.table);
      await copyPicture(await image(), tableToTsv(headerText, rowText));
      done();
    } catch (err) {
      failed("chat.copyTable", err);
    } finally {
      busy = false;
    }
  }
  return (
    <BlockTools
      testID="markdown-table"
      fitContent={props.fitContent}
      onWidth={(next) => (width = next)}
      tools={[
        { id: "expand", icon: "maximize-2", label: tr("chat.markdownTable.expand"), onPress: () => openMarkdownTableModal(normalizeTextViewTable(props.table)) },
        { id: "copy", icon: copied() ? "check" : "copy", label: tr(copied() ? "chat.markdownRenderer.blockCopied" : "chat.markdownRenderer.copy"), onPress: () => void copy() },
        ...(props.send ? [{ id: "annotate", icon: "pen" as const, label: tr("chat.markdownRenderer.annotateImage"), onPress: () => props.send && annotate(image(), tr("chat.markdownTable.title"), props.send) }] : []),
      ]}
    >
      {props.children}
    </BlockTools>
  );
}

/** Beside a formula in its picture. */
const FORMULA_MARGIN = 12;
const FORMULA_SIZE = 18;
/** Letters KaTeX's fonts do not have. */
const FOREIGN = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

export function MathBlock(props: { tex: string; send: SendPicture | null; children?: JSX.Element }): JSX.Element {
  const { copied, done } = useCopied();
  const ink = () => themeColor("msg-assistant-text", activeTheme().tokens.textPrimary);
  const drawn = () => formulaUri(props.tex, FORMULA_SIZE, ink());
  const image = async () => drawPicture(await drawn(), { background: themeColor("background", activeTheme().tokens.surface), margin: FORMULA_MARGIN });
  const shown = computed(async () => {
    if (!FOREIGN.test(props.tex)) return null;
    try {
      const uri = await drawn();
      return { uri, ...(await Image.getSize(uri)) };
    } catch (err) {
      reportSilentError("markdown.diagramSize", err);
      return null;
    }
  });
  async function copy(): Promise<void> {
    try {
      await copyPicture(await image(), `$$\n${props.tex.trim()}\n$$`);
      done();
    } catch (err) {
      failed("chat.copyMath", err);
    }
  }
  return (
    <BlockTools
      testID="markdown-math"
      tools={[
        { id: "copy", icon: copied() ? "check" : "copy", label: tr(copied() ? "chat.markdownRenderer.blockCopied" : "chat.markdownRenderer.copy"), onPress: () => void copy() },
        ...(props.send ? [{ id: "annotate", icon: "pen" as const, label: tr("chat.markdownRenderer.annotateImage"), onPress: () => props.send && annotate(image(), tr("chat.markdownRenderer.annotateImage"), props.send) }] : []),
      ]}
    >
      <If when={shown()} else={props.children}>
        {(formula) => (
          <View style={{ width: "100%", alignItems: "center", paddingVertical: 4 }}>
            <Image src={formula().uri} style={{ width: formula().width, maxWidth: "100%", aspectRatio: formula().width / formula().height, objectFit: "contain" }} />
          </View>
        )}
      </If>
    </BlockTools>
  );
}
