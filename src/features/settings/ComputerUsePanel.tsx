/**
 * [INPUT]:  The switches for browser and computer (`settingsP1Store.ts`), the browser agents would use and the program
 *           that moves mouse and keyboard for them, if they are on this computer.
 * [OUTPUT]: The "computer use" page of the settings. What is missing is said here, with the way to get it.
 * [POS]:    `src/features/settings/`. Upstream: `ComputerUseSection.tsx`, `BrowserBackendSubsection.tsx`.
 */
import { View, openUrl, platform, signal, type JSX } from "nsh";
import { agentBrowser, findBrowser, stopAgentBrowsers } from "../../agent/browser/agentBrowser";
import { browserBackend, canUseSidebarBrowser, chooseBrowserBackend, sidebarPort, type BrowserBackend } from "../../agent/browser/backendChoice";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { checkComputerDriver, computerDriver, installComputerDriver } from "../../state/computerDriverStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { builtinToolsState, updateBuiltinToolsAction } from "../../state/settingsP1Store";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { FONT, SPACE } from "../../theme/scale";
import { Card, FullDivider, Hint, IconTile, PageTitle, PillButton, Row, SwitchRow, paint } from "./SettingsKit";
import { SettingsSegmentedControl } from "./settingsRowStyles";

const open = (url: string) => openUrl(url).catch((err) => reportSilentError("settings.openUrl", err));

/** Which browser agents work in; the engine of the sidebar's page has to be told so when the app starts. */
function BrowserChoice(): JSX.Element {
  const waits = () => browserBackend() === "sidebar" && sidebarPort() === null;

  async function choose(next: BrowserBackend): Promise<void> {
    if (next === browserBackend()) return;
    if (next === "sidebar") {
      const agreed = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("settings.agentBrowser.confirmTitle"),
        description: tr("settings.agentBrowser.confirmBody"),
        confirmLabel: tr("settings.agentBrowser.confirmYes"),
      });
      if (!agreed) return;
    }
    try {
      await stopAgentBrowsers();
      await chooseBrowserBackend(next);
    } catch (err) {
      reportSilentError("settings.agentBrowser", err);
      showToast({ title: tr("settings.computerUse.browserBackend.toggleFailed"), tone: "error" });
    }
  }

  return (
    <>
      <Row label={tr("settings.computerUse.browserBackend.title")} hint={tr(browserBackend() === "sidebar" ? "settings.agentBrowser.sidebarHint" : "settings.agentBrowser.externalHint")}>
        <SettingsSegmentedControl
          testID="settings-browser-backend"
          ariaLabel={tr("settings.computerUse.browserBackend.title")}
          value={browserBackend()}
          options={[
            { value: "external", label: tr("settings.agentBrowser.external"), testID: "settings-browser-backend-external" },
            { value: "sidebar", label: tr("settings.agentBrowser.sidebar"), testID: "settings-browser-backend-sidebar" },
          ]}
          onValueChange={(next) => void choose(next)}
        />
      </Row>
      <If when={waits()}>
        <View testID="settings-browser-restart-note" style={{ paddingHorizontal: SPACE["4"], paddingBottom: SPACE["4"] }}>
          <Hint text={tr("settings.agentBrowser.restart")} color={paint.warning()} />
        </View>
      </If>
      <FullDivider />
    </>
  );
}

function BrowserCard(): JSX.Element {
  const browser = findBrowser();
  const opening = signal(false);

  async function openForLogin(): Promise<void> {
    opening.set(true);
    try {
      await agentBrowser.start();
      const tab = agentBrowser.list()[0] ?? (await agentBrowser.open());
      await agentBrowser.focus(tab);
      showToast({ title: tr("settings.computerUse.browser.toast.openedForLogin"), tone: "success" });
    } catch (err) {
      reportSilentError("settings.openAgentBrowser", err);
      showToast({ title: tr("settings.computerUse.browser.toast.openForLoginFailed"), tone: "error" });
    } finally {
      opening.set(false);
    }
  }

  return (
    <Card testID="settings-computer-browser-card" highlighted={highlightedSettingsSection() === "browser-automation"}>
      <SwitchRow
        large
        switchTestID="settings-computer-browser-switch"
        leading={<IconTile icon="globe" />}
        label={tr("settings.computerUse.browser.title")}
        hint={tr("settings.computerUse.browser.description")}
        accessibilityLabel={tr("settings.computerUse.browser.toggleAria")}
        checked={builtinToolsState().browser}
        onChange={(on) => {
          void updateBuiltinToolsAction({ browser: on });
          showToast({ title: tr(`settings.computerUse.browser.toast.${on ? "enabled" : "disabled"}`), tone: "success" });
        }}
      />
      <FullDivider />
      <If when={canUseSidebarBrowser}>
        <BrowserChoice />
      </If>
      <If
        when={browser}
        else={
          <Row label={tr("settings.computerUse.browser.notDetected")}>
            <PillButton size="sm" label={tr("settings.computerUse.browser.download")} onPress={() => void open("https://www.google.com/chrome/")} />
          </Row>
        }
      >
        {(found) => (
          <Row label={trVars("settings.computerUse.browser.detected", { browser: found().name })} hint={tr("settings.computerUse.browser.openForLoginHint")}>
            <PillButton testID="settings-browser-login-btn" size="sm" loading={opening()} disabled={opening()} label={tr("settings.computerUse.browser.openForLogin")} onPress={() => void openForLogin()} />
          </Row>
        )}
      </If>
    </Card>
  );
}

function ComputerCard(): JSX.Element {
  const details = signal(false);
  if (!computerDriver().checked) void checkComputerDriver().catch((err) => reportSilentError("settings.computerDriver", err));
  const system = platform.os === "windows" ? "windowsHint" : platform.os === "macos" ? "macosHint" : "linuxHint";
  const status = () => {
    const { checked, installing, path, version } = computerDriver();
    if (installing) return tr("settings.computerUse.directControl.installing");
    if (!checked) return tr("settings.computerUse.directControl.update.readingVersion");
    return path ? trVars("settings.computerUse.directControl.status.version", { version: version ?? "" }).trim() : tr("settings.computerUse.directControl.status.notInstalled");
  };

  /** Also brings an installed one up to date. */
  async function install(): Promise<void> {
    if (!computerDriver().path) {
      const agreed = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("settings.computerUse.directControl.permissionIntro.title"),
        description: tr("settings.computerUse.directControl.permissionIntro.description"),
        confirmLabel: tr("settings.computerUse.directControl.permissionIntro.confirm"),
        cancelLabel: tr("settings.computerUse.directControl.permissionIntro.cancel"),
      });
      if (!agreed) return;
    }
    if (!(await installComputerDriver())) showToast({ title: tr("settings.computerUse.directControl.toast.installFailed"), tone: "error" });
  }

  async function toggle(on: boolean): Promise<void> {
    if (on && !computerDriver().path) await install();
    if (on && !computerDriver().path) return;
    await updateBuiltinToolsAction({ computer: on });
    showToast({ title: tr(`settings.computerUse.directControl.toast.${on ? "enabled" : "disabled"}`), tone: "success" });
  }

  return (
    <Card testID="settings-computer-direct-card" highlighted={highlightedSettingsSection() === "computer-control"}>
      <SwitchRow
        large
        switchTestID="settings-tool-computer-switch"
        leading={<IconTile icon="monitor" />}
        label={tr("settings.computerUse.directControl.title")}
        hint={tr("settings.computerUse.directControl.description")}
        accessibilityLabel={tr("settings.computerUse.directControl.toggleAria")}
        checked={builtinToolsState().computer}
        disabled={computerDriver().installing}
        onChange={(on) => void toggle(on)}
      />
      <FullDivider />
      <Row label={status()} hint={computerDriver().problem ?? tr(`settings.computerUse.directControl.permissions.${system}`)}>
        <PillButton
          testID="settings-cua-install-btn"
          size="sm"
          loading={computerDriver().installing}
          disabled={computerDriver().installing || !computerDriver().checked}
          label={tr(computerDriver().path ? "settings.computerUse.directControl.update.action" : "settings.computerUse.directControl.install")}
          onPress={() => void install()}
        />
        <PillButton
          testID="settings-cua-details-toggle"
          size="sm"
          tone="quiet"
          icon={details() ? "chevron-up" : "chevron-down"}
          label={tr(`settings.computerUse.directControl.permissions.${details() ? "hideDetails" : "moreDetails"}`)}
          onPress={() => details.set(!details())}
        />
      </Row>
      <If when={details()}>
        <View testID="settings-cua-details-body" style={{ alignItems: "flex-start", gap: SPACE["2.5"], paddingHorizontal: SPACE["4"], paddingBottom: SPACE["4"] }}>
          <Hint text={tr("settings.computerUse.directControl.driverInfo")} />
          <PillButton testID="settings-cua-opensource-btn" size="sm" label={tr("settings.computerUse.directControl.openSourceProject")} onPress={() => void open("https://github.com/trycua/cua")} />
        </View>
      </If>
    </Card>
  );
}

export function ComputerUsePanel(): JSX.Element {
  return (
    <View testID="settings-computer-use-panel" style={{ gap: SPACE["4"] }}>
      <View style={{ gap: SPACE["1"] }}>
        <PageTitle title={tr("settings.computerUse.title")} />
        <Hint size={FONT["13"]} text={tr("settings.computerUse.description")} color={paint.desc()} />
      </View>
      <BrowserCard />
      <ComputerCard />
      <Hint text={tr("settings.computerUse.browser.toggleHint")} color={paint.desc()} />
    </View>
  );
}
