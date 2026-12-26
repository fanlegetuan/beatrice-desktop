/**
 * MarkdownDiffBlock — renders fenced ```diff blocks row-by-row with line-number gutter,
 * dedicated `+`/`-` symbol column, and GitHub-standard red/green semantic tokens.
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/MarkdownDiffBlock.tsx
 *   - client/apps/desktop/src/renderer/lib/agent-actions/diffStats.ts
 *
 * Intentional NSH deviation:
 *   Upstream uses `@tanstack/react-virtual` above DIFF_VIRTUALIZE_THRESHOLD (200 rows)
 *   inside a `max-h-[60vh]` vertical scroll container. Here we cap the container at 480px
 *   vertical scroll above DIFF_VIRTUALIZE_THRESHOLD while preserving the exact row skeleton,
 *   horizontal scroll, and streaming DIFF_MAX_PREVIEW_ROWS (600) preview cap.
 */
import { Scroll, Text, View, computed } from "nsh";
import { trVars } from "../../i18n";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { computeChatTypographyScale } from "../../state/models/chatLayoutModel";
import {
  DIFF_ROW_MIN_HEIGHT_PX,
  DIFF_VIRTUALIZE_THRESHOLD,
  buildMarkdownDiffView,
  type MarkdownDiffLine,
} from "./markdownDiffModel";

export interface MarkdownDiffBlockProps {
  raw: string;
  streaming?: boolean;
  railCompact?: boolean;
  /** True inside MarkdownRenderer where CSS margin-collapse spacers own vertical spacing. */
  flush?: boolean;
}

export function MarkdownDiffBlock(props: MarkdownDiffBlockProps) {
  const tokens = () => activeTheme().tokens;
  const parsed = computed(() => buildMarkdownDiffView(props.raw, Boolean(props.streaming)));
  const boundedVertical = () => parsed().lines.length > DIFF_VIRTUALIZE_THRESHOLD;

  const borderColor = () => themeColor("msg-code-block-border", tokens().borderDefault);
  const bgColor = () => themeColor("msg-code-block-bg", tokens().surfaceCard);
  const lineNumColor = () => themeColor("diff-line-num", tokens().textTertiary);
  const addBg = () => themeColor("diff-add-bg", tokens().surfaceElevated);
  const addFg = () => themeColor("diff-add-fg", tokens().success);
  const delBg = () => themeColor("diff-del-bg", tokens().surfaceElevated);
  const delFg = () => themeColor("diff-del-fg", tokens().destructive);
  const ctxFg = () => themeColor("msg-assistant-text", tokens().textPrimary);

  // Upstream minWidth `${gutterWidth + 3}ch` ≈ (digits + 3) * 7.15px at 13px Consolas.
  const gutterWidthPx = () => Math.max(28, Math.round((parsed().gutterDigits + 3) * 7.15));
  // Reserve full horizontal width of the longest line (`w-max min-w-full` contract upstream)
  // so long lines scroll horizontally without wrapping and red/green row backgrounds stay intact.
  const contentMinWidthPx = () =>
    gutterWidthPx() + SPACE["4"] + Math.max(1, parsed().maxTextLen) * 8 + SPACE["3"];

  function rowBg(type: MarkdownDiffLine["type"]): string {
    if (type === "add") return addBg();
    if (type === "del") return delBg();
    return "transparent";
  }

  function rowFg(type: MarkdownDiffLine["type"]): string {
    if (type === "add") return addFg();
    if (type === "del") return delFg();
    return ctxFg();
  }

  function rowSymbol(type: MarkdownDiffLine["type"]): string {
    if (type === "add") return "+";
    if (type === "del") return "-";
    return " ";
  }

  const typo = () => computeChatTypographyScale(Boolean(props.railCompact));
  // Upstream MarkdownDiffBlock.tsx:174 preClass: p-0, calc(--app-code-font-size - 1px) = 13px (12px in compact rail).
  const rowsBody = () => (
    <View style={{ minWidth: contentMinWidthPx(), width: "100%", paddingVertical: 0 }}>
      <Each of={parsed().lines} key={(line) => `${line.type}-${line.lineNum}`}>
        {(line) => (
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              minHeight: props.railCompact ? typo().diffCodeLineHeight : DIFF_ROW_MIN_HEIGHT_PX,
              backgroundColor: rowBg(line().type),
            }}
          >
            <View
              style={{
                width: gutterWidthPx(),
                flexShrink: 0,
                paddingHorizontal: SPACE["2"],
                alignItems: "flex-end",
              }}
            >
              <Text
                style={{
                  fontFamily: resolvedCodeFontFamily(),
                  fontSize: typo().diffCodeSize,
                  lineHeight: typo().diffCodeLineHeight,
                  color: lineNumColor(),
                }}
              >
                {String(line().lineNum)}
              </Text>
            </View>
            <View
              style={{
                width: SPACE["4"],
                flexShrink: 0,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontFamily: resolvedCodeFontFamily(),
                  fontSize: typo().diffCodeSize,
                  lineHeight: typo().diffCodeLineHeight,
                  color: rowFg(line().type),
                }}
              >
                {rowSymbol(line().type)}
              </Text>
            </View>
            <View style={{ flexGrow: 1, flexShrink: 0, paddingRight: SPACE["3"] }}>
              <Text
                style={{
                  fontFamily: resolvedCodeFontFamily(),
                  fontSize: typo().diffCodeSize,
                  lineHeight: typo().diffCodeLineHeight,
                  color: rowFg(line().type),
                  numberOfLines: 1,
                }}
              >
                {line().text || " "}
              </Text>
            </View>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <View
      testID="markdown-diff-block"
      style={{
        width: "100%",
        marginVertical: props.flush ? 0 : SPACE["1"],
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: borderColor(),
        backgroundColor: bgColor(),
        overflow: "hidden",
      }}
    >
      <If
        when={boundedVertical()}
        else={
          <Scroll horizontal style={{ width: "100%" }} contentStyle={{ flexGrow: 1 }}>
            {rowsBody()}
          </Scroll>
        }
      >
        <Scroll style={{ width: "100%", maxHeight: 480 }}>
          <Scroll horizontal style={{ width: "100%" }} contentStyle={{ flexGrow: 1 }}>
            {rowsBody()}
          </Scroll>
        </Scroll>
      </If>

      <If when={parsed().truncated}>
        <View
          testID="markdown-diff-truncated"
          style={{
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["1.5"],
            borderTopWidth: 1,
            borderTopColor: borderColor(),
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: lineNumColor() }}>
            {trVars("chat.markdownDiff.streamingTruncated", {
              shown: parsed().lines.length,
              total: parsed().totalLines,
            })}
          </Text>
        </View>
      </If>
    </View>
  );
}
