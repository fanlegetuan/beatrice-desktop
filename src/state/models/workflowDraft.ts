/**
 * [INPUT]:  A workflow of a Team space, one to copy, or a template.
 * [OUTPUT]: What the editor changes, and the steps the server is sent for it.
 * [POS]:    `src/features/team/`. Upstream: `workflows/model.ts`, `workflows/WorkflowEditor.tsx`.
 */
import type { TeamStatusEntry, TeamWorkflowItem } from "../../transport/types";
import type { WorkflowTemplateDef } from "./spaceSettingsModel";

export interface StepHandler {
  type: "none" | "employee" | "member" | "squad" | "project_lead";
  id?: string;
}

export interface Handoff {
  handler: StepHandler;
  instructions: string;
  next_status_key?: string;
  back_status_key?: string;
}

/** A step of the board. One with `new_name` gets its status when the workflow is saved. */
export type Column = { id: string; status_key: string } | { id: string; new_name: string; category?: "unstarted" | "started" };

export interface WorkflowDraft {
  name: string;
  description: string;
  backlog: boolean;
  blocked: boolean;
  middle: Column[];
  handoffs: Record<string, Handoff>;
}

export const NO_HANDOFF: Handoff = { handler: { type: "none" }, instructions: "" };
const FIXED: ReadonlySet<string> = new Set(["backlog", "todo", "blocked", "done", "cancelled"]);
export const isFixedStep = (key: string): boolean => FIXED.has(key);
/** Entering these never hands a task on. */
export const NEVER_HANDS_OFF: ReadonlySet<string> = new Set(["backlog", "done", "cancelled"]);

export const isAgentHandler = (type: StepHandler["type"] | undefined): boolean => type === "employee" || type === "squad";
export const missingHandlerId = (handler: StepHandler): boolean => !handler.id && handler.type !== "none" && handler.type !== "project_lead";

const hasHandoff = (handoff: Handoff): boolean => handoff.handler.type !== "none" || Boolean(handoff.next_status_key) || Boolean(handoff.back_status_key);
const known = (key: string): Column => ({ id: key, status_key: key });

export function emptyDraft(): WorkflowDraft {
  return { name: "", description: "", backlog: true, blocked: true, middle: [known("in_progress"), known("in_review")], handoffs: {} };
}

export function draftOf(workflow: Pick<TeamWorkflowItem, "name" | "description" | "steps">): WorkflowDraft {
  const keys = workflow.steps.map((step) => step.status_key);
  const handoffs: Record<string, Handoff> = {};
  for (const step of workflow.steps) {
    const handoff: Handoff = {
      handler: step.handler ?? { type: (step.handler_type ?? "none") as StepHandler["type"] },
      instructions: step.instructions ?? "",
      next_status_key: step.next_status_key,
      back_status_key: step.back_status_key,
    };
    if (hasHandoff(handoff)) handoffs[step.status_key] = handoff;
  }
  return {
    name: workflow.name,
    description: workflow.description ?? "",
    backlog: keys.includes("backlog"),
    blocked: keys.includes("blocked"),
    middle: keys.filter((key) => !isFixedStep(key)).map(known),
    handoffs,
  };
}

/** `nameOf` gives the name of a status the template brings along; one of that name in the space is used instead. */
export function draftOfTemplate(
  template: WorkflowTemplateDef,
  text: { name: string; description: string; nameOf: (id: string) => string },
  statuses: readonly TeamStatusEntry[],
): WorkflowDraft {
  return {
    ...emptyDraft(),
    name: text.name,
    description: text.description,
    middle: template.columns.map((column) => {
      if ("status" in column) return known(column.status);
      const name = text.nameOf(column.name);
      const existing = statuses.find((status) => status.key && status.name.toLowerCase() === name.toLowerCase());
      return existing ? known(existing.key!) : { id: `new:${name}`, new_name: name, category: column.category };
    }),
  };
}

/** The steps in the order of the board, without those that are switched off. */
export function columnsOf(draft: WorkflowDraft): Column[] {
  return [
    ...(draft.backlog ? [known("backlog")] : []),
    known("todo"),
    ...draft.middle,
    ...(draft.blocked ? [known("blocked")] : []),
    known("done"),
    known("cancelled"),
  ];
}

export const keysOf = (columns: readonly Column[]): string[] => columns.flatMap((column) => ("status_key" in column ? [column.status_key] : []));

/** Where a task goes when nothing is set: the next step that is not "blocked". */
export function stepAfter(columns: readonly Column[], id: string): Column | undefined {
  return columns.slice(columns.findIndex((column) => column.id === id) + 1).find((column) => !("status_key" in column) || column.status_key !== "blocked");
}

export function stepsBody(draft: WorkflowDraft): Array<Record<string, unknown>> {
  const columns = columnsOf(draft);
  const listed = new Set(keysOf(columns));
  return columns.map((column) => {
    const raw = draft.handoffs[column.id] ?? NO_HANDOFF;
    // Only digital employees and squads read instructions and move the task on.
    const handoff: Handoff = isAgentHandler(raw.handler.type) ? raw : { handler: raw.handler, instructions: "" };
    const extra = {
      ...(handoff.handler.type !== "none" ? { handler: handoff.handler, instructions: handoff.instructions } : {}),
      ...(handoff.next_status_key && listed.has(handoff.next_status_key) ? { next_status_key: handoff.next_status_key } : {}),
      ...(handoff.back_status_key && listed.has(handoff.back_status_key) ? { back_status_key: handoff.back_status_key } : {}),
    };
    return "status_key" in column
      ? { status_key: column.status_key, ...extra }
      : { new_status: { name: column.new_name, ...(column.category ? { category: column.category } : {}) }, ...extra };
  });
}

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

// ---------------------------------------------------------------------------
// The workflow of a project
// ---------------------------------------------------------------------------

type Steps = Pick<TeamWorkflowItem, "steps">;
type Lead = { lead_type?: "member" | "employee" | null; lead_id?: string | null };

/** The one a project chose while it exists, else the default one. */
export function projectWorkflow(workflows: readonly TeamWorkflowItem[], project: { workflow_id?: string | null } | null | undefined): TeamWorkflowItem | null {
  return workflows.find((workflow) => workflow.id === project?.workflow_id) ?? workflows.find((workflow) => workflow.is_default) ?? null;
}

export function handoffAt(workflow: Steps, statusKey: string): Handoff | null {
  const step = workflow.steps.find((other) => other.status_key === statusKey);
  if (!step) return null;
  return {
    handler: step.handler ?? { type: (step.handler_type ?? "none") as StepHandler["type"] },
    instructions: step.instructions ?? "",
    ...(step.next_status_key ? { next_status_key: step.next_status_key } : {}),
    ...(step.back_status_key ? { back_status_key: step.back_status_key } : {}),
  };
}

/** What is stored: only digital employees and squads read instructions and move the task on. */
export const storedHandoff = (handoff: Handoff): Handoff => (isAgentHandler(handoff.handler.type) ? handoff : { handler: handoff.handler, instructions: "" });

export function sameHandoff(one: Handoff, other: Handoff): boolean {
  const flat = (handoff: Handoff) => {
    const { handler, instructions, next_status_key, back_status_key } = storedHandoff(handoff);
    return JSON.stringify([handler.type, handler.id ?? "", instructions, next_status_key ?? "", back_status_key ?? ""]);
  };
  return flat(one) === flat(other);
}

/** Who gets the task; nobody when it is the project's lead and there is none. */
export function handlerActor(handler: StepHandler, lead: Lead): { type: "member" | "employee" | "squad"; id: string } | null {
  if (handler.type === "project_lead") return lead.lead_type && lead.lead_id ? { type: lead.lead_type, id: lead.lead_id } : null;
  return handler.type !== "none" && handler.id ? { type: handler.type, id: handler.id } : null;
}

export const handoffCount = (workflow: Steps): number => workflow.steps.filter((step) => (step.handler?.type ?? step.handler_type ?? "none") !== "none").length;
