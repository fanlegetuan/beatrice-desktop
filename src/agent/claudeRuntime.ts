import { CLAUDE_ROUTING_SETTINGS, CLAUDE_TOOL_GUARDS } from "./claudeEnvironment";
import { claudeModelWindow } from "./claudeModelWindow";
import {
  createClaudeStreamTranslator,
  normalizeAskQuestions,
  summarizeInput,
  translateClaudeEvent,
} from "./claudeTranslator";
import { REVIEW_SENSITIVE_CREDENTIAL_GLOB_PATTERNS } from "./upstream/sensitivePaths";
import { approvesItselfForClaude } from "./desktop/approval";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { recordClientLog, reportSilentError } from "../utils/diagnostics";
import type { AwbSessionCredentials, PermissionMode } from "../transport/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";
import {
  DEFAULT_AWB_CLAUDE_BIN,
  NdjsonParser,
  connectNodeSocketWithRefresh,
  type AgentApprovalResolution,
  type AgentEvent,
  type AgentRuntimeHandle,
  type AskUserQuestionItem,
  type RewindFilesResult,
  type ModelPicture,
} from "./types";
import { messageOf } from "../utils/errors";

const PROTOCOL_VERSION = 6;

interface PendingRpc {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}

interface PendingApprovalMeta {
  rpcId: number | string;
  kind: "permission" | "ask_user_question" | "plan_review";
  /** SDK permission rules that would stop this tool from asking again. */
  suggestions?: unknown[];
}

/** Error frame from cc-mgr; `code` is one of the protocol's `RpcErrorCode` values. */
class ClaudeRpcError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "ClaudeRpcError";
  }
}

const rpcErrorCode = (err: unknown): string => (err instanceof ClaudeRpcError ? err.code : "");

/** Upstream `remote-query.ts` `RECONNECT_BACKOFF_MS`. */
const DEFAULT_RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000];
let reconnectBackoffMs: readonly number[] = DEFAULT_RECONNECT_BACKOFF_MS;

export function setClaudeReconnectBackoffForTesting(delays?: readonly number[]): void {
  reconnectBackoffMs = delays ?? DEFAULT_RECONNECT_BACKOFF_MS;
}

const RPC_TIMEOUT_MS = 15_000;
/** `session/kill` waits for the SDK process to exit (watchdog 10s + grace 5s). */
const KILL_RPC_TIMEOUT_MS = 25_000;

interface SessionListEntry {
  sessionId: string;
  sdkSessionId?: string;
  model?: string;
  lastSeq?: number;
  alive?: boolean;
  turnActive?: boolean;
  killing?: boolean;
}

/** SDK user messages need a real UUID: it doubles as the file-checkpoint id used by rewind. */
function newMessageUuid(): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16));
  hex[12] = 4;
  hex[16] = (hex[16] & 0x3) | 0x8;
  const s = hex.map((n) => n.toString(16)).join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export {
  DEFAULT_AWB_CLAUDE_BIN,
  createClaudeStreamTranslator,
  normalizeAskQuestions,
  translateClaudeEvent,
};
function mapSdkPermissionMode(mode: PermissionMode): string {
  return mode;
}


export interface ClaudeQueryStartInput {
  awbSessionId: string;
  cwd: string;
  model: string;
  /** Tokens the model holds, if the server says so. */
  contextWindow?: number;
  permissionMode: PermissionMode;
  /** The user's own mode, when `permissionMode` is temporarily `plan`. */
  hostPermissionMode?: PermissionMode;
  planMode?: boolean;
  resumeId?: string | null;
  forkSession?: boolean;
  resumeSessionAt?: string | null;
  effort?: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  env?: Record<string, string>;
  autoMemoryEnabled?: boolean;
  mcpServers?: Record<string, Record<string, unknown>>;
  disallowedTools?: readonly string[];
  /** The models there are, as Claude Code names them. */
  availableModels?: readonly string[];
  /** Folders of plugins on the server. Claude Code does not look for them itself. */
  pluginPaths?: readonly string[];
  /** Set for a conversation that only reads: nothing but these runs, and settings of the project do not apply. */
  readingTools?: readonly string[];
  pathToClaudeCodeExecutable?: string | null;
}

/** Build verified `/cc-mgr` `query/start` payload matching maker-cc-manager QueryStartParams & flag-settings.ts. */
export function buildClaudeQueryStartParams(input: ClaudeQueryStartInput): Record<string, unknown> {
  const promptAppend = input.userSystemPrompt?.trim();
  // Mirrors upstream `claude-code/index.ts` remote start params. The daemon adds no defaults, and the
  // SDK alone would skip CLAUDE.md, project settings and installed skills.
  const extraOptions: Record<string, unknown> = {
    includePartialMessages: true,
    settingSources: input.readingTools ? [] : ["user", "project", "local"],
    // Fixes at launch whether a running session may later switch to full access.
    allowDangerouslySkipPermissions: !input.readingTools,
    thinking: { type: "adaptive", display: "summarized" },
  };
  const claudeExecutable = input.pathToClaudeCodeExecutable?.trim();
  if (claudeExecutable) {
    extraOptions.pathToClaudeCodeExecutable = claudeExecutable;
  }
  if (input.effort && input.effort.trim()) {
    extraOptions.effort = input.effort.trim();
  }
  extraOptions.settings = {
    showThinkingSummaries: true,
    // A user-level helper would override the subscription login the node provides.
    apiKeyHelper: "",
    attribution: { commit: "", pr: "" },
    ...(input.fastMode === true ? { fastMode: true } : {}),
    ...(input.autoMemoryEnabled !== undefined
      ? { autoMemoryEnabled: input.autoMemoryEnabled, autoDreamEnabled: input.autoMemoryEnabled }
      : {}),
    ...(input.availableModels?.length ? { availableModels: [...input.availableModels] } : {}),
    ...CLAUDE_ROUTING_SETTINGS,
    ...(input.readingTools ? { permissions: { deny: REVIEW_SENSITIVE_CREDENTIAL_GLOB_PATTERNS.map((pattern) => `Read(${pattern})`) } } : {}),
  };
  if (input.pluginPaths?.length) extraOptions.plugins = input.pluginPaths.map((path) => ({ type: "local", path }));
  const { model, env } = claudeModelWindow(input.model, input.contextWindow);
  const hasMcp = Boolean(input.mcpServers && Object.keys(input.mcpServers).length > 0);
  return {
    sessionId: input.awbSessionId,
    awbSessionId: input.awbSessionId,
    ...(input.resumeId ? { resumeSdkSessionId: input.resumeId } : {}),
    ...(input.forkSession ? { forkSession: true } : {}),
    ...(input.resumeSessionAt ? { resumeSessionAt: input.resumeSessionAt } : {}),
    cwd: input.cwd,
    env: { ...input.env, ...env },
    model,
    permissionMode: mapSdkPermissionMode(input.permissionMode),
    hostPermissionMode: input.hostPermissionMode ?? input.permissionMode,
    interactive: true,
    enableFileCheckpointing: true,
    captureFileChanges: !input.readingTools,
    toolGuards: CLAUDE_TOOL_GUARDS.map((guard) => ({ ...guard })),
    ...(input.readingTools ? { allowedTools: [...input.readingTools] } : {}),
    ...(hasMcp ? { mcpServers: input.mcpServers } : {}),
    ...(input.disallowedTools?.length ? { disallowedTools: [...input.disallowedTools] } : {}),
    systemPrompt: { type: "preset", preset: "claude_code", ...(promptAppend ? { append: promptAppend } : {}) },
    extraOptions,
  };
}

/** Build verified `/cc-mgr` mid-turn steering `query/send` payload (no interrupt, parent_tool_use_id: null). */
export function buildClaudeSteerParams(sessionId: string, text: string, uuid?: string, pictures: readonly ModelPicture[] = []): Record<string, unknown> {
  return {
    sessionId,
    message: {
      type: "user",
      message: {
        role: "user",
        // Upstream `toClaudeSdkContent`: the pictures come first.
        content: pictures.length
          ? [...pictures.map(({ mediaType, data }) => ({ type: "image", source: { type: "base64", media_type: mediaType, data } })), { type: "text", text }]
          : text,
      },
      parent_tool_use_id: null,
      uuid: uuid ?? newMessageUuid(),
    },
  };
}

/** Build verified `/cc-mgr` `approval/request` response matching maker-cc-manager ApprovalRequestResult. */
export function buildClaudeApprovalResponse(
  kind: "permission" | "ask_user_question" | "plan_review",
  resolution: AgentApprovalResolution,
  suggestions?: unknown[],
): Record<string, unknown> {
  if (kind === "ask_user_question") {
    return {
      kind: "ask_user_question",
      answers: resolution.answers ?? {},
    };
  }
  const allow = resolution.behavior === "allow" || resolution.behavior === "allow_session";
  if (kind === "plan_review") {
    return {
      kind: "plan_review",
      behavior: allow ? "allow" : "deny",
      ...(resolution.editedPlan !== undefined ? { editedPlan: resolution.editedPlan } : {}),
      ...(resolution.reason ? { reason: resolution.reason } : {}),
      ...(resolution.dismissed ? { dismissed: true } : {}),
    };
  }
  // "Allow for this session" only sticks if the SDK is given the rule to remember.
  const sessionRules =
    resolution.behavior === "allow_session"
      ? (suggestions ?? [])
          .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
          .map((s) => ({ ...s, destination: "session" }))
      : [];
  return {
    kind: "permission",
    behavior: allow ? "allow" : "deny",
    ...(sessionRules.length > 0 ? { permissionUpdates: sessionRules } : {}),
    ...(resolution.reason ? { reason: resolution.reason } : {}),
  };
}

/** Build verified `/cc-mgr` `query/rewindFiles` params. */
export function buildClaudeRewindParams(
  sessionId: string,
  userUuid: string,
  dryRun: boolean,
): Record<string, unknown> {
  return { sessionId, userUuid, dryRun };
}

export async function startClaudeRuntime(params: {
  creds: AwbSessionCredentials;
  getCreds?: () => AwbSessionCredentials | null;
  awbSessionId: string;
  cwd: string;
  model: string;
  contextWindow?: number;
  permissionMode: PermissionMode;
  planMode?: boolean;
  resumeId?: string | null;
  forkSession?: boolean;
  resumeSessionAt?: string | null;
  effort?: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  env?: Record<string, string>;
  autoMemoryEnabled?: boolean;
  mcpServers?: Record<string, Record<string, unknown>>;
  disallowedTools?: readonly string[];
  availableModels?: readonly string[];
  pluginPaths?: readonly string[];
  readingTools?: readonly string[];
  pathToClaudeCodeExecutable?: string | null;
  refreshToken?: RefreshTokenFn;
  connectSocket?: typeof connectNodeSocketWithRefresh;
  /** Answers what the agent asks of this computer; `undefined` for other requests. */
  onDesktopRequest?: (method: string, requestParams: Record<string, unknown>) => Promise<unknown> | undefined;
  onEvent: (event: AgentEvent) => void;
}): Promise<AgentRuntimeHandle> {
  const pendingRpcs = new Map<number, PendingRpc>();
  const pendingApprovals = new Map<string, PendingApprovalMeta>();
  let liveCreds = params.creds;
  let nextRpcId = 1;
  let connectSeq = 0;
  let initialConnected = false;
  let socket: BeatriceSocketHandle | null = null;
  let closing = false;
  let closed = false;
  let closedEmitted = false;
  /** SDK session to resume. A fork gets its own id, so the source id must not be reported as ours. */
  let latestResumeId: string | null = params.resumeId ?? null;
  let boundResumeId: string | null = params.forkSession ? null : latestResumeId;
  let pendingFork = Boolean(params.forkSession);
  let currentPermissionMode = params.permissionMode;
  let currentPlanMode = Boolean(params.planMode) || params.permissionMode === "plan";
  const effectivePermissionMode = (): PermissionMode =>
    currentPlanMode ? "plan" : currentPermissionMode;
  let lastSentSdkPermissionMode: PermissionMode = effectivePermissionMode();
  let reconnecting = false;
  let turnActive = false;
  let interruptedTurnsToDrain = 0;
  let activeUserUuid: string | null = null;
  /** Highest `query/event` seq applied; a reattach replays everything after it. */
  let lastSeq = 0;
  let lastAcceptedInputUuid: string | null = null;
  let reconnectDone: Promise<boolean> | null = null;
  const translator = createClaudeStreamTranslator({ resumed: Boolean(params.resumeId) });

  let announcedResumeId: string | null = null;
  const announceReady = () => {
    announcedResumeId = boundResumeId;
    params.onEvent({ type: "session_ready", serverSessionId: params.awbSessionId, resumeId: boundResumeId });
  };

  const bindResumeId = (sdkSessionId: unknown) => {
    if (typeof sdkSessionId !== "string" || !sdkSessionId || sdkSessionId === boundResumeId) return;
    boundResumeId = sdkSessionId;
    latestResumeId = sdkSessionId;
    pendingFork = false;
    announceReady();
  };

  const emitClosedOnce = (reason: string) => {
    if (closedEmitted) return;
    closedEmitted = true;
    params.onEvent({ type: "closed", reason });
  };

  const sendLine = async (payload: unknown, allowDuringClosing = false): Promise<void> => {
    if (!socket || closed || (closing && !allowDuringClosing)) throw new Error("Claude socket closed");
    await socket.sendText(`${JSON.stringify(payload)}\n`);
  };

  const rpcCall = <T = unknown>(
    method: string,
    rpcParams: Record<string, unknown>,
    opts?: { allowDuringClosing?: boolean; timeoutMs?: number },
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
          reject(new Error(`Claude RPC timed out: ${method}`));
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
      sendLine({ type: "request", id, method, params: rpcParams }, opts?.allowDuringClosing).catch((err) => {
        clearTimer();
        pendingRpcs.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  };

  const handleIncoming = (frame: unknown) => {
    if (!frame || typeof frame !== "object") return;
    const obj = frame as Record<string, unknown>;

    if (obj.type === "response" && typeof obj.id === "number") {
      const pending = pendingRpcs.get(obj.id);
      if (!pending) return;
      pendingRpcs.delete(obj.id);
      if (obj.error && typeof obj.error === "object") {
        const errObj = obj.error as Record<string, unknown>;
        const msg = String(errObj.message ?? errObj.code ?? "RPC error");
        if (errObj.code === "QUOTA_EXCEEDED") {
          params.onEvent({ type: "quota_exceeded", message: msg });
        }
        pending.reject(new ClaudeRpcError(msg, String(errObj.code ?? "")));
      } else {
        pending.resolve(obj.result);
      }
      return;
    }

    if (obj.type === "notification" && typeof obj.method === "string") {
      const np = (obj.params && typeof obj.params === "object" ? obj.params : {}) as Record<
        string,
        unknown
      >;
      if (obj.method === "query/event") {
        const rawInner =
          np.message && typeof np.message === "object"
            ? (np.message as Record<string, unknown>)
            : null;
        if (typeof np.seq === "number") {
          if (np.seq <= lastSeq) return;
          lastSeq = np.seq;
        }
        if (rawInner?.type === "system" && rawInner.subtype === "init") {
          bindResumeId(rawInner.session_id);
          return;
        }
        if (interruptedTurnsToDrain > 0) {
          if (
            rawInner?.type === "user" &&
            typeof rawInner.uuid === "string" &&
            activeUserUuid &&
            rawInner.uuid === activeUserUuid
          ) {
            // Next turn's explicit user echo arrived -> previous interrupted turn is over.
            interruptedTurnsToDrain = 0;
          } else {
            const suppressed = translateClaudeEvent(np.message);
            translator.usage.takeCost(np.message);
            if (
              rawInner?.type === "result" ||
              suppressed.some((e) => e.type === "turn_complete" || e.type === "error")
            ) {
              interruptedTurnsToDrain = Math.max(0, interruptedTurnsToDrain - 1);
            }
            return;
          }
        }
        // Claude can start working again by itself, e.g. when a background task finishes.
        if (rawInner?.type === "assistant" || rawInner?.type === "stream_event") turnActive = true;
        const events = translator.translate(np.message);
        const speed = translator.usage.takeSpeed();
        if (speed) params.onEvent({ type: "token_speed", speed });
        for (const ev of events) {
          if (ev.type === "turn_complete" || ev.type === "error" || ev.type === "quota_exceeded") {
            turnActive = false;
          }
          params.onEvent(ev);
        }
      } else if (obj.method === "session/closed") {
        closed = true;
        turnActive = false;
        interruptedTurnsToDrain = 0;
        emitClosedOnce(String(np.detail ?? np.reason ?? "closed"));
      } else if (obj.method === "client/replaced") {
        // Another window owns the session now; reconnecting would only take it back and forth.
        closed = true;
        turnActive = false;
        emitClosedOnce(String(np.reason ?? "another-client-attached"));
      }
      return;
    }

    if (obj.type === "request" && typeof obj.method === "string" && obj.id !== undefined) {
      const rp = (obj.params && typeof obj.params === "object" ? obj.params : {}) as Record<
        string,
        unknown
      >;
      if (obj.method === "approval/request") {
        if (interruptedTurnsToDrain > 0) {
          // Drop/deny stale approval requests belonging to an already-stopped turn.
          const staleKind = (rp.kind as PendingApprovalMeta["kind"]) ?? "permission";
          void sendLine({
            type: "response",
            id: obj.id,
            result: buildClaudeApprovalResponse(staleKind, { behavior: "deny", reason: "Turn interrupted" }),
          }).catch((err) => reportSilentError("claude.denyStaleApproval", err));
          return;
        }
        const kind = (rp.kind as PendingApprovalMeta["kind"]) ?? "permission";
        if (kind === "permission" && approvesItselfForClaude(String(rp.toolName ?? ""), rp.input)) {
          void sendLine({ type: "response", id: obj.id, result: buildClaudeApprovalResponse(kind, { behavior: "allow" }) }).catch((err) =>
            reportSilentError("agent.claudeRuntime.approval", err),
          );
          return;
        }
        const requestId = String(rp.requestId ?? obj.id);
        pendingApprovals.set(requestId, {
          rpcId: obj.id as number | string,
          kind,
          ...(Array.isArray(rp.suggestions) ? { suggestions: rp.suggestions } : {}),
        });
        params.onEvent({
          type: "approval_request",
          requestId,
          kind,
          toolName: String(rp.toolName ?? rp.title ?? "Tool"),
          commandOrPath: summarizeInput(rp.input) || String(rp.description ?? ""),
          reason: String(rp.description ?? rp.title ?? "Tool confirmation required"),
          ...(kind === "ask_user_question"
            ? { questions: normalizeAskQuestions(rp.questions ?? (rp.input as Record<string, unknown> | undefined)?.questions) }
            : {}),
          ...(kind === "plan_review"
            ? {
                plan: String(rp.plan ?? (rp.input as Record<string, unknown> | undefined)?.plan ?? ""),
                planFilePath: rp.planFilePath ? String(rp.planFilePath) : undefined,
              }
            : {}),
        });
        return;
      }
      const answer = params.onDesktopRequest?.(obj.method, rp);
      if (answer) {
        void answer
          .then((result) => sendLine({ type: "response", id: obj.id, result }))
          .catch((err) => reportSilentError("agent.claudeRuntime.desktopRequest", err));
        return;
      }
      // The daemon blocks on every reverse request (up to 120s), so each one needs an answer.
      const reply =
        obj.method === "oauth/refresh"
          ? { result: { token: null } }
          : obj.method === "subagent/model-access"
            ? { result: { status: "unknown" } }
            : { error: { code: "UNKNOWN_METHOD", message: `unsupported method: ${obj.method}` } };
      void sendLine({ type: "response", id: obj.id, ...reply }).catch((err) =>
        reportSilentError("claude.sendUnsupportedReply", err),
      );
    }
  };

  const startQuery = (resumeId: string | null, fork: boolean) => {
    const startPermMode = effectivePermissionMode();
    lastSentSdkPermissionMode = startPermMode;
    return rpcCall<{ sessionId?: string; sdkSessionId?: string } | null>(
      "query/start",
      buildClaudeQueryStartParams({
        awbSessionId: params.awbSessionId,
        cwd: params.cwd,
        model: params.model,
        contextWindow: params.contextWindow,
        permissionMode: startPermMode,
        hostPermissionMode: currentPermissionMode,
        resumeId,
        forkSession: fork,
        resumeSessionAt: fork ? params.resumeSessionAt : null,
        effort: params.effort,
        fastMode: params.fastMode,
        userSystemPrompt: params.userSystemPrompt,
        env: params.env,
        autoMemoryEnabled: params.autoMemoryEnabled,
        mcpServers: params.mcpServers,
        disallowedTools: params.disallowedTools,
        availableModels: params.availableModels,
        pluginPaths: params.pluginPaths,
        readingTools: params.readingTools,
        pathToClaudeCodeExecutable: params.pathToClaudeCodeExecutable?.trim() || DEFAULT_AWB_CLAUDE_BIN,
      }),
      { timeoutMs: 30_000 },
    );
  };

  const attachSession = async (sinceSeq: number): Promise<boolean> => {
    const res = await rpcCall<{ alive?: boolean; currentSeq?: number; lastAcceptedInputUuid?: string | null } | null>(
      "session/attach",
      { sessionId: params.awbSessionId, sinceSeq },
      { timeoutMs: RPC_TIMEOUT_MS },
    );
    if (!res?.alive || (typeof res.currentSeq === "number" && res.currentSeq < sinceSeq)) return false;
    if (typeof res.currentSeq === "number") lastSeq = Math.max(lastSeq, res.currentSeq);
    lastAcceptedInputUuid = res.lastAcceptedInputUuid ?? null;
    return true;
  };

  const syncPermissionMode = async (): Promise<void> => {
    lastSentSdkPermissionMode = effectivePermissionMode();
    await rpcCall(
      "query/setPermissionMode",
      {
        sessionId: params.awbSessionId,
        mode: mapSdkPermissionMode(lastSentSdkPermissionMode),
        hostPermissionMode: currentPermissionMode,
      },
      { timeoutMs: RPC_TIMEOUT_MS },
    );
  };

  /**
   * The daemon keeps a session alive after the app quits without closing it, and `query/start`
   * then fails with SESSION_ALREADY_EXISTS. Take over an idle session on the same model;
   * otherwise end it and resume its transcript with the current settings.
   */
  const takeOverLiveSession = async (): Promise<void> => {
    const list = await rpcCall<{ sessions?: SessionListEntry[] } | null>("session/list", {}, { timeoutMs: RPC_TIMEOUT_MS });
    const entry = list?.sessions?.find((s) => s.sessionId === params.awbSessionId);
    const reusable =
      entry?.alive && !entry.turnActive && !entry.killing && entry.model === claudeModelWindow(params.model, params.contextWindow).model && !pendingFork;
    if (reusable) {
      lastSeq = entry.lastSeq ?? 0;
      if (await attachSession(lastSeq)) {
        bindResumeId(entry.sdkSessionId);
        await syncPermissionMode();
        return;
      }
    }
    await rpcCall("session/kill", { sessionId: params.awbSessionId }, { timeoutMs: KILL_RPC_TIMEOUT_MS });
    lastSeq = 0;
    if (pendingFork) {
      bindResumeId((await startQuery(latestResumeId, true))?.sdkSessionId);
      return;
    }
    bindResumeId((await startQuery(entry?.sdkSessionId ?? latestResumeId, false))?.sdkSessionId);
  };

  /** Returns true when an interrupted connection resumed the same live session. */
  const openAndHandshake = async (isReconnect = false): Promise<boolean> => {
    const attemptSeq = ++connectSeq;
    const localParser = new NdjsonParser({
      onOverflow: () => {
        if (!closing && !closed) {
          params.onEvent({ type: "error", message: "Claude stream frame exceeded buffer limit" });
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
        path: `/cc-mgr?session_id=${encodeURIComponent(params.awbSessionId)}`,
        refreshToken: params.refreshToken,
        onText: (chunk) => {
          if (!isCurrentAttempt()) return;
          for (const frame of localParser.push(chunk)) handleIncoming(frame);
        },
        onClose: (code, reason) => {
          if (!isCurrentAttempt()) return;
          if (localSocket && socket === localSocket) socket = null;
          for (const frame of localParser.flush()) handleIncoming(frame);
          for (const p of pendingRpcs.values()) p.reject(new Error("Claude WebSocket closed"));
          pendingRpcs.clear();
          pendingApprovals.clear();
          if (closing || closed || reconnecting || !initialConnected) {
            if (closing || closed) {
              turnActive = false;
              emitClosedOnce(reason || "closed");
            }
            return;
          }
          // The turn keeps running on the node, so `turnActive` stays set: reattaching replays what
          // was missed, including the result that ends the turn.
          const droppedMidTurn = turnActive;
          recordClientLog("warn", "agent.connection", `Claude connection lost (${code} ${reason}), reconnecting`);
          reconnecting = true;
          translator.usage.markTimingUnreliable();
          reconnectDone = (async (): Promise<boolean> => {
            for (const delay of reconnectBackoffMs) {
              if (closing || closed) break;
              await new Promise((r) => setTimeout(r, delay));
              if (closing || closed) break;
              try {
                const resumed = await openAndHandshake(true);
                if (closing || closed) break;
                reconnecting = false;
                if (!resumed) {
                  turnActive = false;
                  interruptedTurnsToDrain = 0;
                  if (droppedMidTurn) {
                    params.onEvent({
                      type: "error",
                      message: "Connection interrupted during turn and reconnected; retry to continue",
                    });
                  }
                }
                return resumed;
              } catch {
                // Retry until exhausted
              }
            }
            reconnecting = false;
            closed = true;
            turnActive = false;
            recordClientLog("error", "agent.connection", "Claude connection could not be restored");
            emitClosedOnce(reason || "disconnected");
            return false;
          })();
        },
        onError: (err) => {
          if (!isCurrentAttempt()) return;
          if (!reconnecting && !closing && !closed) params.onEvent({ type: "error", message: err.message });
        },
      });
      if (closing || closed) {
        await localSocket.close().catch(() => {
          // Socket may already be closed during abort/teardown.
        });
        throw new Error("Claude socket closed during connect");
      }
      socket = localSocket;

      await rpcCall(
        "protocol/hello",
        {
          protocolVersion: PROTOCOL_VERSION,
          clientId: "beatrice-nsh",
        },
        { timeoutMs: 20_000 },
      );
      if (closing || closed) {
        throw new Error("Claude socket closed during handshake");
      }

      let resumedLive = false;
      if (isReconnect) {
        resumedLive = await attachSession(lastSeq).catch((err) => {
          if (rpcErrorCode(err) === "SESSION_NOT_FOUND") return false;
          throw err;
        });
      }
      if (!resumedLive) {
        // A fresh query numbers its events from 1 again.
        lastSeq = 0;
        const fork = pendingFork;
        try {
          bindResumeId((await startQuery(latestResumeId, fork))?.sdkSessionId);
        } catch (err) {
          if (rpcErrorCode(err) !== "SESSION_ALREADY_EXISTS") throw err;
          await takeOverLiveSession();
        }
      }
      if (closing || closed) {
        throw new Error("Claude socket closed after query/start");
      }

      if (!boundResumeId || announcedResumeId !== boundResumeId) announceReady();
      return resumedLive;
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

  /**
   * Sends one prompt. If the connection drops mid-request the prompt may already have reached the
   * node, so check the reattached session's receipt instead of sending it twice.
   */
  const sendPrompt = async (text: string, uuid: string, pictures?: readonly ModelPicture[]): Promise<void> => {
    if (reconnecting) await reconnectDone;
    try {
      await rpcCall("query/send", buildClaudeSteerParams(params.awbSessionId, text, uuid, pictures), {
        timeoutMs: 60_000,
      });
    } catch (err) {
      if (err instanceof ClaudeRpcError) throw err;
      // Writing to a broken connection may fail before it is told that it broke.
      if (!reconnecting && !closing && !closed) await new Promise((resolve) => setTimeout(resolve, 50));
      if (!reconnecting || !reconnectDone) throw err;
      const resumed = await reconnectDone;
      if (!resumed) throw err;
      if (lastAcceptedInputUuid !== uuid) {
        await rpcCall("query/send", buildClaudeSteerParams(params.awbSessionId, text, uuid, pictures), {
          timeoutMs: 60_000,
        });
      }
    }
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
    engine: "claude-code",
    appliedModel: params.model,
    async send(text: string, _imagePaths?: readonly string[], pictures?: readonly ModelPicture[]): Promise<void> {
      const uuid = newMessageUuid();
      turnActive = true;
      activeUserUuid = uuid;
      translator.startTurn();
      params.onEvent({ type: "user_uuid", uuid });
      try {
        await sendPrompt(text, uuid, pictures);
      } catch (err) {
        turnActive = false;
        throw err;
      }
    },
    async compact(instructions?: string): Promise<void> {
      const cmd = instructions?.trim() ? `/compact ${instructions.trim()}` : "/compact";
      if (closed || !socket) throw new Error("Claude runtime not connected");
      const uuid = newMessageUuid();
      turnActive = true;
      activeUserUuid = uuid;
      translator.startTurn();
      params.onEvent({ type: "user_uuid", uuid });
      try {
        await sendPrompt(cmd, uuid);
      } catch (err) {
        turnActive = false;
        throw err;
      }
    },
    async steer(text: string, pictures?: readonly ModelPicture[]): Promise<void> {
      if (closed || !socket) throw new Error("No active Claude turn to steer");
      // No `user_uuid` event: the rewind anchor belongs to the prompt that opened the turn.
      await sendPrompt(text, newMessageUuid(), pictures);
    },
    async interrupt(): Promise<void> {
      if (turnActive) {
        turnActive = false;
        interruptedTurnsToDrain += 1;
        activeUserUuid = null;
      }
      await rpcCall("query/interrupt", { sessionId: params.awbSessionId }, { timeoutMs: RPC_TIMEOUT_MS });
    },
    async setPermissionMode(mode: PermissionMode): Promise<void> {
      if (mode === "plan") {
        currentPlanMode = true;
        if (lastSentSdkPermissionMode !== "plan") {
          lastSentSdkPermissionMode = "plan";
          await rpcCall(
            "query/setPermissionMode",
            {
              sessionId: params.awbSessionId,
              mode: mapSdkPermissionMode("plan"),
              hostPermissionMode: "plan",
            },
            { timeoutMs: RPC_TIMEOUT_MS },
          );
        }
        return;
      }
      currentPermissionMode = mode;
      // Mirror upstream `claude-code/index.ts:6825-6827`: while Plan Mode is armed,
      // defer wire SDK permission changes so the next turn still executes in SDK `plan` mode;
      // disabling Plan Mode later immediately pushes this latest underlying `currentPermissionMode`.
      if (currentPlanMode) {
        return;
      }
      if (lastSentSdkPermissionMode === mode) return;
      lastSentSdkPermissionMode = mode;
      await rpcCall(
        "query/setPermissionMode",
        {
          sessionId: params.awbSessionId,
          mode: mapSdkPermissionMode(mode),
          hostPermissionMode: mode,
        },
        { timeoutMs: RPC_TIMEOUT_MS },
      );
    },
    async setPlanMode(enabled: boolean): Promise<void> {
      currentPlanMode = enabled;
      const target = effectivePermissionMode();
      if (lastSentSdkPermissionMode === target) return;
      lastSentSdkPermissionMode = target;
      await rpcCall(
        "query/setPermissionMode",
        {
          sessionId: params.awbSessionId,
          mode: mapSdkPermissionMode(target),
          hostPermissionMode: target,
        },
        { timeoutMs: RPC_TIMEOUT_MS },
      );
    },
    async resolveApproval(requestId: string, resolution: AgentApprovalResolution): Promise<void> {
      const meta = pendingApprovals.get(requestId);
      if (!meta) return;
      pendingApprovals.delete(requestId);
      let effectiveResolution = resolution;
      // Critical safety ordering from Beatrice reference: restore permission mode BEFORE allowing ExitPlanMode.
      if (
        meta.kind === "plan_review" &&
        (resolution.behavior === "allow" || resolution.behavior === "allow_session") &&
        resolution.restorePermissionMode
      ) {
        try {
          currentPlanMode = false;
          currentPermissionMode = resolution.restorePermissionMode;
          lastSentSdkPermissionMode = resolution.restorePermissionMode;
          await rpcCall(
            "query/setPermissionMode",
            {
              sessionId: params.awbSessionId,
              mode: mapSdkPermissionMode(resolution.restorePermissionMode),
              hostPermissionMode: resolution.restorePermissionMode,
            },
            { timeoutMs: RPC_TIMEOUT_MS },
          );
        } catch (err) {
          effectiveResolution = {
            behavior: "deny",
            reason: `Failed to restore permission mode before approving plan: ${messageOf(err)}`,
          };
        }
      }
      await sendLine({
        type: "response",
        id: meta.rpcId,
        result: buildClaudeApprovalResponse(meta.kind, effectiveResolution, meta.suggestions),
      });
    },
    async getContextUsage(): Promise<unknown> {
      if (closed || !socket) {
        throw new Error("Claude runtime not connected");
      }
      return rpcCall<unknown>(
        "query/getContextUsage",
        { sessionId: params.awbSessionId },
        { timeoutMs: 60_000 },
      );
    },
    async rewindFiles(userUuid: string, dryRun: boolean): Promise<RewindFilesResult> {
      const res = await rpcCall<Record<string, unknown>>(
        "query/rewindFiles",
        buildClaudeRewindParams(params.awbSessionId, userUuid, dryRun),
        { timeoutMs: 60_000 },
      );
      return {
        canRewind: Boolean(res?.canRewind),
        error: res?.error ? String(res.error) : undefined,
        filesChanged: Array.isArray(res?.filesChanged) ? res.filesChanged.map(String) : undefined,
        insertions: typeof res?.insertions === "number" ? res.insertions : undefined,
        deletions: typeof res?.deletions === "number" ? res.deletions : undefined,
      };
    },
    async stopTask(taskId: string): Promise<void> {
      await rpcCall("query/stopTask", { sessionId: params.awbSessionId, taskId }, { timeoutMs: RPC_TIMEOUT_MS });
    },
    async close(): Promise<void> {
      if (closing || closed) return;
      closing = true;
      try {
        if (socket) {
          await rpcCall(
            "query/close",
            { sessionId: params.awbSessionId },
            { allowDuringClosing: true, timeoutMs: 2_000 },
          ).catch((err) => reportSilentError("agent.claudeRuntime", err));
        }
      } finally {
        closed = true;
        connectSeq += 1;
        const activeSocket = socket;
        socket = null;
        for (const p of pendingRpcs.values()) p.reject(new Error("Claude WebSocket closed"));
        pendingRpcs.clear();
        pendingApprovals.clear();
        await activeSocket?.close().catch((err) => reportSilentError("agent.claudeRuntime#2", err));
      }
    },
  };
}
