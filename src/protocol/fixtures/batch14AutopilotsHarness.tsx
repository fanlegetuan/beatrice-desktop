/**
 * Real-UI test harness for Batch 14 A04 (D-375 wide/narrow 1400x900 vs 900x800,
 * D-1863 live SSE autopilot pause <=1.5s, D-1867 live SSE wakeup created <=1.5s without tab switch)
 * and A01/A02 (AutomationsView AWB <-> SSH bidirectional + edit syntax error).
 */
import { host, mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { AutomationsView } from "../../features/solo/AutomationsView";
import { TeamAutopilotsView } from "../../features/team/TeamAutopilotsView";
import {
  activeSessionId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  resetAccountScopedStores,
  spaces,
  workspaces,
} from "../../state/appStore";
import { bumpAuthEpoch } from "../../state/authEpoch";
import { soloAutomations, soloView } from "../../state/m3Store";
import {
  resetSchedulerHostState,
  schedulerRuns,
} from "../../state/schedulerHostStore";
import {
  bumpWakeupsRefreshRev,
  refreshSpaceAutopilotsAction,
  spaceAutopilots,
} from "../../state/teamStore";
import { createTeamSseDispatcher, type TeamSseDispatcher } from "../../state/teamSseDispatcher";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";

const modePanel = signal<"team-ap" | "solo-auto">("team-ap");
let mockAutopilotsState = [
  {
    id: "ap-annual",
    title: "acc-年度巡检自动化",
    status: "active",
    execution_mode: "run_only",
    assignee_type: "employee",
    assignee_id: "emp-1",
    assignee_name: "acc-数字员工A",
    triggers: [{ kind: "schedule", cron_expression: "0 9 1 1 *", timezone: "Asia/Shanghai" }],
    next_run_at: "2027-01-01T01:00:00Z", // 2027-01-01 09:00 Asia/Shanghai
    created_at: "2026-10-25T21:49:00Z", // 2026-10-26 05:49 Asia/Shanghai
    last_run_status: "idle",
    can_write: true,
  },
];
let mockWakeupsState = [
  {
    id: "wk-annual",
    issue_id: "iss-wk-1",
    issue_identifier: "ACC-11",
    issue_title: "年度合规检查",
    employee_id: "emp-1",
    employee_name: "acc-数字员工A",
    kind: "cron",
    cron_expression: "0 9 1 1 *",
    timezone: "Asia/Shanghai",
    group: "active",
    enabled: true,
    next_fire_at: "2027-01-01T01:00:00Z",
    instruction: "每年元旦检查",
  },
  {
    id: "wk-hourly",
    issue_id: "iss-wk-2",
    issue_identifier: "ACC-12",
    issue_title: "小时巡检",
    employee_id: "emp-1",
    employee_name: "acc-数字员工A",
    kind: "every",
    interval_seconds: 3600,
    timezone: "Asia/Shanghai",
    group: "active",
    enabled: true,
    next_fire_at: "2026-12-20T02:00:00Z",
    instruction: "每小时唤醒巡检",
  },
];

let sseDispatcher: TeamSseDispatcher | null = null;
const sseCalls = signal(0);
let holdSyntaxRpc = false;
let resolveHeldSyntax: (() => void) | null = null;
const syntaxCalls = signal(0);

function jsonResp(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  if (path.includes("/rpc") && typeof init?.body === "string") {
    const body = JSON.parse(init.body) as { method?: string };
    if (body.method === "workspace_exec_syntax") {
      syntaxCalls.set(syntaxCalls() + 1);
      if (holdSyntaxRpc) {
        await new Promise<void>((resolve) => {
          resolveHeldSyntax = resolve;
        });
      }
      return jsonResp({ jsonrpc: "2.0", id: 1, result: { exitCode: 0, stderr: "", timedOut: false } });
    }
  }
  if (path.includes("/autopilots")) {
    return jsonResp({ autopilots: mockAutopilotsState });
  }
  if (path.includes("/wakeups")) {
    return jsonResp({
      wakeups: mockWakeupsState,
      total: mockWakeupsState.length,
      counts: {
        active: mockWakeupsState.filter((w) => w.group === "active").length,
        paused: mockWakeupsState.filter((w) => w.group === "paused").length,
        ended: mockWakeupsState.filter((w) => w.group === "ended").length,
      },
    });
  }
  return jsonResp({ ok: true });
}) as typeof fetch;

function seedTeamA04(twoAutopilots = false): void {
  bumpAuthEpoch();
  resetAccountScopedStores();
  const creds = {
    controlPlaneUrl: "https://cp.local.test",
    userId: "u-a04",
    username: "a04",
    displayName: "A04",
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: "tok-a04",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  connectionMode.set("real");
  credentials.set(creds);
  appMode.set("team");
  activeTeamNav.set("autopilots");
  spaces.set([{ id: "sp-a04", name: "acc-A04", slug: "acc-a04", issue_prefix: "ACC", role: "owner" }]);
  activeSpaceId.set("sp-a04");

  mockAutopilotsState = [
    {
      id: "ap-annual",
      title: "acc-年度巡检自动化",
      status: "active",
      execution_mode: "run_only",
      assignee_type: "employee",
      assignee_id: "emp-1",
      assignee_name: "acc-数字员工A",
      triggers: [{ kind: "schedule", cron_expression: "0 9 1 1 *", timezone: "Asia/Shanghai" }],
      next_run_at: "2027-01-01T01:00:00Z",
      created_at: "2026-10-25T21:49:00Z",
      last_run_status: "idle",
      can_write: true,
    },
    ...(twoAutopilots
      ? [
          {
            id: "ap-second",
            title: "acc-第二条自动化",
            status: "active",
            execution_mode: "create_issue",
            assignee_type: "employee",
            assignee_id: "emp-1",
            assignee_name: "acc-数字员工A",
            triggers: [{ kind: "schedule", cron_expression: "0 10 * * *", timezone: "Asia/Shanghai" }],
            next_run_at: "2026-12-20T02:00:00Z",
            created_at: "2026-10-25T21:49:00Z",
            last_run_status: "idle",
            can_write: true,
          },
        ]
      : []),
  ];
  mockWakeupsState = [
    {
      id: "wk-annual",
      issue_id: "iss-wk-1",
      issue_identifier: "ACC-11",
      issue_title: "年度合规检查",
      employee_id: "emp-1",
      employee_name: "acc-数字员工A",
      kind: "cron",
      cron_expression: "0 9 1 1 *",
      timezone: "Asia/Shanghai",
      group: "active",
      enabled: true,
      next_fire_at: "2027-01-01T01:00:00Z",
      instruction: "每年元旦检查",
    },
    {
      id: "wk-hourly",
      issue_id: "iss-wk-2",
      issue_identifier: "ACC-12",
      issue_title: "小时巡检",
      employee_id: "emp-1",
      employee_name: "acc-数字员工A",
      kind: "every",
      interval_seconds: 3600,
      timezone: "Asia/Shanghai",
      group: "active",
      enabled: true,
      next_fire_at: "2026-12-20T02:00:00Z",
      instruction: "每小时唤醒巡检",
    },
  ];

  void refreshSpaceAutopilotsAction(creds, "sp-a04");
  sseDispatcher?.dispose();
  sseDispatcher = createTeamSseDispatcher({
    getActiveSpaceId: () => activeSpaceId(),
    getShownIssueIds: () => [],
    getActiveChatId: () => "",
    getActiveRunId: () => null,
    appendRunMessages: () => {},
    onSessionRevoked: () => {},
    refreshQuotaAndSubscriptions: () => {},
    refreshPersonalUsage: () => {},
    refreshNodeUsage: () => {},
    refreshFeedbackUpdates: () => {},
    refreshModelCatalog: () => {},
    refreshSpaces: () => {},
    refreshCatalog: () => {},
    refreshInbox: () => {},
    refreshInboxUnreadSummary: () => {},
    refreshChatUnreadSummary: () => {},
    refreshTeamDomain: () => {},
    refreshAutopilots: (sp) => {
      sseCalls.set(sseCalls() + 1);
      const cur = credentials();
      if (cur) void refreshSpaceAutopilotsAction(cur, sp);
    },
    refreshWakeups: () => {
      sseCalls.set(sseCalls() + 1);
      bumpWakeupsRefreshRev();
    },
    refreshSpaceSettings: () => {},
    refreshSavedViews: () => {},
    refreshUsageOverview: () => {},
    refreshTemplates: () => {},
    refreshShareLinks: () => {},
    refreshIssueDetail: () => {},
    refreshIssueRuns: () => {},
    refreshChat: () => {},
    refreshProjectResourceFiles: () => {},
    refreshEmployeeRevisions: () => {},
    refreshGuestPortal: () => {},
  });
  modePanel.set("team-ap");
}

function seedSoloA01(): void {
  bumpAuthEpoch();
  resetAccountScopedStores();
  resetSchedulerHostState();
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("automations");
  workspaces.set([
    {
      id: "ws-awb",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: Date.now(),
    },
    {
      id: "ws-ssh",
      name: "ssh://dev-227/srv/beatrice",
      kind: "ssh",
      rootUri: "ssh://dev-227/srv/beatrice",
      updatedAt: Date.now(),
    },
  ]);
  soloAutomations.set([
    {
      id: "auto-existing-1",
      name: "acc-既有自动化",
      workspaceUri: "awb://beatrice-client-nsh",
      engine: "claude-code",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "每日巡检",
      enabled: true,
    },
  ]);
  schedulerRuns.set([
    {
      id: "srun-link-1",
      scheduleId: "auto-existing-1",
      scheduleName: "acc-既有自动化",
      mode: "agent",
      workspaceUri: "awb://beatrice-client-nsh",
      status: "queued",
      startedAt: Date.now(),
      sessionId: "sess-auto-linked",
      resolvedModel: "claude-sonnet-4-6",
      output: "Queued scheduled agent run",
    },
  ]);
  modePanel.set("solo-auto");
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

  return (
    <View testID="b14-auto-harness" style={{ width: "100%", height: "100%", flexDirection: "column" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 4 }}>
        <Button testID="a-seed-d375" onPress={() => seedTeamA04(false)}>
          <Text>Seed-D375</Text>
        </Button>
        <Button testID="a-seed-d1863" onPress={() => seedTeamA04(true)}>
          <Text>Seed-D1863</Text>
        </Button>
        <Button
          testID="a-sse-pause-first"
          onPress={() => {
            mockAutopilotsState = mockAutopilotsState.map((a) =>
              a.id === "ap-annual" ? { ...a, status: "paused" } : a,
            );
            sseDispatcher?.handle({
              type: "autopilot:updated",
              space_id: "sp-a04",
              payload: { autopilot_id: "ap-annual", status: "paused" },
            });
          }}
        >
          <Text>SSE-Pause</Text>
        </Button>
        <Button
          testID="a-sse-add-wakeup"
          onPress={() => {
            mockWakeupsState = [
              ...mockWakeupsState,
              {
                id: "wk-live-3",
                issue_id: "iss-wk-3",
                issue_identifier: "ACC-13",
                issue_title: "实时新增唤醒",
                employee_id: "emp-1",
                employee_name: "acc-数字员工A",
                kind: "every",
                interval_seconds: 1800,
                timezone: "Asia/Shanghai",
                group: "active",
                enabled: true,
                next_fire_at: "2026-12-20T03:00:00Z",
                instruction: "半小时巡检",
              },
            ];
            sseDispatcher?.handle({
              type: "wakeup:created",
              space_id: "sp-a04",
              payload: { wakeup_id: "wk-live-3", issue_id: "iss-wk-3" },
            });
          }}
        >
          <Text>SSE-Wakeup</Text>
        </Button>
        <Button testID="a-seed-solo" onPress={() => seedSoloA01()}>
          <Text>Seed-Solo</Text>
        </Button>
        <Button
          testID="a-seed-solo-held-syntax"
          onPress={() => {
            seedSoloA01();
            connectionMode.set("real");
            credentials.set({
              controlPlaneUrl: "https://cp.local.test",
              userId: "u-a02-race",
              username: "a02race",
              displayName: "A02Race",
              nodeId: "local",
              nodeUrl: "https://node.local.test",
              nodeAccessToken: "tok-race",
              nodeExpiresAt: Date.now() + 3_600_000,
            });
            holdSyntaxRpc = true;
            resolveHeldSyntax = null;
            syntaxCalls.set(0);
          }}
        >
          <Text>Seed-HeldSyntax</Text>
        </Button>
        <Button
          testID="a-release-held-syntax"
          onPress={() => {
            holdSyntaxRpc = false;
            resolveHeldSyntax?.();
            resolveHeldSyntax = null;
          }}
        >
          <Text>Rel-Syntax</Text>
        </Button>
        <Button
          testID="a-logout-race"
          onPress={() => {
            bumpAuthEpoch();
            resetAccountScopedStores();
          }}
        >
          <Text>Logout-Race</Text>
        </Button>
        <Text testID="a-summary">
          {`sse=${sseCalls()}|aps=${spaceAutopilots().length}|soloAutos=${soloAutomations().length}|syntax=${syntaxCalls()}|view=${soloView()}|sess=${activeSessionId()}`}
        </Text>
      </View>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <If when={modePanel() === "team-ap"}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ padding: SPACE["3"] }}>
              <TeamAutopilotsView cardStyle={cardStyle} inputStyle={inputStyle} />
            </View>
          </Scroll>
        </If>
        <If when={modePanel() === "solo-auto"}>
          <AutomationsView />
        </If>
      </View>
      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

function releaseHeldSyntaxNow(): void {
  holdSyntaxRpc = false;
  resolveHeldSyntax?.();
  resolveHeldSyntax = null;
}

function triggerLogoutRaceNow(): void {
  bumpAuthEpoch();
  resetAccountScopedStores();
}

host.on("releaseHeldSyntax", () => releaseHeldSyntaxNow());
host.on("logoutRace", () => triggerLogoutRaceNow());

mount(() => <HarnessRoot />);
