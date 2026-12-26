/**
 * [INPUT]:  The page in the browser tab, and what the user picks in it.
 * [OUTPUT]: Under the page: how to pick, then the words and other styles for what was picked. A comment goes to the
 *           open task's composer.
 * [POS]:    `src/features/right-sidebar/browser/`. Upstream: `useBrowserComment.ts`, `BrowserCommentPopover.tsx`,
 *           which floats beside the pick. Here nothing can be drawn above a web page.
 */
import { Text, View, cleanup, effect, signal, untracked, type JSX, type WebViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { activeSessionId } from "../../../state/appStore";
import {
  addBrowserComment,
  browserCommentsOf,
  nextMarkerNumber,
  parseCommentTarget,
  sameStyleValue,
  type BrowserCommentStyleChange,
  type BrowserCommentTarget,
} from "../../../state/browserCommentStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { IconButton, Line, ink } from "../PanelKit";
import { CLOSE_SCRIPT, DESIGN_PROPS, KEEP_SCRIPT, pickScript, previewScript } from "./pageCommentScript";

export type PageCommentMode = "off" | "selecting" | "pending";

/** How long the user may look around before picking; the mode then ends. */
const PICK_TIMEOUT_MS = 60 * 60_000;

export function PageComments(props: {
  page: () => WebViewRef | null;
  pageUrl: string;
  mode: PageCommentMode;
  onModeChange: (mode: PageCommentMode) => void;
}): JSX.Element {
  const target = signal<BrowserCommentTarget | null>(null);
  const page = untracked(() => props.page());
  // A comment belongs to the task it was started in.
  const sessionId = untracked(activeSessionId);
  let run = 0;

  async function pick(): Promise<void> {
    const current = ++run;
    target.set(null);
    props.onModeChange("selecting");
    try {
      if (!page) throw new Error("no page");
      const kept = browserCommentsOf(sessionId).map((item) => item.markerNumber);
      const { value } = await page.evaluate(pickScript(nextMarkerNumber(sessionId), kept), { timeout: PICK_TIMEOUT_MS });
      if (current !== run) return;
      const picked = parseCommentTarget(value);
      if (!picked) return props.onModeChange("off");
      if (picked.immediate) return add(picked, "", []);
      target.set(picked);
      props.onModeChange("pending");
    } catch (err) {
      if (current !== run) return;
      props.onModeChange("off");
      const code = (err as { code?: string } | null)?.code;
      if (code !== "ERR_NSH_WEBVIEW_ABORTED" && code !== "ETIMEDOUT") {
        showToast({ title: tr("rightSidebar.browser.commentFailed"), tone: "error" });
      }
    }
  }

  function add(picked: BrowserCommentTarget, comment: string, styleChanges: BrowserCommentStyleChange[]): void {
    addBrowserComment(sessionId, { pageUrl: props.pageUrl, target: picked, comment, styleChanges });
    page?.injectJavaScript(KEEP_SCRIPT);
    showToast({ title: tr("rightSidebar.browser.commentAdded"), tone: "success" });
    void pick();
  }

  effect(() => untracked(() => void pick()));
  cleanup(() => {
    run += 1;
    page?.injectJavaScript(CLOSE_SCRIPT);
  });

  return (
    <View
      testID="rsb-webview-comment-panel"
      style={{ flexShrink: 0, borderTopWidth: 1, borderColor: ink.border(), padding: SPACE["2.5"] }}
    >
      <If
        when={target()}
        else={
          <Text style={{ fontSize: FONT["11"], color: ink.secondary(), textAlign: "center" }}>
            {tr("rightSidebar.browser.commentModeHint")}
          </Text>
        }
      >
        {(picked) => (
          <CommentEditor
            target={picked()}
            onPreview={(styles, text) => page?.injectJavaScript(previewScript(styles, text))}
            onCancel={() => void pick()}
            onSubmit={(comment, changes) => add(picked(), comment, changes)}
          />
        )}
      </If>
    </View>
  );
}

function CommentEditor(props: {
  target: BrowserCommentTarget;
  onPreview: (styles: Record<string, string>, text: string | null) => void;
  onCancel: () => void;
  onSubmit: (comment: string, changes: BrowserCommentStyleChange[]) => void;
}): JSX.Element {
  const comment = signal("");
  const showStyles = signal(false);
  const styles = signal<Record<string, string>>({});
  const newText = signal<string | null>(null);
  const design = () => props.target.design;

  const changes = (): BrowserCommentStyleChange[] => {
    const base = design();
    if (!base) return [];
    const text = newText();
    return [
      ...(base.text !== null && text !== null && text !== base.text
        ? [{ property: "text content", previousValue: base.text, value: text }]
        : []),
      ...Object.entries(styles()).flatMap(([property, raw]) => {
        const value = raw.trim();
        const previousValue = base.styles[property] ?? "";
        return value && !sameStyleValue(value, previousValue) ? [{ property, previousValue, value }] : [];
      }),
    ];
  };
  const ready = () => comment().trim().length > 0 || changes().length > 0;

  function preview(): void {
    const all = changes();
    const text = all.find((change) => change.property === "text content");
    props.onPreview(
      Object.fromEntries(all.filter((change) => change !== text).map(({ property, value }) => [property, value])),
      text?.value ?? null,
    );
  }

  const submit = () => {
    if (ready()) props.onSubmit(comment().trim(), changes());
  };
  const inputStyle = {
    flex: 1,
    minWidth: 0,
    height: 26,
    paddingHorizontal: SPACE["2"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: ink.border(),
    backgroundColor: "transparent",
    fontSize: FONT.xs,
    color: ink.primary(),
  } as const;

  return (
    <View
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onCancel();
      }}
      style={{ gap: SPACE["2"] }}
    >
      <Input
        autoCorrect={false}
        testID="rsb-webview-comment-input"
        multiline
        autoFocus
        submitBehavior="submit"
        value={comment()}
        placeholder={tr("rightSidebar.browser.commentPlaceholder")}
        onChange={({ value }) => comment.set(value)}
        onSubmit={submit}
        style={{
          height: 64,
          paddingHorizontal: SPACE["2"],
          paddingVertical: SPACE["1.5"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: ink.border(),
          backgroundColor: "transparent",
          fontSize: FONT.xs,
          lineHeight: 18,
          color: ink.primary(),
          placeholderColor: ink.placeholder(),
        }}
      />
      <If when={showStyles() ? design() : null}>
        {(base) => (
          <View
            testID="rsb-webview-styles"
            style={{ gap: SPACE["1.5"], padding: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: ink.border() }}
          >
            <If when={base().text !== null}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <View style={{ width: 104, flexShrink: 0 }}>
                  <Line text={tr("rightSidebar.browser.styleTextLabel")} size={FONT["11"]} color={ink.secondary()} />
                </View>
                <Input
                  autoCorrect={false}
                  testID="rsb-webview-style-text"
                  value={newText() ?? base().text ?? ""}
                  onChange={({ value }) => {
                    newText.set(value);
                    preview();
                  }}
                  style={inputStyle}
                />
              </View>
            </If>
            <Each of={DESIGN_PROPS} key={(property) => property}>
              {(property) => (
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                  <Text
                    style={{ width: 104, flexShrink: 0, fontFamily: FONT_CODE, fontSize: FONT["11"], color: ink.secondary() }}
                  >
                    {property()}
                  </Text>
                  <Input
                    autoCorrect={false}
                    testID={`rsb-webview-style-${property()}`}
                    value={styles()[property()] ?? base().styles[property()] ?? ""}
                    onChange={({ value }) => {
                      styles.set({ ...styles(), [property()]: value });
                      preview();
                    }}
                    style={inputStyle}
                  />
                </View>
              )}
            </Each>
            <Button
              testID="rsb-webview-style-reset"
              onPress={() => {
                styles.set({});
                newText.set(null);
                props.onPreview({}, null);
              }}
              hoverStyle={{ backgroundColor: ink.hover() }}
              style={{ alignSelf: "flex-end", paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.sm }}
            >
              <Text style={{ fontSize: FONT["11"], color: ink.tertiary() }}>{tr("rightSidebar.browser.styleReset")}</Text>
            </Button>
          </View>
        )}
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <If when={design()}>
          <IconButton
            testID="rsb-webview-styles-btn"
            icon="sliders-horizontal"
            radius={RADIUS.md}
            tooltipSide="top"
            label={tr("rightSidebar.browser.styleTweaks")}
            active={showStyles() || changes().length > 0}
            onPress={() => showStyles.set(!showStyles())}
          />
        </If>
        <View style={{ flex: 1 }} />
        <Button
          testID="rsb-webview-comment-cancel"
          onPress={props.onCancel}
          hoverStyle={{ backgroundColor: ink.hover() }}
          style={{ height: 24, justifyContent: "center", paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
        >
          <Text style={{ fontSize: FONT.xs, color: ink.secondary() }}>{tr("rightSidebar.browser.commentCancel")}</Text>
        </Button>
        <Button
          testID="rsb-webview-comment-submit"
          disabled={!ready()}
          onPress={submit}
          style={{
            height: 24,
            justifyContent: "center",
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.md,
            backgroundColor: ink.cta(),
            opacity: ready() ? 1 : 0.4,
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: ink.ctaText() }}>
            {tr("rightSidebar.browser.commentSubmit")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
