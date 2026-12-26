/**
 * [INPUT]:  Codex child/descendant thread notifications, collab spawn tool items, and stopTask requests.
 * [OUTPUT]: `createCodexChildSubagentTracker` isolating child subagent lifecycle, token/tool telemetry, and task stopping from root turns.
 * [POS]:    `src/agent/` (deferred `codexRuntime` chunk).
 */
import {
  extractCodexChildToolName,
  extractCollabReceiverIds,
  resolveCollabSpawnStatus,
  summarizeCollabSpawnTitle,
} from "./codexTranslator";
import { extractNotificationTurnId } from "./codexProtocolParams";
import { reportSilentError } from "../utils/diagnostics";
import type { AgentEvent } from "./types";

interface CodexChildSubagentState {
  taskId: string;
  childThreadId: string;
  liveTurnId: string | null;
  status: "running" | "completed" | "failed" | "stopped";
  totalTokens: number;
  toolUses: number;
  seenToolItemIds: Set<string>;
  lastToolName?: string;
  model?: string;
  agentName?: string;
  title: string;
  prompt?: string;
  startedAtMs: number;
}

export interface CodexChildSubagentTrackerDeps {
  getRootThreadId: () => string;
  isActive: () => boolean;
  rpcCall: <T = unknown>(
    method: string,
    rpcParams: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ) => Promise<T>;
  onEvent: (event: AgentEvent) => void;
}

export function createCodexChildSubagentTracker(deps: CodexChildSubagentTrackerDeps) {
  const childSubagentsByThread = new Map<string, CodexChildSubagentState>();
  const childThreadsByTaskId = new Map<string, Set<string>>();
  const earlyChildNotifs = new Map<string, Array<{ method: string; params: unknown }>>();

  const emitChildTaskUpdate = (child: CodexChildSubagentState): void => {
    const durationMs = Math.max(0, Date.now() - child.startedAtMs);
    deps.onEvent({
      type: "agent_task_update",
      update: {
        provider: "codex",
        taskId: child.taskId,
        parentToolUseId: child.taskId,
        taskType: "local_agent",
        status: child.status,
        title: child.agentName || child.title,
        agentName: child.agentName,
        model: child.model,
        description: child.prompt,
        lastToolName: child.lastToolName,
        usage: {
          totalTokens: child.totalTokens > 0 ? child.totalTokens : undefined,
          toolUses: child.toolUses > 0 ? child.toolUses : undefined,
          durationMs: durationMs > 0 ? durationMs : undefined,
        },
      },
    });
  };

  const applyChildNotification = (
    child: CodexChildSubagentState,
    method: string,
    rawParams: unknown,
  ): void => {
    const p = (rawParams && typeof rawParams === "object" ? rawParams : {}) as Record<string, unknown>;
    if (method === "thread/started" && p.thread && typeof p.thread === "object") {
      const thr = p.thread as Record<string, unknown>;
      const nick = typeof thr.agentNickname === "string" ? thr.agentNickname.trim() : "";
      const mdl = typeof thr.model === "string" ? thr.model.trim() : "";
      if (nick) child.agentName = nick;
      if (mdl) child.model = mdl;
      emitChildTaskUpdate(child);
      return;
    }
    if (method === "turn/started") {
      const turnId = extractNotificationTurnId(p);
      if (turnId) child.liveTurnId = turnId;
      child.status = "running";
      emitChildTaskUpdate(child);
      return;
    }
    if (method === "item/started" || method === "item/updated" || method === "item/completed") {
      const item = p.item && typeof p.item === "object" ? (p.item as Record<string, unknown>) : null;
      if (!item) return;
      const toolName = extractCodexChildToolName(item);
      if (toolName) {
        const itemId = String(item.id ?? `${toolName}-${child.toolUses}`);
        if (!child.seenToolItemIds.has(itemId)) {
          child.seenToolItemIds.add(itemId);
          child.toolUses += 1;
        }
        child.lastToolName = toolName;
        emitChildTaskUpdate(child);
      }
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const tu =
        p.tokenUsage && typeof p.tokenUsage === "object"
          ? (p.tokenUsage as Record<string, unknown>)
          : null;
      const total =
        tu?.total && typeof tu.total === "object"
          ? (tu.total as Record<string, unknown>)
          : tu?.last && typeof tu.last === "object"
            ? (tu.last as Record<string, unknown>)
            : null;
      if (total) {
        const totalTokens = Number(total.totalTokens ?? 0);
        const computed =
          totalTokens > 0
            ? totalTokens
            : Number(total.inputTokens ?? 0) +
              Number(total.outputTokens ?? 0) +
              Number(total.cachedInputTokens ?? 0) +
              Number(total.cacheWriteInputTokens ?? 0);
        if (Number.isFinite(computed) && computed > child.totalTokens) {
          child.totalTokens = computed;
          emitChildTaskUpdate(child);
        }
      }
      return;
    }
    if (method === "turn/completed") {
      const turn = p.turn && typeof p.turn === "object" ? (p.turn as Record<string, unknown>) : null;
      const st = String(turn?.status ?? "completed").toLowerCase();
      child.liveTurnId = null;
      child.status = st === "failed" ? "failed" : st === "interrupted" ? "stopped" : "completed";
      emitChildTaskUpdate(child);
      return;
    }
    if (method === "error" && !p.willRetry) {
      child.liveTurnId = null;
      child.status = "failed";
      emitChildTaskUpdate(child);
    }
  };

  const registerCodexChildThread = (opts: {
    taskId: string;
    childThreadId: string;
    title: string;
    model?: string;
    prompt?: string;
    agentName?: string;
    initialStatus?: "running" | "completed" | "failed" | "stopped";
  }): void => {
    const cid = opts.childThreadId.trim();
    if (!cid || cid === deps.getRootThreadId()) return;
    let existing = childSubagentsByThread.get(cid);
    const isNew = !existing;
    if (!existing) {
      existing = {
        taskId: opts.taskId,
        childThreadId: cid,
        liveTurnId: null,
        status: opts.initialStatus ?? "running",
        totalTokens: 0,
        toolUses: 0,
        seenToolItemIds: new Set<string>(),
        model: opts.model,
        agentName: opts.agentName,
        title: opts.title,
        prompt: opts.prompt,
        startedAtMs: Date.now(),
      };
      childSubagentsByThread.set(cid, existing);
    } else {
      if (opts.model && !existing.model) existing.model = opts.model;
      if (opts.agentName) existing.agentName = opts.agentName;
      if (opts.prompt && !existing.prompt) existing.prompt = opts.prompt;
      if (opts.initialStatus && opts.initialStatus !== "running" && existing.status === "running") {
        existing.status = opts.initialStatus;
      }
    }
    let set = childThreadsByTaskId.get(existing.taskId);
    if (!set) {
      set = new Set<string>();
      childThreadsByTaskId.set(existing.taskId, set);
    }
    set.add(cid);

    const buffered = earlyChildNotifs.get(cid);
    if (buffered && buffered.length > 0) {
      earlyChildNotifs.delete(cid);
      for (const entry of buffered) {
        applyChildNotification(existing, entry.method, entry.params);
      }
    }

    if (isNew && !existing.agentName && deps.isActive()) {
      const target = existing;
      void deps
        .rpcCall<{ thread?: { agentNickname?: string; model?: string } } | null>(
          "thread/read",
          { threadId: cid, includeTurns: false },
          { timeoutMs: 8_000 },
        )
        .then((res) => {
          if (!deps.isActive()) return;
          const nick = typeof res?.thread?.agentNickname === "string" ? res.thread.agentNickname.trim() : "";
          const mdl = typeof res?.thread?.model === "string" ? res.thread.model.trim() : "";
          let dirty = false;
          if (nick && target.agentName !== nick) {
            target.agentName = nick;
            dirty = true;
          }
          if (mdl && !target.model) {
            target.model = mdl;
            dirty = true;
          }
          if (dirty) emitChildTaskUpdate(target);
        })
        .catch(() => {
          // Best-effort nickname hydration; ignore unsupported older codex servers
        });
    }
  };

  return {
    /** Returns true when `thread/started` belongs to a child thread and has been consumed. */
    handleThreadStarted(rawParams: unknown): boolean {
      if (!rawParams || typeof rawParams !== "object") return false;
      const thr = (rawParams as Record<string, unknown>).thread;
      if (!thr || typeof thr !== "object") return false;
      const tObj = thr as Record<string, unknown>;
      const cid = typeof tObj.id === "string" ? tObj.id.trim() : "";
      const rootThreadId = deps.getRootThreadId();
      const parentId = typeof tObj.parentThreadId === "string" ? tObj.parentThreadId.trim() : "";
      if (!cid || cid === rootThreadId) return false;
      const existingChild = childSubagentsByThread.get(cid);
      if (existingChild) {
        applyChildNotification(existingChild, "thread/started", rawParams);
      } else if (parentId && parentId === rootThreadId) {
        registerCodexChildThread({
          taskId: `codex-child-${cid}`,
          childThreadId: cid,
          title:
            (typeof tObj.agentNickname === "string" && tObj.agentNickname.trim()) ||
            `Subagent ${cid.slice(0, 6)}`,
          agentName: typeof tObj.agentNickname === "string" ? tObj.agentNickname.trim() || undefined : undefined,
          model: typeof tObj.model === "string" ? tObj.model.trim() || undefined : undefined,
        });
        const created = childSubagentsByThread.get(cid);
        if (created) emitChildTaskUpdate(created);
      } else {
        const buf = earlyChildNotifs.get(cid) ?? [];
        if (buf.length < 64) buf.push({ method: "thread/started", params: rawParams });
        earlyChildNotifs.set(cid, buf);
      }
      return true;
    },

    handleChildNotification(notifThreadId: string, method: string, rawParams: unknown): void {
      const child = childSubagentsByThread.get(notifThreadId);
      if (child) {
        applyChildNotification(child, method, rawParams);
      } else {
        const buf = earlyChildNotifs.get(notifThreadId) ?? [];
        if (buf.length < 64) buf.push({ method, params: rawParams });
        earlyChildNotifs.set(notifThreadId, buf);
      }
    },

    observeRootItem(method: string, item: Record<string, unknown>): void {
      const itemType = String(item.type ?? "");
      if (itemType === "collabAgentToolCall") {
        const tool = String(item.tool ?? "").trim().toLowerCase();
        const receiverIds = extractCollabReceiverIds(item);
        if (tool.startsWith("spawn") && receiverIds.length > 0) {
          const taskId = String(item.id ?? `cx-collab-${Date.now()}`);
          const model = typeof item.model === "string" && item.model.trim() ? item.model.trim() : undefined;
          const prompt = typeof item.prompt === "string" && item.prompt.trim() ? item.prompt.trim() : undefined;
          const title = summarizeCollabSpawnTitle(item, receiverIds);
          const initialStatus = resolveCollabSpawnStatus(method, item, receiverIds);
          for (const cid of receiverIds) {
            registerCodexChildThread({
              taskId,
              childThreadId: cid,
              title,
              model,
              prompt,
              initialStatus,
            });
          }
        }
      } else if (itemType === "subAgentActivity") {
        const kind = String(item.kind ?? "").toLowerCase();
        const childId = typeof item.agentThreadId === "string" ? item.agentThreadId.trim() : "";
        if (kind === "started" && childId) {
          const taskId = String(item.id ?? `cx-sub-${childId}`);
          const model = typeof item.model === "string" && item.model.trim() ? item.model.trim() : undefined;
          registerCodexChildThread({
            taskId,
            childThreadId: childId,
            title: summarizeCollabSpawnTitle(item, [childId]),
            model,
          });
        }
      }
    },

    async stopTask(taskId: string): Promise<void> {
      const childIds = childThreadsByTaskId.get(taskId);
      if (!childIds || childIds.size === 0) return;
      for (const cid of childIds) {
        const child = childSubagentsByThread.get(cid);
        if (!child) continue;
        const tid = child.liveTurnId;
        child.liveTurnId = null;
        child.status = "stopped";
        emitChildTaskUpdate(child);
        if (tid && deps.isActive()) {
          await deps.rpcCall("turn/interrupt", { threadId: cid, turnId: tid }).catch((err) =>
            reportSilentError("agent.codexRuntime.stopTask", err),
          );
        }
      }
    },
  };
}
