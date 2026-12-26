/**
 * Headless test harness for M4 Batch 3 UI components:
 *   - `ResourceUsageBody` (local sortable table, read-only vs terminable selection, Terminate + Confirm, loading, remote fail-closed)
 *   - `WorkflowProgressTree` + `WorkflowAgentStrip` (phase groups, aggregate meta, strip cells + overflow, terminal-corrected error row)
 */
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { ResourceUsageBody } from "../../features/right-sidebar/resource-usage/ResourceUsageBody";
import {
  createDemoProcessMonitorSample,
  type ProcessMonitorSample,
} from "../../features/right-sidebar/resource-usage/resourceUsageModel";
import { WorkflowAgentStrip } from "../../features/right-sidebar/tasks/WorkflowAgentStrip";
import { WorkflowProgressTree } from "../../features/right-sidebar/tasks/WorkflowProgressTree";
import { buildWorkflowTreeModel } from "../../features/right-sidebar/tasks/workflowProgressModel";

const WORKFLOW_MODEL = buildWorkflowTreeModel({
  taskStatus: "stopped",
  entries: [
    {
      type: "workflow_phase",
      title: "Phase 1 · Verify",
      index: 0,
    },
    {
      type: "workflow_agent",
      agentId: "schema-audit",
      label: "schema-audit",
      phaseTitle: "Phase 1 · Verify",
      phaseIndex: 0,
      state: "done",
      model: "claude-sonnet-4-6",
      durationMs: 3_400,
    },
    {
      type: "workflow_phase",
      title: "Phase 2 · Test",
      index: 1,
    },
    {
      type: "workflow_agent",
      agentId: "ui-runner",
      label: "ui-runner",
      phaseTitle: "Phase 2 · Test",
      phaseIndex: 1,
      state: "running",
      attempt: 2,
      resultPreview: "Interrupted while executing e2e suite",
    },
  ],
  usage: {
    totalTokens: 18_400,
    toolUses: 4,
    durationMs: 5_200,
  },
})!;

const STRIP_CELLS = [
  { state: "done", label: "a1" },
  { state: "running", label: "a2" },
  { state: "failed", label: "a3" },
  { state: "queued", label: "a4" },
  { state: "done", label: "a5" },
];

function HarnessRoot() {
  const section = signal<"resource" | "workflow">("resource");
  const isLocal = signal(true);
  const resNarrow = signal(false);
  const sample = signal<ProcessMonitorSample | null>(createDemoProcessMonitorSample());
  const terminatedPids = signal<number[]>([]);

  return (
    <View testID="m4-extras-harness" style={{ width: "100%", height: "100%", padding: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        <Button testID="harness-tab-resource" onPress={() => section.set("resource")}>
          <Text>Resource</Text>
        </Button>
        <Button testID="harness-tab-workflow" onPress={() => section.set("workflow")}>
          <Text>Workflow</Text>
        </Button>
        <Button testID="harness-res-loading" onPress={() => { isLocal.set(true); sample.set(null); }}>
          <Text>Loading</Text>
        </Button>
        <Button testID="harness-res-remote" onPress={() => isLocal.set(false)}>
          <Text>Remote</Text>
        </Button>
        <Button
          testID="harness-res-local"
          onPress={() => {
            isLocal.set(true);
            resNarrow.set(false);
            sample.set(createDemoProcessMonitorSample());
          }}
        >
          <Text>Local</Text>
        </Button>
        <Button testID="harness-res-narrow" onPress={() => resNarrow.set(!resNarrow())}>
          <Text>Narrow</Text>
        </Button>
        <Button
          testID="harness-res-empty-agents"
          onPress={() => {
            isLocal.set(true);
            const cur = createDemoProcessMonitorSample();
            sample.set({
              sampledAt: cur.sampledAt,
              entries: cur.entries.filter((e) => !e.kind.startsWith("agent-")),
            });
          }}
        >
          <Text>EmptyAgents</Text>
        </Button>
        <Text testID="harness-terminated-pids">{`terminated:${terminatedPids().join(",")}`}</Text>
      </View>

      <If when={section() === "resource"}>
        <View style={{ flex: 1, minHeight: 0, width: resNarrow() ? 340 : "100%" }}>
          <ResourceUsageBody
            isLocalSession={isLocal()}
            sample={sample()}
            onTerminate={(entry) => {
              terminatedPids.set([...terminatedPids(), entry.pid]);
              const cur = sample();
              if (cur) {
                sample.set({
                  sampledAt: Date.now(),
                  entries: cur.entries.filter((e) => e.pid !== entry.pid),
                });
              }
            }}
          />
        </View>
      </If>

      <If when={section() === "workflow"}>
        <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
          <WorkflowAgentStrip testID="harness-overflow-strip" cells={STRIP_CELLS} maxVisible={3} />
          <WorkflowProgressTree testID="harness-workflow-tree" model={WORKFLOW_MODEL} />
        </View>
      </If>

      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

mount(() => <HarnessRoot />);
