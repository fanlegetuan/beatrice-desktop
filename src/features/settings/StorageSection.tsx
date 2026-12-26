/**
 * [INPUT]:  What the app keeps on this computer (`storageStore.ts`).
 * [OUTPUT]: How much it is, taking old messages out of the archive, and clearing the browser of the agents.
 * [POS]:    `src/features/settings/`, on the "about" page. Upstream: `about/StorageManagementCard.tsx`; of what it lists,
 *           this client keeps neither generated media nor attachments.
 */
import { View, signal, type JSX } from "nsh";
import { requestConfirm, showToast } from "../../components/ui";
import { formatBytes } from "../../components/chat/chatMediaModel";
import { tr, trVars } from "../../i18n";
import { connectionMode } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  CLEAN_AGES,
  cleanMessages,
  clearBrowserData,
  measureStorage,
  messagesToClean,
  showFolderOf,
  storageUse,
  storedSizes,
  type CleanAge,
  type CleanResult,
} from "../../state/storageStore";
import { SPACE } from "../../theme/scale";
import { Card, FullDivider, Hint, PillButton, Row, Section, SelectBox, SwitchRow, paint } from "./SettingsKit";

const AGE_LABEL: Record<CleanAge, string> = {
  7: "settings.about.storage.dbSlimmingArchiveAgeOption7Days",
  30: "settings.about.storage.dbSlimmingArchiveAgeOption1",
  90: "settings.about.storage.dbSlimmingArchiveAgeOption3",
  180: "settings.about.storage.dbSlimmingArchiveAgeOption6",
};

const age = signal<CleanAge>(90);
const withBackup = signal(true);
const working = signal<"messages" | "browser" | null>(null);
const lastResult = signal<CleanResult | null>(null);

async function clean(): Promise<void> {
  const sizes = await storedSizes().catch((err) => void reportSilentError("storage.sizes", err));
  const found = messagesToClean(age(), Date.now(), sizes ?? undefined);
  if (!found.sessionIds.length) {
    showToast({ title: tr("settings.about.storage.nothingToClean"), tone: "success" });
    return;
  }
  const agreed = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("settings.about.storage.cleanTitle"),
    description: [
      trVars("settings.about.storage.cleanCount", { tasks: found.sessionIds.length, messages: found.messages, size: formatBytes(found.bytes) }),
      tr(withBackup() ? "settings.about.storage.cleanWithBackup" : "settings.about.storage.cleanWithoutBackup"),
    ].join("\n"),
    confirmLabel: tr("settings.about.storage.dbSlimmingConfirmButton"),
    destructive: true,
  });
  if (!agreed) return;
  working.set("messages");
  try {
    const result = await cleanMessages(found.sessionIds, withBackup());
    lastResult.set(result);
    showToast({ title: trVars("settings.about.storage.dbSlimmingToastCompleted", { size: formatBytes(result.freed) }), tone: "success" });
  } catch (err) {
    reportSilentError("settings.cleanMessages", err);
    showToast({ title: tr("settings.about.storage.dbSlimmingFailure.cleanup-failed"), tone: "error" });
  } finally {
    working.set(null);
    void measureStorage();
  }
}

async function clearBrowser(): Promise<void> {
  const agreed = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("settings.about.storage.browserClearTitle"),
    description: tr("settings.about.storage.browserClearText"),
    confirmLabel: tr("settings.about.storage.browserClear"),
    destructive: true,
  });
  if (!agreed) return;
  working.set("browser");
  try {
    await clearBrowserData();
    showToast({ title: tr("settings.about.storage.browserCleared"), tone: "success" });
  } catch (err) {
    reportSilentError("settings.clearBrowser", err);
    showToast({ title: tr("settings.about.storage.cleanupFailed"), tone: "error" });
  } finally {
    working.set(null);
  }
}

function openBackup(file: string): void {
  try {
    showFolderOf(file);
  } catch (err) {
    reportSilentError("settings.openBackup", err);
    showToast({ title: tr("settings.about.storage.dbSlimmingBackupOpenFailed"), tone: "error" });
  }
}

export function StorageSection(): JSX.Element {
  void measureStorage();
  const size = (bytes: number | null) => (bytes === null ? tr("settings.about.storage.statsFailed") : formatBytes(bytes));
  return (
    <Section testID="settings-storage-section" title={tr("settings.about.storage.title")}>
      <Card testID="settings-storage-card">
        <Row
          label={tr("settings.about.storage.dbSlimmingLabel")}
          hint={tr("settings.about.storage.cleanHint")}
          note={
            <If when={lastResult()}>
              {(result) => (
                <Hint
                  testID="settings-storage-result"
                  color={paint.success()}
                  text={
                    trVars("settings.about.storage.cleaned", { messages: result().messages, size: formatBytes(result().freed) }) +
                    (result().compacted ? "" : ` ${tr("settings.about.storage.notCompacted")}`)
                  }
                />
              )}
            </If>
          }
        >
          <Hint testID="settings-storage-database" text={size(storageUse().database)} color={paint.secondary()} />
          <If when={lastResult()?.backup}>
            {(file) => (
              <PillButton testID="settings-storage-backup" size="sm" tone="quiet" label={tr("settings.about.storage.dbSlimmingOpenBackupButton")} onPress={() => openBackup(file())} />
            )}
          </If>
        </Row>
        <FullDivider />
        <Row label={tr("settings.about.storage.dbSlimmingArchiveAgeLabel")}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
            <SelectBox
              testID="settings-storage-age"
              label={tr("settings.about.storage.dbSlimmingArchiveAgeLabel")}
              value={String(age())}
              options={CLEAN_AGES.map((days) => ({ value: String(days), label: tr(AGE_LABEL[days]) }))}
              width={120}
              onChange={(value) => age.set(CLEAN_AGES.find((days) => String(days) === value) ?? age())}
            />
            <PillButton
              testID="settings-storage-clean"
              size="sm"
              label={tr("settings.about.storage.cleanButton")}
              loading={working() === "messages"}
              disabled={working() !== null || connectionMode() !== "real" || storageUse().database === null}
              onPress={() => void clean()}
            />
          </View>
        </Row>
        <FullDivider />
        <SwitchRow
          switchTestID="settings-storage-backup-switch"
          label={tr("settings.about.storage.dbSlimmingBackupLabel")}
          hint={tr("settings.about.storage.dbSlimmingBackupDefaultLocation")}
          checked={withBackup()}
          onChange={(on) => withBackup.set(on)}
        />
        <FullDivider />
        <Row label={tr("settings.about.storage.browserLabel")} hint={tr("settings.about.storage.browserHint")}>
          <Hint testID="settings-storage-browser" text={size(storageUse().browser)} color={paint.secondary()} />
          <PillButton
            testID="settings-storage-browser-clear"
            size="sm"
            label={tr("settings.about.storage.browserClear")}
            loading={working() === "browser"}
            disabled={working() !== null || !storageUse().browser}
            onPress={() => void clearBrowser()}
          />
        </Row>
      </Card>
    </Section>
  );
}
