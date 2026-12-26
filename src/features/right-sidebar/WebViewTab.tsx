/**
 * [INPUT]:  `webviewUrl` (also set by links in messages), the page's own navigation and the browser shortcuts.
 * [OUTPUT]: The "browser" tab: its toolbar, the page and the comments on it (`browser/PageComments.tsx`).
 * [POS]:    `src/features/right-sidebar/`. Upstream: `plugins/web-browser/{BrowserChrome,BrowserTabBody}.tsx`.
 *           A web view cannot be captured here, so there is no screenshot button. It also lies above everything the
 *           app draws: the menu is the system's, and tooltips open upwards.
 */
import { Clipboard, Text, View, WebView, effect, openUrl, signal, untracked, type InputRef, type JSX, type WebViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Icon } from "../../components/Icon";
import { ErrorNotice } from "../../components/chat/ErrorNotice";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { hasOpenModal,  webviewTitle, webviewUrl, webviewUrlDraft } from "../../state/appStore";
import { webviewShortcutAction } from "../../state/teamChatWindowStore";
import { bindWindow, windowSignal } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { IconButton, ink } from "./PanelKit";
import { PageComments, type PageCommentMode } from "./browser/PageComments";

/** Safe explicit schemes accepted in the browser omnibox (blocks `file://`, `data:`, `javascript:`, `ftp://`). */
const OMNIBOX_KNOWN_SCHEMES = ["http://", "https://"] as const;
const OMNIBOX_SEARCH_PREFIX = "https://www.google.com/search?q=";

export function sanitizeBrowserWebViewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "about:blank") return "about:blank";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return "about:blank";
}

function looksLikeOmniboxHost(s: string): boolean {
  if (s.includes(".")) {
    if (s.replace(/\./g, "") === "") return false;
    return true;
  }
  const colonIdx = s.indexOf(":");
  if (colonIdx > 0) {
    const host = s.slice(0, colonIdx);
    const rest = s.slice(colonIdx + 1);
    const port = rest.split(/[/?#]/, 1)[0] ?? "";
    if (host && /^\d{1,5}$/.test(port)) return true;
  }
  return false;
}

function looksLikeBareSingleLabel(s: string): boolean {
  if (/\s/.test(s)) return false;
  if (s.includes(".") || s.includes(":") || s.includes("/")) return false;
  return /^[a-z0-9-]+$/i.test(s);
}

/**
 * Upstream `features/right-sidebar/plugins/web-browser/lib/parseOmnibox.ts`:
 * Normalizes explicit schemes, IPv4/hosts/host:port/query URLs, optional Ctrl+Enter `.com`,
 * and falls back to Google Search; empty input resolves to `about:blank`.
 */
export function normalizeBrowserOmniboxUrl(
  raw: string,
  options: { ctrlEnter?: boolean } = {},
): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  const lower = trimmed.toLowerCase();
  if (lower === "about:blank") return "about:blank";
  for (const scheme of OMNIBOX_KNOWN_SCHEMES) {
    if (lower.startsWith(scheme)) return trimmed;
  }
  if (/^(?:file|data|javascript|vbscript|ftp):/i.test(lower)) {
    return "about:blank";
  }
  if (options.ctrlEnter && looksLikeBareSingleLabel(trimmed)) {
    return `https://www.${trimmed}.com`;
  }
  if (/\s/.test(trimmed)) {
    return `${OMNIBOX_SEARCH_PREFIX}${encodeURIComponent(trimmed)}`;
  }
  if (looksLikeOmniboxHost(trimmed)) {
    return `https://${trimmed}`;
  }
  return `${OMNIBOX_SEARCH_PREFIX}${encodeURIComponent(trimmed)}`;
}

/** Upstream `BrowserChrome.tsx:241`: true when current URL is a copyable non-blank link. */
export function isValidBrowserLink(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.length > 0 && trimmed.toLowerCase() !== "about:blank";
}

/** True when current URL can safely be handed to `openUrl` (system browser). */
export function canOpenBrowserUrlExternally(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

const samePage = (a: string, b: string): boolean => a.replace(/\/$/, "") === b.replace(/\/$/, "");

import { sidebarPageRef } from "./browser/sidebarPageRef";
export { sidebarPageRef };

export function WebViewTab(props: { commentSupported?: boolean }): JSX.Element {
  const own = bindWindow();
  let page: WebViewRef | null = null;
  let urlInput: InputRef | null = null;
  let leavingUrl = false;
  let urlAtFocus = "";
  /** Pages asked for here, for where the web view keeps no history of its own yet. */
  const visited = signal<{ urls: string[]; at: number }>({ urls: [webviewUrl()], at: 0 });
  const nativeCanGoBack = signal(false);
  const nativeCanGoForward = signal(false);
  const loading = signal(false);
  const urlFocused = signal(false);
  const failure = signal<{ crashed: boolean; message: string } | null>(null);
  /** Where the page itself went since. */
  const pageUrl = signal<string | null>(null);
  const commentMode = signal<PageCommentMode>("off");

  const requested = () => sanitizeBrowserWebViewUrl(webviewUrl());
  const url = () => pageUrl() ?? requested();
  const hasPage = () => isValidBrowserLink(url());
  const canGoBack = () => nativeCanGoBack() || visited().at > 0;
  const canGoForward = () => nativeCanGoForward() || visited().at < visited().urls.length - 1;

  effect(() => {
    const target = webviewUrl();
    untracked(() => {
      const { urls, at } = visited();
      if (urls[at] === target) return;
      visited.set({ urls: [...urls.slice(0, at + 1), target], at: at + 1 });
      arrive(target);
    });
  });

  let shortcutSeen = webviewShortcutAction()?.seq ?? 0;
  effect(() => {
    const action = webviewShortcutAction();
    if (!action || action.seq === shortcutSeen) return;
    shortcutSeen = action.seq;
    untracked(() => {
      if (action.kind === "back") step(-1);
      else if (action.kind === "forward") step(1);
      else if (action.kind === "reload") reload();
      else if (action.kind === "focus-url") urlInput?.focus();
    });
  });

  function arrive(target: string): void {
    failure.set(null);
    pageUrl.set(null);
    webviewUrlDraft.set(target);
    if (!isValidBrowserLink(target)) {
      webviewTitle.set("");
      nativeCanGoBack.set(false);
      nativeCanGoForward.set(false);
      loading.set(false);
    }
  }

  function navigateTo(typed: string, ctrlEnter = false): void {
    const target = normalizeBrowserOmniboxUrl(typed, { ctrlEnter });
    if (target === webviewUrl()) {
      // The page has moved on by itself: the web view is only asked again when told so.
      if (pageUrl() && !samePage(url(), target)) page?.load({ src: target });
      arrive(target);
    } else {
      webviewUrl.set(target);
    }
  }

  function step(by: -1 | 1): void {
    if (by < 0 ? !canGoBack() : !canGoForward()) return;
    failure.set(null);
    if (page && (by < 0 ? nativeCanGoBack() : nativeCanGoForward())) {
      if (by < 0) page.goBack();
      else page.goForward();
      return;
    }
    const { urls, at } = visited();
    const target = urls[at + by];
    if (target === undefined) return;
    visited.set({ urls, at: at + by });
    webviewUrl.set(target);
    arrive(target);
  }

  function reload(): void {
    if (!hasPage()) return;
    failure.set(null);
    page?.reload();
  }

  function followPage(nav: { url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean }): void {
    nativeCanGoBack.set(nav.canGoBack);
    nativeCanGoForward.set(nav.canGoForward);
    loading.set(nav.loading);
    const current = sanitizeBrowserWebViewUrl(nav.url ?? "");
    if (!isValidBrowserLink(current)) return;
    const title = (nav.title ?? "").trim();
    if (title) webviewTitle.set(title);
    pageUrl.set(current);
    if (!urlFocused()) webviewUrlDraft.set(current);
    const { urls, at } = visited();
    const moved = [at, at - 1, at + 1].find((index) => urls[index] !== undefined && samePage(urls[index]!, current));
    if (moved !== undefined && moved !== at) visited.set({ urls, at: moved });
  }

  function openMore(): void {
    void Menu.popup([
      {
        label: tr("rightSidebar.browser.openInSystemBrowser"),
        disabled: !canOpenBrowserUrlExternally(url()),
        onSelect: () => {
          openUrl(url()).catch(() => showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" }));
        },
      },
      {
        label: tr("rightSidebar.browser.copyLink"),
        disabled: !hasPage(),
        onSelect: () => {
          Clipboard.writeText(url()).then(
            () => showToast({ title: tr("rightSidebar.browser.linkCopied"), tone: "success" }),
            () => showToast({ title: tr("rightSidebar.browser.copyLinkFailed"), tone: "error" }),
          );
        },
      },
    ]);
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        testID="rsb-browser-chrome"
        style={{
          height: 40,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
          paddingHorizontal: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: ink.border(),
        }}
      >
        <IconButton
          testID="rsb-webview-back-btn"
          icon="arrow-left"
          iconSize={14}
          radius={RADIUS.md}
          tooltipSide="top"
          label={tr("rightSidebar.browser.goBack")}
          disabled={!canGoBack()}
          onPress={() => step(-1)}
        />
        <IconButton
          testID="rsb-webview-forward-btn"
          icon="arrow-right"
          iconSize={14}
          radius={RADIUS.md}
          tooltipSide="top"
          label={tr("rightSidebar.browser.goForward")}
          disabled={!canGoForward()}
          onPress={() => step(1)}
        />
        <IconButton
          testID="rsb-webview-reload-btn"
          icon="refresh-cw"
          iconSize={14}
          radius={RADIUS.md}
          tooltipSide="top"
          spinning={loading()}
          label={tr(loading() ? "rightSidebar.browser.stop" : "rightSidebar.browser.reload")}
          onPress={() => {
            if (!loading()) return reload();
            page?.stopLoading();
            loading.set(false);
          }}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: 28,
            marginHorizontal: SPACE["1"],
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: urlFocused() ? ink.focus() : ink.border(),
            backgroundColor: ink.elevated(),
          }}
        >
          <Icon name={url().toLowerCase().startsWith("https://") ? "lock" : "unlock"} size={11} color={ink.tertiary()} />
          <Input
            autoCorrect={false}
            testID="rsb-webview-url"
            ref={(node) => {
              urlInput = node;
            }}
            value={isValidBrowserLink(webviewUrlDraft()) ? webviewUrlDraft() : ""}
            placeholder={tr(urlFocused() ? "rightSidebar.browser.urlPlaceholder" : "rightSidebar.browser.newTab")}
            selectTextOnFocus
            submitBehavior="blurAndSubmit"
            onFocus={own(() => {
              leavingUrl = false;
              urlAtFocus = webviewUrlDraft();
              urlFocused.set(true);
            })}
            onBlur={own(() => {
              urlFocused.set(false);
              // Leaving the field goes there too, unless Escape or Enter already dealt with it.
              const typed = webviewUrlDraft();
              if (leavingUrl) return;
              if (typed === urlAtFocus) webviewUrlDraft.set(url());
              else navigateTo(typed);
            })}
            onChange={({ value }) => webviewUrlDraft.set(value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                leavingUrl = true;
                webviewUrlDraft.set(url());
                urlInput?.blur();
              } else if (event.key === "Enter" && event.modifiers.control) {
                leavingUrl = true;
                navigateTo(webviewUrlDraft(), true);
                urlInput?.blur();
              }
            }}
            onSubmit={({ text }) => {
              if (leavingUrl) return;
              leavingUrl = true;
              navigateTo(text);
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 22,
              borderWidth: 0,
              padding: 0,
              backgroundColor: "transparent",
              fontSize: FONT.xs,
              color: ink.primary(),
              placeholderColor: urlFocused() ? ink.placeholder() : ink.primary(),
              caretColor: ink.focus(),
            }}
          />
        </View>
        <If when={props.commentSupported !== false}>
          <IconButton
            testID="rsb-webview-annotate-btn"
            icon="message-square-plus"
            iconSize={14}
            radius={RADIUS.md}
            tooltipSide="top"
            label={tr("rightSidebar.browser.comment")}
            active={commentMode() !== "off"}
            disabled={!hasPage()}
            onPress={() => commentMode.set(commentMode() === "off" ? "selecting" : "off")}
          />
        </If>
        <IconButton
          testID="rsb-webview-more-btn"
          icon="more-horizontal"
          iconSize={14}
          radius={RADIUS.md}
          tooltipSide="top"
          label={tr("rightSidebar.browser.moreTools")}
          onPress={openMore}
        />
      </View>

      <If when={failure()}>
        {(failed) => (
          <View style={{ padding: SPACE["2"] }}>
            <ErrorNotice
              testID="rsb-webview-error"
              compactPadding
              message={() => (failed().crashed ? tr("rightSidebar.browser.crash.crashedTitle") : failed().message)}
              details={() => (failed().crashed ? tr("rightSidebar.browser.crash.crashedDesc") : undefined)}
              onDismiss={() => failure.set(null)}
            />
            <Button
              testID="rsb-webview-recover-btn"
              onPress={reload}
              hoverStyle={{ backgroundColor: ink.hover() }}
              style={{ alignSelf: "flex-start", marginTop: SPACE["1.5"], paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: ink.border() }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: ink.primary() }}>
                {tr("rightSidebar.browser.crash.reload")}
              </Text>
            </Button>
          </View>
        )}
      </If>

      <If
        when={!hasOpenModal()}
        else={
          // The page would lie above the dialog.
          <View testID="webview-modal-hidden-notice" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE["4"] }}>
            <Text style={{ fontSize: FONT.xs, color: ink.tertiary(), textAlign: "center" }}>{tr("rsb.webviewHiddenModal")}</Text>
          </View>
        }
      >
        <If when={isValidBrowserLink(requested())} else={<View testID="right-sidebar-webview" style={{ flex: 1, minHeight: 0 }} />}>
          <WebView
            testID="right-sidebar-webview"
            ref={(node) => {
              page = node;
              sidebarPageRef.set(node);
            }}
            src={requested()}
            onLoadStart={own((nav) => {
              commentMode.set("off");
              followPage({ ...nav, loading: true });
            })}
            onNavigationStateChange={own(followPage)}
            onLoad={own((nav) => followPage({ ...nav, loading: false }))}
            onError={({ message, code }) => {
              loading.set(false);
              commentMode.set("off");
              failure.set({ crashed: code === "ERR_NSH_WEBVIEW_TERMINATED", message });
            }}
            style={{ flex: 1, minHeight: 0 }}
          />
        </If>
      </If>

      <If when={commentMode() !== "off"}>
        <PageComments
          page={() => page}
          pageUrl={url()}
          mode={commentMode()}
          onModeChange={(mode) => commentMode.set(mode)}
        />
      </If>
    </View>
  );
}
