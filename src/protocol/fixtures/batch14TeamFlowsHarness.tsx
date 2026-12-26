/**
 * Real-UI test harness for Batch 14 T02 (Employee SSH + Issue Create pre-hint),
 * T03 (Comment mentions/outcomes/conclusions/reactions/immediate-send), and
 * T04 (5-section Goal Create/Detail + parent/child tree + Issue "所属目标" linkage).
 */
import { mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { IssuesBoardView } from "../../features/team/IssuesBoardView";
import { IssueDetailPane } from "../../features/team/IssueDetailPane";
import { TeamEmployeesView } from "../../features/team/TeamEmployeesView";
import { TeamGoalsView } from "../../features/team/TeamGoalsView";
import {
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  issuesById,
  openIssue,
  resetAccountScopedStores,
  spaces,
  sshHosts,
} from "../../state/appStore";
import { bumpAuthEpoch } from "../../state/authEpoch";
import { employeePageOpen } from "../../state/employeePageStore";
import {
  employeeSshById,
  selectedEmployeeId,
  spaceStatuses,
} from "../../state/teamSpaceSettingsStore";
import {
  runsByIssue,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
} from "../../state/teamStore";
import { selectedGoalDetailId } from "../../state/teamWaveCStore";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";

const panel = signal<"issues" | "detail" | "employees" | "goals">("issues");

function seedDemoTeamFixture(): void {
  bumpAuthEpoch();
  resetAccountScopedStores();
  connectionMode.set("demo");
  appMode.set("team");
  activeTeamNav.set("issues");
  credentials.set({
    controlPlaneUrl: "https://demo.local",
    userId: "usr-demo-1",
    username: "allen",
    displayName: "我",
    nodeId: "local",
    nodeUrl: "https://node.local",
    nodeAccessToken: "demo",
    nodeExpiresAt: Date.now() + 3_600_000,
  });
  spaces.set([
    { id: "sp-acc-a", name: "acc-Space-A", slug: "acc-a", issue_prefix: "ACCA", role: "owner" },
    { id: "sp-acc-b", name: "acc-Space-B", slug: "acc-b", issue_prefix: "ACCB", role: "owner" },
  ]);
  activeSpaceId.set("sp-acc-a");
  spaceStatuses.set([
    { id: "st-backlog", key: "backlog", name: "待规划", category: "unstarted", position: 0 },
    { id: "st-todo", key: "todo", name: "待办", category: "unstarted", position: 1 },
    { id: "st-prog", key: "in_progress", name: "进行中", category: "started", position: 2 },
    { id: "st-rev", key: "in_review", name: "待验收", category: "started", position: 3 },
  ]);
  spaceEmployees.set([
    {
      id: "emp-acc-1",
      name: "acc-员工小蓝",
      display_name: "acc-员工小蓝",
      role: "engineer",
      engine: "claude-code",
      status: "online",
      model: "claude-sonnet-4-6",
      max_concurrent: 2,
      description: "测试数字员工",
    },
  ]);
  spaceGoals.set([]);
  spaceIssues.set([
    {
      id: "iss-seed-1",
      space_id: "sp-acc-a",
      identifier: "ACCA-1",
      title: "acc-基础任务",
      status_key: "todo",
      status_name: "待办",
      status_category: "unstarted",
      priority: "medium",
      assignee_name: "我",
      creator_id: "usr-demo-1",
      creator_type: "member",
      goal_id: null,
      parent_issue_id: null,
      updated_at: "刚刚",
    },
  ]);
  issuesById.set({
    "iss-seed-1": {
      id: "iss-seed-1",
      space_id: "sp-acc-a",
      identifier: "ACCA-1",
      title: "acc-基础任务",
      description: "任务初始说明",
      status_key: "todo",
      status_name: "待办",
      status_category: "unstarted",
      priority: "medium",
      assignee_name: "我",
      creator_id: "usr-demo-1",
      creator_type: "member",
      goal_id: null,
      parent_issue_id: null,
      updated_at: "刚刚",
      comments: [],
    },
  });
  runsByIssue.set({});
  sshHosts.set([]);
  employeeSshById.set({});
  selectedEmployeeId.set("emp-acc-1");
  selectedGoalDetailId.set(null);
  activeIssueId.set("iss-seed-1");
}

function HarnessRoot() {
  const tokens = () => activeTheme().tokens;
  const cardStyle = () => ({
    padding: SPACE["3"],
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
  });
  const inputStyle = () => ({
    height: 30,
    paddingHorizontal: SPACE["2"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens().textPrimary),
  });

  const latestIssueSummary = () => {
    const latest = spaceIssues()[0];
    if (!latest) return "none";
    const runs = runsByIssue()[latest.id]?.length ?? 0;
    return `${latest.title}|st=${latest.status_key}|asg=${latest.assignee_name}|runs=${runs}|goal=${latest.goal_id ?? "none"}`;
  };

  return (
    <View testID="b14-team-harness" style={{ width: "100%", height: "100%", flexDirection: "column" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 4 }}>
        <Button
          testID="t-seed"
          onPress={() => {
            seedDemoTeamFixture();
            panel.set("issues");
          }}
        >
          <Text>Seed</Text>
        </Button>
        <Button testID="t-tab-issues" onPress={() => panel.set("issues")}>
          <Text>Issues</Text>
        </Button>
        <Button
          testID="t-tab-detail"
          onPress={() => {
            void openIssue("iss-seed-1");
            panel.set("detail");
          }}
        >
          <Text>Detail</Text>
        </Button>
        <Button testID="t-tab-employees" onPress={() => panel.set("employees")}>
          <Text>Employees</Text>
        </Button>
        <Button testID="t-tab-goals" onPress={() => panel.set("goals")}>
          <Text>Goals</Text>
        </Button>
        <Button
          testID="t-seed-goal-tree"
          onPress={() => {
            const g = spaceGoals()[0];
            if (!g) return;
            const parent = {
              id: "iss-goal-parent",
              space_id: "sp-acc-a",
              identifier: "ACCA-80",
              title: "目标父任务",
              status_key: "todo",
              status_name: "待办",
              status_category: "unstarted",
              priority: "medium" as const,
              assignee_name: "acc-员工小蓝",
              creator_id: "usr-demo-1",
              creator_type: "member" as const,
              goal_id: g.id,
              parent_issue_id: null,
              updated_at: "刚刚",
            };
            const child = {
              ...parent,
              id: "iss-goal-child",
              identifier: "ACCA-81",
              title: "目标子任务",
              parent_issue_id: parent.id,
            };
            spaceIssues.set([parent, child, ...spaceIssues()]);
            issuesById.set({
              ...issuesById(),
              [parent.id]: { ...parent, description: "父任务详情", comments: [] },
              [child.id]: { ...child, description: "子任务详情", comments: [] },
            });
          }}
        >
          <Text>SeedGoalTree</Text>
        </Button>
        <Text testID="t-summary">
          {`latest=${latestIssueSummary()}|empSsh=${(employeeSshById()["emp-acc-1"] ?? []).length}|mySsh=${sshHosts().length}|nav=${activeTeamNav()}|actIss=${activeIssueId()}|goalDet=${selectedGoalDetailId() ?? "none"}|cids=${(issuesById()["iss-seed-1"]?.comments ?? []).map((c) => c.id).join(",")}`}
        </Text>
      </View>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <If when={panel() === "issues"}>
          <IssuesBoardView />
        </If>
        <If when={panel() === "detail"}>
          <IssueDetailPane />
        </If>
        <If when={panel() === "employees"}>
          <If
            when={employeePageOpen()}
            else={
              <Scroll style={{ flex: 1 }}>
                <View style={{ padding: SPACE["3"] }}>
                  <TeamEmployeesView cardStyle={cardStyle} />
                </View>
              </Scroll>
            }
          >
            <TeamEmployeesView cardStyle={cardStyle} />
          </If>
        </If>
        <If when={panel() === "goals"}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ padding: SPACE["3"] }}>
              <TeamGoalsView cardStyle={cardStyle} inputStyle={inputStyle} />
            </View>
          </Scroll>
        </If>
      </View>
      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

mount(() => <HarnessRoot />);
