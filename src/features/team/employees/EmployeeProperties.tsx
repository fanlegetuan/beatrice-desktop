/**
 * [INPUT]:  A digital employee and what it is doing.
 * [OUTPUT]: The column at the right of its page: state, owner, model, who may use it, its last week, and what it can. Rows with
 *           an arrow lead to the page where that is changed.
 * [POS]:    `src/features/team/employees/`. Upstream: `pages/EmployeeDetailPage.tsx` (`Properties`).
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { tr, trCount, trVars } from "../../../i18n";
import { employeeActivityRows } from "../../../state/settingsWaveDStore";
import { employeeBoundSkillsById } from "../../../state/teamP1Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { Hint, paint } from "../../settings/SettingsKit";
import { formatCreatedDate } from "../EmployeeListControls";
import { TeamAvatarBadge } from "../TeamNavBits";
import { buildEmployeeActivityMap, engineDisplayLabel, isEmployeeArchived, windowSummary, type EmployeeDetailTab } from "../employeesChatModel";
import { ACCESS_ICON } from "./EmployeeFields";
import { toneColor } from "./EmployeeRuns";
import { workload } from "./employeeActions";
import { workloadText, type Workload } from "./runModel";

export const loadColor = (load: Workload): string => (load.state === "working" ? toneColor("orange") : load.state === "queued" ? paint.tertiary() : paint.secondary());

function Part(props: { title: string; children?: JSX.Element }): JSX.Element {
  const open = signal(true);
  return (
    <View style={{ gap: 2 }}>
      <Button
        accessibilityState={{ expanded: open() }}
        onPress={() => open.set(!open())}
        hoverStyle={{ backgroundColor: paint.hover() }}
        style={{ minHeight: 36, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
      >
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: open() ? paint.primary() : paint.secondary() }}>{props.title}</Text>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
      </Button>
      <If when={open()}>{props.children}</If>
    </View>
  );
}

function Line(props: { label: string; onPress?: () => void; testID?: string; children?: JSX.Element }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      disabled={!props.onPress}
      onPress={props.onPress}
      hoverStyle={props.onPress ? { backgroundColor: paint.hover() } : undefined}
      style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
    >
      <Text style={{ width: 88, flexShrink: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{props.label}</Text>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>{props.children}</View>
      <If when={props.onPress}>
        <Icon name="chevron-right" size={12} color={paint.tertiary()} />
      </If>
    </Button>
  );
}

function Value(props: { text: string; quiet?: boolean }): JSX.Element {
  return <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: props.quiet ? paint.secondary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.text}</Text>;
}

const TOOLS = [
  ["memory_enabled", "memory"],
  ["ssh_enabled", "ssh"],
  ["docs_enabled", "docs"],
  ["host_enabled", "host"],
  ["allow_manage_employees", "manage"],
] as const;

export function EmployeeProperties(props: { employee: TeamEmployeeDetail; onOpen: (tab: EmployeeDetailTab) => void }): JSX.Element {
  const employee = () => props.employee;
  const load = () => workload(employee().id);
  const week = () => windowSummary(buildEmployeeActivityMap(employeeActivityRows()).get(employee().id), 7);
  const skills = () => employeeBoundSkillsById()[employee().id]?.length ?? employee().skills?.length ?? 0;
  const tools = () => TOOLS.filter(([key]) => employee()[key]).map(([, name]) => tr(`teamEmployees.detail.toolShort.${name}`)).join(" · ");
  const access = () => employee().access ?? "space";
  return (
    <View testID="team-emp-properties" style={{ gap: SPACE["3"], padding: SPACE["3"] }}>
      <Part title={tr("teamEmployees.detail.properties")}>
        <Line label={tr("teamEmployees.detail.status")}>
          <If when={!isEmployeeArchived(employee())} else={<Value text={tr("teamEmployees.archived")} />}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: loadColor(load()) }} />
            <Value text={workloadText(load())} />
            <Value quiet text={`· ${trVars("teamEmployees.detail.limit", { n: employee().max_concurrent ?? 6 })}`} />
          </If>
        </Line>
        <Line label={tr("teamEmployees.detail.owner")}>
          <If when={employee().owner_name} else={<Value text="—" />}>
            {(name) => (
              <>
                <TeamAvatarBadge size={20} kind="member" name={name()} />
                <Value text={name()} />
              </>
            )}
          </If>
        </Line>
        <Line testID="team-emp-prop-model" label={tr("teamEmployees.form.model")} onPress={() => props.onOpen("general")}>
          <Value text={`${engineDisplayLabel(employee().engine)} · ${employee().model}`} />
        </Line>
        <Line label={tr("teamEmployees.form.effort")} onPress={() => props.onOpen("general")}>
          <Value text={employee().effort ? tr(`effortLevels.${employee().effort}`, employee().effort) : "—"} />
        </Line>
        <Line testID="team-emp-prop-access" label={tr("teamEmployees.tabs.access")} onPress={() => props.onOpen("access")}>
          <Icon name={ACCESS_ICON[access()]} size={12} color={paint.secondary()} />
          <Value quiet text={tr(`teamEmployees.access.${access()}`)} />
        </Line>
        <Line label={tr("teamEmployees.detail.week")}>
          <Value text={trCount("teamEmployees.detail.runCount", week().runs)} />
          <If when={week().rate !== null}>
            <Value quiet text={`· ${trVars("teamEmployees.detail.success", { rate: week().rate ?? 0 })}`} />
          </If>
        </Line>
        <Line label={tr("teamEmployees.detail.created")}>
          <Value text={formatCreatedDate(employee().created_at)} />
          <If when={employee().number}>{(number) => <Value quiet text={`· ${tr("teamEmployees.detail.number")} ${number()}`} />}</If>
        </Line>
        <View style={{ height: 1, marginVertical: SPACE["1"], backgroundColor: paint.border() }} />
        <Button
          testID="team-emp-prop-all"
          onPress={() => props.onOpen("general")}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ height: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
        >
          <Icon name="settings-2" size={14} color={paint.tertiary()} />
          <View style={{ flex: 1 }}>
            <Hint text={tr("teamEmployees.detail.allSettings")} color={paint.primary()} />
          </View>
          <Icon name="chevron-right" size={12} color={paint.tertiary()} />
        </Button>
      </Part>
      <Part title={tr("teamEmployees.tabs.capabilities")}>
        <Line testID="team-emp-prop-skills" label={tr("teamEmployees.form.skills")} onPress={() => props.onOpen("skills")}>
          <Value quiet={skills() === 0} text={skills() ? trCount("teamEmployees.detail.skillCount", skills()) : tr("teamEmployees.detail.noSkills")} />
        </Line>
        <Line testID="team-emp-prop-tools" label={tr("teamEmployees.tabs.tools")} onPress={() => props.onOpen("tools")}>
          <Value quiet={!tools()} text={tools() || tr("teamEmployees.detail.noTools")} />
        </Line>
      </Part>
    </View>
  );
}
