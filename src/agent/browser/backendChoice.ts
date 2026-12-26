/**
 * [INPUT]:  Which browser the user wants agents to work in, kept for this computer.
 * [OUTPUT]: `browserBackend`, `chooseBrowserBackend`; `sidebarPort` once `prepareSidebarBrowser` has told the engine to listen.
 * [POS]:    `src/agent/browser/`, a leaf. Upstream: `browser-backend-settings-store.ts`, with the same default: a window of its own.
 */
import { Storage, platform, signal } from "nsh";
import { HostTools } from "beatrice-native";
import { reportSilentError } from "../../utils/diagnostics";

export type BrowserBackend = "external" | "sidebar";

const KEY = "beatrice.agentBrowser.backend.v1";
/** Other systems show web views with an engine that does not speak the protocol. */
export const canUseSidebarBrowser = platform.os === "windows";

export const browserBackend = signal<BrowserBackend>("external");
const port = signal<number | null>(null);
export const sidebarPort = (): number | null => port();

/**
 * At the start, before the first web view: the engine reads how it is to run only once. While it listens, other
 * programs of this computer could reach the app's web pages too, so it does only when the user has chosen the sidebar.
 */
export async function prepareSidebarBrowser(): Promise<void> {
  if (!canUseSidebarBrowser) return;
  try {
    if ((await Storage.getItem(KEY)) !== "sidebar") return;
    port.set(HostTools.openWebViewPort());
    browserBackend.set("sidebar");
  } catch (err) {
    reportSilentError("agentBrowser.backend", err);
  }
}

export async function chooseBrowserBackend(next: BrowserBackend): Promise<void> {
  await Storage.setItem(KEY, next);
  browserBackend.set(next);
}

