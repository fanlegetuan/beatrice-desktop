/**
 * [INPUT]:  Which memory the agents use: the app's own, or the one built into each agent.
 * [OUTPUT]: The "memory" settings. The agents' own memories only count while the app's is off.
 * [POS]:    `src/features/settings/personalization/`. Upstream: `MemorySection.tsx`.
 */
import { signal, type JSX } from "nsh";
import type { IconName } from "../../../components/Icon";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { claudeMemoryEnabled, codexMemoryEnabled, memoryEnabled, setPersonalPref } from "../../../state/m3Store";
import { resetMemoryAction } from "../../../state/settingsWaveDStore";
import { Card, FullDivider, IconTile, RoundIconButton, Section, SwitchRow } from "../SettingsKit";
import { DefaultOverrideControls } from "../settingsRowStyles";

interface NativeMemory {
  agent: "claude-code" | "codex";
  icon: IconName;
  testID: string;
  pref: "claudeMemoryEnabled" | "codexMemoryEnabled";
  enabled: () => boolean;
}

const NATIVE: readonly NativeMemory[] = [
  { agent: "claude-code", icon: "claude-mark", testID: "settings-memory-claude", pref: "claudeMemoryEnabled", enabled: claudeMemoryEnabled },
  { agent: "codex", icon: "codex-mark", testID: "settings-memory-codex", pref: "codexMemoryEnabled", enabled: codexMemoryEnabled },
];

export function MemorySection(props: { highlighted?: boolean }): JSX.Element {
  const resetting = signal(false);
  const customized = () => !memoryEnabled() || !claudeMemoryEnabled() || !codexMemoryEnabled();

  async function reset(): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("settings.memory.maker.resetConfirm.title"),
      description: tr("settings.memory.maker.resetConfirm.description"),
      confirmLabel: tr("settings.memory.maker.resetConfirm.confirm"),
      cancelLabel: tr("settings.memory.maker.resetConfirm.cancel"),
      destructive: true,
    });
    if (!ok) return;
    resetting.set(true);
    try {
      const count = await resetMemoryAction({ mode: connectionMode(), creds: credentials(), refreshToken: refreshCurrentCredentials });
      showToast({ title: trCount("settings.memory.maker.toast.resetSuccess", count), tone: "success" });
    } catch (err) {
      showToast({ title: err instanceof Error ? err.message : tr("settings.memory.maker.toast.resetFailed"), tone: "error" });
    } finally {
      resetting.set(false);
    }
  }

  return (
    <Section
      testID="settings-memory-section"
      title={tr("settings.memory.title")}
      desc={tr("settings.memory.description")}
      aside={
        <DefaultOverrideControls
          isCustomized={customized()}
          onReset={() => {
            setPersonalPref("memoryEnabled", "true");
            for (const native of NATIVE) setPersonalPref(native.pref, "true");
            showToast({ title: tr("settings.defaults.restored"), tone: "success" });
          }}
        />
      }
    >
      <Card highlighted={props.highlighted}>
        <SwitchRow
          large
          switchTestID="settings-memory-switch"
          leading={<IconTile icon="sparkles" />}
          label={tr("settings.memory.maker.label")}
          hint={tr("settings.memory.maker.description")}
          accessibilityLabel={tr("settings.memory.maker.toggleAria")}
          checked={memoryEnabled()}
          disabled={resetting()}
          onChange={(on) => {
            setPersonalPref("memoryEnabled", String(on));
            showToast({ title: tr(`settings.memory.maker.toast.${on ? "enabled" : "disabled"}`), tone: "success" });
          }}
          after={
            <RoundIconButton
              testID="settings-memory-reset-btn"
              icon="rotate-ccw"
              size={30}
              iconSize={16}
              label={tr("settings.memory.maker.resetAria")}
              disabled={resetting()}
              onPress={() => void reset()}
            />
          }
        />
        <Each of={NATIVE} key={(native) => native.agent}>
          {(native) => {
            const label = () => tr(`settings.memory.agents.${native().agent}.label`);
            return (
              <>
                <FullDivider />
                <SwitchRow
                  large
                  dimmed={memoryEnabled()}
                  switchTestID={`${native().testID}-switch`}
                  leading={<IconTile icon={native().icon} />}
                  label={label()}
                  hint={tr(`settings.memory.agents.${native().agent}.description`)}
                  accessibilityLabel={trVars("settings.memory.agent.toggleAria", { label: label() })}
                  checked={!memoryEnabled() && native().enabled()}
                  disabled={memoryEnabled()}
                  onChange={(on) => {
                    setPersonalPref(native().pref, String(on));
                    showToast({
                      title: `${trVars(`settings.memory.agent.toast.${on ? "enabled" : "disabled"}`, { label: label() })}${tr("settings.memory.agent.toast.takesEffectSuffix")}`,
                      tone: "success",
                    });
                  }}
                />
              </>
            );
          }}
        </Each>
      </Card>
    </Section>
  );
}
