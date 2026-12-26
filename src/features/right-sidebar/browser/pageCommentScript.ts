/**
 * [INPUT]:  The number of the next marker, and those of the comments still in the composer.
 * [OUTPUT]: Scripts for the page in the browser tab: pick an element, a dragged region or selected text, try out
 *           other styles on it, keep or drop the marker.
 * [POS]:    `src/features/right-sidebar/browser/`. Upstream: `preload/browserCommentPreload.ts`. A web view has no
 *           preload with a channel of its own here, so the pick is the value of an evaluated Promise: the page
 *           itself cannot send one.
 */

/** What can be tried out on a picked element. */
export const DESIGN_PROPS = ["color", "background-color", "font-size", "font-weight", "padding", "border-radius"] as const;

const API = "__pageComment";

const SETUP = `
window.${API} = window.${API} || (() => {
  const ACCENT = "#3b82f6";
  const PROPS = ${JSON.stringify(DESIGN_PROPS)};
  let ui = null, pending = null, drag = null, hovered = null, done = null, number = 1;
  let markers = [];
  const listeners = [];
  const make = (css) => { const el = document.createElement("div"); el.style.cssText = css; return el; };
  const on = (target, type, fn) => { target.addEventListener(type, fn, true); listeners.push([target, type, fn]); };
  const clean = (raw, max) => {
    const text = String(raw == null ? "" : raw).replace(/\\s+/g, " ").trim();
    return !text ? null : text.length > max ? text.slice(0, max) + "…" : text;
  };
  const place = (el, r) => {
    el.style.left = r.x + "px"; el.style.top = r.y + "px"; el.style.width = r.width + "px"; el.style.height = r.height + "px";
  };
  const follow = () => { ui.doc.style.transform = "translate(" + -scrollX + "px," + -scrollY + "px)"; };

  function open() {
    if (ui) return;
    const frame = "position:fixed;pointer-events:none;box-sizing:border-box;display:none;border:2px solid " + ACCENT + ";border-radius:2px;background:rgba(59,130,246,.08);";
    const host = make("position:fixed;inset:0;z-index:2147483647;pointer-events:none;");
    const shadow = host.attachShadow({ mode: "closed" });
    const blocker = make("position:fixed;inset:0;pointer-events:auto;cursor:crosshair;");
    const box = make(frame), region = make(frame), doc = make("position:absolute;left:0;top:0;pointer-events:none;");
    shadow.append(blocker, box, region, doc);
    (document.documentElement || document.body).appendChild(host);
    ui = { host, blocker, box, region, doc };
    follow();
    on(window, "scroll", follow);
    on(blocker, "mousemove", move);
    on(blocker, "mousedown", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!pending && e.button === 0 && e.shiftKey) drag = { x: e.clientX, y: e.clientY };
    });
    on(blocker, "mouseup", release);
    for (const type of ["click", "contextmenu", "dblclick"]) on(blocker, type, (e) => { e.preventDefault(); e.stopPropagation(); });
    on(window, "keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      close();
    });
  }

  function elementAt(x, y) {
    for (let el of document.elementsFromPoint(x, y)) {
      if (el === ui.host) continue;
      const hit = el;
      while (el && !(el instanceof HTMLElement)) el = el.parentElement;
      return el || hit;
    }
    return null;
  }
  const rectOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

  function move(e) {
    if (pending) return;
    if (drag) {
      ui.box.style.display = "none"; ui.region.style.display = "block";
      place(ui.region, rectOf(drag, { x: e.clientX, y: e.clientY }));
      return;
    }
    hovered = elementAt(e.clientX, e.clientY);
    ui.box.style.display = hovered ? "block" : "none";
    if (hovered) place(ui.box, hovered.getBoundingClientRect());
  }

  function release(e) {
    e.preventDefault(); e.stopPropagation();
    if (pending || e.button !== 0) return;
    const at = { x: e.clientX, y: e.clientY };
    const immediate = e.metaKey || e.ctrlKey;
    if (drag) {
      const rect = rectOf(drag, at);
      drag = null;
      ui.region.style.display = "none";
      if (rect.width >= 6 && rect.height >= 6) return settle("region", at, null, { region: rect, immediate }, [rect]);
    }
    const el = elementAt(at.x, at.y);
    if (el) settle("element", at, el, { immediate }, []);
  }

  function mark(at, rects) {
    const extras = rects.map((r) => {
      const el = make("position:absolute;pointer-events:none;box-sizing:border-box;border-radius:2px;border:2px solid " + ACCENT + ";background:rgba(59,130,246,.16);");
      place(el, { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height });
      ui.doc.appendChild(el);
      return el;
    });
    const dot = make("position:absolute;pointer-events:none;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;color:#fff;text-align:center;font:600 12px/22px -apple-system,'Segoe UI',sans-serif;box-shadow:0 0 0 2px #fff,0 1px 4px rgba(0,0,0,.35);background:" + ACCENT);
    dot.textContent = String(number);
    dot.style.left = at.x + scrollX + "px"; dot.style.top = at.y + scrollY + "px";
    ui.doc.appendChild(dot);
    return { dot, extras };
  }

  function settle(kind, at, el, more, rects) {
    pending = { number, el: el instanceof HTMLElement ? el : null, before: {}, text: null, ...mark(at, rects) };
    ui.box.style.display = "none";
    ui.blocker.style.cursor = "default";
    finish({ kind, point: at, viewport: { width: innerWidth, height: innerHeight }, region: null, selectedText: null, ...describe(el), theme: theme(), ...more });
  }

  function describe(el) {
    if (!el) return { tag: null, label: null, role: null, selector: null, path: null, nearbyText: null, design: null };
    return { tag: el.tagName.toLowerCase(), label: label(el), role: role(el), selector: selector(el), path: path(el), nearbyText: nearby(el), design: design(el) };
  }
  function label(el) {
    const named = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => (id && (document.getElementById(id) || {}).textContent) || "").join(" ");
    const button = el instanceof HTMLInputElement && (el.type === "button" || el.type === "submit") ? el.value : "";
    for (const raw of [el.getAttribute("aria-label"), named, el.getAttribute("alt"), el.getAttribute("title"), el.getAttribute("placeholder"), button, el.textContent]) {
      const text = clean(raw, 80);
      if (text) return text;
    }
    return null;
  }
  function role(el) {
    const tag = el.tagName.toLowerCase();
    if (el.getAttribute("role")) return el.getAttribute("role");
    if (tag === "a") return el.hasAttribute("href") ? "link" : null;
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "input") return { button: "button", submit: "button", reset: "button", checkbox: "checkbox", radio: "radio", range: "slider" }[el.type] || "textbox";
    return { button: "button", select: "combobox", textarea: "textbox", img: "img", nav: "navigation", main: "main", header: "banner", footer: "contentinfo" }[tag] || null;
  }
  function segment(el) {
    let out = el.tagName.toLowerCase();
    for (const c of Array.from(el.classList).filter((c) => /^[a-zA-Z][\\w-]{0,40}$/.test(c) && !/\\d{4,}/.test(c)).slice(0, 2)) out += "." + CSS.escape(c);
    const same = el.parentElement ? Array.from(el.parentElement.children).filter((s) => s.tagName === el.tagName) : [];
    return same.length > 1 ? out + ":nth-of-type(" + (same.indexOf(el) + 1) + ")" : out;
  }
  function selector(el) {
    try {
      const parts = [];
      for (let cur = el, depth = 0; cur && depth < 6 && cur !== document.documentElement; cur = cur.parentElement, depth++) {
        if (cur.id && /^[A-Za-z][\\w-]*$/.test(cur.id)) { parts.unshift("#" + cur.id); break; }
        parts.unshift(segment(cur));
        if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
      }
      return parts.join(" > ") || null;
    } catch { /* Selector serialization failed on unusual node; omit selector. */ return null; }
  }
  function path(el) {
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && depth < 10; depth++) { parts.unshift(segment(cur)); cur = cur.parentElement; }
    if (cur) parts.unshift("…");
    return parts.join(" > ");
  }
  function nearby(el) {
    for (let depth = 0; el && depth < 5; depth++, el = el.parentElement) {
      const text = clean(el.innerText, 200);
      if (text) return text;
    }
    return null;
  }
  function theme() {
    const c = getComputedStyle(document.body || document.documentElement).backgroundColor.match(/[\\d.]+/g) || [];
    if (c.length >= 3 && (c.length < 4 || Number(c[3]) > 0.1)) return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 128 ? "dark" : "light";
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function design(el) {
    if (!(el instanceof HTMLElement)) return null;
    const shown = getComputedStyle(el), styles = {}, provenance = {};
    for (const p of PROPS) styles[p] = shown.getPropertyValue(p).trim();
    let left = 30000;
    const visit = (rules, href) => {
      for (const rule of Array.from(rules)) {
        if (--left < 0) return;
        if (rule.selectorText !== undefined && rule.style) {
          let hit = false;
          try { hit = el.matches(rule.selectorText); } catch { /* Unsupported or invalid CSS selector. */ }
          if (hit) for (const p of PROPS) if (rule.style.getPropertyValue(p)) provenance[p] = "selector " + rule.selectorText + (href ? ", " + href : "");
        } else if (rule.cssRules) visit(rule.cssRules, href);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) { try { visit(sheet.cssRules, sheet.href); } catch { /* Cross-origin stylesheet throws SecurityError. */ } }
    return { styles, provenance, text: el.children.length === 0 ? clean(el.textContent, 2000) : null };
  }

  function restore(one) {
    if (!one || !one.el) return;
    for (const p of Object.keys(one.before)) {
      if (one.before[p][0]) one.el.style.setProperty(p, one.before[p][0], one.before[p][1]);
      else one.el.style.removeProperty(p);
    }
    one.before = {};
    if (one.text !== null) { one.el.textContent = one.text; one.text = null; }
  }
  function remove(one) { restore(one); one.dot.remove(); one.extras.forEach((el) => el.remove()); }
  function finish(value) { const tell = done; done = null; if (tell) tell(value); }
  function cancel() { if (pending) { remove(pending); pending = null; } if (ui) ui.blocker.style.cursor = "crosshair"; }

  function close() {
    cancel();
    // Newest first: a later one may have started from what an earlier one showed.
    markers.reverse().forEach(remove); markers = [];
    listeners.splice(0).forEach(([target, type, fn]) => target.removeEventListener(type, fn, true));
    if (ui) ui.host.remove();
    ui = null; drag = null; hovered = null;
    finish(null);
  }

  return {
    pick(next, kept) {
      const selection = ui ? null : getSelection();
      finish(null);
      open(); cancel();
      number = next;
      for (const one of [...markers].reverse()) if (!kept.includes(one.number)) { remove(one); markers.splice(markers.indexOf(one), 1); }
      return new Promise((resolve) => {
        done = resolve;
        const text = selection && selection.rangeCount > 0 && !selection.isCollapsed ? clean(selection.toString(), 500) : null;
        if (!text) return;
        const range = selection.getRangeAt(0);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0).slice(0, 50);
        const last = rects[rects.length - 1];
        if (!last) return;
        const node = range.commonAncestorContainer;
        const el = node instanceof Element ? node : node.parentElement;
        settle("text", { x: last.right, y: last.bottom }, el, { selectedText: text, design: null, immediate: false }, rects);
        selection.removeAllRanges();
      });
    },
    preview(styles, text) {
      if (!pending || !pending.el) return;
      restore(pending);
      for (const p of Object.keys(styles)) {
        pending.before[p] = [pending.el.style.getPropertyValue(p), pending.el.style.getPropertyPriority(p)];
        pending.el.style.setProperty(p, styles[p], "important");
      }
      if (text !== null && pending.el.children.length === 0) { pending.text = pending.el.textContent; pending.el.textContent = text; }
    },
    keep() {
      if (!pending) return;
      pending.extras.forEach((el) => el.remove()); pending.extras = [];
      markers.push(pending); pending = null;
      ui.blocker.style.cursor = "crosshair";
    },
    close,
  };
})();
`;

/** Resolves with what was picked, or `null` once the page's own Escape ended it. */
export function pickScript(marker: number, kept: readonly number[]): string {
  return `${SETUP}\nwindow.${API}.pick(${marker}, ${JSON.stringify(kept)});`;
}

/** Shows `styles` (and other text) on the picked element; empty puts it back. */
export function previewScript(styles: Record<string, string>, text: string | null): string {
  return `window.${API}?.preview(${JSON.stringify(styles)}, ${JSON.stringify(text)});`;
}

/** The comment was added: its marker stays. */
export const KEEP_SCRIPT = `window.${API}?.keep();`;
/** Takes everything away and puts the page back as it was. */
export const CLOSE_SCRIPT = `window.${API}?.close();`;
