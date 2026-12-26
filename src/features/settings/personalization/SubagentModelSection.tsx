/**
 * [INPUT]:  The models of the server, the chosen one for subagents, and whether Codex may pick among them.
 * [OUTPUT]: The "Subagent" settings.
 * [POS]:    `src/features/settings/personalization/`. Upstream: `SubagentModelSection.tsx`, its form for the server.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Icon, type IconName } from "../../../components/Icon";
import { AppSwitch, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { capabilitiesByEngine, connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { codexSmartSubagentRouting, setCodexSmartSubagentRoutingAction, setPersonalPref, subagentModel } from "../../../state/m3Store";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import { Card, FieldTitle, Hint, RowDivider, Section, SelectBox, paint } from "../SettingsKit";
import { DefaultOverrideControls } from "../settingsRowStyles";

function AgentRow(props: { icon: IconName; name: string; children: JSX.Element }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["4"], rowGap: SPACE["2"], padding: SPACE["4"] }}>
      <View style={{ width: 150, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Icon name={props.icon} size={16} color={paint.secondary()} />
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.name}</Text>
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>{props.children}</View>
    </View>
  );
}

export function SubagentModelSection(props: { highlighted?: boolean }): JSX.Element {
  const saving = signal(false);
  const models = () => {
    const listed = (capabilitiesByEngine()["claude-code"]?.availableModels ?? []).map((model) => ({ value: model.id, label: model.label || model.id }));
    const chosen = subagentModel();
    // A model the server no longer offers is still what is stored: show it by its id.
    return chosen && !listed.some((model) => model.value === chosen) ? [...listed, { value: chosen, label: chosen }] : listed;
  };

  async function setSmartRouting(on: boolean): Promise<void> {
    saving.set(true);
    try {
      await setCodexSmartSubagentRoutingAction(connectionMode(), credentials(), on, refreshCurrentCredentials);
      showToast({ title: tr("settings.subagentModels.smartRouting.saved"), tone: "success" });
    } catch (err) {
      showToast({ title: err instanceof Error ? err.message : tr("settings.subagentModels.smartRouting.saveFailed"), tone: "error" });
    } finally {
      saving.set(false);
    }
  }

  return (
    <Section
      testID="settings-subagent-model-section"
      title={tr("settings.subagentModels.title")}
      desc={tr("settings.subagentModels.descriptionAwb")}
    >
      <Card highlighted={props.highlighted}>
        <AgentRow icon="claude-mark" name="Claude Code">
          <View style={{ flex: 1, minWidth: 0 }}>
            <SelectBox
              testID="settings-subagent-model-select"
              optionTestIDPrefix="settings-subagent-model-"
              label={tr("settings.subagentModels.title")}
              value={subagentModel()}
              options={[{ value: "", label: tr("settings.subagentModels.unspecified") }, ...models()]}
              onChange={(model) => setPersonalPref("subagentModel", model)}
              fill
            />
          </View>
          <DefaultOverrideControls
            isCustomized={subagentModel() !== ""}
            onReset={() => {
              setPersonalPref("subagentModel", "");
              showToast({ title: tr("settings.defaults.restored"), tone: "success" });
            }}
          />
        </AgentRow>
        <RowDivider />
        <AgentRow icon="codex-mark" name="Codex">
          <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
            <FieldTitle text={tr("settings.subagentModels.smartRouting.label")} />
            <Hint text={tr(`settings.subagentModels.smartRouting.${codexSmartSubagentRouting() ? "enabledHint" : "nativeHint"}`)} />
          </View>
          <AppSwitch
            testID="settings-codex-smart-subagent-switch"
            checked={codexSmartSubagentRouting()}
            disabled={saving()}
            accessibilityLabel={tr("settings.subagentModels.smartRouting.aria")}
            onChange={(on) => void setSmartRouting(on)}
          />
        </AgentRow>
        <View style={{ paddingHorizontal: SPACE["4"], paddingBottom: SPACE["4"] }}>
          <Hint text={tr("settings.subagentModels.hintAwb")} />
        </View>
      </Card>
    </Section>
  );
}
