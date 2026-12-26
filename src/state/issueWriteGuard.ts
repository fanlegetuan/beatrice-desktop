/**
 * [INPUT]:  Issue subject + pending `IssuePatchInput`, space statuses / workflows / projects, and the
 *           mounted `IssueWritePromptHost`.
 * [OUTPUT]: `guardIssueWrite` / `guardBatchAssign` — questions asked before an issue write
 *           (workflow handoff, "who is it waiting on", "start a run?") and the wire flags they add;
 *           `pickIssue` — which other issue of the space the user means; `askUnblock` — whom a blocked one waits for;
 *           `announceIssueDispatch` — tells the user when a saved write did not start a run.
 * [POS]:    Single gate for every issue write that can start or stop a digital employee (`src/state/`).
 *           Upstream: `issues/runConfirm.ts`, `issues/unblock.ts`, `workflows/WorkflowHandoffConfirm.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";
import { showToast } from "../utils/toast";
import { tr, trVars } from "../i18n";
import { resolveActorName } from "../team/spaceCatalog";
import {
  parseTriggerOutcomes,
  statusNameToWireKey,
  type IssuePatchInput,
} from "../transport/team/issuesApi";
import type { TeamIssueDetail, TeamIssueSummary } from "../transport/types";
import { spaceStatuses, spaceWorkflows } from "./teamSpaceSettingsStore";
import { spaceProjects } from "./teamStore";

export type IssueWriteSubject = Pick<
  TeamIssueDetail,
  "id" | "space_id" | "identifier" | "status_key" | "status_name" | "project_id" | "assignee_type" | "assignee_id"
> & { revision?: number; unblock?: TeamIssueDetail["unblock"] };

export type UnblockValue =
  | { owner_type: "member" | "employee"; owner_id: string; ask: string }
  | { issue_ids: string[] };

export type RunChoice = "start" | "suppress" | null;
export type RunConfirmMode = "assign" | "promote";

export type IssueWritePrompt =
  | { kind: "run"; mode: RunConfirmMode; agentName: string; count: number; resolve: (choice: RunChoice) => void }
  | {
      kind: "handoff";
      issue: IssueWriteSubject;
      toStatus: string;
      resolve: (choice: { stopPreviousRuns: boolean } | null) => void;
    }
  | {
      kind: "unblock";
      issue: IssueWriteSubject;
      /** `unblock: null` marks the issue blocked without saying on whom; `null` cancels the write. */
      resolve: (choice: { unblock: UnblockValue | null } | null) => void;
    }
  | ({ kind: "pick"; resolve: (issue: TeamIssueSummary | null) => void } & IssuePick);

export interface IssuePick {
  title: string;
  excludeIds: readonly string[];
  /** Only those that are not done. */
  unfinished?: boolean;
}

export const issueWritePrompt = signal<IssueWritePrompt | null>(null);

let promptHosts = 0;

/** Without a mounted host nobody can answer, so writes go straight through (upstream does the same). */
export function mountIssueWritePromptHost(): () => void {
  promptHosts += 1;
  return () => {
    promptHosts = Math.max(0, promptHosts - 1);
    if (promptHosts === 0) dismissIssueWritePrompt();
  };
}

export function dismissIssueWritePrompt(): void {
  const open = issueWritePrompt();
  if (!open) return;
  issueWritePrompt.set(null);
  open.resolve(null);
}

function ask<T>(build: (resolve: (value: T | null) => void) => IssueWritePrompt): Promise<T | null> {
  dismissIssueWritePrompt();
  return new Promise<T | null>((resolve) => {
    const prompt = build((value) => {
      if (issueWritePrompt() === prompt) issueWritePrompt.set(null);
      resolve(value);
    });
    issueWritePrompt.set(prompt);
  });
}

/** Whom or what a blocked issue waits for; `null` if the user backed out. */
export const askUnblock = (issue: IssueWriteSubject): Promise<{ unblock: UnblockValue | null } | null> => ask((resolve) => ({ kind: "unblock", issue, resolve }));
export const pickIssue = (pick: IssuePick): Promise<TeamIssueSummary | null> => ask((resolve) => ({ kind: "pick", ...pick, resolve }));

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const isAgentType = (type: string | null | undefined): type is "employee" | "squad" =>
  type === "employee" || type === "squad";

function isTerminalStatus(key: string): boolean {
  const category = spaceStatuses().find((s) => s.key === key)?.category;
  if (category) return category === "done" || category === "closed";
  return key === "done" || key === "cancelled";
}

export interface RunShape {
  status: string;
  assignee_type: string | null;
  assignee_id: string | null;
  waitsOnDependencies?: boolean;
}

/** Assigning outside the backlog, or moving an assigned issue out of it, can start a run. */
export function needsRunConfirm(prev: RunShape, next: RunShape): RunConfirmMode | null {
  if (!isAgentType(next.assignee_type) || !next.assignee_id || next.waitsOnDependencies) return null;
  const assigneeChanged = prev.assignee_type !== next.assignee_type || prev.assignee_id !== next.assignee_id;
  if (assigneeChanged) return next.status !== "backlog" ? "assign" : null;
  if (prev.status !== "backlog" || next.status === "backlog") return null;
  return isTerminalStatus(next.status) ? null : "promote";
}

/** Who a project's workflow hands an issue to on entering `statusKey`; `null` when it does not hand off. */
export function workflowHandlerFor(
  projectId: string | null | undefined,
  statusKey: string,
): { type: "member" | "employee" | "squad"; id: string } | null {
  const project = projectId ? spaceProjects().find((p) => p.id === projectId) : undefined;
  if (!project) return null;
  const workflows = spaceWorkflows();
  const workflow = workflows.find((w) => w.id === project.workflow_id) ?? workflows.find((w) => w.is_default);
  const handler = workflow?.steps.find((s) => s.status_key === statusKey)?.handler;
  if (!handler) return null;
  if (handler.type === "project_lead") {
    return project.lead_type && project.lead_id ? { type: project.lead_type, id: project.lead_id } : null;
  }
  return handler.type !== "none" && handler.id ? { type: handler.type, id: handler.id } : null;
}

/** Both parts are needed before the other side is told; one alone counts as nothing. */
export function ownerUnblockValue(type: string, id: string, ask: string): UnblockValue | null {
  const text = ask.trim();
  return (type === "member" || type === "employee") && id && text
    ? { owner_type: type, owner_id: id, ask: text }
    : null;
}

function agentNameOf(spaceId: string, type: string | null, id: string | null): string {
  return isAgentType(type) ? resolveActorName(spaceId, type, id) : "";
}

const waitsOnIssues = (unblock: unknown): boolean => {
  const value = unblock as { issue_ids?: unknown[]; issues?: unknown[] } | null | undefined;
  return Boolean(value?.issue_ids?.length || value?.issues?.length);
};

/**
 * Asks whatever the write needs and returns the patch to send, or `null` when the user backed out.
 * A confirmed handoff is not asked about again: the workflow decides the assignee.
 */
export async function guardIssueWrite<P extends IssuePatchInput>(
  issue: IssueWriteSubject,
  patch: P,
  opts: { askWhoBlocks?: boolean } = {},
): Promise<P | null> {
  if (promptHosts === 0) return patch;
  const statuses = spaceStatuses();
  const current = issue.status_key ?? statusNameToWireKey(issue.status_name, statuses);
  const wanted = patch.status ?? patch.status_name;
  const status = wanted ? statusNameToWireKey(wanted, statuses) : current;
  const out: IssuePatchInput = { ...patch };
  let handedOff = false;

  if (status !== current && workflowHandlerFor(issue.project_id, status)) {
    const choice = await ask<{ stopPreviousRuns: boolean }>((resolve) => ({
      kind: "handoff",
      issue,
      toStatus: status,
      resolve,
    }));
    if (!choice) return null;
    out.stop_previous_assignee_runs = choice.stopPreviousRuns;
    handedOff = true;
  }

  if (opts.askWhoBlocks && status === "blocked" && current !== "blocked" && patch.unblock === undefined) {
    const answer = await ask<{ unblock: UnblockValue | null }>((resolve) => ({ kind: "unblock", issue, resolve }));
    if (!answer) return null;
    if (answer.unblock) {
      out.unblock = answer.unblock;
      if (issue.revision !== undefined) out.expected_revision = issue.revision;
    }
  }

  if (!handedOff) {
    const prev: RunShape = {
      status: current,
      assignee_type: issue.assignee_type ?? null,
      assignee_id: issue.assignee_id ?? null,
    };
    const next: RunShape = {
      status,
      assignee_type: patch.assignee_type !== undefined ? patch.assignee_type : prev.assignee_type,
      assignee_id: patch.assignee_id !== undefined ? patch.assignee_id : prev.assignee_id,
      waitsOnDependencies:
        status === "blocked" && waitsOnIssues(out.unblock !== undefined ? out.unblock : issue.unblock),
    };
    const mode = needsRunConfirm(prev, next);
    if (mode) {
      const choice = await ask<"start" | "suppress">((resolve) => ({
        kind: "run",
        mode,
        agentName: agentNameOf(issue.space_id, next.assignee_type, next.assignee_id),
        count: 1,
        resolve,
      }));
      if (!choice) return null;
      if (choice === "suppress") out.suppress_run = true;
    }
  }
  return out as P;
}

/** Batch assignment to a digital employee / squad: one question for the whole selection. */
export async function guardBatchAssign(
  spaceId: string,
  issues: ReadonlyArray<Pick<IssueWriteSubject, "status_key">>,
  selectedCount: number,
  fields: { assignee_type?: string | null; assignee_id?: string | null },
): Promise<RunChoice> {
  const allParked = issues.length === selectedCount && issues.every((it) => it.status_key === "backlog");
  if (promptHosts === 0 || allParked || !isAgentType(fields.assignee_type) || !fields.assignee_id) return "start";
  const { assignee_type: type, assignee_id: id } = fields;
  return ask<"start" | "suppress">((resolve) => ({
    kind: "run",
    mode: "assign",
    agentName: agentNameOf(spaceId, type, id),
    count: selectedCount,
    resolve,
  }));
}

// ---------------------------------------------------------------------------
// After the write
// ---------------------------------------------------------------------------

export function triggerOutcomeText(status: string, reasonCode: string): string {
  const statusText = tr(`team.comment.outcomeStatus.${status}`, status);
  return reasonCode ? tr(`team.comment.outcomeReason.${reasonCode}`, statusText) : statusText;
}

/** The issue was saved but no new run was started: say why. */
export function announceIssueDispatch(saved: Record<string, unknown> | null, identifier: string): void {
  for (const outcome of parseTriggerOutcomes(saved?.trigger_outcomes)) {
    if (outcome.status === "queued" || outcome.status === "steered") continue;
    showToast({
      title: trVars("team.issues.outcomeSaved", {
        issue: identifier,
        reason: triggerOutcomeText(outcome.status, outcome.reason_code),
      }),
      tone: outcome.status === "blocked" ? "warning" : "info",
    });
  }
}
