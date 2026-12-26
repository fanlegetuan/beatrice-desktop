/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, PR & Run domain types.
 * [OUTPUT]: Issue pull-request bundle/auto-complete/link/unlink APIs (Git/MR only, zero SVN)
 *           and issue/goal/space run listing, cancel, and retry APIs.
 * [POS]:    `src/transport/team/issuesRunsPrsApi.ts`, re-exported by `./issuesApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamGoalRun,
  TeamIssuePrAutoComplete,
  TeamIssuePullRequest,
  TeamIssuePullRequestsBundle,
  TeamIssueRunItem,
  TeamRunUsage,
} from "../types";
import { extractList, teamRequest } from "./core";

/** Those of `names` the server said something of. */
function present<T>(raw: Record<string, unknown>, names: readonly (keyof T & string)[]): Partial<T> {
  return Object.fromEntries(
    names.flatMap((name) => (raw[name] === undefined || raw[name] === null || raw[name] === "" ? [] : [[name, raw[name]]])),
  ) as Partial<T>;
}

function mapRawPullRequest(pr: Record<string, unknown>, fallbackUrl = ""): TeamIssuePullRequest {
  const linkUrl = String(pr.html_url ?? pr.url ?? fallbackUrl);
  const titleFallback =
    typeof pr.number === "number" || (typeof pr.number === "string" && pr.number)
      ? `!${pr.number}`
      : linkUrl || "Pull Request";
  return {
    id: String(pr.id ?? ""),
    title: String(pr.title ?? titleFallback),
    url: linkUrl,
    state: String(pr.state ?? "open"),
    ...present<TeamIssuePullRequest>(pr, ["number", "repo", "repo_name", "author_login", "ci_state", "ci_url", "changed_files", "line_stats", "merge_status", "link_source"]),
  };
}

const pullRequestsOf = (raw: unknown): TeamIssuePullRequestsBundle => ({
  pull_requests: extractList<Record<string, unknown>>(raw, "pull_requests").map((pr) => mapRawPullRequest(pr)),
  auto_complete: parseIssuePrAutoComplete(raw),
});

function parseIssuePrAutoComplete(raw: unknown): TeamIssuePrAutoComplete | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const ac =
    obj.auto_complete && typeof obj.auto_complete === "object"
      ? (obj.auto_complete as Record<string, unknown>)
      : null;
  if (!ac) return undefined;
  return {
    state: typeof ac.state === "string" ? ac.state : undefined,
    pull_request_ids: Array.isArray(ac.pull_request_ids) ? ac.pull_request_ids.map(String) : undefined,
    pull_requests: typeof ac.pull_requests === "string" ? ac.pull_requests : undefined,
    issue_disabled: Boolean(ac.issue_disabled ?? ac.disabled),
    workspace_enabled: ac.workspace_enabled !== false,
    target_status: typeof ac.target_status === "string" ? ac.target_status : undefined,
    target_status_name: typeof ac.target_status_name === "string" ? ac.target_status_name : undefined,
  };
}

/** Pull requests + auto-complete metadata linked to an issue (strictly Git/MR only; zero SVN per ADR-0039). */
export async function fetchIssuePullRequestsBundle(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssuePullRequestsBundle> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/pull-requests`,
    undefined,
    refreshToken,
  );
  return pullRequestsOf(raw);
}

/** Upstream `PullRequestsSection.tsx:114`: `PUT /team/v1/issues/{id}/pr-auto-complete` `{ disabled }`. */
export async function setIssuePrAutoComplete(
  creds: AwbSessionCredentials,
  issueId: string,
  disabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssuePullRequestsBundle> {
  const raw = await teamRequest<unknown>(
    creds,
    "PUT",
    `/team/v1/issues/${encodeURIComponent(issueId)}/pr-auto-complete`,
    { disabled },
    refreshToken,
  );
  return {
    pull_requests: extractList<Record<string, unknown>>(raw, "pull_requests").map((pr) => mapRawPullRequest(pr)),
    auto_complete: parseIssuePrAutoComplete(raw) ?? {
      issue_disabled: disabled,
      workspace_enabled: true,
      state: disabled ? "issue_disabled" : "waiting",
    },
  };
}

/** By its address, or one that was linked before by its id. */
export async function linkIssuePullRequest(
  creds: AwbSessionCredentials,
  issueId: string,
  which: { url: string } | { pull_request_id: string },
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssuePullRequestsBundle> {
  return pullRequestsOf(
    await teamRequest<unknown>(
      creds,
      "POST",
      `/team/v1/issues/${encodeURIComponent(issueId)}/pull-requests`,
      which,
      refreshToken,
    ),
  );
}

export async function unlinkIssuePullRequest(
  creds: AwbSessionCredentials,
  issueId: string,
  prId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssuePullRequestsBundle> {
  return pullRequestsOf(
    await teamRequest<unknown>(
      creds,
      "DELETE",
      `/team/v1/issues/${encodeURIComponent(issueId)}/pull-requests/${encodeURIComponent(prId)}`,
      undefined,
      refreshToken,
    ),
  );
}

export async function fetchIssueRuns(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
  /** Those of its sub-issues too, each with `source_issue`. */
  withChildren = false,
): Promise<TeamIssueRunItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/issues/${encodeURIComponent(issueId)}/runs${withChildren ? "?include_descendants=true" : ""}`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "runs").map((r) => runItem(r, issueId));
}

/** Those of a goal are of its issues and of itself. */
export async function fetchGoalRuns(
  creds: AwbSessionCredentials,
  goalId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamGoalRun[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/goals/${encodeURIComponent(goalId)}/runs`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "runs").map((r) => ({ ...runItem(r, ""), created_at: String(r.created_at ?? "") }));
}

/** The latest 500 of a space, of issues and of nothing else. */
export async function fetchSpaceRecentRuns(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamIssueRunItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/runs?limit=500`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "runs").filter((r) => r.issue_id).map((r) => runItem(r, ""));
}

function runItem(r: Record<string, unknown>, issueId: string): TeamIssueRunItem {
  return {
    id: String(r.id ?? ""),
    issue_id: String(r.issue_id ?? issueId),
    employee_id: r.employee_id ? String(r.employee_id) : undefined,
    employee_name: String(r.employee_name ?? r.actor_name ?? "Digital Employee"),
    status: String(r.status ?? "completed"),
    started_at: String(r.started_at ?? r.dispatched_at ?? r.created_at ?? "刚刚"),
    dispatched_at: typeof r.dispatched_at === "string" ? r.dispatched_at : undefined,
    completed_at: typeof r.completed_at === "string" ? r.completed_at : undefined,
    // The server gives only when it began and ended; the time it waited is not work.
    duration_ms: typeof r.duration_ms === "number" ? r.duration_ms : spanOf(r.started_at, r.completed_at),
    tokens: typeof r.total_tokens === "number"
      ? r.total_tokens
      : typeof r.tokens === "number"
        ? r.tokens
        : r.usage && typeof r.usage === "object"
          ? Number((r.usage as Record<string, unknown>).input_tokens ?? 0) +
            Number((r.usage as Record<string, unknown>).output_tokens ?? 0) +
            Number((r.usage as Record<string, unknown>).cache_read_tokens ?? 0) +
            Number((r.usage as Record<string, unknown>).cache_creation_tokens ?? 0)
          : undefined,
    cost_usd: typeof r.cost_usd === "number"
      ? r.cost_usd
      : r.usage && typeof r.usage === "object" && typeof (r.usage as Record<string, unknown>).cost_usd === "number"
        ? Number((r.usage as Record<string, unknown>).cost_usd)
        : undefined,
    usage: usageOf(r.usage),
    model: typeof r.model === "string" && r.model ? r.model : undefined,
    branch_name: typeof r.branch_name === "string" ? r.branch_name : null,
    trigger_summary: typeof r.trigger_summary === "string" ? r.trigger_summary : null,
    trigger_actor: namedParts(r.trigger_actor, ["id", "type"]),
    source_issue: namedParts(r.source_issue, ["id", "title", "identifier"]),
    trigger_source: typeof r.trigger_source === "string" ? r.trigger_source : undefined,
    trigger_comment_id: typeof r.trigger_comment_id === "string" ? r.trigger_comment_id : null,
    coalesced_comment_ids: Array.isArray(r.coalesced_comment_ids)
      ? r.coalesced_comment_ids.map(String).filter(Boolean)
      : undefined,
    wait_reason: typeof r.wait_reason === "string" ? r.wait_reason : null,
    failure_reason: typeof r.failure_reason === "string" ? r.failure_reason : null,
    error: typeof r.error === "string" ? r.error : null,
    timeline_output: typeof r.timeline_output === "string" ? r.timeline_output : null,
    summary: r.summary ? String(r.summary) : r.error ? String(r.error) : undefined,
  };
}

const partOf = (of: Record<string, unknown>, key: string): number => Number(of[key]) || 0;

function usageOf(raw: unknown): TeamRunUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const usage = raw as Record<string, unknown>;
  const costs = usage.cost_breakdown && typeof usage.cost_breakdown === "object" ? (usage.cost_breakdown as Record<string, unknown>) : null;
  return {
    input_tokens: partOf(usage, "input_tokens"),
    output_tokens: partOf(usage, "output_tokens"),
    cache_read_tokens: partOf(usage, "cache_read_tokens"),
    cache_creation_tokens: partOf(usage, "cache_creation_tokens"),
    cost_usd: partOf(usage, "cost_usd"),
    cost_breakdown: costs && {
      input_usd: partOf(costs, "input_usd"),
      output_usd: partOf(costs, "output_usd"),
      cache_read_usd: partOf(costs, "cache_read_usd"),
      cache_write_usd: partOf(costs, "cache_write_usd"),
      cache_savings_usd: partOf(costs, "cache_savings_usd"),
    },
  };
}

/** Those `keys` of an object, if all are texts. */
function namedParts<K extends string>(raw: unknown, keys: readonly K[]): Record<K, string> | undefined {
  if (!raw || typeof raw !== "object" || keys.some((key) => typeof (raw as Record<string, unknown>)[key] !== "string")) return undefined;
  return Object.fromEntries(keys.map((key) => [key, (raw as Record<string, unknown>)[key]])) as Record<K, string>;
}

function spanOf(from: unknown, to: unknown): number | undefined {
  const span = Date.parse(String(to ?? "")) - Date.parse(String(from ?? ""));
  return Number.isFinite(span) ? Math.max(0, span) : undefined;
}

export async function cancelIssueRun(
  creds: AwbSessionCredentials,
  runId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/runs/${encodeURIComponent(runId)}/cancel`,
    {},
    refreshToken,
  );
}

export async function retryIssueRun(
  creds: AwbSessionCredentials,
  runId: string,
  fresh = false,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/runs/${encodeURIComponent(runId)}/retry`,
    { fresh },
    refreshToken,
  );
}
