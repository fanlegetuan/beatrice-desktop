/**
 * [INPUT]:  A pull or merge request and the user's own token for its host.
 * [OUTPUT]: `fetchPullRequest`, `fetchMergeRequest`: how it stands. A token goes to the host it is for and nowhere else.
 * [POS]:    `src/transport/`. Upstream: `main/git-context/{ipc,prStatusService,gitlabMrDetails}.ts`.
 */
import type { PullRequestLink } from "../protocol/pullRequestLink";
import { reportSilentError } from "../utils/diagnostics";

export type PullRequestState = "open" | "draft" | "merged" | "closed";

export type PullRequestStatus =
  | { ok: true; state: PullRequestState; title: string; branch: string; /** `null`: not known. */ unresolved: number | null }
  | { ok: false; reason: "no-token" | "not-found" | "failed" };

const TIMEOUT_MS = 8_000;
const FAILED: PullRequestStatus = { ok: false, reason: "failed" };

const UNRESOLVED = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) { reviewThreads(first: 100) { nodes { isResolved } } } }
}`;
const MERGE_REQUEST = `query MrStatus($path: ID!, $iid: String!) {
  project(fullPath: $path) { mergeRequest(iid: $iid) { state draft title sourceBranch resolvableDiscussionsCount resolvedDiscussionsCount } }
}`;

async function ask(url: string, token: string, init: { query?: string; variables?: Record<string, unknown>; redirect?: "error" } = {}): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: init.query ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "beatrice-desktop", ...(init.query ? { "Content-Type": "application/json" } : {}) },
      ...(init.query ? { body: JSON.stringify({ query: init.query, variables: init.variables }) } : {}),
      ...(init.redirect ? { redirect: init.redirect } : {}),
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function unresolvedThreads(token: string, link: PullRequestLink): Promise<number | null> {
  const response = await ask("https://api.github.com/graphql", token, { query: UNRESOLVED, variables: { owner: link.owner, repo: link.repo, number: link.number } });
  if (!response.ok) return null;
  const answer = (await response.json()) as { data?: { repository?: { pullRequest?: { reviewThreads?: { nodes?: Array<{ isResolved?: boolean }> } } | null } | null } };
  return answer.data?.repository?.pullRequest?.reviewThreads?.nodes?.filter((thread) => !thread.isResolved).length ?? null;
}

export async function fetchPullRequest(token: string, link: PullRequestLink): Promise<PullRequestStatus> {
  try {
    const [response, unresolved] = await Promise.all([
      ask(`https://api.github.com/repos/${link.owner}/${link.repo}/pulls/${link.number}`, token),
      // Some kinds of tokens may not ask this; the rest is still worth showing.
      unresolvedThreads(token, link).catch((err) => {
        reportSilentError("forge.unresolvedThreads", err);
        return null;
      }),
    ]);
    if (response.status === 404) return { ok: false, reason: "not-found" };
    if (response.status === 401) return { ok: false, reason: "no-token" };
    if (!response.ok) return FAILED;
    const pull = (await response.json()) as { state?: string; draft?: boolean; merged?: boolean; merged_at?: string | null; title?: string; head?: { ref?: string } };
    const state = pull.merged || pull.merged_at ? "merged" : pull.state === "closed" ? "closed" : pull.draft ? "draft" : "open";
    return { ok: true, state, title: pull.title ?? "", branch: pull.head?.ref ?? "", unresolved };
  } catch {
    return FAILED;
  }
}

export async function fetchMergeRequest(token: string, link: PullRequestLink): Promise<PullRequestStatus> {
  try {
    const response = await ask(`https://${link.host}/api/graphql`, token, { query: MERGE_REQUEST, variables: { path: `${link.owner}/${link.repo}`, iid: String(link.number) }, redirect: "error" });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "no-token" };
    if (response.status === 404) return { ok: false, reason: "not-found" };
    if (!response.ok) return FAILED;
    const answer = (await response.json()) as {
      errors?: unknown[];
      data?: { project?: { mergeRequest?: { state?: string; draft?: boolean; title?: string; sourceBranch?: string; resolvableDiscussionsCount?: number; resolvedDiscussionsCount?: number } | null } | null };
    };
    if (answer.errors?.length) return FAILED;
    const found = answer.data?.project?.mergeRequest;
    if (!found) return { ok: false, reason: "not-found" };
    const state = found.state === "merged" ? "merged" : found.state === "closed" || found.state === "locked" ? "closed" : found.state === "opened" ? (found.draft ? "draft" : "open") : null;
    if (!state || typeof found.title !== "string") return FAILED;
    const { resolvableDiscussionsCount: all, resolvedDiscussionsCount: done } = found;
    return { ok: true, state, title: found.title.slice(0, 240), branch: found.sourceBranch ?? "", unresolved: all !== undefined && done !== undefined && all >= done ? all - done : null };
  } catch {
    return FAILED;
  }
}
