/** The pull requests of a task: which links count, whose they are, how one stands on GitHub and GitLab, and what the menu of a link offers. */
import type { TextViewInline } from "nsh/base";
import { beforeEach, expect, test } from "nsh/test";
import { OWN_LINK_CUSTOM_NODE_NAME, promoteInlineCodeInlines } from "../components/chat/markdownCodeBlockModel";
import { parsePullRequestLink, pullRequestKey, pullRequestNumber, pullRequestsIn } from "../protocol/pullRequestLink";
import { linkPullRequest, pullRequestsOf, resetPullRequests } from "../state/pullRequestStore";
import { fetchMergeRequest, fetchPullRequest } from "../transport/forgeApi";
import type { SoloMessage } from "../transport/types";

beforeEach(resetPullRequests);

test("only whole links to a pull or merge request count, without what else is in them", () => {
  const github = parsePullRequestLink("https://www.github.com/Octo/Repo.git/pull/12/files?w=1#diff");
  expect(github).toEqual({ provider: "github", host: "github.com", owner: "octo", repo: "repo", number: 12, url: "https://github.com/octo/repo/pull/12" });
  const gitlab = parsePullRequestLink("https://git.example.org:8443/Group/sub/App/-/merge_requests/7/diffs");
  expect([gitlab?.owner, gitlab?.repo, gitlab?.host, gitlab?.url, gitlab && pullRequestNumber(gitlab)]).toEqual(["Group/sub", "App", "git.example.org:8443", "https://git.example.org:8443/Group/sub/App/-/merge_requests/7", "!7"]);
  expect(gitlab && pullRequestKey(gitlab)).toBe("gitlab:git.example.org:8443/Group/sub/App#7");
  for (const no of [
    "http://github.com/a/b/pull/1",
    "https://me:pw@github.com/a/b/pull/1",
    "https://github.com:444/a/b/pull/1",
    "https://github.com/a/b/issues/1",
    "https://github.com/a/b/pull/0",
    "https://github.com/a/%2e%2e/pull/1",
    "https://github.com.evil.test/a/b/pull/1",
    "a/b#1",
  ]) expect(parsePullRequestLink(no)).toBe(null);
  expect(pullRequestsIn("See https://github.com/a/b/pull/2, #9, (https://github.com/A/B/pull/2/files) and http://github.com/a/c/pull/1.").map((link) => link.url)).toEqual(["https://github.com/a/b/pull/2", "https://github.com/a/c/pull/1"]);
});

test("a task has those named last first, the user's own before them, and never one that was taken away", () => {
  const message = (id: string, role: "user" | "assistant", content: string, more: Partial<SoloMessage> = {}): SoloMessage => ({ id, sessionId: "s", role, content, createdAt: 1, ...more });
  const pull = (n: number) => `https://github.com/a/b/pull/${n}`;
  const messages = [
    message("1", "user", `look at ${pull(1)}`),
    message("2", "assistant", `${pull(2)} and ${pull(3)}`, { toolCalls: [{ id: "t", name: "Bash", output: pull(99) }] as unknown as SoloMessage["toolCalls"] }),
    message("3", "user", `[files] ${pull(98)}\n${pull(1)}`, { userPromptText: `again ${pull(1)}` }),
  ];
  const numbers = () => pullRequestsOf("s", messages).map((link) => `${link.number}${link.manual ? "*" : ""}`);
  expect(numbers()).toEqual(["1", "2", "3"]);
  linkPullRequest("s", parsePullRequestLink(pull(3))!, true);
  linkPullRequest("s", parsePullRequestLink("https://gitlab.com/g/p/-/merge_requests/5")!, true);
  expect(numbers()).toEqual(["5*", "3*", "1", "2"]);
  linkPullRequest("s", parsePullRequestLink(pull(3))!, false);
  linkPullRequest("s", parsePullRequestLink(pull(1))!, false);
  expect(numbers()).toEqual(["5*", "2"]);
  expect(pullRequestsOf("other", [])).toEqual([]);
});

test("how one stands: merged before closed, unanswered threads, and a token that goes to its own host only", async () => {
  const before = globalThis.fetch;
  const asked: string[] = [];
  let answer: (url: string) => { status?: number; body: unknown } = () => ({ body: {} });
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    asked.push(`${String(input)} ${(init?.headers as Record<string, string>).Authorization} ${init?.redirect ?? ""}`.trim());
    const { status = 200, body } = answer(String(input));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  try {
    const link = parsePullRequestLink("https://github.com/a/b/pull/1")!;
    const threads = { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }] } } } } };
    answer = (url) => (url.endsWith("/graphql") ? { body: threads } : { body: { state: "closed", merged: true, title: "Fix", head: { ref: "fix" } } });
    expect(await fetchPullRequest("tok", link)).toEqual({ ok: true, state: "merged", title: "Fix", branch: "fix", unresolved: 1 });
    expect(asked.every((line) => line.startsWith("https://api.github.com/") && line.includes("Bearer tok"))).toBe(true);
    answer = (url) => (url.endsWith("/graphql") ? { status: 403, body: {} } : { body: { state: "open", draft: true, title: "Fix", head: { ref: "fix" } } });
    expect(await fetchPullRequest("tok", link)).toEqual({ ok: true, state: "draft", title: "Fix", branch: "fix", unresolved: null });
    answer = () => ({ status: 404, body: {} });
    expect(await fetchPullRequest("tok", link)).toEqual({ ok: false, reason: "not-found" });

    asked.length = 0;
    const merge = parsePullRequestLink("https://git.example.org/g/s/p/-/merge_requests/5")!;
    answer = () => ({ body: { data: { project: { mergeRequest: { state: "opened", draft: false, title: "Add", sourceBranch: "add", resolvableDiscussionsCount: 3, resolvedDiscussionsCount: 1 } } } } });
    expect(await fetchMergeRequest("own", merge)).toEqual({ ok: true, state: "open", title: "Add", branch: "add", unresolved: 2 });
    expect(asked).toEqual(["https://git.example.org/api/graphql Bearer own error"]);
    answer = () => ({ body: { data: { project: { mergeRequest: null } } } });
    expect(await fetchMergeRequest("own", merge)).toEqual({ ok: false, reason: "not-found" });
    answer = () => ({ body: { errors: [{}] } });
    expect(await fetchMergeRequest("own", merge)).toEqual({ ok: false, reason: "failed" });
  } finally {
    globalThis.fetch = before;
  }
});

test("a link with a menu of its own is one of ours, a long one in pieces a line can break between; others are left to the text", () => {
  const link = (url: string, label = url): TextViewInline => ({ type: "link", url, content: [{ type: "text", text: label }] });
  const own = (url: string) => parsePullRequestLink(url) !== null;
  const long = `https://github.com/${"a".repeat(50)}/b/pull/1`;
  const shown = (node: TextViewInline) => promoteInlineCodeInlines([node], false, undefined, own);
  expect(shown(link("https://github.com/a/b/pull/1", "#1")).map((node) => node.type === "custom" && [node.name, node.text])).toEqual([[OWN_LINK_CUSTOM_NODE_NAME, "#1"]]);
  expect(shown(link("https://example.com"))[0]?.type).toBe("link");
  const pieces = shown(link(long)).map((node) => (node.type === "custom" ? { text: node.text, url: (node.data as { url: string }).url } : null));
  expect(pieces.length > 2 && pieces.every((piece) => piece?.url === long)).toBe(true);
  expect(pieces.map((piece) => piece?.text).join("")).toBe(long);
});
