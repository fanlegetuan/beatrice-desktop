/**
 * [INPUT]:  Which key sends a message, and what sending does while a Solo task runs.
 * [OUTPUT]: The "message input" settings.
 * [POS]:    `src/features/settings/general/`. Upstream: `ComposerSendShortcutSection.tsx`.
 */
import { platform, type JSX } from "nsh";
import { showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { composerSendKey, setPersonalPref } from "../../../state/m3Store";
import { followUpBehavior, setFollowUpBehavior } from "../../../state/soloInteractionStore";
import { Card, Row, Section, SelectBox, SwitchRow } from "../SettingsKit";
import { DefaultOverrideControls } from "../settingsRowStyles";

export function ComposerSection(props: { highlighted?: string }): JSX.Element {
  const shortcut = platform.os === "macos" ? "⌘ + Enter" : "Ctrl + Enter";
  const withModifier = () => composerSendKey() === "mod+enter";
  return (
    <Section testID="settings-composer-section" title={tr("settings.composer.title")}>
      <Card highlighted={props.highlighted === "send-key"}>
        <SwitchRow
          large
          switchTestID="settings-sendkey-mod"
          label={trVars("settings.composer.sendShortcut.label", { shortcut })}
          hint={trVars("settings.composer.sendShortcut.hint", { shortcut })}
          accessibilityLabel={trVars("settings.composer.sendShortcut.ariaLabel", { shortcut })}
          aside={
            <DefaultOverrideControls
              isCustomized={withModifier()}
              resetTestID="settings-sendkey-reset"
              onReset={() => {
                setPersonalPref("composerSendKey", "enter");
                showToast({ title: tr("settings.defaults.restored"), tone: "success" });
              }}
            />
          }
          checked={withModifier()}
          onChange={(on) => setPersonalPref("composerSendKey", on ? "mod+enter" : "enter")}
        />
      </Card>
      <Card testID="settings-followup-card" highlighted={props.highlighted === "follow-up"}>
        <Row large label={tr("settings.composer.followUp.label")} hint={tr("settings.composer.followUp.hint")}>
          <SelectBox
            testID="settings-followup-select"
            optionTestIDPrefix="settings-followup-"
            label={tr("settings.composer.followUp.label")}
            value={followUpBehavior()}
            options={[
              { value: "queue", label: tr("settings.composer.followUp.queue") },
              { value: "steer", label: tr("settings.composer.followUp.steer") },
            ]}
            onChange={(next) => setFollowUpBehavior(next)}
          />
        </Row>
      </Card>
    </Section>
  );
}
