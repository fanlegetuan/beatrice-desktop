/**
 * Deterministic Visual Parity Fixture Seeder for Beatrice NSH (P0).
 *
 * Reads the exact same single-source-of-truth `parity-fixtures.json` used by
 * `deterministic parity fixture data`, ensuring 100% identical data,
 * timestamps, sidebar/RSB states, and empty/populated variants on both engines
 * without altering production Demo fixtures (`src/transport/mockScenario.ts`)
 * or breaking any existing functional test.
 */
import parityData from "./parity-fixtures.json";
import { setAppLocale } from "../../i18n";
import {
  activeIssueId,
  activeSessionId,
  activeSpaceId,
  activeTeamNav,
  activeWorkspaceId,
  appMode,
  closeSettings,
  connectionMode,
  credentials,
  issuesById,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  loginCpUrl,
  messagesBySession,
  quotaStatus,
  rightSidebarOpen,
  rightSidebarTab,
  sessions,
  settingsTab,
  spaces,
  teamInbox,
  workspaces,
} from "../../state/appStore";
import {
  automationTemplates,
  homeUsageDashboardCollapsed,
  homeUsageDashboardEnabled,
  pluginsByEngine,
  soloAutomations,
  soloView,
} from "../../state/m3Store";
import { schedulerRuns } from "../../state/schedulerHostStore";
import { claudeSubUsage } from "../../state/p2NodeStore";
import { employeeRunCounts } from "../../state/settingsWaveDStore";
import {
  spaceUsageError,
  spaceUsageLoading,
  spaceUsageOverview,
  spaceUsageUpdatedAt,
} from "../../state/teamP1Store";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import {
  activeChatId,
  chatMessagesById,
  issueViewMode,
  myIssues,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  teamChats,
} from "../../state/teamStore";
import { setSpaceCatalog } from "../../team/spaceCatalog";
import { applyThemeById, wallpaperMode } from "../../theme/themeStore";
import { registerDemoRuntimeData } from "../../transport/demoDefaults";
import {
  DEMO_FILE_CONTENTS,
  DEMO_FS_TREE,
  DEMO_REVIEW_EVIDENCE,
  DEMO_STREAM_REPLY,
} from "../../transport/mockScenario";
import type {
  SoloMessage,
  SoloSessionItem,
  TeamEmployeeDetail,
  TeamGoalItem,
  TeamInboxEntry,
  TeamIssueDetail,
  TeamIssueSummary,
  TeamProjectDetail,
} from "../../transport/types";

export type ParityFixtureKind = "login" | "populated" | "empty" | "markdown";

export function applyVisualParityFixture(
  kind: ParityFixtureKind,
  themeId: "cindy-light" | "cindy-dark" = "cindy-light",
): void {
  setAppLocale("zh-CN");
  applyThemeById(themeId);
  wallpaperMode.set("off");
  leftSidebarCollapsed.set(false);
  leftSidebarRail.set(false);
  leftSidebarWidth.set(260);
  rightSidebarOpen.set(false);
  rightSidebarTab.set("diff");
  closeSettings();
  settingsTab.set("appearance");
  homeUsageDashboardEnabled.set(false);
  homeUsageDashboardCollapsed.set(true);
  quotaStatus.set(null);
  claudeSubUsage.set(null);
  loginCpUrl.set(parityData.login.controlPlaneUrl);

  if (kind === "login") {
    credentials.set(null);
    return;
  }

  const fixedTs = parityData.fixedTs;
  const fixedIso = parityData.fixedIso;
  const isEmpty = kind === "empty";
  const isMarkdown = kind === "markdown";

  registerDemoRuntimeData({
    fileContents: DEMO_FILE_CONTENTS,
    fsTree: DEMO_FS_TREE,
    reviewEvidence: DEMO_REVIEW_EVIDENCE,
    streamReply: DEMO_STREAM_REPLY,
  });
  connectionMode.set("demo");
  credentials.set({
    controlPlaneUrl: parityData.login.controlPlaneUrl,
    userId: parityData.user.id,
    username: parityData.user.username,
    displayName: parityData.user.displayName,
    nodeId: "node-parity-01",
    nodeUrl: "https://node-demo.beatrice.local",
    nodeAccessToken: "parity-token",
    nodeExpiresAt: fixedTs + 86_400_000,
  });

  workspaces.set([
    {
      id: parityData.workspace.id,
      name: parityData.workspace.name,
      kind: "awb",
      rootUri: parityData.workspace.rootUri,
      updatedAt: fixedTs,
    },
  ]);
  activeWorkspaceId.set(parityData.workspace.id);

  const mappedSessions: SoloSessionItem[] = isEmpty
    ? [
        {
          id: "sess-demo-2",
          workspaceId: parityData.workspace.id,
          title: "新建对话",
          engine: "claude-code",
          model: "claude-sonnet-4-6",
          effort: "medium",
          permissionMode: "default",
          pinned: false,
          updatedAt: fixedTs,
        },
      ]
    : isMarkdown
      ? [
          {
            id: parityData.markdownAudit.textSessionId,
            workspaceId: parityData.workspace.id,
            title: parityData.markdownAudit.textTitle,
            engine: "claude-code",
            model: "claude-sonnet-4-6",
            effort: "medium",
            permissionMode: "default",
            pinned: false,
            updatedAt: fixedTs,
          },
          {
            id: parityData.markdownAudit.blocksSessionId,
            workspaceId: parityData.workspace.id,
            title: parityData.markdownAudit.blocksTitle,
            engine: "claude-code",
            model: "claude-sonnet-4-6",
            effort: "medium",
            permissionMode: "default",
            pinned: false,
            updatedAt: fixedTs - 1_800_000,
          },
        ]
      : parityData.sessions.map((s) => ({
          id: s.id,
          workspaceId: parityData.workspace.id,
          title: s.title,
          engine: s.engine as "claude-code" | "codex",
          model: s.model,
          effort: "medium",
          // Align with locked Electron baseline (`solo-plan-1440x900.png` shows orthogonal
          // `permissionMode: "default"` + `planModeEnabled: true` banner, matching upstream ChatInput.tsx:508).
          permissionMode:
            s.permissionMode === "plan"
              ? ("default" as const)
              : (s.permissionMode as SoloSessionItem["permissionMode"]),
          ...(s.permissionMode === "plan" ? { planModeEnabled: true } : {}),
          pinned: s.pinned,
          updatedAt: fixedTs + s.updatedOffsetMs,
        }));
  sessions.set(mappedSessions);
  activeSessionId.set(
    isEmpty
      ? "sess-demo-2"
      : isMarkdown
        ? parityData.markdownAudit.textSessionId
        : "sess-demo-1",
  );

  const mappedMsgs: Record<string, SoloMessage[]> = {};
  if (isEmpty) {
    mappedMsgs["sess-demo-2"] = [];
  } else if (isMarkdown) {
    mappedMsgs[parityData.markdownAudit.textSessionId] = [
      {
        id: "md-t-u1",
        sessionId: parityData.markdownAudit.textSessionId,
        role: "user",
        content: parityData.markdownAudit.textPrompt,
        createdAt: fixedTs - 60_000,
      },
      {
        id: "md-t-a1",
        sessionId: parityData.markdownAudit.textSessionId,
        role: "assistant",
        content: parityData.markdownAudit.textContent,
        createdAt: fixedTs - 30_000,
      },
    ];
    mappedMsgs[parityData.markdownAudit.blocksSessionId] = [
      {
        id: "md-b-u1",
        sessionId: parityData.markdownAudit.blocksSessionId,
        role: "user",
        content: parityData.markdownAudit.blocksPrompt,
        createdAt: fixedTs - 60_000,
      },
      {
        id: "md-b-a1",
        sessionId: parityData.markdownAudit.blocksSessionId,
        role: "assistant",
        content: parityData.markdownAudit.blocksContent,
        createdAt: fixedTs - 30_000,
      },
    ];
  } else {
    for (const [sid, list] of Object.entries(parityData.messagesBySession)) {
      mappedMsgs[sid] = (list as Array<{
        id: string;
        role: "user" | "assistant";
        content: string;
        createdOffsetMs: number;
        inlinePlanTodos?: Array<{ id: string; content: string; status: "pending" | "in_progress" | "completed" }>;
        errorMessage?: string;
      }>).map((m) => ({
        id: m.id,
        sessionId: sid,
        role: m.role,
        content: m.content,
        createdAt: fixedTs + m.createdOffsetMs,
        ...(m.inlinePlanTodos ? { inlinePlanTodos: m.inlinePlanTodos } : {}),
        ...(m.errorMessage
          ? {
              errorRecord: {
                kind: "reply-error" as const,
                rawMessage: m.errorMessage,
                reason: "network",
              },
            }
          : {}),
      }));
    }
  }
  messagesBySession.set(mappedMsgs);

  soloAutomations.set(
    isEmpty
      ? []
      : parityData.automations.map((a) => ({
          id: a.id,
          name: a.name,
          workspaceUri: parityData.workspace.rootUri,
          engine: a.engine as "claude-code",
          mode: "agent",
          cron: a.cron,
          prompt: a.prompt,
          enabled: a.enabled,
          lastRunAt: fixedIso,
        })),
  );
  automationTemplates.set([]);
  schedulerRuns.set([]);

  pluginsByEngine.set({
    "claude-code": isEmpty ? [] : parityData.plugins.map((p) => ({ ...p })),
    codex: [],
  });

  // Team Space & catalog
  const spaceId = parityData.space.id;
  spaces.set([
    {
      id: spaceId,
      name: parityData.space.name,
      slug: parityData.space.slug,
      role: parityData.space.role,
      issue_prefix: parityData.space.prefix,
      unread_count: isEmpty ? 0 : parityData.teamInbox.length,
    },
  ]);
  activeSpaceId.set(spaceId);
  setSpaceCatalog(spaceId, {
    members: [{ id: parityData.user.id, name: parityData.user.displayName, display_name: parityData.user.displayName, role: "owner" }],
    employees: isEmpty
      ? []
      : parityData.teamEmployees.map((e) => ({ id: e.id, name: e.name, display_name: e.name, role: e.role, status: e.status })),
    squads: [],
    statuses: parityData.teamStatuses.map((st) => ({
      id: st.id,
      key: st.key,
      name: st.name,
      description: st.description,
      category: st.category,
      color: st.color,
      is_system: st.is_system,
      position: st.position,
    })),
    labels: [],
    projects: isEmpty ? [] : parityData.teamProjects.map((p) => ({ id: p.id, name: p.title, status: p.status })),
  });
  spaceStatuses.set(
    parityData.teamStatuses.map((st) => ({
      id: st.id,
      key: st.key,
      name: st.name,
      description: st.description,
      category: st.category,
      color: st.color,
      is_system: st.is_system,
      position: st.position,
    })),
  );

  const empName = (id: string) =>
    id === parityData.user.id
      ? parityData.user.displayName
      : parityData.teamEmployees.find((e) => e.id === id)?.name ?? id;

  const mappedEmployees: TeamEmployeeDetail[] = isEmpty
    ? []
    : parityData.teamEmployees.map((e) => ({
        id: e.id,
        name: e.name,
        display_name: e.name,
        engine: e.engine === "codex" ? "codex" : "claude-code",
        model: e.model,
        role: e.role,
        status: "idle",
        created_at: fixedIso,
        updated_at: fixedIso,
      }));
  spaceEmployees.set(mappedEmployees);

  const mappedProjects: TeamProjectDetail[] = isEmpty
    ? []
    : parityData.teamProjects.map((p) => ({
        id: p.id,
        name: p.title,
        status: p.status,
        priority: p.priority as TeamProjectDetail["priority"],
        lead_name: empName(p.lead_id),
        lead_type: "member",
        lead_id: p.lead_id,
        visibility: "workspace",
        open_issues: p.issue_count - p.done_count,
        issue_count: p.issue_count,
        done_count: p.done_count,
        cancelled_count: p.cancelled_count,
        resource_count: p.resource_count,
        created_at: fixedIso,
        last_activity_at: fixedIso,
        summary: p.description,
      }));
  spaceProjects.set(mappedProjects);

  // Keep populated fixture running ("进行中", 3/5) to match teamOrgPages / r20 / r21 interactive
  // pause/resume tests; note locked Electron baseline `team-goals-1440x900.png` showed "已暂停 / —"
  // solely because capture-electron.py:441-456 omitted `situation` & `evaluated` on the mock REST body.
  const mappedGoals: TeamGoalItem[] = isEmpty
    ? []
    : parityData.teamGoals.map((g) => ({
        id: g.id,
        title: g.title,
        status: g.status as TeamGoalItem["status"],
        paused: false,
        progress: g.progress,
        owner_name: empName(g.owner_id),
        owner_type: "employee",
        owner_id: g.owner_id,
        summary: g.description,
        evaluated: { met: 3, total: 5 },
        due_date: g.due_date,
        created_at: fixedIso,
        updated_at: fixedIso,
      }));
  spaceGoals.set(mappedGoals);

  const mappedIssues: TeamIssueSummary[] = isEmpty
    ? []
    : parityData.teamIssues.map((iss, idx) => ({
        id: iss.id,
        space_id: spaceId,
        identifier: iss.identifier,
        title: iss.title,
        description: iss.description,
        status_id: `st-${iss.status.replace("_", "-")}`,
        status_key: iss.status,
        status_name: iss.status_name,
        status_category: iss.status_category,
        priority: iss.priority as TeamIssueSummary["priority"],
        assignee_id: iss.assignee_id,
        assignee_type: iss.assignee_type as "member" | "employee",
        assignee_name: empName(iss.assignee_id),
        creator_id: parityData.user.id,
        creator_type: "member",
        project_id: iss.project_id,
        created_at: fixedIso,
        updated_at: fixedIso,
        position: idx + 1,
      }));
  spaceIssues.set(mappedIssues);
  myIssues.set(mappedIssues);
  issueViewMode.set("board");

  const detailMap: Record<string, TeamIssueDetail> = {};
  for (const iss of mappedIssues) {
    detailMap[iss.id] = {
      id: iss.id,
      space_id: spaceId,
      identifier: iss.identifier,
      title: iss.title,
      description: iss.description ?? "",
      status_id: iss.status_id,
      status_key: iss.status_key,
      status_name: iss.status_name,
      status_category: iss.status_category,
      priority: iss.priority,
      assignee_id: iss.assignee_id,
      assignee_type: iss.assignee_type,
      assignee_name: iss.assignee_name,
      creator_id: iss.creator_id,
      creator_type: "member",
      project_id: iss.project_id ?? null,
      created_at: fixedIso,
      updated_at: fixedIso,
      comments: [],
    };
  }
  issuesById.set(detailMap);
  activeIssueId.set("");

  const mappedInbox: TeamInboxEntry[] = isEmpty
    ? []
    : parityData.teamInbox.map((item) => ({
        id: item.id,
        issue_id: item.issue_id,
        title: item.issue_title,
        identifier: item.issue_identifier,
        status_name: "进行中",
        status_key: item.issue_status,
        status_category: "started",
        priority: "high",
        unread: item.unread,
        summary: item.body,
        updated_at: fixedIso,
        created_at: fixedIso,
        type: item.kind,
        actor_type: "employee",
        actor_id: "emp-1",
        actor_name: "Amadeus",
      }));
  teamInbox.set(mappedInbox);

  spaceAutopilots.set([]);
  spaceSquads.set([]);
  spaceSkills.set([]);
  teamChats.set([]);
  activeChatId.set("");
  chatMessagesById.set({});

  spaceUsageLoading.set(false);
  spaceUsageError.set(null);
  spaceUsageUpdatedAt.set(fixedTs);
  if (isEmpty) {
    spaceUsageOverview.set({
      daily: [],
      by_employee: [],
      by_squad: [],
      failures_daily: [],
      failures_by_employee: [],
      failed_runs: { runs: [], hidden: [] },
    });
    employeeRunCounts.set([]);
  } else {
    spaceUsageOverview.set(parityData.teamUsagePopulated);
    // Keep NSH-only 4th run-counts card hidden in visual parity screenshots so the 3 cards match Electron UsagePage 1:1
    // (production Demo mode still populates employeeRunCounts for App.test.tsx:706).
    employeeRunCounts.set([]);
  }

  appMode.set("solo");
  soloView.set("chat");
  activeTeamNav.set("inbox");
}
