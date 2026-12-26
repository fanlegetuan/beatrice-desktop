/**
 * [INPUT]:  Batch 8 Team Projects, Project Detail/Files/Lightbox/Resource Dialog/Properties Drawer,
 *           Team Autopilots & 2-step Workspace Wakeups (`createSpaceProject`, `createSpaceAutopilot`,
 *           `buildAutopilotCreateWireBody`, `createIssueWakeup`, `buildTeamWakeupPayload`,
 *           `scripts/refpack-batch8-capture-app.tsx`).
 * [OUTPUT]: Dedicated Batch 8 wire contract & headless UI parity tests covering `#66–#68, #75–#76, #84–#97`.
 * [POS]:    Permanent Batch 8 visual & UX parity regression suite (`src/protocol/refPackBatch8Parity.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { describe, expect, open, test } from "nsh/test";
import { buildTeamWakeupPayload } from "../features/team/TeamWakeupsTab";
import { effectiveTeamTimezone } from "../utils/teamTimezone";
import { createIssueWakeup } from "../transport/team/issuesApi";
import {
  buildAutopilotCreateWireBody,
  createSpaceAutopilot,
  createSpaceProject,
} from "../transport/team/orgApi";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-alice",
  username: "alice",
  displayName: "Alice",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-batch8",
  nodeExpiresAt: Date.now() + 3_600_000,
};

describe("RefPack Batch 8: Wire contracts (Projects, Autopilots & 2-Step Wakeups)", () => {
  test("POST /team/v1/spaces/{spaceId}/projects sends status, priority, visibility, lead & dates with zero SVN", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      return new Response(
        JSON.stringify({
          id: "proj-new-1",
          title: body.title,
          description: body.description,
          status: body.status,
          priority: body.priority,
          visibility: body.visibility,
          lead_name: "Alice",
          open_issues: 0,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const created = await createSpaceProject(MOCK_CREDS, "sp-demo", {
        name: "示例监控升级",
        summary: "重构告警面板与日志检索",
        status: "in_progress",
        priority: "high",
        visibility: "private",
        lead_type: "member",
        lead_id: "usr-alice",
        member_ids: ["usr-alice", "usr-bob"],
        start_date: "2026-12-20",
        due_date: "2027-01-15",
      });

      expect(calls.length).toBe(1);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toContain("/team/v1/spaces/sp-demo/projects");
      expect(calls[0].body).toMatchObject({
        title: "示例监控升级",
        description: "重构告警面板与日志检索",
        status: "in_progress",
        priority: "high",
        visibility: "private",
        lead_type: "member",
        lead_id: "usr-alice",
        member_ids: ["usr-alice", "usr-bob"],
        start_date: "2026-12-20",
        due_date: "2027-01-15",
      });
      // ADR-0039: strictly zero SVN fields
      expect(JSON.stringify(calls[0].body).toLowerCase()).not.toContain("svn");
      expect(created.id).toBe("proj-new-1");
      expect(created.visibility).toBe("private");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("POST /team/v1/spaces/{spaceId}/autopilots supports schedule & webhook triggers, title template & subscribers", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      return new Response(
        JSON.stringify({
          id: `ap-${calls.length}`,
          title: body.title,
          enabled: true,
          triggers: body.triggers,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      await createSpaceAutopilot(MOCK_CREDS, "sp-demo", {
        name: "每日新闻摘要",
        schedule: "0 9 * * *",
        timezone: "Asia/Shanghai",
        prompt: "汇总今日团队关注的技术新闻",
        assignee_type: "employee",
        assignee_id: "emp-assistant",
        project_id: "proj-demo",
        execution_mode: "create_issue",
        issue_title_template: "每日新闻摘要 - {{date}}",
        trigger_kind: "schedule",
        subscriber_ids: ["usr-alice", "usr-bob"],
      });

      const webhookBody = buildAutopilotCreateWireBody(
        {
          name: "Webhook 告警分诊",
          schedule: "0 9 * * *",
          prompt: "解析告警载荷并分配排查",
          execution_mode: "run_only",
          trigger_kind: "webhook",
        },
        "emp-codex",
      );

      expect(calls.length).toBe(1);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toContain("/team/v1/spaces/sp-demo/autopilots");
      expect(calls[0].body).toMatchObject({
        title: "每日新闻摘要",
        description: "汇总今日团队关注的技术新闻",
        assignee_type: "employee",
        assignee_id: "emp-assistant",
        project_id: "proj-demo",
        execution_mode: "create_issue",
        issue_title_template: "每日新闻摘要 - {{date}}",
        subscriber_ids: ["usr-alice", "usr-bob"],
        triggers: [{ kind: "schedule", cron_expression: "0 9 * * *", timezone: "Asia/Shanghai" }],
      });
      expect(webhookBody).toMatchObject({
        title: "Webhook 告警分诊",
        execution_mode: "run_only",
        triggers: [{ kind: "webhook" }],
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("POST /team/v1/issues/{issueId}/wakeups wire payloads match upstream at / cron / every / event contracts", async () => {
    const fixedNow = new Date("2026-12-20T02:00:00.000Z");
    const atPayload = buildTeamWakeupPayload({
      condition: "at",
      atPreset: "10m",
      recurrence: "daily",
      until: "2026/12/27",
      employeeId: "emp-assistant",
      instruction: "检查导出任务状态",
      now: fixedNow,
    });
    const cronPayload = buildTeamWakeupPayload({
      condition: "recurring",
      atPreset: "10m",
      recurrence: "weekdays",
      until: "2026/12/27",
      employeeId: "emp-assistant",
      instruction: "工作日早上巡检进度",
      now: fixedNow,
    });
    const everyPayload = buildTeamWakeupPayload({
      condition: "recurring",
      atPreset: "10m",
      recurrence: "hourly",
      until: "2026/12/27",
      employeeId: "emp-codex",
      instruction: "每小时检查构建队列",
      now: fixedNow,
    });
    const replyPayload = buildTeamWakeupPayload({
      condition: "reply",
      atPreset: "10m",
      recurrence: "daily",
      until: "2026/12/27",
      employeeId: "emp-assistant",
      instruction: "跟进最新评论",
      now: fixedNow,
    });
    const childrenPayload = buildTeamWakeupPayload({
      condition: "children",
      atPreset: "10m",
      recurrence: "daily",
      until: "2026/12/27",
      employeeId: "emp-assistant",
      instruction: "汇总全部子任务结果",
      now: fixedNow,
    });

    expect(atPayload).toMatchObject({
      kind: "at",
      mode: "once",
      employee_id: "emp-assistant",
      at: "2026-12-20T02:10:00.000Z",
    });
    expect(cronPayload).toMatchObject({
      kind: "cron",
      mode: "continuous",
      cron_expression: "0 9 * * 1-5",
      timezone: effectiveTeamTimezone(),
    });
    const explicitTzCron = buildTeamWakeupPayload({
      condition: "recurring",
      atPreset: "10m",
      recurrence: "weekdays",
      until: "2026/12/27",
      employeeId: "emp-assistant",
      instruction: "工作日早上巡检进度",
      timezone: "Asia/Shanghai",
      now: fixedNow,
    });
    expect(explicitTzCron).toMatchObject({
      kind: "cron",
      cron_expression: "0 9 * * 1-5",
      timezone: "Asia/Shanghai",
    });
    expect(everyPayload).toMatchObject({
      kind: "every",
      mode: "continuous",
      interval_seconds: 3600,
    });
    expect(replyPayload).toMatchObject({
      kind: "event",
      mode: "once",
      event_types: ["comment.created"],
      on_timeout: "wake",
    });
    expect(childrenPayload).toMatchObject({
      kind: "event",
      mode: "once",
      condition: { type: "children_done" },
    });

    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      return new Response(JSON.stringify({ id: "wk-created-1", issue_id: "iss-demo-1" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      await createIssueWakeup(MOCK_CREDS, "iss-demo-1", cronPayload!);
      expect(calls.length).toBe(1);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toContain("/team/v1/issues/iss-demo-1/wakeups");
      expect(calls[0].body).toMatchObject({
        employee_id: "emp-assistant",
        kind: "cron",
        mode: "continuous",
        cron_expression: "0 9 * * 1-5",
        timezone: "Asia/Shanghai",
        instruction: "工作日早上巡检进度",
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("RefPack Batch 8: Headless UI E2E parity (#66–#68, #75–#76, #84–#97)", () => {
  test("verifies Projects, Detail/Tasks/Activity/Drawer/More/Resource(no SVN)/Files/Lightbox, Autopilots & 2-step Wakeups without footer clipping", async () => {
    const app = await open("../../scripts/refpack-batch8-capture-app.tsx", {
      platform: "windows",
      width: 1018,
      height: 710,
      colorScheme: "light",
      reducedMotion: true,
      clock: { time: 1_797_732_000_000 },
    });

    // #66 Projects List
      await app.waitFor("id:team-projects-list");
      expect(app.texts().join("\n")).toContain("示例监控平台");

      // #67 Create Project Dialog
      await app.press("id:team-new-project-trigger");
      await app.waitFor("id:team-new-project-dialog");
      expect(app.shows("id:team-new-project-name")).toBe(true);
      await app.press("id:team-new-project-cancel");

      // #68 Project Detail Overview
      await app.press("id:team-project-detail-btn-proj-demo");
      await app.waitFor("id:team-project-detail-panel");
      expect(app.texts().join("\n")).toContain("demo-web");

      // #91 Project Detail Tasks Kanban
      await app.press("id:team-project-detail-tab-issues");
      await app.waitFor("id:team-board-first-task-create");

      // #92 Project Detail Activity Empty
      await app.press("id:team-project-detail-tab-activity");
      await app.waitFor("id:team-project-detail-activity");

      // #93 Project Properties Drawer with local body-only scrim (below 46px header)
      await app.press("id:team-project-detail-tab-overview");
      await app.press("id:team-proj-properties-btn");
      await app.waitFor("id:team-proj-properties-drawer");
      const overlayRect = app.layout("id:team-proj-properties-overlay");
      expect(overlayRect).not.toBeNull();
      expect(overlayRect!.y).toBeGreaterThanOrEqual(45);
      await app.press("id:team-proj-properties-scrim");

      // #96 More Menu
      await app.press("id:team-proj-more-btn");
      await app.waitFor("id:team-proj-more-menu");
      await app.press("id:team-proj-more-btn");

      // #97 Add Resource Modal — strictly ZERO SVN (ADR-0039) + manual SSH key/password auth toggle
      await app.press("id:team-proj-open-add-resource-btn");
      await app.waitFor("id:team-project-resource-dialog");
      expect(app.shows("id:team-proj-res-kind-svn")).toBe(false);
      await app.press("id:team-proj-res-kind-ssh");
      await app.waitFor("id:team-proj-res-ssh-fields");
      await app.press("id:team-proj-res-ssh-auth-toggle");
      expect(app.shows("id:team-proj-res-ssh-secret")).toBe(true);
      await app.press("id:team-proj-res-kind-shared");
      await app.type("id:team-proj-res-label-input", "Shared Docs");
      await app.press("id:team-proj-res-add-btn");

      // #94 Project Files Page & #95 File Preview Lightbox (`< 2 / 15 >`) + writable shared cloud file actions
      await app.press("id:team-proj-files-btn");
      await app.waitFor("id:team-project-files-page");
      await app.press("id:team-project-file-open-.gitignore");
      await app.waitFor("id:team-project-file-preview-modal");
      expect(app.texts().join("\n")).toContain("2 / 15");
      expect(app.texts().join("\n")).toContain("*:Zone.Identifier");
      await app.press("id:team-project-preview-close");
      // Switch to newly added writable shared folder & verify mkdir + recently deleted restore
      const sharedChip = app.texts().find((t) => t === "Shared Docs");
      expect(sharedChip).toBe("Shared Docs");
      await app.press("Shared Docs");
      await app.waitFor("id:team-proj-mkdir-input");
      await app.type("id:team-proj-mkdir-input", "specs-v2");
      await app.press("id:team-proj-mkdir-btn");
      expect(app.texts().join("\n")).toContain("specs-v2");
      await app.press("id:team-proj-files-deleted-btn");
      await app.waitFor("id:team-proj-deleted-files-panel");
      await app.press("id:team-project-files-crumb-projects");
      await app.waitFor("id:team-projects-list");

      // #75 Team Autopilots Empty + 6 Templates
      await app.press("id:team-nav-autopilots");
      await app.waitFor("id:team-autopilot-templates");
      expect(app.shows("id:team-autopilot-tpl-daily_news")).toBe(true);
      expect(app.shows("id:team-autopilot-tpl-documentation_check")).toBe(true);

      // #76 Create Autopilot 2-Column Modal
      await app.press("id:team-ap-new-toggle");
      await app.waitFor("id:team-new-autopilot-name");
      await app.press("id:team-ap-dialog-close");

      // #84 Team Wakeups Empty
      await app.press("id:team-ap-tab-wakeups");
      await app.waitFor("id:team-wakeups-empty-card");

      // #85 Step 1: Pick Issue
      await app.press("id:team-wakeups-new-btn");
      await app.waitFor("id:team-wakeup-step1-picker");
      await app.press("id:team-wakeup-pick-issue-iss-demo-1");

      // #86 Step 2: Form
      await app.waitFor("id:team-wakeup-step2-form");

      // #87 Condition grouped menu
      await app.press("id:team-wakeup-cond-trigger");
      await app.waitFor("id:team-wakeup-cond-menu");

      // #88 Select `在某个时间` -> open presets menu
      await app.press("id:team-wakeup-cond-opt-at");
      await app.waitFor("id:team-wakeup-at-trigger");
      await app.press("id:team-wakeup-at-trigger");
      await app.waitFor("id:team-wakeup-at-menu");
      await app.press("id:team-wakeup-at-opt-10m");

      // #89 Open employee picker
      await app.press("id:team-wakeup-emp-trigger");
      await app.waitFor("id:team-wakeup-emp-menu");
      await app.press("id:team-wakeup-emp-opt-emp-assistant");

      // #90 Select `定期检查` -> verify dynamic fields AND anti-clipping footer inside 710pt viewport!
      await app.press("id:team-wakeup-cond-trigger");
      await app.waitFor("id:team-wakeup-cond-opt-recurring");
      await app.press("id:team-wakeup-cond-opt-recurring");
      await app.waitFor("id:team-wakeup-freq-trigger");
      await app.waitFor("id:team-wakeup-until-trigger");
      const submitRect = app.layout("id:team-wakeup-create-submit");
      expect(submitRect).not.toBeNull();
      expect(submitRect!.height).toBeGreaterThan(0);
      expect(submitRect!.y + submitRect!.height).toBeLessThanOrEqual(710);
  });
});
