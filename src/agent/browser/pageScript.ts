/**
 * [INPUT]:  -
 * [OUTPUT]: `PAGE_SCRIPT`: installs `beatricePage` in a page: its outline with a name for every element that can be acted
 *           on, finding such an element again, its text, and fields out of it. `onPage` calls one of these.
 * [POS]:    `src/agent/browser/`. It runs beside the page's own scripts, which neither see nor change it, and answers with
 *           no more than was asked for: a page can be larger than what fits through the connection.
 */
export type PageCall = "outline" | "locate" | "mark" | "prepareTyping" | "setValue" | "choose" | "text" | "extract" | "waitState";

export const onPage = (call: PageCall, ...args: unknown[]): string => `beatricePage.${call}(${args.map((arg) => JSON.stringify(arg ?? null)).join(", ")})`;

export const PAGE_SCRIPT = String.raw`
globalThis.beatricePage ??= (() => {
  const known = new Map();
  const names = new WeakMap();
  let next = 1;
  const refOf = (element) => {
    let ref = names.get(element);
    if (!ref) {
      ref = "e" + next++;
      names.set(element, ref);
      known.set(ref, new WeakRef(element));
    }
    return ref;
  };
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
  const cut = (text, max) => (text.length > max ? text.slice(0, max) + "…" : text);
  const windowOf = (element) => element.ownerDocument.defaultView;

  const ROLES = { a: "link", button: "button", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", img: "img", input: "textbox", li: "listitem", main: "main", nav: "navigation", ol: "list", ul: "list", option: "option", select: "combobox", summary: "button", table: "table", td: "cell", th: "columnheader", tr: "row", textarea: "textbox", form: "form", dialog: "dialog", iframe: "iframe", header: "banner", footer: "contentinfo", aside: "complementary", article: "article", video: "video", audio: "audio", label: "label", fieldset: "group", progress: "progressbar", area: "link" };
  const INPUTS = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox", file: "file", color: "color", date: "date", time: "time", "datetime-local": "datetime", month: "month", week: "week" };
  const ACTED = new Set(["button", "checkbox", "combobox", "file", "color", "date", "time", "datetime", "month", "week", "link", "listbox", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "searchbox", "slider", "spinbutton", "switch", "tab", "textbox", "treeitem", "gridcell"]);
  const BY_CONTENT = new Set(["button", "link", "heading", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "treeitem", "cell", "gridcell", "columnheader", "rowheader", "switch", "checkbox", "radio", "label"]);
  const LOOSE = new Set(["listitem", "list", "table", "row", "rowgroup", "group", "label", "form", "article", "paragraph", "presentation", "none", "generic"]);

  const roleOf = (element) => {
    const given = clean(element.getAttribute("role")).split(" ")[0].toLowerCase();
    if (given && given !== "none" && given !== "presentation") return given;
    const tag = element.localName;
    if (tag === "a" || tag === "area") return element.hasAttribute("href") ? "link" : "";
    if (tag === "input") return element.type === "hidden" ? "" : (INPUTS[element.type] ?? "textbox");
    if (tag === "select") return element.multiple || element.size > 1 ? "listbox" : "combobox";
    if (tag === "img" && given) return "";
    return ROLES[tag] ?? "";
  };
  const visible = (element) => {
    const style = windowOf(element)?.getComputedStyle(element);
    if (!style || style.display === "none") return false;
    if (element.localName === "option") return true;
    if (style.display === "contents") return true;
    if (style.visibility === "hidden" || style.visibility === "collapse") return null;
    return true;
  };
  const contentOf = (element) => {
    if (element.shadowRoot) return [...element.shadowRoot.childNodes];
    if (element.localName === "slot") {
      const given = element.assignedNodes();
      return given.length ? given : [...element.childNodes];
    }
    if (element.localName === "iframe" || element.localName === "frame") {
      try {
        return element.contentDocument?.body ? [element.contentDocument.body] : [];
      } catch {
        // Cross-origin iframe throws SecurityError; skip inaccessible frame contents.
        return [];
      }
    }
    return [...element.childNodes];
  };
  const spoken = (element, max = 400) => {
    let text = "";
    const visit = (node) => {
      if (text.length > max) return;
      if (node.nodeType === 3) text += node.data;
      else if (node.nodeType === 1 && !["script", "style", "noscript", "template", "svg", "select", "textarea"].includes(node.localName) && node.getAttribute("aria-hidden") !== "true" && visible(node)) {
        const alt = clean(node.getAttribute("aria-label")) || (node.localName === "img" ? clean(node.alt) : "");
        if (alt) text += " " + alt + " ";
        else {
          text += " ";
          contentOf(node).forEach(visit);
          text += " ";
        }
      }
    };
    contentOf(element).forEach(visit);
    return cut(clean(text), max);
  };
  const nameOf = (element, role) => {
    const byId = clean(element.getAttribute("aria-labelledby")).split(" ").filter(Boolean).map((id) => element.getRootNode().getElementById?.(id)).filter(Boolean).map((other) => spoken(other)).join(" ");
    if (byId) return byId;
    const label = clean(element.getAttribute("aria-label"));
    if (label) return label;
    if (element.labels?.length) {
      const text = [...element.labels].map((other) => spoken(other)).filter(Boolean).join(" ");
      if (text) return text;
    }
    if (element.localName === "input" && ["button", "submit", "reset"].includes(element.type)) return clean(element.value) || element.type;
    if (["img", "area"].includes(element.localName) || element.type === "image") return clean(element.alt) || clean(element.title);
    if (BY_CONTENT.has(role)) {
      const text = spoken(element);
      if (text) return text;
      const picture = element.querySelector?.("svg title, img[alt]");
      if (picture) return clean(picture.alt ?? picture.textContent);
    }
    return clean(element.getAttribute("placeholder")) || clean(element.getAttribute("title")) || (role === "iframe" ? clean(element.name) : "");
  };
  const editable = (element) => element.isContentEditable && !element.parentElement?.isContentEditable;
  const actable = (element, role) => ACTED.has(role) || editable(element) || (element.hasAttribute("onclick") && role !== "document") || (element.tabIndex >= 0 && element.hasAttribute("tabindex") && element.localName !== "body");
  const statesOf = (element, role) => {
    const states = [];
    const aria = (name) => element.getAttribute("aria-" + name);
    if (role === "heading") states.push("level=" + (aria("level") ?? element.localName.slice(1)));
    if (element.disabled || aria("disabled") === "true") states.push("disabled");
    if ((["checkbox", "radio"].includes(element.type) && element.checked) || aria("checked") === "true") states.push("checked");
    if (element.localName === "option" ? element.selected : aria("selected") === "true") states.push("selected");
    if (aria("expanded")) states.push(aria("expanded") === "true" ? "expanded" : "collapsed");
    if (aria("pressed") === "true") states.push("pressed");
    if (element.localName === "details" && element.open) states.push("expanded");
    if (element.required || aria("required") === "true") states.push("required");
    if (element.readOnly) states.push("readonly");
    if (element.ownerDocument.activeElement === element && element !== element.ownerDocument.body) states.push("focused");
    return states.map((state) => " [" + state + "]").join("");
  };
  const valueOf = (element) => {
    if (element.localName === "select") return [...element.selectedOptions].map((option) => clean(option.label)).join(", ");
    if (element.localName === "input" && element.type === "password") return element.value ? "(filled in)" : "";
    if (element.localName === "input" && ["checkbox", "radio", "button", "submit", "reset", "file", "image", "hidden"].includes(element.type)) return "";
    if ("value" in element && ["input", "textarea", "progress"].includes(element.localName)) return clean(String(element.value));
    return clean(element.getAttribute("aria-valuetext") ?? element.getAttribute("aria-valuenow"));
  };
  const find = (selector) => {
    try {
      return { element: document.querySelector(selector) };
    } catch {
      return { problem: "not a valid CSS selector: " + selector };
    }
  };

  const outline = ({ selector, interactive, compact, depth, maxChars = 20000, urls, prefix = "" }) => {
    const lines = [];
    let [size, refs, truncated] = [0, 0, false];
    const write = (level, line) => {
      const full = (interactive ? "" : "  ".repeat(level)) + "- " + line;
      if (size + full.length + 1 > maxChars) truncated = true;
      if (truncated) return;
      size += full.length + 1;
      lines.push(full);
    };
    const visit = (node, level, said) => {
      if (truncated) return;
      if (node.nodeType === 3) {
        const text = clean(node.data);
        if (text && !interactive && !said.includes(text)) write(level, "text: " + JSON.stringify(cut(text, 1000)));
        return;
      }
      if (node.nodeType !== 1 || ["script", "style", "noscript", "template", "head", "svg"].includes(node.localName) || node.getAttribute("aria-hidden") === "true") return;
      const seen = visible(node);
      if (seen === false) return;
      const role = roleOf(node);
      const acts = seen && actable(node, role);
      const children = (nextLevel, nextSaid) => {
        if (depth != null && nextLevel > depth) return;
        // The choices of a list that is folded up belong to it, not to the page.
        for (const child of contentOf(node)) visit(child, nextLevel, nextSaid);
      };
      const shown = role && !LOOSE.has(role) ? true : acts;
      const loose = !shown && !compact && ["list", "table", "row", "listitem", "form", "group", "article"].includes(role);
      if (!seen || !(shown || loose) || (interactive && !acts)) return children(level, said);
      const name = cut(nameOf(node, role), 300);
      if (role === "option" && !node.selected && node.closest("select")?.options.length > 60) return;
      const value = cut(valueOf(node), 300);
      let ref = "";
      if (acts) {
        refs += 1;
        ref = " [ref=" + prefix + refOf(node) + "]";
      }
      const address = urls && role === "link" ? " <" + node.href + ">" : "";
      write(level, (role || (editable(node) ? "textbox" : "clickable")) + (name ? " " + JSON.stringify(name) : "") + statesOf(node, role) + ref + (value && value !== name ? ": " + JSON.stringify(value) : "") + address);
      if (editable(node)) {
        const text = spoken(node, 2000);
        if (text) write(level + 1, "text: " + JSON.stringify(text));
        return;
      }
      if (!["textarea", "input"].includes(node.localName)) children(level + 1, BY_CONTENT.has(role) ? said + "\n" + name : said);
    };
    let root = document.body ?? document.documentElement;
    if (selector) {
      const found = find(selector);
      if (!found.element) return { problem: found.problem ?? "nothing matches " + selector };
      root = found.element;
    }
    visit(root, 0, "");
    return { url: location.href, title: document.title, text: lines.join("\n"), refs, truncated };
  };

  const matches = (query) => {
    const same = (value, wanted) => (query.exact ? clean(value) === clean(wanted) : clean(value).toLowerCase().includes(clean(wanted).toLowerCase()));
    const found = [];
    const visit = (node) => {
      if (node.nodeType !== 1 || !visible(node)) return;
      const role = roleOf(node);
      const fits =
        (!query.role || role === query.role) &&
        (!query.name || same(nameOf(node, role), query.name)) &&
        (!query.label || (element => [...(element.labels ?? [])].some((label) => same(spoken(label), query.label)) || same(element.getAttribute("aria-label"), query.label))(node)) &&
        (!query.placeholder || same(node.getAttribute("placeholder"), query.placeholder)) &&
        (!query.testId || node.getAttribute("data-testid") === query.testId) &&
        (!query.css || node.matches(query.css)) &&
        (!query.text || same(spoken(node), query.text));
      const before = found.length;
      contentOf(node).forEach(visit);
      // Of nested elements with the text, the innermost is meant.
      if (fits && !(query.text && !query.role && found.length > before)) found.push(node);
    };
    visit(document.body);
    return found;
  };
  const resolve = (target) => {
    if (target.ref) {
      const element = known.get(target.ref)?.deref();
      return element?.isConnected ? { element } : { problem: "the element is no longer on the page; take a new snapshot" };
    }
    if (target.selector) {
      const found = find(target.selector);
      return found.element ? found : { problem: found.problem ?? "nothing matches " + target.selector };
    }
    let found;
    try {
      found = matches(target.query);
    } catch {
      return { problem: "not a valid CSS selector: " + target.query.css };
    }
    if (found.length === 0) return { problem: "nothing on the page fits the query" };
    if (found.length > 1 && target.query.index == null) {
      return { problem: found.length + " elements fit the query; say which with index: " + found.slice(0, 6).map((element, index) => index + " " + (roleOf(element) || element.localName) + " " + JSON.stringify(cut(nameOf(element, roleOf(element)) || spoken(element, 60), 60))).join("; ") };
    }
    const element = found[target.query.index ?? 0];
    return element ? { element } : { problem: "there are only " + found.length };
  };
  /** Frames of the same site are part of this page; their places count from their own corner. */
  const placeOf = (element) => {
    let box = element.getBoundingClientRect();
    if (element.getClientRects().length > 1) box = element.getClientRects()[0];
    let [x, y] = [box.x, box.y];
    for (let view = windowOf(element); view !== window && view.frameElement; view = view.parent) {
      const frame = view.frameElement.getBoundingClientRect();
      x += frame.x + view.frameElement.clientLeft;
      y += frame.y + view.frameElement.clientTop;
    }
    return { x, y, width: box.width, height: box.height };
  };
  const deepest = (x, y) => {
    let root = document;
    let element = null;
    for (;;) {
      const under = root.elementFromPoint(x, y);
      if (!under || under === element) return element;
      element = under;
      if (under.shadowRoot) root = under.shadowRoot;
      else if (["iframe", "frame"].includes(under.localName)) {
        let inner;
        try {
          inner = under.contentDocument;
        } catch {
          // Cross-origin iframe throws SecurityError; stop descending into it.
        }
        if (!inner) return element;
        const frame = under.getBoundingClientRect();
        [x, y] = [x - frame.x - under.clientLeft, y - frame.y - under.clientTop];
        root = inner;
      } else return element;
    }
  };
  const holds = (outer, inner) => {
    for (let node = inner; node; node = node.parentNode ?? node.host) if (node === outer) return true;
    return false;
  };
  const locate = (target) => {
    const found = resolve(target);
    if (found.problem) return found;
    const element = found.element;
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = placeOf(element);
    if (box.width === 0 || box.height === 0) return { problem: "the element has no size, so it cannot be pointed at" };
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const over = deepest(x, y);
    const label = element.labels && [...element.labels].some((other) => over && holds(other, over));
    const covered = over && !holds(element, over) && !holds(over, element) && !label ? cut((roleOf(over) || over.localName) + " " + JSON.stringify(nameOf(over, roleOf(over)) || spoken(over, 80)), 200) : null;
    return { x, y, box, covered, disabled: element.disabled === true || element.getAttribute("aria-disabled") === "true" };
  };
  const announce = (element) => {
    element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const store = (element, value) => {
    // Frameworks replace the setter of the element itself to notice changes made past them.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, value);
    announce(element);
  };
  const prepareTyping = (target, replace) => {
    const found = resolve(target);
    if (found.problem) return found;
    let element = found.element;
    if (!["input", "textarea"].includes(element.localName) && !element.isContentEditable) {
      const inner = element.localName === "label" ? element.control : element.querySelector("input:not([type=hidden]), textarea, [contenteditable=''], [contenteditable=true]");
      if (!inner) return { problem: "the element takes no text" };
      element = inner;
    }
    if (element.disabled || element.readOnly) return { problem: "the field is " + (element.disabled ? "disabled" : "read-only") };
    if (element.type === "file") return { problem: "files are chosen by the user" };
    element.scrollIntoView({ block: "center", behavior: "instant" });
    element.focus();
    if (element.localName === "input" && ["date", "time", "datetime-local", "month", "week", "color", "range"].includes(element.type)) return { direct: refOf(element) };
    if (replace) {
      if (element.select) element.select();
      else windowOf(element).getSelection().selectAllChildren(element);
    }
    return { ready: true, empty: !(element.value ?? element.textContent) };
  };
  const setValue = (target, value) => {
    const found = resolve(target);
    if (found.problem) return found;
    store(found.element, value);
    return found.element.value === value ? { value } : { problem: "the field did not take " + JSON.stringify(value) + "; it now holds " + JSON.stringify(found.element.value) };
  };
  const choose = (target, wanted) => {
    const found = resolve(target);
    if (found.problem) return found;
    const list = found.element.localName === "select" ? found.element : found.element.querySelector?.("select");
    if (!list) return { problem: "this is not a native list; click it and then the entry" };
    const picked = wanted.map((text) => [...list.options].find((option) => option.value === text) ?? [...list.options].find((option) => clean(option.label) === clean(text)));
    if (picked.includes(undefined)) return { problem: "no such entry; there are: " + cut([...list.options].map((option) => JSON.stringify(clean(option.label))).join(", "), 1500) };
    for (const option of list.options) if (list.multiple || picked.includes(option)) option.selected = picked.includes(option);
    announce(list);
    return { chosen: picked.map((option) => clean(option.label)) };
  };

  const text = ({ selector, offset = 0, maxChars = 8000 }) => {
    const state = { url: location.href, title: document.title, readyState: document.readyState };
    let root = document.body;
    if (selector) {
      const found = find(selector);
      if (found.problem) return { ...state, problem: found.problem };
      root = found.element;
    }
    const whole = (root ? (root.innerText ?? root.textContent ?? "") : "").replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { ...state, found: !!root, length: whole.length, text: whole.slice(offset, offset + maxChars) };
  };
  const extract = ({ from, multiple, fields, limit }) => {
    const bad = [];
    const one = (root, selector) => {
      try {
        return root.querySelector(selector);
      } catch {
        bad.push(selector);
        return null;
      }
    };
    let places = [document];
    if (from) {
      try {
        places = multiple ? [...document.querySelectorAll(from)] : [document.querySelector(from)].filter(Boolean);
      } catch {
        return { problem: "not a valid CSS selector: " + from };
      }
    }
    const records = places.slice(0, limit ?? 200).map((place) =>
      Object.fromEntries(
        Object.entries(fields).map(([name, field]) => {
          const { selector, attr, type = attr ? "attr" : "text" } = typeof field === "string" ? { selector: field } : field;
          const element = selector ? one(place, selector) : place;
          if (!element) return [name, null];
          if (type === "href") return [name, element.getAttribute?.("href") == null ? null : element.href];
          if (type === "attr") return [name, element.getAttribute?.(attr) ?? null];
          return [name, cut(type === "html" ? element.innerHTML : clean(element.textContent), 5000)];
        }),
      ),
    );
    return bad.length ? { problem: "not valid CSS selectors: " + [...new Set(bad)].join(", ") } : { total: places.length, records };
  };
  const waitState = ({ selector, text: wanted, textGone, url }) => {
    const words = wanted || textGone ? clean(document.body?.innerText) : "";
    if (selector) {
      const found = find(selector);
      if (found.problem) return found;
      if (!found.element || !visible(found.element)) return { done: false };
    }
    if (wanted && !words.includes(clean(wanted))) return { done: false };
    if (textGone && words.includes(clean(textGone))) return { done: false };
    if (url && !location.href.includes(url)) return { done: false };
    return { done: true };
  };
  const mark = (target, name) => {
    const found = resolve(target);
    if (found.problem) return found;
    found.element.setAttribute("data-" + name, "");
    return {};
  };
  return { outline, locate, mark, prepareTyping, setValue, choose, text, extract, waitState };
})();
`;
