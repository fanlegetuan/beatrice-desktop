/**
 * MarkdownMermaidBlock — renders fenced ```mermaid blocks via pure-Rust `Mermaid.renderDataUri`
 * with deterministic auto-repair retry, streaming unterminated-fence placeholder guard,
 * diagram/source toggle, copy (a picture with its source; the source alone while there is no diagram), drawing on it
 * for the message being written, and MermaidLightbox zoom. A right click copies the picture.
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/MarkdownMermaidBlock.tsx
 *   - client/packages/maker-shared/src/mermaidAutofix.ts
 */
import { Clipboard, Image, Scroll, Text, View, computed, signal } from "nsh";
import { Button } from "nsh/base";
import { Mermaid } from "beatrice-native";
import { tr } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { openMermaidLightbox } from "../../state/lightboxStore";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { ActionContextMenu, beatriceTooltip, showToast } from "../ui";
import { useCopied } from "./BlockTools";
import { annotate } from "./MarkdownBlocks";
import { PictureReceiver, copyPicture, drawPicture } from "./pictureFile";
import { repairMermaidSource } from "./mermaidAutofixModel";
import { messageOf } from "../../utils/errors";

/** Around the diagram in a picture of it. */
export const DIAGRAM_MARGIN = 16;

export interface MarkdownMermaidBlockProps {
  raw: string;
  streaming?: boolean;
  unterminatedSource?: string | null;
}

interface MermaidRenderOutcome {
  uri: string | null;
  width: number;
  height: number;
  error: string | null;
  waitingClose: boolean;
}

function parseSvgIntrinsicSize(svg: string): { width: number; height: number } {
  const vb = /viewBox=["'][\s]*[\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  let w = vb ? Number.parseFloat(vb[1]) : 0;
  let h = vb ? Number.parseFloat(vb[2]) : 0;
  if (!(w > 0 && h > 0)) {
    const wm = /\bwidth=["']([\d.]+)/i.exec(svg);
    const hm = /\bheight=["']([\d.]+)/i.exec(svg);
    w = wm ? Number.parseFloat(wm[1]) : 320;
    h = hm ? Number.parseFloat(hm[1]) : 96;
  }
  const maxW = 720;
  const maxH = 360;
  const scale = Math.min(1, maxW / Math.max(1, w), maxH / Math.max(1, h));
  return {
    width: Math.max(80, Math.round(w * scale)),
    height: Math.max(40, Math.round(h * scale)),
  };
}

function adaptMermaidSvg(svg: string): string {
  // Always make the outer canvas background transparent so diagrams sit naturally inside msg-code-block-bg.
  let out = svg
    .replace(/(<rect\b[^>]*class="background"[^>]*\bfill=")(?:[^"]+)(")/gi, "$1none$2")
    .replace(/(<rect\b[^>]*\bwidth="100%"[^>]*\bfill=")(?:#ffffff|#fff|white|#333333|#333)(")/gi, "$1none$2")
    .replace(/background-color:\s*(?:#ffffff|#fff|white|#333333|#333)\s*;?/gi, "background-color:transparent;")
    .replace(/background:\s*(?:#ffffff|#fff|white|#333333|#333)\s*;?/gi, "background:transparent;");

  // Strip any opaque canvas rect immediately after <svg ...>.
  out = out.replace(
    /(<svg\b[^>]*>\s*(?:<style>[\s\S]*?<\/style>\s*)?(?:<defs>[\s\S]*?<\/defs>\s*)?<rect\b[^>]*\bfill=")(?:#ffffff|#fff|white|#333333|#333)(")/i,
    "$1none$2",
  );
  return out;
}

function renderMermaidSafe(
  raw: string,
  streaming: boolean,
  unterminatedSource: string | null,
  isDark: boolean,
): MermaidRenderOutcome {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { uri: null, width: 320, height: 96, error: null, waitingClose: false };
  }
  if (streaming && unterminatedSource != null && trimmed === unterminatedSource.trim()) {
    return { uri: null, width: 320, height: 96, error: null, waitingClose: true };
  }
  const renderToUri = (source: string): { uri: string; width: number; height: number } => {
    const svg = Mermaid.renderSvgThemed(source, isDark);
    const themed = adaptMermaidSvg(svg);
    const dims = parseSvgIntrinsicSize(themed);
    return {
      uri: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themed)}`,
      width: dims.width,
      height: dims.height,
    };
  };
  try {
    const res = renderToUri(trimmed);
    return { ...res, error: null, waitingClose: false };
  } catch (err) {
    const repaired = repairMermaidSource(trimmed);
    if (repaired !== trimmed) {
      try {
        const res = renderToUri(repaired);
        return { ...res, error: null, waitingClose: false };
      } catch {
        // fall through to original error
      }
    }
    const msg = messageOf(err);
    return { uri: null, width: 320, height: 96, error: msg, waitingClose: false };
  }
}

export function MarkdownMermaidBlock(props: MarkdownMermaidBlockProps) {
  const tokens = () => activeTheme().tokens;
  const showSource = signal(false);
  const { copied, done } = useCopied();
  const receiver = PictureReceiver();

  const outcome = computed(() =>
    renderMermaidSafe(
      props.raw,
      Boolean(props.streaming),
      props.unterminatedSource ?? null,
      activeTheme().type === "dark",
    ),
  );

  const showSourceView = () => showSource() || (outcome().uri === null && outcome().error !== null);

  const borderColor = () => themeColor("msg-code-block-border", tokens().borderDefault);
  const bgColor = () => themeColor("msg-code-block-bg", tokens().surfaceCard);
  const toolFg = () => themeColor("msg-tool-text", tokens().textSecondary);
  const hoverBg = () => themeColor("cmd-palette-item-hover", tokens().surfaceHover);
  const primaryFg = () => themeColor("msg-assistant-text", tokens().textPrimary);
  const errorFg = () => themeColor("msg-blockquote-text", tokens().textTertiary);

  const picture = (uri: string) => drawPicture(uri, { background: bgColor(), margin: DIAGRAM_MARGIN });

  async function handleCopy(): Promise<void> {
    const uri = outcome().uri;
    try {
      if (uri) await copyPicture(await picture(uri), props.raw);
      else if ((await Clipboard.writeText(props.raw)) === "failed") throw new Error("Clipboard refused");
      done();
    } catch (err) {
      reportSilentError("components.chat.MarkdownMermaidBlock", err);
      showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
    }
  }

  function openAnnotate(): void {
    const uri = outcome().uri;
    const send = receiver();
    if (uri && send) annotate(picture(uri), tr("solo.mermaidTitle"), send);
  }

  function openLightbox(): void {
    const uri = outcome().uri;
    if (!uri) return;
    openMermaidLightbox(uri, props.raw, tr("solo.mermaidTitle"), receiver());
  }

  const iconBtnStyle = () => ({
    width: SPACE["7"],
    height: SPACE["7"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: borderColor(),
    backgroundColor: bgColor(),
    alignItems: "center" as const,
    justifyContent: "center" as const,
  });

  const cardHovered = signal(false);

  return (
    <View
      testID="mermaid-diagram-card"
      onMouseEnter={() => cardHovered.set(true)}
      onMouseLeave={() => cardHovered.set(false)}
      style={{
        width: "100%",
        marginVertical: 0,
        position: "relative",
      }}
    >
      <If
        when={showSourceView()}
        else={
          <If
            when={outcome().uri}
            else={
              <View
                testID="mermaid-placeholder-source"
                style={{
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: borderColor(),
                  backgroundColor: bgColor(),
                  padding: SPACE["4"],
                  paddingTop: SPACE["10"],
                  opacity: 0.6,
                }}
              >
                <Scroll horizontal style={{ width: "100%" }}>
                  <Text
                    style={{
                      fontFamily: resolvedCodeFontFamily(),
                      fontSize: FONT.sm,
                      lineHeight: 21,
                      color: primaryFg(),
                    }}
                  >
                    {props.raw}
                  </Text>
                </Scroll>
              </View>
            }
          >
            {(uri) => (
              <ActionContextMenu testID="mermaid-diagram-menu" actions={() => [{ id: "copy", icon: "copy", label: tr("chat.media.copyImage"), onSelect: () => void handleCopy() }]} style={{ width: "100%" }}>
                <Button
                  testID="mermaid-diagram-surface"
                  onPress={openLightbox}
                  tooltip={beatriceTooltip(tr("chat.mermaid.clickToZoom"))}
                  style={{
                    width: "100%",
                    borderRadius: RADIUS.xl,
                    borderWidth: 1,
                    borderColor: borderColor(),
                    backgroundColor: bgColor(),
                    padding: SPACE["4"],
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Image
                    src={uri()}
                    style={{
                      width: outcome().width,
                      height: outcome().height,
                      maxWidth: "100%",
                      objectFit: "contain",
                    }}
                  />
                </Button>
              </ActionContextMenu>
            )}
          </If>
        }
      >
        <View
          testID="mermaid-source-view"
          style={{
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: borderColor(),
            backgroundColor: bgColor(),
            padding: SPACE["4"],
            paddingTop: SPACE["10"],
          }}
        >
          <Scroll horizontal style={{ width: "100%" }}>
            <Text
              style={{
                fontFamily: resolvedCodeFontFamily(),
                fontSize: FONT.sm,
                lineHeight: 21,
                color: primaryFg(),
              }}
            >
              {props.raw}
            </Text>
          </Scroll>
        </View>
      </If>

      <If when={outcome().error !== null && outcome().uri === null}>
        <View
          testID="mermaid-render-error"
          style={{
            marginTop: SPACE["1"],
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["1"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: errorFg() }}>
            {tr("chat.mermaid.renderFailed")}
          </Text>
        </View>
      </If>

      {/* Top-right floating toolbar matching upstream right-2 top-2 opacity-0 group-hover:opacity-100 */}
      <View
        copyText=""
        style={{
          position: "absolute",
          right: SPACE["2"],
          top: SPACE["2"],
          flexDirection: "row",
          gap: SPACE["1"],
          opacity: cardHovered() || showSourceView() ? 1 : 0,
        }}
      >
        <If when={outcome().uri !== null && !showSourceView()}>
          <Button
            testID="mermaid-open-lightbox-btn"
            onPress={openLightbox}
            tooltip={beatriceTooltip(tr("chat.mermaid.zoom"))}
            hoverStyle={{ backgroundColor: hoverBg() }}
            style={iconBtnStyle()}
          >
            <Icon name="expand" size={14} color={toolFg()} />
          </Button>
        </If>

        <If when={outcome().uri !== null && !showSourceView() && receiver() !== null}>
          <Button
            testID="mermaid-annotate-btn"
            onPress={openAnnotate}
            tooltip={beatriceTooltip(tr("chat.mermaid.annotate"))}
            hoverStyle={{ backgroundColor: hoverBg() }}
            style={iconBtnStyle()}
          >
            <Icon name="pen" size={14} color={toolFg()} />
          </Button>
        </If>

        <If when={outcome().uri !== null}>
          <Button
            testID="mermaid-toggle-source-btn"
            onPress={() => showSource.set(!showSource())}
            tooltip={beatriceTooltip(
              showSourceView() ? tr("chat.mermaid.viewDiagram") : tr("chat.mermaid.viewSource"),
            )}
            hoverStyle={{ backgroundColor: hoverBg() }}
            style={iconBtnStyle()}
          >
            <Icon name={showSourceView() ? "eye" : "code-2"} size={14} color={toolFg()} />
          </Button>
        </If>

        <Button
          testID="mermaid-copy-btn"
          onPress={() => void handleCopy()}
          tooltip={beatriceTooltip(
            copied() ? tr("chat.mermaid.copied") : tr("chat.mermaid.copy"),
          )}
          hoverStyle={{ backgroundColor: hoverBg() }}
          style={iconBtnStyle()}
        >
          <Icon name={copied() ? "check" : "copy"} size={14} color={copied() ? primaryFg() : toolFg()} />
        </Button>
      </View>
    </View>
  );
}
