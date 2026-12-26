/**
 * [INPUT]:  What `git log` prints, a page of it from the node, the messages of a task, what a model answers.
 * [OUTPUT]: The graph's commits, lanes and lines; the title asked for and which answers are taken.
 * [POS]:    `src/protocol/`; runs with Node too. Layout cases from upstream's `git/__tests__/gitGraphLayout.test.ts`.
 */
import { expect, test } from "nsh/test";
import { GIT_GRAPH_FORMAT, graphBend, graphDate, layoutGitGraph, parseGitGraphLog, parseGitGraphRefs, relatedCommits, type GitGraphCommit } from "../protocol/gitGraph";
import { titleOf, titlePrompt } from "../state/app/sessionTitle";
import { projectSymbol } from "../state/projectPrefsStore";
import { GRAPH_PAGE_SIZE, readGitGraph } from "../transport/nodeM3/gitReviewApi";
import type { AwbSessionCredentials, SoloMessage } from "../transport/types";

const CREDS: AwbSessionCredentials = { controlPlaneUrl: "https://cp.test", nodeUrl: "https://node.test", nodeId: "n-1", userId: "u-1", username: "me", displayName: "Me", nodeAccessToken: "t", nodeExpiresAt: Date.now() + 3_600_000 };
const oid = (digit: string) => digit.repeat(40);
const commit = (hash: string, ...parents: string[]): GitGraphCommit => ({ hash, parents, refs: [], subject: hash, authorName: "", at: 0 });
const record = (hash: string, parents = "", refs = "") => [hash, parents, "Ann", "1700000000", "A, b", refs].join("\0") + "\x1e\n";

test("a log is read into commits with their branches and tags", () => {
  const [first, second, ...others] = parseGitGraphLog(`${record(oid("a"), `${oid("b")} ${oid("c")}`, "HEAD -> main, origin/main, tag: v1")}${record(oid("b"))}not a commit\x1e`);
  expect(first).toEqual({
    hash: oid("a"),
    parents: [oid("b"), oid("c")],
    refs: [{ kind: "head", name: "HEAD" }, { kind: "branch", name: "main" }, { kind: "remote", name: "origin/main" }, { kind: "tag", name: "v1" }],
    subject: "A, b",
    authorName: "Ann",
    at: 1_700_000_000_000,
  });
  expect(second!.parents).toEqual([]);
  expect(others).toEqual([]);
  expect(parseGitGraphRefs("HEAD, refs/heads/feat/x, refs/remotes/o/y, refs/tags/z")).toEqual([
    { kind: "head", name: "HEAD" },
    { kind: "branch", name: "feat/x" },
    { kind: "remote", name: "o/y" },
    { kind: "tag", name: "z" },
  ]);
});

test("a branch has a lane of its own until it joins, and every row knows the lines through it", () => {
  const { rows, width } = layoutGitGraph([commit("m", "a", "b"), commit("a", "r"), commit("b", "r"), commit("r", "gone")]);
  expect(rows.map((row) => row.lane)).toEqual([0, 0, 1, 0]);
  const lines = (index: number) => rows[index]!.edges.map((edge) => `${edge.childHash}${edge.parentHash}`);
  expect(lines(0)).toEqual(["ma", "mb"]);
  expect(lines(1)).toEqual(["ma", "mb", "ar"]);
  expect(lines(2)).toEqual(["mb", "ar", "br"]);
  // Its parent is not listed, so there is nothing to draw a line to.
  expect(lines(3)).toEqual(["ar", "br"]);
  expect(width).toBe(50);
  expect(layoutGitGraph([]).rows).toEqual([]);
  expect([...relatedCommits(rows, "a")!].sort()).toEqual(["a", "m", "r"]);
  expect(relatedCommits(rows, null)).toBe(null);
  expect([graphBend(16, 20, 16, 62), graphBend(16, 20, 34, 62), graphBend(34, 20, 16, 62)]).toEqual([null, 20 + 42 * 0.38, 62 - 42 * 0.38]);
  expect(graphDate(new Date(2026, 0, 2, 3, 4).getTime())).toBe("01/02 03:04");
  expect(graphDate(0)).toBe("");
});

test("the graph is read a page at a time; a repository without commits has none", async () => {
  const asked: string[][] = [];
  let answer = { exitCode: 0, out: "", stderr: "" };
  const real = globalThis.fetch;
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    asked.push(JSON.parse(init?.body ?? "{}").params.argv);
    return new Response(JSON.stringify({ ok: true, result: { exitCode: answer.exitCode, stdoutBase64: btoa(answer.out), stderr: answer.stderr } }), { status: 200 });
  }) as typeof fetch;
  const folder = { creds: CREDS, workdir: "awb://one" };
  try {
    answer.out = Array.from({ length: GRAPH_PAGE_SIZE + 1 }, (_, index) => record(index.toString(16).padStart(40, "0"))).join("");
    const page = await readGitGraph(folder, 50);
    expect([page.commits.length, page.more]).toEqual([GRAPH_PAGE_SIZE, true]);
    expect(asked[0]).toEqual(["log", "HEAD", "--branches", "--tags", "--remotes", "--date-order", "--topo-order", "--skip=50", "--max-count=51", `--format=${GIT_GRAPH_FORMAT}`]);
    answer = { exitCode: 128, out: "", stderr: "fatal: ambiguous argument 'HEAD': unknown revision" };
    expect(await readGitGraph(folder, 0)).toEqual({ commits: [], more: false });
    answer = { exitCode: 128, out: "", stderr: "fatal: something else" };
    expect(await readGitGraph(folder, 0).catch(String)).toContain("something else");
  } finally {
    globalThis.fetch = real;
  }
});

test("a title is asked for with the opening and the last messages, as quoted data", () => {
  const said = (role: "user" | "assistant", content: string) => ({ id: content, sessionId: "s", role, content, createdAt: 0 }) as SoloMessage;
  expect(titlePrompt([], "zh-CN")).toBe(null);
  expect(titlePrompt([said("user", "  ")], "zh-CN")).toBe(null);
  const short = titlePrompt([said("user", "Fix <b>")], "en-US")!;
  expect(short).toContain("User: Fix &lt;b&gt;");
  expect(short).toContain("Write the title in English.");
  expect(short).not.toContain("conversation_opening>");
  const long = titlePrompt([said("user", "First"), ...Array.from({ length: 8 }, (_, index) => said("assistant", `Step ${index}`))], "zh-CN")!;
  expect(long).toContain("<conversation_opening>\nFirst\n");
  expect(long).not.toContain("User: First");
});

test("only one line that is a title is taken", () => {
  expect(titleOf(" 「修复登录 问题」 ")).toBe("修复登录 问题");
  expect(titleOf('"Fix login"')).toBe("Fix login");
  for (const answer of ["", "a\nb", "Title: x", "标题：x", "用户：你好", "# x", "以下是标题", "x".repeat(41)]) expect(titleOf(answer)).toBe(null);
});

test("a project's symbol is the one of the old client", () => {
  expect([projectSymbol(undefined), projectSymbol("rocket"), projectSymbol("briefcase"), projectSymbol("chart")]).toEqual(["folder", "rocket", "briefcase", "chart-column"]);
});
