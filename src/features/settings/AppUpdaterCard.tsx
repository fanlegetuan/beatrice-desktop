/**
 * [INPUT]:  State of the updater.
 * [OUTPUT]: Look for a new version, load it and install it, now or when the app is closed.
 * [POS]:    `src/features/settings/`, on the "about" page. Upstream shows updates in its title bar.
 */
import { Text, View, openUrl, type JSX } from "nsh";
import {
  applyAppUpdateAction,
  availableAppUpdate,
  cancelAppUpdateDownload,
  checkAppUpdateAction,
  downloadAppUpdateAction,
  formatBytesMb,
  getAppVersionSummary,
  isSafeUpdateDownloadUrl,
  updateDownloadProgress,
  updaterError,
  updaterInstallScheduledOnQuit,
  updaterStatus,
} from "../../utils/updaterModel";
import { currentLocale, tr, trVars } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Card, Hint, PillButton, Row, paint } from "./SettingsKit";

export function AppUpdaterCard(): JSX.Element {
  const busy = () => updaterStatus() === "checking" || updaterStatus() === "downloading";
  const version = () => getAppVersionSummary();
  const link = () => {
    const url = availableAppUpdate()?.url?.trim();
    return url && isSafeUpdateDownloadUrl(url) ? url : null;
  };
  const openLink = () => {
    const url = link();
    if (url) openUrl(url).catch((err) => reportSilentError("updater.openUrl", err));
  };
  const strong = (text: string): JSX.Element => <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{text}</Text>;
  const block = (testID: string, children: JSX.Element): JSX.Element => (
    <View testID={testID} style={{ gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingBottom: SPACE["4"] }}>
      {children}
    </View>
  );
  const buttons = (children: JSX.Element): JSX.Element => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>{children}</View>;
  return (
    <Card testID="settings-updater-card">
      <Row
        label={tr("updater.title")}
        hint={trVars("updater.versionSummary", {
          version: version().build ? `${version().version} (${version().build})` : version().version,
          runtime: version().nshVersion,
        })}
      >
        <PillButton
          testID="settings-updater-check-btn"
          size="sm"
          icon="refresh-cw"
          label={tr(updaterStatus() === "checking" ? "updater.checking" : "updater.checkBtn")}
          loading={updaterStatus() === "checking"}
          disabled={busy()}
          onPress={() => void checkAppUpdateAction({ locale: currentLocale(), quiet: false })}
        />
      </Row>
      <If when={updaterStatus() === "up-to-date"}>{block("settings-updater-uptodate", <Hint text={tr("updater.upToDate")} color={paint.success()} />)}</If>
      <If when={updaterStatus() === "available" ? availableAppUpdate() : null}>
        {(update) =>
          block(
            "settings-updater-available",
            <>
              {strong(trVars("updater.availableTitle", { version: update().version ?? "" }))}
              <If when={update().notes}>{(notes) => <Hint text={notes()} />}</If>
              {buttons(
                <If when={update().canInstall} else={<PillButton testID="settings-updater-open-url-btn" tone="cta" label={tr("updater.openDownloadBtn")} disabled={!link()} onPress={openLink} />}>
                  <PillButton testID="settings-updater-download-btn" tone="cta" label={tr("updater.downloadBtn")} onPress={() => void downloadAppUpdateAction()} />
                </If>,
              )}
            </>,
          )
        }
      </If>
      <If when={updaterStatus() === "downloading"}>
        {block(
          "settings-updater-downloading",
          <>
            <Hint text={trVars("updater.downloading", { percent: updateDownloadProgress().percent })} />
            <View style={{ height: 6, borderRadius: RADIUS.full, overflow: "hidden", backgroundColor: paint.chip() }}>
              <View
                style={{
                  width: `${updateDownloadProgress().percent}%`,
                  height: 6,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("accent-cta-bg-pure", activeTheme().tokens.accentBg),
                }}
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Hint
                color={paint.tertiary()}
                text={[
                  updateDownloadProgress().speedLabel,
                  updateDownloadProgress().total ? `${formatBytesMb(updateDownloadProgress().received)} / ${formatBytesMb(updateDownloadProgress().total ?? 0)}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
              <PillButton testID="settings-updater-cancel-btn" size="sm" tone="quiet" label={tr("updater.cancelBtn")} onPress={cancelAppUpdateDownload} />
            </View>
          </>,
        )}
      </If>
      <If when={updaterStatus() === "ready"}>
        {block(
          "settings-updater-ready",
          <>
            {strong(trVars("updater.readyTitle", { version: availableAppUpdate()?.version ?? "" }))}
            <If when={updaterInstallScheduledOnQuit()}>
              <Hint testID="settings-updater-onquit-hint" text={tr("updater.scheduledOnQuit")} />
            </If>
            {buttons(
              <>
                <PillButton testID="settings-updater-restart-btn" tone="cta" label={tr("updater.installRestartBtn")} onPress={() => void applyAppUpdateAction("restart")} />
                <PillButton testID="settings-updater-onquit-btn" label={tr("updater.installOnQuitBtn")} onPress={() => void applyAppUpdateAction("on-quit")} />
              </>,
            )}
          </>,
        )}
      </If>
      <If when={updaterStatus() === "error" ? updaterError() : null}>
        {(problem) =>
          block(
            "settings-updater-error",
            <>
              <Hint text={trVars("updater.errorPrefix", { message: problem().message })} color={paint.error()} />
              <If when={link()}>{buttons(<PillButton testID="settings-updater-error-download-btn" size="sm" label={tr("updater.openDownloadBtn")} onPress={openLink} />)}</If>
            </>,
          )
        }
      </If>
    </Card>
  );
}
