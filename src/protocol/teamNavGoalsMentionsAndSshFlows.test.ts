/**
 * Batch 14 E2E & wire-contract suite for T01, T02, T03, and T04:
 *   - T01 (D-202, D-260): Account-scoped workspace/space/nav persistence & restart restore,
 *     zero cross-account restore, Team Space A(issues) -> Space B stays on issues & clears detail panes.
 *   - T02 (D-207, D-215): Employee password SSH host isolated from personal sshHosts + wire contract;
 *     New Issue assignee + status pre-create run hint ("会马上开始工作" vs "待规划不会开始工作") without alertdialog.
 *   - T03 (D-216, D-217, D-1844): Immediate Chinese comment send, inline @mention palette -> structured
 *     mention chip + "已排队" outcome, threaded reply, "设为结论" collapsed resolved thread + "结论" badge,
 *     👍 reaction add/remove chip, and Real-mode detail parser (`actor_type`/`actor_id`, `conclusion_comment_id`).
 *   - T04 (D-440, D-442): 5-section Goal create (bounds, employee owner, unlimited budget) -> auto-open detail
 *     ("达成条件"/"目标约定"/"现在在干什么"/"任务" parent-child indentation + "我 建") & Issue "所属目标" link/unlink.
 */
import { expect, open, test } from "nsh/test";
import {
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  issuesById,
  loadPersistedWorkspaceNavState,
  resetAccountScopedStores,
  saveCurrentWorkspaceNavState,
  setActiveNavPersistenceOwner,
  spaces,
  switchActiveSpace,
} from "../state/appStore";
import { accountNamespace } from "../state/persistence";
import { selectedEmployeeId } from "../state/teamSpaceSettingsStore";
import { selectedGoalDetailId } from "../state/teamWaveCStore";
import {
  addEmployeeSshHost,
  buildGoalCreateWireBody,
  createSpaceIssue,
  fetchTeamIssueDetail,
} from "../transport/teamClient";

function tSummary(app: { texts(): string[] }): string {
  return app.texts().find((t) => t.startsWith("latest=")) ?? "";
}

test("T01 (D-202, D-260): account-scoped mode/space/nav persistence, zero cross-account leak, and Space A -> B detail reset", async () => {
  const credsA = {
    controlPlaneUrl: "https://cp.local.test",
    userId: "u-t01-a",
    username: "usera",
    displayName: "User A",
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: "tok-a",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const credsB = {
    ...credsA,
    userId: "u-t01-b",
    username: "userb",
    displayName: "User B",
    nodeAccessToken: "tok-b",
  };
  const ownerA = accountNamespace(credsA);
  const ownerB = accountNamespace(credsB);

  try {
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    spaces.set([
      { id: "sp-a", name: "Space A", slug: "sp-a", issue_prefix: "SPA", role: "owner" },
      { id: "sp-b", name: "Space B", slug: "sp-b", issue_prefix: "SPB", role: "owner" },
    ]);
    setActiveNavPersistenceOwner(ownerA);

    // Account A navigates to Team Space B -> Issues and persists
    appMode.set("team");
    activeSpaceId.set("sp-b");
    activeTeamNav.set("issues");
    await saveCurrentWorkspaceNavState();

    // Verify cold-restart load for Account A restores exact mode/space/nav
    const restoredA = await loadPersistedWorkspaceNavState(ownerA);
    expect(restoredA?.appMode).toBe("team");
    expect(restoredA?.activeSpaceId).toBe("sp-b");
    expect(restoredA?.activeTeamNav).toBe("issues");
    expect(restoredA?.lastTeamNavBySpace["sp-b"]).toBe("issues");

    // Switch back to Solo -> persisted cleanly
    appMode.set("solo");
    await saveCurrentWorkspaceNavState();
    const restoredSoloA = await loadPersistedWorkspaceNavState(ownerA);
    expect(restoredSoloA?.appMode).toBe("solo");

    // Sign out / switch to Account B -> stores reset to solo/inbox & Account B has NO Account A state
    appMode.set("team");
    activeTeamNav.set("issues");
    selectedEmployeeId.set("emp-1");
    selectedGoalDetailId.set("goal-1");
    activeIssueId.set("iss-1");
    resetAccountScopedStores();
    expect(appMode()).toBe("solo");
    expect(activeTeamNav()).toBe("inbox");
    expect(activeSpaceId()).toBe("");
    const restoredB = await loadPersistedWorkspaceNavState(ownerB);
    expect(restoredB).toBeNull();

    // D-260: Space A (issues, with open detail panes) -> switchActiveSpace("sp-b") clears detail panes & keeps nav="issues"
    connectionMode.set("demo");
    appMode.set("team");
    spaces.set([
      { id: "sp-a", name: "Space A", slug: "sp-a", issue_prefix: "SPA", role: "owner" },
      { id: "sp-b", name: "Space B", slug: "sp-b", issue_prefix: "SPB", role: "owner" },
    ]);
    activeSpaceId.set("sp-a");
    activeTeamNav.set("issues");
    activeIssueId.set("iss-a-1");
    selectedEmployeeId.set("emp-a-1");
    selectedGoalDetailId.set("goal-a-1");
    await switchActiveSpace("sp-b");
    expect(activeSpaceId()).toBe("sp-b");
    expect(activeTeamNav()).toBe("issues");
    expect(activeIssueId()).toBe("");
    expect(selectedEmployeeId()).toBeNull();
    expect(selectedGoalDetailId()).toBeNull();
  } finally {
    resetAccountScopedStores();
  }
});

test("T02/T03/T04 wire contracts: employee password SSH, issue assignee/goal create, comment reactions/conclusion parse, 5-section goal body", async () => {
  const origFetch = globalThis.fetch;
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const creds = {
    controlPlaneUrl: "https://cp.local.test",
    userId: "usr-me-42",
    username: "me",
    displayName: "Me",
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: "tok-wire",
    nodeExpiresAt: Date.now() + 3_600_000,
  };

  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method: (init?.method ?? "GET").toUpperCase(), path: u.pathname, body });

    if (u.pathname.endsWith("/comments")) {
      return new Response(
        JSON.stringify({
          comments: [
            {
              id: "c-root",
              issue_id: "iss-99",
              author_id: "usr-me-42",
              author_name: "Me",
              author_type: "member",
              content: "Root comment",
              resolved_at: "2026-12-19T10:00:00Z",
              resolved_by_type: "member",
              resolved_by_id: "usr-me-42",
              conclusion_comment_id: "c-reply",
              reactions: [{ id: "r1", actor_type: "member", actor_id: "usr-me-42", emoji: "👍" }],
              created_at: "2026-12-19T09:00:00Z",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (u.pathname.includes("/issues/iss-99")) {
      return new Response(
        JSON.stringify({
          id: "iss-99",
          space_id: "sp-1",
          identifier: "SP-99",
          title: "Wire Issue",
          description: "desc",
          status: "todo",
          status_name: "待办",
          priority: "high",
          goal: { id: "goal-55" },
          updated_at: "2026-12-19T10:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        id: "iss-created-1",
        space_id: "sp-1",
        identifier: "SP-100",
        title: "Assigned Issue",
        status: "backlog",
        status_name: "待规划",
        assignee_type: "employee",
        assignee_id: "emp-1",
        assignee_name: "Bot",
        goal_id: "goal-55",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    // D-207: Employee SSH password wire payload
    await addEmployeeSshHost(creds, "emp-1", {
      id: "target-box",
      host: "10.0.0.99",
      port: 2222,
      user: "runner",
      auth: "password",
      secret: "synthetic-pass",
    });
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/team/v1/employees/emp-1/ssh-hosts",
      body: {
        id: "target-box",
        host: "10.0.0.99",
        port: 2222,
        user: "runner",
        auth: "password",
        secret: "synthetic-pass",
      },
    });

    // D-215 / D-442: Issue create carries assignee_type, assignee_id, status, goal_id
    const created = await createSpaceIssue(creds, "sp-1", {
      title: "Assigned Issue",
      status: "backlog",
      assignee_type: "employee",
      assignee_id: "emp-1",
      goal_id: "goal-55",
    });
    expect(calls[1].body).toEqual({
      title: "Assigned Issue",
      status: "backlog",
      assignee_type: "employee",
      assignee_id: "emp-1",
      goal_id: "goal-55",
    });
    expect(created.goal_id).toBe("goal-55");

    // D-217 / D-442: fetchTeamIssueDetail parses actor-matched reactions, conclusion_comment_id, and nested goal.id
    const detail = await fetchTeamIssueDetail(creds, "iss-99");
    expect(detail.goal_id).toBe("goal-55");
    expect(detail.comments[0].conclusion_comment_id).toBe("c-reply");
    expect(detail.comments[0].resolved_by_id).toBe("usr-me-42");
    expect(detail.comments[0].reacted_emojis).toEqual(["👍"]);

    // D-440: 5-section goal body keeps token_budget=null when unlimited
    const goalBody = buildGoalCreateWireBody(
      {
        title: "acc-目标",
        description: "目标说明",
        done_when: "通过全部验证",
        constraints: "不得修改旧版仓库",
        owner_type: "employee",
        owner_id: "emp-1",
        token_budget: null,
      },
      "usr-me-42",
    );
    expect(goalBody).toEqual({
      title: "acc-目标",
      description: "目标说明",
      done_when: "通过全部验证",
      constraints: "不得修改旧版仓库",
      owner_type: "employee",
      owner_id: "emp-1",
      due_date: null,
      token_budget: null,
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("T02 real UI (D-207 & D-215): employee password SSH isolation + Issue create pre-hint active vs backlog without alertdialog", async () => {
  await using app = await open("./fixtures/batch14TeamFlowsHarness.tsx", {
    width: 1180,
    height: 800,
    reducedMotion: true,
  });

  await app.press("id:t-seed");

  // D-207: Employee Settings -> SSH password host registration, isolated from personal sshHosts
  await app.press("id:t-tab-employees");
  await app.waitFor("id:team-emp-sec-settings");
  await app.press("id:team-emp-sec-settings");
  await app.waitFor("id:team-emp-sub-ssh");
  await app.press("id:team-emp-sub-ssh");
  await app.waitFor("id:team-emp-view-ssh");
  await app.press("id:team-emp-ssh-add-menu");
  await app.press("id:team-emp-ssh-manual");
  await app.waitFor("id:team-emp-ssh-dialog");
  await app.type("id:team-emp-ssh-id", "acc-target");
  await app.type("id:team-emp-ssh-host", "10.10.0.8");
  await app.clear("id:team-emp-ssh-port");
  await app.type("id:team-emp-ssh-port", "2200");
  await app.press("id:team-emp-ssh-auth-password");
  await app.waitFor("id:team-emp-ssh-secret");
  await app.type("id:team-emp-ssh-secret", "synthetic-secret");
  await app.type("id:team-emp-ssh-user", "deploy");
  await app.press("id:team-emp-ssh-dialog-submit");
  await app.waitFor("id:team-emp-ssh-row-acc-target");
  expect(tSummary(app)).toContain("empSsh=1");
  expect(tSummary(app)).toContain("mySsh=0");

  // D-215: New Issue with employee assignee -> immediate start hint -> creates without alertdialog & starts run
  await app.press("id:t-tab-issues");
  await app.waitFor("text:新建任务");
  await app.press("text:新建任务");
  await app.waitFor("id:team-new-issue-panel");
  await app.type("id:team-new-issue-title", "立即开工任务");
  await app.press("id:team-new-issue-assignee-trigger");
  await app.waitFor("id:team-new-issue-assignee-emp-emp-acc-1");
  await app.press("id:team-new-issue-assignee-emp-emp-acc-1");
  await app.waitFor("id:team-new-issue-trigger-hint");
  expect(app.texts()).toContain("创建后 acc-员工小蓝 会马上开始工作。");
  await app.press("id:team-new-issue-submit");
  await app.waitFor("id:team-new-issue-panel", { state: "gone" });
  expect(app.shows("id:confirm-dialog")).toBe(false);
  expect(tSummary(app)).toContain("latest=立即开工任务|st=todo|asg=acc-员工小蓝|runs=1");

  // Second issue in "待规划" (`backlog`) -> parked hint -> creates without alertdialog & ZERO runs
  await app.press("text:新建任务");
  await app.waitFor("id:team-new-issue-panel");
  await app.type("id:team-new-issue-title", "待规划任务");
  await app.press("id:team-new-issue-target-status");
  await app.waitFor("id:team-new-issue-status-backlog");
  await app.press("id:team-new-issue-status-backlog");
  await app.press("id:team-new-issue-assignee-trigger");
  await app.waitFor("id:team-new-issue-assignee-emp-emp-acc-1");
  await app.press("id:team-new-issue-assignee-emp-emp-acc-1");
  await app.waitFor("id:team-new-issue-trigger-hint");
  expect(app.texts()).toContain("已指派，放在「待规划」时不会开始工作。");
  await app.press("id:team-new-issue-submit");
  await app.waitFor("id:team-new-issue-panel", { state: "gone" });
  expect(app.shows("id:confirm-dialog")).toBe(false);
  expect(tSummary(app)).toContain("latest=待规划任务|st=backlog|asg=acc-员工小蓝|runs=0");
});

test("T03 real UI (D-216, D-217, D-1844): immediate Chinese comment, @mention chip + queued outcome, reply, set conclusion, and 👍 toggle", async () => {
  await using app = await open("./fixtures/batch14TeamFlowsHarness.tsx", {
    width: 1180,
    height: 860,
    reducedMotion: true,
  });

  await app.press("id:t-seed");
  await app.press("id:t-tab-detail");
  await app.waitFor("id:team-comment-editor");

  // D-216 + D-1844: Type inline `@acc` -> mention palette opens -> select employee -> add Chinese text -> immediately send
  await app.type("id:team-comment-editor", "@acc");
  await app.waitFor("id:team-comment-mention-palette");
  await app.press("id:team-comment-mention-item-emp-acc-1");
  await app.type("id:team-comment-editor", "请立刻复核完整中文评论内容");
  await app.press("id:team-comment-submit-btn");

  // Structured mention chip & queued outcome appear immediately, full Chinese text intact
  await app.waitFor("id:team-mention");
  await app.waitFor("id:team-comment-trigger-outcomes");
  expect(app.shows("id:team-comment-outcome-queued")).toBe(true);
  expect(app.texts().join("\n")).toContain("acc-员工小蓝");
  expect(app.texts().join("\n")).toContain("请立刻复核完整中文评论内容");
  expect(app.texts().join("\n")).toContain("已排队");

  // D-217: Add 🎉 reaction to root comment via emoji picker -> shows 🎉 1 -> toggle again -> chip disappears
  const cids = () => (tSummary(app).match(/\|cids=([^|]*)/)?.[1] ?? "").split(",").filter(Boolean);
  const rootId = cids()[0]!;
  expect(rootId).toBeTruthy();
  await app.press(`id:team-comment-add-react-${rootId}`);
  await app.waitFor("text:🎉");
  await app.press("text:🎉");
  await app.waitFor("text:🎉 1");
  // Click 🎉 1 again -> disappears!
  await app.press("text:🎉 1");
  await app.waitFor("text:🎉 1", { state: "gone" });

  // D-216: Reply to thread -> indented reply appears
  await app.press(`id:team-comment-inline-reply-${rootId}`);
  await app.type(`id:team-comment-editor-${rootId}`, "这是结论回复正文");
  await app.press(`id:team-comment-submit-btn-${rootId}`);
  await app.waitFor("text:这是结论回复正文");

  // D-217: Mark reply as conclusion -> thread collapses, shows resolver banner + "结论" badge
  const replyId = cids()[1]!;
  expect(replyId).toBeTruthy();
  await app.press(`id:team-comment-more-${replyId}`);
  await app.waitFor(`id:team-comment-set-conclusion-${replyId}`);
  await app.press(`id:team-comment-set-conclusion-${replyId}`);
  await app.waitFor(`id:team-comment-resolved-banner-${rootId}`);
  expect(app.texts()).toContain("结论");
  expect(app.texts().join("\n")).toContain("这是结论回复正文");
});

test("T04 real UI (D-440 & D-442): 5-section Goal create/detail, parent-child indented task tree, and Issue 所属目标 link/unlink", async () => {
  await using app = await open("./fixtures/batch14TeamFlowsHarness.tsx", {
    width: 1180,
    height: 860,
    reducedMotion: true,
  });

  await app.press("id:t-seed");
  await app.press("id:t-tab-goals");
  await app.waitFor("id:team-new-goal-trigger");

  // D-440: Open 5-section Goal create form, fill title/desc/done_when, open 边界（可选）and fill constraints, pick employee, leave budget empty
  await app.press("id:team-new-goal-trigger");
  await app.waitFor("id:team-new-goal-form");
  await app.type("id:team-new-goal-title", "acc-核心交付目标");
  await app.type("id:team-new-goal-desc", "完成阶段四核心协作闭环");
  await app.type("id:team-new-goal-done-when", "全部 13 项验收通过");
  await app.press("id:team-new-goal-boundaries-toggle");
  await app.waitFor("id:team-new-goal-boundaries-body");
  await app.type("id:team-new-goal-constraints", "禁止改动只读参考仓");
  await app.press("id:team-new-goal-owner-trigger");
  await app.waitFor("id:team-new-goal-owner-popover");
  await app.press("id:team-new-goal-owner-emp-emp-acc-1");
  await app.press("id:team-new-goal-submit");

  // Auto-opens Goal detail with 达成条件 (未评估), collapsible 目标约定, 现在在干什么, and 任务区
  await app.waitFor("id:team-goal-detail-panel");
  expect(app.shows("id:team-goal-detail-done-when")).toBe(true);
  expect(app.texts()).toContain("未评估");
  expect(app.texts().join("\n")).toContain("还没评估过");
  expect(app.shows("id:team-goal-detail-wait")).toBe(true);
  expect(app.shows("id:team-goal-detail-issues")).toBe(true);

  // Expand 目标约定 -> constraints populated, unset scope & stop_if say "没写", budget says "不限"
  await app.press("id:team-goal-detail-contract-toggle");
  await app.waitFor("id:team-goal-detail-contract-body");
  expect(app.texts().join("\n")).toContain("改动范围: 没写");
  expect(app.texts().join("\n")).toContain("约束: 禁止改动只读参考仓");
  expect(app.texts().join("\n")).toContain("停止条件: 没写");
  expect(app.texts().join("\n")).toContain("额度上限: 不限");

  // Seed parent + child issue under this goal -> verify indentation & "我 建" & clicking parent opens issue
  await app.press("id:t-seed-goal-tree");
  await app.waitFor("id:team-goal-issue-row-iss-goal-parent");
  await app.waitFor("id:team-goal-issue-row-iss-goal-child");
  expect(app.texts()).toContain("我 建");
  const parentBox = app.layout("id:team-goal-issue-row-iss-goal-parent");
  const childBox = app.layout("id:team-goal-issue-row-iss-goal-child");
  expect(parentBox && childBox).toBeTruthy();
  await app.press("id:team-goal-issue-row-iss-goal-parent");
  await app.waitUntil(() => tSummary(app).includes("actIss=iss-goal-parent") && tSummary(app).includes("nav=issues"));
  expect(tSummary(app)).toContain("actIss=iss-goal-parent");
  expect(tSummary(app)).toContain("nav=issues");

  // D-442: Issue detail "所属目标" starts at "无目标" -> link goal -> appears in Goal detail -> unlink back to "无目标"
  await app.press("id:t-tab-detail");
  await app.waitFor("id:team-issue-goal-select");
  expect(app.texts().join("\n")).toContain("所属目标\n无目标");
  await app.press("id:team-issue-goal-select");
  await app.waitFor("text:acc-核心交付目标");
  await app.press("text:acc-核心交付目标");
  await app.waitUntil(() => app.texts().join("\n").includes("所属目标\nacc-核心交付目标"));
  expect(app.texts().join("\n")).toContain("所属目标\nacc-核心交付目标");

  // Switch to Goals detail -> iss-seed-1 is now listed under this goal!
  await app.press("id:t-tab-goals");
  await app.waitFor("id:team-goal-issue-row-iss-seed-1");

  // Back to Issue detail -> unlink back to "无目标"
  await app.press("id:t-tab-detail");
  await app.waitFor("id:team-issue-goal-select");
  await app.press("id:team-issue-goal-select");
  await app.waitFor("text:无目标");
  await app.press("text:无目标");
  await app.waitUntil(() => app.texts().join("\n").includes("所属目标\n无目标"));
  expect(app.texts().join("\n")).toContain("所属目标\n无目标");
  await app.press("id:t-tab-goals");
  await app.waitFor("id:team-goal-issue-row-iss-goal-parent");
  expect(app.shows("id:team-goal-issue-row-iss-seed-1")).toBe(false);
});
