/**
 * [INPUT]:  `trayPanel` (`app/trayPanelController.ts`) and desktop availability.
 * [OUTPUT]: Lightweight `TrayPanelWindowHost` that lazy-loads `TrayPanelView` only when the tray panel is opened.
 * [POS]:    `src/app/`, mounted beside the main window in `App.tsx`.
 */
import { untracked, type JSX } from "nsh";
import { Window, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { closeTrayPanel, trayPanel } from "./trayPanelController";
import { createLazyComponent } from "../components/LazyMount";
import { tr } from "../i18n";

const LazyTrayPanelView = createLazyComponent<Record<string, never>>("TrayPanelView", async () => {
  const mod = await import("../components/layout/TrayPanelWindow");
  return mod.TrayPanelView;
});

export function TrayPanelWindowHost(): JSX.Element {
  return (
    <If when={isDesktopWindowAvailable ? trayPanel() : null}>
      {(panel) => {
        const { bounds, interactive } = untracked(panel);
        return (
          <Window
            id="tray-panel-window"
            kind="popup"
            title={tr("app.title")}
            transparent
            backdrop="none"
            shadow={false}
            resizable={false}
            movable={false}
            activate={interactive}
            closeOnEscape
            closeOnBlur
            taskbar={false}
            defaultSize={{ width: bounds.width, height: bounds.height }}
            defaultPosition={{ x: bounds.x, y: bounds.y }}
            onOpenChange={({ open }) => {
              if (!open) closeTrayPanel();
            }}
          >
            <LazyTrayPanelView />
          </Window>
        );
      }}
    </If>
  );
}
