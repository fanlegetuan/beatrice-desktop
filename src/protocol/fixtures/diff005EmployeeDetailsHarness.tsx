/**
 * INPUT:  Seeded Team Employees dataset with 2 distinct owned employees (`emp-alpha` Claude Code,
 *         `emp-beta` Codex) and assigned issues for testing `DIFF-005` end-to-end.
 * OUTPUT: Headless UI E2E harness mounting production `<TeamEmployeesView />` + `<AppToastHost />`
 *         in Demo mode with reactive probe state for verifying avatar/name/blank-row clicks,
 *         all 5 detail tabs, employee switching, list return, and checkbox/menu non-navigation.
 * POS:    Test-only fixture for `src/protocol/diff005EmployeeDetails.test.ts`.
 */
import { mount, Scroll, signal, Text, View } from "nsh";
import { AppToastHost } from "../../components/ui";
import { TeamEmployeesView } from "../../features/team/TeamEmployeesView";
import {
  activeSpaceId,
  appMode,
  connectionMode,
  spaces,
} from "../../state/app/coreSignals";
import { employeePageOpen } from "../../state/employeePageStore";
import { selectedEmployeeId } from "../../state/teamSpaceSettingsStore";
import {
  spaceActiveRuns,
  spaceEmployees,
  spaceIssues,
  teamIssuesError,
  teamIssuesLoading,
} from "../../state/teamStore";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { RADIUS, SPACE } from "../../theme/scale";

initI18n();
initThemeSystem();

const stateTick = signal(0);

function seedEmployees(): void {
  const nowIso = new Date().toISOString();
  connectionMode.set("demo");
  appMode.set("team");
  spaces.set([
    {
      id: "space-diff005",
      name: "Engineering",
      slug: "engineering",
      role: "owner",
      issue_prefix: "ENG",
    },
  ]);
  activeSpaceId.set("space-diff005");
  selectedEmployeeId.set(null);
  teamIssuesError.set(null);
  teamIssuesLoading.set(false);
  spaceActiveRuns.set([]);
  spaceEmployees.set([
    {
      id: "emp-alpha",
      name: "小智研发官",
      display_name: "小智研发官",
      status: "online",
      role: "架构与全栈实现",
      description: "负责架构设计与代码落地",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      effort: "high",
      max_concurrent: 6,
      access: "space",
      owner_id: "usr-demo-1",
      owner_name: "Allen",
      is_owner: true,
      can_manage: true,
      can_invoke: true,
      instructions: "优先复用现有模块并输出完整验证报告。",
      starters: [{ label: "代码审查", prompt: "审查最新提交" }],
      number: 1,
      created_at: nowIso,
    },
    {
      id: "emp-beta",
      name: "代码审查官",
      display_name: "代码审查官",
      status: "online",
      role: "自动化测试与回归评审",
      description: "专注边界用例与回归质量把关",
      engine: "codex",
      model: "gpt-5.4",
      effort: "medium",
      max_concurrent: 4,
      access: "members",
      owner_id: "usr-demo-1",
      owner_name: "Allen",
      is_owner: true,
      can_manage: true,
      can_invoke: true,
      instructions: "逐行核对契约、边界和实测日志。",
      starters: [{ label: "回归审计", prompt: "运行边界审计" }],
      number: 2,
      created_at: nowIso,
    },
  ]);
  spaceIssues.set([
    {
      id: "iss-beta-1",
      identifier: "ENG-101",
      title: "验证数字员工详情五页签切换",
      status: "in_progress",
      status_name: "进行中",
      priority: "high",
      assignee_type: "employee",
      assignee_id: "emp-beta",
      creator_type: "user",
      creator_id: "usr-demo-1",
      updated_at: nowIso,
      created_at: nowIso,
    } as any,
  ]);
  stateTick.set(stateTick() + 1);
}

seedEmployees();

function probeJson(): string {
  stateTick();
  return JSON.stringify({
    selectedEmployeeId: selectedEmployeeId(),
    employeeCount: spaceEmployees().length,
  });
}

function Harness() {
  const tokens = () => activeTheme().tokens;
  const cardStyle = () => ({
    padding: SPACE["4"],
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
  });

  return (
    <View style={{ flex: 1, width: "100%", height: "100%", backgroundColor: themeColor("surface", tokens().surface) }}>
      <If
        when={employeePageOpen()}
        else={
          <Scroll style={{ flex: 1 }} contentStyle={{ padding: SPACE["4"] }}>
            <TeamEmployeesView cardStyle={cardStyle} />
          </Scroll>
        }
      >
        <TeamEmployeesView cardStyle={cardStyle} />
      </If>
      <AppToastHost />
      <Text testID="diff005-probe" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
