/**
 * [INPUT]:  Code, its language, and how many columns a line may have (without: as many as it has room for).
 * [OUTPUT]: `CodeText`: it in the colors of its language. It is plain until those are known.
 * [POS]:    `src/components/chat/`, for `MarkdownCodeBlock.tsx` and the previews of files.
 */
import { Text, computed, effect, signal, type JSX } from "nsh";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { activeTheme } from "../../theme/themeStore";
import { GITHUB_DARK_SYNTAX, GITHUB_LIGHT_SYNTAX, askCodeKinds, knownCodeKinds, paintCode, type CodeKinds } from "./codeHighlightTokens";
import { wrapHighlightedSpansBreakAll } from "./markdownCodeBlockModel";

export function CodeText(props: {
  testID?: string;
  code: string;
  language?: string | null;
  /** It is still being written: it takes its colors when it is done. */
  unfinished?: boolean;
  columns?: number;
  fontSize: number;
  lineHeight: number;
  accessibilityDescription?: string;
}): JSX.Element {
  const isDark = () => activeTheme().type === "dark";
  const color = () => (isDark() ? GITHUB_DARK_SYNTAX : GITHUB_LIGHT_SYNTAX).text;
  const answer = signal<{ code: string; language: string | null | undefined; kinds: CodeKinds } | null>(null);
  effect(() => {
    const { code, language, unfinished } = props;
    if (unfinished || knownCodeKinds(code, language)) return;
    let wanted = true;
    void askCodeKinds(code, language).then((kinds) => {
      if (wanted) answer.set({ code, language, kinds });
    });
    return () => {
      wanted = false;
    };
  });
  const spans = computed(() => {
    const { code, language, unfinished } = props;
    const last = answer();
    const kinds = unfinished ? undefined : (knownCodeKinds(code, language) ?? (last?.code === code && last.language === language ? last.kinds : undefined));
    return wrapHighlightedSpansBreakAll(paintCode(code, kinds ?? [], isDark()), props.columns ?? 0);
  });
  return (
    <Text
      testID={props.testID}
      accessibilityLabel={props.code}
      accessibilityDescription={props.accessibilityDescription}
      style={{ fontFamily: resolvedCodeFontFamily(), fontSize: props.fontSize, lineHeight: props.lineHeight, color: color() }}
    >
      <Each of={spans()} key={(_span, at) => String(at)}>
        {(span) => (
          <Text style={{ color: span().color ?? color(), backgroundColor: span().background, fontWeight: span().bold ? "700" : undefined, fontStyle: span().italic ? "italic" : undefined }}>{span().text}</Text>
        )}
      </Each>
    </Text>
  );
}
