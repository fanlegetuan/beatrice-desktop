/**
 * [INPUT]:  Batch 7 Team Conversations, Goals, Digital Employees List/Create, Squads & Usage modules
 *           (`createSpaceGoal`, `createSpaceSquad`, `createSpaceEmployee`, `sendEmployeeDraftTurn`,
 *            `ChatThreadListPane`, `CreateGoalDialog`, `CreateEmployeePage`, `CreateSquadDialog`, `TeamUsageView`).
 * [OUTPUT]: Dedicated Batch 7 wire contract & headless UI parity tests covering `#60–#64, #69–#74`.
 * [POS]:    Permanent Batch 7 visual & UX parity regression suite (`src/protocol/refPackBatch7Parity.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { describe, expect, open, test } from "nsh/test";
import { createSpaceEmployee } from "../transport/team/employeesChatsApi";
import { createSpaceGoal, createSpaceSquad } from "../transport/team/orgApi";
import { sendEmployeeDraftTurn } from "../transport/teamP2/employeesProjectsApi";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-alice",
  username: "alice",
  displayName: "Alice",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-batch7",
  nodeExpiresAt: Date.now() + 3_600_000,
};

describe("RefPack Batch 7: Wire contracts (Goals, Squads, Employees & AI Draft)", () => {
  test("POST /team/v1/spaces/{spaceId}/goals sends squad owner, 5 sections, due_date & token_budget", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      return new Response(
        JSON.stringify({
          id: "goal-squad-1",
          title: body.title,
          status: "active",
          owner_type: body.owner_type,
          owner_id: body.owner_id,
          done_when: body.done_when,
          scope: body.scope,
          constraints: body.constraints,
          stop_if: body.stop_if,
          due_date: body.due_date,
          token_budget: body.token_budget,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const created = await createSpaceGoal(MOCK_CREDS, "sp-demo", {
        title: "压测 p95 低于 3 秒",
        description: "覆盖全部对外接口",
        done_when: "压测报告 p95 < 3s\n缓存命中优先",
        scope: "web/**，prototype/ 只读",
        constraints: "禁止批量脚本转换",
        stop_if: "核心依赖停服超过 1 小时",
        owner_type: "squad",
        owner_id: "sq-core",
        due_date: "2026-12-31",
        token_budget: 2_000_000,
      });

      expect(calls.length).toBe(1);
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toContain("/team/v1/spaces/sp-demo/goals");
      expect(calls[0].body).toMatchObject({
        title: "压测 p95 低于 3 秒",
        description: "覆盖全部对外接口",
        done_when: "压测报告 p95 < 3s\n缓存命中优先",
        scope: "web/**，prototype/ 只读",
        constraints: "禁止批量脚本转换",
        stop_if: "核心依赖停服超过 1 小时",
        owner_type: "squad",
        owner_id: "sq-core",
        due_date: "2026-12-31",
        token_budget: 2_000_000,
      });
      expect(created.id).toBe("goal-squad-1");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("POST /team/v1/spaces/{spaceId}/squads + /members sends typed member & employee entries", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      if (url.endsWith("/squads")) {
        return new Response(
          JSON.stringify({
            id: "sq-fe-1",
            name: body.name,
            description: body.description,
            leader_id: body.leader_id,
            avatar: body.avatar,
            members: [],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      const created = await createSpaceSquad(MOCK_CREDS, "sp-demo", {
        name: "前端攻坚小队",
        description: "负责前端视觉迁移与回归",
        leader_id: "emp-assistant",
        avatar: "preset-3",
        members: [
          { member_type: "member", member_id: "usr-bob" },
          { member_type: "employee", member_id: "emp-codex" },
        ],
      });

      expect(created.id).toBe("sq-fe-1");
      expect(calls.length).toBe(3);
      expect(calls[0].url).toContain("/team/v1/spaces/sp-demo/squads");
      expect(calls[0].body).toMatchObject({
        name: "前端攻坚小队",
        description: "负责前端视觉迁移与回归",
        leader_id: "emp-assistant",
        avatar: "preset-3",
      });
      expect(calls[1].url).toContain("/team/v1/squads/sq-fe-1/members");
      expect(calls[1].body).toEqual({ member_type: "member", member_id: "usr-bob", role: "" });
      expect(calls[2].url).toContain("/team/v1/squads/sq-fe-1/members");
      expect(calls[2].body).toEqual({ member_type: "employee", member_id: "emp-codex", role: "" });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("POST /team/v1/spaces/{spaceId}/employees sends avatar, starters & skill_ids and draft turn posts exact body", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      if (url.endsWith("/employees/draft")) {
        return new Response(
          JSON.stringify({
            session_id: "draft-sess-1",
            reply: "已起草完成",
            patch: { name: "克劳德", description: "前端工程助手" },
            messages: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          id: "emp-claude-1",
          name: body.name,
          display_name: body.name,
          engine: body.engine,
          model: body.model,
          avatar: body.avatar,
          starters: body.starters,
          skill_ids: body.skill_ids,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const draftRes = await sendEmployeeDraftTurn(MOCK_CREDS, "sp-demo", {
        message: "帮我建一个前端 PR 审查员工",
        engine: "claude",
        model: "claude-sonnet-4-6",
        turn_id: "turn-1",
        draft: { name: "" },
      });
      expect(draftRes.session_id).toBe("draft-sess-1");
      expect(calls[0].url).toContain("/team/v1/spaces/sp-demo/employees/draft");
      expect(calls[0].body).toMatchObject({
        message: "帮我建一个前端 PR 审查员工",
        engine: "claude",
        model: "claude-sonnet-4-6",
        turn_id: "turn-1",
      });

      const created = await createSpaceEmployee(MOCK_CREDS, "sp-demo", {
        name: "克劳德",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        description: "前端工程助手",
        instructions: "专注 React 与 TypeScript 审查。",
        access: "space",
        max_concurrent: 6,
        avatar: "preset-0",
        starters: [{ label: "审查最新 PR", prompt: "请帮我审查最新的前端 PR" }],
        skill_ids: ["sk-c7n-cli"],
      });
      expect(created.id).toBe("emp-claude-1");
      expect(calls[1].url).toContain("/team/v1/spaces/sp-demo/employees");
      expect(calls[1].body).toMatchObject({
        name: "克劳德",
        engine: "claude",
        model: "claude-sonnet-4-6",
        avatar: "preset-0",
        starters: [{ label: "审查最新 PR", prompt: "请帮我审查最新的前端 PR" }],
        skill_ids: ["sk-c7n-cli"],
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("RefPack Batch 7: Headless UI parity (#60-#64, #69-#74)", () => {
  test("Chat floating search pickers, Goals centered modal + boundaries, Employees narrow + 50/50 Create, Squads modal & Usage 2x2 KPI", async () => {
    await using app = await open("../../scripts/refpack-batch7-capture-app.tsx", {
      platform: "windows",
      width: 1018,
      height: 710,
      reducedMotion: true,
      clock: { time: 1_797_731_940_000 },
    });

    // #60 & #61: Chat full-width list + floating search picker
    await app.waitFor("id:team-chat-list-pane", { timeout: 15_000 });
    expect(app.texts().join("\n")).toContain("创建前端工程师克劳德数字员工");
    await app.press("id:team-chat-new-btn");
    await app.waitFor("id:team-chat-new-picker");
    await app.type("id:team-chat-new-search", "codex");
    expect(app.shows("id:team-chat-new-pick-emp-codex")).toBe(true);
    expect(app.shows("id:team-chat-new-pick-emp-assistant")).toBe(false);
    await app.keyboard.press("escape");
    await app.waitFor("id:team-chat-new-picker", { state: "gone" });

    // #62-#64: Goals empty -> centered modal -> boundaries expand -> Escape closes
    await app.press("id:team-nav-goals");
    await app.waitFor("id:team-goals-empty");
    await app.press("id:team-new-goal-trigger");
    await app.waitFor("id:team-new-goal-form");
    expect(app.shows("id:team-new-goal-boundaries-body")).toBe(false);
    await app.press("id:team-new-goal-boundaries-toggle");
    await app.waitFor("id:team-new-goal-boundaries-body");
    expect(app.shows("id:team-new-goal-scope")).toBe(true);
    expect(app.shows("id:team-new-goal-constraints")).toBe(true);
    expect(app.shows("id:team-new-goal-stop-if")).toBe(true);
    await app.keyboard.press("escape");
    await app.waitFor("id:team-new-goal-form", { state: "gone" });

    // #69-#71: Employees narrow list + 50/50 split CreateEmployeePage + AI draft + Skill switch + Starters
    await app.press("id:team-nav-employees");
    await app.waitFor("id:team-employees-list");
    expect(app.shows("id:team-emp-install-template-btn")).toBe(true);
    expect(app.shows("id:team-emp-filter-model")).toBe(true);
    await app.press("id:team-new-emp-toggle");
    await app.waitFor("id:team-new-emp-form");
    expect(app.shows("id:team-emp-ai-draft-pane")).toBe(true);
    await app.press("id:team-emp-ai-example-0");
    await app.wait(50);
    expect(app.shows("id:team-new-emp-skill-toggle-sk-c7n-cli")).toBe(true);
    await app.press("id:team-new-emp-skill-toggle-sk-c7n-cli");
    await app.press("id:team-new-emp-add-starter");
    expect(app.shows("id:team-new-emp-starter-label-0")).toBe(true);
    await app.press("id:team-new-emp-cancel");
    await app.waitFor("id:team-employees-list");

    // #72 & #73: Squads empty -> centered CreateSquadDialog -> Leader & Members pickers -> Escape closes
    await app.press("id:team-nav-squads");
    await app.waitFor("id:team-squads-empty");
    await app.press("id:team-squad-new-toggle");
    await app.waitFor("id:team-new-squad-dialog");
    await app.press("id:team-new-squad-leader-trigger");
    await app.waitFor("id:team-new-squad-leader-popover");
    await app.press("id:team-new-squad-leader-opt-emp-assistant");
    await app.press("id:team-new-squad-members-trigger");
    await app.waitFor("id:team-new-squad-members-popover");
    await app.press("id:team-new-squad-member-opt-member-usr-bob");
    await app.keyboard.press("escape"); // closes popover
    await app.keyboard.press("escape"); // closes dialog
    await app.waitFor("id:team-new-squad-dialog", { state: "gone" });

    // #74: Usage Overview 2x2 KPI grid + Tokens metric switch
    await app.press("id:team-nav-usage");
    await app.waitFor("id:team-usage-panel");
    const usageText = app.texts().join("\n");
    expect(usageText).toContain("$1.74");
    expect(usageText).toContain("4.4M");
    expect(usageText).toContain("51");
  });
});
