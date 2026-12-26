/**
 * [INPUT]:  A conversation's messages: tool calls with their results, and the task reports stored beside them.
 * [OUTPUT]: The subagents, workflows and background commands it started, each once, with a settled status.
 * [POS]:    `src/agent/tasks/`. Upstream: `background-tasks/listSessionTasks.ts`, `maker-shared/agentTask.ts`
 *           and the activity part of `main/localDb/subagentRuns.ts`.
 */
import type {
  AgentTaskActivity,
  AgentTaskCardData,
  AgentTaskCardStatus,
} from "../../components/chat/chatCardsModel";
import type { AgentEngine, SoloMessage, SoloToolCall } from "../../transport/types";
import type { AgentTaskUpdatePayload } from "../types";
import { isSubagentTool } from "./toolInput";

const TITLE_MAX = 96;
const TEXT_MAX = 8000;
const ACTIVITY_TEXT_MAX = 600;
const MAX_ACTIVITY = 60;

export type SessionTaskKind = "workflow" | "agent" | "bash" | "other";

export interface SessionTask {
  /** Stays the same while the task runs, so an open detail view stays open. */
  key: string;
  taskId?: string;
  kind: SessionTaskKind;
  /** Empty when nothing names the task. */
  title: string;
  status: AgentTaskCardStatus;
  provider: AgentEngine;
  model?: string;
  /** What a subagent was asked to do. */
  assignment?: string;
  /** The latest report: for a failed or stopped task, why. */
  summary?: string;
  /** What a subagent or workflow answered. */
  result?: string;
  usage?: AgentTaskCardData["usage"];
  workflowProgress?: AgentTaskCardData["workflowProgress"];
  command?: string;
  outputFile?: string;
  activity: readonly AgentTaskActivity[];
  startedAt: number;
  updatedAt: number;
  order: number;
}

function oneLine(value: string | undefined, max: number): string {
  const flat = (value ?? "").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function isTerminal(status: AgentTaskCardStatus): boolean {
  return status !== "running";
}

// ---------------------------------------------------------------------------
// Reports, as they arrive
// ---------------------------------------------------------------------------

/** One more line in a task's history; reports that say the same thing twice stay one line. */
function appendActivity(
  current: readonly AgentTaskActivity[],
  update: AgentTaskUpdatePayload,
  status: AgentTaskCardStatus,
  created: boolean,
  now: number,
): AgentTaskActivity[] {
  const summary = (update.summary ?? update.description)?.trim().slice(0, ACTIVITY_TEXT_MAX) || undefined;
  const tool = update.lastToolName?.trim() || undefined;
  const kind: AgentTaskActivity["kind"] = isTerminal(status) ? (status as "completed" | "failed" | "stopped") : created ? "started" : "progress";
  const last = current.at(-1);
  const line = { ...(summary ? { summary } : {}), ...(tool ? { tool } : {}) };
  if (last?.kind === kind) {
    // An ending is reported by the tool result and again by the notification.
    if (isTerminal(status)) return [...current.slice(0, -1), { ...last, ...line }];
    if (last.summary === summary && last.tool === tool) return [...current.slice(0, -1), { ...last, at: now }];
  }
  return [...current, { kind, ...line, at: now }].slice(-MAX_ACTIVITY);
}

/** What is known about a task after one more report. */
export function mergeTaskReport(
  prev: AgentTaskCardData | undefined,
  update: AgentTaskUpdatePayload,
  now = Date.now(),
): AgentTaskCardData {
  // A late progress report does not reopen a finished task. Codex reuses a finished child, so its may run again.
  const status = prev && isTerminal(prev.status) && update.status === "running" && update.provider !== "codex"
    ? prev.status
    : update.status;
  const taskType = update.taskType ?? prev?.taskType;
  const isAgent = taskType !== "local_bash" && taskType !== "local_workflow";
  const keep = <K extends keyof AgentTaskCardData>(key: K, value: AgentTaskCardData[K] | undefined) => {
    const next = value ?? prev?.[key];
    return next === undefined ? {} : { [key]: next };
  };
  return {
    ...prev,
    taskId: update.taskId,
    provider: update.provider,
    status,
    ...keep("taskType", taskType),
    ...keep("parentToolUseId", update.parentToolUseId),
    // A progress report describes what the task is doing now, not what it is.
    ...keep("title", update.title ?? prev?.title ?? update.description ?? update.lastToolName),
    ...keep("agentName", update.agentName),
    ...keep("model", update.model),
    ...keep("description", prev?.description ?? update.description?.slice(0, TEXT_MAX)),
    ...keep("summary", update.summary?.slice(0, TEXT_MAX)),
    ...keep("outputFile", update.outputFile),
    ...keep("workflowName", update.workflowName),
    ...keep("workflowProgress", update.workflowProgress),
    ...(update.usage || prev?.usage ? { usage: { ...prev?.usage, ...withoutUndefined(update.usage) } } : {}),
    ...(isAgent ? { activity: appendActivity(prev?.activity ?? [], update, status, !prev, now) } : {}),
    startedAt: prev?.startedAt ?? now,
    updatedAt: now,
  };
}

function withoutUndefined<T extends object>(value: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Tasks read back from disk: nobody reports on them any more. A command that was sent to the background ran on. */
export function settleStoredTasks(tasks: readonly AgentTaskCardData[]): AgentTaskCardData[] {
  return tasks.map((task) =>
    task.status === "running" ? { ...task, status: task.taskType === "local_bash" ? "completed" : "stopped" } : task,
  );
}

/** An interrupted reply takes the subagents it was waiting for with it; what runs in the background goes on. */
export function stopUnansweredTasks(message: Pick<SoloMessage, "agentTasks" | "toolCalls">): Pick<SoloMessage, "agentTasks"> {
  if (!message.agentTasks) return {};
  const waiting = new Set(message.toolCalls?.filter((call) => !call.output).map((call) => call.id));
  return {
    agentTasks: message.agentTasks.map((task) =>
      task.status === "running" && task.parentToolUseId && waiting.has(task.parentToolUseId) ? { ...task, status: "stopped" } : task,
    ),
  };
}

// ---------------------------------------------------------------------------
// Tool results
// ---------------------------------------------------------------------------

/** The answer to a background command names its task and where its output goes. */
export function backgroundLaunch(output: string): { taskId?: string; outputFile?: string } {
  const taskId = /\bbackground with ID:\s*([A-Za-z0-9_-]{1,64})\b/.exec(output)?.[1];
  const outputFile = /\bOutput is being written to:\s*(\S+\.output)\b/.exec(output)?.[1];
  return { ...(taskId ? { taskId } : {}), ...(outputFile ? { outputFile } : {}) };
}

function workflowTaskId(output: string): string | undefined {
  return (
    /"task_?id"\s*:\s*"([A-Za-z0-9_-]{4,64})"/i.exec(output)?.[1] ??
    /\bTask ID:\s*([A-Za-z0-9_-]{4,64})\b/.exec(output)?.[1]
  );
}

/** An answer that only says the subagent was started. */
export function isLaunchReceipt(toolName: string, output: string): boolean {
  const clean = output.trim().replace(/\r\n/g, "\n");
  if (toolName === "Agent" || toolName === "Task") return clean.startsWith("Async agent launched successfully.");
  if (toolName === "collab:spawnAgent" || toolName === "collab:spawn" || toolName === "spawn_agent") {
    // Codex answers a spawn with the state of the call, never with what the subagent said.
    return true;
  }
  return toolName === "Bash" && /\bbackground with ID:\s*\S/.test(clean);
}

/** A command that ran in the foreground is an ordinary tool row, though Claude Code reports it as a task too. */
export function isForegroundCommand(task: AgentTaskCardData, call: SoloToolCall | undefined): boolean {
  if (task.taskType !== "local_bash" || !call || call.name !== "Bash") return false;
  if (call.input?.background !== false) return false;
  return backgroundLaunch(call.output).taskId !== task.taskId;
}

/** The task cards a message shows. */
export function cardTasksOf(message: SoloMessage): AgentTaskCardData[] {
  const tasks = message.agentTasks ?? [];
  if (tasks.length === 0) return tasks;
  return tasks.filter(
    (task) => !isForegroundCommand(task, message.toolCalls?.find((call) => call.id === task.parentToolUseId)),
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

function kindOf(task: AgentTaskCardData | undefined, toolName: string | undefined): SessionTaskKind {
  if (task?.taskType === "local_workflow") return "workflow";
  if (task?.taskType === "local_bash") return "bash";
  if (task?.taskType === "local_agent" || task?.taskType === "remote_agent") return "agent";
  if (toolName === "Workflow") return "workflow";
  if (toolName === "Bash" || (!toolName && task?.outputFile)) return "bash";
  return "agent";
}

function statusOf(
  task: AgentTaskCardData | undefined,
  call: SoloToolCall | undefined,
  kind: SessionTaskKind,
  live: boolean,
): AgentTaskCardStatus {
  const output = call?.output.trim() ?? "";
  if (kind === "workflow" || !call) return task?.status ?? (output ? "completed" : live ? "running" : "stopped");
  const failed = (call.name === "Agent" || call.name === "Task") && output.startsWith("<tool_use_error>");
  const receipt = output !== "" && isLaunchReceipt(call.name, output);
  if (task) {
    if (task.status !== "running" || !output || receipt) return task.status;
    return failed ? "failed" : "completed";
  }
  if (failed) return "failed";
  // Without a report of its own, a background command that was started may have ended long ago.
  if (output) return "completed";
  return live ? "running" : "stopped";
}

/** Codex names a subagent `Averroes`, or by the path `/root/<task>`. */
function agentLabel(name: string | undefined): string {
  const clean = (name ?? "").trim();
  return clean.startsWith("/") ? (clean.split("/").filter(Boolean).at(-1) ?? "").replace(/[_-]+/g, " ") : clean;
}

function titleOf(kind: SessionTaskKind, task: AgentTaskCardData | undefined, call: SoloToolCall | undefined): string {
  const input = call?.input;
  const command = input?.command ?? task?.title;
  if (kind === "workflow") return oneLine(task?.workflowName ?? task?.title ?? input?.description ?? input?.prompt, TITLE_MAX);
  if (kind === "bash") return oneLine(input?.description ?? command, TITLE_MAX);
  return oneLine(
    agentLabel(task?.agentName) || agentLabel(task?.title) || input?.description || input?.prompt || task?.description,
    TITLE_MAX,
  );
}

function newestFirst(a: SessionTask, b: SessionTask): number {
  return b.updatedAt - a.updatedAt || b.order - a.order;
}

/**
 * Every task of a conversation. `live` says the conversation is running: only then can work nobody has
 * reported on still be going.
 */
export function listSessionTasks(messages: readonly SoloMessage[], live: boolean): SessionTask[] {
  const reports: Array<{ task: AgentTaskCardData; message: SoloMessage }> = [];
  const callsById = new Map<string, SoloToolCall>();
  for (const message of messages) {
    for (const task of message.agentTasks ?? []) reports.push({ task, message });
    for (const call of message.toolCalls ?? []) callsById.set(call.id, call);
  }
  const taskOfCall = (id: string) => reports.findLast((r) => r.task.parentToolUseId === id || r.task.taskId === id)?.task;

  const out: SessionTask[] = [];
  const seen = new Set<string>();
  const add = (
    message: SoloMessage,
    task: AgentTaskCardData | undefined,
    call: SoloToolCall | undefined,
    running: boolean,
  ) => {
    const kind = kindOf(task, call?.name);
    const output = call?.output ?? "";
    const launch = kind === "bash" ? backgroundLaunch(output) : {};
    const taskId = task?.taskId ?? launch.taskId ?? (kind === "workflow" ? workflowTaskId(output) : undefined);
    const aliases = [task?.taskId, task?.parentToolUseId, taskId, call?.id].filter((id): id is string => Boolean(id));
    if (aliases.length === 0 || aliases.some((id) => seen.has(id))) return;
    for (const id of aliases) seen.add(id);
    const answered = output.trim() !== "" && call !== undefined && !isLaunchReceipt(call.name, output);
    const startedAt = task?.startedAt ?? message.createdAt;
    const model = task?.model ?? call?.input?.model;
    const assignment = call?.input?.prompt ?? task?.description;
    const outputFile = task?.outputFile ?? launch.outputFile;
    out.push({
      key: taskId ?? aliases[0]!,
      ...(taskId ? { taskId } : {}),
      kind,
      title: titleOf(kind, task, call),
      status: statusOf(task, call, kind, running),
      provider: task?.provider ?? (call?.name.startsWith("collab:") || call?.name === "spawn_agent" ? "codex" : "claude-code"),
      ...(model ? { model } : {}),
      ...(assignment && kind === "agent" ? { assignment } : {}),
      ...(task?.summary ? { summary: task.summary } : {}),
      ...(answered && kind !== "bash" ? { result: output } : {}),
      ...(task?.usage ? { usage: task.usage } : {}),
      ...(task?.workflowProgress ? { workflowProgress: task.workflowProgress } : {}),
      ...(call?.input?.command ? { command: call.input.command } : {}),
      ...(outputFile ? { outputFile } : {}),
      activity: task?.activity ?? [],
      startedAt,
      updatedAt: task?.updatedAt ?? message.completedAt ?? startedAt,
      order: out.length,
    });
  };

  messages.forEach((message, index) => {
    const running = live && index === messages.length - 1;
    for (const call of message.toolCalls ?? []) {
      const isTask = isSubagentTool(call.name) || call.name === "Workflow" || (call.name === "Bash" && call.input?.background);
      if (isTask) add(message, taskOfCall(call.id), call, running);
    }
  });
  for (const { task, message } of reports) {
    const call = task.parentToolUseId ? callsById.get(task.parentToolUseId) : undefined;
    if (!isForegroundCommand(task, call)) add(message, task, call, live);
  }
  return out;
}

/** The running tasks in the order they started, then the finished ones, latest first. */
export function groupTasks(tasks: readonly SessionTask[]): { running: SessionTask[]; finished: SessionTask[] } {
  return {
    running: tasks.filter((task) => task.status === "running").sort((a, b) => a.order - b.order),
    finished: tasks.filter((task) => task.status !== "running").sort(newestFirst),
  };
}
