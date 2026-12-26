import { describe, expect, test } from "nsh/test";
import {
  buildAutopilotCreateWireBody,
  createAutopilotTrigger,
  createSpaceIssue,
  deleteAutopilotTrigger,
  disableIssueWakeup,
  enableIssueWakeup,
  fetchAutopilotDetail,
  fetchGoalDetail,
  fetchIssueRuns,
  fetchSpaceAutopilots,
  fetchTeamIssueDetail,
  patchAutopilot,
  patchAutopilotTrigger,
  previewTeamTemplate,
  renderIssueQuickAction,
  rotateAutopilotWebhookToken,
  setAutopilotWebhookSigningSecret,
  triggerGoalAction,
  triggerIssueWakeup,
  undoTeamTemplateInstall,
} from "../transport/teamClient";
import type { AwbSessionCredentials } from "../transport/types";
import {
  applyChoice,
  bindingsReady,
  createdItems,
  defaultChoice,
  installBody,
  missingDependencies,
  nameProblems,
  publishCatalog,
  publishable,
  squadsToRead,
  withMissing,
  emptySelection,
  PUBLISH_KINDS,
  type PreviewItem,
  type PublishKind,
  type Row,
} from "../features/team/teamTemplatesModel";
import { normalizeCustomPropertyWireValue } from "../features/team/issuePropertyValue";
import { buildTeamWakeupPayload } from "../features/team/wakeupCreateModel";
import {
  clearCreateIssueDraft,
  getCreateIssueDraft,
  hasCreateIssueDraft,
  resetAllCreateIssueDrafts,
  saveCreateIssueDraft,
} from "../state/createIssueDraftStore";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example.test",
  userId: "usr-1",
  username: "tester",
  displayName: "Tester",
  nodeId: "node-1",
  nodeUrl: "https://node.example.test",
  nodeAccessToken: "ntok-b2",
  nodeExpiresAt: Date.now() + 3_600_000,
};

function withMockFetch<T>(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
    return await handler(url, init ?? {});
  }) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

describe("Help Manual Full Parity Audit — B-Batch 2 (B4 Autopilots, B5 Templates, B6 Goals, B7 Issues/Comments)", () => {
  test("B4: Autopilots zero/multi triggers, timezone, edit PATCH, trigger CRUD, webhook rotate/HMAC & rule versions", async () => {
    // 1. Zero-trigger & multi-trigger wire body
    const zeroBody = buildAutopilotCreateWireBody(
      { name: "Manual Only", schedule: "", triggers: [] },
      "emp-1",
    );
    expect(zeroBody.triggers).toEqual([]);

    const multiBody = buildAutopilotCreateWireBody(
      {
        name: "Multi Rule",
        schedule: "0 8 * * *",
        triggers: [
          { kind: "schedule", cron_expression: "0 8 * * 1-5", timezone: "America/New_York" },
          {
            kind: "webhook",
            event_filters: [{ event: "merge_request", actions: ["open", "merge"] }],
            signing_secret: "super-secret-key-123456",
          },
        ],
      },
      "emp-1",
    );
    expect(Array.isArray(multiBody.triggers)).toBe(true);
    expect((multiBody.triggers as Array<Record<string, unknown>>).length).toBe(2);
    expect((multiBody.triggers as Array<Record<string, unknown>>)[0]).toEqual({
      kind: "schedule",
      cron_expression: "0 8 * * 1-5",
      timezone: "America/New_York",
    });
    expect((multiBody.triggers as Array<Record<string, unknown>>)[1]).toEqual({
      kind: "webhook",
      event_filters: [{ event: "merge_request", actions: ["open", "merge"] }],
      signing_secret: "super-secret-key-123456",
    });

    // 2. Wire calls: list zero-trigger, detail rule_versions, full PATCH, trigger CRUD, rotate & HMAC secret
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    await withMockFetch(
      (url, init) => {
        const u = new URL(url);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method: init.method ?? "GET", path: u.pathname, body });
        if (u.pathname.endsWith("/spaces/sp-1/autopilots")) {
          return new Response(
            JSON.stringify({ autopilots: [{ id: "ap-zero", title: "Zero", triggers: [], status: "active" }] }),
            { status: 200 },
          );
        }
        if (u.pathname.endsWith("/autopilots/ap-1") && (init.method ?? "GET") === "GET") {
          return new Response(
            JSON.stringify({
              id: "ap-1",
              title: "Daily QA",
              description: "Run checks",
              triggers: [{ id: "tr-1", kind: "webhook", webhook_token_hint: "abcd", has_signing_secret: true, signing_secret_hint: "9999" }],
              rule_versions: [
                { id: "rv-1", created_at: "2026-12-20T09:00:00Z", actor_name: "Alice", changed: ["description", "triggers"] },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.pathname.endsWith("/rotate-webhook-token")) {
          return new Response(
            JSON.stringify({ id: "tr-1", kind: "webhook", webhook_token: "awt_fresh_9999", webhook_path: "/team/hooks/autopilots/awt_fresh_9999" }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ id: "tr-2", kind: "webhook", has_signing_secret: true }), { status: 200 });
      },
      async () => {
        const list = await fetchSpaceAutopilots(CREDS, "sp-1");
        expect(list[0].trigger_kinds).toEqual([]);
        const detail = await fetchAutopilotDetail(CREDS, "ap-1");
        expect(detail?.rule_versions?.length).toBe(1);
        expect(detail?.rule_versions?.[0].changed).toEqual(["description", "triggers"]);

        await patchAutopilot(CREDS, "ap-1", {
          title: "Updated QA",
          description: "New Runbook",
          execution_mode: "run_only",
          issue_title_template: "QA {{date}}",
          subscriber_ids: ["usr-1"],
        });
        await createAutopilotTrigger(CREDS, "ap-1", { kind: "schedule", cron_expression: "30 9 * * *", timezone: "UTC" });
        await patchAutopilotTrigger(CREDS, "ap-1", "tr-1", { event_filters: [{ event: "push" }] });
        const rotated = await rotateAutopilotWebhookToken(CREDS, "ap-1", "tr-1");
        expect(rotated.webhook_token).toBe("awt_fresh_9999");
        expect(rotated.webhook_url).toBe("https://cp.example.test/team/hooks/autopilots/awt_fresh_9999");
        await setAutopilotWebhookSigningSecret(CREDS, "ap-1", "tr-1", "new-hmac-secret-12345678");
        await deleteAutopilotTrigger(CREDS, "ap-1", "tr-2");
      },
    );

    const patchCall = calls.find((c) => c.method === "PATCH" && c.path === "/team/v1/autopilots/ap-1");
    expect(patchCall?.body).toEqual({
      title: "Updated QA",
      description: "New Runbook",
      execution_mode: "run_only",
      issue_title_template: "QA {{date}}",
      subscriber_ids: ["usr-1"],
    });
    const secretCall = calls.find((c) => c.method === "PUT" && c.path === "/team/v1/autopilots/ap-1/triggers/tr-1/signing-secret");
    expect(secretCall?.body).toEqual({ signing_secret: "new-hmac-secret-12345678" });
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/team/v1/autopilots/ap-1/triggers/tr-2")).toBe(true);
  });

  test("B5: Templates exclude personal quick actions/views/default workflow, auto-match skills, per-emp overrides & undo details", async () => {
    const all: Partial<Record<PublishKind, Row[]>> = {
      employee: [{ id: "e1", name: "Active", skills: [{ id: "s1", name: "Lint" }] }, { id: "e2", name: "Gone", archived_at: "2026-12-01" }],
      skill: [{ id: "s1", name: "Lint", labels: [{ id: "l-sk", name: "Frontend" }] }],
      squad: [{ id: "sq1", name: "Core", leader_id: "e1", member_count: 9, member_preview: [] }],
      workflow: [{ id: "wf-def", name: "Default", is_default: true }, { id: "wf", name: "Review", steps: [{ handler: { type: "squad", id: "sq1" } }] }],
      quick_action: [{ id: "qa-pub", name: "Public", visibility: "public", status: "active" }, { id: "qa-priv", name: "Mine", visibility: "private", status: "active" }],
      skill_label: [{ id: "l-sk", name: "Frontend" }],
      view: [{ id: "v", name: "Board", shared: true, config: {} }, { id: "v-own", name: "Own", shared: false }, { id: "v-my", name: "My", shared: true, config: { scope: "my" } }],
    };
    const lists = Object.fromEntries(PUBLISH_KINDS.map((kind) => [kind, (all[kind] ?? []).filter((row) => publishable(kind, row))])) as Record<PublishKind, Row[]>;
    const catalog = publishCatalog(lists);
    expect(PUBLISH_KINDS.flatMap((kind) => catalog.options[kind].map((option) => option.id))).toEqual(["e1", "s1", "sq1", "wf", "qa-pub", "l-sk", "v"]);

    // The workflow needs its squad, that its leader, the leader a skill, and the skill its label.
    const chosen = { ...emptySelection(), workflow: ["wf"] };
    expect(missingDependencies(catalog.dependencies, chosen).map((dependency) => dependency.needs[0]?.id)).toEqual(["sq1"]);
    expect(squadsToRead(lists, catalog.dependencies, chosen)).toEqual(["sq1"]);
    expect(withMissing(chosen, catalog.dependencies)).toEqual({ ...emptySelection(), workflow: ["wf"], squad: ["sq1"], employee: ["e1"], skill: ["s1"], skill_label: ["l-sk"] });

    await withMockFetch(
      (url) => {
        if (url.endsWith("/preview")) {
          return new Response(
            JSON.stringify({
              version: 2,
              items: [
                { kind: "skill", key: "s1", name: "Lint", conflict: true, existing_id: "sk-local-1" },
                { kind: "employee", key: "e1", name: "QA Bot", new_name: "QA Bot (2)", conflict: true, needs: ["s1"], engine: "claude", env_keys: ["API_KEY"] },
                { kind: "autopilot", key: "a1", name: "Nightly", needs: ["e1"], bindings: [{ key: "project", kind: "project", name: "project", required: false }] },
              ],
              existing: {
                skill: [{ id: "sk-local-1", name: "Lint" }],
                project: [{ id: "proj-1", name: "Main App" }],
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            id: "inst-1",
            status: "undone",
            removed: [{ kind: "skill", id: "sk-new", name: "Lint" }],
            kept: [{ kind: "employee", id: "e-new", name: "QA Bot", reason: "has_runs" }],
          }),
          { status: 200 },
        );
      },
      async () => {
        const preview = await previewTeamTemplate(CREDS, "tpl-1", "sp-1");
        const items = preview.items as PreviewItem[];
        const defaults = Object.fromEntries(items.map((item) => [item.key, defaultChoice(item)]));
        // A skill of the same name is used, a digital employee of the same name gets another one.
        expect(defaults.s1).toEqual({ action: "use", id: "sk-local-1" });
        expect(defaults.e1).toMatchObject({ action: "create", name: "QA Bot (2)" });

        const without = applyChoice(defaults, items, "e1", { action: "skip" });
        expect(without.a1).toEqual({ action: "skip" });
        const again = applyChoice(without, items, "a1", { action: "create", name: "Nightly" });
        expect(again.e1).toMatchObject({ action: "create" });
        expect(again.s1).toEqual({ action: "use", id: "sk-local-1" });

        // Nothing is decided for the user: even a place that may stay empty wants a word.
        const autopilot = items.find((item) => item.key === "a1")!;
        expect(bindingsReady(autopilot, { action: "create", name: "Nightly" })).toBe(false);
        expect(bindingsReady(autopilot, { action: "create", name: "Nightly", bindings: { project: null } })).toBe(true);

        expect(nameProblems(items, { ...defaults, e1: { action: "create", name: "qa bot" } })).toEqual({ e1: "taken" });
        expect(
          installBody({
            s1: defaults.s1!,
            e1: { action: "create", name: " QA Bot (2) ", runtime: { engine: "codex", model: "gpt-5.4", effort: "high" }, env: { API_KEY: "secret-1" } },
            a1: { action: "create", name: "Nightly", bindings: { project: "proj-1" } },
          }),
        ).toEqual({
          s1: { action: "use", id: "sk-local-1" },
          e1: { action: "create", name: "QA Bot (2)", engine: "codex", model: "gpt-5.4", effort: "high", env: { API_KEY: "secret-1" } },
          a1: { action: "create", name: "Nightly", bindings: { project: "proj-1" } },
        });
        expect(createdItems({ employees: { e1: "emp-9" } }, items, { e1: "QA Bot (2)" })).toEqual([{ kind: "employee", id: "emp-9", name: "QA Bot (2)" }]);

        const undoRes = await undoTeamTemplateInstall(CREDS, "inst-1");
        expect(undoRes.removed).toHaveLength(1);
        expect(undoRes.kept[0].reason).toBe("has_runs");
      },
    );
  });

  test("B6: Goal detail parses pause_reason, blockers, Round N iterations, evaluation evidence, usage & resume content", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    await withMockFetch(
      (url, init) => {
        const u = new URL(url);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method: init.method ?? "GET", path: u.pathname, body });
        if (u.pathname.endsWith("/goals/g-1") && (init.method ?? "GET") === "GET") {
          return new Response(
            JSON.stringify({
              id: "g-1",
              title: "Ship v2",
              status: "running",
              paused: true,
              pause_reason: "question",
              pause_detail: { question: "Use option A or B?" },
              iteration_count: 3,
              iterations: [{ id: "it-3", seq: 3, role: "work", phase: "done", passed: 1, total: 2, tokens: 45000, submission: "Checked API" }],
              evaluation: {
                verdict: "not_met",
                items: [
                  { condition: "Tests pass", met: true, evidence: "All 120 unit tests green" },
                  { condition: "Docs updated", met: false, evidence: "Missing changelog" },
                ],
              },
              usage: { budget: { goal_id: "g-1", limit: 200000, used: 90000 } },
              updates: [{ id: "u-1", kind: "comment", author_name: "Alice", content: "Pick option A", created_at: "2026-12-20T10:00:00Z" }],
              issues: [],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      async () => {
        const res = await fetchGoalDetail(CREDS, "g-1");
        expect(res.goal.paused).toBe(true);
        expect(res.goal.pause_reason).toBe("question");
        expect(res.goal.pause_detail?.question).toBe("Use option A or B?");
        expect(res.goal.iteration_count).toBe(3);
        expect(res.goal.evaluation?.items).toHaveLength(2);
        expect(res.goal.evaluation?.items[0].evidence).toBe("All 120 unit tests green");
        expect(res.goal.usage?.used_tokens).toBe(90000);
        expect(res.goal.usage?.budget_limit).toBe(200000);
        expect(res.comments?.[0].content).toBe("Pick option A");

        await triggerGoalAction(CREDS, "g-1", "resume", undefined, "Continue with option A");
        await triggerGoalAction(CREDS, "g-1", "pause");
      },
    );
    const resumeCall = calls.find((c) => c.path === "/team/v1/goals/g-1/resume");
    expect(resumeCall?.body).toEqual({ content: "Continue with option A" });
    const pauseCall = calls.find((c) => c.path === "/team/v1/goals/g-1/pause");
    expect(pauseCall?.body).toEqual({});
  });

  test("B7: CreateIssue draft store, 11 custom property normalizers, wakeup MR/other_issue/continuous & comment slash render", async () => {
    // 1. Draft store per-space isolation
    resetAllCreateIssueDrafts();
    saveCreateIssueDraft("sp-a", {
      mode: "manual",
      title: "Fix login",
      description: "Details",
      agentPrompt: "",
      statusKey: "todo",
      priority: "high",
      projectId: null,
      parentId: null,
      labelIds: [],
      startDate: null,
      dueDate: null,
      assignee: null,
    });
    expect(hasCreateIssueDraft("sp-a")).toBe(true);
    expect(hasCreateIssueDraft("sp-b")).toBe(false);
    expect(getCreateIssueDraft("sp-a")?.title).toBe("Fix login");
    clearCreateIssueDraft("sp-a");
    expect(hasCreateIssueDraft("sp-a")).toBe(false);

    // 2. All 11 custom property normalizers
    expect(normalizeCustomPropertyWireValue("text", " hello ")).toBe("hello");
    expect(normalizeCustomPropertyWireValue("number", "42.5")).toBe(42.5);
    expect(normalizeCustomPropertyWireValue("select", "opt-1")).toBe("opt-1");
    expect(normalizeCustomPropertyWireValue("multi_select", ["a", "b"])).toEqual(["a", "b"]);
    expect(normalizeCustomPropertyWireValue("date", "2026-12-31")).toBe("2026-12-31");
    expect(normalizeCustomPropertyWireValue("checkbox", true)).toBe(true);
    expect(normalizeCustomPropertyWireValue("checkbox", false)).toBeNull();
    expect(normalizeCustomPropertyWireValue("url", "https://example.com")).toBe("https://example.com");
    expect(normalizeCustomPropertyWireValue("actor", "member:u1")).toBe("member:u1");
    expect(normalizeCustomPropertyWireValue("multi_actor", ["member:u1"])).toEqual(["member:u1"]);
    expect(normalizeCustomPropertyWireValue("multi_text", "a, b")).toEqual(["a", "b"]);
    expect(normalizeCustomPropertyWireValue("multi_url", "https://a.test, https://b.test")).toEqual(["https://a.test", "https://b.test"]);

    // 3. Wakeup payloads: MR conflicts, linked issue status, issue_field, continuous max_fires
    const mrPayload = buildTeamWakeupPayload({
      condition: "pull_request",
      atPreset: "1h",
      recurrence: "daily",
      until: "2026/12/31",
      employeeId: "emp-1",
      instruction: "Resolve merge conflicts",
      prEvent: "conflicts",
      eventMode: "continuous",
      maxFires: 10,
      waitDays: 3,
      onTimeout: "end",
    });
    expect(mrPayload).toEqual({
      kind: "event",
      mode: "continuous",
      employee_id: "emp-1",
      instruction: "Resolve merge conflicts",
      expires_in_seconds: 3 * 86400,
      on_timeout: "end",
      max_fires: 10,
      condition: { type: "pull_request", event: "conflicts" },
    });

    const linkedPayload = buildTeamWakeupPayload({
      condition: "other_issue",
      atPreset: "1h",
      recurrence: "daily",
      until: "2026/12/31",
      employeeId: "emp-1",
      instruction: "Start review once blocker finishes",
      otherIssueId: "iss-99",
      otherIssueState: "in_review",
    });
    expect(linkedPayload).toEqual({
      kind: "event",
      mode: "once",
      employee_id: "emp-1",
      instruction: "Start review once blocker finishes",
      expires_in_seconds: 7 * 86400,
      on_timeout: "wake",
      condition: { type: "other_issue", issue_id: "iss-99", state: "in_review" },
    });

    // 4. Wire routes: allow_duplicate, properties parsing, wakeup enable/disable/trigger, quick-action render, run comment link
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    await withMockFetch(
      (url, init) => {
        const u = new URL(url);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method: init.method ?? "GET", path: u.pathname, body });
        if (u.pathname.endsWith("/issues/iss-1") && (init.method ?? "GET") === "GET") {
          return new Response(
            JSON.stringify({ id: "iss-1", identifier: "BEA-1", title: "Demo", properties: { p1: "val", p2: true }, comments: [] }),
            { status: 200 },
          );
        }
        if (u.pathname.endsWith("/render")) {
          return new Response(JSON.stringify({ content: "Rendered QA checklist" }), { status: 200 });
        }
        if (u.pathname.endsWith("/issues/iss-1/runs")) {
          return new Response(
            JSON.stringify({
              runs: [{ id: "run-1", status: "queued", employee_name: "Bot", trigger_comment_id: "c-1", wait_reason: "node_busy", timeline_output: "Queued" }],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ id: "iss-new", identifier: "BEA-2", title: "Dup" }), { status: 200 });
      },
      async () => {
        await createSpaceIssue(CREDS, "sp-1", { title: "Dup", allow_duplicate: true });
        const detail = await fetchTeamIssueDetail(CREDS, "iss-1");
        expect(detail.properties).toEqual({ p1: "val", p2: true });
        const rendered = await renderIssueQuickAction(CREDS, "iss-1", "qa-1");
        expect(rendered).toBe("Rendered QA checklist");
        const runs = await fetchIssueRuns(CREDS, "iss-1");
        expect(runs[0].trigger_comment_id).toBe("c-1");
        expect(runs[0].wait_reason).toBe("node_busy");
        await disableIssueWakeup(CREDS, "iss-1", "wk-1");
        await enableIssueWakeup(CREDS, "iss-1", "wk-1", { revision: 2 });
        await triggerIssueWakeup(CREDS, "iss-1", "wk-1");
      },
    );
    expect(calls.find((c) => c.path === "/team/v1/spaces/sp-1/issues")?.body).toMatchObject({ title: "Dup", allow_duplicate: true });
    expect(calls.some((c) => c.method === "POST" && c.path === "/team/v1/issues/iss-1/quick-actions/qa-1/render")).toBe(true);
    expect(calls.some((c) => c.method === "POST" && c.path === "/team/v1/issues/iss-1/wakeups/wk-1/disable")).toBe(true);
    expect(calls.find((c) => c.path === "/team/v1/issues/iss-1/wakeups/wk-1/enable")?.body).toEqual({ revision: 2 });
    expect(calls.some((c) => c.method === "POST" && c.path === "/team/v1/issues/iss-1/wakeups/wk-1/trigger")).toBe(true);
  });
});
