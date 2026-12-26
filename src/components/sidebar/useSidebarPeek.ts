/**
 * useSidebarPeek — reactive NSH hook driving the collapsed left-sidebar hover-peek drawer.
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/hooks/useSidebarPeek.ts`
 *
 * Deviation note:
 *   - Global DOM `window.addEventListener('pointermove')` keepalive fallback is replaced by
 *     component-scoped `onMouseEnter`/`onMouseLeave` on trigger + drawer plus `Escape` and
 *     window blur close (NSH has no global DOM `pointermove` event target inspection).
 */
import { cleanup, linkedSignal, untracked, type Signal } from "nsh";
import { perWindow } from "../../state/windowState";
import { currentWindow, type WindowRef } from "nsh/desktop";
import {
  createSidebarPeekController,
  type SidebarPeekSnapshot,
  type SidebarPeekState,
} from "./sidebarPeekModel";

export type { SidebarPeekState };

/** Shared handle so Escape shortcut (`src/app/shortcuts.ts`) can dismiss an open peek drawer. */
const openPeek = perWindow(() => ({ dismiss: null as (() => boolean) | null }));

export function dismissActiveSidebarPeek(): boolean {
  return openPeek().dismiss?.() ?? false;
}

export interface UseSidebarPeekOptions {
  isCollapsed: () => boolean;
  enabled: () => boolean;
}

export interface UseSidebarPeekResult {
  peekState: () => SidebarPeekState;
  isPeekVisible: () => boolean;
  hoverLocked: () => boolean;
  onTriggerHoverChange: (hovering: boolean) => void;
  onDrawerEnter: () => void;
  onDrawerLeave: () => void;
  onPointerOutsideTrigger: () => void;
  onWindowBlur: () => void;
  closeNow: () => void;
}

export function useSidebarPeek(options: UseSidebarPeekOptions): UseSidebarPeekResult {
  let winRef: WindowRef | null = null;
  try {
    winRef = currentWindow();
  } catch {
    winRef = null;
  }

  let syncing = false;
  const controller = createSidebarPeekController(
    { isCollapsed: untracked(options.isCollapsed), enabled: untracked(options.enabled) },
    (next) => {
      if (!syncing) snap.set(next);
    },
  );

  const snap: Signal<SidebarPeekSnapshot> = linkedSignal<SidebarPeekSnapshot>(() => {
    const isCollapsed = options.isCollapsed();
    const enabled = options.enabled();
    syncing = true;
    try {
      controller.sync({ isCollapsed, enabled });
      return controller.getSnapshot();
    } finally {
      syncing = false;
    }
  });

  // Upstream useSidebarPeek.ts:240-246: window blur (Alt+Tab / Cmd+Tab) immediately slides drawer out.
  let unsubFocus: (() => void) | null = null;
  if (winRef) {
    try {
      unsubFocus = winRef.on("focusChange", ({ focused }) => {
        if (!focused) {
          controller.onWindowBlur();
        }
      });
    } catch {
      unsubFocus = null;
    }
  }

  const dismissFn = (): boolean => {
    if (!snap().isPeekVisible) return false;
    controller.closeNow();
    return true;
  };
  const own = openPeek();
  own.dismiss = dismissFn;

  cleanup(() => {
    if (unsubFocus) {
      unsubFocus();
      unsubFocus = null;
    }
    if (own.dismiss === dismissFn) {
      own.dismiss = null;
    }
    controller.dispose();
  });

  return {
    peekState: () => snap().peekState,
    isPeekVisible: () => snap().isPeekVisible,
    hoverLocked: () => snap().hoverLocked,
    onTriggerHoverChange: (hovering: boolean) => {
      if (hovering) {
        controller.onTriggerEnter();
      } else {
        controller.onTriggerLeave();
      }
    },
    onDrawerEnter: () => controller.onDrawerEnter(),
    onDrawerLeave: () => controller.onDrawerLeave(),
    onPointerOutsideTrigger: () => controller.onPointerOutsideTrigger(),
    onWindowBlur: () => controller.onWindowBlur(),
    closeNow: () => controller.closeNow(),
  };
}
