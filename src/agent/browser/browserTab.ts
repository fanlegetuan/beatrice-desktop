/**
 * [INPUT]:  One page of the agents' browser.
 * [OUTPUT]: `BrowserTab`: goes to addresses, asks the page script, moves the pointer, presses keys, takes pictures, and
 *           remembers what the page logged and requested.
 * [POS]:    `src/agent/browser/`. A dialog of the page holds everything up: whoever waits then is told of it.
 */
import type { Cdp } from "./cdp";
import { base64ToBytes } from "../../utils/base64";
import { readKeys } from "./keys";
import { PAGE_SCRIPT, onPage, type PageCall } from "./pageScript";
import { sleep } from "../../utils/wait";
import { reportSilentError } from "../../utils/diagnostics";

const KEPT = 200;
const LOAD_MS = 20_000;

export interface PageDialog {
  type: string;
  message: string;
  defaultPrompt: string;
}
export interface PageRequest {
  id: string;
  session: string;
  method: string;
  url: string;
  type: string;
  status?: number;
  mimeType?: string;
  failed?: string;
  finished?: boolean;
}
export interface Target {
  ref?: string;
  selector?: string;
  query?: Record<string, unknown>;
}
interface Place {
  x: number;
  y: number;
  box: { x: number; y: number; width: number; height: number };
  covered: string | null;
  disabled: boolean;
}

export class PageProblem extends Error {}
export class DialogOpened extends Error {
  constructor(readonly dialog: PageDialog) {
    super("a dialog is open");
  }
}

/** Runs in the page: the element with the mark, which is taken off. A label stands for its field. */
const takeMarked = `(mark) => {
  const find = (root) => {
    for (const element of root.querySelectorAll("*")) {
      if (element.hasAttribute(mark)) return element;
      const inner = element.shadowRoot && find(element.shadowRoot);
      if (inner) return inner;
    }
    return null;
  };
  const element = find(document);
  element?.removeAttribute(mark);
  if (!element || element.matches("input[type=file]")) return element;
  const label = element.closest("label");
  const field = label?.control ?? element.querySelector("input[type=file]");
  return field?.matches("input[type=file]") ? field : element;
}`;
/** Runs in the page: how many fields for files fit, or the one asked for. */
const fileFields = `(css, index) => {
  const found = [];
  const look = (root) => {
    for (const element of root.querySelectorAll(css)) {
      const field = element.matches("input[type=file]") ? element : element.querySelector("input[type=file]");
      if (field && !found.includes(field)) found.push(field);
    }
    for (const element of root.querySelectorAll("*")) if (element.shadowRoot) look(element.shadowRoot);
  };
  try {
    look(document);
  } catch {
    return { invalid: "not a valid selector: " + css };
  }
  return index === undefined ? { count: found.length } : found[index];
}`;
const FILE_FIELD = `function () {
  if (!(this instanceof HTMLInputElement) || this.type !== "file") return { problem: "this is not a field for files; it is often hidden behind the button: use query {css: 'input[type=file]'}" };
  if (!this.isConnected) return { problem: "the field is gone; take a new snapshot" };
  if (this.disabled) return { problem: "the field is disabled" };
  return { multiple: this.multiple };
}`;


export class BrowserTab {
  url = "";
  title = "";
  label = "";
  dialog: PageDialog | null = null;
  readonly console: Array<{ level: string; text: string; at: number }> = [];
  readonly requests: PageRequest[] = [];
  private session = "";
  private attaching: Promise<string> | null = null;
  /** Frames of other sites run on their own; the page script is asked in each. */
  private frames = new Map<string, string>();
  private nextFrame = 1;
  private worlds = new Map<string, number>();
  private loading = false;
  private onDialog = new Set<(dialog: PageDialog) => void>();
  private unlisten: (() => void) | null = null;

  constructor(
    private readonly cdp: Cdp,
    readonly id: string,
    readonly targetId: string,
    readonly openerId?: string,
  ) {}

  /** Unsubscribes CDP listeners and clears transient tab state when a tab closes or browser stops. */
  dispose(): void {
    this.unlisten?.();
    this.unlisten = null;
    this.session = "";
    this.attaching = null;
    this.frames.clear();
    this.worlds.clear();
    this.onDialog.clear();
  }

  private attach(): Promise<string> {
    if (this.session) return Promise.resolve(this.session);
    this.attaching ??= (async () => {
      const { sessionId } = await this.cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: this.targetId, flatten: true });
      this.unlisten?.();
      this.unlisten = this.cdp.on((method, params, session) => this.hear(method, params, session));
      this.session = sessionId;
      await this.prepare(sessionId);
      return sessionId;
    })().catch((err: unknown) => {
      this.dispose();
      throw err;
    });
    return this.attaching;
  }

  private async prepare(session: string): Promise<void> {
    await Promise.all([
      this.cdp.send("Page.enable", {}, session),
      this.cdp.send("Runtime.enable", {}, session),
      this.cdp.send("Network.enable", { maxTotalBufferSize: 20_000_000, maxResourceBufferSize: 5_000_000 }, session),
      this.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session),
      // A page behind another one is otherwise told that nobody looks at it, and may stop.
      this.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, session).catch((err) =>
        reportSilentError("browser.focusEmulation", err),
      ),
    ]);
  }

  private hear(method: string, params: Record<string, unknown>, session: string | undefined): void {
    const own = session === this.session;
    const frame = [...this.frames].find(([, id]) => id === session)?.[0];
    if (!session || (!own && !frame)) return;
    if (method === "Target.attachedToTarget") {
      const [id, info] = [String(params.sessionId), params.targetInfo as { type: string }];
      if (info.type !== "iframe") return;
      this.frames.set(`f${this.nextFrame++}`, id);
      void this.prepare(id).catch((err) => reportSilentError("browser.prepareFrame", err));
    } else if (method === "Target.detachedFromTarget") {
      for (const [name, id] of this.frames) if (id === params.sessionId) this.frames.delete(name);
      this.worlds.delete(String(params.sessionId));
    } else if (method === "Page.javascriptDialogOpening") {
      if (params.type === "beforeunload") {
        // It asks whether to leave; that was the point of whatever led to it.
        void this.cdp
          .send("Page.handleJavaScriptDialog", { accept: true }, session)
          .catch((err) => reportSilentError("browser.handleBeforeUnload", err));
        return;
      }
      this.dialog = { type: String(params.type), message: String(params.message ?? "").slice(0, 2_000), defaultPrompt: String(params.defaultPrompt ?? "") };
      for (const tell of [...this.onDialog]) tell(this.dialog);
    } else if (method === "Page.javascriptDialogClosed") {
      this.dialog = null;
    } else if (method === "Page.frameStartedLoading" && own) {
      if (params.frameId === this.targetId) this.loading = true;
    } else if (method === "Page.frameStoppedLoading" && own) {
      if (params.frameId === this.targetId) this.loading = false;
    } else if (method === "Runtime.executionContextsCleared") {
      this.worlds.delete(session);
    } else if (method === "Runtime.consoleAPICalled") {
      const args = (params.args as Array<{ value?: unknown; description?: string }>) ?? [];
      this.log(String(params.type), args.map((arg) => (arg.value === undefined ? (arg.description ?? "") : typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value))).join(" "));
    } else if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails as { text?: string; exception?: { description?: string } };
      this.log("error", details.exception?.description ?? details.text ?? "error");
    } else if (method === "Network.requestWillBeSent") {
      const request = params.request as { url: string; method: string };
      if (request.url.startsWith("data:")) return;
      this.requests.push({ id: String(params.requestId), session, method: request.method, url: request.url, type: String(params.type ?? "") });
      if (this.requests.length > KEPT) this.requests.shift();
    } else if (method.startsWith("Network.")) {
      const request = this.requests.findLast((entry) => entry.id === params.requestId);
      if (!request) return;
      if (method === "Network.responseReceived") {
        const response = params.response as { status: number; mimeType: string };
        [request.status, request.mimeType] = [response.status, response.mimeType];
      } else if (method === "Network.loadingFinished") request.finished = true;
      else if (method === "Network.loadingFailed") request.failed = String(params.errorText ?? "failed");
    }
  }

  private log(level: string, text: string): void {
    this.console.push({ level: level === "warning" ? "warn" : level, text: text.slice(0, 2_000), at: Date.now() });
    if (this.console.length > KEPT) this.console.shift();
  }

  async send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    return this.cdp.send<T>(method, params, await this.attach(), timeoutMs);
  }

  /** Ends early when a dialog opens: the page does nothing more before it is answered. */
  async unlessDialog<T>(work: Promise<T>): Promise<T> {
    if (this.dialog) {
      work.catch(() => {
        // Suppress unhandled rejection on abandoned CDP call preempted by open dialog.
      });
      throw new DialogOpened(this.dialog);
    }
    let tell: (dialog: PageDialog) => void = () => {};
    const opened = new Promise<never>((_, reject) => {
      tell = (dialog) => reject(new DialogOpened(dialog));
      this.onDialog.add(tell);
    });
    try {
      return await Promise.race([work, opened]);
    } finally {
      this.onDialog.delete(tell);
      work.catch(() => {
        // Suppress late rejection when dialog race settled before work finished.
      });
    }
  }

  private sessionOf(ref: string | undefined): { session: string; prefix: string } {
    const prefix = /^(f\d+)e/.exec(ref ?? "")?.[1] ?? "";
    const session = prefix ? this.frames.get(prefix) : this.session;
    if (!session) throw new PageProblem("the frame of this element is gone; take a new snapshot");
    return { session, prefix };
  }

  /** Where the page script lives: beside the page's own scripts, made again after every navigation. */
  private async world(session: string): Promise<number> {
    const known = this.worlds.get(session);
    if (known !== undefined) return known;
    const { frameTree } = await this.cdp.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree", {}, session);
    const { executionContextId } = await this.cdp.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "beatrice", grantUniveralAccess: false }, session);
    await this.cdp.send("Runtime.evaluate", { expression: PAGE_SCRIPT, contextId: executionContextId }, session);
    this.worlds.set(session, executionContextId);
    return executionContextId;
  }

  private async evaluate<T>(session: string, expression: string, inPage: boolean, timeoutMs = 15_000): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const answer = await this.unlessDialog(
          this.cdp.send<{ result: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } } }>(
            "Runtime.evaluate",
            { expression, returnByValue: true, awaitPromise: true, userGesture: true, ...(inPage ? {} : { contextId: await this.world(session) }) },
            session,
            timeoutMs,
          ),
        );
        if (answer.exceptionDetails) {
          const { exception, text } = answer.exceptionDetails;
          throw new PageProblem(exception?.description ?? (exception?.value === undefined ? (text ?? "script failed") : String(exception.value)));
        }
        return answer.result.value as T;
      } catch (err) {
        // The page went somewhere else in the meantime; the script has to come along.
        const gone = err instanceof Error && /context|navigated|Inspected target/i.test(err.message) && !(err instanceof PageProblem);
        if (!gone || attempt > 2) throw err;
        this.worlds.delete(session);
        await sleep(150);
      }
    }
  }

  async ask<T>(call: PageCall, args: unknown[], session?: string): Promise<T> {
    const answer = await this.evaluate<T & { problem?: string }>(session ?? (await this.attach()), onPage(call, ...args), false);
    if (answer?.problem) throw new PageProblem(answer.problem);
    return answer;
  }

  /** In the page itself, with everything its own scripts have. */
  async run(fn: string, target: Target | null, timeoutMs?: number): Promise<unknown> {
    await this.attach();
    const body = /^\s*(async\s+)?(function\b|\(|[\w$]+\s*=>)/.test(fn) ? `(${fn})` : `(() => (${fn}))`;
    if (!target) return this.evaluate(this.session, `${body}()`, true, timeoutMs);
    const { session, prefix } = this.sessionOf(target.ref);
    // The two worlds share the document but no values: a mark on the element leads from one to the other.
    const mark = `b${Date.now().toString(36)}`;
    const place = prefix ? { ...target, ref: target.ref!.slice(prefix.length) } : target;
    await this.ask("mark", [place, mark], session);
    return this.evaluate(session, `${body}((() => { const find = (root) => { for (const element of root.querySelectorAll("*")) { if (element.hasAttribute("data-${mark}")) { element.removeAttribute("data-${mark}"); return element; } const inner = element.shadowRoot && find(element.shadowRoot); if (inner) return inner; } return null; }; return find(document); })())`, true, timeoutMs);
  }

  async outline(options: Record<string, unknown>): Promise<{ url: string; title: string; text: string; refs: number; truncated: boolean }> {
    const main = await this.ask<{ url: string; title: string; text: string; refs: number; truncated: boolean }>("outline", [options]);
    const max = Number(options.maxChars ?? 20_000);
    if (options.selector) return main;
    for (const [prefix, session] of this.frames) {
      const room = max - main.text.length;
      if (room < 100) break;
      const inner = await this.ask<typeof main>("outline", [{ ...options, prefix, maxChars: room }], session).catch((err) => {
        reportSilentError("browser.outlineFrame", err);
        return null;
      });
      if (!inner?.text) continue;
      main.text += `\n- iframe ${JSON.stringify(inner.url)}:\n${inner.text.replace(/^/gm, "  ")}`;
      main.refs += inner.refs;
      main.truncated ||= inner.truncated;
    }
    return main;
  }

  private async place(target: Target): Promise<Place & { session: string }> {
    await this.attach();
    const { session, prefix } = this.sessionOf(target.ref);
    const own = prefix ? { ...target, ref: target.ref!.slice(prefix.length) } : target;
    const place = await this.ask<Place>("locate", [own], session);
    return { ...place, session };
  }

  private mouse(session: string, type: string, x: number, y: number, more: Record<string, unknown> = {}): Promise<unknown> {
    return this.unlessDialog(this.cdp.send("Input.dispatchMouseEvent", { type, x, y, ...more }, session));
  }

  async click(target: Target | { x: number; y: number }, options: { button?: string; count?: number; modifiers?: number } = {}): Promise<void> {
    const place = "x" in target ? { ...target, session: await this.attach(), covered: null, disabled: false } : await this.place(target);
    if (place.disabled) throw new PageProblem("the element is disabled");
    if (place.covered) throw new PageProblem(`something else lies over the element and would take the click: ${place.covered}`);
    const { x, y, session } = place;
    const press = { button: options.button ?? "left", modifiers: options.modifiers ?? 0 };
    await this.mouse(session, "mouseMoved", x, y, { modifiers: press.modifiers });
    for (let count = 1; count <= (options.count ?? 1); count += 1) {
      await this.mouse(session, "mousePressed", x, y, { ...press, clickCount: count });
      await this.mouse(session, "mouseReleased", x, y, { ...press, clickCount: count });
    }
  }

  async hover(target: Target): Promise<void> {
    const { x, y, session } = await this.place(target);
    await this.mouse(session, "mouseMoved", x, y);
  }

  async drag(from: Target, to: Target): Promise<void> {
    const start = await this.place(from);
    await this.mouse(start.session, "mouseMoved", start.x, start.y);
    await this.mouse(start.session, "mousePressed", start.x, start.y, { button: "left", clickCount: 1 });
    // Bringing the end into view may have moved the start: only now is its place asked for.
    const end = await this.place(to);
    for (let step = 1; step <= 8; step += 1) {
      await this.mouse(start.session, "mouseMoved", start.x + ((end.x - start.x) * step) / 8, start.y + ((end.y - start.y) * step) / 8, { button: "left", buttons: 1 });
    }
    await this.mouse(start.session, "mouseReleased", end.x, end.y, { button: "left", clickCount: 1 });
  }

  async press(combo: string): Promise<void> {
    const key = readKeys(combo);
    if (!key) throw new PageProblem(`not a key: ${combo}`);
    const session = await this.attach();
    const { text, ...rest } = key;
    await this.unlessDialog(this.cdp.send("Input.dispatchKeyEvent", { type: text === undefined ? "rawKeyDown" : "keyDown", ...rest, ...(text === undefined ? {} : { text, unmodifiedText: text }) }, session));
    await this.unlessDialog(this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...rest }, session));
  }

  /** In place of what the field holds. */
  async type(target: Target, text: string): Promise<void> {
    await this.attach();
    const { session, prefix } = this.sessionOf(target.ref);
    const own = prefix ? { ...target, ref: target.ref!.slice(prefix.length) } : target;
    const field = await this.ask<{ direct?: string; empty?: boolean }>("prepareTyping", [own, true], session);
    if (field.direct) {
      await this.ask("setValue", [{ ref: field.direct }, text], session);
      return;
    }
    if (text) await this.unlessDialog(this.cdp.send("Input.insertText", { text }, session));
    else if (!field.empty) await this.press("Delete");
  }

  async choose(target: Target, values: readonly string[]): Promise<{ chosen: string[] }> {
    await this.attach();
    const { session, prefix } = this.sessionOf(target.ref);
    return this.ask("choose", [prefix ? { ...target, ref: target.ref!.slice(prefix.length) } : target, values], session);
  }

  /** Waits until the page has stopped loading, but not for ever: some never do. */
  async settle(timeoutMs = LOAD_MS): Promise<void> {
    await sleep(100);
    for (const until = Date.now() + timeoutMs; this.loading && !this.dialog && Date.now() < until; ) await sleep(100);
  }

  async navigate(url: string, timeoutMs = LOAD_MS): Promise<void> {
    await this.attach();
    this.loading = true;
    const answer = await this.unlessDialog(this.send<{ errorText?: string; loaderId?: string }>("Page.navigate", { url }, timeoutMs));
    if (answer.errorText) {
      this.loading = false;
      throw new PageProblem(`the page could not be opened: ${answer.errorText}`);
    }
    // Without a loader it only went to another place on the same page.
    if (!answer.loaderId) this.loading = false;
    await this.settle(timeoutMs);
  }

  async history(step: -1 | 1): Promise<void> {
    const { currentIndex, entries } = await this.send<{ currentIndex: number; entries: Array<{ id: number }> }>("Page.getNavigationHistory");
    const entry = entries[currentIndex + step];
    if (!entry) throw new PageProblem(step < 0 ? "there is no earlier page" : "there is no later page");
    await this.send("Page.navigateToHistoryEntry", { entryId: entry.id });
    await this.settle();
  }

  async reload(): Promise<void> {
    this.loading = true;
    await this.send("Page.reload");
    await this.settle();
  }

  async answerDialog(accept: boolean, promptText?: string): Promise<PageDialog> {
    const dialog = this.dialog;
    if (!dialog) throw new PageProblem("no dialog is open");
    await this.send("Page.handleJavaScriptDialog", { accept, ...(promptText === undefined ? {} : { promptText }) });
    this.dialog = null;
    return dialog;
  }

  async screenshot(options: { fullPage?: boolean; target?: Target; png?: boolean }): Promise<{ data: string; mimeType: string }> {
    const shot = async (quality: number): Promise<string> => {
      let clip: Record<string, number> | undefined;
      if (options.target) {
        const { box } = await this.place(options.target);
        const view = await this.send<{ cssVisualViewport: { pageX: number; pageY: number } }>("Page.getLayoutMetrics");
        clip = { x: box.x + view.cssVisualViewport.pageX, y: box.y + view.cssVisualViewport.pageY, width: box.width, height: box.height, scale: 1 };
      } else if (options.fullPage) {
        const { cssContentSize } = await this.send<{ cssContentSize: { width: number; height: number } }>("Page.getLayoutMetrics");
        clip = { x: 0, y: 0, width: cssContentSize.width, height: Math.min(cssContentSize.height, 8_000), scale: 1 };
      }
      const format = options.png ? { format: "png" } : { format: "jpeg", quality };
      return (await this.unlessDialog(this.send<{ data: string }>("Page.captureScreenshot", { ...format, ...(clip ? { clip, captureBeyondViewport: true } : {}) }))).data;
    };
    let data = await shot(80);
    // A model takes no larger picture.
    if (data.length > 4_500_000 && !options.png) data = await shot(40);
    if (data.length > 4_500_000) throw new PageProblem("the picture is too large; take one of a part of the page");
    return { data, mimeType: options.png ? "image/png" : "image/jpeg" };
  }

  /**
   * Gives the files, already on this computer, to a field for files. Such fields are mostly hidden behind a button, so
   * they are also found when nobody sees them: by `css`, or without any target when the page has only one.
   */
  async upload(target: Target | null, files: readonly string[]): Promise<void> {
    await this.attach();
    const { session, prefix } = this.sessionOf(target?.ref);
    const css = target ? (target.query?.css as string | undefined) : "input[type=file]";
    let expression: string;
    if (css) {
      const index = target?.query?.index as number | undefined;
      const { count, invalid } = await this.evaluate<{ count?: number; invalid?: string }>(session, `(${fileFields})(${JSON.stringify(css)})`, true);
      if (invalid) throw new PageProblem(invalid);
      if (!count) throw new PageProblem(target ? `no field for files fits ${css}` : "the page has no field for files (yet); it may appear after a click");
      if (count > 1 && index === undefined) throw new PageProblem(`${count} fields for files fit; say which with query {css, index}, from 0`);
      expression = `(${fileFields})(${JSON.stringify(css)}, ${index ?? 0})`;
    } else {
      const mark = `u${Date.now().toString(36)}`;
      await this.ask("mark", [prefix ? { ...target, ref: target!.ref!.slice(prefix.length) } : target, mark], session);
      expression = `(${takeMarked})(${JSON.stringify(`data-${mark}`)})`;
    }
    const { result } = await this.unlessDialog(this.cdp.send<{ result: { objectId?: string } }>("Runtime.evaluate", { expression }, session));
    if (!result.objectId) throw new PageProblem("the element is gone; take a new snapshot");
    try {
      const { result: ready } = await this.cdp.send<{ result: { value: { problem?: string; multiple?: boolean } } }>("Runtime.callFunctionOn", { objectId: result.objectId, functionDeclaration: FILE_FIELD, returnByValue: true }, session);
      if (ready.value.problem) throw new PageProblem(ready.value.problem);
      if (files.length > 1 && !ready.value.multiple) throw new PageProblem("this field takes one file only");
      await this.unlessDialog(this.cdp.send("DOM.setFileInputFiles", { files, objectId: result.objectId }, session));
    } finally {
      void this.cdp.send("Runtime.releaseObject", { objectId: result.objectId }, session).catch(() => {
        // Best-effort remote object handle cleanup; execution context may already be gone.
      });
    }
  }

  async pdf(options: { landscape?: boolean } = {}): Promise<Uint8Array> {
    const { data } = await this.unlessDialog(this.send<{ data: string }>("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, landscape: options.landscape === true }, 60_000));
    return base64ToBytes(data);
  }

  async body(request: PageRequest): Promise<string> {
    const { body, base64Encoded } = await this.cdp.send<{ body: string; base64Encoded: boolean }>("Network.getResponseBody", { requestId: request.id }, request.session);
    return base64Encoded ? `(${request.mimeType ?? "binary"}, ${Math.round((body.length * 3) / 4)} bytes)` : body;
  }
}
