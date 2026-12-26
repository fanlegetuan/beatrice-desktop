/**
 * [INPUT]:  A workflow of the open Team space and a project that uses it.
 * [OUTPUT]: Saving who gets a task that enters one step, for all projects or as a copy for one; and giving a project
 *           another workflow, with where tasks go whose status it does not have.
 * [POS]:    `src/state/`. Upstream: `workflows/ColumnHandoff.tsx`, `workflows/ProjectWorkflowRow.tsx`.
 */
import { storedHandoff, type Handoff } from "./models/workflowDraft";
import type { MappingPlan } from "../features/team/WorkflowParts";
import { parseWorkflowResponse } from "../transport/team/spacesApi";
import { assignProjectWorkflow } from "../transport/teamP2/employeesProjectsApi";
import { saveWorkflowColumnHandoff } from "../transport/teamP2/orgSpaceApi";
import type { TeamProjectDetail, TeamWorkflowItem } from "../transport/types";
import { connectionMode, credentials, refreshCurrentCredentials } from "./app/coreSignals";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { spaceWorkflows } from "./teamSpaceSettingsStore";
import { spaceProjects } from "./teamStore";

const usesOf = (workflow: TeamWorkflowItem) => workflow.project_ids ?? [];

function putProject(projectId: string, workflowId: string | null): void {
  spaceProjects.set(spaceProjects().map((project) => (project.id === projectId ? { ...project, workflow_id: workflowId } : project)));
  spaceWorkflows.set(
    spaceWorkflows().map((workflow) => {
      const others = usesOf(workflow).filter((id) => id !== projectId);
      return { ...workflow, project_ids: (workflowId ? workflow.id === workflowId : workflow.is_default) ? [...others, projectId] : others };
    }),
  );
}

/** With `copyFor`, the workflow stays as it is and that project gets a copy with the change. Returns the one changed. */
export async function saveStepHandoff(workflow: TeamWorkflowItem, statusKey: string, handoff: Handoff, copyFor?: TeamProjectDetail): Promise<TeamWorkflowItem> {
  const stored = storedHandoff(handoff);
  const creds = credentials();
  let changed: TeamWorkflowItem;
  if (connectionMode() === "real" && creds) {
    const account = captureAccountOwnership(creds);
    const raw = await saveWorkflowColumnHandoff(creds, workflow.id, statusKey, { ...stored, ...(copyFor ? { copy_for_project_id: copyFor.id } : {}) }, refreshCurrentCredentials);
    changed = parseWorkflowResponse(raw, workflow.space_id, workflow.name, workflow.description);
    if (!isAccountOwnershipCurrent(account)) return changed;
  } else {
    changed = {
      ...workflow,
      ...(copyFor ? { id: `wf-copy-${copyFor.id}`, name: `${workflow.name} (${copyFor.name})`, is_default: false, project_ids: [] } : {}),
      steps: workflow.steps.map((step) => (step.status_key === statusKey ? { status_key: statusKey, ...stored } : step)),
    };
  }
  if (copyFor) {
    spaceWorkflows.set([...spaceWorkflows().filter((other) => other.id !== changed.id), changed]);
    putProject(copyFor.id, changed.id);
  } else {
    spaceWorkflows.set(spaceWorkflows().map((other) => (other.id === workflow.id ? { ...other, ...changed, project_ids: other.project_ids, is_default: other.is_default } : other)));
  }
  return changed;
}

/** What changing the workflow would do to the project's tasks; nothing is changed yet. `null` is the default workflow. */
export async function planProjectWorkflow(projectId: string, workflowId: string | null): Promise<MappingPlan> {
  const creds = credentials();
  const none: MappingPlan = { required: [], unchanged: [] };
  if (connectionMode() !== "real" || !creds) return none;
  const { plan } = await assignProjectWorkflow(creds, projectId, { workflow_id: workflowId, dry_run: true }, refreshCurrentCredentials);
  return { ...none, ...(plan as Partial<MappingPlan> | undefined) };
}

/** Returns how many tasks got another status. */
export async function switchProjectWorkflow(projectId: string, workflowId: string | null, mapping?: Record<string, string>): Promise<number> {
  const creds = credentials();
  let moved = 0;
  if (connectionMode() === "real" && creds) {
    const account = captureAccountOwnership(creds);
    const answer = await assignProjectWorkflow(creds, projectId, { workflow_id: workflowId, ...(mapping ? { status_mapping: mapping } : {}) }, refreshCurrentCredentials);
    if (!isAccountOwnershipCurrent(account)) return 0;
    moved = answer.updated_issues ?? 0;
  }
  putProject(projectId, workflowId);
  return moved;
}
