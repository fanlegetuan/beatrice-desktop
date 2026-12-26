/**
 * [INPUT]:  The HTML of a fenced block in the text of an issue or a comment, and the words behind its language.
 * [OUTPUT]: `fenceTitle`: the name it was given; `htmlPage`: a page of it that may reach nothing but scripts, styles and pictures, and that
 *           tells how high it is; `pageHeight` reads that.
 * [POS]:    `src/features/team/`, for `HtmlBlock.tsx`. Upstream: `comments/HtmlBlock.tsx`, `issues/preview.tsx`, `HTML_PREVIEW_CSP` in
 *           `main/team/ipc.ts`.
 */

export const HTML_MIN_HEIGHT = 120;
/** Higher pages scroll in their frame. */
export const HTML_MAX_HEIGHT = 480;
const MAX_BYTES = 4 * 1024 * 1024;
/** WebView2 takes no more as it is given (2 MB). Beyond, the page is answered for an address, which exists nowhere. */
const PLAIN_BYTES = 1_900_000;
const ADDRESS = "https://html-block.beatrice.invalid/";

/** `title="…"`, `title='…'` or one word. */
export function fenceTitle(meta: string | null | undefined): string | null {
  const found = /(?:^|\s)title=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(meta ?? "");
  return (found?.[1] ?? found?.[2] ?? found?.[3] ?? "").trim() || null;
}

/** Charts often take their library from a CDN, so scripts, styles and pictures may come from the network; nothing is sent anywhere. */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https:",
  "style-src 'unsafe-inline' https:",
  "img-src data: blob: https:",
  "media-src data: blob: https:",
  "font-src data: https:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const HEIGHT_KEY = "__beatriceHtmlBlock";

/** What is in the body is measured, not the document: a body of `min-height: 100vh` would grow with its frame. */
const TELL_HEIGHT = `<script>(function(){var host=window.nsh,last=-1;if(!host)return;function px(v){return parseFloat(v)||0}function measure(){var b=document.body;if(!b)return;var r=document.createRange();r.selectNodeContents(b);var rr=r.getBoundingClientRect(),bottom=(rr.width||rr.height)?rr.bottom:0;for(var i=0;i<b.children.length;i++){var k=b.children[i],s=getComputedStyle(k);if(s.display==='none'||s.position==='fixed')continue;var kr=k.getBoundingClientRect();if(kr.width||kr.height)bottom=Math.max(bottom,kr.bottom+px(s.marginBottom))}var bs=getComputedStyle(b),h=bottom?Math.ceil(bottom+(window.scrollY||0)+px(bs.paddingBottom)+px(bs.marginBottom)):0;if(h!==last){last=h;host.postMessage(JSON.stringify({${HEIGHT_KEY}:1,height:h}))}}function watch(){measure();if(typeof ResizeObserver==='function'){var o=new ResizeObserver(measure);o.observe(document.documentElement);if(document.body)o.observe(document.body)}}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watch);else watch();window.addEventListener('load',measure)})();</script>`;

/** `null` for one too large to show. Each `load` is a page of its own, so that it is shown anew. */
export function htmlPage(html: string, load: number): { html: string; baseUrl?: string } | null {
  const size = new TextEncoder().encode(html).byteLength;
  if (size > MAX_BYTES) return null;
  // The doctype stays first; the policy stands before anything the author wrote.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  const page = `${doctype}<meta http-equiv="Content-Security-Policy" content="${POLICY}">${TELL_HEIGHT}${html.slice(doctype.length)}<!-- ${load} -->`;
  return size > PLAIN_BYTES ? { html: page, baseUrl: ADDRESS } : { html: page };
}

/** `null` for whatever else the page says. */
export function pageHeight(message: string): number | null {
  try {
    const told: unknown = JSON.parse(message);
    if (typeof told !== "object" || told === null) return null;
    const { [HEIGHT_KEY]: ours, height } = told as Record<string, unknown>;
    if (ours !== 1 || typeof height !== "number" || !Number.isFinite(height)) return null;
    return Math.min(HTML_MAX_HEIGHT + 1, Math.max(0, Math.ceil(height)));
  } catch {
    // Ignore non-JSON postMessage payloads emitted by embedded HTML content.
    return null;
  }
}
