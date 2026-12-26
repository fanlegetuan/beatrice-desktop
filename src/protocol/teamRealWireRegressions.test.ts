/**
 * Real-mode wire regressions that Demo-only coverage missed:
 *   - `trigger_outcomes[]` shape (`triggers.py:_outcome`), so blocked triggers are not shown as queued
 *   - steering rules for a comment that reaches a running employee
 *   - retry-stable comment submissions
 *   - issue lists larger than the Control Plane's default 100-row page
 *   - project lead and project activity rows, which carry ids instead of names
 *   - issue timelines longer than one 80-entry page, and employee configuration history
 */
import { describe, expect, test } from "nsh/test";
import { setAppLocale } from "../i18n";
import { describeEmployeeRevision } from "../features/team/employeeRevisionFormat";
import { describeProjectActivity } from "../features/team/issueActivityFormat";
import {
  commentDraftKeys,
  getOrCreateCommentSubmission,
  resolveCommentSteering,
  setCommentDraft,
} from "../features/team/issueDetailModel";
import { groupProjects, projectLeadName } from "../features/team/orgPagesModel";
import {
  issueTimelineByIssue,
  issueTimelineCursorByIssue,
  loadIssueP1DetailsAction,
  loadOlderIssueTimelineAction,
} from "../state/teamP1Store";
import { uploadTeamSpaceBlob } from "../transport/teamP2Client";
import { setSpaceCatalog } from "../team/spaceCatalog";
import { createSpaceProject, fetchSpaceIssues, fetchSpaceProjects, parseTriggerOutcomes } from "../transport/teamClient";
import type { AwbSessionCredentials, TeamProjectActivity } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "user_0000000000000001",
  username: "me",
  displayName: "Me",
  nodeId: "local",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "tok",
  nodeExpiresAt: Date.now() + 3_600_000,
};

async function withFetch<T>(
  respond: (url: URL, method: string) => unknown,
  run: (urls: string[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL | { url?: string }, init?: { method?: string }) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
    const url = new URL(raw);
    urls.push(`${url.pathname}${url.search}`);
    return new Response(JSON.stringify(respond(url, init?.method ?? "GET")), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    return await run(urls);
  } finally {
    globalThis.fetch = original;
  }
}

test("parseTriggerOutcomes keeps the server's target, status and reason", () => {
  expect(
    parseTriggerOutcomes([
      { target_type: "employee", target_id: "emp-1", status: "blocked", reason_code: "invocation_not_allowed" },
      { target_type: "squad", target_id: "sq-1", status: "coalesced", reason_code: "coalesced" },
      { target_type: "employee", target_id: "emp-2", status: "someday" },
      null,
    ]),
  ).toEqual([
    { target_type: "employee", target_id: "emp-1", status: "blocked", reason_code: "invocation_not_allowed" },
    { target_type: "squad", target_id: "sq-1", status: "coalesced", reason_code: "coalesced" },
  ]);
  expect(parseTriggerOutcomes(undefined)).toEqual([]);
});

describe("resolveCommentSteering", () => {
  const comments = [
    { id: "root-a", thread_root_id: "root-a" },
    { id: "reply-a", thread_root_id: "root-a" },
    { id: "root-b", thread_root_id: "root-b" },
  ];
  const base = { comments, body: "continue", attachmentCount: 0, preferred: "steer" as const, choice: null };
  const fromThreadA = { status: "running", trigger_comment_id: "reply-a" };
  const fromAssignment = { status: "running", trigger_comment_id: null };

  test("a reply steers by default only into a run triggered from its own thread", () => {
    expect(resolveCommentSteering({ ...base, run: fromThreadA, parentId: "root-a" }).action).toBe("steer");
    expect(resolveCommentSteering({ ...base, run: fromThreadA, parentId: "root-b" }).action).toBe("after_run");
    expect(resolveCommentSteering({ ...base, run: fromAssignment, parentId: "root-a" }).action).toBe("after_run");
  });

  test("a top-level comment steers by default only into a run no comment triggered", () => {
    expect(resolveCommentSteering({ ...base, run: fromAssignment, parentId: null }).action).toBe("steer");
    expect(resolveCommentSteering({ ...base, run: fromThreadA, parentId: null }).action).toBe("after_run");
  });

  test("attachments, skill links and a dispatched run rule steering out, even when chosen", () => {
    const attached = resolveCommentSteering({ ...base, run: fromAssignment, parentId: null, attachmentCount: 1, choice: "steer" });
    expect(attached).toEqual({ action: "after_run", canSteer: false, attachmentsBlockSteer: true });
    const skill = resolveCommentSteering({ ...base, run: fromAssignment, parentId: null, body: "[/fix](slash://skill/sk-1)" });
    expect(skill.canSteer).toBe(false);
    const dispatched = resolveCommentSteering({ ...base, run: { status: "dispatched" }, parentId: null, choice: "steer" });
    expect(dispatched.action).toBe("after_run");
  });

  test("an explicit choice wins, and no active run means no action", () => {
    expect(resolveCommentSteering({ ...base, run: fromThreadA, parentId: "root-b", choice: "steer" }).action).toBe("steer");
    expect(resolveCommentSteering({ ...base, run: fromAssignment, parentId: null, choice: "restart" }).action).toBe("restart");
    expect(resolveCommentSteering({ ...base, run: null, parentId: null }).action).toBe(null);
  });
});

test("retrying a comment after the run ended reuses the request id and its original routing", async () => {
  const key = commentDraftKeys.new("sp-retry", "iss-retry");
  const first = await getOrCreateCommentSubmission(key, "sig", "text", { suppress_employee_ids: [], steer_run_ids: ["run-1"] });
  expect(first.isRetry).toBe(false);
  await setCommentDraft(key, "text");
  const retry = await getOrCreateCommentSubmission(key, "sig", "text", { suppress_employee_ids: [], steer_run_ids: [] });
  expect(retry).toEqual({ requestId: first.requestId, routing: { suppress_employee_ids: [], steer_run_ids: ["run-1"] }, isRetry: true });
  await setCommentDraft(key, "edited");
  const edited = await getOrCreateCommentSubmission(key, "sig-2", "edited", { suppress_employee_ids: [], steer_run_ids: [] });
  expect(edited.isRetry).toBe(false);
  expect(edited.requestId === first.requestId).toBe(false);
  await setCommentDraft(key, "");
});

describe("fetchSpaceIssues paging", () => {
  const all = Array.from({ length: 1130 }, (_, i) => ({ id: `iss-${i}`, identifier: `T-${i}`, title: `Issue ${i}`, status: "todo" }));
  const serve = (url: URL) => {
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 100), 500);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return { issues: all.slice(offset, offset + limit), total: all.length };
  };

  test("reads every page of a list longer than the server default", async () => {
    await withFetch(serve, async (urls) => {
      const rows = await fetchSpaceIssues(CREDS, "sp-1");
      expect(rows.length).toBe(1130);
      expect(new Set(rows.map((r) => r.id)).size).toBe(1130);
      expect(urls).toEqual([
        "/team/v1/spaces/sp-1/issues",
        "/team/v1/spaces/sp-1/issues?limit=500&offset=100",
        "/team/v1/spaces/sp-1/issues?limit=500&offset=600",
        "/team/v1/spaces/sp-1/issues?limit=500&offset=1100",
      ]);
    });
  });

  test("keeps the scope on later pages and makes one request for a short list", async () => {
    await withFetch(serve, async (urls) => {
      await fetchSpaceIssues(CREDS, "sp-1", { mineOnly: true, scope: "involved" });
      expect(urls[1]).toBe("/team/v1/spaces/sp-1/my-issues?scope=involved&limit=500&offset=100");
    });
    await withFetch(() => ({ issues: all.slice(0, 3), total: 3 }), async (urls) => {
      expect((await fetchSpaceIssues(CREDS, "sp-1")).length).toBe(3);
      expect(urls.length).toBe(1);
    });
  });
});

describe("project lead and activity", () => {
  const seedCatalog = () =>
    setSpaceCatalog("sp-lead", {
      members: [{ id: CREDS.userId, name: "alice", display_name: "小明" }],
      employees: [{ id: "emp-1", name: "演示助手" }],
      squads: [],
      statuses: [],
      labels: [],
      projects: [],
    });

  test("the lead name comes from the catalog, and a project without a lead shows none", async () => {
    seedCatalog();
    const wire = [
      { id: "p1", title: "A", lead_type: "member", lead_id: CREDS.userId },
      { id: "p2", title: "B", lead_type: "employee", lead_id: "emp-1" },
      { id: "p3", title: "C", lead_type: null, lead_id: null },
    ];
    const rows = await withFetch(() => ({ projects: wire }), () => fetchSpaceProjects(CREDS, "sp-lead"));
    expect(rows.map((p) => projectLeadName(p, "sp-lead"))).toEqual(["小明", "演示助手", ""]);
    expect(groupProjects(rows, "lead").map((g) => g.key)).toEqual([`member:${CREDS.userId}`, "employee:emp-1", "unassigned"]);

    const created = await withFetch(() => wire[2], () => createSpaceProject(CREDS, "sp-lead", { name: "C" }));
    expect(projectLeadName(created, "sp-lead")).toBe("");
    const led = await withFetch(() => wire[1], () => createSpaceProject(CREDS, "sp-lead", { name: "B", lead_type: "employee", lead_id: "emp-1" }));
    expect(projectLeadName(led, "sp-lead")).toBe("演示助手");
  });

  test("activity rows name the actor and read in the UI language", () => {
    seedCatalog();
    setAppLocale("zh-CN");
    const row: TeamProjectActivity = {
      id: "a1",
      actor_name: CREDS.userId,
      actor_id: CREDS.userId,
      actor_type: "member",
      action: "assignee_changed",
      details: { to_type: "employee", to_id: "emp-1" },
      issue: { id: "i1", identifier: "T-1", title: "修登录" },
      summary: "reassigned T-1",
      created_at: "2026-12-20T00:00:00Z",
    };
    expect(describeProjectActivity(row, { spaceId: "sp-lead", statuses: [] })).toBe("小明 把负责人改为 演示助手 · 修登录");
  });
});

test("older timeline pages load on demand and survive a live refresh", async () => {
  const entry = (n: number) => ({
    type: "activity",
    id: `act-${String(n).padStart(3, "0")}`,
    actor_type: "member",
    actor_id: "u",
    action: "created",
    created_at: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
  });
  let newest = 200;
  const pageBefore = (end: number) => {
    const start = Math.max(1, end - 79);
    return {
      entries: Array.from({ length: end - start + 1 }, (_, i) => entry(start + i)),
      next_cursor: start > 1 ? String(start - 1) : null,
    };
  };
  let failTimeline = false;
  const serve = (url: URL) => {
    if (!url.pathname.endsWith("/timeline")) return {};
    if (failTimeline) throw new Error("offline");
    return pageBefore(Number(url.searchParams.get("cursor") ?? newest));
  };
  const ids = () => (issueTimelineByIssue()["iss-long"] ?? []).map((e) => e.id);
  await withFetch(serve, async () => {
    await loadIssueP1DetailsAction("real", CREDS, "iss-long");
    expect(ids().length).toBe(80);
    await loadOlderIssueTimelineAction(CREDS, "iss-long");
    expect(ids().length).toBe(160);
    newest = 203;
    await loadIssueP1DetailsAction("real", CREDS, "iss-long");
    expect(ids().length).toBe(163);
    failTimeline = true;
    await loadIssueP1DetailsAction("real", CREDS, "iss-long");
    expect(ids().length).toBe(163);
    failTimeline = false;
    await loadOlderIssueTimelineAction(CREDS, "iss-long");
    expect(ids()).toEqual(Array.from({ length: 203 }, (_, i) => entry(i + 1).id));
    expect(issueTimelineCursorByIssue()["iss-long"]).toBe(null);
  });
});

test("an uploaded file keeps the id the server gave it, and one without an id is a failed upload", async () => {
  const file = { filename: "图 1.png", contentType: "image/png", bytes: new Uint8Array([1, 2]) };
  const stored = { id: "tblob_1", filename: "图 1.png", content_type: "image/png", size_bytes: 2 };
  await withFetch(
    () => ({ result: stored }),
    async () => expect(await uploadTeamSpaceBlob(CREDS, "sp-1", file)).toEqual(stored),
  );
  await withFetch(
    () => ({ result: null }),
    async () => {
      const failure = await uploadTeamSpaceBlob(CREDS, "sp-1", file).then(() => null, (err: Error) => err.message);
      expect(failure).toBe("Upload failed: no file id returned");
    },
  );
});

test("employee history says who changed what, without leaking redacted values", () => {
  setAppLocale("zh-CN");
  const base = { actor_type: "member", actor_name: "小明", action: "update", users: { u2: "阿珍" } };
  expect(describeEmployeeRevision({ ...base, field: "owner", old: null, new: "u2" })).toEqual({
    actor: "小明",
    action: "修改了所有者",
    change: "（未设置） → 阿珍",
  });
  expect(describeEmployeeRevision({ ...base, field: "memory_enabled", old: true, new: false }).change).toBe("开 → 关");
  expect(describeEmployeeRevision({ ...base, field: "custom_env", old: null, new: { added: ["TOKEN"], removed: [], changed: ["HOST"] } }).change).toBe(
    "加了 TOKEN · 改了 HOST",
  );
  expect(describeEmployeeRevision({ ...base, field: "instructions", old: "a", new: "b\nc" }).change).toBe("");
  expect(describeEmployeeRevision({ ...base, action: "workspace_dir", field: "", new: { host: "box", dir: "/srv" } }).action).toBe("打开了 box:/srv");
});
