import { View } from "nsh";
import { activeTeamNav } from "../../state/appStore";
import { selectedSkillId } from "../../state/teamStore";
import { SPACE } from "../../theme/scale";
import { employeePageOpen } from "../../state/employeePageStore";
import { TeamEmployeesView } from "./TeamEmployeesView";
import { TeamSkillsView } from "./TeamSkillsView";
import { TeamSquadsView } from "./TeamSquadsView";

/** Thin router delegating Team Employees (`M6:team/EmployeesPage`), Squads (`M6:team/SquadsPage`), and Skills (`M6:team/SkillsPage`). */
export function TeamAiDirectoryView(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const fullBleed = () =>
    (activeTeamNav() === "employees" && employeePageOpen()) ||
    (activeTeamNav() === "skills" && Boolean(selectedSkillId()));
  return (
    <View
      style={
        fullBleed()
          ? { flex: 1, minHeight: 0, minWidth: 0 }
          : { gap: SPACE["3.5"] }
      }
    >
      <If when={activeTeamNav() === "employees"}>
        <TeamEmployeesView cardStyle={props.cardStyle} />
      </If>
      <If when={activeTeamNav() === "squads"}>
        <TeamSquadsView />
      </If>
      <If when={activeTeamNav() === "skills"}>
        <TeamSkillsView cardStyle={props.cardStyle} inputStyle={props.inputStyle} />
      </If>
    </View>
  );
}
