import { expect, test } from "nsh/test";
import { handlerActor, handoffAt, handoffCount, projectWorkflow, sameHandoff } from "../features/team/workflowDraft";
import { connectionMode, credentials } from "../state/app/coreSignals";
import { planProjectWorkflow, saveStepHandoff, switchProjectWorkflow } from "../state/projectWorkflowStore";
import { spaceWorkflows } from "../state/teamSpaceSettingsStore";
import { spaceProjects } from "../state/teamStore";
import type { AwbSessionCredentials, TeamProjectDetail, TeamWorkflowItem } from "../transport/types";

const step = (status_key: string, rest: Partial<TeamWorkflowItem["steps"][number]> = {}) => ({ status_key, handler: { type: "none" as const }, instructions: "", ...rest });
const flow = (id: string, project_ids: string[], is_default = false): TeamWorkflowItem => ({
  id,
  space_id: "s",
  name: id,
  description: "",
  is_default,
  project_ids,
  steps: [step("todo"), step("in_progress", { handler: { type: "employee", id: "e1" }, instructions: "做", next_status_key: "in_review" }), step("in_review", { handler: { type: "project_lead" } }), step("done")],
});
const project = (id: string, workflow_id: string | null): TeamProjectDetail =>
  ({ id, name: id, status: "planned", lead_name: "甲", lead_type: "member", lead_id: "u1", workflow_id, open_issues: 0, summary: "" }) as TeamProjectDetail;
const creds = { userId: "u", controlPlaneUrl: "https://cp.example", nodeAccessToken: "t", nodeUrl: "https://n.example" } as AwbSessionCredentials;

test("a project uses the workflow it chose, else the default one, and its lead by name", () => {
  const all = [flow("default", [], true), flow("dev", ["p1"])];
  expect(projectWorkflow(all, project("p1", "dev"))?.id).toBe("dev");
  expect(projectWorkflow(all, project("p1", "gone"))?.id).toBe("default");
  expect(handlerActor({ type: "project_lead" }, project("p1", "dev"))).toEqual({ type: "member", id: "u1" });
  expect(handlerActor({ type: "project_lead" }, { lead_type: null, lead_id: null })).toBe(null);
  expect(handoffCount(all[1]!)).toBe(2);
  const saved = handoffAt(all[1]!, "in_review")!;
  // Members read no instructions, so these change nothing.
  expect(sameHandoff(saved, { ...saved, instructions: "x" })).toBe(true);
  expect(sameHandoff(saved, { handler: { type: "none" }, instructions: "" })).toBe(false);
});

test("a handoff is saved for all projects, or as a copy for one of them", async () => {
  const real = globalThis.fetch;
  const before = { mode: connectionMode(), creds: credentials() };
  const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    seen.push({ url: String(url), body });
    if (String(url).endsWith("/workflow")) {
      return new Response(JSON.stringify(body.dry_run ? { plan: { required: [{ status_key: "qa", issue_count: 2, suggested_status_key: "todo" }], unchanged: [], total_issues: 3 } } : { updated_issues: 2 }), { status: 200 });
    }
    const id = body.copy_for_project_id ? "copy" : "dev";
    return new Response(JSON.stringify({ ...flow(id, []), steps: [step("todo", { handler: { type: "member", id: "u2" } }), step("done")] }), { status: 200 });
  }) as typeof fetch;
  connectionMode.set("real");
  credentials.set(creds);
  spaceWorkflows.set([flow("default", [], true), flow("dev", ["p1", "p2"])]);
  spaceProjects.set([project("p1", "dev"), project("p2", "dev")]);
  try {
    const dev = spaceWorkflows()[1]!;
    await saveStepHandoff(dev, "todo", { handler: { type: "member", id: "u2" }, instructions: "不会发送", next_status_key: "done" });
    expect(seen[0]!.url).toContain("/team/v1/workflows/dev/handoffs/todo");
    expect(seen[0]!.body).toEqual({ handler: { type: "member", id: "u2" }, instructions: "" });
    expect(spaceWorkflows()[1]!.project_ids).toEqual(["p1", "p2"]);
    expect(spaceWorkflows()[1]!.steps.length).toBe(2);

    await saveStepHandoff(dev, "todo", { handler: { type: "none" }, instructions: "" }, spaceProjects()[0]!);
    expect(seen[1]!.body.copy_for_project_id).toBe("p1");
    expect(spaceProjects().map((item) => item.workflow_id)).toEqual(["copy", "dev"]);
    expect(spaceWorkflows().map((item) => item.project_ids)).toEqual([[], ["p2"], ["p1"]]);

    expect((await planProjectWorkflow("p2", null)).required.length).toBe(1);
    expect(spaceProjects()[1]!.workflow_id).toBe("dev");
    expect(await switchProjectWorkflow("p2", null, { qa: "todo" })).toBe(2);
    expect(seen.at(-1)!.body).toEqual({ workflow_id: null, status_mapping: { qa: "todo" } });
    expect(spaceProjects()[1]!.workflow_id).toBe(null);
  } finally {
    globalThis.fetch = real;
    connectionMode.set(before.mode);
    credentials.set(before.creds);
    spaceWorkflows.set([]);
    spaceProjects.set([]);
  }
});
