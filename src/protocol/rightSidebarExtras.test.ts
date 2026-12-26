import { expect, open, test } from "nsh/test";
import { workflowAgentVisualState } from "../components/chat/chatCardsModel";
import {
  compareProcessEntries,
  createDemoProcessMonitorSample,
  formatProcessCpu,
  formatProcessMemory,
  isResourceUsageLocalSession,
  partitionProcessEntries,
  processKindColorKey,
  processKindIconName,
  RESOURCE_USAGE_FOOTER_HEIGHT,
  RESOURCE_USAGE_HEADER_HEIGHT,
  RESOURCE_USAGE_NARROW_BREAKPOINT,
  RESOURCE_USAGE_ROW_MIN_HEIGHT,
  RESOURCE_USAGE_SECTION_HEIGHT,
  resolveProcessEntryDetails,
  resolveProcessEntryName,
  toggleResourceSort,
  type ProcessUsageEntry,
} from "../features/right-sidebar/resource-usage/resourceUsageModel";
import {
  buildWorkflowTreeModel,
  isTerminalWorkflowFileStatus,
  isWorkflowAgentRowSpinning,
  workflowAgentRowIconName,
} from "../features/right-sidebar/tasks/workflowProgressModel";
import {
  buildTerminalTabContextMenuSpec,
  formatTerminalExitedBadge,
} from "../features/right-sidebar/TerminalTab";
import {
  canOpenBrowserUrlExternally,
  isValidBrowserLink,
  normalizeBrowserOmniboxUrl,
} from "../features/right-sidebar/WebViewTab";

test("resourceUsageModel: formatting, sorting with PID tie-breaker, partitioning, and remote fail-closed gating", () => {
  // Exact upstream resource-usage.css constants
  expect(RESOURCE_USAGE_NARROW_BREAKPOINT).toBe(360);
  expect(RESOURCE_USAGE_HEADER_HEIGHT).toBe(32);
  expect(RESOURCE_USAGE_FOOTER_HEIGHT).toBe(44);
  expect(RESOURCE_USAGE_ROW_MIN_HEIGHT).toBe(42);
  expect(RESOURCE_USAGE_SECTION_HEIGHT).toBe(28);

  // Formatting rules (ResourceUsageBody.tsx:59-66)
  expect(formatProcessCpu(0)).toBe("0.0%");
  expect(formatProcessCpu(4.26)).toBe("4.3%");
  expect(formatProcessCpu(9.94)).toBe("9.9%");
  expect(formatProcessCpu(10)).toBe("10%");
  expect(formatProcessCpu(27.6)).toBe("28%");
  expect(formatProcessCpu(-5)).toBe("0.0%");

  expect(formatProcessMemory(512 * 1024)).toBe("512 MB");
  expect(formatProcessMemory(1024 * 1024)).toBe("1.0 GB");
  expect(formatProcessMemory(1536 * 1024)).toBe("1.5 GB");

  // Remote fail-closed gating (Real mode or ssh:// always false; Demo local true)
  expect(isResourceUsageLocalSession({ mode: "real", workdir: "awb://default" })).toBe(false);
  expect(isResourceUsageLocalSession({ mode: "real", workdir: "ssh://dev/home" })).toBe(false);
  expect(isResourceUsageLocalSession({ mode: "demo", workdir: "ssh://dev/home" })).toBe(false);
  expect(isResourceUsageLocalSession({ mode: "demo", workdir: "awb://default" })).toBe(true);
  expect(isResourceUsageLocalSession({ mode: "demo", workdir: undefined })).toBe(true);

  // Toggle sort direction defaults: name -> asc, cpu/memory/pid -> desc (ResourceUsageBody.tsx:281-289)
  const s1 = toggleResourceSort({ key: "cpu", direction: "desc" }, "cpu");
  expect(s1).toEqual({ key: "cpu", direction: "asc" });
  const s2 = toggleResourceSort(s1, "name");
  expect(s2).toEqual({ key: "name", direction: "asc" });
  const s3 = toggleResourceSort(s2, "memory");
  expect(s3).toEqual({ key: "memory", direction: "desc" });
  const s4 = toggleResourceSort(s3, "pid");
  expect(s4).toEqual({ key: "pid", direction: "desc" });

  // PID tie-breaker when primary sort key matches
  const a: ProcessUsageEntry = {
    pid: 200,
    kind: "agent-claude",
    label: "Claude",
    cpuPercent: 5,
    memoryKb: 100 * 1024,
    processCount: 1,
    terminable: true,
    agentRole: "task-host",
  };
  const b: ProcessUsageEntry = {
    pid: 100,
    kind: "agent-codex",
    label: "Codex",
    cpuPercent: 5,
    memoryKb: 100 * 1024,
    processCount: 3,
    terminable: true,
    agentRole: "control-plane-service",
  };
  expect(compareProcessEntries(a, b, "cpu", "asc")).toBeGreaterThan(0);
  expect(compareProcessEntries(a, b, "cpu", "desc")).toBeLessThan(0);
  expect(processKindColorKey(a)).toBe("process-agent-task-icon");
  expect(processKindColorKey(b)).toBe("process-agent-service-icon");
  expect(processKindIconName("renderer")).toBe("panels-top-left");
  expect(processKindIconName("utility")).toBe("cog");
  expect(resolveProcessEntryName(a)).toBe("Claude Code");
  expect(resolveProcessEntryDetails(b)).toContain("3");

  // Demo sample partitions cleanly into Agents vs App and contains zero Pi entries
  const sample = createDemoProcessMonitorSample();
  expect(sample.entries.some((e) => (e.kind as string).includes("pi"))).toBe(false);
  const parts = partitionProcessEntries(sample.entries, { key: "cpu", direction: "desc" });
  expect(parts.agents.length).toBeGreaterThan(0);
  expect(parts.app.length).toBeGreaterThan(0);
  expect(parts.agents[0].cpuPercent).toBeGreaterThanOrEqual(parts.agents[parts.agents.length - 1].cpuPercent);
});

test("workflowProgressModel: dual-source merge, terminal state correction, and spinner rules", () => {
  expect(isTerminalWorkflowFileStatus("completed")).toBe(true);
  expect(isTerminalWorkflowFileStatus("failed")).toBe(true);
  expect(isTerminalWorkflowFileStatus("stopped")).toBe(true);
  expect(isTerminalWorkflowFileStatus("running")).toBe(false);

  expect(isWorkflowAgentRowSpinning("running")).toBe(true);
  expect(isWorkflowAgentRowSpinning("progress")).toBe(true);
  expect(isWorkflowAgentRowSpinning("start")).toBe(false);
  expect(workflowAgentRowIconName("start")).toBe("circle-dashed");
  expect(workflowAgentRowIconName("done")).toBe("check-circle-2");
  expect(workflowAgentRowIconName("error")).toBe("circle-alert");

  // Dual-source merge: entries timeline adopts file terminal state ("done") over stale "running",
  // falls back to label+phaseTitle when agentId is missing, and defaults missing state to "queued"
  const tree = buildWorkflowTreeModel({
    taskStatus: "completed",
    entries: [
      { type: "workflow_phase", title: "Build", index: 0 },
      { type: "workflow_agent", agentId: "step-a", label: "step-a", phaseTitle: "Build", phaseIndex: 0, state: "running" },
      { type: "workflow_phase", title: "Test", index: 1 },
      { type: "workflow_agent", label: "step-b", phaseIndex: 1, state: "in_progress" },
      { type: "workflow_agent", agentId: "step-c", label: "step-c", phaseIndex: 1 },
    ],
    fileProgress: {
      status: "completed",
      phases: [{ title: "Build", index: 0, detail: "Compiled" }, { title: "Test", index: 1 }],
      agents: [
        { agentId: "step-a", label: "step-a", phaseIndex: 0, state: "done", durationMs: 1200 },
        { label: "step-b", phaseIndex: 1, state: "done", model: "claude-sonnet-4-6" },
      ],
    },
  });

  expect(tree).not.toBeNull();
  expect(tree!.aggregate.agentCount).toBe(3);
  expect(tree!.groups.map((g) => g.title)).toEqual(["Build", "Test"]);
  expect(tree!.groups[0].detail).toBe("Compiled");
  // Stale stream "running" adopted file's "done" instead of being mis-flagged red "error"
  expect(tree!.groups[0].agents[0].state).toBe("done");
  expect(tree!.groups[0].agents[0].durationMs).toBe(1200);
  // Label+phase fallback matched step-b without agentId
  expect(tree!.groups[1].agents[0].state).toBe("done");
  expect(tree!.groups[1].agents[0].model).toBe("claude-sonnet-4-6");
  // Missing state defaulted to "queued", then terminal-corrected to "error"
  expect(tree!.groups[1].agents[1].state).toBe("error");

  // Running workflow: missing entry.state stays "queued" (not spinning), in_progress maps to running strip color
  const liveTree = buildWorkflowTreeModel({
    taskStatus: "running",
    entries: [
      { type: "workflow_agent", agentId: "pending-1", label: "pending-1" },
      { type: "workflow_agent", agentId: "active-1", label: "active-1", state: "in_progress" },
    ],
  });
  expect(liveTree!.groups[0].agents[0].state).toBe("queued");
  expect(workflowAgentVisualState("in_progress")).toBe("running");

  // File-only fallback preserves file.phases order & resolves agent.phaseIndex
  const fileOnlyTree = buildWorkflowTreeModel({
    taskStatus: "running",
    fileProgress: {
      status: "stopped",
      phases: [{ title: "Prep", index: 0 }, { title: "Deploy", index: 1 }],
      agents: [
        { agentId: "step-d", label: "step-d", phaseIndex: 1, state: "queued" },
        { agentId: "step-p", label: "step-p", phaseIndex: 0, state: "done" },
      ],
    },
  });
  expect(fileOnlyTree?.groups.map((g) => g.title)).toEqual(["Prep", "Deploy"]);
  expect(fileOnlyTree?.groups[0].agents[0].state).toBe("done");
  expect(fileOnlyTree?.groups[1].agents[0].state).toBe("error");
});

test("BrowserChrome omnibox normalizer & WorkspaceTerminalTabs context-menu / exited-badge helpers", () => {
  expect(normalizeBrowserOmniboxUrl("https://example.com")).toBe("https://example.com");
  expect(normalizeBrowserOmniboxUrl("http://localhost:3000")).toBe("http://localhost:3000");
  expect(normalizeBrowserOmniboxUrl("localhost:3000/app")).toBe("https://localhost:3000/app");
  expect(normalizeBrowserOmniboxUrl("1.1.1.1")).toBe("https://1.1.1.1");
  expect(normalizeBrowserOmniboxUrl("a.com?q=1")).toBe("https://a.com?q=1");
  expect(normalizeBrowserOmniboxUrl("http:foo")).toBe("https://www.google.com/search?q=http%3Afoo");
  expect(normalizeBrowserOmniboxUrl("docs.beatrice.dev")).toBe("https://docs.beatrice.dev");
  expect(normalizeBrowserOmniboxUrl("example", { ctrlEnter: true })).toBe("https://www.example.com");
  expect(normalizeBrowserOmniboxUrl("beatrice nsh")).toBe("https://www.google.com/search?q=beatrice%20nsh");
  expect(normalizeBrowserOmniboxUrl("   ")).toBe("about:blank");

  expect(isValidBrowserLink("")).toBe(false);
  expect(isValidBrowserLink("about:blank")).toBe(false);
  expect(isValidBrowserLink("https://example.com")).toBe(true);
  expect(canOpenBrowserUrlExternally("about:blank")).toBe(false);
  expect(canOpenBrowserUrlExternally("data:text/html,<h1>hi</h1>")).toBe(false);
  expect(canOpenBrowserUrlExternally("https://example.com")).toBe(true);

  const bottomMenu = buildTerminalTabContextMenuSpec("bottom", { status: "ready" }, 1);
  expect(bottomMenu).toEqual({
    otherDock: "sidebar",
    moveDockLabelKey: "rightSidebar.terminal.moveToSidebar",
    canRestart: false,
    canClose: false,
  });

  const sidebarExitedMenu = buildTerminalTabContextMenuSpec("sidebar", { status: "exited" }, 2);
  expect(sidebarExitedMenu).toEqual({
    otherDock: "bottom",
    moveDockLabelKey: "rightSidebar.terminal.moveToBottom",
    canRestart: true,
    canClose: true,
  });

  expect(formatTerminalExitedBadge({ status: "ready" })).toBeNull();
  expect(formatTerminalExitedBadge({ status: "exited", exitCode: 137 })).toContain("137");
  expect(formatTerminalExitedBadge({ status: "exited", exitCode: 1, exitReason: "capacity" })).toBeTruthy();
});

test("M4 Batch 3 live UI harness: ResourceUsageBody, WorkflowProgressTree & WorkflowAgentStrip", async () => {
  const app = await open("./fixtures/rightSidebarExtrasHarness.tsx", {
    width: 640,
    height: 760,
    platform: "windows",
  });

  // 1) ResourceUsageBody: verify initial CPU desc order, then PID asc/desc reorder, narrow <360px, empty-agents, and Terminate confirm
  await app.waitFor("id:right-sidebar-resource-usage");
  await app.waitFor("id:rsb-resource-row-41204");
  expect(app.enabled("id:rsb-resource-usage-terminate-btn")).toBe(false);

  // Default CPU desc puts Claude Code (14%, PID 41204) before Codex service (2.3%, PID 41318)
  const initialTexts = app.texts();
  expect(initialTexts.indexOf("41204")).toBeLessThan(initialTexts.indexOf("41318"));

  // Sort by PID desc puts PID 41318 before PID 41204; clicking again flips to asc
  await app.press("id:rsb-resource-sort-pid");
  const pidDescTexts = app.texts();
  expect(pidDescTexts.indexOf("41318")).toBeLessThan(pidDescTexts.indexOf("41204"));
  await app.press("id:rsb-resource-sort-pid");
  const pidAscTexts = app.texts();
  expect(pidAscTexts.indexOf("41204")).toBeLessThan(pidAscTexts.indexOf("41318"));

  // Narrow width (<360px) hides PID sort header and appends inline PID into details line
  await app.press("id:harness-res-narrow");
  await app.waitUntil(() => !app.shows("id:rsb-resource-sort-pid"), { timeout: 2000 });
  expect(app.texts().join("\n")).toContain("PID 41204");
  await app.press("id:harness-res-narrow");
  await app.waitFor("id:rsb-resource-sort-pid");

  // Empty agents state renders guidance message while keeping app processes
  await app.press("id:harness-res-empty-agents");
  await app.waitFor("id:rsb-resource-usage-agents-empty");
  await app.press("id:harness-res-local");
  await app.waitFor("id:rsb-resource-row-41204");

  // Select non-terminable main process (PID 10842) -> Terminate stays disabled
  await app.press("id:rsb-resource-row-10842");
  expect(app.enabled("id:rsb-resource-usage-terminate-btn")).toBe(false);

  // Select terminable Claude Code process -> Terminate enables -> ConfirmDialog removes row
  await app.press("id:rsb-resource-row-41204");
  expect(app.enabled("id:rsb-resource-usage-terminate-btn")).toBe(true);
  await app.press("id:rsb-resource-usage-terminate-btn");
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:confirm-dialog", { state: "gone" });
  expect(app.shows("id:rsb-resource-row-41204")).toBe(false);
  expect(app.texts().join("\n")).toContain("terminated:41204");

  // Loading state (sample = null) & Remote fail-closed state (isLocalSession = false)
  await app.press("id:harness-res-loading");
  await app.waitFor("id:rsb-resource-usage-loading");
  await app.press("id:harness-res-remote");
  await app.waitFor("id:rsb-resource-usage-remote-unavailable");
  expect(app.shows("id:rsb-resource-usage-terminate-btn")).toBe(false);
  await app.press("id:harness-res-local");
  await app.waitFor("id:rsb-resource-row-41204");

  // 2) WorkflowAgentStrip overflow + WorkflowProgressTree phase groups & terminal-corrected row
  await app.press("id:harness-tab-workflow");
  await app.waitFor("id:harness-overflow-strip");
  await app.waitFor("id:workflow-agent-strip-overflow");
  expect(app.texts().join("\n")).toContain("+2");
  await app.waitFor("id:harness-workflow-tree");
  await app.waitFor("id:workflow-progress-tree-meta");
  expect(app.texts().join("\n")).toContain("Phase 1 · Verify");
  expect(app.texts().join("\n")).toContain("Phase 2 · Test");
  expect(app.texts().join("\n")).toContain("schema-audit");
  expect(app.texts().join("\n")).toContain("ui-runner");
});
