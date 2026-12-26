/**
 * [INPUT]:  The `workflow_progress` list Claude Code sends along with a workflow's progress reports.
 * [OUTPUT]: Its phases and agents, bounded: the field has no published shape and grows with the workflow.
 * [POS]:    `src/agent/tasks/`. Upstream: `maker-shared/agentTask.ts` (`normalizeWorkflowProgressEntries`).
 */
import type { WorkflowProgressEntry } from "../../components/chat/chatCardsModel";

const MAX_ENTRIES = 2000;

const TEXT_FIELDS = {
  title: 200,
  label: 200,
  phaseTitle: 200,
  agentId: 200,
  model: 200,
  state: 200,
  lastToolName: 200,
  lastToolSummary: 160,
  resultPreview: 300,
  error: 300,
} as const;

const NUMBER_FIELDS = ["index", "phaseIndex", "attempt", "durationMs"] as const;

/** `undefined` when a report carries none, which means "as before", not "empty". */
export function readWorkflowProgress(raw: unknown): WorkflowProgressEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkflowProgressEntry[] = [];
  for (const item of raw.slice(0, MAX_ENTRIES)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.type !== "workflow_phase" && record.type !== "workflow_agent") continue;
    const entry: Record<string, unknown> = { type: record.type };
    for (const [field, max] of Object.entries(TEXT_FIELDS)) {
      const value = record[field];
      if (typeof value === "string" && value) entry[field] = value.length <= max ? value : `${value.slice(0, max - 1)}…`;
    }
    for (const field of NUMBER_FIELDS) {
      const value = record[field];
      if (typeof value === "number" && Number.isFinite(value)) entry[field] = value;
    }
    out.push(entry as unknown as WorkflowProgressEntry);
  }
  return out.length > 0 ? out : undefined;
}
