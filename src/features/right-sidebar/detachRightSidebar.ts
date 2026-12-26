/**
 * [INPUT]:  Right sidebar detach window actions and desktop availability.
 * [OUTPUT]: `detachRightSidebar` helper decoupled from `RightSidebarPane.tsx` so `RightSidebarPane` can be lazy-split.
 * [POS]:    `src/features/right-sidebar/`, called by `AppShell.tsx` and `RightSidebarPane.tsx`.
 */
import { isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { detachWholeRightSidebar } from "../../components/layout/sidebarWindowModel";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { persistRightSidebarWindowPrefs, rightSidebarMaximized } from "../../state/appStore";

/** Moves the whole side bar into a window of its own; says so where there are none. */
export function detachRightSidebar(): void {
  const ok = detachWholeRightSidebar({
    desktopAvailable: isDesktopWindowAvailable,
    onExitMaximize: () => rightSidebarMaximized.set(false),
    onPersist: (detached, lastOpen) => persistRightSidebarWindowPrefs({ detached, lastOpen }),
  });
  if (!ok) {
    showToast({ title: tr("rightSidebar.window.detachUnavailable"), tone: "info" });
  }
}
