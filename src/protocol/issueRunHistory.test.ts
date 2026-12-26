/** The page of an issue: the history of its runs, the overview of what came out of it, the width of its properties. */
import { expect, test } from "nsh/test";
import { deliverableKind } from "../features/team/DeliverableParts";
import { deliverableGroups } from "../features/team/DeliverablesOverview";
import { asideWidthIn } from "../features/team/issueDetailModel";
import { buildRunHistory, chartTop, historyCost, percentOf, runDays, sharesOf, shortModel } from "../features/team/runHistoryModel";
import { fetchIssueRuns } from "../transport/team/issuesApi";
import type { IssueDeliverableFile } from "../transport/teamP1Client";
import type { AwbSessionCredentials, TeamIssueRunItem } from "../transport/types";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const run = (id: string, more: Partial<TeamIssueRunItem> = {}): TeamIssueRunItem => ({ id, issue_id: "i-1", employee_id: "e-1", employee_name: "前端开发", status: "completed", started_at: "2026-12-24T02:00:00Z", completed_at: "2026-12-24T02:01:00Z", duration_ms: 60_000, ...more });

test("runs add up in the order they ended; one without a record is not one that cost nothing", () => {
  const history = buildRunHistory(
    [
      run("late", { started_at: "2026-12-24T04:00:00Z", completed_at: "2026-12-24T04:02:00Z", duration_ms: 120_000, tokens: 900, cost_usd: 0.09 }),
      run("early", { tokens: 100, cost_usd: 0.01, model: "anthropic/claude-sonnet-4-5-20250929" }),
      run("silent", { started_at: "2026-12-23T02:00:00Z", completed_at: "2026-12-23T02:00:30Z", duration_ms: 30_000, status: "failed" }),
      run("now", { status: "running", started_at: "2026-12-24T11:59:00Z", completed_at: undefined, duration_ms: undefined }),
      run("later", { status: "deferred" }),
      run("demo", { started_at: "刚刚" }),
    ],
    NOW,
  );
  expect(history.runs.map(({ run: { id } }) => id)).toEqual(["silent", "early", "late", "now"]);
  expect(history.runs.map(({ recorded, priced }) => [recorded, priced])).toEqual([[false, false], [true, true], [true, true], [false, false]]);
  expect([history.tokens, history.worked, history.failed, history.active]).toEqual([1000, 210_000, 1, 1]);
  expect(history.sums.map((sum) => sum.tokens)).toEqual([0, 100, 1000]);
  expect(history.peak?.run.id).toBe("late");
  expect(runDays(history.runs).map((day) => day.runs.length)).toEqual([3, 1]);
  expect(sharesOf(history.runs, "tokens", "model").map(({ label, value }) => [label, value])).toEqual([["", 900], ["claude-sonnet-4-5", 100]]);
});

test("the axis ends at four round steps above the highest bar; costs below a cent say so", () => {
  expect([chartTop(163_800, "tokens"), chartTop(3, "tokens"), chartTop(0, "cost"), chartTop(1500, "work")]).toEqual([200_000, 4, 0, 4000]);
  expect([historyCost(0), historyCost(0.004), historyCost(0.09)]).toEqual(["$0.00", "<$0.01", "$0.09"]);
  expect([percentOf(1, 3), percentOf(1, 0), shortModel(undefined)]).toEqual([33, 0, ""]);
});

test("runs are read with their usage, and those of sub-issues only if asked for", async () => {
  const asked: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    asked.push(String(input instanceof Request ? input.url : input));
    const usage = { input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 4, cost_usd: 0.5, cost_breakdown: { input_usd: 0.1, output_usd: 0.2, cache_read_usd: 0.1, cache_write_usd: 0.1, cache_savings_usd: 1 } };
    const body = [{ id: "r-1", issue_id: "i-2", employee_id: "e-1", employee_name: "乙", status: "queued", created_at: "2026-12-24T02:00:00Z", dispatched_at: "2026-12-24T02:00:05Z", started_at: null, usage, trigger_actor: { id: "u-1", type: "member" }, trigger_summary: "看看", source_issue: { id: "i-2", title: "子任务", identifier: "ACM-2" } }];
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const creds = { controlPlaneUrl: "https://cp.test.local", userId: "u-1" } as unknown as AwbSessionCredentials;
    await fetchIssueRuns(creds, "i-1");
    const [found] = await fetchIssueRuns(creds, "i-1", undefined, true);
    expect(asked.map((url) => url.replace(/^.*\/team/, "/team"))).toEqual(["/team/v1/issues/i-1/runs", "/team/v1/issues/i-1/runs?include_descendants=true"]);
    expect([found!.tokens, found!.usage?.cost_breakdown?.cache_savings_usd, found!.started_at, found!.source_issue?.identifier, found!.trigger_actor?.id]).toEqual([10, 1, "2026-12-24T02:00:05Z", "ACM-2", "u-1"]);
  } finally {
    globalThis.fetch = before;
  }
});

test("files are kept by the comment they came with, the first one first", () => {
  const file = (key: string, filename: string, comment: string, type = ""): IssueDeliverableFile => ({ key, latest: { id: key, blob_id: key, filename, content_type: type, comment_id: comment }, versions: [{ id: key }], has_thumbnail: false });
  // As the server lists them: the latest first.
  const files = [file("d", "bundle.zip", "c-2"), file("c", "demo.mp4", "c-2", "video/mp4"), file("b", "报告.docx", "c-1"), file("a", "shot.png", "c-1", "image/png")];
  expect(files.map(({ latest }) => deliverableKind(latest))).toEqual(["other", "video", "document", "image"]);
  expect(deliverableGroups(files, "all").map((group) => [group.commentId, group.files.map(({ key }) => key)])).toEqual([["c-1", ["a", "b"]], ["c-2", ["c", "d"]]]);
  expect(deliverableGroups(files, "video").map((group) => group.commentId)).toEqual(["c-2"]);
});

test("properties are as wide as they were drawn, but leave the text half of the page", () => {
  expect([asideWidthIn(1200, 320), asideWidthIn(900, 320), asideWidthIn(0, 320)]).toEqual([320, 240, 320]);
  expect([asideWidthIn(1200, 400), asideWidthIn(780, 400)]).toEqual([400, 390]);
});
