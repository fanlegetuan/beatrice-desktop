/**
 * [INPUT]:  The browser tab of the right sidebar (`WebViewTab.tsx`) and the choice of the user (`backendChoice.ts`).
 * [OUTPUT]: `startSidebarBrowser`: what agents need of that tab when they are to work in it.
 * [POS]:    `src/app/`, called once by `AppRoot.tsx` before any web view is shown.
 */
import { untracked } from "nsh";
import { prepareSidebarBrowser } from "../agent/browser/backendChoice";
import { provideSidebarPage } from "../agent/browser/sidebarBrowser";
import { sidebarPageRef } from "../features/right-sidebar/browser/sidebarPageRef";
import { appMode, ensureRightSidebarVisible, hasOpenModal, webviewUrl } from "../state/appStore";
import { inMain } from "../state/windowState";

export function startSidebarBrowser(): void {
  provideSidebarPage({
    show: (url) =>
      inMain(() => {
        // The sidebar belongs to the tasks of Solo.
        if (appMode() !== "solo") appMode.set("solo");
        ensureRightSidebarVisible("webview");
        if (url) webviewUrl.set(url);
      }),
    present: () => inMain(() => untracked(() => sidebarPageRef() !== null && !hasOpenModal())),
    async evaluate(script) {
      const page = inMain(sidebarPageRef);
      if (!page) throw new Error("there is no page");
      return (await page.evaluate(script, { timeout: 3_000 })).value;
    },
    leave: () => inMain(() => webviewUrl.set("about:blank")),
  });
  void prepareSidebarBrowser();
}
