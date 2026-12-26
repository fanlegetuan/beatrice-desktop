/**
 * [INPUT]:  Codex runtime launch options, WebSocket transport, and user turns/approvals/interrupts.
 * [OUTPUT]: `startCodexRuntime` plus re-exported protocol/translator helpers (`buildCodexThreadParams`, `buildCodexTurnStartParams`, `buildCodexTurnSteerParams`, `buildCodexUserInputResponse`, `createCodexStreamTranslator`, `translateCodexNotification`).
 * [POS]:    `src/agent/` (deferred `codexRuntime` chunk).
 */
import {
  asRecord,
  buildCodexTurnSteerParams,
  buildCodexUserInputResponse,
  createCodexStreamTranslator,
  translateCodexNotification,
} from "./codexTranslator";
import {
  buildCodexApprovalReply,
  buildCodexThreadParams,
  buildCodexTurnStartParams,
  extractNotificationThreadId,
  extractNotificationTurnId,
  handleCodexIncomingRequest,
  isTighteningMode,
  type PendingCodexApproval,
} from "./codexProtocolParams";
import { createCodexChildSubagentTracker } from "./codexChildSubagents";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { recordClientLog, reportSilentError } from "../utils/diagnostics";
import type { AwbSessionCredentials, PermissionMode } from "../transport/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";
import {
  NdjsonParser,
  connectNodeSocketWithRefresh,
  type AgentApprovalResolution,
  type AgentEvent,
  type AgentRuntimeHandle,
} from "./types";
import { CODEX_ASK_USER_TOOL } from "./upstream/prompts";
import { CodexTurnUsage } from "./usage/turnUsage";
import { messageOf } from "../utils/errors";

const STEER_ACK_TIMEOUT_MS = 10_000;

interface PendingRpc {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}

export {
  buildCodexThreadParams,
  buildCodexTurnStartParams,
  buildCodexTurnSteerParams,
  buildCodexUserInputResponse,
  createCodexStreamTranslator,
  translateCodexNotification,
};

export async function startCodexRuntime(params: {
  creds: AwbSessionCredentials;
  getCreds?: () => AwbSessionCredentials | null;
  awbSessionId: string;
  cwd: string;
  model: string;
  permissionMode: PermissionMode;
  planMode?: boolean;
  resumeId?: string | null;
  forkSession?: boolean;
  resumeSessionAt?: string | null;
  effort?: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  configOverrides?: Record<string, unknown>;
  /** It works in a sandbox it cannot write in, and has no way to ask. */
  readOnly?: boolean;
  refreshToken?: RefreshTokenFn;
  connectSocket?: typeof connectNodeSocketWithRefresh;
  onEvent: (event: AgentEvent) => void;
}): Promise<AgentRuntimeHandle> {
  const pendingRpcs = new Map<number, PendingRpc>();
  const pendingApprovals = new Map<string, PendingCodexApproval>();
  let liveCreds = params.creds;
  let nextRpcId = 1;
  let connectSeq = 0;
  let initialConnected = false;
  let socket: BeatriceSocketHandle | null = null;
  let closed = false;
  let reconnecting = false;
  let threadId = params.resumeId ?? "";
  let pendingFork = Boolean(params.forkSession);
  let activeTurnId: string | null = null;
  let turnInFlight = false;
  let interruptRequestedBeforeTurnId = false;
  const ignoredTurnIds = new Set<string>();
  let currentPermissionMode = params.permissionMode;
  let currentPlanMode = Boolean(params.planMode) || params.permissionMode === "plan";
  let planCycleActive = false;
  let hadPlanMode = currentPlanMode;
  let planModeDefaultMarkerNeeded = false;
  let activeTurnIsPlanMode = false;
  let proposedPlanText = "";
  let planReviewSeq = 0;
  const usage = new CodexTurnUsage(params.model);
  const root = createCodexStreamTranslator(usage);
  const startTurnState = () => root.startTurn();

  const sendLine = async (payload: unknown): Promise<void> => {
    if (!socket || closed) throw new Error("Codex socket closed");
    // Upstream `awb-codex-transport.ts` sends one JSON frame per WS text message without trailing newline.
    await socket.sendText(JSON.stringify(payload));
  };

  // Codex /codex-app-server explicitly omits `"jsonrpc": "2.0"`.
  const rpcCall = <T = unknown>(
    method: string,
    rpcParams: Record<string, unknown>,
    opts?: { timeoutMs?: number; timeoutMessage?: string },
  ): Promise<T> => {
    const id = nextRpcId++;
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const clearTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };
      if (opts?.timeoutMs && opts.timeoutMs > 0) {
        timer = setTimeout(() => {
          pendingRpcs.delete(id);
          reject(new Error(opts.timeoutMessage ?? `Codex RPC timed out: ${method}`));
        }, opts.timeoutMs);
      }
      pendingRpcs.set(id, {
        resolve: (res) => {
          clearTimer();
          resolve(res as T);
        },
        reject: (err) => {
          clearTimer();
          reject(err);
        },
      });
      sendLine({ id, method, params: rpcParams }).catch((err) => {
        clearTimer();
        pendingRpcs.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  };

  const childTracker = createCodexChildSubagentTracker({
    getRootThreadId: () => threadId,
    isActive: () => !closed && Boolean(socket),
    rpcCall,
    onEvent: params.onEvent,
  });

  const handleIncoming = (frame: unknown) => {
    if (!frame || typeof frame !== "object") return;
    const obj = frame as Record<string, unknown>;

    if (typeof obj.id === "number" && !obj.method) {
      const pending = pendingRpcs.get(obj.id);
      if (!pending) return;
      pendingRpcs.delete(obj.id);
      if (obj.error && typeof obj.error === "object") {
        const err = obj.error as Record<string, unknown>;
        pending.reject(new Error(String(err.message ?? "Codex RPC error")));
      } else {
        pending.resolve(obj.result);
      }
      return;
    }

    if (typeof obj.method === "string" && obj.id !== undefined) {
      handleCodexIncomingRequest(obj, {
        threadId,
        readOnly: params.readOnly,
        currentPermissionMode,
        pendingApprovals,
        sendLine,
        onEvent: params.onEvent,
      });
      return;
    }

    if (typeof obj.method === "string") {
      const notifThreadId = extractNotificationThreadId(obj.params);
      // Route child/descendant thread notifications exclusively into Codex Subagent tracking
      // so they never collide with root turn state or get dropped by root activeTurnId filtering (`#25`).
      if (obj.method === "thread/started" && childTracker.handleThreadStarted(obj.params)) {
        return;
      }
      if (notifThreadId && threadId && notifThreadId !== threadId) {
        childTracker.handleChildNotification(notifThreadId, obj.method, obj.params);
        return;
      }

      const notifTurnId = extractNotificationTurnId(obj.params);
      const isTurnScoped =
        obj.method.startsWith("item/") ||
        obj.method === "turn/completed" ||
        obj.method === "turn/plan/updated" ||
        obj.method === "turn/diff/updated";
      if (obj.method === "turn/started" && notifTurnId) {
        if (interruptRequestedBeforeTurnId) {
          interruptRequestedBeforeTurnId = false;
          turnInFlight = false;
          activeTurnId = null;
          ignoredTurnIds.add(notifTurnId);
          void rpcCall("turn/interrupt", { threadId, turnId: notifTurnId }).catch((err) =>
            reportSilentError("agent.codexRuntime.deferredInterrupt", err),
          );
          return;
        }
        activeTurnId = notifTurnId;
        turnInFlight = true;
      } else if (notifTurnId && ignoredTurnIds.has(notifTurnId)) {
        if (obj.method === "turn/completed") {
          ignoredTurnIds.delete(notifTurnId);
        }
        return;
      } else if (isTurnScoped) {
        if (notifTurnId && activeTurnId && notifTurnId !== activeTurnId) {
          return;
        }
        if (!notifTurnId && !activeTurnId && (ignoredTurnIds.size > 0 || interruptRequestedBeforeTurnId)) {
          return;
        }
        if (obj.method === "turn/completed" && !turnInFlight && !activeTurnId) {
          return;
        }
      }
      // B13: Capture Codex proposed plan deltas & `item.type === "plan"` without duplicating into chat text.
      if (obj.method === "item/plan/delta") {
        const rp = (obj.params && typeof obj.params === "object" ? obj.params : {}) as Record<string, unknown>;
        if (typeof rp.delta === "string") proposedPlanText += rp.delta;
        return;
      }
      if (
        (obj.method === "item/started" || obj.method === "item/updated" || obj.method === "item/completed") &&
        obj.params &&
        typeof obj.params === "object"
      ) {
        const rp = obj.params as Record<string, unknown>;
        const item = rp.item && typeof rp.item === "object" ? (rp.item as Record<string, unknown>) : null;
        if (item && String(item.type ?? "") === "plan") {
          if (typeof item.text === "string" && item.text.length > 0) {
            proposedPlanText = item.text;
          }
          return;
        }
        if (item) childTracker.observeRootItem(obj.method, item);
      }
      let emitPlanReviewOnComplete: { turnId: string; plan: string } | null = null;
      if (obj.method === "turn/completed") {
        const turnObj =
          obj.params && typeof obj.params === "object" && (obj.params as Record<string, unknown>).turn
            ? ((obj.params as Record<string, unknown>).turn as Record<string, unknown>)
            : null;
        const turnFailed = turnObj?.status === "failed";
        if (!notifTurnId || notifTurnId === activeTurnId) {
          const capturedPlan = proposedPlanText.trim();
          const wasPlanTurn = activeTurnIsPlanMode;
          activeTurnIsPlanMode = false;
          proposedPlanText = "";
          if (!turnFailed && planCycleActive && wasPlanTurn) {
            if (capturedPlan) {
              emitPlanReviewOnComplete = {
                turnId: typeof turnObj?.id === "string" ? turnObj.id : (notifTurnId ?? "turn"),
                plan: capturedPlan,
              };
            } else {
              planCycleActive = false;
            }
          }
          activeTurnId = null;
          turnInFlight = false;
          interruptRequestedBeforeTurnId = false;
        }
      }
      if (emitPlanReviewOnComplete) {
        params.onEvent({
          type: "approval_request",
          requestId: `codex-plan-review:${emitPlanReviewOnComplete.turnId}:${++planReviewSeq}`,
          kind: "plan_review",
          toolName: "ExitPlanMode",
          commandOrPath: emitPlanReviewOnComplete.plan,
          reason: "Review proposed implementation plan",
          plan: emitPlanReviewOnComplete.plan,
        });
      }
      usage.observe(obj.method, obj.params);
      const speed = usage.takeSpeed();
      if (speed) params.onEvent({ type: "token_speed", speed });
      for (const ev of root.translate(obj.method, obj.params)) {
        params.onEvent(ev);
      }
    }
  };

  /** Tools the user has set up on the server could change something without asking: a conversation that only reads gets none of them. */
  const withoutConfiguredTools = async (): Promise<Record<string, unknown>> => {
    const { config } =
      (await rpcCall<{ config?: Record<string, unknown> } | null>(
        "config/read",
        { includeLayers: false },
        { timeoutMs: 20_000 },
      )) ?? {};
    const key = (name: string) => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name));
    const servers = Object.entries(asRecord(asRecord(config).mcp_servers)).filter(
      ([, server]) => asRecord(server).command || asRecord(server).url,
    );
    return Object.fromEntries([
      ...servers.map(([name]) => [`mcp_servers.${key(name)}.enabled`, false]),
      ...Object.keys(asRecord(asRecord(config).plugins)).map((name) => [`plugins.${key(name)}.enabled`, false]),
    ]);
  };

  const startThread = async (): Promise<void> => {
    const thread = buildCodexThreadParams({
      model: params.model,
      cwd: params.cwd,
      permissionMode: currentPermissionMode,
      awbSessionId: params.awbSessionId,
      fastMode: params.fastMode,
      userSystemPrompt: params.userSystemPrompt,
      configOverrides: params.readOnly
        ? { ...(await withoutConfiguredTools()), ...params.configOverrides }
        : params.configOverrides,
      readOnly: params.readOnly,
    });
    const res = await rpcCall<{ thread?: { id?: string } } | null>(
      "thread/start",
      { ...thread, ...(params.readOnly ? {} : { dynamicTools: [CODEX_ASK_USER_TOOL] }) },
      { timeoutMs: 30_000 },
    );
    threadId = String(res?.thread?.id ?? "");
  };

  const openAndHandshake = async (): Promise<void> => {
    const attemptSeq = ++connectSeq;
    const localParser = new NdjsonParser({
      onOverflow: () => {
        if (!closed) {
          params.onEvent({ type: "error", message: "Codex stream frame exceeded buffer limit" });
        }
      },
    });
    const connector = params.connectSocket ?? connectNodeSocketWithRefresh;
    let localSocket: BeatriceSocketHandle | null = null;
    const isCurrentAttempt = (): boolean =>
      !closed && attemptSeq === connectSeq && (localSocket === null || socket === localSocket);
    try {
      localSocket = await connector({
        creds: params.getCreds?.() ?? liveCreds,
        getCreds: params.getCreds,
        onCredsRefreshed: (next) => {
          liveCreds = next;
        },
        path: "/codex-app-server",
        refreshToken: params.refreshToken,
        onText: (chunk) => {
          if (!isCurrentAttempt()) return;
          for (const frame of localParser.push(chunk)) handleIncoming(frame);
        },
        onClose: (code, reason) => {
          if (!isCurrentAttempt()) return;
          if (localSocket && socket === localSocket) socket = null;
          for (const frame of localParser.flush()) handleIncoming(frame);
          for (const p of pendingRpcs.values()) p.reject(new Error("Codex WebSocket closed"));
          pendingRpcs.clear();
          pendingApprovals.clear();
          const droppedMidTurn = turnInFlight || Boolean(activeTurnId);
          turnInFlight = false;
          activeTurnId = null;
          interruptRequestedBeforeTurnId = false;
          if (closed || reconnecting || !initialConnected) {
            if (closed) params.onEvent({ type: "closed", reason: reason || "closed" });
            return;
          }
          recordClientLog("warn", "agent.connection", `Codex connection lost (${code} ${reason}), reconnecting`);
          reconnecting = true;
          void (async () => {
            for (let attempt = 1; attempt <= 3 && !closed; attempt += 1) {
              await new Promise((r) => setTimeout(r, attempt * 600));
              if (closed) break;
              try {
                await openAndHandshake();
                if (closed) break;
                reconnecting = false;
                if (droppedMidTurn) {
                  params.onEvent({
                    type: "error",
                    message: "Connection interrupted during turn and reconnected; retry to continue",
                  });
                }
                return;
              } catch {
                // Retry until exhausted
              }
            }
            reconnecting = false;
            closed = true;
            recordClientLog("error", "agent.connection", "Codex connection could not be restored");
            params.onEvent({ type: "closed", reason: reason || "disconnected" });
          })();
        },
        onError: (err) => {
          if (!isCurrentAttempt()) return;
          if (!reconnecting && !closed) params.onEvent({ type: "error", message: err.message });
        },
      });
      if (closed) {
        await localSocket.close().catch(() => {
          // Socket may already be closed during abort/teardown.
        });
        throw new Error("Codex socket closed during connect");
      }
      socket = localSocket;

      await rpcCall(
        "initialize",
        {
          clientInfo: { name: "beatrice-nsh", title: "Beatrice", version: "0.1.0" },
          capabilities: { experimentalApi: true },
        },
        { timeoutMs: 20_000 },
      );
      if (closed) {
        throw new Error("Codex socket closed during initialize");
      }

      if (threadId && pendingFork) {
        pendingFork = false;
        const baseParams = buildCodexThreadParams({
          threadId,
          model: params.model,
          cwd: params.cwd,
          permissionMode: currentPermissionMode,
          awbSessionId: params.awbSessionId,
          fastMode: params.fastMode,
          userSystemPrompt: params.userSystemPrompt,
          configOverrides: params.configOverrides,
          readOnly: params.readOnly,
        });
        const res = await rpcCall<{ thread?: { id?: string } } | null>(
          "thread/fork",
          {
            ...baseParams,
            ...(params.resumeSessionAt
              ? { lastTurnId: params.resumeSessionAt, excludeTurns: true }
              : { persistExtendedHistory: true }),
          },
          { timeoutMs: 30_000 },
        );
        threadId = String(res?.thread?.id ?? threadId);
        hadPlanMode = true;
        planModeDefaultMarkerNeeded = true;
      } else if (threadId) {
        try {
          const res = await rpcCall<{ thread?: { id?: string } } | null>(
            "thread/resume",
            buildCodexThreadParams({
              threadId,
              model: params.model,
              cwd: params.cwd,
              permissionMode: currentPermissionMode,
              awbSessionId: params.awbSessionId,
              fastMode: params.fastMode,
              userSystemPrompt: params.userSystemPrompt,
              configOverrides: params.configOverrides,
              readOnly: params.readOnly,
            }),
            { timeoutMs: 30_000 },
          );
          threadId = String(res?.thread?.id ?? threadId);
          // Resumed thread may have ended in sticky Plan mode; ensure next turn resets collaborationMode cleanly.
          hadPlanMode = true;
          planModeDefaultMarkerNeeded = true;
        } catch (err) {
          // Codex's proof that no turn was ever stored in this thread, as when the first one is stopped
          // early. There is nothing to resume; any other failure must not cost the conversation.
          const message = err instanceof Error ? err.message.trim() : "";
          if (message !== `no rollout found for thread id ${threadId}`) throw err;
          await startThread();
        }
      } else {
        await startThread();
      }
      if (closed) {
        throw new Error("Codex socket closed during thread init");
      }

      params.onEvent({
        type: "session_ready",
        serverSessionId: params.awbSessionId,
        resumeId: threadId || params.resumeId || null,
      });
    } catch (err) {
      if (localSocket) {
        if (socket === localSocket) socket = null;
        await localSocket.close().catch(() => {
          // Best-effort cleanup of failed socket before rethrowing.
        });
      }
      throw err;
    }
  };

  /** Codex takes a skill as a part of its own; its name in the text would only be text. */
  const skillCalledIn = async (
    text: string,
  ): Promise<{ skill: { name: string; path: string }; rest: string } | null> => {
    const [, name, rest = ""] = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text.trim()) ?? [];
    if (!name || params.readOnly) return null;
    interface Skill {
      name: string;
      path: string;
      enabled?: boolean;
      interface?: { defaultPrompt?: string };
    }
    const listed = await rpcCall<{ data?: Array<{ cwd?: string; skills?: Skill[] }> } | null>(
      "skills/list",
      { cwds: [params.cwd], forceReload: false, perCwdExtraUserRoots: null },
      { timeoutMs: 20_000 },
    ).catch((err) => {
      reportSilentError("agent.codexRuntime.skills", err);
      return null;
    });
    const skills = (listed?.data?.find((entry) => entry.cwd === params.cwd) ?? listed?.data?.[0])?.skills ?? [];
    const skill = skills.find((entry) => entry.enabled !== false && entry.name.toLowerCase() === name.toLowerCase());
    return skill
      ? { skill: { name: skill.name, path: skill.path }, rest: rest.trim() || skill.interface?.defaultPrompt?.trim() || "" }
      : null;
  };

  try {
    await openAndHandshake();
    initialConnected = true;
  } catch (err) {
    closed = true;
    connectSeq += 1;
    throw err;
  }

  return {
    engine: "codex",
    appliedModel: params.model,
    async send(text: string, imagePaths: readonly string[] = []): Promise<void> {
      const planThisTurn = currentPlanMode || planCycleActive || currentPermissionMode === "plan";
      const markerNeededForTurn = planModeDefaultMarkerNeeded;
      if (planThisTurn) {
        hadPlanMode = true;
        planCycleActive = true;
        planModeDefaultMarkerNeeded = true;
      } else if (hadPlanMode && planModeDefaultMarkerNeeded) {
        planModeDefaultMarkerNeeded = false;
      }
      activeTurnIsPlanMode = planThisTurn;
      proposedPlanText = "";
      startTurnState();
      if (planThisTurn && currentPlanMode) {
        // One-shot arming: consume armed plan toggle once dispatched while keeping `planCycleActive` until review finishes.
        currentPlanMode = false;
        params.onEvent({ type: "plan_mode_changed", enabled: false });
      }
      turnInFlight = true;
      activeTurnId = null;
      interruptRequestedBeforeTurnId = false;
      let res: { turn?: { id?: string } } | null;
      try {
        const called = await skillCalledIn(text);
        res = await rpcCall<{ turn?: { id?: string } } | null>(
          "turn/start",
          buildCodexTurnStartParams({
            threadId,
            text: called ? called.rest : text,
            skill: called?.skill,
            readOnly: params.readOnly,
            imagePaths: imagePaths.map((p) => (p.startsWith("/") ? p : `${params.cwd.replace(/\/+$/, "")}/${p}`)),
            cwd: params.cwd,
            model: params.model,
            permissionMode: currentPermissionMode,
            planMode: planThisTurn,
            effort: params.effort,
            fastMode: params.fastMode,
            userSystemPrompt: params.userSystemPrompt,
            hadPlanMode,
            planModeDefaultMarkerNeeded: markerNeededForTurn,
          }),
          { timeoutMs: 60_000 },
        );
      } catch (err) {
        turnInFlight = false;
        activeTurnIsPlanMode = false;
        interruptRequestedBeforeTurnId = false;
        throw err;
      }
      const startedId = res?.turn?.id ? String(res.turn.id) : null;
      if (startedId) {
        if (interruptRequestedBeforeTurnId) {
          interruptRequestedBeforeTurnId = false;
          turnInFlight = false;
          activeTurnId = null;
          ignoredTurnIds.add(startedId);
          void rpcCall("turn/interrupt", { threadId, turnId: startedId }, { timeoutMs: 20_000 }).catch((err) =>
            reportSilentError("agent.codexRuntime.deferredInterrupt", err),
          );
        } else if (turnInFlight && !ignoredTurnIds.has(startedId)) {
          activeTurnId = startedId;
        }
      }
    },
    async compact(): Promise<void> {
      if (closed || !socket || !threadId) {
        throw new Error("Codex thread not ready for compaction");
      }
      turnInFlight = true;
      await rpcCall("thread/compact/start", { threadId }, { timeoutMs: 60_000 });
    },
    async steer(text: string): Promise<void> {
      if (closed || !socket || !activeTurnId) {
        throw new Error("No active Codex turn to steer");
      }
      const expectedTurnId = activeTurnId;
      try {
        await rpcCall("turn/steer", buildCodexTurnSteerParams(threadId, expectedTurnId, text), {
          timeoutMs: STEER_ACK_TIMEOUT_MS,
          timeoutMessage: "STEER_UNCERTAIN: Codex turn/steer timed out",
        });
      } catch (err) {
        const msg = messageOf(err);
        if (/expectedTurnId|no active turn|turn.*not.*active/i.test(msg)) {
          throw new Error("No active Codex turn to steer");
        }
        throw err;
      }
    },
    async interrupt(): Promise<void> {
      if (activeTurnId) {
        const tid = activeTurnId;
        ignoredTurnIds.add(tid);
        activeTurnId = null;
        turnInFlight = false;
        interruptRequestedBeforeTurnId = false;
        await rpcCall("turn/interrupt", { threadId, turnId: tid }, { timeoutMs: 20_000 });
        return;
      }
      if (turnInFlight) {
        interruptRequestedBeforeTurnId = true;
      }
    },
    async setPermissionMode(mode: PermissionMode): Promise<void> {
      if (mode === currentPermissionMode) return;
      const tightening = isTighteningMode(currentPermissionMode, mode);
      currentPermissionMode = mode;
      if (mode === "plan") {
        currentPlanMode = true;
        hadPlanMode = true;
      }
      if (tightening && activeTurnId) {
        await rpcCall("turn/interrupt", { threadId, turnId: activeTurnId }, { timeoutMs: 20_000 }).catch((err) =>
          reportSilentError("agent.codexRuntime#2", err),
        );
      }
    },
    async setPlanMode(enabled: boolean): Promise<void> {
      currentPlanMode = enabled;
      if (enabled) {
        hadPlanMode = true;
      } else {
        planCycleActive = false;
      }
    },
    async resolveApproval(requestId: string, resolution: AgentApprovalResolution): Promise<void> {
      const meta = pendingApprovals.get(requestId);
      if (!meta) return;
      pendingApprovals.delete(requestId);
      await sendLine({ id: meta.rpcId, result: buildCodexApprovalReply(meta, resolution) });
    },
    async stopTask(taskId: string): Promise<void> {
      await childTracker.stopTask(taskId);
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      connectSeq += 1;
      const activeSocket = socket;
      socket = null;
      for (const p of pendingRpcs.values()) p.reject(new Error("Codex WebSocket closed"));
      pendingRpcs.clear();
      pendingApprovals.clear();
      await activeSocket?.close().catch((err) => reportSilentError("agent.codexRuntime#3", err));
    },
  };
}
