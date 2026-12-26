/**
 * [INPUT]:  Live `WebViewRef` mounted inside `WebViewTab`.
 * [OUTPUT]: Window-scoped `sidebarPageRef` signal decoupled from `WebViewTab.tsx` so agent browser
 *           wiring (`sidebarBrowserHost.ts`) does not eagerly import the full browser tab UI.
 * [POS]:    Leaf ref holder (`src/features/right-sidebar/browser/sidebarPageRef.ts`).
 */
import type { WebViewRef } from "nsh";
import { windowSignal } from "../../../state/windowState";

/** The page while there is one, for the agents that work in it (`sidebarBrowserHost.ts`). */
export const sidebarPageRef = windowSignal<WebViewRef | null>(null);
