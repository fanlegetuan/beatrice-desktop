/**
 * [INPUT]:  The tasks opened in windows of their own (`soloWindowStore`).
 * [OUTPUT]: Those windows: the same layout as the main one, with the side bars folded at first. Another task can be opened in it; the
 *           main window goes on showing its own.
 * [POS]:    `src/app/`, beside the main window in `App.tsx`. Upstream: `main/secondary-windows.ts`.
 */
import { View, untracked, type JSX } from "nsh";
import { WallpaperBackdrop } from "../components/WallpaperBackdrop";
import { SecondWindow } from "../components/layout/SecondWindow";
import { AppToastHost } from "../components/ui";
import { tr } from "../i18n";
import { sessions } from "../state/appStore";
import { activeSessionId } from "../state/openTask";
import { closeSoloWindow, soloWindows } from "../state/soloWindowStore";
import { AppShell } from "./AppShell";

export function SoloSessionWindowHost(): JSX.Element {
  return (
    <Each of={[...soloWindows()]} key={(id) => id}>
      {(window) => {
        const id = untracked(window);
        const title = () => sessions().find((session) => session.id === activeSessionId.of(id)())?.title;
        return (
          <SecondWindow id={id} title={title() ?? tr("app.title")} onClose={() => closeSoloWindow(id)} hasState>
            <WallpaperBackdrop />
            <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
              <AppShell />
            </View>
            <AppToastHost />
          </SecondWindow>
        );
      }}
    </Each>
  );
}
