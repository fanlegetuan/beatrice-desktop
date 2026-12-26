/**
 * [INPUT]:  The web view of the right sidebar (`SidebarPage`, given by the app) and the port its engine listens on.
 * [OUTPUT]: `SidebarBrowser`: lets agents work in that one page, as `ExternalBrowser` does in windows of its own.
 * [POS]:    `src/agent/browser/`. Upstream: `rsb-webview-backend.ts`, which reaches the page from inside the app. NSH gives
 *           no such way, but on Windows its web views are WebView2, which can be told to listen for the DevTools protocol.
 *           All web views of the app share that engine; only the sidebar's page is ever touched here.
 */
import { LocalData } from "beatrice-native";
import type { AgentBrowserBackend } from "./agentBrowser";
import { BrowserTab, PageProblem } from "./browserTab";
import { openCdp, type Cdp } from "./cdp";
import { messageOf } from "../../utils/errors";
import { sleep } from "../../utils/wait";

const CONNECT_MS = 15_000;

/** What the app does for it. */
export interface SidebarPage {
  /** Brings the browser tab to the front, showing this address if one is given. */
  show(url?: string): void;
  /** Whether there is a page at all, and none of the app's dialogs hides it. */
  present(): boolean;
  /** Runs a script in it. */
  evaluate(script: string): Promise<unknown>;
  leave(): void;
}

export class NeedsRestartError extends Error {}

let page: SidebarPage | null = null;
export function provideSidebarPage(next: SidebarPage | null): void {
  page = next;
}


interface Target {
  targetId: string;
  type: string;
  url: string;
  title: string;
}

export class SidebarBrowser implements AgentBrowserBackend {
  readonly single = true;
  version = "";
  private cdp: Cdp | null = null;
  private tab: BrowserTab | null = null;
  private nextTab = 1;

  /** `port`: where the engine listens; `null` when it was not told to when the app started. */
  constructor(
    private readonly port: () => number | null,
    private readonly uploadProfile?: () => string,
  ) {}

  private disposeTab(): void {
    this.tab?.dispose();
    this.tab = null;
  }

  get running(): boolean {
    return this.cdp !== null && !this.cdp.closed;
  }

  async start(): Promise<void> {
    if (this.port() === null) throw new NeedsRestartError("the app has to be started again first");
    this.host().show();
  }

  private host(): SidebarPage {
    if (!page) throw new PageProblem("the sidebar is not open");
    return page;
  }

  list(): BrowserTab[] {
    return this.running && this.tab && page?.present() ? [this.tab] : [];
  }

  find(ref: string): BrowserTab | undefined {
    return this.list().find((tab) => tab.id === ref || tab.label === ref || tab.targetId === ref);
  }

  async open(url?: string): Promise<BrowserTab> {
    const port = this.port();
    if (port === null) throw new NeedsRestartError("the app has to be started again first");
    const host = this.host();
    const known = this.list()[0];
    if (known) {
      host.show();
      if (url) await known.navigate(url);
      return known;
    }
    // There is no page before it has an address.
    host.show(url ?? "https://www.bing.com/");
    for (const until = Date.now() + CONNECT_MS; !host.present(); await sleep(100)) {
      if (Date.now() >= until) throw new PageProblem("the sidebar's page did not appear; a dialog of the app may lie over it");
    }
    const cdp = await this.connect(port);
    const found = await this.recognize(cdp, host);
    const tab = new BrowserTab(cdp, `s${this.nextTab++}`, found.targetId);
    [tab.url, tab.title] = [found.url, found.title];
    this.tab?.dispose();
    this.tab = tab;
    await tab.send("Page.enable");
    await this.loaded(tab);
    return tab;
  }

  /** It began to load before anyone listened. */
  private async loaded(tab: BrowserTab): Promise<void> {
    for (const until = Date.now() + CONNECT_MS; Date.now() < until; await sleep(150)) {
      const { url, readyState } = await tab.ask<{ url: string; readyState: string }>("text", [{ maxChars: 0 }]);
      if (url !== "about:blank" && readyState === "complete") return;
    }
  }

  private async connect(port: number): Promise<Cdp> {
    if (this.running) return this.cdp!;
    let problem: unknown;
    for (const until = Date.now() + CONNECT_MS; Date.now() < until; await sleep(200)) {
      try {
        const about = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { Browser?: string; webSocketDebuggerUrl: string };
        const cdp = await openCdp(about.webSocketDebuggerUrl);
        this.version = about.Browser ?? "";
        this.cdp = cdp;
        cdp.onClose(() => {
          if (this.cdp === cdp) {
            this.cdp = null;
            this.disposeTab();
          }
        });
        cdp.on((method, params) => {
          if (method === "Target.targetDestroyed" && params.targetId === this.tab?.targetId) this.disposeTab();
          else if (method === "Target.targetInfoChanged" && this.tab) {
            const info = params.targetInfo as Target;
            if (info.targetId === this.tab.targetId) [this.tab.url, this.tab.title] = [info.url, info.title];
          }
        });
        await cdp.send("Target.setDiscoverTargets", { discover: true });
        return cdp;
      } catch (err) {
        problem = err;
      }
    }
    throw new Error(`the sidebar's browser cannot be reached: ${messageOf(problem)}`);
  }

  /** The app may show other pages (previews of files, pictures): the right one is known by a mark set from the app's side. */
  private async recognize(cdp: Cdp, host: SidebarPage): Promise<Target> {
    const mark = `beatrice${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    for (const until = Date.now() + CONNECT_MS; Date.now() < until; await sleep(250)) {
      // Another address may have come up since, without the mark.
      await host.evaluate(`window[${JSON.stringify(mark)}] = true`).catch(() => {
        // Host page may still be navigating; next poll iteration retries.
      });
      const { targetInfos } = await cdp.send<{ targetInfos: Target[] }>("Target.getTargets");
      for (const target of targetInfos.filter((info) => info.type === "page" || info.type === "webview")) {
        const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: target.targetId, flatten: true });
        const asked = await cdp
          .send<{ result: { value?: unknown } }>("Runtime.evaluate", { expression: `window[${JSON.stringify(mark)}] === true`, returnByValue: true }, sessionId, 3_000)
          .catch(() => {
            // Target may be navigating or detached while probing for the marker.
            return null;
          });
        await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {
          // Best-effort detach; target may already be gone.
        });
        if (asked?.result.value === true) return target;
      }
    }
    throw new Error("the sidebar's page was not found among the pages of the app");
  }

  async close(_tab: BrowserTab): Promise<void> {
    this.disposeTab();
    page?.leave();
  }

  async focus(_tab: BrowserTab): Promise<void> {
    this.host().show();
  }

  /** Only the connection: the engine belongs to the app. */
  async stop(): Promise<void> {
    const cdp = this.cdp;
    this.cdp = null;
    this.disposeTab();
    cdp?.close();
    const profile = this.uploadProfile?.();
    if (profile) {
      await LocalData.cleanUploads(profile).catch(() => {
        // Best-effort cleanup of staged browser upload copies on browser stop.
      });
    }
  }
}
