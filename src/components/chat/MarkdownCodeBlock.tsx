/**
 * MarkdownCodeBlock — native fenced code block rendered via `TextView`'s `renderCodeBlock`.
 *
 * Aligns 1:1 with upstream `CodeBlockPre` (`MarkdownRenderer.tsx:554-616` + `chatChrome.ts:12-24`):
 *   - Rounded 12px surface (`msg-code-block-bg` + `msg-code-block-border`), `p-4 pt-10` + `1em` hljs padding
 *   - Persistent top-right circular bordered Copy button (`right-2 top-2 h-7 w-7 rounded-full border`)
 *     with Default / Hover / Focus-Visible / Copied (1500ms check icon) states copying verbatim source
 *   - Monospace `Consolas` syntax-highlighted text (`CodeText`) with `break-all` wrapping
 *     computed from measured container width
 */
import { Clipboard, View, cleanup, computed, signal } from "nsh";
import { Button } from "nsh/base";
import { computeChatTypographyScale } from "../../state/models/chatLayoutModel";
import { tr } from "../../i18n";
import { RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { beatriceTooltip, showToast } from "../ui";
import { CodeText } from "./CodeText";
import { computeCodeBlockMaxCols } from "./markdownCodeBlockModel";

export interface MarkdownCodeBlockProps {
  code: string;
  language?: string | null;
  railCompact?: boolean;
  selectable?: boolean;
  isLastBlock?: boolean;
  /** True while this block's closing fence has not arrived yet during active streaming. */
  isStreamingOpen?: boolean;
}

export function MarkdownCodeBlock(props: MarkdownCodeBlockProps) {
  const tokens = () => activeTheme().tokens;
  const copied = signal(false);
  const copyHovered = signal(false);
  const containerWidth = signal(0);
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;

  cleanup(() => {
    if (copiedTimer !== null) {
      clearTimeout(copiedTimer);
      copiedTimer = null;
    }
  });

  const typo = () => computeChatTypographyScale(Boolean(props.railCompact));
  const codeSize = () => typo().codeBlockSize;
  const codeLineHeight = () => typo().codeBlockLineHeight;
  const sidePad = () => SPACE["4"] + codeSize();
  const topPad = () => 40 + codeSize();
  const bottomPad = () => SPACE["4"] + codeSize();
  const normalizedCode = () => props.code.replace(/\r\n/g, "\n").replace(/\n$/, "");

  const maxCols = computed(() => {
    const w = containerWidth();
    if (w <= 0) return 0;
    // Subtract both horizontal paddings and 1.33pt border inset (matching Electron's client width).
    const inner = w - sidePad() * 2 - 1.33;
    return computeCodeBlockMaxCols(inner, codeSize());
  });

  async function handleCopy(): Promise<void> {
    const raw = props.code;
    if (!raw) return;
    try {
      const res = await Clipboard.writeText(raw);
      if (res === "failed") {
        showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
        return;
      }
      copied.set(true);
      if (copiedTimer !== null) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copied.set(false);
        copiedTimer = null;
      }, 1500);
    } catch {
      showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
    }
  }

  const copyLabel = () =>
    copied() ? tr("chat.markdownRenderer.codeCopied") : tr("chat.markdownRenderer.copyCode");

  return (
    // Upstream `CodeBlockPre`: borderless `div.group.relative` wraps both bordered `<pre>` and
    // `absolute right-2 top-2` Copy button so the button measures from the outer frame (not inside borderWidth).
    <View
      testID="markdown-code-block"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - containerWidth()) >= 0.5) {
          containerWidth.set(bounds.size.width);
        }
      }}
      style={{
        width: "100%",
        marginTop: 0,
        marginBottom: 0,
        position: "relative",
      }}
    >
      <View
        selectable={props.selectable ?? true}
        style={{
          width: "100%",
          paddingTop: topPad(),
          paddingBottom: bottomPad(),
          paddingHorizontal: sidePad(),
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("msg-code-block-border", tokens().borderDefault),
          backgroundColor: themeColor("msg-code-block-bg", tokens().surfaceCard),
        }}
      >
        <CodeText
          testID="markdown-code-block-text"
          accessibilityDescription="markdown-code-block"
          code={normalizedCode()}
          language={props.language}
          unfinished={props.isStreamingOpen}
          columns={maxCols()}
          fontSize={codeSize()}
          lineHeight={codeLineHeight()}
        />
      </View>

      <Button
        testID="markdown-code-block-copy-btn"
        accessibilityLabel={copyLabel()}
        tooltip={beatriceTooltip(copyLabel())}
        onPress={() => void handleCopy()}
        onMouseEnter={() => copyHovered.set(true)}
        onMouseLeave={() => copyHovered.set(false)}
        hoverStyle={{
          backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover),
        }}
        focusVisibleStyle={{
          borderColor: themeColor("focus-ring", tokens().accentBg),
        }}
        style={{
          position: "absolute",
          top: SPACE["2"],
          right: SPACE["2"],
          width: 28,
          height: 28,
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: themeColor("msg-code-block-border", tokens().borderDefault),
          backgroundColor: themeColor("msg-code-block-bg", tokens().surfaceCard),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon
          name={copied() ? "check" : "copy"}
          size={14}
          color={
            copyHovered()
              ? themeColor("msg-assistant-text", tokens().textPrimary)
              : themeColor("msg-tool-text", tokens().textSecondary)
          }
        />
      </Button>
    </View>
  );
}
