/**
 * [INPUT]:  How many workers a collaboration may have, and when idle ones are let go (`orcaStore.ts`).
 * [OUTPUT]: The "collaboration" settings.
 * [POS]:    App settings, general. Upstream: `CollaborationSection.tsx`.
 */
import type { JSX } from "nsh";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  isOrcaCollaborationSettingsCustomized,
  orcaWorkerHardLimit,
  orcaWorkerIdleReleaseMinutes,
  orcaWorkerSoftLimit,
  resetOrcaCollaborationSettings,
  setOrcaCollaborationSetting,
} from "../../state/orcaStore";
import { Card, NumberField, Row, RowDivider, Section } from "./SettingsKit";
import { DefaultOverrideControls } from "./settingsRowStyles";

export function CollaborationSettingsSection(props: { highlighted?: boolean }): JSX.Element {
  return (
    <Section
      testID="settings-collaboration-card"
      title={tr("settings.collaboration.title")}
      aside={
        <DefaultOverrideControls
          isCustomized={isOrcaCollaborationSettingsCustomized()}
          resetTestID="settings-collaboration-reset-btn"
          onReset={() => {
            resetOrcaCollaborationSettings();
            showToast({ title: tr("settings.defaults.restored"), tone: "success" });
          }}
        />
      }
    >
      <Card highlighted={props.highlighted}>
        <Row label={tr("settings.collaboration.workerSoftLimit")} hint={tr("settings.collaboration.workerSoftLimitHint")}>
          <NumberField
            testID="settings-collab-soft-limit"
            label={tr("settings.collaboration.workerSoftLimit")}
            value={orcaWorkerSoftLimit()}
            min={1}
            max={orcaWorkerHardLimit()}
            onChange={(value) => setOrcaCollaborationSetting("workerSoftLimit", value)}
          />
        </Row>
        <RowDivider />
        <Row label={tr("settings.collaboration.workerHardLimit")} hint={tr("settings.collaboration.workerHardLimitHint")}>
          <NumberField
            testID="settings-collab-hard-limit"
            label={tr("settings.collaboration.workerHardLimit")}
            value={orcaWorkerHardLimit()}
            min={orcaWorkerSoftLimit()}
            max={20}
            onChange={(value) => setOrcaCollaborationSetting("workerHardLimit", value)}
          />
        </Row>
        <RowDivider />
        <Row label={tr("settings.collaboration.idleRelease")} hint={tr("settings.collaboration.idleReleaseHint")}>
          <NumberField
            testID="settings-collab-idle-release"
            label={tr("settings.collaboration.idleRelease")}
            value={orcaWorkerIdleReleaseMinutes()}
            min={0}
            max={120}
            onChange={(value) => setOrcaCollaborationSetting("workerIdleReleaseMinutes", value)}
          />
        </Row>
      </Card>
    </Section>
  );
}
