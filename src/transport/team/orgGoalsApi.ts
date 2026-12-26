/**
 * [INPUT]:  Control Plane credentials, spaceId, goalId, and goal create/comment payloads.
 * [OUTPUT]: Team Goals REST API functions (`fetchSpaceGoals`, `fetchGoalDetail`, `createSpaceGoal`, `triggerGoalAction`, `postGoalComment`, etc.).
 * [POS]:    `src/transport/team/`, re-exported by `src/transport/team/orgApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamGoalBlocker,
  TeamGoalComment,
  TeamGoalEvaluation,
  TeamGoalEvaluationItem,
  TeamGoalItem,
  TeamGoalIteration,
  TeamGoalLedger,
  TeamGoalLedgerEntry,
  TeamGoalNext,
  TeamGoalPauseDetail,
  TeamGoalUsage,
  TeamIssueSummary,
} from "../types";
import { extractList, teamRequest } from "./core";

export async function fetchSpaceGoals(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamGoalItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/goals`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "goals").map((g) => {
    const evalObj =
      g.evaluated && typeof g.evaluated === "object"
        ? {
            met: Number((g.evaluated as Record<string, unknown>).met ?? 0),
            total: Number((g.evaluated as Record<string, unknown>).total ?? 0),
          }
        : null;
    const progress =
      typeof g.progress === "number"
        ? g.progress
        : evalObj && evalObj.total > 0
          ? Math.round((evalObj.met / evalObj.total) * 100)
          : 0;
    return {
      id: String(g.id ?? ""),
      title: String(g.objective ?? g.title ?? ""),
      status: (g.status as TeamGoalItem["status"]) ?? "running",
      progress,
      owner_name: String(g.owner_name ?? "Team"),
      owner_type: g.owner_type as TeamGoalItem["owner_type"],
      owner_id: g.owner_id ? String(g.owner_id) : undefined,
      summary: String(g.done_when ?? g.description ?? g.summary ?? ""),
      description: typeof g.description === "string" ? g.description : undefined,
      done_when: typeof g.done_when === "string" ? g.done_when : undefined,
      scope: typeof g.scope === "string" ? g.scope : undefined,
      constraints: typeof g.constraints === "string" ? g.constraints : undefined,
      stop_if: typeof g.stop_if === "string" ? g.stop_if : undefined,
      token_budget: typeof g.token_budget === "number" ? g.token_budget : null,
      paused: Boolean(g.paused),
      paused_at: typeof g.paused_at === "string" ? g.paused_at : null,
      pause_reason: typeof g.pause_reason === "string" ? g.pause_reason : null,
      pause_detail:
        g.pause_detail && typeof g.pause_detail === "object"
          ? (g.pause_detail as TeamGoalPauseDetail)
          : null,
      situation: (g.situation as TeamGoalItem["situation"]) ?? null,
      iteration_count: typeof g.iteration_count === "number" ? g.iteration_count : undefined,
      evaluated: evalObj,
      due_date: typeof g.due_date === "string" ? g.due_date : null,
      created_at: typeof g.created_at === "string" ? g.created_at : undefined,
      updated_at: typeof g.updated_at === "string" ? g.updated_at : undefined,
    };
  });
}

export interface TeamGoalDetailResponse {
  goal: Partial<TeamGoalItem>;
  waitSummary: string | null;
  issues: TeamIssueSummary[];
  comments?: TeamGoalComment[];
  mergeRequests: GoalMergeRequest[];
}

/** Made by a digital employee; the platform reviews and merges it. */
export interface GoalMergeRequest {
  id: string;
  title: string;
  state: string;
  mr_url: string;
  project_name: string;
  source_branch: string;
  target_branch: string;
  issue_identifier: string;
  employee_name: string;
  /** Why the review turned it down. */
  reason: string;
  error: string;
}

const MERGE_REQUEST_TEXTS = ["id", "title", "state", "mr_url", "project_name", "source_branch", "target_branch", "issue_identifier", "employee_name", "reason", "error"] as const;

const parseMergeRequests = (raw: unknown): GoalMergeRequest[] =>
  (Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []).map((row) => Object.fromEntries(MERGE_REQUEST_TEXTS.map((key) => [key, String(row[key] ?? "")])) as unknown as GoalMergeRequest);

export interface GoalMergeProtection {
  project_id: string;
  project_name: string;
  state: "protected" | "unprotected" | "unknown" | "no_connection" | "not_git";
  detail: string;
}

/** The server asks GitLab: this may take a moment. */
export async function fetchGoalMergeProtection(creds: AwbSessionCredentials, goalId: string, refreshToken?: RefreshTokenFn): Promise<GoalMergeProtection[]> {
  return (await teamRequest<GoalMergeProtection[] | null>(creds, "GET", `/team/v1/goals/${encodeURIComponent(goalId)}/merge-protection`, undefined, refreshToken)) ?? [];
}

function parseEvalItems(rawItems: unknown): TeamGoalEvaluationItem[] {
  if (!Array.isArray(rawItems)) return [];
  return (rawItems as Array<Record<string, unknown>>)
    .filter((it) => typeof it.condition === "string")
    .map((it) => ({
      condition: String(it.condition),
      met: Boolean(it.met),
      evidence: String(it.evidence ?? ""),
    }));
}

/** Upstream `goals.py:393`: GET /team/v1/goals/{id} returning 5-section contract, wait/pause state, evaluation evidence, iterations, usage, and issue tree. */
export async function fetchGoalDetail(
  creds: AwbSessionCredentials,
  goalId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamGoalDetailResponse> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "GET",
      `/team/v1/goals/${encodeURIComponent(goalId)}`,
      undefined,
      refreshToken,
    )) ?? {};
  const evalObj =
    raw.evaluated && typeof raw.evaluated === "object"
      ? {
          met: Number((raw.evaluated as Record<string, unknown>).met ?? 0),
          total: Number((raw.evaluated as Record<string, unknown>).total ?? 0),
        }
      : null;
  const rawEval = raw.evaluation && typeof raw.evaluation === "object" ? (raw.evaluation as Record<string, unknown>) : null;
  const evaluation: TeamGoalEvaluation | null = rawEval
    ? {
        verdict: String(rawEval.verdict ?? "not_met"),
        items: parseEvalItems(rawEval.items),
        summary: typeof rawEval.summary === "string" ? rawEval.summary : undefined,
        iteration: typeof rawEval.iteration === "number" ? rawEval.iteration : undefined,
        run_id: typeof rawEval.run_id === "string" ? rawEval.run_id : null,
        at: typeof rawEval.at === "string" ? rawEval.at : undefined,
      }
    : null;
  const parseLedgerEntries = (val: unknown, fallbackKind: TeamGoalLedgerEntry["kind"]): TeamGoalLedgerEntry[] =>
    Array.isArray(val)
      ? (val as Array<Record<string, unknown>>)
          .filter((row) => row && typeof row === "object")
          .map((row) => {
            const k = row.kind === "milestone" || row.kind === "attempt" || row.kind === "fact" ? row.kind : fallbackKind;
            return {
              id: String(row.id ?? ""),
              goal_id: String(row.goal_id ?? goalId),
              kind: k,
              title: String(row.title ?? ""),
              detail: typeof row.detail === "string" ? row.detail : "",
              status: typeof row.status === "string" ? row.status : "",
              parent_id: typeof row.parent_id === "string" ? row.parent_id : null,
              position: typeof row.position === "number" ? row.position : 0,
              iteration_id: typeof row.iteration_id === "string" ? row.iteration_id : null,
              author_type: typeof row.author_type === "string" ? row.author_type : undefined,
              author_id: typeof row.author_id === "string" ? row.author_id : undefined,
              author_name: typeof row.author_name === "string" ? row.author_name : undefined,
              created_at: typeof row.created_at === "string" ? row.created_at : undefined,
              updated_at: typeof row.updated_at === "string" ? row.updated_at : undefined,
            };
          })
      : [];
  const rawLedger = raw.ledger && typeof raw.ledger === "object" ? (raw.ledger as Record<string, unknown>) : null;
  const ledger: TeamGoalLedger | null = rawLedger
    ? {
        milestones: parseLedgerEntries(rawLedger.milestones, "milestone"),
        attempts: parseLedgerEntries(rawLedger.attempts, "attempt"),
        facts: parseLedgerEntries(rawLedger.facts, "fact"),
      }
    : null;
  const iterations: TeamGoalIteration[] = Array.isArray(raw.iterations)
    ? (raw.iterations as Array<Record<string, unknown>>).map((it) => {
        const vObj = it.verdict && typeof it.verdict === "object" ? (it.verdict as Record<string, unknown>) : null;
        const nObj = it.next && typeof it.next === "object" ? (it.next as Record<string, unknown>) : null;
        const next: TeamGoalNext | null =
          nObj && (nObj.action === "continue" || nObj.action === "wait")
            ? {
                action: nObj.action,
                ...(Array.isArray(nObj.issues) ? { issues: nObj.issues.map(String) } : {}),
                ...(nObj.until !== undefined ? { until: typeof nObj.until === "string" ? nObj.until : null } : {}),
                ...(typeof nObj.reason === "string" ? { reason: nObj.reason } : {}),
              }
            : null;
        return {
          id: String(it.id ?? `iter-${it.seq ?? 0}`),
          seq: Number(it.seq ?? 0),
          role: String(it.role ?? "work"),
          run_id: typeof it.run_id === "string" ? it.run_id : null,
          evaluation_run_id: typeof it.evaluation_run_id === "string" ? it.evaluation_run_id : null,
          reasons: Array.isArray(it.reasons) ? it.reasons.map(String) : undefined,
          phase: String(it.phase ?? "done"),
          submission: typeof it.submission === "string" ? it.submission : undefined,
          passed: typeof it.passed === "number" ? it.passed : undefined,
          total: typeof it.total === "number" ? it.total : undefined,
          progress: typeof it.progress === "boolean" ? it.progress : undefined,
          next,
          tokens: typeof it.tokens === "number" ? it.tokens : undefined,
          started_at: typeof it.started_at === "string" ? it.started_at : undefined,
          finished_at: typeof it.finished_at === "string" ? it.finished_at : null,
          verdict: vObj
            ? {
                verdict: String(vObj.verdict ?? ""),
                items: parseEvalItems(vObj.items),
                summary: typeof vObj.summary === "string" ? vObj.summary : undefined,
              }
            : null,
        };
      })
    : [];
  const blockers: TeamGoalBlocker[] = Array.isArray(raw.blockers)
    ? (raw.blockers as Array<Record<string, unknown>>).map((b) => ({
        issue_id: String(b.issue_id ?? ""),
        identifier: String(b.identifier ?? ""),
        title: String(b.title ?? ""),
        owner_type: (b.owner_type as "member" | "employee" | null) ?? null,
        owner_id: typeof b.owner_id === "string" ? b.owner_id : null,
        ask: typeof b.ask === "string" ? b.ask : undefined,
        waiting: Array.isArray(b.waiting) ? b.waiting.map(String) : undefined,
      }))
    : [];
  const rawUsage = raw.usage && typeof raw.usage === "object" ? (raw.usage as Record<string, unknown>) : null;
  let usage: TeamGoalUsage | null = null;
  if (rawUsage) {
    const budgetObj =
      rawUsage.budget && typeof rawUsage.budget === "object" ? (rawUsage.budget as Record<string, unknown>) : null;
    const sumTokens =
      Number(rawUsage.input_tokens ?? 0) +
      Number(rawUsage.output_tokens ?? 0) +
      Number(rawUsage.cache_read_tokens ?? 0) +
      Number(rawUsage.cache_creation_tokens ?? 0);
    usage = {
      used_tokens: Number(budgetObj?.used ?? rawUsage.total_tokens ?? sumTokens),
      budget_limit:
        typeof budgetObj?.limit === "number"
          ? budgetObj.limit
          : typeof raw.token_budget === "number"
            ? raw.token_budget
            : null,
      cost_usd: typeof rawUsage.cost_usd === "number" ? rawUsage.cost_usd : undefined,
      run_count: typeof rawUsage.run_count === "number" ? rawUsage.run_count : undefined,
      burn_per_day: typeof rawUsage.burn_per_day === "number" ? rawUsage.burn_per_day : undefined,
    };
  }
  const comments: TeamGoalComment[] | undefined = Array.isArray(raw.updates)
    ? (raw.updates as Array<Record<string, unknown>>)
        .filter((u) => u.kind === "comment" || typeof u.content === "string")
        .filter((u) => String(u.content ?? "").trim().length > 0)
        .map((u) => ({
          id: String(u.id ?? `gu-${Math.random().toString(36).slice(2, 8)}`),
          author_name: String(u.author_name ?? u.actor_name ?? "Member"),
          content: String(u.content ?? ""),
          created_at: String(u.created_at ?? ""),
        }))
    : undefined;
  const waitObj = raw.wait && typeof raw.wait === "object" ? (raw.wait as Record<string, unknown>) : null;
  const waitSummary =
    waitObj && typeof waitObj.summary === "string"
      ? waitObj.summary
      : waitObj && typeof waitObj.reason === "string"
        ? waitObj.reason
        : null;
  const rawIssues: Array<Record<string, unknown>> = [];
  const collectIssueTree = (nodes: unknown, parentId: string | null): void => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      if (!n || typeof n !== "object") continue;
      const rec = n as Record<string, unknown>;
      rawIssues.push({ ...rec, parent_id: rec.parent_id ?? rec.parent_issue_id ?? parentId });
      if (Array.isArray(rec.children)) {
        collectIssueTree(rec.children, String(rec.id ?? ""));
      }
    }
  };
  collectIssueTree(raw.issues, null);
  const issues: TeamIssueSummary[] = rawIssues.map((it) => ({
    id: String(it.id ?? ""),
    space_id: String(it.space_id ?? raw.space_id ?? ""),
    identifier: String(it.identifier ?? "TEAM"),
    title: String(it.title ?? "Untitled"),
    status_key: typeof it.status === "string" ? it.status : undefined,
    status_name: String(it.status_name ?? it.status ?? "Open"),
    status_category: typeof it.status_category === "string" ? it.status_category : null,
    priority: (it.priority as TeamIssueSummary["priority"]) ?? "medium",
    assignee_id: it.assignee_id ? String(it.assignee_id) : undefined,
    assignee_type: it.assignee_type as TeamIssueSummary["assignee_type"],
    assignee_name: String(it.assignee_name ?? "Unassigned"),
    creator_id: it.creator_id ? String(it.creator_id) : undefined,
    creator_type: it.creator_type as TeamIssueSummary["creator_type"],
    goal_id: goalId,
    parent_issue_id: it.parent_id ? String(it.parent_id) : null,
    updated_at: String(it.updated_at ?? ""),
  }));
  return {
    goal: {
      title: typeof raw.title === "string" ? raw.title : undefined,
      status: raw.status as TeamGoalItem["status"] | undefined,
      description: typeof raw.description === "string" ? raw.description : undefined,
      done_when: typeof raw.done_when === "string" ? raw.done_when : undefined,
      scope: typeof raw.scope === "string" ? raw.scope : undefined,
      constraints: typeof raw.constraints === "string" ? raw.constraints : undefined,
      stop_if: typeof raw.stop_if === "string" ? raw.stop_if : undefined,
      token_budget: typeof raw.token_budget === "number" ? raw.token_budget : null,
      owner_type: raw.owner_type as TeamGoalItem["owner_type"] | undefined,
      owner_id: typeof raw.owner_id === "string" ? raw.owner_id : undefined,
      owner_name: typeof raw.owner_name === "string" ? raw.owner_name : undefined,
      paused: typeof raw.paused === "boolean" ? raw.paused : undefined,
      paused_at: typeof raw.paused_at === "string" ? raw.paused_at : null,
      pause_reason: typeof raw.pause_reason === "string" ? raw.pause_reason : null,
      pause_detail:
        raw.pause_detail && typeof raw.pause_detail === "object"
          ? (raw.pause_detail as TeamGoalPauseDetail)
          : null,
      situation: (raw.situation as TeamGoalItem["situation"]) ?? null,
      blockers,
      iteration_count:
        typeof raw.iteration_count === "number"
          ? raw.iteration_count
          : iterations.length > 0
            ? Math.max(...iterations.map((it) => it.seq))
            : undefined,
      iterations,
      ledger,
      evaluation,
      usage,
      evaluated: evalObj,
      due_date: typeof raw.due_date === "string" ? raw.due_date : null,
    },
    waitSummary,
    mergeRequests: parseMergeRequests(raw.merge_requests),
    issues,
    ...(comments && comments.length > 0 ? { comments } : {}),
  };
}

export async function triggerGoalAction(
  creds: AwbSessionCredentials,
  goalId: string,
  action: "pause" | "resume" | "reopen" | "cancel",
  refreshToken?: RefreshTokenFn,
  content?: string,
): Promise<void> {
  const body =
    (action === "resume" || action === "reopen") && content && content.trim()
      ? { content: content.trim() }
      : {};
  await teamRequest(creds, "POST", `/team/v1/goals/${encodeURIComponent(goalId)}/${action}`, body, refreshToken);
}

/**
 * Build Control Plane POST /team/v1/spaces/{id}/goals wire body.
 * Upstream source of truth: `GoalSections.tsx:21` & `awb_cp/team/goals.py:78,86`:
 * accepted keys are `title`, `description`, `scope`, `constraints`, `done_when`, `stop_if`,
 * `owner_type`, `owner_id`, `due_date`, `token_budget`.
 */
export function buildGoalCreateWireBody(
  payload: {
    title: string;
    summary?: string;
    description?: string;
    objective?: string;
    done_when?: string;
    scope?: string;
    constraints?: string;
    stop_if?: string;
    stop_conditions?: string;
    owner_type?: "member" | "employee" | "squad";
    owner_id?: string;
    due_date?: string | null;
    token_budget?: number | null;
  },
  defaultOwnerId: string,
): Record<string, unknown> {
  const title = (payload.title || payload.objective || "").trim();
  const doneWhen = (payload.done_when ?? payload.summary ?? title).trim();
  const stopIf = (payload.stop_if ?? payload.stop_conditions ?? "").trim();
  return {
    title,
    ...(payload.description?.trim() ? { description: payload.description.trim() } : {}),
    done_when: doneWhen,
    ...(payload.scope?.trim() ? { scope: payload.scope.trim() } : {}),
    ...(payload.constraints?.trim() ? { constraints: payload.constraints.trim() } : {}),
    ...(stopIf ? { stop_if: stopIf } : {}),
    owner_type: payload.owner_type === "squad" ? "squad" : "employee",
    owner_id: payload.owner_id || defaultOwnerId,
    due_date: payload.due_date ?? null,
    token_budget: payload.token_budget ?? null,
  };
}

export async function createSpaceGoal(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    title: string;
    summary?: string;
    description?: string;
    objective?: string;
    done_when?: string;
    scope?: string;
    constraints?: string;
    stop_if?: string;
    owner_type?: "member" | "employee" | "squad";
    owner_id?: string;
    due_date?: string | null;
    token_budget?: number | null;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamGoalItem> {
  const wireBody = buildGoalCreateWireBody(payload, creds.userId || creds.username);
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/goals`,
      wireBody,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `goal-${Date.now()}`),
    title: String(raw.title ?? raw.objective ?? payload.title),
    status: (raw.status as TeamGoalItem["status"]) ?? "running",
    progress: Number(raw.progress ?? 0),
    owner_name: String(raw.owner_name ?? creds.displayName),
    owner_type: (raw.owner_type as TeamGoalItem["owner_type"]) ?? payload.owner_type,
    owner_id: raw.owner_id ? String(raw.owner_id) : payload.owner_id,
    summary: String(raw.done_when ?? raw.description ?? raw.summary ?? payload.done_when ?? payload.summary ?? ""),
    description: typeof raw.description === "string" ? raw.description : payload.description,
    done_when: typeof raw.done_when === "string" ? raw.done_when : payload.done_when,
    scope: typeof raw.scope === "string" ? raw.scope : payload.scope,
    constraints: typeof raw.constraints === "string" ? raw.constraints : payload.constraints,
    stop_if: typeof raw.stop_if === "string" ? raw.stop_if : payload.stop_if,
    token_budget: typeof raw.token_budget === "number" ? raw.token_budget : (payload.token_budget ?? null),
    paused: Boolean(raw.paused),
    situation: (raw.situation as TeamGoalItem["situation"]) ?? null,
    evaluated: null,
    due_date: typeof raw.due_date === "string" ? raw.due_date : (payload.due_date ?? null),
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : new Date().toISOString(),
  };
}

export async function postGoalComment(
  creds: AwbSessionCredentials,
  goalId: string,
  content: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamGoalComment> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/goals/${encodeURIComponent(goalId)}/comments`,
      { content },
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `gc-${Date.now()}`),
    author_name: String(raw.author_name ?? creds.displayName),
    content: String(raw.content ?? content),
    created_at: String(raw.created_at ?? "刚刚"),
  };
}
