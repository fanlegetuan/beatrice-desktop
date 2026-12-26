/**
 * [INPUT]:  The form of a digital employee and how it is changed.
 * [OUTPUT]: The rows of the form: who it is, what it starts talks with, its skills, how it runs, its tools, who may use it.
 *           The page for a new employee and the settings of an existing one use the same.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeForm.tsx`, `components/AccessRadioGroup.tsx`.
 */
import { Scroll, Text, View, signal, type InputRef, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { AppSwitch } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { spaceMembers } from "../../../state/teamSpaceSettingsStore";
import { spaceSkills } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamEmployeeStarter } from "../../../transport/types";
import { matchesText } from "../../../utils/pinyin";
import { Checkbox, FullDivider, Hint, PillButton, RoundIconButton, SearchField, SwitchRow, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { EMP_DESC_MAX, EMP_MAX_CONCURRENT, EMP_MAX_STARTERS, EMP_MIN_CONCURRENT, EMP_NAME_MAX, FALLBACK_STARTERS, concurrencyValid } from "../employeesChatModel";
import { RuntimeFields } from "../templates/RuntimeFields";
import { EmployeeAvatarControl } from "./EmployeeAvatarControl";
import { FieldError, FormField, FormInput, LengthNote } from "./FormField";
import { EMPLOYEE_ACCESS, EMPLOYEE_TOOLS, type EmployeeAccess, type EmployeeDraft, type EmployeeTool } from "./employeeDraft";

export interface FieldsProps {
  testID: string;
  value: EmployeeDraft;
  disabled?: boolean;
  onChange: (patch: Partial<EmployeeDraft>) => void;
  /** A field was left. */
  onBlur?: () => void;
}

export function IdentityFields(props: FieldsProps & { nameTaken: boolean; mustChooseAvatar?: boolean; nameRef?: (node: InputRef) => void }): JSX.Element {
  return (
    <>
      <FormField label={tr("teamEmployees.form.avatar")}>
        <EmployeeAvatarControl
          testID={`${props.testID}-avatar`}
          name={props.value.name}
          value={props.value.avatar}
          disabled={props.disabled}
          mustChoose={props.mustChooseAvatar}
          onChange={(avatar) => props.onChange({ avatar })}
        />
      </FormField>
      <FullDivider />
      <FormField label={tr("teamEmployees.form.name")}>
        <FormInput
          testID={`${props.testID}-name`}
          label={tr("teamEmployees.form.name")}
          value={props.value.name}
          placeholder={tr("teamEmployees.form.namePlaceholder")}
          disabled={props.disabled}
          error={props.nameTaken || props.value.name.length > EMP_NAME_MAX}
          inputRef={props.nameRef}
          onChange={(name) => props.onChange({ name })}
          onBlur={props.onBlur}
        />
        <FieldError text={props.nameTaken ? trVars("teamEmployees.form.nameTaken", { name: props.value.name.trim() }) : null} />
        <LengthNote value={props.value.name} max={EMP_NAME_MAX} tooLong={trVars("teamEmployees.form.nameTooLong", { max: EMP_NAME_MAX })} />
      </FormField>
      <FullDivider />
      <FormField label={tr("teamEmployees.form.description")} hint={tr("teamEmployees.form.descriptionHint")}>
        <FormInput
          testID={`${props.testID}-desc`}
          label={tr("teamEmployees.form.description")}
          value={props.value.description}
          placeholder={tr("teamEmployees.form.descriptionPlaceholder")}
          height={60}
          disabled={props.disabled}
          error={props.value.description.length > EMP_DESC_MAX}
          onChange={(description) => props.onChange({ description })}
          onBlur={props.onBlur}
        />
        <LengthNote value={props.value.description} max={EMP_DESC_MAX} tooLong={trVars("teamEmployees.form.descriptionTooLong", { max: EMP_DESC_MAX })} />
      </FormField>
    </>
  );
}

/** What an empty talk with the employee shows: its own proposals, or the built-in ones. */
const shownStarters = (starters: readonly TeamEmployeeStarter[]): string[] => {
  const own = starters.filter((starter) => starter.label.trim() && starter.prompt.trim()).slice(0, EMP_MAX_STARTERS);
  return own.length > 0 ? own.map((starter) => starter.label.trim()) : FALLBACK_STARTERS.map((key) => tr(`teamChat.starters.${key}.label`));
};

export function StarterFields(props: FieldsProps): JSX.Element {
  const starters = () => props.value.starters;
  const change = (at: number, patch: Partial<TeamEmployeeStarter>): void =>
    props.onChange({ starters: starters().map((starter, index) => (index === at ? { ...starter, ...patch } : starter)) });
  return (
    <FormField testID={`${props.testID}-starters`} label={tr("teamEmployees.form.starters")} hint={tr("teamEmployees.form.startersHint")} stack>
      <View style={{ gap: SPACE["2"] }}>
        <Each of={starters()} key="index">
          {(starter, index) => (
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <FormInput
                  testID={`${props.testID}-starter-label-${index()}`}
                  small
                  label={tr("teamEmployees.form.starterLabel")}
                  placeholder={tr("teamEmployees.form.starterLabel")}
                  maxLength={80}
                  disabled={props.disabled}
                  value={starter().label}
                  onChange={(label) => change(index(), { label })}
                  onBlur={props.onBlur}
                />
                <FormInput
                  testID={`${props.testID}-starter-prompt-${index()}`}
                  height={58}
                  label={tr("teamEmployees.form.starterPrompt")}
                  placeholder={tr("teamEmployees.form.starterPrompt")}
                  maxLength={4000}
                  disabled={props.disabled}
                  value={starter().prompt}
                  onChange={(prompt) => change(index(), { prompt })}
                  onBlur={props.onBlur}
                />
              </View>
              <If when={!props.disabled}>
                <RoundIconButton
                  testID={`${props.testID}-starter-del-${index()}`}
                  icon="trash-2"
                  iconSize={13}
                  label={tr("teamEmployees.form.starterRemove")}
                  onPress={() => props.onChange({ starters: starters().filter((_, at) => at !== index()) })}
                />
              </If>
            </View>
          )}
        </Each>
        <If when={!props.disabled && starters().length < EMP_MAX_STARTERS}>
          <View style={{ flexDirection: "row" }}>
            <PillButton
              testID={`${props.testID}-add-starter`}
              size="xs"
              icon="plus"
              label={tr("teamEmployees.form.starterAdd")}
              onPress={() => props.onChange({ starters: [...starters(), { label: "", prompt: "" }] })}
            />
          </View>
        </If>
        <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderStyle: "dashed", borderColor: paint.border(), paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2.5"], gap: 6 }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{tr("teamEmployees.form.startersPreview")}</Text>
          <Each of={shownStarters(starters())} key="index">
            {(label) => (
              <View style={{ height: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: SPACE["2"] }}>
                <Icon name="message-square-text" size={16} color={paint.secondary()} />
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{label()}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </FormField>
  );
}

/** Skills of the space the new employee gets from the start. */
export function SkillChoice(props: { testID: string; selected: readonly string[]; onChange: (ids: string[]) => void }): JSX.Element {
  const query = signal("");
  const found = () => {
    const asked = query().trim();
    return spaceSkills().filter((skill) => !asked || matchesText(skill.name, asked) || matchesText(skill.description, asked));
  };
  const toggle = (id: string): void => props.onChange(props.selected.includes(id) ? props.selected.filter((other) => other !== id) : [...props.selected, id]);
  return (
    <FormField testID={`${props.testID}-skills-section`} label={tr("teamEmployees.form.skills")} stack>
      <If when={spaceSkills().length > 0} else={<Hint size={FONT["13"]} text={tr("teamEmployees.form.skillsEmpty")} />}>
        <View style={{ gap: SPACE["2"] }}>
          <SearchField testID={`${props.testID}-skill-search`} value={query()} placeholder={tr("teamEmployees.form.skillSearch")} onChange={(value) => query.set(value)} />
          <Scroll style={{ maxHeight: 256, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }}>
            <Each of={found()} key={(skill) => skill.id}>
              {(skill, index) => {
                const on = () => props.selected.includes(skill().id);
                return (
                  <>
                    <If when={index() > 0}>
                      <FullDivider />
                    </If>
                    {/* The switch stands beside the button: inside it, one press would count for both. */}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingRight: SPACE["3"] }}>
                      <Button
                        onPress={() => toggle(skill().id)}
                        hoverStyle={{ backgroundColor: paint.hover() }}
                        style={{ flex: 1, minWidth: 0, alignItems: "stretch", paddingLeft: SPACE["3"], paddingVertical: SPACE["2.5"] }}
                      >
                        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{skill().name}</Text>
                        <If when={skill().description}>
                          {(text) => <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>}
                        </If>
                      </Button>
                      <AppSwitch testID={`${props.testID}-skill-toggle-${skill().id}`} checked={on()} accessibilityLabel={skill().name} onChange={() => toggle(skill().id)} />
                    </View>
                  </>
                );
              }}
            </Each>
            <If when={found().length === 0}>
              <View style={{ alignItems: "center", paddingVertical: SPACE["4"] }}>
                <Hint size={FONT["13"]} text={tr("teamEmployees.form.skillNoMatch")} />
              </View>
            </If>
          </Scroll>
        </View>
      </If>
    </FormField>
  );
}

/** Engine, model, effort, and how many runs may go on at once. */
export function RunFields(props: FieldsProps): JSX.Element {
  // What is typed is kept as it is, so that a wrong number can be seen and corrected.
  const typed = signal<string | null>(null);
  const shown = () => {
    const own = typed();
    const now = props.value.max_concurrent;
    return own !== null && (Number.isNaN(now) || Number(own) === now) ? own : String(now);
  };
  return (
    <>
      <RuntimeFields
        testID={props.testID}
        disabled={props.disabled}
        value={{ engine: props.value.engine, model: props.value.model, effort: props.value.effort }}
        onChange={(runtime) => props.onChange({ engine: runtime.engine, model: runtime.model, effort: runtime.effort })}
      />
      <FullDivider />
      <FormField label={tr("teamEmployees.form.concurrency")} hint={tr("teamEmployees.settings.concurrencyHint")}>
        <View style={{ alignItems: "flex-end" }}>
          <FormInput
            testID={`${props.testID}-concurrency`}
            small
            width={96}
            label={tr("teamEmployees.form.concurrency")}
            disabled={props.disabled}
            error={!concurrencyValid(props.value.max_concurrent)}
            value={shown()}
            onChange={(text) => {
              typed.set(text);
              const number = text.trim() ? Number(text) : Number.NaN;
              props.onChange({ max_concurrent: Number.isInteger(number) ? number : Number.NaN });
            }}
            onBlur={props.onBlur}
          />
          <FieldError
            text={
              concurrencyValid(props.value.max_concurrent)
                ? null
                : trVars("teamEmployees.form.concurrencyRange", { min: EMP_MIN_CONCURRENT, max: EMP_MAX_CONCURRENT })
            }
          />
        </View>
      </FormField>
    </>
  );
}

const TOOL_NAME: Record<EmployeeTool, string> = {
  memory_enabled: "teamEmployees.form.memory",
  ssh_enabled: "teamEmployees.form.sshTool",
  docs_enabled: "teamEmployees.form.docsTool",
  host_enabled: "teamEmployees.form.hostTool",
};

export function ToolFields(props: FieldsProps): JSX.Element {
  return (
    <Each of={EMPLOYEE_TOOLS} key={(tool) => tool}>
      {(tool, index) => (
        <>
          <If when={index() > 0}>
            <FullDivider />
          </If>
          <SwitchRow
            switchTestID={`${props.testID}-tool-${tool()}`}
            label={tr(TOOL_NAME[tool()])}
            hint={tool() === "host_enabled" ? tr("teamEmployees.form.hostToolHint") : undefined}
            checked={props.value[tool()]}
            disabled={props.disabled}
            onChange={(on) => props.onChange({ [tool()]: on })}
          />
        </>
      )}
    </Each>
  );
}

export const ACCESS_ICON: Record<EmployeeAccess, IconName> = { private: "lock", members: "users", space: "globe" };

/** Three choices; people are picked below when it is for some of them. The owner may always use it and is not listed. */
export function AccessFields(props: FieldsProps & { ownerId?: string }): JSX.Element {
  const people = () => spaceMembers().filter((member) => member.kind !== "ai" && member.user_id !== props.ownerId);
  const picked = () => props.value.access_members;
  return (
    <View role="radiogroup" accessibilityLabel={tr("teamEmployees.form.access")}>
      <Each of={EMPLOYEE_ACCESS} key={(level) => level}>
        {(level, index) => {
          const on = () => props.value.access === level();
          return (
            <>
              <If when={index() > 0}>
                <FullDivider />
              </If>
              <Button
                testID={`${props.testID}-access-${level()}`}
                role="radio"
                accessibilityState={{ checked: on() }}
                disabled={props.disabled}
                onPress={() => props.onChange({ access: level() })}
                hoverStyle={props.disabled ? undefined : { backgroundColor: paint.hover() }}
                style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], opacity: props.disabled ? 0.6 : 1 }}
              >
                <View
                  style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: on() ? paint.primary() : paint.secondary(), alignItems: "center", justifyContent: "center" }}
                >
                  <If when={on()}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: paint.primary() }} />
                  </If>
                </View>
                <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
                  <Icon name={ACCESS_ICON[level()]} size={15} color={paint.secondary()} />
                </View>
                <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamEmployees.access.${level()}`)}</Text>
              </Button>
            </>
          );
        }}
      </Each>
      <If when={props.value.access === "members"}>
        <FullDivider />
        <View testID={`${props.testID}-access-members`} style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], gap: SPACE["2"] }}>
          <If when={people().length > 0} else={<Hint text={tr("teamEmployees.access.noMembers")} />}>
            <Hint text={tr("teamEmployees.access.pickMembers")} />
            <Scroll style={{ maxHeight: 240 }}>
              <Each of={people()} key={(member) => member.user_id}>
                {(member) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                    <TeamAvatarBadge size={20} kind="member" name={member().display_name || member().username} avatar={member().avatar} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Checkbox
                        testID={`${props.testID}-access-member-${member().user_id}`}
                        label={member().display_name || member().username}
                        disabled={props.disabled}
                        checked={picked().includes(member().user_id)}
                        onChange={(on) => props.onChange({ access_members: on ? [...picked(), member().user_id] : picked().filter((id) => id !== member().user_id) })}
                      />
                    </View>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>
        </View>
      </If>
    </View>
  );
}
