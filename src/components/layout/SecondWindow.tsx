/**
 * [INPUT]:  What a window beside the main one shows, and its name.
 * [OUTPUT]: The window, a little below and right of the main one and as large. The questions, previews and notices that are asked
 *           for in it appear in it; Escape closes them, Ctrl/Cmd+W the window. Whatever has a place only in the main window is
 *           shown there, and that window comes to the front.
 *           With `hasState` it is a whole layout, which brings its own dialogs, buttons and shortcuts.
 * [POS]:    `src/components/layout/`; issues (`IssueWindowHost.tsx`) and tasks (`SoloSessionWindowHost.tsx`) use it. Upstream:
 *           `main/secondary-windows.ts`.
 */
import { View, cleanup, effect, keymap, platform, untracked, type JSX, type TextStyle, type ViewStyle } from "nsh";
import { Window } from "nsh/desktop";
import { closeTopLayer } from "../../state/escapeBridge";
import { buildPreviewFontFamily, uiFontFamily } from "../../theme/fontPreferences";
import { activeSessionId, activeTeamNav, appMode, settingsOpen } from "../../state/appStore";
import { HostWindow, MAIN_WINDOW, addHostWindow, frontWindow } from "../../state/frontWindow";
import { mediaLightboxState, textLightboxState, toolPayloadLightboxState } from "../../state/lightboxStore";
import { soloView } from "../../state/m3Store";
import { activeMarkdownTableModal } from "../../state/markdownTableModalStore";
import { StateWindow } from "../../state/windowState";
import { effectiveShortcutCombo } from "../../state/settingsP1Store";
import { FONT_UI } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { createLazyComponent } from "../LazyMount";
import { AppToastHost, ConfirmDialogHost } from "../ui";

const MarkdownTableModal = createLazyComponent<Record<string, never>>("MarkdownTableModal", async () => {
  const mod = await import("../chat/MarkdownTableModal");
  return mod.MarkdownTableModal;
});
const MediaLightboxModal = createLazyComponent<Record<string, never>>("MediaLightboxModal", async () => {
  const mod = await import("../../features/solo/MediaLightboxModal");
  return mod.MediaLightboxModal;
});
const ToolPayloadLightbox = createLazyComponent<Record<string, never>>("ToolPayloadLightbox", async () => {
  const mod = await import("../chat/ToolPayloadLightbox");
  return mod.ToolPayloadLightbox;
});
const TextLightbox = createLazyComponent<Record<string, never>>("TextLightbox", async () => {
  const mod = await import("../chat/TextLightbox");
  return mod.TextLightbox;
});
import { ActivationShield, noteWindowFocus } from "./ActivationShield";
import { TITLE_BAR_HEIGHT } from "./chromeLayoutModel";
import { WindowControls } from "./WindowControls";
import { WINDOW_NO_DRAG_DESKTOP } from "./windowDrag";

const OFFSET = 30;

export interface SecondWindowProps {
  id: string;
  title: string;
  onClose: () => void;
  onFind?: () => void;
  /** It keeps a state of its own (`openStateWindow` was called for it). */
  hasState?: boolean;
  children?: JSX.Element;
}

export function SecondWindow(props: SecondWindowProps): JSX.Element {
  const id = untracked(() => props.id);
  const beside = untracked(() => Window.get(MAIN_WINDOW)?.state()?.bounds);
  return (
    <Window
      id={id}
      title={props.title}
      defaultSize={beside ? { width: beside.size.width, height: beside.size.height } : { width: 1280, height: 800 }}
      defaultPosition={beside ? { x: beside.origin.x + OFFSET, y: beside.origin.y + OFFSET } : undefined}
      minSize={{ width: 640, height: 480 }}
      titleBar={{
        style: "hidden",
        height: TITLE_BAR_HEIGHT,
        ...(platform.os !== "macos" ? { controls: "app" as const } : {}),
      }}
      onOpenChange={({ open }) => {
        if (!open) props.onClose();
      }}
      onFocusChange={({ focused }) => {
        if (focused) frontWindow.set(id);
        noteWindowFocus(id, focused);
      }}
    >
      <HostWindow.Provider value={id}>
        <StateWindow.Provider value={props.hasState ? id : MAIN_WINDOW}>
          <Frame id={id}>
            <If when={!props.hasState} else={props.children}>
              <Page onClose={props.onClose} onFind={props.onFind}>
                {props.children}
              </Page>
            </If>
          </Frame>
        </StateWindow.Provider>
      </HostWindow.Provider>
    </Window>
  );
}

function Frame(props: { id: string; children?: JSX.Element }): JSX.Element {
  cleanup(addHostWindow(untracked(() => props.id)));
  return (
    <View
      testID={props.id}
      class="antialiased"
      style={{ width: "100%", height: "100%", overflow: "hidden", backgroundColor: themeColor("content-area", activeTheme().tokens.surface), fontFamily: buildPreviewFontFamily(uiFontFamily(), FONT_UI) } as ViewStyle & Pick<TextStyle, "fontFamily">}
    >
      {props.children}
      <ActivationShield />
    </View>
  );
}

/** One page of the main window's, with the dialogs it may open. */
function Page(props: Pick<SecondWindowProps, "onClose" | "onFind" | "children">): JSX.Element {
  const id = HostWindow();
  // Bound in this window, so they mean what is in it.
  effect(() => {
    const own = [
      keymap.bind("escape", () => void closeTopLayer(), { when: "always" }),
      keymap.bind("mod+w", () => props.onClose(), { when: "always" }),
    ];
    const find = effectiveShortcutCombo("find-in-page")?.toLowerCase();
    if (find) own.push(keymap.bind(find, () => props.onFind?.(), { when: "always" }));
    return () => own.forEach((stop) => stop());
  });
  let before = "";
  effect(() => {
    const at = [appMode(), activeTeamNav(), soloView(), activeSessionId(), settingsOpen()].join(" ");
    if (before && at !== before && untracked(frontWindow) === id) Window.get(MAIN_WINDOW)?.focus();
    before = at;
  });
  return (
    <>
      {props.children}
      <If when={platform.os !== "macos"}>
        <View desktop={WINDOW_NO_DRAG_DESKTOP} style={{ position: "absolute", top: 0, right: 0, height: TITLE_BAR_HEIGHT, zIndex: 40, flexDirection: "row", alignItems: "center", paddingRight: 8 }}>
          <WindowControls isSecondaryWindow onWindowClose={props.onClose} />
        </View>
      </If>
      <If when={Boolean(activeMarkdownTableModal())}>
        <MarkdownTableModal />
      </If>
      <If when={Boolean(mediaLightboxState())}>
        <MediaLightboxModal />
      </If>
      <If when={Boolean(toolPayloadLightboxState())}>
        <ToolPayloadLightbox />
      </If>
      <If when={Boolean(textLightboxState())}>
        <TextLightbox />
      </If>
      <ConfirmDialogHost />
      <AppToastHost />
    </>
  );
}
