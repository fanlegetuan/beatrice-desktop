/**
 * [INPUT]:  A digital employee.
 * [OUTPUT]: The issues it has to do, or those it made, as the issue pages list them.
 * [POS]:    `src/features/team/employees/`. Upstream: `pages/EmployeeDetailPage.tsx` (`WorkTab`).
 */
import { View, signal, untracked, type JSX } from "nsh";
import { tr } from "../../../i18n";
import { openCreateIssueDialog } from "../../../state/createIssueDialogStore";
import { SPACE } from "../../../theme/scale";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { SettledIssueList } from "../SettledIssueList";
import type { TabProps } from "./CapabilityTabs";
import { nameOf } from "./employeeDraft";

type Scope = "assigned" | "created";

export function WorkTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const scope = signal<Scope>("assigned");
  return (
    <View testID="team-emp-view-work" style={{ flex: 1, minHeight: 0, gap: SPACE["3"] }}>
      <View style={{ flexShrink: 0, flexDirection: "row" }}>
        <SettingsSegmentedControl
          ariaLabel={tr("teamEmployees.tabs.work")}
          value={scope()}
          options={(["assigned", "created"] as const).map((value) => ({ value, label: tr(`teamEmployees.work.${value}`), testID: `team-emp-work-scope-${value}` }))}
          onValueChange={(next) => scope.set(next)}
        />
      </View>
      {/* Each of the two starts without a search and without a selection. */}
      <Each of={[scope()]} key={(which) => which}>
        {(which) => {
          const made = untracked(which) === "created";
          return (
            <SettledIssueList
              testID="team-emp-work"
              view="employee"
              fixed={made ? "creator" : "assignee"}
              holds={(issue) => (made ? issue.creator_type === "employee" && issue.creator_id === id : issue.assignee_type === "employee" && issue.assignee_id === id)}
              empty={tr(`teamEmployees.work.empty.${made ? "created" : "assigned"}`)}
              onCreate={() => openCreateIssueDialog(made ? {} : { assigneeType: "employee", assigneeId: id, assigneeName: nameOf(props.employee) })}
            />
          );
        }}
      </Each>
    </View>
  );
}
