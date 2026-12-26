/**
 * [INPUT]:  Links and texts of a conversation.
 * [OUTPUT]: `parsePullRequestLink`: a pull request of GitHub or a merge request of any GitLab; `pullRequestsIn`: those of GitHub a text
 *           names by their whole address; `pullRequestKey`, `pullRequestNumber`.
 * [POS]:    `src/protocol/`. Upstream: `shared/pullRequestLink.ts`, `main/git-context/prRefExtractor.ts`.
 */
export interface PullRequestLink {
  provider: "github" | "gitlab";
  host: string;
  /** Of GitLab with all groups above the project. */
  owner: string;
  repo: string;
  number: number;
  /** Its first page, without what else was in the address. */
  url: string;
}

export const pullRequestKey = (link: PullRequestLink): string => `${link.provider}:${link.host}/${link.owner}/${link.repo}#${link.number}`;
export const pullRequestNumber = (link: PullRequestLink): string => `${link.provider === "gitlab" ? "!" : "#"}${link.number}`;

const GITHUB = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/;
const GITLAB = /^\/(.+)\/([^/]+)\/-\/merge_requests\/(\d+)(?:\/|$)/;

export function parsePullRequestLink(input: string): PullRequestLink | null {
  if (input.length > 2_048) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    // Non-URL input cannot be a pull/merge request link.
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const github = url.hostname === "github.com" || url.hostname === "www.github.com";
  if (github && url.port) return null;
  const [, above, project, digits] = (github ? GITHUB : GITLAB).exec(url.pathname) ?? [];
  if (!above || !project || !digits) return null;
  if (![...above.split("/"), project].every((name) => /^[A-Za-z0-9_.-]+$/.test(name) && name !== "." && name !== "..")) return null;
  const number = Number(digits);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const owner = github ? above.toLowerCase() : above;
  const repo = github ? project.replace(/\.git$/i, "").toLowerCase() : project;
  if (!repo || repo === "." || repo === "..") return null;
  const host = github ? "github.com" : url.host;
  return { provider: github ? "github" : "gitlab", host, owner, repo, number, url: `https://${host}/${owner}/${repo}/${github ? "pull" : "-/merge_requests"}/${number}` };
}

const IN_TEXT = /https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+\b/g;

/** Each once, in the order they are named. A bare `#12` is none: it may be an issue, and of any repository. */
export function pullRequestsIn(text: string): PullRequestLink[] {
  if (!text.includes("/pull/")) return [];
  const found = new Map<string, PullRequestLink>();
  for (const [address] of text.matchAll(IN_TEXT)) {
    const link = parsePullRequestLink(address.replace(/^http:/, "https:"));
    if (link && !found.has(link.url)) found.set(link.url, link);
  }
  return [...found.values()];
}
