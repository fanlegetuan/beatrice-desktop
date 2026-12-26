/**
 * Appearance panel layout reset control (M5 Batch 2).
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/settings/LayoutResetControl.tsx`
 *   - `client/apps/desktop/src/renderer/components/settings/AppearanceSection.tsx:1114-1184`
 */
import { Storage, signal, type JSX } from "nsh";
import { resetSidebarWindowState } from "../../components/layout/sidebarWindowModel";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  getNativeStore,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  rightSidebarMaximized,
  rightSidebarOpen,
  rightSidebarTab,
  rightSidebarWidth,
} from "../../state/app/coreSignals";
import { reportSilentError } from "../../state/diagnosticsStore";
import { scopedStorageKey } from "../../state/persistence";
import {
  TERMINAL_DOCK_DEFAULT,
  TERMINAL_DOCK_DEFAULT_HEIGHT,
  terminalBottomHeight,
  terminalBottomOpen,
  terminalDockMode,
} from "../../state/terminalDockStore";
import { resetRightSidebarChromeState } from "../right-sidebar/rightSidebarChromeModel";
import { PillButton, Row } from "./SettingsKit";

export const DEFAULT_LEFT_SIDEBAR_WIDTH = 260;
export const DEFAULT_RIGHT_SIDEBAR_WIDTH = 380;

export interface LayoutResetPersistenceAdapter {
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  setNativePref?: (key: string, value: string) => void;
}

const DEFAULT_STORAGE_ADAPTER: LayoutResetPersistenceAdapter = {
  setItem: (k, v) => Storage.setItem(k, v),
  removeItem: (k) => Storage.removeItem(k),
  setNativePref: (k, v) => {
    getNativeStore()?.setPreference(k, v);
  },
};

/**
 * Atomically restores left sidebar, right sidebar (inline + detached/popout + open tabs),
 * and terminal dock dimensions/modes back to startup defaults and awaits EVERY persisted
 * layout write so callers only get `{ persisted: true }` when persistence genuinely succeeded.
 */
export async function resetPanelLayoutAction(
  explicitOwner?: string,
  adapter: LayoutResetPersistenceAdapter = DEFAULT_STORAGE_ADAPTER,
): Promise<{ persisted: boolean }> {
  leftSidebarCollapsed.set(false);
  leftSidebarRail.set(false);
  leftSidebarWidth.set(DEFAULT_LEFT_SIDEBAR_WIDTH);

  rightSidebarWidth.set(DEFAULT_RIGHT_SIDEBAR_WIDTH);
  rightSidebarMaximized.set(false);
  rightSidebarOpen.set(true);
  rightSidebarTab.set("diff");

  resetSidebarWindowState({ clearDetachedPref: true });
  resetRightSidebarChromeState();

  terminalDockMode.set(TERMINAL_DOCK_DEFAULT);
  terminalBottomOpen.set(false);
  terminalBottomHeight.set(TERMINAL_DOCK_DEFAULT_HEIGHT);

  const prefEntries: ReadonlyArray<readonly [string, string]> = [
    ["leftSidebarCollapsed", "0"],
    ["leftSidebarWidth", String(DEFAULT_LEFT_SIDEBAR_WIDTH)],
    ["leftSidebarRail", "0"],
    ["rightSidebarWidth", String(DEFAULT_RIGHT_SIDEBAR_WIDTH)],
    ["rightSidebarDetached", "0"],
    ["rightSidebarWindowLastOpen", "0"],
  ];

  let nativeFailed = false;
  for (const [key, value] of prefEntries) {
    try {
      adapter.setNativePref?.(key, value);
    } catch (err) {
      nativeFailed = true;
      reportSilentError("settings.layoutReset.nativePref", err);
    }
  }

  try {
    const writes: Promise<void>[] = [
      ...prefEntries.map(([key, value]) => adapter.setItem(`beatrice.pref.${key}`, value)),
      adapter.setItem("beatrice.terminal.dockMode", TERMINAL_DOCK_DEFAULT),
    ];
    const rsbTabsKey = scopedStorageKey("rsbOpenTabs", explicitOwner);
    if (rsbTabsKey) {
      writes.push(adapter.removeItem(rsbTabsKey));
    }
    await Promise.all(writes);
    return { persisted: !nativeFailed };
  } catch (err) {
    reportSilentError("settings.layoutReset.persist", err);
    return { persisted: false };
  }
}

export function LayoutResetRow(props: { onReset?: () => Promise<{ persisted: boolean }> }): JSX.Element {
  const resetting = signal(false);

  const handleReset = async (): Promise<void> => {
    if (resetting()) return;
    resetting.set(true);
    try {
      const result = await (props.onReset ? props.onReset() : resetPanelLayoutAction());
      if (result.persisted) {
        showToast({ title: tr("settings.appearance.layout.resetSuccess"), tone: "success" });
      } else {
        showToast({ title: tr("settings.appearance.layout.resetFailed"), tone: "error" });
      }
    } catch (err) {
      reportSilentError("settings.layoutReset", err);
      showToast({ title: tr("settings.appearance.layout.resetFailed"), tone: "error" });
    } finally {
      resetting.set(false);
    }
  };

  return (
    <Row testID="settings-layout-reset-row" label={tr("settings.appearance.layout.label")} hint={tr("settings.appearance.layout.hint")}>
      <PillButton
        testID="settings-layout-reset-btn"
        icon="rotate-ccw"
        label={tr("settings.appearance.layout.reset")}
        loading={resetting()}
        onPress={() => void handleReset()}
      />
    </Row>
  );
}
