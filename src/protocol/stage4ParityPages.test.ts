/**
 * Stage 4 parity contract & pure-model tests covering all 5 audited Team pages:
 *   1. Team Usage (用量)
 *   2. Team Wakeups (唤醒)
 *   3. Team Inbox (收件箱)
 *   4. Team Skills (Skills)
 *   5. Team Code Repositories / Project Resources (STRICT ZERO-SVN)
 */
import { expect, test } from "nsh/test";
import { tr } from "../i18n";
import { effectiveTeamTimezone, teamProfileTimezone } from "../state/teamTimezone";
import {
  EMPTY_INBOX_FILTERS,
  formatInboxDetailLabel,
  inboxGroupKey,
} from "../features/team/inboxModel";
import {
  canManageSshMachine,
  durationScale,
  formatTeamFailureReason,
  gitUrlProblem,
  matchResourcePrepareFailure,
  projectResourceErrorText,
  resourceTitle,
  splitGitUrlRef,
} from "../features/team/orgPagesModel";
import {
  extractSkillConflict,
  parseSkillFrontmatter,
  skillErrorText,
} from "../features/team/skillTreeModel";
import {
  WAKEUP_INSTRUCTION_MAX_BYTES,
  buildTeamWakeupPayload,
} from "../features/team/wakeupCreateModel";
import {
  createSpaceProject,
  createSpaceSkill,
  fetchIssueWakeupRuns,
  fetchIssueWakeups,
  fetchSpaceWakeups,
  patchIssueWakeupInstruction,
} from "../transport/teamClient";
import { fetchTeamInboxPage } from "../transport/team/spacesApi";
import { fetchSpaceUsageOverview } from "../transport/teamP1Client";
import {
  fetchArchivedInboxPage,
  subscribeTeamIssue,
  unsubscribeTeamIssue,
  updateIssueChildDoneWakeup,
} from "../transport/teamP2/issuesInboxApi";
import type { AwbSessionCredentials, TeamInboxEntry } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "http://127.0.0.1:18080",
  nodeUrl: "http://127.0.0.1:18081",
  nodeAccessToken: "tok-test",
  nodeExpiresAt: Math.floor(Date.now() / 1000) + 3600,
  userId: "u-1",
  username: "tester",
  displayName: "Tester",
  nodeId: "node-1",
};

function withMockFetch<T>(
  handler: (url: string, init?: RequestInit) => { status?: number; body: unknown },
  fn: () => Promise<T>,
): Promise<T> {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    const res = handler(url, init);
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

test("Stage 4 Usage: failure reasons, durationScale, effectiveTeamTimezone & wire payload", async () => {
  expect(formatTeamFailureReason("agent_error.provider_capacity_or_rate_limit", tr)).toBe(
    tr("team.run.failure.provider_capacity_or_rate_limit"),
  );
  expect(formatTeamFailureReason("agent_error.context_overflow", tr)).toBe(
    tr("team.run.failure.context_overflow"),
  );
  expect(formatTeamFailureReason("unclassified", tr)).toBe(tr("team.run.failure.unclassified"));
  expect(formatTeamFailureReason("quota_window_exhausted", tr)).toBe(
    tr("team.run.failure.quota_window_exhausted"),
  );
  expect(formatTeamFailureReason("environment_prepare_failed", tr)).toBe(
    tr("team.run.failure.environment_prepare_failed"),
  );

  expect(durationScale(0, true).ticks.length).toBe(0);
  expect(durationScale(45, true).format(30)).toContain("秒");
  expect(durationScale(600, false).format(300)).toBe("5m");
  expect(durationScale(10800, false).format(3600)).toBe("1h");

  const prevTz = teamProfileTimezone();
  teamProfileTimezone.set("Asia/Tokyo");
  try {
    expect(effectiveTeamTimezone()).toBe("Asia/Tokyo");
    let capturedUrl = "";
    const ov = await withMockFetch(
      (url) => {
        capturedUrl = url;
        return {
          body: {
            daily: [],
            by_employee: [],
            failures_daily: [],
            failures_by_employee: [],
            failed_runs: {
              runs: [
                {
                  id: "r-1",
                  employee_id: "e-1",
                  employee_name: "Alice",
                  status: "failed",
                  reason: "timeout",
                  error: "boom",
                  issue_identifier: "BEA-1",
                  issue_title: "Fix",
                },
              ],
              hidden: [],
            },
          },
        };
      },
      () => fetchSpaceUsageOverview(MOCK_CREDS, "sp-1", 7),
    );
    expect(capturedUrl).toContain("tz=Asia%2FTokyo");
    expect(capturedUrl).toContain("days=7");
    expect(ov.failed_runs.runs[0]?.employee_name).toBe("Alice");
    expect(ov.failed_runs.runs[0]?.error).toBe("boom");
  } finally {
    teamProfileTimezone.set(prevTz);
  }
});

test("Stage 4 Wakeups: inventory query/system_rule, detail fields, 3 new endpoints & payload builder", async () => {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  await withMockFetch(
    (url, init) => {
      calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
      if (url.includes("/spaces/sp-1/wakeups")) {
        return {
          body: {
            wakeups: [
              { id: "w-1", issue_id: "iss-1", system_rule: "child_done", group: "active", enabled: true },
            ],
            total: 1,
            counts: { active: 1, paused: 0, ended: 0 },
            employees: [{ id: "e-arch", name: "Archived Bot" }],
          },
        };
      }
      if (url.includes("/wakeups/w-1/runs")) {
        return { body: { runs: [{ id: "wr-1", status: "completed", checkin_note: "ok", commented: true }] } };
      }
      if (url.includes("/wakeups/w-1/instruction")) {
        return { body: { id: "w-1", instruction: "updated", next_fire_at: "2026-12-30T00:00:00Z", expiry_seconds: 3600 } };
      }
      if (url.includes("/system-wakeups/child_done")) {
        return { body: { id: "cd-1", revision: 2, enabled: false, space_enabled: true, instruction: "", default_instruction: "", customized: false, paused_reason: null, blocked: "", issue_closed: false } };
      }
      return {
        body: {
          wakeups: [
            { id: "w-1", instruction: "hi", next_fire_at: "2026-12-30T00:00:00Z", expiry_seconds: 86400 },
          ],
        },
      };
    },
    async () => {
      const inv = await fetchSpaceWakeups(MOCK_CREDS, "sp-1", {
        scope: "active",
        kind: "event",
        source: "system",
        employee_id: "e-arch",
        offset: 50,
        limit: 50,
      });
      expect(inv.items[0]?.system_rule).toBe("child_done");
      expect(inv.employees[0]?.name).toBe("Archived Bot");

      const list = await fetchIssueWakeups(MOCK_CREDS, "iss-1");
      expect(list[0]?.next_fire_at).toBe("2026-12-30T00:00:00Z");
      expect(list[0]?.expiry_seconds).toBe(86400);

      await patchIssueWakeupInstruction(MOCK_CREDS, "iss-1", "w-1", {
        instruction: "updated",
        expected_instruction: "hi",
        revision: 1,
      });
      const runs = await fetchIssueWakeupRuns(MOCK_CREDS, "iss-1", "w-1");
      expect(runs[0]?.checkin_note).toBe("ok");

      const cd = await updateIssueChildDoneWakeup(MOCK_CREDS, "iss-1", { enabled: false });
      expect(cd.enabled).toBe(false);
    },
  );
  expect(calls[0]?.url).toContain("kind=event");
  expect(calls[0]?.url).toContain("source=system");
  expect(calls[0]?.url).toContain("employee_id=e-arch");
  expect(calls[0]?.url).toContain("offset=50");
  expect(calls[2]?.method).toBe("PATCH");
  expect(calls[4]?.method).toBe("PUT");

  const now = new Date("2026-12-24T10:00:00Z");
  const custom = buildTeamWakeupPayload({
    condition: "custom",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    customEventTypes: ["task.failed"],
    now,
  });
  expect(custom && "event_types" in custom ? custom.event_types : []).toEqual(["task.failed"]);

  const reply = buildTeamWakeupPayload({
    condition: "reply",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    filterActorType: "member",
    filterActorId: "u-9",
    now,
  });
  expect(reply && "filter_actor_id" in reply ? reply.filter_actor_id : undefined).toBe("u-9");

  const runEnd = buildTeamWakeupPayload({
    condition: "run_end",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    filterEmployeeId: "e-2",
    now,
  });
  expect(runEnd && "filter_employee_id" in runEnd ? runEnd.filter_employee_id : undefined).toBe("e-2");

  const children = buildTeamWakeupPayload({
    condition: "children",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    childrenStage: 2,
    now,
  });
  expect(children && "condition" in children ? children.condition : undefined).toEqual({
    type: "children_done",
    stage: 2,
  });

  const propBool = buildTeamWakeupPayload({
    condition: "field",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    fieldTarget: "property",
    fieldPropertyId: "p-1",
    fieldPropertyType: "checkbox",
    fieldValue: "true",
    now,
  });
  expect(propBool && "condition" in propBool ? propBool.condition : undefined).toEqual({
    type: "issue_field",
    field: "property",
    property_id: "p-1",
    value: true,
  });

  const prDefault = buildTeamWakeupPayload({
    condition: "pull_request",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "check",
    now,
  });
  expect(prDefault && "condition" in prDefault ? prDefault.condition : undefined).toEqual({
    type: "pull_request",
    event: "checks_finished",
  });

  const tooBig = buildTeamWakeupPayload({
    condition: "at",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "a".repeat(WAKEUP_INSTRUCTION_MAX_BYTES + 1),
    now,
  });
  expect(tooBig).toBeNull();
});

test("Stage 4 Inbox: full query params, details preservation, GOAL grouping & user_id subscribe", async () => {
  const calls: Array<{ url: string; body: string }> = [];
  await withMockFetch(
    (url, init) => {
      calls.push({ url, body: typeof init?.body === "string" ? init.body : "" });
      if (url.includes("/inbox")) {
        return {
          body: {
            items: [
              {
                id: "inb-g1",
                issue_id: "iss-1",
                type: "goal_paused",
                goal_status: "paused",
                details: { goal_id: "g-99", reason: "budget" },
              },
            ],
            next_cursor: null,
            has_more: false,
          },
        };
      }
      return { body: { subscribed: true } };
    },
    async () => {
      const page = await fetchTeamInboxPage(MOCK_CREDS, "sp-1", {
        idleOnly: true,
        runningOnly: true,
        pinnedGroupId: "grp-1",
        receivedDates: ["today"],
        projects: ["p-1"],
        assignees: ["u-1"],
        labels: ["l-1"],
        dueDates: ["overdue"],
        today: "2026-12-24",
        timeZone: "Asia/Shanghai",
        groupId: "iss-9",
      });
      expect(page.items[0]?.goal_id).toBe("g-99");
      expect(page.items[0]?.goal_status).toBe("paused");
      expect(page.items[0]?.details?.reason).toBe("budget");
      expect(inboxGroupKey(page.items[0]!)).toBe("inb-g1");
      expect(formatInboxDetailLabel(page.items[0]!)).toContain("budget");

      await subscribeTeamIssue(MOCK_CREDS, "iss-1", undefined, "u-2");
      await unsubscribeTeamIssue(MOCK_CREDS, "iss-1", undefined, "u-2");
    },
  );
  expect(calls[0]?.url).toContain("idle_only=true");
  expect(calls[0]?.url).toContain("running_only=true");
  expect(calls[0]?.url).toContain("pinned_group_id=grp-1");
  expect(calls[0]?.url).toContain("received_dates=today");
  expect(calls[0]?.url).toContain("projects=p-1");
  expect(calls[0]?.url).toContain("time_zone=Asia%2FShanghai");
  expect(calls[0]?.url).toContain("group_id=iss-9");
  expect(JSON.parse(calls[1]!.body)).toEqual({ user_id: "u-2" });
  expect(JSON.parse(calls[2]!.body)).toEqual({ user_id: "u-2" });

  const base: TeamInboxEntry = {
    id: "inb-1",
    issue_id: "iss-1",
    title: "T",
    identifier: "BEA-1",
    status_name: "Open",
    priority: "medium",
    unread: true,
    summary: "",
    updated_at: "",
  };
  expect(formatInboxDetailLabel({ ...base, type: "status_changed", details: { to: "done" } })).toContain("done");
  expect(formatInboxDetailLabel({ ...base, type: "snooze_due", details: { updates: 3 } })).toContain("(3)");
  expect(formatInboxDetailLabel({ ...base, type: "reaction_added", details: { emoji: "👍" } })).toContain("👍");
  expect(formatInboxDetailLabel({ ...base, type: "quota_warning", details: { used_pct: 85.2 } })).toContain("85%");
  expect(formatInboxDetailLabel({ ...base, type: "children_done", details: { stage: 2, total: 5 } })).toContain("S2");
  expect(EMPTY_INBOX_FILTERS.projects).toEqual([]);
});

test("Stage 4 Skills & Code Repos: atomic files, error mapping, Git URL helpers & zero-SVN", async () => {
  const calls: Array<{ url: string; body: string }> = [];
  await withMockFetch(
    (url, init) => {
      calls.push({ url, body: typeof init?.body === "string" ? init.body : "" });
      if (url.includes("/skills")) {
        return {
          body: {
            id: "sk-1",
            name: "s1",
            description: "",
            content: "# s1",
            version: 1,
            can_manage: true,
            origin: { type: "manual" },
            labels: [],
          },
        };
      }
      return { body: { id: "proj-1", title: "P" } };
    },
    async () => {
      const sk = await createSpaceSkill(MOCK_CREDS, "sp-1", {
        name: "s1",
        description: "",
        content: "# s1",
        files: [{ path: "refs/a.md", content: "hi" }],
      });
      expect(sk.version).toBe(1);
      expect(sk.can_manage).toBe(true);

      await createSpaceProject(MOCK_CREDS, "sp-1", {
        name: "P",
        resources: [
          { kind: "awb", ref: { source: "shared" } },
          { kind: "svn", ref: { url: "svn://bad" } },
        ],
      });
    },
  );
  expect(JSON.parse(calls[0]!.body).files).toEqual([{ path: "refs/a.md", content: "hi" }]);
  expect(JSON.parse(calls[1]!.body).resources).toEqual([{ kind: "awb", ref: { source: "shared" } }]);

  expect(skillErrorText({ code: "team_skill_name_taken" }, true)).toContain("同名");
  expect(projectResourceErrorText({ code: "team_gitlab_repo_not_configured" }, true)).toContain("GitLab");
  expect(splitGitUrlRef("https://github.com/org/repo/tree/feat/a")).toEqual({
    url: "https://github.com/org/repo.git",
    ref: "feat/a",
  });
  expect(splitGitUrlRef("https://git.example.com/g/r/-/tree/dev")).toEqual({
    url: "https://git.example.com/g/r.git",
    ref: "dev",
  });
  expect(gitUrlProblem("https://user:secret@github.com/org/repo.git")).toBe("credentials");
  expect(gitUrlProblem("https://github.com/org/repo.git")).toBeNull();
  expect(gitUrlProblem("not a url")).toBe("invalid");
  expect(canManageSshMachine("admin", null, "u-1")).toBe(true);
  expect(canManageSshMachine("member", { lead_type: "member", lead_id: "u-1" }, "u-1")).toBe(true);
  expect(canManageSshMachine("member", { lead_type: "member", lead_id: "u-2" }, "u-1")).toBe(false);
  expect(resourceTitle({ kind: "ssh", label: "", ref: { user: "root", host: "10.0.0.1" } })).toBe("root@10.0.0.1");

  expect(parseSkillFrontmatter("---\nname: my-skill\ndescription: \"Does stuff\"\n---\n# Body")).toEqual({
    name: "my-skill",
    description: "Does stuff",
  });
  expect(parseSkillFrontmatter("# No frontmatter")).toEqual({});
  expect(
    extractSkillConflict({
      code: "team_skill_name_taken",
      data: { existing_skill: { id: "sk-9", name: "dup", can_overwrite: true } },
    }),
  ).toEqual({ id: "sk-9", name: "dup", can_overwrite: true });
  expect(extractSkillConflict({ code: "other" })).toBeNull();

  const gitRes = { kind: "awb" as const, ref: { source: "git", git_url: "https://git.example.com/org/app.git" } };
  expect(
    matchResourcePrepareFailure(gitRes, [
      { id: "r-1", status: "failed", failure_reason: "environment_prepare_failed", error: "clone failed https://git.example.com/org/app.git" },
    ])?.id,
  ).toBe("r-1");
  expect(
    matchResourcePrepareFailure(gitRes, [
      { id: "r-2", status: "completed", failure_reason: "environment_prepare_failed" },
    ]),
  ).toBeNull();
});

test("Stage 4B: archived inbox filter query params & extended wakeup payloads", async () => {
  let capturedUrl = "";
  await withMockFetch(
    (url) => {
      capturedUrl = url;
      return { body: { items: [], next_cursor: null, has_more: false } };
    },
    async () => {
      await fetchArchivedInboxPage(MOCK_CREDS, "sp-1", {
        receivedDates: ["last_7_days", "today"],
        projects: ["proj-1"],
        assignees: ["employee:e-1"],
        labels: ["lbl-1"],
        dueDates: ["overdue"],
        negated: ["projects"],
        today: "2026-12-24",
        timeZone: "Asia/Shanghai",
      });
    },
  );
  expect(capturedUrl).toContain("received_dates=last_7_days%2Ctoday");
  expect(capturedUrl).toContain("projects=proj-1");
  expect(capturedUrl).toContain("assignees=employee%3Ae-1");
  expect(capturedUrl).toContain("labels=lbl-1");
  expect(capturedUrl).toContain("due_dates=overdue");
  expect(capturedUrl).toContain("negated=projects");
  expect(capturedUrl).toContain("today=2026-12-24");
  expect(capturedUrl).toContain("time_zone=Asia%2FShanghai");

  const now = new Date("2026-12-24T10:00:00Z");
  const childStage = buildTeamWakeupPayload({
    condition: "children",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "stage done",
    childrenStage: 2,
    now,
  });
  expect(childStage && "condition" in childStage ? childStage.condition : undefined).toEqual({
    type: "children_done",
    stage: 2,
  });

  const fieldAssignee = buildTeamWakeupPayload({
    condition: "field",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "assigned",
    fieldTarget: "assignee",
    fieldAssigneeType: "employee",
    fieldValue: "e-2",
    now,
  });
  expect(fieldAssignee && "condition" in fieldAssignee ? fieldAssignee.condition : undefined).toEqual({
    type: "issue_field",
    field: "assignee",
    assignee_type: "employee",
    assignee_id: "e-2",
  });

  const fieldLabel = buildTeamWakeupPayload({
    condition: "field",
    atPreset: "1h",
    recurrence: "daily",
    until: "2026/12/31",
    employeeId: "e-1",
    instruction: "labeled",
    fieldTarget: "label",
    fieldValue: "lbl-9",
    now,
  });
  expect(fieldLabel && "condition" in fieldLabel ? fieldLabel.condition : undefined).toEqual({
    type: "issue_field",
    field: "label",
    label_id: "lbl-9",
  });
});
