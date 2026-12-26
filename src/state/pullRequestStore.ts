/**
 * [INPUT]:  The messages of a task, the links the user put to its title, `gh` and `glab` on this computer.
 * [OUTPUT]: `pullRequestsOf`: those that belong to a task, the user's own first, then the one named last; `linkPullRequest`;
 *           `pullRequestStatuses` with `refreshPullRequests` (GitHub) and `readMergeRequest` (GitLab, only when it is looked at);
 *           `allMerged`.
 * [POS]:    `src/state/`. Upstream: `main/git-context/{prRefsStore,prStatusService}.ts`, `contexts/PrRefsContext.tsx`. Only what was said is
 *           looked through: lists a tool printed do not belong to the task.
 */
import { Storage, signal, untracked } from "nsh";
import { ForgeLogin } from "beatrice-native";
import { parsePullRequestLink, pullRequestKey, pullRequestsIn, type PullRequestLink } from "../protocol/pullRequestLink";
import { fetchMergeRequest, fetchPullRequest, type PullRequestStatus } from "../transport/forgeApi";
import type { SoloMessage } from "../transport/types";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";

export interface TaskPullRequest extends PullRequestLink {
  /** Put there by the user. */
  manual: boolean;
}

interface LinkedByHand {
  url: string;
  at: number;
  /** Taken away: it stays away, even when it is named again. */
  removed: boolean;
}

/** So many are shown and asked about. */
export const SHOWN_PULL_REQUESTS = 3;
export const PULL_REQUEST_REFRESH_MS = 90_000;
const FRESH_MS = 60_000;
/** What was known is shown this long while asking fails. */
const STALE_MS = 11 * 60_000;
const LOGIN_MS = 5 * 60_000;
const NO_LOGIN_MS = 30_000;
const STORAGE = "solo.pullRequests.v1";

const linked = signal<Readonly<Record<string, readonly LinkedByHand[]>>>({});
export const pullRequestStatuses = signal<ReadonlyMap<string, PullRequestStatus>>(new Map());

let generation = 0;
const askedAt = new Map<string, number>();
const underWay = new Map<string, Promise<PullRequestStatus>>();
let login: { token: string | null; until: number } | null = null;

export function resetPullRequests(): void {
  generation += 1;
  linked.set({});
  pullRequestStatuses.set(new Map());
  askedAt.clear();
  underWay.clear();
  login = null;
}

export async function hydratePullRequestsForAccount(owner: string): Promise<void> {
  resetPullRequests();
  const mine = generation;
  const key = scopedStorageKey(STORAGE, owner);
  if (!key) return;
  try {
    const raw = await Storage.getItem(key);
    if (mine !== generation || !raw) return;
    const clean: Record<string, LinkedByHand[]> = Object.create(null);
    for (const [task, rows] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) {
      const good = (Array.isArray(rows) ? rows : []).filter((row): row is LinkedByHand => typeof row?.url === "string" && typeof row.at === "number" && parsePullRequestLink(row.url) !== null);
      if (good.length > 0) clean[task] = good.map(({ url, at, removed }) => ({ url, at, removed: Boolean(removed) }));
    }
    linked.set(clean);
  } catch (err) {
    reportSilentError("state.pullRequests.hydrate", err);
  }
}

export function linkPullRequest(taskId: string, link: PullRequestLink, added: boolean): void {
  linked.update((all) => ({ ...all, [taskId]: [{ url: link.url, at: Date.now(), removed: !added }, ...(all[taskId] ?? []).filter((row) => row.url !== link.url)] }));
  const key = scopedStorageKey(STORAGE);
  if (key) void Storage.setItem(key, JSON.stringify(untracked(linked))).catch((err) => reportSilentError("state.pullRequests.save", err));
}

/** A message that is still being written is another object with every word. */
const named = new WeakMap<SoloMessage, PullRequestLink[]>();
function namedIn(message: SoloMessage): PullRequestLink[] {
  const known = named.get(message);
  if (known) return known;
  const found = pullRequestsIn(message.role === "user" ? (message.userPromptText ?? message.content) : message.content);
  named.set(message, found);
  return found;
}

export function pullRequestsOf(taskId: string, messages: readonly SoloMessage[]): TaskPullRequest[] {
  const byHand = linked()[taskId] ?? [];
  const found = new Map<string, TaskPullRequest>();
  for (const row of byHand) {
    const link = row.removed ? null : parsePullRequestLink(row.url);
    if (link) found.set(link.url, { ...link, manual: true });
  }
  const away = new Set(byHand.map((row) => row.url));
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    for (const link of namedIn(messages[i]!)) if (!away.has(link.url) && !found.has(link.url)) found.set(link.url, { ...link, manual: false });
  }
  return [...found.values()];
}

async function githubLogin(): Promise<string | null> {
  if (login && login.until > Date.now()) return login.token;
  const mine = generation;
  // Off the desktop there is no such tool.
  const token = await ForgeLogin.github().catch((err) => {
    reportSilentError("pr.githubToken", err);
    return null;
  });
  if (mine === generation) login = { token: token ?? null, until: Date.now() + (token ? LOGIN_MS : NO_LOGIN_MS) };
  return token ?? null;
}

async function askAbout(link: PullRequestLink): Promise<PullRequestStatus> {
  if (link.provider === "github") {
    const token = await githubLogin();
    return token ? fetchPullRequest(token, link) : { ok: false, reason: "no-token" };
  }
  const token = await ForgeLogin.gitlab(link.host).catch((err) => {
    reportSilentError("pr.gitlabToken", err);
    return null;
  });
  return token ? fetchMergeRequest(token, link) : { ok: false, reason: "no-token" };
}

function statusOf(link: PullRequestLink): Promise<PullRequestStatus> {
  const key = pullRequestKey(link);
  const known = untracked(pullRequestStatuses).get(key);
  if (known && Date.now() - (askedAt.get(key) ?? 0) < FRESH_MS) return Promise.resolve(known);
  const running = underWay.get(key);
  if (running) return running;
  const mine = generation;
  const asking = askAbout(link).then((status) => {
    if (mine !== generation) return status;
    underWay.delete(key);
    const certain = status.ok || status.reason === "not-found";
    const before = untracked(pullRequestStatuses).get(key);
    if (!certain && before?.ok && Date.now() - (askedAt.get(key) ?? 0) < STALE_MS) return before;
    // What failed is asked again the next time.
    if (certain) askedAt.set(key, Date.now());
    pullRequestStatuses.update((all) => new Map(all).set(key, status));
    return status;
  });
  underWay.set(key, asking);
  return asking;
}

/** Those of GitHub that are shown; one of GitLab is asked about when it is opened. */
export async function refreshPullRequests(links: readonly PullRequestLink[]): Promise<void> {
  await Promise.all(links.slice(0, SHOWN_PULL_REQUESTS).filter((link) => link.provider === "github").map(statusOf));
}

export const readMergeRequest = (link: PullRequestLink): Promise<PullRequestStatus> => statusOf(link);

export async function allMerged(links: readonly PullRequestLink[]): Promise<boolean> {
  for (const link of links) {
    const status = await statusOf(link);
    if (!status.ok || status.state !== "merged") return false;
  }
  return links.length > 0;
}
