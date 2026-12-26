/**
 * [INPUT]:  A task's agent that wants to work with others.
 * [OUTPUT]: The set `beatrice_orca`: start and end a team, create workers, give them tasks, arrange what waits.
 * [POS]:    `src/desktop-tools/`. Upstream: `lizi-mcps/src/orca/server.ts`, `maker-ipc/{orcaLifecycleService,
 *           orcaWorkerCreationService,orcaTeamService,orcaDiagnostics}.ts`. Workers themselves do not get it.
 */
import type { Conversation, ToolProvider } from "../agent/desktop/providers";
import { closeLiveAgent } from "../agent/agentManager";
import { done, failed, type ToolAnswer } from "../agent/desktop/toolServer";
import { requestTimedConfirm } from "../utils/confirmDialog";
import { tr } from "../i18n";
import type { OrcaQueuedMessage, OrcaWorker } from "../state/orcaStore";
import type { OrcaRuntime } from "../state/orcaTurns";
import type { AgentEngine, ServerModelInfo } from "../transport/types";
import { orcaDefinitions } from "./definitions/orca";
import { LEAD_PROMPT } from "./definitions/orcaPrompts";
import { desktopToolsHost } from "./hostBridge";
import { queueEditor } from "./messageQueue";
import { bodyOf, leadQueue, placeOf } from "./orcaTeam";
import { toolSet } from "./toolSet";

const CONFIRM_MS = 8 * 60_000;
const LABEL = /^[a-z0-9_-]+$/i;
const NOTHING_LOCAL = "图片只能发给在用户电脑上运行的 Worker，这里的 Worker 都在 Server 上运行。把图片放进项目目录，再在任务里写明路径。";

type Made = { ok: true; data: Record<string, unknown> } | { ok: false; code: string; hint: string };

const runtimeOf = (leadSessionId: string, worker: Pick<OrcaWorker, "engine">): OrcaRuntime => {
  const place = placeOf(leadSessionId);
  return desktopToolsHost().orcaRuntime(worker.engine, place && { id: place.id, rootUri: place.folder });
};
const stateOf = (worker: OrcaWorker) => (worker.status === "running" ? "running" : worker.serverSessionId ? "ready" : "not_running");
const idleMs = (worker: OrcaWorker) => (worker.idleSince ? Math.max(0, Date.now() - worker.idleSince) : null);
const limits = (lead: string) => {
  const { orcaWorkerHardLimit, workersForLead } = desktopToolsHost();
  return {
    hard_limit: orcaWorkerHardLimit(),
    occupied_slots: workersForLead(lead).length,
    remaining_slots: Math.max(0, orcaWorkerHardLimit() - workersForLead(lead).length),
  };
};
const summary = (worker: OrcaWorker) => ({
  worker_id: worker.id,
  session_id: worker.sessionId,
  status: worker.status,
  session_status: stateOf(worker),
  idle_ms: idleMs(worker),
  restored_from_storage: false,
});

const modelsHere = () => {
  const { ensureModelCatalog } = desktopToolsHost();
  return Promise.all([ensureModelCatalog("claude-code"), ensureModelCatalog("codex")]);
};

/** Which agent, model and effort a new worker gets, or why not. */
function chooseModel(input: Record<string, unknown>): { engine: AgentEngine; model: ServerModelInfo; effort?: string; source: "memory" | "explicit" | "original-policy" } | { code: string; hint: string } {
  const { capabilitiesByEngine, orcaWorkerCreationPrefs } = desktopToolsHost();
  const prefs = orcaWorkerCreationPrefs();
  const catalogOf = (engine: AgentEngine) => capabilitiesByEngine()[engine]?.availableModels ?? [];
  const wanted = typeof input.model === "string" ? input.model.trim() : "";
  if (input.agent === "pi") return { code: "NO_PROVIDER_FOR_AGENT", hint: "这个客户端没有 pi，请改用 claude-code 或 codex。" };
  const engines: AgentEngine[] = input.agent ? [input.agent as AgentEngine] : [prefs.lastAgent, prefs.lastAgent === "codex" ? "claude-code" : "codex"];
  const engine = engines.find((candidate) => (wanted ? catalogOf(candidate).some((model) => model.id === wanted) : catalogOf(candidate).length > 0));
  if (!engine) {
    return wanted
      ? { code: "PROVIDER_ROUTE_UNAVAILABLE", hint: `模型 ${wanted} 现在不可用。用 list_available_models 查看可用模型。` }
      : { code: "NO_PROVIDER_FOR_AGENT", hint: `${engines[0]} 现在没有可用模型，请改用另一个 agent，或让用户检查「设置 → 模型供应商」。` };
  }
  const models = catalogOf(engine);
  const remembered = models.find((model) => model.id === prefs.modelByAgent[engine]);
  const model = models.find((entry) => entry.id === wanted) ?? remembered ?? models.find((entry) => entry.isDefault) ?? models[0]!;
  const levels = model.effortLevels ?? [];
  let effort = typeof input.effort === "string" ? input.effort : undefined;
  // Claude has no "ultra"; upstream takes the highest it has.
  if (effort === "ultra" && !levels.includes("ultra") && levels.includes("max")) effort = "max";
  if (effort && levels.length > 0 && !levels.includes(effort)) return { code: "INVALID_PARAMS", hint: `${model.id} 不支持思考强度 ${effort}，可用：${levels.join(", ")}` };
  const kept = prefs.effortByAgent[engine];
  effort ??= kept && (levels.length === 0 || levels.includes(kept)) ? kept : (model.defaultEffort ?? undefined);
  return { engine, model, ...(effort ? { effort } : {}), source: wanted ? "explicit" : remembered ? "memory" : "original-policy" };
}

/** A project of the user by its address, path or name. */
function projectOf(wanted: string): { id: string; rootUri: string } | null {
  const clean = wanted.replace(/\/+$/, "");
  return desktopToolsHost().workspaces().find((project) => [project.rootUri.replace(/\/+$/, ""), project.name].includes(clean)) ?? null;
}

function openTools({ sessionId: lead }: Conversation) {
  const {
    archiveOrcaWorker,
    capabilitiesByEngine,
    createOrcaWorkerWithRuntime,
    endOrcaTeam,
    ensureRightSidebarVisible,
    focusOrcaWorker,
    isOrcaWorkerSession,
    isSessionActivelyStreaming,
    orcaRuntime,
    orcaTeamsByLead,
    orcaWorkerCreationPrefs,
    orcaWorkerHardLimit,
    queuePausedBySession,
    queuedMessagesBySession,
    replaceOrcaTurn,
    saveOrcaWorkerCreationPrefs,
    sendToOrcaWorkerWithRuntime,
    startOrcaTeam,
    steerQueuedMessageAction,
    updateOrcaWorkerIdentity,
    updateWorkerById,
    validateOrcaWorktreeName,
    whereTaskIsOpen,
    workersForLead,
    workspaces,
  } = desktopToolsHost();
  const team = () => {
    const found = orcaTeamsByLead()[lead];
    return found?.status === "active" ? found : null;
  };
  const find = (ref: unknown): OrcaWorker | undefined => workersForLead(lead).find((worker) => worker.id === ref || worker.sessionId === ref);
  const unknown = (ref: unknown, code = "WORKER_NOT_FOUND") => failed(`当前协同里没有 worker ${String(ref)}。用 get_workspace_info 查看现有 worker。`, code);
  const withWorker = (ref: unknown, run: (worker: OrcaWorker) => ToolAnswer | Promise<ToolAnswer>) => {
    const worker = find(ref);
    return worker ? run(worker) : unknown(ref);
  };
  const queueOf = (worker: OrcaWorker) =>
    queueEditor<OrcaQueuedMessage>({
      read: () => find(worker.id)?.queue ?? [],
      write: (queue) => updateWorkerById(worker.id, (w) => ({ ...w, queue })),
      mine: (item) => item.source === "lead",
      withText: (item, text) => ({ ...item, text }),
      foreign: { code: "NOT_LEAD_MESSAGE", hint: "这条消息是用户发给 worker 的，你只能查看，不能修改或撤回。" },
    });
  const contents = (worker: OrcaWorker) => worker.queue.map((item, position) => ({ queued_message_id: item.id, position, source: item.source, content: item.text, consuming: false }));

  async function create(input: Record<string, unknown>): Promise<Made> {
    const no = (code: string, hint: string): Made => ({ ok: false, code, hint });
    if (!team()) return no("NOT_FOUND", "当前任务还没有开启协同，请先调用 start_team。");
    const label = String(input.label).trim();
    if (!LABEL.test(label)) return no("INVALID_PARAMS", "label 只能包含字母、数字、-、_。");
    if (input.images) return no("INVALID_PARAMS", NOTHING_LOCAL);
    if (workersForLead(lead).some((worker) => worker.label.toLowerCase() === label.toLowerCase())) return no("DUPLICATE_LABEL", `label ${label} 已被使用。`);
    if (workersForLead(lead).length >= orcaWorkerHardLimit()) return no("WORKER_LIMIT_HARD_EXCEEDED", `Worker 数量已达上限（${orcaWorkerHardLimit()}）。`);
    await modelsHere();
    const chosen = chooseModel(input);
    if ("code" in chosen) return no(chosen.code, chosen.hint);

    const place = placeOf(lead);
    const elsewhere = typeof input.working_dir === "string" ? projectOf(input.working_dir) : null;
    if (input.working_dir && !elsewhere) return no("INVALID_PARAMS", `找不到项目 ${String(input.working_dir)}。可用：${workspaces().map((project) => project.rootUri).join(", ")}`);
    if (!place) return no("NOT_FOUND", "找不到当前任务所在的项目。");
    const tree = input.new_worktree as { name?: string; source_branch?: string } | undefined;
    if (tree?.name && !validateOrcaWorktreeName(tree.name)) return no("INVALID_PARAMS", "worktree 名称只能包含小写字母、数字和单个短横线。");
    const rootUri = elsewhere?.rootUri ?? (tree ? place.rootUri : place.folder);
    const fast = input.fast === true && chosen.model.supportsFastMode === true;
    const runtime = orcaRuntime(chosen.engine, { id: elsewhere?.id ?? place.id, rootUri });
    const sourceBranch = tree?.source_branch ?? (elsewhere ? undefined : place.branch);
    const made = await createOrcaWorkerWithRuntime(
      lead,
      {
        label,
        role: String(input.role),
        engine: chosen.engine,
        model: chosen.model.id,
        effort: chosen.effort,
        fastMode: fast,
        permissionMode: orcaWorkerCreationPrefs().workerPermissionMode,
        workingDir: rootUri,
        ...(tree ? { worktree: { name: tree.name, sourceBranch } } : {}),
      },
      runtime,
    );
    if (!made.ok) return no("INTERNAL", made.error);
    const { worker } = made;
    const task = typeof input.initial_task === "string" ? input.initial_task.trim() : "";
    const sent = task ? await sendToOrcaWorkerWithRuntime(worker.id, task, "queue", runtime, "lead") : null;
    return {
      ok: true,
      data: {
        worker_id: worker.id,
        worker_session_id: worker.sessionId,
        working_dir: rootUri,
        ...(worker.worktreePath ? { worktree: { path: worker.worktreePath, branch: worker.worktreeBranch } } : {}),
        ...(tree ? { worktree_source: { source_branch: sourceBranch ?? "HEAD", source: tree.source_branch ? "explicit" : "current" } } : {}),
        role: worker.role,
        agent: worker.engine,
        label,
        resolved: { agent: worker.engine, model: worker.model, effort: worker.effort ?? null, fastMode: fast, providerId: null },
        defaults: { source: chosen.source },
        ...(sent
          ? {
              dispatched: sent.ok,
              dispatch_outcome: sent.ok
                ? { kind: "session-dispatch", source: "create_worker", dispatched: true, ...(sent.wakeKind === "queued" ? { wakeKind: "queued" } : {}) }
                : { kind: "session-dispatch", source: "create_worker", dispatched: false, reason: "SEND_FAILED", message: sent.message, context: "initial_task" },
              ...(sent.ok && sent.queuedMessageId ? { queued_message_id: sent.queuedMessageId } : {}),
            }
          : {}),
        ...(made.softWarning ? { warning: "WORKER_LIMIT_SOFT_EXCEEDED" } : {}),
        limit: limits(lead),
      },
    };
  }

  /** Mounted before the task had a team, or after it became a worker of another: the state now decides. */
  const allowed = (run: (input: Record<string, unknown>) => ToolAnswer | Promise<ToolAnswer>) => (input: Record<string, unknown>) =>
    isOrcaWorkerSession(lead) ? failed("Worker 不能再创建或管理 Worker。需要子代理时请用你自己的原生子代理机制。", "WORKER_CANNOT_NEST") : run(input);

  return toolSet(orcaDefinitions, {
    start_team: allowed(async (input) => {
      const wanted = input.worker_permission_mode as "auto" | "bypassPermissions" | undefined;
      const reused = team() !== null;
      if (reused && !wanted) return failed("当前 session 已是 Lead, 已有 active workflow。", "ALREADY_ENABLED");
      if (wanted === "bypassPermissions" && orcaWorkerCreationPrefs().workerPermissionMode === "auto") {
        const answer = await requestTimedConfirm({ title: tr("orca.modal.permBypassConfirmTitle"), description: tr("orca.modal.permBypassConfirmDesc"), destructive: true }, CONFIRM_MS);
        if (answer !== "confirmed") {
          return answer === "timeout" ? failed("等待用户确认超时，没有开启协同，权限也没有变。", "CONFIRM_TIMEOUT") : failed("用户取消了，没有开启协同，权限也没有变。", "USER_CANCELLED");
        }
      }
      const started = startOrcaTeam(lead);
      if (!started.ok) return failed(started.error);
      if (wanted) saveOrcaWorkerCreationPrefs({ workerPermissionMode: wanted });
      whereTaskIsOpen(lead, () => ensureRightSidebarVisible("orca"));
      return done({ team_id: started.team.id, worker_permission_mode: orcaWorkerCreationPrefs().workerPermissionMode, reused });
    }),
    create_worker: allowed(async (input) => {
      const made = await create(input);
      return made.ok ? done(made.data) : failed(made.hint, made.code, { limit: limits(lead) });
    }),
    create_workers: allowed(async (input) => {
      const wanted = input.workers as Array<Record<string, unknown>>;
      const labels = wanted.map((entry) => String(entry.label).toLowerCase());
      if (new Set(labels).size !== labels.length) return failed("同一批里的 label 不能重复。", "INVALID_ARGS");
      const results: Array<Record<string, unknown>> = [];
      let stopped = false;
      for (const entry of wanted) {
        const head = { label: entry.label, role: entry.role, agent: entry.agent };
        if (stopped) {
          results.push({ ...head, status: "skipped", error_code: "WORKER_LIMIT_HARD_EXCEEDED", hint: "同批已达到 Worker hard limit，没有再尝试创建。" });
          continue;
        }
        const made = await create(entry);
        stopped = !made.ok && made.code === "WORKER_LIMIT_HARD_EXCEEDED";
        results.push(made.ok ? { ...head, status: "created", ...made.data } : { ...head, status: "failed", error_code: made.code, hint: made.hint });
      }
      const count = (status: string) => results.filter((result) => result.status === status).length;
      const [created, failures, skipped] = [count("created"), count("failed"), count("skipped")];
      const limit = limits(lead);
      const base = `本批请求创建 ${wanted.length} 个 Worker，实际创建成功 ${created} 个，创建失败 ${failures} 个，未尝试 ${skipped} 个，共 ${failures + skipped} 个未创建`;
      return done({
        request_count: wanted.length,
        attempted_count: wanted.length - skipped,
        success_count: created,
        failure_count: failures,
        skipped_count: skipped,
        not_created_count: failures + skipped,
        stopped_early: stopped,
        ...(stopped ? { stop_reason: "WORKER_LIMIT_HARD_EXCEEDED" } : {}),
        limit,
        user_report: stopped
          ? `${base}；当前 hard limit 为 ${limit.hard_limit}，已占用 ${limit.occupied_slots} 个槽位。可在协同设置中提高 hard limit、复用已有 Worker，或归档不再需要的 Worker 后分批执行剩余任务。`
          : `${base}。请按逐项结果核对每个 Worker 的真实终态。`,
        results,
        suggestions: stopped
          ? ["在协同设置中提高 Worker hard limit 后，只重试未创建项。", "复用已有 Worker，通过 send_to_worker 继续派发任务。", "归档不再需要的 Worker 释放名额，或把剩余任务分批执行。"]
          : [],
      });
    }),
    list_workers: () =>
      done({
        workers: workersForLead(lead).map((worker) => ({
          workerId: worker.id,
          sessionId: worker.sessionId,
          role: worker.role,
          agent: worker.engine,
          model: worker.model,
          effort: worker.effort ?? null,
          label: worker.label,
          status: worker.status,
          focused: worker.focused,
          idleSince: worker.idleSince ? new Date(worker.idleSince).toISOString() : null,
        })),
        count: workersForLead(lead).length,
      }),
    switch_focus(input) {
      const ref = String(input.worker_id_or_label);
      return withWorker(find(ref)?.id ?? workersForLead(lead).find((worker) => worker.label.toLowerCase() === ref.toLowerCase())?.id ?? ref, (worker) => {
        focusOrcaWorker(lead, worker.id);
        whereTaskIsOpen(lead, () => ensureRightSidebarVisible("orca"));
        return done({ worker_id: worker.id });
      });
    },
    async send_to_worker(input) {
      const worker = find(input.target_session_id);
      if (!worker) return unknown(input.target_session_id, "NOT_FOUND");
      if (input.images) return failed(NOTHING_LOCAL, "INVALID_ARGS");
      const sent = await sendToOrcaWorkerWithRuntime(worker.id, String(input.message), input.delivery === "steer" ? "steer" : "queue", runtimeOf(lead, worker), "lead");
      if (!sent.ok) return failed(sent.message, "AGENT_NOT_READY");
      const queue = contents(find(worker.id) ?? worker);
      const own = queue.findIndex((item) => item.queued_message_id === sent.queuedMessageId);
      const earlier = queue.slice(0, Math.max(0, own)).filter((item) => item.source === "lead");
      return done({
        target_session_id: worker.sessionId,
        agent_kind: worker.engine,
        wake_kind: sent.wakeKind === "steered" ? "already-active" : sent.wakeKind,
        ...(sent.wakeKind === "steered" ? { steered: true } : {}),
        target_title: worker.label,
        ...(sent.queuedMessageId ? { queued_message_id: sent.queuedMessageId } : {}),
        ...(earlier.length > 0 ? { earlier_queued_messages: earlier } : {}),
        ...(sent.steerFallbackReason ? { steer_fallback_reason: sent.steerFallbackReason } : {}),
      });
    },
    async interrupt_worker(input) {
      const worker = find(input.target_session_id);
      if (!worker) return unknown(input.target_session_id, "NOT_FOUND");
      const { queuedMessageId, stopped } = await replaceOrcaTurn(worker.id, String(input.message), runtimeOf(lead, worker));
      return done({
        target_session_id: worker.sessionId,
        agent_kind: worker.engine,
        queued_message_id: queuedMessageId,
        stop_outcome: stopped ? "requested" : "no-active-turn",
        queue_paused: false,
      });
    },
    get_worker_queue_status(input) {
      if (input.worker_id) {
        return withWorker(input.worker_id, (worker) =>
          done({
            worker_id: worker.id,
            worker_session_id: worker.sessionId,
            status: worker.status,
            is_working: worker.status === "running",
            will_queue: worker.status === "running" || worker.queue.length > 0,
            queued_count: worker.queue.length,
            queue_paused: worker.queuePaused === true,
            queue: contents(worker),
          }),
        );
      }
      const queue = queuedMessagesBySession()[lead] ?? [];
      return done({
        worker_id: null,
        worker_session_id: lead,
        status: null,
        is_working: isSessionActivelyStreaming(lead),
        will_queue: isSessionActivelyStreaming(lead) || queue.length > 0,
        queued_count: queue.length,
        queue_paused: queuePausedBySession()[lead] === true,
        queue: queue.map((item, position) => ({
          queued_message_id: item.id,
          position,
          source: item.origin?.kind === "orca" ? "worker" : (item.origin?.kind ?? "user"),
          content: item.origin?.kind === "orca" ? bodyOf(item) : item.text,
          consuming: false,
        })),
      });
    },
    update_queued_message: (input) =>
      withWorker(input.worker_id, (worker) => {
        const id = String(input.queued_message_id);
        return queueOf(worker).update(id, String(input.message)) ?? done({ worker_id: worker.id, queued_message_id: id });
      }),
    cancel_queued_message: (input) =>
      withWorker(input.worker_id, (worker) => {
        const id = String(input.queued_message_id);
        return queueOf(worker).cancel(id) ?? done({ worker_id: worker.id, queued_message_id: id });
      }),
    merge_queued_messages: (input) =>
      withWorker(input.worker_id, (worker) => {
        const ids = input.queued_message_ids as string[];
        return queueOf(worker).merge(ids, String(input.message)) ?? done({ worker_id: worker.id, queued_message_id: ids[0] });
      }),
    async steer_queued_message(input) {
      const id = String(input.queued_message_id);
      if (!input.worker_id) {
        const queue = leadQueue(lead);
        const found = queue.find(id);
        if (queue.refused(found)) return found;
        await steerQueuedMessageAction(lead, id);
        const still = (queuedMessagesBySession()[lead] ?? []).some((item) => item.id === id);
        return done({ worker_id: null, queued_message_id: id, delivery: still ? "queued" : "steered", ...(still ? { reason: "INPUT_BOUNDARY_BUSY" } : {}) });
      }
      return withWorker(input.worker_id, async (worker) => {
        const queue = queueOf(worker);
        const found = queue.find(id);
        if (queue.refused(found)) return found;
        const { item, index } = found;
        queue.cancel(id);
        const sent = await sendToOrcaWorkerWithRuntime(worker.id, item.text, "steer", runtimeOf(lead, worker), "lead");
        if (!sent.ok) return failed(sent.message, "AGENT_NOT_READY");
        if (sent.wakeKind !== "queued") return done({ worker_id: worker.id, queued_message_id: id, delivery: "steered" });
        // Back to where it was, under the name it is known by.
        const rest = (find(worker.id)?.queue ?? []).filter((entry) => entry.id !== sent.queuedMessageId);
        updateWorkerById(worker.id, (w) => ({ ...w, queue: [...rest.slice(0, index), item, ...rest.slice(index)] }));
        return done({ worker_id: worker.id, queued_message_id: id, delivery: "queued", reason: "INPUT_BOUNDARY_BUSY" });
      });
    },
    move_queued_message(input) {
      const [id, position] = [String(input.queued_message_id), Number(input.position)];
      const moved = (workerId: string | null, at: ToolAnswer | number) => (typeof at === "number" ? done({ worker_id: workerId, queued_message_id: id, position: at }) : at);
      return input.worker_id ? withWorker(input.worker_id, (worker) => moved(worker.id, queueOf(worker).move(id, position))) : moved(null, leadQueue(lead).move(id, position));
    },
    update_worker: (input) =>
      withWorker(input.worker_id, (worker) => {
        const [role, label] = [input.role as string | undefined, input.label as string | undefined];
        if (!role && !label) return failed("role or label required", "INVALID_PARAMS");
        if (label && !LABEL.test(label)) return failed("label 只能包含字母、数字、-、_。", "INVALID_PARAMS");
        if (label && workersForLead(lead).some((other) => other.id !== worker.id && other.label.toLowerCase() === label.toLowerCase())) return failed(`label ${label} 已被使用。`, "DUPLICATE_LABEL");
        updateOrcaWorkerIdentity(worker.id, { role, label });
        return done({ worker_id: worker.id, role: role ?? worker.role, label: label ?? worker.label });
      }),
    idle_worker: (input) =>
      withWorker(input.worker_id, async (worker) => {
        if (worker.status === "running") return failed("worker 正在工作，不能设为 idle。要停下它请用 interrupt_worker 或 archive_worker。", "BUSY");
        if (worker.status === "idle") return failed("worker 已经是 idle。", "ALREADY_IDLE");
        await closeLiveAgent(worker.sessionId);
        updateWorkerById(worker.id, (w) => ({ ...w, status: "idle", idleSince: undefined }));
        return done({ worker_id: worker.id, instruction: "Worker is now idle. SDK 进程已关闭, 内存已释放。" });
      }),
    end_team() {
      if (!team()) return failed("当前 session 未开启协同模式, 无需结束。", "NOT_ENABLED");
      const ended = endOrcaTeam(lead);
      return ended.ok ? done({ instruction: "Workflow ended. All workers have been archived." }) : failed(ended.error, "WORKER_CANNOT_DISABLE");
    },
    archive_worker: (input) =>
      withWorker(input.worker_id, (worker) => {
        archiveOrcaWorker(worker.id);
        return done({ worker_id: worker.id, instruction: "Worker archived." });
      }),
    async list_available_models(input) {
      await modelsHere();
      const list = (engine: AgentEngine) =>
        input.agent && input.agent !== engine
          ? undefined
          : (capabilitiesByEngine()[engine]?.availableModels ?? []).map((model) => ({ id: model.id, label: model.label, tier: model.id.startsWith("codex/") ? "budget" : "standard" }));
      return done({ codex: list("codex"), claude_code: list("claude-code") });
    },
    get_workspace_info() {
      const current = team();
      return done({
        workflow: current && { workflow_id: current.id, lead_session_id: lead, status: current.status },
        ui_capacity: 1,
        worker_count: current ? workersForLead(lead).length : 0,
        workers: (current ? workersForLead(lead) : []).map((worker) => ({
          ...summary(worker),
          label: worker.label,
          role: worker.role,
          agent_kind: worker.engine,
          model: worker.model,
          effort: worker.effort ?? null,
          focused: worker.focused,
          working_dir: worker.worktreePath ? `${worker.workingDir ?? ""}/${worker.worktreePath}` : (worker.workingDir ?? ""),
          queued_count: worker.queue.length,
          queue_paused: worker.queuePaused === true,
        })),
      });
    },
    worker_status: (input) => withWorker(input.worker_id, (worker) => done(summary(worker))),
    read_worker: (input) =>
      withWorker(input.worker_id, (worker) =>
        done({
          ...summary(worker),
          result: worker.lastReply ?? "",
          turnError: worker.lastError ? { message: worker.lastError.message, createdAt: new Date(worker.lastError.at).toISOString() } : null,
        }),
      ),
  });
}

export const orcaLeadTools: ToolProvider = {
  name: "beatrice_orca",
  offer(conversation) {
    const { isOrcaWorkerSession, orcaTeamsByLead } = desktopToolsHost();
    const leads = orcaTeamsByLead()[conversation.sessionId]?.status === "active";
    if (isOrcaWorkerSession(conversation.sessionId) || (!conversation.tools.collab && !leads)) return null;
    return leads ? { instructions: LEAD_PROMPT } : {};
  },
  open: openTools,
};
