/**
 * [INPUT]:  Which page of the settings is open and whether a Team space belongs to it.
 * [OUTPUT]: The settings over the whole window: search and pages at the left, the page at the right.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsView.tsx`.
 */
import "../../utils/pinyinPreload";
import { Keyboard, Scroll, Text, View, cleanup, effect, keymap, type InputRef, type JSX, type ScrollRef, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { handleGlobalEscape } from "../../state/escapeBridge";
import { reportSilentError } from "../../state/diagnosticsStore";
import { Icon } from "../../components/Icon";
import { WallpaperBackdrop } from "../../components/WallpaperBackdrop";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import {
  closeSettings,
  connectionMode,
  credentials,
  handleInaccessibleSettingsSpace,
  leftSidebarWidth,
  refreshCurrentCredentials,
  settingsScope,
  settingsSpaceId,
  settingsTab,
  spaces,
} from "../../state/appStore";
import { loadTeamChannelsConfigAction, teamChannelsConfig } from "../../state/teamChannelsStore";
import { spaceDetailError, spaceSettingsTab } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { TeamSpaceSettingsPanelContent } from "../team/TeamSpaceSettingsView";
import { SettingsNav } from "./SettingsNav";
import { SettingsPanels } from "./SettingsPanels";
import { SettingsSearch } from "./SettingsSearch";
import {
  clearSettingsBoundaryFocus,
  focusActiveSettingsBoundary,
  registerSettingsTriggerFocus,
  restoreSettingsTriggerFocus,
  setSettingsBoundaryFocus,
} from "./settingsFocusHooks";

export { focusActiveSettingsBoundary, registerSettingsTriggerFocus, restoreSettingsTriggerFocus };

export function SettingsView(props: { bottomInset?: number }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  let closeBtnRef: ViewRef | null = null;
  let searchInputRef: InputRef | null = null;
  let contentScrollRef: ScrollRef | null = null;

  effect(() => {
    settingsTab();
    settingsScope();
    spaceSettingsTab();
    contentScrollRef?.scrollTo({ y: 0, animated: false });
  });

  const focusSettingsStart = () => {
    try {
      (searchInputRef ?? closeBtnRef)?.focus();
    } catch {
      // Ignore on targets without programmatic focus
    }
  };
  setSettingsBoundaryFocus(focusSettingsStart);
  try {
    Keyboard.dismiss();
  } catch {
    // Ignore on targets without software keyboard dismiss
  }
  const mountFocusTimer = setTimeout(focusSettingsStart, 0);
  // While Settings is open, ensure Escape delegates to layered handleGlobalEscape() even if a
  // background <Editor> retained focus prior to opening Settings (W04).
  let unbindSettingsEsc: (() => void) | null = null;
  try {
    unbindSettingsEsc = keymap.bind(
      "escape",
      () => {
        handleGlobalEscape();
      },
      { when: "always", overFocused: true },
    );
  } catch {
    unbindSettingsEsc = null;
  }
  cleanup(() => {
    clearTimeout(mountFocusTimer);
    try {
      unbindSettingsEsc?.();
    } catch (err) {
      reportSilentError("settings.unbindEsc", err);
    }
    clearSettingsBoundaryFocus(focusSettingsStart);
  });

  /** Only a space the settings were opened with, never the current one: Solo has none. */
  const space = () => {
    const id = settingsSpaceId();
    const found = id ? spaces().find((item) => item.id === id) : undefined;
    const problem = spaceDetailError();
    const gone = problem?.spaceId === id && (problem?.kind === "not-found" || problem?.kind === "forbidden");
    return found && found.role !== "guest" && !gone ? found : null;
  };
  effect(() => {
    const id = settingsSpaceId();
    if (id && !space()) {
      queueMicrotask(() => {
        if (settingsSpaceId() === id && !space()) handleInaccessibleSettingsSpace(id);
      });
    }
  });
  effect(() => {
    if (space() && connectionMode() === "real" && credentials()) {
      const creds = credentials();
      queueMicrotask(() => {
        void loadTeamChannelsConfigAction("real", creds, refreshCurrentCredentials);
      });
    }
  });
  effect(() => {
    if (settingsScope() === "team" && spaceSettingsTab() === "channels" && !teamChannelsConfig().enabled) {
      queueMicrotask(() => {
        if (settingsScope() === "team" && spaceSettingsTab() === "channels" && !teamChannelsConfig().enabled) {
          spaceSettingsTab.set("general");
        }
      });
    }
  });

  const inTeam = () => settingsScope() === "team" && space() !== null;
  /** Its list scrolls by itself, so that the import button stays in sight. */
  const fixedHeight = () => !inTeam() && settingsTab() === "import";
  const content = (): JSX.Element => (
    <If when={inTeam()} else={<SettingsPanels />}>
      <TeamSpaceSettingsPanelContent onInaccessible={handleInaccessibleSettingsSpace} />
    </If>
  );

  return (
    <View
      testID="settings-dialog"
      role="dialog"
      accessibilityLabel={tr("settings.title")}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: props.bottomInset ?? 0,
        // Always opaque: what lies below must not show through.
        backgroundColor: themeColor("settings-bg", tokens().surface),
      }}
    >
      <View testID="settings-surface" style={{ position: "relative", flex: 1, backgroundColor: themeColor("settings-bg", tokens().surface) }}>
        <If when={wallpaperMode() !== "off"}>
          <WallpaperBackdrop />
        </If>
        <View testID="settings-drag-bar" desktop={WINDOW_DRAG_DESKTOP} style={{ height: TITLE_BAR_HEIGHT, flexShrink: 0 }} />
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row", paddingBottom: SPACE["5"] }}>
          <View style={{ width: leftSidebarWidth(), flexShrink: 0, minHeight: 0, paddingLeft: SPACE["6"], paddingRight: SPACE["4"], paddingTop: 28, gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: SPACE["3"], paddingBottom: 18 }}>
              <Button
                testID="settings-close-btn"
                ref={(node) => {
                  closeBtnRef = node;
                }}
                accessibilityLabel={tr("settings.back")}
                tooltip={beatriceTooltip(tr("settings.back"))}
                onPress={() => {
                  closeSettings();
                  restoreSettingsTriggerFocus();
                }}
                hoverStyle={{ backgroundColor: themeColor("titlebar-button-hover", tokens().surfaceHover) }}
                style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="arrow-left" size={20} color={themeColor("settings-back-icon", tokens().textPrimary)} />
              </Button>
              <Text style={{ fontSize: FONT["2xl"], fontWeight: WEIGHT.medium, lineHeight: 26, color: themeColor("settings-back-text", tokens().textPrimary) }}>
                {tr("settings.title")}
              </Text>
            </View>
            <SettingsSearch
              space={space()}
              inputRef={(node) => {
                searchInputRef = node;
              }}
            />
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <SettingsNav space={space()} />
            </Scroll>
          </View>

          <If
            when={fixedHeight()}
            else={
              <Scroll
                testID="settings-content-scroll"
                ref={(node) => {
                  contentScrollRef = node;
                }}
                style={{ flex: 1, minHeight: 0, minWidth: 0 }}
                contentStyle={{ paddingLeft: SPACE["5"], paddingRight: SPACE["6"], paddingTop: SPACE["6"], paddingBottom: 128, alignItems: "center" }}
              >
                {content()}
              </Scroll>
            }
          >
            <View style={{ flex: 1, minHeight: 0, minWidth: 0, paddingLeft: SPACE["5"], paddingRight: SPACE["6"], paddingTop: SPACE["6"], alignItems: "center" }}>
              {content()}
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}
