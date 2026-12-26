/**
 * [INPUT]:  A fenced block of HTML in the text of an issue or a comment.
 * [OUTPUT]: `HtmlBlock`: the page itself, as high as it is, with its source, a reload, a large view and a copy in the bar above.
 * [POS]:    `src/features/team/`, for `TeamMarkdown.tsx`; the messages of Solo show the code. Upstream: `comments/HtmlBlock.tsx`,
 *           `issues/preview.tsx`.
 */
import { Clipboard, Scroll, Text, View, WebView, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { useCopied } from "../../components/chat/BlockTools";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { TeamDialogShell } from "./TeamDialogShell";
import { HTML_MAX_HEIGHT, HTML_MIN_HEIGHT, htmlPage, pageHeight } from "./htmlBlockModel";

const t = () => activeTheme().tokens;
const line = () => themeColor("msg-code-block-border", t().borderDefault);
const fill = () => themeColor("msg-code-block-bg", t().surfaceCard);
const chip = () => themeColor("surface-chip", t().surfaceChip);
const faint = () => themeColor("text-secondary", t().textSecondary);

function BarButton(props: { testID: string; icon: IconName; label: string; disabled?: boolean; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label)}
      disabled={props.disabled}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", t().surfaceHover) }}
      style={{ width: 24, height: 24, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.md, opacity: props.disabled ? 0.4 : 1 }}
    >
      <Icon name={props.icon} size={14} color={faint()} />
    </Button>
  );
}

/** The page by itself: it can open no other page and keeps nothing. */
function HtmlFrame(props: { html: string; load: number; scrolls: boolean; onHeight?: (height: number) => void }): JSX.Element {
  /** The load that failed; the next one is tried. */
  const failed = signal(-1);
  let shown = false;
  return (
    <If
      when={failed() === props.load ? null : htmlPage(props.html, props.load)}
      else={
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE["4"] }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", t().textTertiary) }}>{tr("teamIssues.htmlBlock.failed")}</Text>
        </View>
      }
    >
      {(page) => (
        <WebView
          testID="team-html-block-page"
          incognito
          allowNavigation={[]}
          scrollable={props.scrolls}
          html={page().html}
          baseUrl={page().baseUrl}
          onLoad={() => (shown = true)}
          // A link the page may not follow is reported here too.
          onError={({ message, code }) => {
            if (shown && code !== "ERR_NSH_WEBVIEW_TERMINATED") return;
            reportSilentError("team.htmlBlock", message);
            failed.set(props.load);
          }}
          onMessage={({ data }) => {
            const height = pageHeight(data);
            if (height !== null) props.onHeight?.(height);
          }}
          style={{ flex: 1 }}
        />
      )}
    </If>
  );
}

export function HtmlBlock(props: { html: string; title: string | null }): JSX.Element {
  const source = signal(false);
  const large = signal(false);
  const height = signal(0);
  const loads = signal(0);
  const largeLoads = signal(0);
  const { copied, done } = useCopied();
  const name = () => props.title ?? "HTML";

  function copy(): void {
    void Clipboard.writeText(props.html).then(
      (result) => (result === "failed" ? showToast({ title: tr("chat.media.copyFailed"), tone: "error" }) : done()),
      (err) => {
        reportSilentError("team.htmlBlock.copy", err);
        showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
      },
    );
  }

  const tab = (label: string, asSource: boolean): JSX.Element => (
    <Button
      testID={asSource ? "team-html-block-source" : "team-html-block-preview"}
      role="tab"
      onPress={() => source.set(asSource)}
      style={{ height: 22, paddingHorizontal: SPACE["2"], justifyContent: "center", borderRadius: RADIUS.sm, backgroundColor: source() === asSource ? themeColor("surface-elevated", t().surfaceElevated) : "transparent" }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", t().textPrimary) }}>{label}</Text>
    </Button>
  );

  return (
    <View testID="team-html-block" copyText={props.html} style={{ width: "100%", overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: line() }}>
      <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingLeft: SPACE["3"], paddingRight: 6, borderBottomWidth: 1, borderBottomColor: line(), backgroundColor: fill() }}>
        <Icon name="app-window" size={14} color={themeColor("text-tertiary", t().textTertiary)} />
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: props.title ? themeColor("text-primary", t().textPrimary) : faint(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
        <If when={props.title}>
          <View style={{ flexShrink: 0, paddingHorizontal: 6, borderRadius: RADIUS.sm, backgroundColor: chip() }}>
            <Text style={{ fontSize: FONT["11"], color: faint() }}>HTML</Text>
          </View>
        </If>
        <View style={{ flex: 1 }} />
        <View role="tablist" accessibilityLabel={tr("teamIssues.htmlBlock.view")} style={{ flexShrink: 0, flexDirection: "row", gap: 2, padding: 2, borderRadius: RADIUS.md, backgroundColor: chip() }}>
          {tab(tr("teamIssues.htmlBlock.preview"), false)}
          {tab(tr("teamIssues.htmlBlock.source"), true)}
        </View>
        <BarButton testID="team-html-block-reload" icon="rotate-cw" label={tr("teamIssues.htmlBlock.reload")} disabled={source()} onPress={() => loads.update((n) => n + 1)} />
        <BarButton testID="team-html-block-large" icon="maximize-2" label={tr("teamIssues.htmlBlock.fullscreen")} onPress={() => large.set(true)} />
        <BarButton testID="team-html-block-copy" icon={copied() ? "check" : "copy"} label={tr(copied() ? "teamIssues.htmlBlock.copied" : "teamIssues.htmlBlock.copy")} onPress={copy} />
      </View>
      {/* It stays while the source is read: coming back does not run it again. */}
      <View style={{ display: source() ? "none" : "flex", height: Math.min(HTML_MAX_HEIGHT, Math.max(HTML_MIN_HEIGHT, height())) }}>
        <HtmlFrame html={props.html} load={loads()} scrolls={height() > HTML_MAX_HEIGHT} onHeight={(next) => height.set(next)} />
      </View>
      <If when={source()}>
        <Scroll style={{ maxHeight: HTML_MAX_HEIGHT, backgroundColor: fill() }}>
          <View selectable style={{ padding: SPACE["3"] }}>
            <Text style={{ fontFamily: resolvedCodeFontFamily(), fontSize: FONT.sm, lineHeight: 21, color: themeColor("msg-assistant-text", t().textPrimary) }}>{props.html}</Text>
          </View>
        </Scroll>
      </If>
      <If when={large()}>
        <TeamDialogShell testID="team-html-block-dialog" escapeId="team-html-block" onClose={() => large.set(false)} cardStyle={() => ({ width: 1100, maxWidth: "100%", height: "85%", overflow: "hidden" })}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingLeft: SPACE["5"], paddingRight: SPACE["3"], paddingVertical: SPACE["2"], borderBottomWidth: 1, borderBottomColor: themeColor("border-default", t().borderDefault) }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("msg-assistant-text", t().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
            <BarButton testID="team-html-block-large-reload" icon="rotate-cw" label={tr("teamIssues.htmlBlock.reload")} onPress={() => largeLoads.update((n) => n + 1)} />
            <BarButton testID="team-html-block-large-close" icon="x" label={tr("teamIssues.action.close")} onPress={() => large.set(false)} />
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <HtmlFrame html={props.html} load={largeLoads()} scrolls />
          </View>
        </TeamDialogShell>
      </If>
    </View>
  );
}
