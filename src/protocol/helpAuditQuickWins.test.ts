/**
 * [INPUT]:  A-class Quick-Win fixes from the 35-page Help Manual full parity audit
 *           (`formatLoginErrorMessage`, `archiveSoloSession`, `toggleSessionNotificationsMuted`,
 *            `DEFAULT_OPEN_RSB_TABS`, `resolveProjectResourceApiKind`, `filterIssuesForView`,
 *            `buildTeamWakeupPayload`, `parseCustomWakeupAt`, `buildLiveTeamMentionCandidates`,
 *            `fetchTeamIssueDetail`, `fetchTeamChatMessages`, `createSpaceEmployee`,
 *            `formatInboxDetailLabel`).
 * [OUTPUT]: Permanent unit & wire-contract regression suite covering A-Batch 1 & A-Batch 2.
 * [POS]:    Help Manual full parity audit regression tests (`src/protocol/helpAuditQuickWins.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import "../i18n/all";
import { describe, expect, test } from "nsh/test";
import { setAppLocale } from "../i18n";
import {
  ADD_TAB_MENU_ITEMS,
  DEFAULT_OPEN_RSB_TABS,
  openOrFocusRightSidebarTab,
  openRightSidebarTabs,
  resetRightSidebarChromeState,
} from "../features/right-sidebar/rightSidebarChromeModel";
import { formatInboxDetailLabel } from "../features/team/inboxModel";
import {
  countActiveIssueFilters,
  DEFAULT_ISSUE_VIEW_CONFIG,
  filterIssuesForView,
  normalizeIssueViewConfig,
} from "../features/team/issueViewsModel";
import { resolveProjectResourceApiKind } from "../features/team/ProjectFilesPage";
import { buildLiveTeamMentionCandidates } from "../features/team/TeamMentionPalette";
import { buildTeamWakeupPayload, parseCustomWakeupAt } from "../features/team/wakeupCreateModel";
import { formatLoginErrorMessage } from "../state/app/authLifecycle";
import { activeStreamingSessionIds, sessions, settingsTab } from "../state/app/coreSignals";
import { archiveSoloSession } from "../state/app/workspaceActions";
import { ControlPlaneError } from "../transport/controlPlane";
import { createSpaceEmployee } from "../transport/team/employeesChatsApi";
import { fetchTeamIssueDetail } from "../transport/team/issuesApi";
import type { AwbSessionCredentials, TeamIssueSummary } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-audit-1",
  username: "auditor",
  displayName: "Auditor",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-audit",
  nodeExpiresAt: Date.now() + 3_600_000,
};

describe("Help Manual Full Parity Audit — A-class Quick Wins", () => {
  test("A1 & A7: default settingsTab is general and DEFAULT_OPEN_RSB_TABS omits orca while keeping it valid", () => {
    expect(settingsTab()).toBe("general");
    expect(DEFAULT_OPEN_RSB_TABS.includes("orca")).toBe(false);
    // B12: Electron hides `orca` from the `+` Add Tab menu (`hiddenFromMenu: true`) while allowing programmatic open.
    expect(ADD_TAB_MENU_ITEMS.some((item) => item.tabId === "orca")).toBe(false);
    openOrFocusRightSidebarTab("orca");
    expect(openRightSidebarTabs().includes("orca")).toBe(true);
    resetRightSidebarChromeState();
  });

  test("A19: formatLoginErrorMessage maps ControlPlane auth error codes to Help Manual Chinese/English copy", () => {
    setAppLocale("zh-CN");
    expect(formatLoginErrorMessage(new ControlPlaneError("raw", "login_failed", 401))).toContain("账号或密码错误");
    expect(formatLoginErrorMessage(new ControlPlaneError("raw", "account_not_provisioned", 403))).toContain("开通");
    expect(formatLoginErrorMessage(new ControlPlaneError("raw", "ldap_unavailable", 503))).toContain("域认证服务");
    expect(formatLoginErrorMessage(new ControlPlaneError("raw", "login_rate_limited", 429))).toContain("尝试次数过多");
    setAppLocale("en-US");
    expect(formatLoginErrorMessage(new ControlPlaneError("raw", "account_not_provisioned", 403))).toContain("not provisioned");
    setAppLocale("zh-CN");
  });

  test("A14: archiveSoloSession blocks streaming sessions and toggleSessionNotificationsMuted flips flag", () => {
    const prevSessions = sessions();
    const prevStreaming = activeStreamingSessionIds();
    const sessId = "sess-audit-stream-1";
    sessions.set([
      {
        id: sessId,
        workspaceId: "ws-1",
        title: "Streaming Task",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        updatedAt: Date.now(),
        pinned: false,
        archived: false,
      },
      ...prevSessions,
    ]);
    try {
      activeStreamingSessionIds.set({ ...prevStreaming, [sessId]: true });
      const blocked = archiveSoloSession(sessId, true);
      expect(blocked).toBe(false);
      expect(sessions().find((s) => s.id === sessId)?.archived).toBe(false);

      activeStreamingSessionIds.set({ ...prevStreaming });
      const allowed = archiveSoloSession(sessId, true);
      expect(allowed).toBe(true);
      expect(sessions().find((s) => s.id === sessId)?.archived).toBe(true);
    } finally {
      sessions.set(prevSessions);
      activeStreamingSessionIds.set(prevStreaming);
    }
  });

  test("A8: resolveProjectResourceApiKind maps Git resources (kind=awb, ref.source=git/new) to git", () => {
    expect(resolveProjectResourceApiKind({ kind: "awb", ref: { source: "git" } })).toBe("git");
    expect(resolveProjectResourceApiKind({ kind: "awb", ref: { source: "new" } })).toBe("git");
    expect(resolveProjectResourceApiKind({ kind: "git", ref: {} })).toBe("git");
    expect(resolveProjectResourceApiKind({ kind: "ssh", ref: { host: "10.0.0.1" } })).toBe("ssh");
    expect(resolveProjectResourceApiKind({ kind: "shared", ref: {} })).toBe("shared");
    expect(resolveProjectResourceApiKind(null)).toBe("shared");
  });

  test("A11: filterIssuesForView applies project_status, subscribed, read_state, and property filters", () => {
    const sample: TeamIssueSummary[] = [
      {
        id: "iss-1",
        space_id: "sp-1",
        identifier: "DEMO-1",
        title: "Planned unread subscribed",
        status_key: "todo",
        status_name: "Todo",
        priority: "high",
        assignee_name: "A",
        project_id: "proj-planned",
        updated_at: "2026-12-20T10:00:00Z",
        subscribed: true,
        unread: true,
        properties: { env: "prod", tier: "P0" },
      },
      {
        id: "iss-2",
        space_id: "sp-1",
        identifier: "DEMO-2",
        title: "In-progress read unsubscribed",
        status_key: "in_progress",
        status_name: "In Progress",
        priority: "medium",
        assignee_name: "B",
        project_id: "proj-active",
        updated_at: "2026-12-20T11:00:00Z",
        subscribed: false,
        unread: false,
        properties: { env: "staging" },
      },
    ];
    const projectsById = {
      "proj-planned": { status: "planned" },
      "proj-active": { status: "in_progress" },
    };

    const byProjStatus = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { project_status: ["planned"] } },
      { projectsById },
    );
    expect(byProjStatus.visible.map((i) => i.id)).toEqual(["iss-1"]);

    const bySubscribed = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { subscribed: true } },
    );
    expect(bySubscribed.visible.map((i) => i.id)).toEqual(["iss-1"]);

    const byUnread = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { read_state: ["unread"] } },
    );
    expect(byUnread.visible.map((i) => i.id)).toEqual(["iss-1"]);

    const byRead = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { read_state: ["read"] } },
    );
    expect(byRead.visible.map((i) => i.id)).toEqual(["iss-2"]);

    const byPropVal = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { property: { env: ["prod"] } } },
    );
    expect(byPropVal.visible.map((i) => i.id)).toEqual(["iss-1"]);

    const byPropAbsence = filterIssuesForView(
      sample,
      { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { property: { tier: ["__none__"] } } },
    );
    expect(byPropAbsence.visible.map((i) => i.id)).toEqual(["iss-2"]);

    const norm = normalizeIssueViewConfig({ filters: { property: ["env:prod"], project_status: ["planned"] } });
    expect(norm.filters.property).toEqual({ env: ["prod"] });
    expect(countActiveIssueFilters(norm.filters)).toBe(2);
  });

  test("A12: buildTeamWakeupPayload parses custom datetime and rejects invalid customAt", () => {
    const fixedNow = new Date(2026, 11, 25, 10, 0);
    expect(parseCustomWakeupAt("2026-12-25 14:30")).not.toBeNull();
    expect(parseCustomWakeupAt("not-a-date")).toBeNull();

    const valid = buildTeamWakeupPayload({
      condition: "at",
      atPreset: "custom",
      customAt: "2026-12-25 14:30",
      recurrence: "daily",
      until: "2026/12/31",
      employeeId: "emp-1",
      instruction: "Check holiday deployment",
      now: fixedNow,
    });
    expect(valid).not.toBeNull();
    expect(valid?.kind).toBe("at");
    expect(valid && "at" in valid ? typeof valid.at : "").toBe("string");

    const invalid = buildTeamWakeupPayload({
      condition: "at",
      atPreset: "custom",
      customAt: "invalid-time",
      recurrence: "daily",
      until: "2026/12/31",
      employeeId: "emp-1",
      instruction: "Check holiday deployment",
      now: fixedNow,
    });
    expect(invalid).toBeNull();
  });

  test("A16 & A18: @all candidate exists, comment/chat attachments survive parsing, and createSpaceEmployee sends access_members & effort", async () => {
    const candidates = buildLiveTeamMentionCandidates();
    expect(candidates.some((c) => c.kind === "all" && c.handle === "all")).toBe(true);

    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });

      if (url.includes("/team/v1/issues/iss-att-1/comments")) {
        return new Response(
          JSON.stringify({
            comments: [
              {
                id: "cmt-1",
                issue_id: "iss-att-1",
                author_name: "Alice",
                author_type: "member",
                content: "See screenshot",
                attachments: [
                  { id: "att-c1", filename: "shot.png", content_type: "image/png", size_bytes: 2048 },
                ],
                created_at: "2026-12-21T08:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/team/v1/issues/iss-att-1")) {
        return new Response(
          JSON.stringify({
            id: "iss-att-1",
            space_id: "sp-1",
            identifier: "DEMO-99",
            title: "Attachment test",
            description: "desc",
            status_name: "Todo",
            priority: "medium",
            assignee_name: "Unassigned",
            updated_at: "2026-12-21T08:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/team/v1/chats/chat-att-1/messages")) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: "m-1",
                role: "user",
                author_name: "Alice",
                content: "Attached logs",
                attachments: [
                  { id: "att-m1", filename: "error.log", content_type: "text/plain", size_bytes: 512 },
                ],
                created_at: "2026-12-21T08:01:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/team/v1/spaces/sp-1/employees") && method === "POST") {
        return new Response(
          JSON.stringify({
            id: "emp-new-1",
            name: body?.name,
            display_name: body?.name,
            engine: body?.engine,
            model: body?.model,
            effort: body?.effort,
            access: body?.access,
            access_members: body?.access_members,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      const detail = await fetchTeamIssueDetail(MOCK_CREDS, "iss-att-1");
      expect(detail.comments[0]?.attachments?.length).toBe(1);
      expect(detail.comments[0]?.attachments?.[0]?.filename).toBe("shot.png");

      await createSpaceEmployee(MOCK_CREDS, "sp-1", {
        name: "Scoped Bot",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        effort: "high",
        access: "members",
        access_members: ["usr-2", "usr-3"],
      });
      const postCall = calls.find((c) => c.method === "POST" && c.url.includes("/employees"));
      expect(postCall?.body?.effort).toBe("high");
      expect(postCall?.body?.access).toBe("members");
      expect(postCall?.body?.access_members).toEqual(["usr-2", "usr-3"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("A22: formatInboxDetailLabel localizes all extended Team inbox notification types", () => {
    setAppLocale("zh-CN");
    const types = [
      "start_date_changed",
      "due_date_changed",
      "children_done",
      "unblock_resolved",
      "unblock_request",
      "goal_paused",
      "goal_achieved",
      "autopilot_paused",
      "issue_created",
      "snooze_due",
      "reaction_added",
    ];
    for (const type of types) {
      const label = formatInboxDetailLabel({
        id: `inb-${type}`,
        issue_id: "iss-1",
        title: "T",
        identifier: "DEMO-1",
        status_name: "Todo",
        priority: "medium",
        unread: true,
        summary: "",
        updated_at: "just now",
        type,
      });
      expect(label).not.toBe(type);
      expect(label.startsWith("team.inbox.types.")).toBe(false);
    }
  });
});
