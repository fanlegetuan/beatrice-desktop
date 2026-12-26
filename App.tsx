import { host, mount, platform } from "nsh";
import { Window } from "nsh/desktop";
import { AppRoot } from "./src/app/AppRoot";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from "./src/app/windowStateModel";
import { TITLE_BAR_HEIGHT } from "./src/components/layout/chromeLayoutModel";
import { SidebarWindowHost } from "./src/components/layout/SidebarTabWindowLayout";
import { IssueWindowHost } from "./src/components/layout/IssueWindowHost";
import { SoloSessionWindowHost } from "./src/app/SoloSessionWindowHost";
import { TrayPanelWindowHost } from "./src/app/TrayPanelWindowHost";
import { ChibiCompletionWindowHost } from "./src/components/ui/ChibiCompletionToast";
import { requestMainWindowClose } from "./src/components/layout/WindowControls";
import { localeReady, tr } from "./src/i18n";
import { MAIN_WINDOW, frontWindow } from "./src/state/frontWindow";
import { bootstrapApp } from "./src/state/appStore";
import { noteWindowFocus } from "./src/components/layout/ActivationShield";
import { StateWindow } from "./src/state/windowState";

bootstrapApp();

host.on("enterDemo", async () => {
  const { enterDemoMode } = await import("./src/state/app/demoMode");
  enterDemoMode();
});

const App = () => (
  <>
    <Window
      id="main"
      title={tr("app.title")}
      defaultSize={{ width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT }}
      minSize={{ width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }}
      titleBar={{
        style: "hidden",
        height: TITLE_BAR_HEIGHT,
        ...(platform.os !== "macos" ? { controls: "app" as const } : {}),
      }}
      closeOnPress={false}
      onFocusChange={({ focused }) => {
        if (focused) frontWindow.set(MAIN_WINDOW);
        noteWindowFocus(MAIN_WINDOW, focused);
      }}
      onClosePress={() => {
        void requestMainWindowClose(Window.get("main"));
      }}
    >
      <StateWindow.Provider value={MAIN_WINDOW}>
        <AppRoot />
      </StateWindow.Provider>
    </Window>
    {/* What these show is the main window's too; that of a task sets its own. */}
    <StateWindow.Provider value={MAIN_WINDOW}>
      <SidebarWindowHost />
      <SoloSessionWindowHost />
      <IssueWindowHost />
      <ChibiCompletionWindowHost />
      <TrayPanelWindowHost />
    </StateWindow.Provider>
  </>
);

// A language other than Simplified Chinese is read first, or the windows would open in the wrong one.
const reading = localeReady();
if (reading) void reading.then(() => mount(App));
else mount(App);
