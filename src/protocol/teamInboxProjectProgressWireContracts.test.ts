import { describe, expect, test } from "nsh/test";
import {
  fetchProjectActivityPage,
  fetchProjectProgress,
  fetchTeamInboxFacets,
  fetchTeamInboxPage,
} from "../transport/teamClient";
import { listProjectResourceFiles, updateProjectResource } from "../transport/teamP1Client";
import {
  buildChatEditResendCommandBody,
  buildChatForkCommandBody,
  buildChatRollbackCommandBody,
  extractChatForkAnchors,
  fetchIssueSubscribers,
  isEditableChatAnchor,
  isForkableChatAnchor,
  isRollbackableChatAnchor,
  unsubscribeArchiveInboxItem,
  unsubscribeTeamIssueSubtree,
  type TeamRawConversationPage,
} from "../transport/teamP2Client";
import { ConversationReplies } from "../state/teamP2/conversationReplies";
import type { AwbSessionCredentials, TeamInboxEntry } from "../transport/types";
import {
  EMPTY_INBOX_FILTERS,
  filterInboxEntries,
  inboxActorFilterKey,
  validateCustomSnoozeUntil,
} from "../features/team/inboxModel";
import {
  buildProjectProgressChartSvgDataUri,
  computeProjectEtaSummary,
  detectProjectFilePreviewKind,
  imageMimeFromFileName,
  parseDelimitedTable,
} from "../features/team/projectPreviewHelpers";
import {
  chatForkAnchorsByChatId,
  clearPendingIssueLanding,
  pendingIssueLanding,
  resetTeamP2State,
  resolveChatCommandAnchorAction,
  runChatCommandAction,
  setPendingIssueLanding,
} from "../state/teamP2Store";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example.test",
  userId: "usr-1",
  username: "tester",
  displayName: "Tester",
  nodeId: "node-1",
  nodeUrl: "https://node.example.test",
  nodeAccessToken: "ntok-b3",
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

describe("Help Manual Full Parity Audit — B-Batch 3 (B8 Inbox, B9 Projects & Files, B10 Team Chat)", () => {
  test("B8: Inbox actors filter & facets, custom snooze bounds, subtree unsubscribe, subscriber delivery & landing", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    await withMockFetch(
      async (url, init) => {
        const method = init.method ?? "GET";
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method, url, body });

        if (url.includes("/inbox/facets")) {
          return new Response(
            JSON.stringify({
              actors: { "employee:emp-1": 4, "member:usr-2": 2 },
              actor_names: { "employee:emp-1": "Amadeus", "member:usr-2": "Alice" },
              unread_count: 6,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/inbox/archived/facets")) {
          return new Response(
            JSON.stringify({ actors: { "member:usr-2": 1 }, actor_names: { "member:usr-2": "Alice" } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/spaces/sp-1/inbox?")) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: "inb-1",
                  issue_id: "iss-1",
                  issue_identifier: "ENG-1",
                  issue_title: "Fix landing",
                  actor_type: "employee",
                  actor_id: "emp-1",
                  actor_name: "Amadeus",
                  type: "mentioned",
                  read: false,
                  landing: { kind: "comment", id: "cmt-99" },
                },
              ],
              next_cursor: null,
              has_more: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/issues/iss-1/subscribers")) {
          return new Response(
            JSON.stringify([
              { user_id: "usr-1", user_type: "member", name: "Tester", delivery: "key_updates" },
              { user_id: "emp-1", user_type: "employee", name: "Amadeus", delivery: "all" },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/issues/iss-1/unsubscribe/subtree")) {
          return new Response(JSON.stringify({ unsubscribed: 3 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/inbox/inb-1/unsubscribe-archive")) {
          return new Response(JSON.stringify({ unsubscribed_at: "2026-12-21T10:00:00Z" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("{}", { status: 200 });
      },
      async () => {
        const facets = await fetchTeamInboxFacets(CREDS, "sp-1");
        expect(facets.actors["employee:emp-1"]).toBe(4);
        expect(facets.actor_names["member:usr-2"]).toBe("Alice");

        const archFacets = await fetchTeamInboxFacets(CREDS, "sp-1", { archived: true });
        expect(archFacets.actors["member:usr-2"]).toBe(1);

        const page = await fetchTeamInboxPage(CREDS, "sp-1", {
          unreadOnly: true,
          actors: ["employee:emp-1"],
          negated: ["actors"],
        });
        expect(page.items.length).toBe(1);
        expect(page.items[0]?.landing).toEqual({ kind: "comment", id: "cmt-99" });
        expect(page.items[0]?.actor_id).toBe("emp-1");
        const inboxCall = calls.find((c) => c.url.includes("/spaces/sp-1/inbox?"));
        expect(inboxCall?.url).toContain("unread_only=true");
        expect(inboxCall?.url).toContain("actors=employee%3Aemp-1");
        expect(inboxCall?.url).toContain("negated=actors");

        const subs = await fetchIssueSubscribers(CREDS, "iss-1");
        expect(subs[0]?.delivery).toBe("key_updates");
        expect(subs[1]?.user_type).toBe("employee");

        await unsubscribeTeamIssueSubtree(CREDS, "iss-1");
        expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/issues/iss-1/unsubscribe/subtree"))).toBe(true);

        await unsubscribeArchiveInboxItem(CREDS, "inb-1", "subtree");
        const unsubCall = calls.find((c) => c.url.endsWith("/inbox/inb-1/unsubscribe-archive"));
        expect((unsubCall?.body as Record<string, unknown>)?.scope).toBe("subtree");
      },
    );

    // Custom snooze boundary checks
    const baseNow = Date.UTC(2026, 11, 21, 10, 0, 0);
    expect(validateCustomSnoozeUntil("not-a-date", baseNow)).toEqual({ ok: false, reason: "invalid" });
    expect(validateCustomSnoozeUntil(new Date(baseNow + 30_000), baseNow)).toEqual({ ok: false, reason: "too_soon" });
    expect(validateCustomSnoozeUntil(new Date(baseNow + 367 * 86_400_000), baseNow)).toEqual({
      ok: false,
      reason: "too_far",
    });
    const valid = validateCustomSnoozeUntil(new Date(baseNow + 2 * 3600_000), baseNow);
    expect(valid.ok).toBe(true);

    // Local actors filtering & negation
    const rows: TeamInboxEntry[] = [
      {
        id: "r1",
        issue_id: "i1",
        title: "One",
        identifier: "ENG-1",
        status_name: "Todo",
        priority: "medium",
        unread: true,
        summary: "s1",
        updated_at: "2026-12-21T10:00:00Z",
        actor_type: "employee",
        actor_id: "emp-1",
        actor_name: "Amadeus",
      },
      {
        id: "r2",
        issue_id: "i2",
        title: "Two",
        identifier: "ENG-2",
        status_name: "Todo",
        priority: "medium",
        unread: true,
        summary: "s2",
        updated_at: "2026-12-21T10:01:00Z",
        actor_type: "member",
        actor_id: "usr-2",
        actor_name: "Alice",
      },
    ];
    expect(inboxActorFilterKey(rows[0]!)).toBe("employee:emp-1");
    expect(filterInboxEntries(rows, { ...EMPTY_INBOX_FILTERS, actors: ["employee:emp-1"] }).map((r) => r.id)).toEqual([
      "r1",
    ]);
    expect(
      filterInboxEntries(rows, { ...EMPTY_INBOX_FILTERS, actors: ["employee:emp-1"], negated: ["actors"] }).map(
        (r) => r.id,
      ),
    ).toEqual(["r2"]);

    // Pending issue landing store
    setPendingIssueLanding("iss-1", { kind: "comment", id: "cmt-99" });
    expect(pendingIssueLanding()?.issueId).toBe("iss-1");
    expect(pendingIssueLanding()?.kind).toBe("comment");
    expect(pendingIssueLanding()?.id).toBe("cmt-99");
    expect((pendingIssueLanding()?.attempt ?? 0) > 0).toBe(true);
    clearPendingIssueLanding();
    expect(pendingIssueLanding()).toBeNull();
  });

  test("B9: Project progress/activity real wire schemas, SSH ?path= 422 fix, PATCH resource/branch & CSV/SVG/Image helpers", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    await withMockFetch(
      async (url, init) => {
        const method = init.method ?? "GET";
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method, url, body });

        if (url.endsWith("/projects/proj-1/progress")) {
          return new Response(
            JSON.stringify({
              scope: 10,
              completed: 4,
              started: 3,
              cancelled: 1,
              completion_date: "2027-01-10",
              history: [
                { date: "2026-12-10", scope: 8, completed: 1, started: 2 },
                { date: "2026-12-20", scope: 10, completed: 4, started: 3 },
              ],
              assignees: [{ key: "employee:emp-1", count: 6, completed: 3 }],
              labels: [{ key: "lbl-1", count: 5, completed: 2 }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/projects/proj-1/activity")) {
          return new Response(
            JSON.stringify({
              entries: [
                {
                  id: "act-1",
                  action: "status_changed",
                  actor_type: "employee",
                  actor_id: "emp-1",
                  details: { to: "done" },
                  issue: { id: "iss-7", identifier: "ENG-7", title: "Ship preview", status: "done" },
                  created_at: "2026-12-21T09:00:00Z",
                },
              ],
              next_cursor: "cur-act-2",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/project-resources/res-ssh-1/ssh/tree")) {
          return new Response(JSON.stringify({ entries: [{ path: "src", name: "src", kind: "dir" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/project-resources/res-git-1") && method === "PATCH") {
          return new Response(
            JSON.stringify({
              id: "res-git-1",
              project_id: "proj-1",
              position: 0,
              kind: "awb",
              ref: (body as Record<string, unknown>).ref,
              label: (body as Record<string, unknown>).label,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 200 });
      },
      async () => {
        const prog = await fetchProjectProgress(CREDS, "proj-1");
        expect(prog.scope).toBe(10);
        expect(prog.total).toBe(10);
        expect(prog.completed).toBe(4);
        expect(prog.in_progress).toBe(3);
        expect(prog.percent).toBe(40);
        expect(prog.completion_date).toBe("2027-01-10");
        expect(prog.history?.length).toBe(2);
        expect(prog.assignees?.[0]?.key).toBe("employee:emp-1");
        expect(prog.labels?.[0]?.key).toBe("lbl-1");

        const chartUri = buildProjectProgressChartSvgDataUri(prog, "2027-01-05", { isDark: false });
        expect(chartUri).toContain("data:image/svg+xml;utf8,");
        expect(decodeURIComponent(chartUri!)).toContain("<svg");

        const etaLate = computeProjectEtaSummary("2027-01-10", "2027-01-05");
        expect(etaLate).toEqual({ completionDate: "2027-01-10", deltaDays: 5, status: "late" });
        const etaEarly = computeProjectEtaSummary("2027-01-03", "2027-01-05");
        expect(etaEarly).toEqual({ completionDate: "2027-01-03", deltaDays: -2, status: "early" });

        const actPage = await fetchProjectActivityPage(CREDS, "proj-1", { before: "cur-0" });
        expect(actPage.next_cursor).toBe("cur-act-2");
        expect(actPage.entries[0]?.issue?.id).toBe("iss-7");
        expect(actPage.entries[0]?.summary).toContain("ENG-7");
        expect(calls.some((c) => c.url.includes("/projects/proj-1/activity?before=cur-0"))).toBe(true);

        // SSH root listing MUST always include `?path=` (FastAPI 422 fix)
        const sshFiles = await listProjectResourceFiles(CREDS, "res-ssh-1", "ssh", "");
        expect(sshFiles.length).toBe(1);
        expect(calls.some((c) => c.url.endsWith("/project-resources/res-ssh-1/ssh/tree?path="))).toBe(true);

        // Git branch switch uses PATCH /team/v1/project-resources/{id}
        const patched = await updateProjectResource(CREDS, "res-git-1", {
          ref: { source: "git", git_url: "https://git.test/repo.git", ref: "release/v2" },
          label: "repo",
        });
        expect(patched.ref?.ref).toBe("release/v2");
      },
    );

    // Preview kind + MIME + RFC-4180 CSV parser
    expect(detectProjectFilePreviewKind("diagram.PNG")).toBe("image");
    expect(imageMimeFromFileName("diagram.PNG")).toBe("image/png");
    expect(detectProjectFilePreviewKind("README.md")).toBe("markdown");
    expect(detectProjectFilePreviewKind("metrics.csv")).toBe("csv");
    expect(detectProjectFilePreviewKind("data.tsv")).toBe("csv");
    expect(detectProjectFilePreviewKind("index.ts")).toBe("text");

    const csv = '\uFEFFname,note,score\n"Alice, A.","said ""hi""\nline2",98\nBob,ok,42\n';
    const parsed = parseDelimitedTable(csv, "metrics.csv");
    expect(parsed.headers).toEqual(["name", "note", "score"]);
    expect(parsed.rows.length).toBe(2);
    expect(parsed.rows[0]).toEqual(["Alice, A.", 'said "hi"\nline2', "98"]);

    const tsv = "col1\tcol2\nv1\tv2\n";
    const parsedTsv = parseDelimitedTable(tsv, "data.tsv");
    expect(parsedTsv.delimiter).toBe("\t");
    expect(parsedTsv.rows).toEqual([["v1", "v2"]]);
  });

  test("B10: Chat branch reset & seq preservation, edit_resend/rollback payloads, run steps extraction & per-chatId isolation", async () => {
    const page: TeamRawConversationPage = {
      revision: 5,
      generation: "gen-1",
      next_cursor: 12,
      high_watermark: 12,
      events: [
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 1,
          generation: "gen-1",
          direction: "outbound",
          event: { type: "user", session_id: "sess-1", uuid: "u-1", message: { content: "hi" } },
        },
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 2,
          generation: "gen-1",
          direction: "inbound",
          event: {
            type: "assistant",
            session_id: "sess-1",
            uuid: "a-1",
            message: {
              content: [
                { type: "thinking", thinking: "Inspecting files" },
                { type: "tool_use", id: "tu-1", name: "Read", input: { path: "README.md" } },
              ],
            },
          },
        },
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 3,
          generation: "gen-1",
          direction: "inbound",
          event: {
            type: "user",
            session_id: "sess-1",
            message: {
              content: [{ type: "tool_result", tool_use_id: "tu-1", content: "file ok" }],
            },
          },
        },
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 4,
          generation: "gen-1",
          direction: "inbound",
          event: {
            type: "team_turn_change_set",
            files: [{ path: "src/app.ts", status: "modified", additions: 12, deletions: 3 }],
          },
        },
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 5,
          generation: "gen-1",
          direction: "inbound",
          event: { type: "team_native_turn_completed", native_turn_id: "t-1" },
        },
        // Stale turn that gets wiped by `team_branch_reset`
        {
          chat_id: "chat-a",
          run_id: "run-stale",
          engine: "claude",
          seq: 6,
          generation: "gen-1",
          direction: "outbound",
          event: { type: "user", session_id: "sess-1", uuid: "u-stale", message: { content: "undo me" } },
        },
        {
          chat_id: "chat-a",
          run_id: "run-stale",
          engine: "claude",
          seq: 7,
          generation: "gen-1",
          direction: "inbound",
          event: {
            type: "assistant",
            session_id: "sess-1",
            uuid: "a-stale",
            message: { content: [{ type: "thinking", thinking: "should be discarded" }] },
          },
        },
        {
          chat_id: "chat-a",
          run_id: "run-1",
          engine: "claude",
          seq: 8,
          generation: "gen-1",
          direction: "inbound",
          event: { type: "team_branch_reset", cutoff_seq: 5, mode: "after" },
        },
      ],
    };

    const { anchors, revision } = extractChatForkAnchors(page);
    expect(revision).toBe(5);
    expect(anchors.some((a) => a.runId === "run-stale")).toBe(false);
    const userAnchor = anchors.find((a) => a.runId === "run-1" && a.kind === "user");
    const asstAnchor = anchors.find((a) => a.runId === "run-1" && a.kind === "assistant");
    expect(userAnchor?.seq).toBe(1);
    expect(isEditableChatAnchor(userAnchor)).toBe(true);
    expect(isRollbackableChatAnchor(userAnchor)).toBe(true);
    // Assistant anchor seq MUST remain 2 (NOT overwritten with seq 5 from `team_native_turn_completed`!)
    expect(asstAnchor?.seq).toBe(2);
    expect(isForkableChatAnchor(asstAnchor)).toBe(true);
    expect(isRollbackableChatAnchor(asstAnchor)).toBe(true);

    const forkBody = buildChatForkCommandBody(5, asstAnchor!);
    expect(forkBody.type).toBe("fork");
    expect((forkBody.anchor as Record<string, unknown>).seq).toBe(2);

    const editBody = buildChatEditResendCommandBody(5, userAnchor!, "edited prompt");
    expect(editBody.type).toBe("edit_resend");
    expect(editBody.text).toBe("edited prompt");
    expect((editBody.anchor as Record<string, unknown>).user_uuid).toBe("u-1");

    const rollbackBody = buildChatRollbackCommandBody(5, asstAnchor!);
    expect(rollbackBody.type).toBe("rollback");
    expect((rollbackBody.anchor as Record<string, unknown>).assistant_uuid).toBe("a-1");

    // The replies leave out the rolled-back `run-stale`
    const conversation = new ConversationReplies("chat-a");
    conversation.add(page.events);
    expect([...conversation.replies().keys()]).toEqual(["run-1"]);
    const reply = conversation.replies().get("run-1")!;
    expect(reply.thinking).toBe("Inspecting files");
    expect(reply.toolCalls?.map((call) => `${call.name}:${call.output}`)).toEqual(["Read:file ok"]);

    // Per-chatId anchor isolation
    resetTeamP2State();
    await withMockFetch(
      async (url) => {
        if (url.includes("/chats/chat-a/events")) {
          return new Response(JSON.stringify(page), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/chats/chat-b/events")) {
          return new Response(
            JSON.stringify({
              revision: 9,
              generation: "gen-b",
              next_cursor: 2,
              high_watermark: 2,
              events: [
                {
                  chat_id: "chat-b",
                  run_id: "run-b1",
                  engine: "codex",
                  seq: 1,
                  generation: "gen-b",
                  direction: "inbound",
                  event: { method: "thread/started", params: { thread: { id: "th-b" } } },
                },
                {
                  chat_id: "chat-b",
                  run_id: "run-b1",
                  engine: "codex",
                  seq: 2,
                  generation: "gen-b",
                  direction: "inbound",
                  event: { method: "turn/completed", params: { threadId: "th-b", turn: { id: "turn-b1" } } },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 200 });
      },
      async () => {
        const resA = await resolveChatCommandAnchorAction("real", CREDS, "chat-a", {
          runId: "run-1",
          command: "edit_resend",
          role: "user",
        });
        const resB = await resolveChatCommandAnchorAction("real", CREDS, "chat-b", {
          runId: "run-b1",
          command: "fork",
          role: "assistant",
        });
        expect(resA?.revision).toBe(5);
        expect(resA?.anchor.sessionId).toBe("sess-1");
        expect(resB?.revision).toBe(9);
        expect(resB?.anchor.sessionId).toBe("th-b");
        // Verify chat-a cache was NOT overwritten by chat-b
        expect(chatForkAnchorsByChatId()["chat-a"]?.some((a) => a.sessionId === "sess-1")).toBe(true);
        expect(chatForkAnchorsByChatId()["chat-b"]?.some((a) => a.sessionId === "th-b")).toBe(true);
      },
    );
  });

  test("B11: Real Claude & Codex anchor seq accuracy, sessionId backfill, forked session_id switch, strict runId lookup, and resilient polling", async () => {
    // 1. Real Claude 2-turn sequence (Turn 1 outbound user has NO session_id; result / tool_result / turn_change_set follow assistant)
    const claudePage: TeamRawConversationPage = {
      revision: 4,
      generation: "gen-c",
      next_cursor: 14,
      high_watermark: 14,
      events: [
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 1,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "team_run_started", fresh_execution: true },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 2,
          generation: "gen-c",
          direction: "outbound",
          event: { type: "user", uuid: "u-1", message: { role: "user", content: "hi" } },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 3,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "system", subtype: "init", session_id: "sess-1" },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 4,
          generation: "gen-c",
          direction: "inbound",
          event: {
            type: "assistant",
            session_id: "sess-1",
            uuid: "a-1-tool",
            message: { content: [{ type: "tool_use", id: "tu-1", name: "Read", input: {} }] },
          },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 5,
          generation: "gen-c",
          direction: "inbound",
          event: {
            type: "user",
            session_id: "sess-1",
            uuid: "u-tool-res",
            message: { content: [{ type: "tool_result", tool_use_id: "tu-1", content: "ok" }] },
          },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 6,
          generation: "gen-c",
          direction: "inbound",
          event: {
            type: "assistant",
            session_id: "sess-1",
            uuid: "a-1-final",
            message: { content: [{ type: "text", text: "done" }] },
          },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 7,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "result", session_id: "sess-1", subtype: "success" },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 8,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "team_turn_change_set", native_turn_id: "u-1", diff: "" },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 9,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "team_native_turn_completed", native_turn_id: "u-1" },
        },
        {
          chat_id: "chat-c",
          run_id: "run-1",
          engine: "claude",
          seq: 10,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "team_run_finished", status: "completed" },
        },
        // Turn 2 (forked-chat follow-up: system/init assigns new session_id sess-2 after outbound user u-2)
        {
          chat_id: "chat-c",
          run_id: "run-2",
          engine: "claude",
          seq: 11,
          generation: "gen-c",
          direction: "outbound",
          event: { type: "user", uuid: "u-2", message: { role: "user", content: "follow up" } },
        },
        {
          chat_id: "chat-c",
          run_id: "run-2",
          engine: "claude",
          seq: 12,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "system", subtype: "init", session_id: "sess-2" },
        },
        {
          chat_id: "chat-c",
          run_id: "run-2",
          engine: "claude",
          seq: 13,
          generation: "gen-c",
          direction: "inbound",
          event: {
            type: "assistant",
            session_id: "sess-2",
            uuid: "a-2-final",
            message: { content: [{ type: "text", text: "second answer" }] },
          },
        },
        {
          chat_id: "chat-c",
          run_id: "run-2",
          engine: "claude",
          seq: 14,
          generation: "gen-c",
          direction: "inbound",
          event: { type: "team_native_turn_completed", native_turn_id: "u-2" },
        },
      ],
    };

    const claudeExtracted = extractChatForkAnchors(claudePage);
    const turn1User = claudeExtracted.anchors.find((a) => a.runId === "run-1" && a.kind === "user");
    const turn1Asst = [...claudeExtracted.anchors].reverse().find((a) => a.runId === "run-1" && a.kind === "assistant");
    const turn2User = claudeExtracted.anchors.find((a) => a.runId === "run-2" && a.kind === "user");
    const turn2Asst = [...claudeExtracted.anchors].reverse().find((a) => a.runId === "run-2" && a.kind === "assistant");

    expect(turn1User?.sessionId).toBe("sess-1");
    expect(isEditableChatAnchor(turn1User)).toBe(true);
    expect(isRollbackableChatAnchor(turn1User)).toBe(true);
    expect(isForkableChatAnchor(turn1User)).toBe(false);

    expect(turn1Asst?.seq).toBe(6);
    expect(turn1Asst?.assistantUuid).toBe("a-1-final");
    expect(turn1Asst?.userUuid).toBe("u-1");
    expect(isForkableChatAnchor(turn1Asst)).toBe(true);

    expect(turn2User?.sessionId).toBe("sess-1");
    expect(turn2User?.userUuid).toBe("u-2");
    expect(turn2User?.assistantUuid).toBe("a-1-final");
    expect(isForkableChatAnchor(turn2User)).toBe(true);

    expect(turn2Asst?.seq).toBe(13);
    expect(turn2Asst?.sessionId).toBe("sess-2");
    expect(turn2Asst?.userUuid).toBe("u-2");
    expect(turn2Asst?.assistantUuid).toBe("a-2-final");
    expect(isForkableChatAnchor(turn2Asst)).toBe(true);

    // 2. Real Codex 2-turn sequence with agentMessage events
    const codexPage: TeamRawConversationPage = {
      revision: 6,
      generation: "gen-x",
      next_cursor: 7,
      high_watermark: 7,
      events: [
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 1,
          generation: "gen-x",
          direction: "inbound",
          event: { method: "thread/started", params: { thread: { id: "th-root" } } },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 2,
          generation: "gen-x",
          direction: "outbound",
          event: { method: "turn/start", params: { threadId: "th-root" } },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 3,
          generation: "gen-x",
          direction: "inbound",
          event: { method: "item/agentMessage/delta", params: { threadId: "th-root", turnId: "t-1", delta: "hi" } },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 4,
          generation: "gen-x",
          direction: "inbound",
          event: { method: "item/completed", params: { threadId: "th-root", turnId: "t-1", item: { type: "agentMessage" } } },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 5,
          generation: "gen-x",
          direction: "inbound",
          event: { method: "turn/completed", params: { threadId: "th-root", turn: { id: "t-1" } } },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x1",
          engine: "codex",
          seq: 6,
          generation: "gen-x",
          direction: "inbound",
          event: { type: "team_native_turn_completed", native_turn_id: "t-1" },
        },
        {
          chat_id: "chat-x",
          run_id: "run-x2",
          engine: "codex",
          seq: 7,
          generation: "gen-x",
          direction: "outbound",
          event: { method: "turn/start", params: { threadId: "th-root" } },
        },
      ],
    };

    const codexExtracted = extractChatForkAnchors(codexPage);
    const codexAsst1 = [...codexExtracted.anchors].reverse().find((a) => a.runId === "run-x1" && a.kind === "assistant");
    const codexUser2 = codexExtracted.anchors.find((a) => a.runId === "run-x2" && a.kind === "user");
    expect(codexAsst1?.seq).toBe(4);
    expect(codexAsst1?.turnId).toBe("t-1");
    expect(codexUser2?.turnId).toBe("t-1");
    expect(codexUser2?.threadStart).toBe(false);

    // 3. resolveChatCommandAnchorAction does NOT fall back to another runId & refreshes server revision
    resetTeamP2State();
    let eventGets = 0;
    await withMockFetch(
      async (url) => {
        if (url.includes("/chats/chat-c/events")) {
          eventGets += 1;
          return new Response(
            JSON.stringify({ ...claudePage, revision: eventGets === 1 ? 4 : 7 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 200 });
      },
      async () => {
        const missing = await resolveChatCommandAnchorAction("real", CREDS, "chat-c", {
          runId: "run-nonexistent",
          command: "fork",
          role: "assistant",
        });
        expect(missing).toBeNull();
        const refreshed = await resolveChatCommandAnchorAction("real", CREDS, "chat-c", {
          runId: "run-1",
          command: "fork",
          role: "assistant",
        });
        expect(eventGets).toBe(2);
        expect(refreshed?.revision).toBe(7);
        expect(refreshed?.anchor.seq).toBe(6);
      },
    );

    // 4. runChatCommandAction retries past a transient poll error and completes with targetChatId
    let pollCalls = 0;
    await withMockFetch(
      async (url, init) => {
        if (init?.method === "POST" && url.includes("/chats/chat-c/commands")) {
          return new Response(
            JSON.stringify({ result: { command_id: "cmd-fork-1", status: "pending", revision: 7, generation: "gen-c" } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/chats/chat-c/commands/cmd-fork-1")) {
          pollCalls += 1;
          if (pollCalls === 1) throw new Error("transient network blip");
          return new Response(
            JSON.stringify({
              result: {
                command_id: "cmd-fork-1",
                status: "completed",
                revision: 8,
                generation: "gen-c",
                result: { target_chat_id: "tchat-new-1" },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 200 });
      },
      async () => {
        const out = await runChatCommandAction("real", CREDS, "chat-c", { type: "fork" });
        expect(pollCalls).toBe(2);
        expect(out.status).toBe("completed");
        expect(out.targetChatId).toBe("tchat-new-1");
        expect(out.revision).toBe(8);
      },
    );
  });
});
