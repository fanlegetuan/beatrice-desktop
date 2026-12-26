/**
 * [INPUT]:  Tasks for the workers of a team, from the user in the panel or from the Lead's agent (`src/desktop-tools/`).
 * [OUTPUT]: Runs them one after another, keeps what waits, and tells the Lead when a task it gave is through.
 * [POS]:    `src/state/`. Upstream: `maker-ipc/{orcaTeamService,orcaInterAgentDispatcher}.ts`.
 *           A turn that was stopped or replaced has no say any more, whatever still arrives from it.
 */
import { dispatchRealAgentTurn, interruptLiveAgent, steerLiveAgent } from "../agent/agentManager";
import type { AgentEvent } from "../agent/types";
import type { AwbSessionCredentials, ConnectionMode, SoloSessionItem } from "../transport/types";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { reportSilentError } from "./diagnosticsStore";
import { formatOrcaMessage } from "./orcaMessages";
import {
  ensureOrcaIdleReleaseTimer,
  newOrcaMessageId,
  orcaTeamsByLead,
  orcaWorkers,
  updateWorkerById,
  type OrcaQueuedMessage,
  type OrcaWorker,
} from "./orcaStore";
import { messageOf } from "../utils/errors";

type Source = OrcaQueuedMessage["source"];

export interface OrcaRuntime {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  workspaceId: string;
  workspaceRootUri: string;
  catalogIds: readonly string[];
  contextWindows?: Readonly<Record<string, number>>;
  refreshToken?: RefreshTokenFn;
  /** What the user's agents are started with. */
  launch?: Pick<Parameters<typeof dispatchRealAgentTurn>[0], "userSystemPrompt" | "customMcpServers" | "claudeBin" | "runtimePrefs">;
}

export type OrcaSendResult =
  | { ok: true; wakeKind: "resumed" | "already-active" | "queued" | "steered"; queuedMessageId?: string; steerFallbackReason?: "INPUT_BOUNDARY_BUSY" }
  | { ok: false; message: string };

export interface OrcaReport {
  leadSessionId: string;
  worker: OrcaWorker;
  text: string;
}

let deliverReport: (report: OrcaReport) => void = () => {};
/** Who writes to the Lead: its task is a Solo session, which this module knows nothing of. */
export function onOrcaReport(deliver: (report: OrcaReport) => void): void {
  deliverReport = deliver;
}

let turnSeq = 0;
/** The turn each worker is in, and the one it was in last: an agent may go on by itself after its turn. */
const running = new Map<string, number>();
const latest = new Map<string, number>();

const workerOf = (workerId: string): OrcaWorker | undefined => orcaWorkers().find((worker) => worker.id === workerId && !worker.archived);
const say = (workerId: string, from: "lead" | "worker" | "user", text: string, delivery?: "queue" | "steer"): void =>
  updateWorkerById(workerId, (w) => ({ ...w, messages: [...w.messages, { id: newOrcaMessageId(), from, text, createdAt: Date.now(), ...(delivery ? { delivery } : {}) }] }));

const wire = (worker: OrcaWorker, source: Source, text: string): string =>
  source === "lead" ? formatOrcaMessage({ from: "lead", body: text, workerId: worker.id }) : text;

function enqueue(workerId: string, source: Source, text: string, first = false): string {
  const item: OrcaQueuedMessage = { id: newOrcaMessageId("oq"), source, text };
  updateWorkerById(workerId, (w) => ({ ...w, queue: first ? [item, ...w.queue] : [...w.queue, item] }));
  return item.id;
}

function leadOf(worker: OrcaWorker): string | undefined {
  return Object.values(orcaTeamsByLead()).find((team) => team.id === worker.teamId && team.status === "active")?.leadSessionId;
}

/** Hands on what the worker did, unless it has told the Lead itself. */
function settleReport(worker: OrcaWorker, reply: string, error: string | null): void {
  if (!worker.owesReport) return;
  updateWorkerById(worker.id, (w) => ({ ...w, owesReport: false }));
  const leadSessionId = leadOf(worker);
  if (!leadSessionId) return;
  const text = error === null
    ? `[Auto-bridged: worker 已完成，系统自动回传结果]\n\n${reply.trim() || "(no output captured)"}`
    : `[Auto-bridged: worker 异常终止]\n\n${[reply.trim(), error].filter(Boolean).join("\n\n")}\n\n` +
      `(Host note: the Worker and its worktree are preserved. To retry in place, send_to_worker to session_id ${worker.sessionId}. The Lead can review its model and decide whether to continue.)`;
  deliverReport({ leadSessionId, worker, text });
}

function finish(workerId: string, seq: number, reply: string, error: string | null, runtime: OrcaRuntime): void {
  if (running.get(workerId) !== seq) return;
  running.delete(workerId);
  const worker = workerOf(workerId);
  if (!worker) return;
  updateWorkerById(workerId, (w) => ({
    ...w,
    status: error === null ? (w.owesReport ? "done" : "idle") : "error",
    activeTool: null,
    thinking: undefined,
    pendingApproval: null,
    idleSince: Date.now(),
    queuePaused: error !== null && w.queue.length > 0,
    ...(reply.trim() ? { lastReply: reply } : {}),
    lastError: error === null ? null : { message: error, at: Date.now() },
    messages: error === null ? w.messages : [...w.messages, { id: newOrcaMessageId(), from: "lead", text: `Error: ${error}`, createdAt: Date.now() }],
  }));
  settleReport(worker, reply, error);
  ensureOrcaIdleReleaseTimer();
  if (error === null) void runNext(workerId, runtime);
}

/** Starts what waits longest, if the worker is free. */
export async function runNext(workerId: string, runtime: OrcaRuntime): Promise<void> {
  const worker = workerOf(workerId);
  const next = worker?.queue[0];
  if (!worker || !next || worker.queuePaused || running.has(workerId)) return;
  updateWorkerById(workerId, (w) => ({ ...w, queue: w.queue.filter((item) => item.id !== next.id) }));
  await startTurn(worker, next.source, next.text, runtime, false);
}

/** `null`, or why it did not start; `heard` when the caller tells the Lead of that itself. */
async function startTurn(worker: OrcaWorker, source: Source, text: string, runtime: OrcaRuntime, heard: boolean): Promise<string | null> {
  const workerId = worker.id;
  const seq = (turnSeq += 1);
  running.set(workerId, seq);
  latest.set(workerId, seq);
  const replyId = newOrcaMessageId();
  updateWorkerById(workerId, (w) => ({
    ...w,
    status: "running",
    idleSince: undefined,
    lastError: null,
    owesReport: source === "lead",
    messages: [
      ...w.messages,
      { id: newOrcaMessageId(), from: source, text, createdAt: Date.now() },
      { id: replyId, from: "worker", text: "", createdAt: Date.now() + 1 },
    ],
  }));

  /** What is said after the last tool call is the answer. */
  let reply = "";
  let toolSince = false;
  const mine = (): boolean => Boolean(workerOf(workerId)) && (running.get(workerId) === seq || (!running.has(workerId) && latest.get(workerId) === seq));
  const onEvent = (ev: AgentEvent): void => {
    if (!mine()) return;
    if (!running.has(workerId)) {
      if (ev.type !== "text_delta" && ev.type !== "tool_start") return;
      running.set(workerId, seq);
      updateWorkerById(workerId, (w) => ({ ...w, status: "running", idleSince: undefined }));
    }
    if (ev.type === "text_delta") {
      reply = toolSince ? ev.text : reply + ev.text;
      toolSince = false;
      updateWorkerById(workerId, (w) => ({ ...w, activeTool: null, messages: w.messages.map((m) => (m.id === replyId ? { ...m, text: `${m.text}${ev.text}` } : m)) }), true);
    } else if (ev.type === "thinking_delta") {
      updateWorkerById(workerId, (w) => ({ ...w, thinking: `${w.thinking ?? ""}${ev.text}`.slice(-400) }), true);
    } else if (ev.type === "tool_start") {
      toolSince = true;
      updateWorkerById(workerId, (w) => ({ ...w, activeTool: ev.name || "tool" }), true);
    } else if (ev.type === "tool_result") {
      updateWorkerById(workerId, (w) => ({ ...w, activeTool: null }), true);
    } else if (ev.type === "approval_request") {
      updateWorkerById(workerId, (w) => ({
        ...w,
        pendingApproval: { requestId: ev.requestId, toolName: ev.toolName || ev.kind || "approval", detail: ev.commandOrPath || ev.reason || undefined },
      }));
    } else if (ev.type === "turn_complete") {
      finish(workerId, seq, reply, null, runtime);
    } else if (ev.type === "error" || ev.type === "quota_exceeded") {
      finish(workerId, seq, reply, ev.message || "Quota limit reached", runtime);
    } else if (ev.type === "closed") {
      finish(workerId, seq, reply, `Connection closed: ${ev.reason || "stream disconnected"}`, runtime);
    }
  };

  const rootUri = worker.workingDir || runtime.workspaceRootUri;
  const session: SoloSessionItem = {
    id: worker.sessionId,
    workspaceId: runtime.workspaceId,
    title: `Orca: ${worker.label}`,
    engine: worker.engine,
    model: worker.model,
    effort: worker.effort,
    fastMode: worker.fastMode,
    permissionMode: worker.permissionMode === "auto" ? "acceptEdits" : "bypassPermissions",
    updatedAt: Date.now(),
    serverSessionId: worker.serverSessionId,
    resumeId: worker.resumeId ?? null,
    worktreeBranch: worker.worktreeBranch,
    worktreePath: worker.worktreePath,
  };
  try {
    await dispatchRealAgentTurn({
      creds: runtime.creds!,
      session,
      workspaceRootUri: worker.worktreePath && rootUri.startsWith("awb://") ? `${rootUri.replace(/\/+$/, "")}/${worker.worktreePath.replace(/^\/+/, "")}` : rootUri,
      catalogIds: runtime.catalogIds,
      contextWindows: runtime.contextWindows,
      text: wire(worker, source, text),
      ...runtime.launch,
      refreshToken: runtime.refreshToken,
      isOwned: mine,
      onSessionBound: (patch) =>
        updateWorkerById(workerId, (w) => ({ ...w, serverSessionId: patch.serverSessionId, resumeId: patch.resumeId ?? w.resumeId ?? null, ...(patch.model ? { model: patch.model } : {}) })),
      onEvent,
    });
    return null;
  } catch (err) {
    const message = messageOf(err);
    if (heard) updateWorkerById(workerId, (w) => ({ ...w, owesReport: false }));
    finish(workerId, seq, reply, message, runtime);
    return message;
  }
}

/** Demo mode has no agents: the panel shows what a task would look like. */
function pretend(worker: OrcaWorker, source: Source, text: string, delivery: "queue" | "steer"): OrcaSendResult {
  if (worker.status === "running" && delivery === "queue") {
    const id = enqueue(worker.id, source, text);
    say(worker.id, source, `[Queued] ${text}`, delivery);
    return { ok: true, wakeKind: "queued", queuedMessageId: id };
  }
  updateWorkerById(worker.id, (w) => ({ ...w, status: "running", idleSince: undefined }));
  say(worker.id, source, delivery === "steer" ? `[Steer] ${text}` : text, delivery);
  say(worker.id, "worker", `[${worker.label}] Executing task on ${worker.engine} (${worker.model}): ${text}`);
  return { ok: true, wakeKind: "resumed" };
}

export async function sendToOrcaWorkerWithRuntime(
  workerId: string,
  text: string,
  delivery: "queue" | "steer",
  runtime: OrcaRuntime,
  source: Source = "user",
): Promise<OrcaSendResult> {
  const clean = text.trim();
  const worker = workerOf(workerId);
  if (!clean || !worker) return { ok: false, message: worker ? "empty message" : "worker not found" };
  if (runtime.mode === "demo") return pretend(worker, source, clean, delivery);
  if (!runtime.creds) return { ok: false, message: "not signed in" };

  if (running.has(workerId)) {
    let missed = false;
    if (delivery === "steer") {
      try {
        await steerLiveAgent(worker.sessionId, wire(worker, source, clean));
        say(workerId, source, `[Steer] ${clean}`, "steer");
        if (source === "lead") updateWorkerById(workerId, (w) => ({ ...w, owesReport: true }));
        return { ok: true, wakeKind: "steered" };
      } catch (err) {
        const message = messageOf(err);
        // It may have arrived: sending it again could do the work twice.
        if (message.includes("STEER_UNCERTAIN")) return { ok: false, message };
        missed = true;
      }
    }
    const queuedMessageId = enqueue(workerId, source, clean);
    // The turn may have ended while the message was on its way into it.
    if (!running.has(workerId)) void runNext(workerId, runtime);
    return { ok: true, wakeKind: "queued", queuedMessageId, ...(missed ? { steerFallbackReason: "INPUT_BOUNDARY_BUSY" as const } : {}) };
  }

  const waiting = worker.queue.length > 0;
  updateWorkerById(workerId, (w) => ({ ...w, queuePaused: false }));
  if (waiting && source === "lead") {
    const queuedMessageId = enqueue(workerId, source, clean);
    void runNext(workerId, runtime);
    return { ok: true, wakeKind: "queued", queuedMessageId };
  }
  const failed = await startTurn(worker, source, clean, runtime, true);
  return failed === null ? { ok: true, wakeKind: worker.serverSessionId ? "already-active" : "resumed" } : { ok: false, message: failed };
}

function endTurn(workerId: string, paused: boolean): boolean {
  const was = running.delete(workerId);
  latest.delete(workerId);
  updateWorkerById(workerId, (w) => ({
    ...w,
    status: "idle",
    activeTool: null,
    thinking: undefined,
    pendingApproval: null,
    owesReport: false,
    idleSince: Date.now(),
    queuePaused: paused && w.queue.length > 0,
  }));
  return was;
}

/** The user stops it: the Lead gets no report, and what waits stays where it is. */
export async function interruptOrcaWorkerWithRuntime(mode: ConnectionMode, workerId: string): Promise<void> {
  const worker = workerOf(workerId);
  if (!worker) return;
  endTurn(workerId, true);
  say(workerId, "lead", "Worker turn interrupted; queued items preserved.");
  if (mode === "real") await interruptLiveAgent(worker.sessionId);
}

/** Puts a task in the place of the one that runs. */
export async function replaceOrcaTurn(workerId: string, text: string, runtime: OrcaRuntime): Promise<{ queuedMessageId: string; stopped: boolean }> {
  const worker = workerOf(workerId)!;
  const queuedMessageId = enqueue(workerId, "lead", text, true);
  const stopped = endTurn(workerId, false);
  if (stopped) await interruptLiveAgent(worker.sessionId).catch((err) => reportSilentError("orca.interrupt", err));
  void runNext(workerId, runtime);
  return { queuedMessageId, stopped };
}

/** Whether a worker still owes this Lead an answer: until then its own work is not done either. */
export function leadAwaitsReports(leadSessionId: string): boolean {
  const team = orcaTeamsByLead()[leadSessionId];
  return team?.status === "active" && orcaWorkers().some((w) => w.teamId === team.id && !w.archived && w.owesReport === true);
}
