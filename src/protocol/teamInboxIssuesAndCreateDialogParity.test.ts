/**
 * [INPUT]:  Batch 6 Team Inbox, Issues Kanban/Filter, Full-Page Issue Detail, and Global CreateIssueDialog
 *           modules (`createSpaceIssue`, `IssueFilterMenu`, `IssueDetailPane`, `CreateIssueDialog`).
 * [OUTPUT]: Dedicated Batch 6 contract & interactive parity tests:
 *           1) Wire contract verification for `POST /team/v1/spaces/{spaceId}/issues` including
 *              `parent_id`, `start_date`, `due_date`, `label_ids`, `assignee_type`, `assignee_id`,
 *              `project_id`, `priority`, `status`, `description`, and `fetchIssueRuns` parsing
 *              `cost_usd`, `trigger_source`, `completed_at`, `tokens`, `duration_ms`.
 *           2) Filter model verification (`creator`, `date`, `archived`, `subscribed`, `read_state`)
 *              and `formatRunTokensShort`/`formatRunCostShort`.
 *           3) Headless UI interactive parity test covering `#53–#59, #65, #77–#83`:
 *              - Inbox split (`#53`) -> narrow `detailOnly` full Issue Detail (`#54–#55`) + `< 收件箱` back
 *              - My Issues (`#56`) segmented tabs + 12-row cascading `筛选` popover (`#57`)
 *              - Full-page Issue Detail from My Issues (`#58`) with right `属性` inspector & `执行日志` KPIs/bar chart + `↓ 跳到最新`
 *              - Global centered `CreateIssueDialog` (`#59`), all 7 mutually-exclusive pickers (`#77–#82`),
 *                expanded maximize mode (`#83`), and global Escape layering (`pushModalEscape`).
 * [POS]:    Permanent Batch 6 visual & UX parity regression suite (`src/protocol/refPackBatch6Parity.test.ts`).
 */
import { describe, expect, open, test } from "nsh/test";
import { createSpaceIssue, fetchIssueRuns } from "../transport/team/issuesApi";
import type { AwbSessionCredentials, TeamIssueSummary } from "../transport/types";
import {
  countActiveIssueFilters,
  DEFAULT_ISSUE_VIEW_CONFIG,
  filterIssuesForView,
} from "../features/team/issueViewsModel";
import {
  formatRunCostShort,
  formatRunTokensShort,
} from "../features/team/runHistoryModel";
import { shortDuration } from "../features/team/teamTime";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-alice",
  username: "alice",
  displayName: "Alice",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-batch6",
  nodeExpiresAt: Date.now() + 3_600_000,
};

describe("RefPack Batch 6: Wire contracts & pure helpers", () => {
  test("POST /team/v1/spaces/{spaceId}/issues sends exact parent_id, start_date, due_date, label_ids & assignee fields", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      return new Response(
        JSON.stringify({
          id: "iss-created-1",
          space_id: "sp-demo",
          identifier: "DEMO-2",
          title: body.title,
          status: body.status,
          status_name: "待规划",
          priority: body.priority,
          parent_id: body.parent_id,
          project_id: body.project_id,
          assignee_type: body.assignee_type,
          assignee_id: body.assignee_id,
          assignee_name: "演示助手",
          start_date: body.start_date,
          due_date: body.due_date,
          label_ids: body.label_ids,
          updated_at: "2026-12-20T09:59:00Z",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const created = await createSpaceIssue(MOCK_CREDS, "sp-demo", {
        title: "支持批量导出",
        description: "包含筛选条件",
        status: "backlog",
        priority: "high",
        assignee_type: "employee",
        assignee_id: "emp-assistant",
        project_id: "proj-demo",
        parent_id: "iss-demo-1",
        start_date: "2026-12-20",
        due_date: "2026-12-28",
        label_ids: ["lbl-feat"],
      });

      expect(calls.length).toBe(1);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toBe("https://cp.test.local/team/v1/spaces/sp-demo/issues");
      expect(calls[0].body).toEqual({
        title: "支持批量导出",
        description: "包含筛选条件",
        status: "backlog",
        priority: "high",
        assignee_type: "employee",
        assignee_id: "emp-assistant",
        project_id: "proj-demo",
        parent_id: "iss-demo-1",
        start_date: "2026-12-20",
        due_date: "2026-12-28",
        label_ids: ["lbl-feat"],
      });
      expect(created.identifier).toBe("DEMO-2");
      expect(created.parent_issue_id).toBe("iss-demo-1");
      expect(created.start_date).toBe("2026-12-20");
      expect(created.due_date).toBe("2026-12-28");
      expect(created.label_ids).toEqual(["lbl-feat"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("GET /team/v1/issues/{id}/runs maps usage tokens, cost_usd, trigger_source, completed_at and formats ExecutionLog KPIs", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          runs: [
            {
              id: "run-1",
              issue_id: "iss-demo-1",
              employee_id: "emp-assistant",
              employee_name: "演示助手",
              status: "completed",
              trigger_source: "mention",
              started_at: "2026-12-17T10:23:00Z",
              completed_at: "2026-12-17T10:23:17Z",
              duration_ms: 17_000,
              usage: { input_tokens: 150_000, output_tokens: 13_800, cost_usd: 0.09 },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const runs = await fetchIssueRuns(MOCK_CREDS, "iss-demo-1");
      expect(runs.length).toBe(1);
      expect(runs[0].tokens).toBe(163_800);
      expect(runs[0].cost_usd).toBe(0.09);
      expect(runs[0].trigger_source).toBe("mention");
      expect(runs[0].completed_at).toBe("2026-12-17T10:23:17Z");
      expect(formatRunTokensShort(runs[0].tokens!)).toBe("163.8k");
      expect(formatRunCostShort(runs[0].cost_usd!)).toBe("$0.09");
      expect(shortDuration(runs[0].duration_ms!)).toBe("17s");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("Extended filter dimensions (creator, date, archived, subscribed, read_state) filter & count accurately", () => {
    const sample: TeamIssueSummary[] = [
      {
        id: "i1",
        space_id: "sp",
        identifier: "DEMO-1",
        title: "Active overdue",
        status_key: "backlog",
        status_name: "待规划",
        priority: "medium",
        assignee_type: "member",
        assignee_id: "u1",
        assignee_name: "Alice",
        creator_type: "employee",
        creator_id: "emp-1",
        due_date: "2020-01-01",
        updated_at: "2026-12-18T10:00:00Z",
      },
      {
        id: "i2",
        space_id: "sp",
        identifier: "DEMO-2",
        title: "Archived item",
        status_key: "done",
        status_name: "已完成",
        priority: "low",
        assignee_name: "Alice",
        creator_type: "member",
        creator_id: "u1",
        archived_at: "2026-12-18T10:00:00Z",
        updated_at: "2026-12-18T10:00:00Z",
      },
    ];

    // Archived hidden by default, shown when filters.archived = true
    expect(filterIssuesForView(sample, DEFAULT_ISSUE_VIEW_CONFIG).visible.map((i) => i.id)).toEqual(["i1"]);
    expect(
      filterIssuesForView(sample, { ...DEFAULT_ISSUE_VIEW_CONFIG, filters: { archived: true } }).visible.map((i) => i.id),
    ).toEqual(["i1", "i2"]);

    // Creator + date filter
    const filtered = filterIssuesForView(sample, {
      ...DEFAULT_ISSUE_VIEW_CONFIG,
      filters: { creator: ["employee:emp-1"], date: { field: "updated", from: "2026-12-01", to: "2026-12-31" } },
    });
    expect(filtered.visible.map((i) => i.id)).toEqual(["i1"]);
    expect(
      countActiveIssueFilters({
        creator: ["employee:emp-1"],
        date: { field: "updated", from: "2026-12-01", to: "2026-12-31" },
        subscribed: true,
        archived: true,
        read_state: ["unread"],
      }),
    ).toBe(5);
  });
});

describe("RefPack Batch 6: Interactive UI parity (#53–#59, #65, #77–#83)", () => {
  test("Inbox -> narrow detailOnly, My Issues 12-row cascading filter, full-page Issue Detail, and Global CreateIssueDialog pickers/expand/Escape", async () => {
    await using app = await open("../../scripts/visual-parity-app.tsx", {
      width: 1018,
      height: 710,
      platform: "windows",
      reducedMotion: true,
      host: { params: { fixture: "populated", theme: "cindy-light" } },
    });

    await app.waitFor("id:solo-workspace");
    await app.host.send("setAppMode", { mode: "team" });
    await app.waitFor("id:team-inbox-root");

    // #53 -> #54/#55: Selecting inbox item at 1018px enters narrow detailOnly with full Issue Detail + right 属性 inspector
    await app.press("id:team-inbox-item-iss-1");
    await app.waitFor("id:team-inbox-detail-only");
    await app.waitFor("id:team-issue-topbar");
    await app.waitFor("id:team-issue-aside");
    await app.waitFor("id:team-inbox-detail-open-page-btn");

    // Back returns to Inbox list
    await app.press("id:team-issue-back-btn");
    await app.waitFor("id:team-inbox-item-iss-1");

    // #56 & #57: My Issues -> 12-row cascading filter popover (hides Assignee when scope = assigned)
    await app.press("id:team-nav-my-issues");
    await app.waitFor("id:team-my-issues-scope-tabs");
    await app.press("id:team-my-scope-assigned");
    await app.press("id:team-issues-filter-btn");
    await app.waitFor("id:team-issues-filter-popover");
    expect(app.shows("id:team-filter-dim-status")).toBe(true);
    expect(app.shows("id:team-filter-dim-priority")).toBe(true);
    expect(app.shows("id:team-filter-dim-assignee")).toBe(false);
    expect(app.shows("id:team-filter-dim-creator")).toBe(true);
    expect(app.shows("id:team-filter-dim-project")).toBe(true);
    expect(app.shows("id:team-filter-dim-project-status")).toBe(true);
    expect(app.shows("id:team-filter-dim-label")).toBe(true);
    expect(app.shows("id:team-filter-dim-date")).toBe(true);
    expect(app.shows("id:team-filter-dim-property")).toBe(true);
    expect(app.shows("id:team-filter-dim-agent-status")).toBe(true);
    expect(app.shows("id:team-filter-dim-subscribed")).toBe(true);
    expect(app.shows("id:team-filter-dim-archived")).toBe(true);
    expect(app.shows("id:team-filter-dim-read-state")).toBe(true);
    await app.press("id:team-issues-filter-btn");

    // #65 -> #58: All Issues -> click card -> opens full-page IssueDetailPane (no inbox open-page button)
    await app.press("id:team-nav-issues");
    await app.waitFor("id:team-issues-board");
    await app.press("id:team-issue-card-iss-1");
    await app.waitFor("id:team-issue-detail");
    expect(app.shows("id:team-inbox-detail-open-page-btn")).toBe(false);
    expect(app.shows("id:team-issue-aside")).toBe(true);

    // #59 & #77–#83: Open Global CreateIssueDialog over Issue Detail (does not navigate away)
    await app.press("id:team-sidebar-new-issue-btn");
    await app.waitFor("id:team-new-issue-panel");

    // Mutually-exclusive pickers: Status (#77) -> Priority (#78) -> Assignee (#79) -> Project (#80) -> Parent (#81) -> Label (#82) -> Start Date (#82)
    await app.press("id:team-new-issue-target-status");
    await app.waitFor("id:team-new-issue-status-popover");
    await app.press("id:team-new-issue-status-in_progress");
    await app.waitFor("id:team-new-issue-status-popover", { state: "gone" });

    await app.press("id:team-new-issue-priority-trigger");
    await app.waitFor("id:team-new-issue-priority-popover");
    await app.press("id:team-new-issue-prio-high");
    await app.waitFor("id:team-new-issue-priority-popover", { state: "gone" });

    await app.press("id:team-new-issue-assignee-trigger");
    await app.waitFor("id:team-new-issue-assignee-popover");
    await app.press("id:team-new-issue-assignee-none");
    await app.waitFor("id:team-new-issue-assignee-popover", { state: "gone" });

    await app.press("id:team-new-issue-project-trigger");
    await app.waitFor("id:team-new-issue-project-popover");
    await app.press("id:team-new-issue-project-none");
    await app.waitFor("id:team-new-issue-project-popover", { state: "gone" });

    await app.press("id:team-new-issue-parent-trigger");
    await app.waitFor("id:team-new-issue-parent-popover");
    await app.press("id:team-new-issue-parent-none");
    await app.waitFor("id:team-new-issue-parent-popover", { state: "gone" });

    await app.press("id:team-new-issue-label-trigger");
    await app.waitFor("id:team-new-issue-label-popover");
    await app.press("id:team-new-issue-label-trigger");

    await app.press("id:team-new-issue-start-date-trigger");
    await app.waitFor("id:team-new-issue-start-date-popover");
    await app.press("id:team-new-issue-start-date-none");
    await app.waitFor("id:team-new-issue-start-date-popover", { state: "gone" });

    // #83: Expand toggle widens modal, Escape closes cleanly
    const compactBox = app.layout("id:team-new-issue-panel");
    await app.press("id:team-new-issue-expand-btn");
    await app.wait(40);
    const expandedBox = app.layout("id:team-new-issue-panel");
    expect(expandedBox && compactBox && expandedBox.width > compactBox.width).toBe(true);

    await app.keyboard.press("escape");
    await app.waitFor("id:team-new-issue-panel", { state: "gone" });
    // Still on Issue Detail underneath
    expect(app.shows("id:team-issue-detail")).toBe(true);
  });
});
