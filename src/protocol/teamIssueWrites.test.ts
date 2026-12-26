/**
 * Issue writes against the real wire format:
 *   - assigning / moving / blocking asks first, and sends what the answer means
 *     (`suppress_run`, `stop_previous_assignee_runs`, `unblock`)
 *   - every field of a change reaches the server, and the server's issue is what stays on screen
 *   - sub-issues from a comment, comment annotations, copied parent fields, attachment kinds
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "nsh/test";
import {
  composeAnnotatedReply,
  hasReplyIntent,
  normalizeAnnotations,
  type CommentAnnotation,
} from "../features/team/commentAnnotations";
import { parentCopyFields } from "../features/team/CopyParentFields";
import {
  clearCommentRequestId,
  getCommentAnnotations,
  getCommentDraft,
  getOrCreateCommentSubmission,
  setCommentAnnotations,
  setCommentDraft,
} from "../features/team/issueDetailModel";
import { groupSubIssues, lastStageOf, parseStage, stageChoices } from "../features/team/issueStages";
import { detectAttachmentPreviewKind } from "../features/team/projectPreviewHelpers";
import { describeSourceFailure, sourceChangeLines, sourceCommentRows } from "../features/team/sourceContextModel";
import { attachmentBlobId, hasAttachmentReference, loadBlobImageUri, rememberBlobImage } from "../features/team/teamBlobImages";
import { createTrayUploads, hasThumbnail } from "../features/team/teamAttachmentUpload";
import {
  activeIssueId,
  activeSpaceId,
  addServerIssue,
  assignIssue,
  connectionMode,
  credentials,
  issuesById,
  patchIssue,
} from "../state/appStore";
import {
  guardBatchAssign,
  issueWritePrompt,
  mountIssueWritePromptHost,
  needsRunConfirm,
  type IssueWritePrompt,
} from "../state/issueWriteGuard";
import { spaceStatuses, spaceWorkflows } from "../state/teamSpaceSettingsStore";
import { spaceIssues, spaceProjects } from "../state/teamStore";
import { setSpaceCatalog } from "../team/spaceCatalog";
import { createSubIssueFromComment, fetchTeamBlobBytes } from "../transport/teamP2/issuesInboxApi";
import { batchUpdateSpaceIssues, fetchSpaceIssues, fetchTeamInboxPage, fetchTeamIssueDetail } from "../transport/teamClient";
import type { AwbSessionCredentials, SourceContextComment, TeamIssueSourceContext } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "user-1",
  username: "me",
  displayName: "Me",
  nodeId: "local",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "tok",
  nodeExpiresAt: Date.now() + 3_600_000,
};

const SPACE = "space-1";
type Body = Record<string, unknown>;

/** The Control Plane's `issue_detail` row; a PATCH answers with the whole issue. */
const serverIssue: Body = {
  id: "iss-1",
  space_id: SPACE,
  identifier: "UX-1",
  title: "Slow inbox",
  description: "",
  status: "todo",
  status_name: "Todo",
  status_category: "unstarted",
  priority: "none",
  assignee_type: null,
  assignee_id: null,
  project_id: null,
  labels: [],
  attachments: [],
  reactions: [],
  revision: 7,
  updated_at: "2026-12-01T00:00:00Z",
};

const origFetch = globalThis.fetch;
let requests: Array<{ method: string; path: string; body: Body }> = [];
let respond: (method: string, path: string, body: Body) => { status?: number; body: unknown } = () => ({ body: {} });

const mockFetch = (async (input: string | URL, init?: { method?: string; body?: string }) => {
  const url = new URL(String(input));
  const body = init?.body ? (JSON.parse(init.body) as Body) : {};
  const method = init?.method ?? "GET";
  requests.push({ method, path: `${url.pathname}${url.search}`, body });
  const res = respond(method, url.pathname, body);
  return new Response(JSON.stringify(res.body), {
    status: res.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

const patches = () => requests.filter((r) => r.method === "PATCH").map((r) => r.body);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function nextPrompt<K extends IssueWritePrompt["kind"]>(kind: K): Promise<Extract<IssueWritePrompt, { kind: K }>> {
  for (let i = 0; i < 50 && !issueWritePrompt(); i++) await settle();
  const prompt = issueWritePrompt();
  if (prompt?.kind !== kind) throw new Error(`expected a ${kind} prompt, got ${prompt?.kind ?? "none"}`);
  return prompt as Extract<IssueWritePrompt, { kind: K }>;
}

async function openServerIssue(overrides: Body = {}): Promise<void> {
  respond = (method, path, body) => {
    if (path.endsWith("/comments")) return { body: { comments: [] } };
    return { body: { ...serverIssue, ...overrides, ...(method === "PATCH" ? { ...body, revision: 8 } : {}) } };
  };
  issuesById.set({ "iss-1": await fetchTeamIssueDetail(CREDS, "iss-1") });
  activeIssueId.set("iss-1");
  requests = [];
}

mountIssueWritePromptHost();

beforeEach(() => {
  globalThis.fetch = mockFetch;
  issueWritePrompt()?.resolve(null);
  connectionMode.set("real");
  credentials.set(CREDS);
  activeSpaceId.set(SPACE);
  spaceIssues.set([]);
  spaceProjects.set([]);
  spaceWorkflows.set([]);
  spaceStatuses.set([
    { id: "s0", key: "backlog", name: "Backlog", category: "unstarted" },
    { id: "s1", key: "todo", name: "Todo", category: "unstarted" },
    { id: "s2", key: "in_review", name: "In Review", category: "started" },
    { id: "s3", key: "blocked", name: "Blocked", category: "started" },
    { id: "s4", key: "done", name: "Done", category: "done" },
  ]);
  setSpaceCatalog(SPACE, {
    members: [{ id: "user-1", name: "Me" }],
    employees: [{ id: "emp-1", name: "Reviewer" }],
    squads: [],
    statuses: [],
    labels: [],
    projects: [],
  });
});

afterEach(() => {
  globalThis.fetch = origFetch;
});

afterAll(() => {
  globalThis.fetch = origFetch;
});

describe("assigning a digital employee", () => {
  test("asks first and only starts a run when told to", async () => {
    await openServerIssue();
    const saving = assignIssue(activeIssueId(), "emp-1", "employee", "Reviewer");
    const prompt = await nextPrompt("run");
    expect([prompt.mode, prompt.agentName]).toEqual(["assign", "Reviewer"]);
    expect(patches()).toEqual([]);
    prompt.resolve("suppress");
    expect(await saving).toBe(true);
    expect(patches()).toEqual([{ assignee_type: "employee", assignee_id: "emp-1", suppress_run: true }]);
    expect(issuesById()["iss-1"].assignee_name).toBe("Reviewer");
  });

  test("closing the question changes nothing", async () => {
    await openServerIssue();
    const saving = assignIssue(activeIssueId(), "emp-1", "employee", "Reviewer");
    (await nextPrompt("run")).resolve(null);
    expect(await saving).toBe(false);
    expect(patches()).toEqual([]);
    expect(issuesById()["iss-1"].assignee_id).toBe(undefined);
  });

  test("people, and issues parked in the backlog, are assigned without a question", async () => {
    await openServerIssue();
    await assignIssue(activeIssueId(), "user-1", "member", "Me");
    await openServerIssue({ status: "backlog", status_name: "Backlog" });
    await assignIssue(activeIssueId(), "emp-1", "employee", "Reviewer");
    expect(patches()).toEqual([{ assignee_type: "employee", assignee_id: "emp-1" }]);
  });

  test("leaving the backlog asks, finishing does not", () => {
    const agent = { assignee_type: "employee", assignee_id: "emp-1" };
    expect(needsRunConfirm({ status: "backlog", ...agent }, { status: "todo", ...agent })).toBe("promote");
    expect(needsRunConfirm({ status: "backlog", ...agent }, { status: "done", ...agent })).toBe(null);
    expect(needsRunConfirm({ status: "todo", ...agent }, { status: "in_review", ...agent })).toBe(null);
  });

  test("a batch asks once and passes the answer on", async () => {
    respond = () => ({ body: { updated: 2, unchanged: 0, results: [] } });
    const fields = { assignee_type: "employee", assignee_id: "emp-1" };
    const asking = guardBatchAssign(SPACE, [{ status_key: "todo" }, { status_key: "backlog" }], 2, fields);
    const prompt = await nextPrompt("run");
    expect(prompt.count).toBe(2);
    prompt.resolve("suppress");
    expect(await asking).toBe("suppress");
    requests = [];
    await batchUpdateSpaceIssues(CREDS, SPACE, ["a", "b"], fields, undefined, [], true);
    expect(requests[0].body).toEqual({ issue_ids: ["a", "b"], fields, suppress_run: true });
    expect(await guardBatchAssign(SPACE, [{ status_key: "backlog" }], 1, fields)).toBe("start");
  });
});

describe("changing the status", () => {
  test("to blocked asks who it waits on and sends the answer with the revision", async () => {
    await openServerIssue();
    const saving = patchIssue(activeIssueId(), { status: "blocked", status_name: "Blocked" });
    const unblock = { owner_type: "member" as const, owner_id: "user-1", ask: "Share the password" };
    (await nextPrompt("unblock")).resolve({ unblock });
    await saving;
    expect(patches()).toEqual([{ status: "blocked", unblock, expected_revision: 7 }]);
  });

  test("to blocked without saying on whom changes only the status", async () => {
    await openServerIssue();
    const saving = patchIssue(activeIssueId(), { status: "blocked", status_name: "Blocked" });
    (await nextPrompt("unblock")).resolve({ unblock: null });
    await saving;
    expect(patches()).toEqual([{ status: "blocked" }]);
  });

  test("into a workflow handoff asks about the previous runs and keeps the server's new assignee", async () => {
    await openServerIssue({ project_id: "proj-1", assignee_type: "member", assignee_id: "user-1" });
    spaceProjects.set([
      { id: "proj-1", name: "Web", status: "active", lead_name: "", open_issues: 1, summary: "", workflow_id: "wf-1" },
    ]);
    spaceWorkflows.set([
      {
        id: "wf-1",
        space_id: SPACE,
        name: "Delivery",
        description: "",
        steps: [{ status_key: "in_review", handler: { type: "employee", id: "emp-1" } }],
      },
    ]);
    respond = (_method, _path, body) => ({
      body: {
        ...serverIssue,
        ...body,
        project_id: "proj-1",
        status_name: "In Review",
        assignee_type: "employee",
        assignee_id: "emp-1",
        revision: 9,
      },
    });
    const saving = patchIssue(activeIssueId(), { status: "in_review", status_name: "In Review" });
    const prompt = await nextPrompt("handoff");
    expect(prompt.toStatus).toBe("in_review");
    prompt.resolve({ stopPreviousRuns: true });
    await saving;
    expect(issueWritePrompt()).toBe(null);
    expect(patches()).toEqual([{ status: "in_review", stop_previous_assignee_runs: true }]);
    const shown = issuesById()["iss-1"];
    expect([shown.assignee_name, shown.revision]).toEqual(["Reviewer", 9]);
  });
});

test("files added to a description reach the server and show up", async () => {
  await openServerIssue();
  respond = () => ({
    body: {
      ...serverIssue,
      revision: 8,
      attachments: [{ id: "att-1", blob_id: "blob-1", filename: "log.txt", content_type: "text/plain", size_bytes: 3 }],
    },
  });
  await patchIssue(activeIssueId(), { attachment_ids: ["blob-1"] });
  expect(patches()).toEqual([{ attachment_ids: ["blob-1"] }]);
  expect(issuesById()["iss-1"].attachments?.map((a) => a.filename)).toEqual(["log.txt"]);
});

test("a refused change puts the old value back and is reported to the caller", async () => {
  await openServerIssue();
  respond = () => ({ status: 409, body: { error: "changed", code: "team_issue_revision_conflict" } });
  let code = "";
  await patchIssue(activeIssueId(), { priority: "high" }).catch((err: { code?: string }) => {
    code = err.code ?? "";
  });
  expect(code).toBe("team_issue_revision_conflict");
  expect(issuesById()["iss-1"].priority).toBe("none");
});

describe("sub-issue from a comment", () => {
  const comment = (id: string, at: string): SourceContextComment => ({
    id,
    parent_id: null,
    content: id,
    author: { type: "member", id: "user-1", name: "Me" },
    created_at: at,
    attachments: [],
  });
  const snapshot = {
    source_issue: { id: "iss-1", identifier: "UX-1", title: "Slow inbox", description: null, attachments: [] },
    comment_thread: [comment("c1", "2026-12-01"), comment("c2", "2026-12-03")],
    anchor_comment_id: "c2",
  };
  const context: TeamIssueSourceContext = {
    id: "ctx",
    captured_at: "2026-12-03",
    display_state: "changed",
    source_issue_state: "changed",
    can_open_current_source: true,
    anchor_comment_state: "available",
    change_reasons: ["issue_title"],
    change_details: {
      changed_comment_ids: ["c2"],
      added_comments: [comment("c1b", "2026-12-02")],
      removed_comment_ids: ["c1"],
      description_attachment_changes: [],
    },
    snapshot,
    current_source: null,
    source_author_state: [],
  };

  test("sends the previewed token, and the new issue joins the lists", async () => {
    respond = () => ({ status: 201, body: { result: { ...serverIssue, id: "iss-2", identifier: "UX-2", parent_id: "iss-1" } } });
    requests = [];
    const raw = await createSubIssueFromComment(CREDS, "c2", {
      mode: "manual",
      capture_token: "sha256:abc:iss-1",
      issue: { title: "Slow inbox" },
    });
    expect(requests[0]).toEqual({
      method: "POST",
      path: "/team/v1/comments/c2/sub-issues",
      body: { mode: "manual", capture_token: "sha256:abc:iss-1", issue: { title: "Slow inbox" } },
    });
    expect(addServerIssue(raw)?.parent_issue_id).toBe("iss-1");
    expect(spaceIssues().map((it) => it.identifier)).toEqual(["UX-2"]);
  });

  test("the thread shows what changed since it was captured", () => {
    const rows = sourceCommentRows(snapshot, context.change_details);
    expect(rows.map((r) => [r.comment.id, r.change, r.isAnchor])).toEqual([
      ["c1", "deleted", false],
      ["c1b", "added", false],
      ["c2", "changed", true],
    ]);
    expect(sourceChangeLines(context).length).toBe(1);
    expect(sourceChangeLines({ ...context, display_state: "unchanged" })).toEqual([]);
  });

  test("a changed source can be loaded again, a deleted one cannot", () => {
    expect(describeSourceFailure({ code: "source_context_changed" }).retry).toBe(true);
    expect(describeSourceFailure({ code: "anchor_comment_deleted" }).retry).toBe(false);
  });
});

describe("comment annotations", () => {
  const annotation = (over: Partial<CommentAnnotation> = {}): CommentAnnotation => ({
    id: "a1",
    sourceId: "c1",
    sourceName: "Me",
    quote: "ask [@Bo](mention://employee/emp-1)\n  now",
    note: "Why now?",
    ...over,
  });

  test("a quoted mention is no longer a mention, and /note stays first", () => {
    const sent = composeAnnotatedReply("/note Later", [annotation()]);
    expect(sent.startsWith("/note\n\n> ask ")).toBe(true);
    expect(sent.includes("mention://")).toBe(false);
    expect(sent.includes("\n> &nbsp;&nbsp;now\n\nWhy now?\n\n---\n\nLater")).toBe(true);
    expect(composeAnnotatedReply(" plain ", [])).toBe("plain");
  });

  test("a remark is enough to send, a bare quote is not", () => {
    expect(hasReplyIntent("", [annotation()])).toBe(true);
    expect(hasReplyIntent("", [annotation({ note: " " })])).toBe(false);
    expect(normalizeAnnotations([annotation(), { id: "x" }, null, annotation({ note: "" })])).toEqual([annotation()]);
  });

  test("they stay with the draft through typing, retries and clearing the text", async () => {
    const key = `${SPACE}:reply:iss-1:c1`;
    await setCommentAnnotations(key, [annotation()]);
    await setCommentDraft(key, "text");
    const first = await getOrCreateCommentSubmission(key, "sig", "text", { suppress_employee_ids: [], steer_run_ids: [] });
    const again = await getOrCreateCommentSubmission(key, "sig", "text", { suppress_employee_ids: [], steer_run_ids: [] });
    expect(again.requestId).toBe(first.requestId);
    await clearCommentRequestId(key);
    await setCommentDraft(key, "");
    expect(getCommentAnnotations(key)).toEqual([annotation()]);
    await setCommentAnnotations(key, []);
    expect([getCommentAnnotations(key).length, getCommentDraft(key)]).toEqual([0, ""]);
  });
});

test("sub-issues are grouped by stage, unstaged last, and a new one joins the last stage", async () => {
  respond = () => ({
    body: {
      issues: [
        { ...serverIssue, id: "a", parent_id: "p", stage: null },
        { ...serverIssue, id: "b", parent_id: "p", stage: 2 },
        { ...serverIssue, id: "c", parent_id: "p", stage: 1, status: "done", status_category: "done" },
        { ...serverIssue, id: "d", parent_id: "p", stage: 2, position: -1 },
      ],
      total: 4,
    },
  });
  const rows = await fetchSpaceIssues(CREDS, SPACE);
  expect(groupSubIssues(rows).map((g) => [g.stage, g.issues.map((it) => it.id), g.closed])).toEqual([
    [1, ["c"], 1],
    [2, ["d", "b"], 0],
    [null, ["a"], 0],
  ]);
  expect(lastStageOf(rows)).toBe(2);
  expect(stageChoices(rows)).toEqual([1, 2, 3]);
  expect([parseStage("3"), parseStage("0"), parseStage("x")]).toEqual([3, null, null]);

  await openServerIssue({ parent_id: "p", stage: 1 });
  await patchIssue(activeIssueId(), { stage: null });
  expect(patches()).toEqual([{ stage: null }]);
  expect(issuesById()["iss-1"].stage).toBe(null);
});

test("only the parent's own values, and people still in the space, can be copied", async () => {
  await openServerIssue({ priority: "high", due_date: "2026-12-31", properties: { p1: "opt-1", p2: "member:gone", p3: "member:user-1" } });
  const fields = parentCopyFields(
    issuesById()["iss-1"],
    [],
    [
      { id: "p1", name: "Area", type: "select", config: { options: [{ id: "opt-1", name: "Web" }] } },
      { id: "p2", name: "Owner", type: "actor" },
      { id: "p3", name: "Tester", type: "actor" },
    ],
    (ref) => (ref === "member:user-1" ? "Me" : undefined),
  );
  expect(fields.map((f) => f.key)).toEqual(["priority", "labels", "due_date", "property:p1", "property:p3"]);
  expect(fields.slice(3).map((f) => f.value)).toEqual(["Web", "Me"]);
  expect(fields[3].patch).toEqual({ properties: { p1: "opt-1" } });
});

test("attachments: references in text, preview kinds, and a failed download is an error", async () => {
  expect(attachmentBlobId("attachment://tblob_1-a")).toBe("tblob_1-a");
  expect(attachmentBlobId("https://example.com/a.png")).toBe(null);
  expect([hasAttachmentReference("![x](attachment://b1)"), hasAttachmentReference("![x](https://a/b.png)")]).toEqual([true, false]);
  expect(detectAttachmentPreviewKind("shot", "image/png")).toBe("image");
  expect(detectAttachmentPreviewKind("notes.md", "application/octet-stream")).toBe("markdown");
  expect(detectAttachmentPreviewKind("Dockerfile", "")).toBe("text");
  expect(detectAttachmentPreviewKind("spec.pdf", "application/pdf")).toBe(null);
  expect(detectAttachmentPreviewKind("data.zip", "application/zip")).toBe(null);
  respond = () => ({ status: 404, body: {} });
  const failed = await fetchTeamBlobBytes(CREDS, "gone").then(
    () => false,
    () => true,
  );
  expect(failed).toBe(true);
});

test("what waits to be sent: pictures up to 8 MB are shown small, and one just uploaded is not fetched back", async () => {
  const file = (filename: string, content_type: string, size_bytes = 10) => ({ id: filename, filename, content_type, size_bytes });
  expect(hasThumbnail(file("3.png", "application/octet-stream"))).toBe(true);
  expect(hasThumbnail(file("shot", "image/jpeg"))).toBe(true);
  expect(hasThumbnail(file("report.md", "text/markdown"))).toBe(false);
  expect(hasThumbnail(file("huge.png", "image/png", 9 * 1024 * 1024))).toBe(false);

  let asked = 0;
  respond = () => ({ status: 404, body: { asked: ++asked } });
  rememberBlobImage(CREDS, "just-sent", new Uint8Array([1, 2, 3]), "image/png");
  rememberBlobImage(CREDS, "no-picture", new Uint8Array([1]), "text/plain");
  expect(await loadBlobImageUri(CREDS, "just-sent", async () => CREDS)).toBe("data:image/png;base64,AQID");
  expect(asked).toBe(0);
  expect(await loadBlobImageUri(CREDS, "no-picture", async () => CREDS).then(() => true, () => false)).toBe(false);
  expect(asked > 0).toBe(true);
});

test("files are handed over one by one as they arrive; what is under way or fails is known by its name", async () => {
  const file = (name: string, bytes: number[] | null) => ({ name, type: "text/plain", size: 1, status: bytes ? "read" : "tooLarge", file: bytes ? { arrayBuffer: async () => new Uint8Array(bytes).buffer } : null });
  const uploads = createTrayUploads((async () => [file("a.txt", [1]), file("huge.bin", null), file("b.txt", [2])]) as unknown as Parameters<typeof createTrayUploads>[0]);
  const got: string[] = [];
  let busy = 0;
  const place = { mode: "demo" as const, creds: null, spaceId: SPACE };
  const picked = uploads.pick(place, async ({ filename }) => {
    busy += 1;
    expect(busy).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 2));
    busy -= 1;
    got.push(filename);
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(uploads.pending().map((upload) => upload.filename).slice(0, 1)).toEqual(["a.txt"]);
  expect(uploads.busy()).toBe(true);
  await picked;
  expect(got).toEqual(["a.txt", "b.txt"]);
  expect(uploads.busy()).toBe(false);
});

test("a failed quick create keeps what was asked and whether its context can be retried", async () => {
  respond = () => ({
    body: {
      items: [
        {
          id: "inb-1",
          type: "quick_create_failed",
          title: "Failed",
          details: { original_prompt: "Fix it", run_id: "run-1", employee_id: "emp-1", source_context_id: "ctx" },
        },
      ],
    },
  });
  const page = await fetchTeamInboxPage(CREDS, SPACE);
  expect(page.items[0].quick_create).toEqual({
    prompt: "Fix it",
    run_id: "run-1",
    employee_id: "emp-1",
    has_source_context: true,
  });
});
