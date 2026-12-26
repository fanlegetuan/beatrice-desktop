/**
 * [INPUT]:  A digital employee, and which page: "general", "access" or "tools".
 * [OUTPUT]: Its fields. They save themselves a moment after the last change; how that went stands at the right of the title.
 *           Without a name, with a taken one or a number out of its limits nothing is saved, and leaving asks first.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeTabs.tsx` (`SettingsTab`).
 */
import { View, cleanup, effect, signal, untracked, type InputRef, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { tr } from "../../../i18n";
import { patchEmployeeInSpace } from "../../../state/appStore";
import { spaceEmployees } from "../../../state/teamStore";
import { SPACE } from "../../../theme/scale";
import { FullDivider, Hint, SwitchRow, paint } from "../../settings/SettingsKit";
import { concurrencyValid, identityTooLong, isEmployeeArchived } from "../employeesChatModel";
import { AutoSave } from "./autoSave";
import type { TabProps } from "./CapabilityTabs";
import { AccessFields, IdentityFields, RunFields, StarterFields, ToolFields } from "./EmployeeFields";
import { FormSection } from "./FormField";
import { TabHeader } from "./TabParts";
import { employeeError } from "./employeeActions";
import { draftOf, mergedDraft, nameTaken, sameName, settingsPatch, type EmployeeDraft, type SettingsPart } from "./employeeDraft";

export function SettingsTab(props: TabProps & { part: SettingsPart; isOwner: boolean; onDirty: (dirty: boolean) => void; isGivenUp: () => boolean }): JSX.Element {
  const { part } = props;
  const { id } = props.employee;
  const editable = () => props.canManage && !isEmployeeArchived(props.employee);
  /** Only the owner says who may use it; only those who run the space let it manage others. */
  const mayManageOthers = () => editable() && props.employee.is_space_admin === true;
  const mine = () => (part === "access" ? editable() && props.isOwner : editable());
  const draft = signal(draftOf(props.employee));
  const problem = signal<string | null>(null);
  /** The server knows employees this list does not show. */
  const refusedName = signal("");
  let nameField: InputRef | null = null;

  const taken = () => nameTaken(spaceEmployees(), draft().name, id) || (Boolean(refusedName()) && sameName(refusedName(), draft().name));
  const overLimits = () => identityTooLong(draft()) || !concurrencyValid(draft().max_concurrent);
  const valid = () => part !== "general" || (Boolean(draft().name.trim()) && !taken() && !overLimits() && Boolean(draft().model));
  const textOf = (form: EmployeeDraft) => JSON.stringify(settingsPatch(form, part, mayManageOthers()));
  const stored = () => textOf(draftOf(props.employee));
  const dirty = () => mine() && textOf(draft()) !== stored();

  /** Changed while a save was under way: its answer must not put the old values back. */
  const changedMeanwhile = new Set<string>();
  let underWay = false;
  const saver = new AutoSave(untracked(stored), async (text) => {
    problem.set(null);
    underWay = true;
    const name = draft().name;
    const result = await patchEmployeeInSpace(id, JSON.parse(text));
    if (textOf(draft()) === text) {
      underWay = false;
      changedMeanwhile.clear();
    }
    if (result.ok) return;
    if (result.code === "team_employee_name_taken") {
      refusedName.set(name.trim());
      nameField?.reveal({ vertical: "center" });
      nameField?.focus();
    } else problem.set(employeeError(result.code));
    throw new Error(result.error);
  });

  let before = untracked(() => draftOf(props.employee));
  effect(() => {
    const after = draftOf(props.employee);
    const text = stored();
    untracked(() => {
      saver.onServer(text);
      draft.set(mergedDraft(draft(), before, after, changedMeanwhile));
      before = after;
    });
  });
  effect(() => {
    if (!mine()) return;
    const text = textOf(draft());
    const allowed = valid();
    untracked(() => saver.change(text, allowed));
  });
  effect(() => props.onDirty(dirty() && (!valid() || saver.status() === "error")));
  cleanup(() => {
    if (untracked(mine) && !props.isGivenUp()) saver.close();
    props.onDirty(false);
  });

  const change = (patch: Partial<EmployeeDraft>): void => {
    if (underWay) Object.keys(patch).forEach((key) => changedMeanwhile.add(key));
    problem.set(null);
    draft.set({ ...draft(), ...patch });
  };
  const fields = { testID: part === "tools" ? "team-emp" : "team-emp-edit", onChange: change, onBlur: () => saver.flush() };
  const wrong = () => {
    if (problem()) return problem();
    if (!dirty() || valid()) return null;
    return tr(`teamEmployees.settings.${taken() ? "nameTaken" : !draft().name.trim() ? "needName" : overLimits() ? "fixLimits" : "needModel"}`);
  };

  return (
    <View testID={`team-emp-view-${part}`} style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr(`teamEmployees.tabs.${part}`)} hint={part === "access" && !props.isOwner ? tr("teamEmployees.access.ownerOnly") : undefined}>
        <If when={mine()}>
          <View testID="team-emp-save-state" style={{ minHeight: 20, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
            <If
              when={wrong()}
              else={
                <If when={saver.status() === "saving" || saver.status() === "saved"}>
                  <If when={saver.status() === "saved"}>
                    <Icon name="check" size={13} color={paint.secondary()} />
                  </If>
                  <Hint text={tr(saver.status() === "saved" ? "teamEmployees.common.saved" : "teamEmployees.common.saving")} />
                </If>
              }
            >
              {(why) => <Hint testID="team-emp-edit-error" text={why()} color={paint.error()} />}
            </If>
          </View>
        </If>
      </TabHeader>
      <If when={part === "general"}>
        <View style={{ gap: SPACE["6"] }}>
          <FormSection title={tr("teamEmployees.form.sectionIdentity")}>
            <IdentityFields
              {...fields}
              value={draft()}
              disabled={!mine()}
              nameTaken={mine() && taken()}
              nameRef={(node) => {
                nameField = node;
              }}
            />
            <FullDivider />
            <StarterFields {...fields} value={draft()} disabled={!mine()} />
          </FormSection>
          <FormSection title={tr("teamEmployees.form.sectionRuntime")}>
            <RunFields {...fields} value={draft()} disabled={!mine()} />
          </FormSection>
        </View>
      </If>
      <If when={part === "tools"}>
        <FormSection>
          <ToolFields {...fields} value={draft()} disabled={!mine()} />
          <FullDivider />
          <SwitchRow
            switchTestID="team-emp-tool-allow_manage_employees"
            label={tr("teamEmployees.settings.manageEmployees")}
            hint={tr(props.employee.is_space_admin ? "teamEmployees.settings.manageEmployeesHint" : "teamEmployees.settings.manageEmployeesAdminOnly")}
            checked={draft().allow_manage_employees}
            disabled={!mayManageOthers()}
            onChange={(allow) => change({ allow_manage_employees: allow })}
          />
        </FormSection>
      </If>
      <If when={part === "access"}>
        <FormSection>
          <AccessFields {...fields} value={draft()} disabled={!mine()} ownerId={props.employee.owner_id} />
        </FormSection>
      </If>
    </View>
  );
}
