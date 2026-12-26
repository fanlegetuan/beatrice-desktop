/**
 * [INPUT]:  Versions of the app and of the agents on the server, updates and the app's own records.
 * [OUTPUT]: The "about" page of the settings.
 * [POS]:    `src/features/settings/`. Upstream: `AboutSection.tsx`, `log-support/LogSupportActions.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { getAppVersionSummary } from "../../utils/updaterModel";
import { showToast } from "../../components/ui";
import { currentLocale, tr, trVars } from "../../i18n";
import { capabilitiesByEngine, connectionMode, uploadDiagnosticsLogsAction } from "../../state/appStore";
import { buildDiagnosticsJson, clientLogs, lastUploadCode, reportSilentError, uploadDiagnosticsBusy } from "../../state/diagnosticsStore";
import { loadModelCatalog, modelCatalogState } from "../../state/modelCatalogStore";
import { autoInstallUpdates, debugLogEnabled, setAutoInstallUpdatesPref, setDebugLogEnabledPref } from "../../state/settingsP1Store";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import type { AgentEngine } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { saveBytesLocally } from "../../utils/desktopDownload";
import { AppUpdaterCard } from "./AppUpdaterCard";
import { StorageSection } from "./StorageSection";
import { Card, FullDivider, Hint, PageTitle, PillButton, Row, SwitchRow, paint } from "./SettingsKit";
import { DefaultOverrideControls } from "./settingsRowStyles";

function Version(props: { label: string; value: string; known?: boolean }): JSX.Element {
  return (
    <Row label={props.label}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: props.known === false ? paint.secondary() : paint.title() }}>{props.value}</Text>
    </Row>
  );
}

function agentVersion(engine: AgentEngine): string | null {
  const raw = capabilitiesByEngine()[engine]?.agentVersion ?? "";
  return /\d+\.\d+\.\d+[-+.\w]*/.exec(raw)?.[0] ?? (raw.trim() || null);
}

async function uploadLogs(): Promise<void> {
  if (connectionMode() !== "real") {
    showToast({ title: tr("settings.about.logUpload.errorUnavailable"), tone: "error" });
    return;
  }
  if (clientLogs().length === 0) {
    showToast({ title: tr("settings.about.logUpload.errorEmpty"), tone: "error" });
    return;
  }
  try {
    const { uploadCode } = await uploadDiagnosticsLogsAction();
    await copyTextToClipboard(uploadCode);
    showToast({ title: trVars("settings.about.logUpload.successToast", { code: uploadCode }), tone: "success" });
  } catch {
    showToast({ title: tr("settings.about.logUpload.errorFailed"), tone: "error" });
  }
}

async function saveLogs(): Promise<void> {
  const text = buildDiagnosticsJson({ app: tr("app.title"), version: getAppVersionSummary().version, mode: connectionMode(), locale: currentLocale() });
  try {
    const saved = await saveBytesLocally(`${tr("app.title").toLowerCase()}-logs.json`, new TextEncoder().encode(text), "application/json");
    showToast({ title: trVars("settings.about.logsSaved", { file: saved.path }), tone: "success" });
  } catch (err) {
    reportSilentError("settings.saveLogs", err);
    showToast({ title: tr("settings.about.logsSaveFailed"), tone: "error" });
  }
}

export function AboutPanel(): JSX.Element {
  const agent = (engine: AgentEngine, label: string): JSX.Element => (
    <Version
      label={label}
      known={agentVersion(engine) !== null}
      value={agentVersion(engine) ?? tr(`settings.about.version.${modelCatalogState()[engine].loading ? "loading" : "notReady"}`)}
    />
  );
  const setAutoUpdate = (on: boolean) => {
    setAutoInstallUpdatesPref(on);
    showToast({ title: tr(`settings.about.autoUpdate${on ? "Enabled" : "Disabled"}Toast`), tone: "success" });
  };
  for (const engine of ["claude-code", "codex"] as const) {
    if (!agentVersion(engine)) void loadModelCatalog(engine);
  }
  return (
    <View style={{ gap: SPACE["3"] }}>
      <View style={{ gap: SPACE["1"] }}>
        <PageTitle title={tr("settings.about.title")} />
        <Hint size={FONT["13"]} text={tr("settings.about.description")} color={paint.desc()} />
      </View>
      <Card testID="settings-about-panel">
        <Version label={tr("settings.about.appVersionLabel")} value={getAppVersionSummary().version} />
        <FullDivider />
        <SwitchRow
          switchTestID="settings-about-autoupdate-switch"
          label={tr("settings.about.autoUpdateTitle")}
          hint={tr("settings.about.autoUpdateOnQuit")}
          aside={<DefaultOverrideControls isCustomized={autoInstallUpdates()} onReset={() => setAutoUpdate(false)} />}
          checked={autoInstallUpdates()}
          onChange={setAutoUpdate}
        />
        <FullDivider />
        {agent("claude-code", tr("settings.about.claudeCodeVersionLabel"))}
        <FullDivider />
        {agent("codex", tr("settings.about.codexVersionLabel"))}
        <FullDivider />
        <SwitchRow
          switchTestID="settings-about-debuglog-switch"
          label={tr("settings.about.debugLogLabel")}
          hint={tr("settings.about.debugLogRequests")}
          checked={debugLogEnabled()}
          onChange={setDebugLogEnabledPref}
        />
        <FullDivider />
        <Row label={tr("settings.about.logsFileLabel")}>
          <PillButton testID="settings-about-open-logs-btn" size="sm" icon="download" label={tr("settings.about.logsSave")} onPress={() => void saveLogs()} />
        </Row>
        <FullDivider />
        <Row
          label={tr("settings.about.logUpload.uploadLabel")}
          hint={tr("settings.about.logUpload.uploadByHand")}
          note={
            <>
              <Hint text={tr("settings.about.logUpload.scopeDescription")} />
              <If when={lastUploadCode()}>
                {(code) => <Hint testID="diagnostics-upload-code" text={trVars("settings.about.logUpload.lastCode", { code: code() })} color={paint.primary()} />}
              </If>
            </>
          }
        >
          <PillButton
            testID="diagnostics-upload-btn"
            size="sm"
            icon="upload"
            label={tr(`settings.about.logUpload.${uploadDiagnosticsBusy() ? "uploading" : "uploadButton"}`)}
            loading={uploadDiagnosticsBusy()}
            onPress={() => void uploadLogs()}
          />
        </Row>
      </Card>
      <AppUpdaterCard />
      <StorageSection />
    </View>
  );
}
