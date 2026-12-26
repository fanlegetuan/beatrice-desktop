/**
 * [INPUT]:  Chrome, Edge or Brave on this computer.
 * [OUTPUT]: The browser agents work in: a window of its own with a profile of its own, so that nothing in the user's
 *           everyday browser is touched. `agentBrowser` finds, starts and ends it and keeps its tabs.
 * [POS]:    `src/agent/browser/`. Upstream: `browser-backend/external-chrome-backend.ts` (its default). All
 *           conversations share it, as the user signs in there once.
 */
import { platform } from "nsh";
import { HostTools, LocalData } from "beatrice-native";
import { openCdp, type Cdp } from "./cdp";
import { browserBackend, sidebarPort } from "./backendChoice";
import { BrowserTab } from "./browserTab";
import { SidebarBrowser } from "./sidebarBrowser";

const START_MS = 20_000;
/** Of its own, so that no conversation that ends takes the browser along. */
const HOLDER = "agent-browser";

const PLACES: Array<{ name: string; command: string; places: string[] }> = [
  {
    name: "Chrome",
    command: platform.os === "windows" ? "chrome" : "google-chrome",
    places: [
      "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe",
      "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe",
      "%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ],
  },
  {
    name: "Edge",
    command: platform.os === "windows" ? "msedge" : "microsoft-edge",
    places: [
      "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe",
      "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ],
  },
  {
    name: "Brave",
    command: platform.os === "windows" ? "brave" : "brave-browser",
    places: [
      "%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "%LOCALAPPDATA%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ],
  },
  { name: "Chromium", command: "chromium", places: ["/usr/bin/chromium", "/usr/bin/chromium-browser"] },
];
/** Where that browser keeps its sign-ins and its cache. */
export const AGENT_BROWSER_PROFILE = platform.os === "windows" ? "%LOCALAPPDATA%\\Beatrice\\AgentBrowser" : platform.os === "macos" ? "~/Library/Application Support/Beatrice/AgentBrowser" : "~/.local/share/beatrice/agent-browser";
const FLAGS = [
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  // A page an agent works in is often not the one in front.
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
  // Every frame of another origin runs on its own and can be asked like a page; otherwise some can be asked by nobody.
  "--site-per-process",
  "--enable-features=StrictOriginIsolation",
];

export interface FoundBrowser {
  name: string;
  path: string;
}

let extraFlags: readonly string[] = [];
let chosen: FoundBrowser | null = null;
let profile = AGENT_BROWSER_PROFILE;

export function findBrowser(): FoundBrowser | null {
  if (chosen) return chosen;
  for (const { name, command, places } of PLACES) {
    const path = HostTools.findProgram(command, places);
    if (path) return { name, path };
  }
  return null;
}

export class NoBrowserError extends Error {}

/** Where agents work: in a browser of their own, or in the page of the sidebar. */
export interface AgentBrowserBackend {
  readonly running: boolean;
  readonly version: string;
  /** There is one page only, which the user sees too: nothing is opened beside it, and it is not closed after reading. */
  readonly single: boolean;
  start(): Promise<unknown>;
  list(): BrowserTab[];
  find(ref: string): BrowserTab | undefined;
  open(url?: string): Promise<BrowserTab>;
  close(tab: BrowserTab): Promise<void>;
  focus(tab: BrowserTab): Promise<void>;
  stop(): Promise<void>;
}

class ExternalBrowser implements AgentBrowserBackend {
  readonly single = false;
  private cdp: Cdp | null = null;
  private starting: Promise<Cdp> | null = null;
  private tabs = new Map<string, BrowserTab>();
  private nextTab = 1;
  version = "";

  get running(): boolean {
    return this.cdp !== null && !this.cdp.closed;
  }

  start(): Promise<Cdp> {
    if (this.running) return Promise.resolve(this.cdp!);
    this.starting ??= this.launch().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async connect(folder: string): Promise<Cdp | null> {
    try {
      const separator = platform.os === "windows" ? "\\" : "/";
      const bytes = await HostTools.readBytes(`${folder}${separator}DevToolsActivePort`, 1_000);
      const [port, path] = new TextDecoder().decode(bytes).trim().split(/\s+/);
      return port && path ? await openCdp(`ws://127.0.0.1:${port}${path}`) : null;
    } catch {
      // No running browser instance yet; caller falls back to launching one.
      return null;
    }
  }

  private async launch(): Promise<Cdp> {
    const browser = findBrowser();
    const folder = HostTools.expandPath(profile);
    if (!browser || !folder) throw new NoBrowserError("no browser");
    // One that is still open from before is taken over: a second one could not use the same profile.
    let cdp = await this.connect(folder);
    if (!cdp) {
      HostTools.close(HOLDER);
      const launch = JSON.stringify({ command: browser.path, args: [...FLAGS, ...extraFlags, `--user-data-dir=${folder}`, "about:blank"] });
      await HostTools.programPush(HOLDER, "browser", launch, "");
      for (const until = Date.now() + START_MS; !cdp && Date.now() < until; ) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        cdp = await this.connect(folder);
      }
    }
    if (!cdp) throw new Error(`${browser.name} did not start`);
    this.cdp = cdp;
    this.tabs.clear();
    cdp.onClose(() => {
      if (this.cdp !== cdp) return;
      this.cdp = null;
      for (const tab of this.tabs.values()) tab.dispose();
      this.tabs.clear();
    });
    cdp.on((method, params) => {
      if (method === "Target.targetCreated" || method === "Target.targetInfoChanged") this.know(params.targetInfo as TargetInfo);
      else if (method === "Target.targetDestroyed") this.forget(String(params.targetId));
    });
    this.version = String((await cdp.send<{ product?: string }>("Browser.getVersion")).product ?? "");
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    return cdp;
  }

  private know(info: TargetInfo): BrowserTab | null {
    if (info.type !== "page" || info.url.startsWith("devtools:")) return null;
    const known = [...this.tabs.values()].find((tab) => tab.targetId === info.targetId);
    if (known) {
      [known.url, known.title] = [info.url, info.title];
      return known;
    }
    const tab = new BrowserTab(this.cdp!, `t${this.nextTab++}`, info.targetId, info.openerId);
    [tab.url, tab.title] = [info.url, info.title];
    this.tabs.set(tab.id, tab);
    return tab;
  }

  private forget(targetId: string): void {
    for (const tab of this.tabs.values()) {
      if (tab.targetId === targetId) {
        tab.dispose();
        this.tabs.delete(tab.id);
      }
    }
  }

  list(): BrowserTab[] {
    return [...this.tabs.values()];
  }

  find(ref: string): BrowserTab | undefined {
    return this.tabs.get(ref) ?? this.list().find((tab) => tab.label === ref || tab.targetId === ref);
  }

  async open(url?: string): Promise<BrowserTab> {
    const cdp = await this.start();
    const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", background: true });
    const tab = this.know({ targetId, type: "page", url: "about:blank", title: "" })!;
    if (!url) return tab;
    try {
      await tab.navigate(url);
    } catch (err) {
      await this.close(tab).catch(() => {
        // Best-effort cleanup of partially opened tab before rethrowing.
      });
      throw err;
    }
    return tab;
  }

  async close(tab: BrowserTab): Promise<void> {
    await this.cdp?.send("Target.closeTarget", { targetId: tab.targetId });
    this.forget(tab.targetId);
  }

  async focus(tab: BrowserTab): Promise<void> {
    await this.cdp?.send("Target.activateTarget", { targetId: tab.targetId });
    await tab.send("Page.bringToFront");
  }

  async stop(): Promise<void> {
    const cdp = this.cdp;
    this.cdp = null;
    for (const tab of this.tabs.values()) tab.dispose();
    this.tabs.clear();
    // Closed by itself it keeps what it has not written yet, such as a sign-in.
    await cdp?.send("Browser.close", {}, undefined, 5_000).catch(() => {
      // Browser process may already have exited during shutdown.
    });
    cdp?.close();
    HostTools.close(HOLDER);
    await LocalData.cleanUploads(profile).catch(() => {
      // Best-effort cleanup of staged browser upload copies on browser stop.
    });
  }
}

interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
  title: string;
  openerId?: string;
}

const external = new ExternalBrowser();
const sidebar = new SidebarBrowser(sidebarPort, () => profile);

/** The one the user has chosen, asked anew each time. */
export const agentBrowser: AgentBrowserBackend = new Proxy({} as AgentBrowserBackend, {
  get(_, name: keyof AgentBrowserBackend) {
    const backend: AgentBrowserBackend = browserBackend() === "sidebar" ? sidebar : external;
    const member = backend[name];
    return typeof member === "function" ? (member as (...args: unknown[]) => unknown).bind(backend) : member;
  },
});

/** Both, whichever is chosen now. */
export const stopAgentBrowsers = (): Promise<unknown> => Promise.all([external.running ? external.stop() : null, sidebar.stop()]);
