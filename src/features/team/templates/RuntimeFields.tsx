/**
 * [INPUT]:  The engine, model and effort digital employees are made with.
 * [OUTPUT]: Three rows to choose them; a model is chosen as soon as the server's list is there.
 * [POS]:    `src/features/team/templates/`, also for making and editing an employee. Upstream: `employees/EmployeeForm.tsx` (`EngineModelFields`).
 */
import { View, effect, untracked, type JSX } from "nsh";
import { ModelCatalogNotice } from "../../../components/new-chat/ModelCatalogNotice";
import { ModelSelector } from "../../../components/new-chat/ModelSelector";
import { tr } from "../../../i18n";
import { capabilitiesByEngine } from "../../../state/appStore";
import { modelCatalogState } from "../../../state/modelCatalogStore";
import { FullDivider } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { FormField } from "../employees/FormField";
import type { Runtime } from "../teamTemplatesModel";

export function RuntimeFields(props: { testID: string; value: Runtime; disabled?: boolean; onChange: (next: Runtime) => void }): JSX.Element {
  const engine = () => (props.value.engine === "codex" ? ("codex" as const) : ("claude-code" as const));
  const catalog = () => capabilitiesByEngine()[engine()];
  const model = (id: string) => catalog()?.availableModels.find((other) => other.id === id);
  const none = () => (catalog()?.availableModels ?? []).length === 0;
  const efforts = () => {
    const known = model(props.value.model)?.effortLevels ?? [];
    const chosen = props.value.effort;
    return chosen && !known.some((effort) => effort === chosen) ? [chosen, ...known] : known;
  };
  const pick = (id: string) => props.onChange({ ...props.value, model: id, effort: model(id)?.defaultEffort ?? "" });
  effect(() => {
    const first = catalog()?.defaultModel || catalog()?.availableModels[0]?.id;
    if (!props.value.model && !props.disabled && first) untracked(() => pick(first));
  });
  return (
    <>
      <FormField label={tr("teamEmployees.form.engine")}>
        <View style={{ flexDirection: "row" }}>
          <SettingsSegmentedControl
            testID={`${props.testID}-engine`}
            ariaLabel={tr("teamEmployees.form.engine")}
            value={props.value.engine}
            options={[
              { value: "claude", label: "Claude Code", testID: `${props.testID}-engine-claude` },
              { value: "codex", label: "Codex", testID: `${props.testID}-engine-codex` },
            ]}
            onValueChange={(next) => !props.disabled && next !== props.value.engine && props.onChange({ engine: next, model: "", effort: "" })}
          />
        </View>
      </FormField>
      <FullDivider />
      <FormField
        label={tr("teamEmployees.form.model")}
        hint={!none() && modelCatalogState()[engine()].error ? tr("teamEmployees.form.modelLoadFailed") : undefined}
      >
        <If when={none()}>
          <View style={{ paddingBottom: 6 }}>
            <ModelCatalogNotice engine={engine()} />
          </View>
        </If>
        <View style={{ maxWidth: 420 }}>
          <ModelSelector
            testID={`${props.testID}-model`}
            capabilitiesByEngine={capabilitiesByEngine()}
            engine={engine()}
            modelId={props.value.model}
            effort=""
            triggerVariant="field"
            popoverSide="top"
            maxVisibleModelRows={6}
            unifiedPanel={false}
            configurationEnabled={false}
            disabled={props.disabled}
            onModelChange={pick}
            onEffortChange={() => undefined}
          />
        </View>
      </FormField>
      <If when={efforts().length > 0}>
        <FullDivider />
        <FormField label={tr("teamEmployees.form.effort")}>
          <View style={{ flexDirection: "row" }}>
          <SettingsSegmentedControl
            testID={`${props.testID}-effort`}
            ariaLabel={tr("teamEmployees.form.effort")}
            value={props.value.effort}
            options={efforts().map((effort) => ({ value: effort as string, label: tr(`effortLevels.${effort}`, effort) }))}
            onValueChange={(effort) => !props.disabled && effort !== props.value.effort && props.onChange({ ...props.value, effort })}
          />
          </View>
        </FormField>
      </If>
    </>
  );
}
