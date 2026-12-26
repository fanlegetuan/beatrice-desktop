/**
 * [OUTPUT]: `editorStyles`: how a text looks while it is written. The editor has no look of its own: without this a heading, bold text or a list
 *           is as plain as the rest.
 * [POS]:    `src/features/team/`, for `commentEditors.tsx`. Upstream: `RICH_EDITOR_CLASS` in `comments/richMarkdown.tsx`.
 */
import { HIGHLIGHT_COLOR } from "../../theme/blend";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { BUNDLED_JETBRAINS_MONO_FAMILY, FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";

const LINE = 24;
/** What a list stands in by: its marks are there. */
const INDENT = 24;

export function editorStyles() {
  const border = paint.border();
  const cell = { minWidth: 48, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderWidth: 1, borderColor: border };
  const heading = (fontSize: number, lineHeight: number, marginTop: number) => ({ fontSize, lineHeight, marginTop, fontWeight: WEIGHT.semibold });
  return {
    root: { fontSize: FONT["15"], lineHeight: LINE, color: paint.primary() },
    // Between the blocks; within a list they stand closer.
    content: { gap: SPACE["2"] },
    bulletMarker: { color: paint.secondary() },
    orderedMarker: { color: paint.secondary() },
    taskCheckbox: { width: 16, height: 16, marginTop: 4, marginRight: SPACE["2"], borderRadius: RADIUS.sm, borderWidth: 1, borderColor: border, backgroundColor: paint.chip() },
    taskCheckmark: { fontSize: 11, lineHeight: 14, color: paint.primary() },
    nodes: {
      "heading[level=1]": heading(20, 28, SPACE["2"]),
      "heading[level=2]": heading(18, 28, SPACE["2"]),
      "heading[level=3]": heading(16, LINE, SPACE["1"]),
      "heading[level=4]": heading(FONT["15"], LINE, SPACE["1"]),
      "heading[level=5]": heading(FONT["15"], LINE, SPACE["1"]),
      "heading[level=6]": heading(FONT["15"], LINE, SPACE["1"]),
      bulletList: { paddingLeft: INDENT, gap: SPACE["1"] },
      orderedList: { paddingLeft: INDENT, gap: SPACE["1"] },
      taskList: { gap: SPACE["1"] },
      listItem: { gap: SPACE["1"] },
      blockquote: { gap: SPACE["2"], paddingLeft: SPACE["3"], borderLeftWidth: 2, borderColor: border, color: paint.secondary() },
      codeBlock: { paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2.5"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: themeColor("msg-code-block-border", border), backgroundColor: themeColor("msg-code-block-bg", paint.chip()), fontFamily: resolvedCodeFontFamily(), fontSize: FONT["13"], lineHeight: 20 },
      horizontalRule: { height: 1, marginVertical: SPACE["2"], backgroundColor: border },
      tableCell: cell,
      tableHeader: { ...cell, backgroundColor: paint.chip(), fontWeight: WEIGHT.semibold },
    },
    marks: {
      bold: { fontWeight: WEIGHT.semibold },
      italic: { fontStyle: "italic" as const },
      strike: { textDecorationLine: "line-through" as const },
      code: { fontFamily: BUNDLED_JETBRAINS_MONO_FAMILY, fontSize: FONT["13"], backgroundColor: themeColor("msg-md-inline-code-bg", paint.chip()) },
      link: { textDecorationLine: "underline" as const },
      highlight: { backgroundColor: HIGHLIGHT_COLOR },
    },
  };
}
