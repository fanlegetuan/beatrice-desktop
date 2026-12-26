import { expect, test } from "nsh/test";
import { buildChatInteractionReplyCommand } from "../features/team/EmployeeChatP2Controls";
import { filterInboxEntries } from "../features/team/inboxModel";
import { connectionMode, credentials } from "../state/appStore";
import { generateDiagnosticsUploadCode, uploadDiagnosticsLogsAction } from "../state/app/workspaceActions";
import { recordClientLog } from "../state/diagnosticsStore";
import {
  codexSmartSubagentRouting,
  setCodexSmartSubagentRoutingAction,
  setPersonalPref,
  subagentModel,
} from "../state/m3Store";
import { runChatCommandAction } from "../state/teamP2/chatP2Store";
import {
  issueReactedByMeByIssue,
  issueReactionsByIssue,
  toggleIssueReactionAction,
} from "../state/teamP2/issuesInboxP2Store";
import {
  spaceCustomProperties,
  updateSpacePropertyAction,
} from "../state/teamP1/spaceSettingsP1Store";
import {
  createAutopilotAction,
  createGoalAction,
  createSquadAction,
  spaceEmployees,
  spaceSquads,
} from "../state/teamStore";
import { fetchSubagentSettings } from "../transport/nodeM3/skillsPluginsApi";
import {
  fetchAutopilotRuns,
  fetchIssuePullRequestsBundle,
  fetchSpaceMemberCandidates,
  fetchTeamInboxPage,
  fetchTeamIssueDetail,
  linkIssuePullRequest,
  updateSpaceWorkflow,
} from "../transport/teamClient";
import { fetchProjectResourceFileContent } from "../transport/teamP2/employeesProjectsApi";
import type { AwbSessionCredentials } from "../transport/types";

const REAL_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "tok-test-1",
  userId: "usr-me-1",
  username: "alice",
  displayName: "Alice",
  nodeExpiresAt: Date.now() + 3600_000,
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Batch 1: Space Settings wire contracts (candidates, property option IDs, workflow 409 mapping)", async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  let wfAttempt = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });

    if (url.includes("/team/v1/spaces/sp-1/candidates")) {
      return makeJsonResponse({
        result: [
          { user_id: "usr-cand-1", username: "alice", display_name: "Alice Lin", avatar: "" },
        ],
      });
    }
    if (url.includes("/team/v1/properties/prop-1") && method === "PATCH") {
      return makeJsonResponse({ result: { id: "prop-1" } });
    }
    if (url.includes("/team/v1/workflows/wf-1") && method === "PATCH") {
      wfAttempt += 1;
      if (wfAttempt === 1) {
        return makeJsonResponse(
          {
            error: "choose a destination status for 2 issue(s)",
            code: "workflow_status_mapping_required",
            data: {
              plan: {
                required: [{ status_key: "qa", issue_count: 2, suggested_status_key: "in_review" }],
                unchanged: [{ status_key: "todo", issue_count: 3 }],
                total_issues: 5,
              },
            },
          },
          409,
        );
      }
      return makeJsonResponse({
        result: { id: "wf-1", space_id: "sp-1", name: "Delivery", steps: body.steps },
      });
    }
    return makeJsonResponse({ result: {} });
  }) as typeof fetch;

  try {
    // 1. Candidate search
    const cands = await fetchSpaceMemberCandidates(REAL_CREDS, "sp-1", { q: "alice", after: "a0" });
    expect(cands).toHaveLength(1);
    expect(cands[0].user_id).toBe("usr-cand-1");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toContain("/team/v1/spaces/sp-1/candidates?q=alice&after=a0");

    // 2. Property edit preserves option IDs and colors
    spaceCustomProperties.set([
      {
        id: "prop-1",
        name: "Wave",
        type: "select",
        description: "",
        config: { options: [{ id: "opt-keep-1", name: "W1", color: "#3b82f6" }] },
      },
    ]);
    await updateSpacePropertyAction("real", REAL_CREDS, "prop-1", {
      name: "Wave",
      description: "Target wave",
      options: [
        { id: "opt-keep-1", name: "Wave 1", color: "#3b82f6" },
        { name: "Wave 2", color: "#10b981" },
      ],
    });
    const propCall = calls.find((c) => c.url.includes("/team/v1/properties/prop-1"));
    expect(propCall?.method).toBe("PATCH");
    expect(propCall?.body).toEqual({
      name: "Wave",
      description: "Target wave",
      config: {
        options: [
          { id: "opt-keep-1", name: "Wave 1", color: "#3b82f6" },
          { name: "Wave 2", color: "#10b981" },
        ],
      },
    });

    // 3. Workflow 409 status_mapping plan unwrap + retry with status_mapping
    let caughtPlan: unknown = null;
    try {
      await updateSpaceWorkflow(REAL_CREDS, "wf-1", {
        name: "Delivery",
        description: "",
        steps: [{ status_key: "todo" }, { status_key: "in_review" }, { status_key: "done" }, { status_key: "cancelled" }],
      });
    } catch (err) {
      const e = err as { status?: number; code?: string; data?: { plan?: unknown } };
      expect(e.status).toBe(409);
      expect(e.code).toBe("workflow_status_mapping_required");
      caughtPlan = e.data?.plan;
    }
    expect(caughtPlan).toEqual({
      required: [{ status_key: "qa", issue_count: 2, suggested_status_key: "in_review" }],
      unchanged: [{ status_key: "todo", issue_count: 3 }],
      total_issues: 5,
    });
    await updateSpaceWorkflow(REAL_CREDS, "wf-1", {
      name: "Delivery",
      description: "",
      steps: [{ status_key: "todo" }, { status_key: "in_review" }, { status_key: "done" }, { status_key: "cancelled" }],
      status_mapping: { qa: "in_review" },
    });
    const wfRetry = calls[calls.length - 1];
    expect((wfRetry.body as Record<string, unknown>).status_mapping).toEqual({ qa: "in_review" });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Batch 1: Client log upload and Subagent settings RPC contracts", async () => {
  const prevFetch = globalThis.fetch;
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let failSubagentSet = false;

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? "{}")) as {
      id: number;
      method: string;
      params: Record<string, unknown>;
    };
    rpcCalls.push({ method: parsed.method, params: parsed.params });
    if (parsed.method === "client_log_upload") {
      return makeJsonResponse({
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          uploadCode: (parsed.params.meta as Record<string, unknown>).uploadCode,
          records: (parsed.params.logs as unknown[]).length,
          day: "2026-12-21",
        },
      });
    }
    if (parsed.method === "subagent_settings_get") {
      return makeJsonResponse({
        jsonrpc: "2.0",
        id: parsed.id,
        result: { codexSmartSubagentRouting: true },
      });
    }
    if (parsed.method === "subagent_settings_set") {
      if (failSubagentSet) {
        return makeJsonResponse({
          jsonrpc: "2.0",
          id: parsed.id,
          error: { code: -32000, message: "write_failed" },
        });
      }
      return makeJsonResponse({ jsonrpc: "2.0", id: parsed.id, result: { ok: true } });
    }
    return makeJsonResponse({ jsonrpc: "2.0", id: parsed.id, result: {} });
  }) as typeof fetch;

  try {
    // 4. Crockford uploadCode & exact client_log_upload meta/log fields
    const code = generateDiagnosticsUploadCode();
    expect(/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/.test(code)).toBe(true);

    connectionMode.set("real");
    credentials.set(REAL_CREDS);
    recordClientLog("info", "test-scope", "Batch 1 log check");
    const uploadRes = await uploadDiagnosticsLogsAction();
    expect(/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/.test(uploadRes.uploadCode)).toBe(true);

    const logCall = rpcCalls.find((c) => c.method === "client_log_upload");
    expect(logCall).toBeDefined();
    const meta = logCall!.params.meta as Record<string, unknown>;
    expect(meta.uploadCode).toBe(uploadRes.uploadCode);
    expect(meta.userId).toBe("usr-me-1");
    expect(meta.reason).toBe("manual");
    const firstLog = (logCall!.params.logs as Array<Record<string, unknown>>)[0];
    expect(typeof firstLog.msg).toBe("string");
    expect(firstLog.src).toBe("renderer");
    expect("message" in firstLog).toBe(false);

    // 5. Subagent settings RPC contract
    const got = await fetchSubagentSettings(REAL_CREDS);
    expect(got.codexSmartSubagentRouting).toBe(true);

    // Updating local Claude subagent model must NOT send invalid `{ defaultModel }` to RPC
    const beforeCount = rpcCalls.length;
    setPersonalPref("subagentModel", "claude-haiku-4-5");
    expect(subagentModel()).toBe("claude-haiku-4-5");
    expect(rpcCalls.length).toBe(beforeCount);

    // Toggling Codex smart routing sends exact boolean key and rolls back on failure
    codexSmartSubagentRouting.set(false);
    await setCodexSmartSubagentRoutingAction("real", REAL_CREDS, true);
    expect(codexSmartSubagentRouting()).toBe(true);
    const setCall = rpcCalls.find((c) => c.method === "subagent_settings_set");
    expect(setCall?.params).toEqual({ codexSmartSubagentRouting: true });

    failSubagentSet = true;
    let rejected = false;
    try {
      await setCodexSmartSubagentRoutingAction("real", REAL_CREDS, false);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    expect(codexSmartSubagentRouting()).toBe(true);
  } finally {
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    globalThis.fetch = prevFetch;
  }
});

test("Batch 1: Inbox non-issue routing, Goal/Autopilot/Squad validation, Webhook secret, and Run history", async () => {
  const prevFetch = globalThis.fetch;
  const prevEmps = spaceEmployees();
  const prevSquads = spaceSquads();

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/team/v1/spaces/sp-1/inbox")) {
      return makeJsonResponse({
        result: {
          items: [
            {
              id: "notif-issue-1",
              issue_id: "iss-1",
              issue_identifier: "DEMO-1",
              issue_title: "Export Excel",
              issue_status: "in_progress",
              read: false,
            },
            {
              id: "notif-goal-1",
              issue_id: null,
              goal_id: "goal-9",
              goal_title: "Ship Q4 Release",
              type: "goal_digest",
              body: "Progress 80%",
              read: false,
            },
            {
              id: "notif-qc-fail-1",
              issue_id: null,
              type: "quick_create_failed",
              title: "Quick create failed",
              failed: true,
              failure_text: "quota exhausted",
              read: false,
            },
          ],
          has_more: false,
        },
      });
    }
    if (url.includes("/team/v1/spaces/sp-1/autopilots") && method === "POST") {
      return makeJsonResponse({
        result: {
          id: "ap-wh-1",
          title: "GitLab Hook",
          status: "active",
          triggers: [
            {
              id: "tapt-1",
              kind: "webhook",
              webhook_token: "whk_secret_once_999",
              webhook_path: "/team/hooks/autopilots/whk_secret_once_999",
            },
          ],
        },
      });
    }
    if (url.includes("/team/v1/autopilots/ap-wh-1/runs")) {
      return makeJsonResponse({
        result: [
          {
            id: "apr-1",
            source: "webhook",
            status: "failed",
            run_status: "failed",
            failure_reason: "signature invalid",
            triggered_at: "2026-12-21T01:00:00Z",
            last_attempt_at: "2026-12-21T01:05:00Z",
            active: false,
          },
          {
            id: "apr-2",
            source: "schedule",
            status: "succeeded",
            issue_id: "iss-99",
            issue_identifier: "DEMO-99",
            issue_title: "Daily Digest",
            triggered_at: "2026-12-21T02:00:00Z",
            active: false,
          },
        ],
      });
    }
    return makeJsonResponse({ result: {} });
  }) as typeof fetch;

  try {
    // 6. Inbox wire mapping + wire status_key filter
    const page = await fetchTeamInboxPage(REAL_CREDS, "sp-1");
    expect(page.items).toHaveLength(3);
    expect(page.items[0].issue_id).toBe("iss-1");
    expect(page.items[0].status_key).toBe("in_progress");
    expect(page.items[1].issue_id).toBe("");
    expect(page.items[1].goal_id).toBe("goal-9");
    expect(page.items[2].issue_id).toBe("");
    expect(page.items[2].type).toBe("quick_create_failed");

    const filtered = filterInboxEntries(page.items, {
      unreadOnly: false,
      idleOnly: false,
      runningOnly: false,
      priorities: [],
      statuses: ["in_progress"],
      types: [],
      negated: [],
    });
    expect(filtered.map((x) => x.id)).toEqual(["notif-issue-1"]);

    // 7a. Real mode rejects Goal/Autopilot/Squad without employee or squad
    spaceEmployees.set([]);
    spaceSquads.set([]);
    let goalErr = false;
    try {
      await createGoalAction({
        creds: REAL_CREDS,
        mode: "real",
        spaceId: "sp-1",
        title: "No owner",
        done_when: "All green",
        refreshToken: async () => REAL_CREDS,
      });
    } catch {
      goalErr = true;
    }
    expect(goalErr).toBe(true);

    let apErr = false;
    try {
      await createAutopilotAction({
        creds: REAL_CREDS,
        mode: "real",
        spaceId: "sp-1",
        name: "No exec",
        schedule: "0 9 * * *",
        refreshToken: async () => REAL_CREDS,
      });
    } catch {
      apErr = true;
    }
    expect(apErr).toBe(true);

    let sqErr = false;
    try {
      await createSquadAction({
        creds: REAL_CREDS,
        mode: "real",
        spaceId: "sp-1",
        name: "No leader",
        refreshToken: async () => REAL_CREDS,
      });
    } catch {
      sqErr = true;
    }
    expect(sqErr).toBe(true);

    // 7b. Webhook secret preserved on create + run history server fields mapped
    const createdAp = await createAutopilotAction({
      creds: REAL_CREDS,
      mode: "real",
      spaceId: "sp-1",
      name: "GitLab Hook",
      schedule: "",
      assignee_type: "employee",
      assignee_id: "emp-1",
      trigger_kind: "webhook",
      refreshToken: async () => REAL_CREDS,
    });
    expect(createdAp?.created_webhook?.webhook_token).toBe("whk_secret_once_999");
    expect(createdAp?.created_webhook?.webhook_url).toBe(
      "https://cp.test.local/team/hooks/autopilots/whk_secret_once_999",
    );

    const runs = await fetchAutopilotRuns(REAL_CREDS, "ap-wh-1");
    expect(runs).toHaveLength(2);
    expect(runs[0].source).toBe("webhook");
    expect(runs[0].started_at).toBe("2026-12-21T01:05:00Z");
    expect(runs[0].summary).toBe("signature invalid");
    expect(runs[1].source).toBe("schedule");
    expect(runs[1].summary).toBe("DEMO-99 · Daily Digest");
  } finally {
    spaceEmployees.set(prevEmps);
    spaceSquads.set(prevSquads);
    globalThis.fetch = prevFetch;
  }
});

test("Batch 1: Linked PR html_url/id, Issue reactions ownership, Metadata endpoints, and Project file preview kind routing", async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body: unknown }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });

    if (url.includes("/team/v1/issues/iss-5/pull-requests")) {
      return makeJsonResponse({
        result: {
          pull_requests: [
            {
              id: "tpr-real-42",
              title: "Fix batch 1 contracts",
              html_url: "https://gitlab.internal/eng/app/-/merge_requests/42",
              state: "open",
            },
          ],
          auto_complete: { disabled: false },
        },
      });
    }
    if (url.endsWith("/team/v1/issues/iss-5")) {
      return makeJsonResponse({
        result: {
          id: "iss-5",
          space_id: "sp-1",
          identifier: "DEMO-5",
          title: "Contracts",
          description: "",
          status: "in_progress",
          priority: "high",
          metadata: { env: "staging" },
          reactions: [
            { id: "rx-1", actor_type: "member", actor_id: "usr-other-9", emoji: "👍" },
            { id: "rx-2", actor_type: "member", actor_id: "usr-me-1", emoji: "🚀" },
          ],
        },
      });
    }
    if (url.endsWith("/team/v1/issues/iss-5/comments")) {
      return makeJsonResponse({ result: [] });
    }
    if (url.includes("/team/v1/project-resources/")) {
      return new Response(`content-for:${url}`, { status: 200 });
    }
    return makeJsonResponse({ result: {} });
  }) as typeof fetch;

  try {
    // 9. Linked PR html_url & real IDs from { pull_requests, auto_complete }
    const prBundle = await fetchIssuePullRequestsBundle(REAL_CREDS, "iss-5");
    const prs = prBundle.pull_requests;
    expect(prs).toEqual([
      {
        id: "tpr-real-42",
        title: "Fix batch 1 contracts",
        url: "https://gitlab.internal/eng/app/-/merge_requests/42",
        state: "open",
      },
    ]);
    const linked = await linkIssuePullRequest(REAL_CREDS, "iss-5", { url: "https://gitlab.internal/eng/app/-/merge_requests/42" });
    expect(linked.pull_requests.map((pr) => [pr.id, pr.url])).toEqual([["tpr-real-42", "https://gitlab.internal/eng/app/-/merge_requests/42"]]);

    // 10. Issue reactions ownership: clicking someone else's 👍 sends POST (not DELETE!)
    const detail = await fetchTeamIssueDetail(REAL_CREDS, "iss-5");
    expect(detail.reactions).toEqual({ "👍": 1, "🚀": 1 });
    expect(detail.reacted_emojis).toEqual(["🚀"]);
    expect(detail.meta).toEqual({ env: "staging" });

    issueReactionsByIssue.set({ "iss-5": { ...(detail.reactions ?? {}) } });
    issueReactedByMeByIssue.set({ "iss-5": [...(detail.reacted_emojis ?? [])] });

    await toggleIssueReactionAction("real", REAL_CREDS, "iss-5", "👍");
    const addCall = calls.find(
      (c) => c.url.includes("/team/v1/issues/iss-5/reactions") && c.method === "POST",
    );
    expect(addCall?.body).toEqual({ emoji: "👍" });
    expect(issueReactionsByIssue()["iss-5"]["👍"]).toBe(2);
    expect(issueReactedByMeByIssue()["iss-5"]).toContain("👍");

    await toggleIssueReactionAction("real", REAL_CREDS, "iss-5", "👍");
    const delCall = calls.find(
      (c) => c.url.endsWith("/team/v1/issues/iss-5/reactions") && c.method === "DELETE",
    );
    expect(delCall?.body).toEqual({ emoji: "👍" });
    expect(issueReactionsByIssue()["iss-5"]["👍"]).toBe(1);
    expect(issueReactedByMeByIssue()["iss-5"]).not.toContain("👍");

    // 11. Project file preview routes by resource kind (shared -> files, git -> git, ssh -> ssh)
    await fetchProjectResourceFileContent(REAL_CREDS, "res-shared", { path: "README.md", kind: "shared" });
    await fetchProjectResourceFileContent(REAL_CREDS, "res-git", { path: "src/app.ts", kind: "git" });
    await fetchProjectResourceFileContent(REAL_CREDS, "res-ssh", { path: "etc/hosts", kind: "ssh" });
    expect(calls.some((c) => c.url.includes("/project-resources/res-shared/files/content?path=README.md"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/project-resources/res-git/git/content?path=src%2Fapp.ts"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/project-resources/res-ssh/ssh/content?path=etc%2Fhosts"))).toBe(true);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Batch 1: Team Chat interaction reply sends exact { request_id, expected_revision, type: 'reply', interaction_id, response }", async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method, url, body });
    return makeJsonResponse({
      result: { command_id: "cmd-1", status: "completed", revision: 8, generation: "gen-1" },
    });
  }) as typeof fetch;

  try {
    const planAllowBody = buildChatInteractionReplyCommand({
      interaction: {
        id: "int-plan-1",
        kind: "plan_review",
        request: { prompt: "Approve deployment plan?" },
      },
      decision: "allow",
      revision: 7,
      requestId: "req-plan-1",
    });
    const res = await runChatCommandAction("real", REAL_CREDS, "chat-42", planAllowBody);
    expect(res.revision).toBe(8);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toContain("/team/v1/chats/chat-42/commands");
    expect(calls[0].body).toEqual({
      request_id: "req-plan-1",
      expected_revision: 7,
      type: "reply",
      interaction_id: "int-plan-1",
      response: { kind: "plan_review", behavior: "allow" },
    });

    const planDenyBody = buildChatInteractionReplyCommand({
      interaction: { id: "int-plan-2", kind: "plan_review", request: {} },
      decision: "deny",
      revision: 8,
      requestId: "req-plan-2",
    });
    expect(planDenyBody.response).toEqual({ kind: "plan_review", behavior: "deny" });

    const qBody = buildChatInteractionReplyCommand({
      interaction: {
        id: "int-q-1",
        kind: "ask_user_question",
        request: { questions: [{ header: "Target env", question: "Which env?" }] },
      },
      decision: "answer",
      revision: 9,
      answerText: "staging",
      requestId: "req-q-1",
    });
    expect(qBody).toEqual({
      request_id: "req-q-1",
      expected_revision: 9,
      type: "reply",
      interaction_id: "int-q-1",
      response: { kind: "ask_user_question", answers: { "Target env": "staging" } },
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

