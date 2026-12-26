/**
 * [INPUT]:  Codex thread/turn launch options, incoming JSON-RPC request frames, and user approval resolutions.
 * [OUTPUT]: Codex protocol param builders, notification ID extractors, and incoming request/approval helpers for `codexRuntime.ts`.
 * [POS]:    `src/agent/` (deferred `codexRuntime` chunk).
 */
import { approvesItself } from "./desktop/approval";
import {
  asRecord,
  buildCodexUserInputResponse,
  parseCodexQuestions,
} from "./codexTranslator";
import { reportSilentError } from "../utils/diagnostics";
import type { PermissionMode } from "../transport/types";
import type { AgentApprovalResolution, AgentEvent, AskUserQuestionItem } from "./types";
import { CODEX_ASK_USER_TOOL } from "./upstream/prompts";

export interface PendingCodexApproval {
  rpcId: number | string;
  method: string;
  requestedPermissions?: unknown;
  questions?: AskUserQuestionItem[];
}

/**
 * Upstream `codex/index.ts` `mapPermissionToCodex`. The sandbox has to travel with the policy: "never"
 * without full access makes writes outside the sandbox fail with no way to approve them. Auto runs
 * workspace actions unprompted and still asks before leaving the workspace.
 */
export function mapCodexPermission(mode: PermissionMode, readOnly = false): {
  approvalPolicy: "never" | "on-request";
  sandbox: "danger-full-access" | "workspace-write" | "read-only";
  sandboxPolicy: { type: "dangerFullAccess" | "workspaceWrite" | "readOnly" };
} {
  if (readOnly) return { approvalPolicy: "never", sandbox: "read-only", sandboxPolicy: { type: "readOnly" } };
  return mode === "bypassPermissions"
    ? { approvalPolicy: "never", sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" } }
    : { approvalPolicy: "on-request", sandbox: "workspace-write", sandboxPolicy: { type: "workspaceWrite" } };
}

export function isTighteningMode(prev: PermissionMode, next: PermissionMode): boolean {
  return prev === "bypassPermissions" && next !== "bypassPermissions";
}

export function buildCodexThreadParams(input: {
  threadId?: string | null;
  model: string;
  cwd: string;
  permissionMode: PermissionMode;
  awbSessionId: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  configOverrides?: Record<string, unknown>;
  readOnly?: boolean;
}): Record<string, unknown> {
  const instructions = input.userSystemPrompt?.trim();
  const hasConfig = Boolean(input.configOverrides && Object.keys(input.configOverrides).length > 0);
  const { approvalPolicy, sandbox } = mapCodexPermission(input.permissionMode, input.readOnly);
  return {
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.model && input.model !== "gpt-5" ? { model: input.model } : {}),
    cwd: input.cwd,
    approvalPolicy,
    sandbox,
    awbSessionId: input.awbSessionId,
    ...(input.fastMode === true ? { serviceTier: "fast" } : {}),
    ...(instructions ? { developerInstructions: instructions } : {}),
    ...(hasConfig ? { config: input.configOverrides } : {}),
  };
}

/** Build verified Codex `turn/start` params forwarding effort, serviceTier, and 2-stage collaborationMode reset (`B13`). */
export function buildCodexTurnStartParams(input: {
  threadId: string;
  text: string;
  /** Absolute paths on the node. */
  imagePaths?: readonly string[];
  cwd: string;
  model: string;
  permissionMode: PermissionMode;
  planMode?: boolean;
  effort?: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  hadPlanMode?: boolean;
  planModeDefaultMarkerNeeded?: boolean;
  readOnly?: boolean;
  /** The message calls this one; it takes the place of its name in the text. */
  skill?: { name: string; path: string };
}): Record<string, unknown> {
  const isPlan = Boolean(input.planMode) || input.permissionMode === "plan";
  const includeCollaborationMode = isPlan || Boolean(input.hadPlanMode);
  const devInstructions = isPlan
    ? null
    : input.planModeDefaultMarkerNeeded === false
      ? ""
      : null;
  const { approvalPolicy, sandboxPolicy } = mapCodexPermission(input.permissionMode, input.readOnly);
  return {
    threadId: input.threadId,
    input: [
      ...(input.skill ? [{ type: "skill", ...input.skill }] : []),
      ...(input.text ? [{ type: "text", text: input.text }] : []),
      ...(input.imagePaths ?? []).map((path) => ({ type: "localImage", path })),
    ],
    cwd: input.cwd,
    ...(input.model && input.model !== "gpt-5" ? { model: input.model } : {}),
    summary: "auto",
    approvalPolicy,
    sandboxPolicy,
    ...(input.effort && input.effort.trim() ? { effort: input.effort.trim() } : {}),
    ...(input.fastMode === true ? { serviceTier: "fast" } : {}),
    ...(includeCollaborationMode
      ? {
          collaborationMode: {
            mode: isPlan ? "plan" : "default",
            settings: {
              model: input.model || "gpt-5.4",
              reasoning_effort: input.effort && input.effort.trim() ? input.effort.trim() : null,
              // First exit turn sends `null` to restore Codex default instructions; subsequent non-plan turns send `""`.
              developer_instructions: devInstructions,
            },
          },
        }
      : {}),
  };
}

export function extractNotificationThreadId(rawParams: unknown): string | null {
  if (!rawParams || typeof rawParams !== "object") return null;
  const p = rawParams as Record<string, unknown>;
  if (typeof p.threadId === "string" && p.threadId.trim()) return p.threadId.trim();
  if (p.thread && typeof p.thread === "object" && typeof (p.thread as Record<string, unknown>).id === "string") {
    const id = ((p.thread as Record<string, unknown>).id as string).trim();
    if (id) return id;
  }
  if (p.item && typeof p.item === "object") {
    const it = p.item as Record<string, unknown>;
    if (typeof it.threadId === "string" && it.threadId.trim()) return it.threadId.trim();
  }
  return null;
}

export function extractNotificationTurnId(rawParams: unknown): string | null {
  if (!rawParams || typeof rawParams !== "object") return null;
  const p = rawParams as Record<string, unknown>;
  if (typeof p.turnId === "string" && p.turnId) return p.turnId;
  if (p.turn && typeof p.turn === "object" && typeof (p.turn as Record<string, unknown>).id === "string") {
    const id = (p.turn as Record<string, unknown>).id as string;
    return id || null;
  }
  if (p.item && typeof p.item === "object" && typeof (p.item as Record<string, unknown>).turnId === "string") {
    const id = (p.item as Record<string, unknown>).turnId as string;
    return id || null;
  }
  return null;
}

export function handleCodexIncomingRequest(
  obj: Record<string, unknown>,
  ctx: {
    threadId: string;
    readOnly?: boolean;
    currentPermissionMode: PermissionMode;
    pendingApprovals: Map<string, PendingCodexApproval>;
    sendLine: (payload: unknown) => Promise<void>;
    onEvent: (event: AgentEvent) => void;
  },
): void {
  const method = String(obj.method);
  const rp = (obj.params && typeof obj.params === "object" ? obj.params : {}) as Record<string, unknown>;
  if (method === "item/tool/requestUserInput") {
    const requestId = String(rp.itemId ?? obj.id);
    const questions = parseCodexQuestions(rp.questions);
    // Security guardrail: auto-refuse any requestUserInput containing isSecret without surfacing UI.
    if (questions.some((q) => q.isSecret)) {
      void ctx.sendLine({
        id: obj.id,
        result: buildCodexUserInputResponse(questions, {}),
      }).catch((err) => reportSilentError("agent.codexRuntime", err));
      return;
    }
    ctx.pendingApprovals.set(requestId, {
      rpcId: obj.id as number | string,
      method,
      questions,
    });
    ctx.onEvent({
      type: "approval_request",
      requestId,
      kind: "ask_user_question",
      toolName: "AskUserQuestion",
      commandOrPath: questions[0]?.question ?? "User input requested",
      reason: questions[0]?.header ?? "Codex requested user input",
      questions,
    });
    return;
  }
  if (method === "item/tool/call") {
    const refuse = (text: string) =>
      void ctx
        .sendLine({ id: obj.id, result: { contentItems: [{ type: "inputText", text }], success: false } })
        .catch((err) => reportSilentError("agent.codexRuntime.dynamicTool", err));
    const name = rp.namespace ? `${String(rp.namespace)}__${String(rp.tool)}` : String(rp.tool);
    if (name !== CODEX_ASK_USER_TOOL.name) return refuse(`Unsupported dynamic tool: ${String(rp.tool)}`);
    if (typeof rp.threadId === "string" && rp.threadId !== ctx.threadId) {
      return refuse(
        "User questions are only available to the root agent. Report the question to the parent agent, which can decide whether to ask the user.",
      );
    }
    const asked = asRecord(rp.arguments).questions;
    const questions = parseCodexQuestions(
      Array.isArray(asked)
        ? asked.map((item, index) => ({ id: `question-${index + 1}`, ...asRecord(item), isSecret: false }))
        : [],
    );
    if (questions.length === 0) return refuse("No valid questions were provided.");
    const requestId = String(rp.callId ?? obj.id);
    ctx.pendingApprovals.set(requestId, { rpcId: obj.id as number | string, method, questions });
    ctx.onEvent({
      type: "approval_request",
      requestId,
      kind: "ask_user_question",
      toolName: "AskUserQuestion",
      commandOrPath: questions[0]!.question,
      reason: questions[0]!.header ?? questions[0]!.question,
      questions,
    });
    return;
  }
  if (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "item/permissions/requestApproval"
  ) {
    const requestId = String(rp.approvalId ?? rp.itemId ?? obj.id);
    ctx.pendingApprovals.set(requestId, {
      rpcId: obj.id as number | string,
      method,
      requestedPermissions: rp.permissions,
    });
    ctx.onEvent({
      type: "approval_request",
      requestId,
      kind: "permission",
      toolName: method.includes("fileChange") ? "FileChange" : "CommandExecution",
      commandOrPath: String(rp.command ?? rp.grantRoot ?? rp.cwd ?? ""),
      reason: String(rp.reason ?? "Codex execution permission required"),
    });
    return;
  }
  if (method === "mcpServer/elicitation/request") {
    const meta = asRecord(rp._meta);
    if (meta.codex_approval_kind !== "mcp_tool_call") {
      // A form or link from the MCP server itself, which this client cannot show.
      void ctx
        .sendLine({ id: obj.id, result: { action: "cancel", content: null, _meta: null } })
        .catch((err) => reportSilentError("agent.codexRuntime.elicitation", err));
      return;
    }
    if (ctx.readOnly) {
      const action = rp.serverName === "beatrice_ssh" ? "accept" : "decline";
      void ctx
        .sendLine({ id: obj.id, result: { action, content: null, _meta: null } })
        .catch((err) => reportSilentError("agent.codexRuntime.elicitation", err));
      return;
    }
    // "Full access" asks nothing, also not for tools; our own sets know themselves what needs a question.
    if (
      ctx.currentPermissionMode === "bypassPermissions" ||
      approvesItself(String(rp.serverName ?? ""), String(meta.tool_name ?? ""), meta.tool_params)
    ) {
      void ctx
        .sendLine({ id: obj.id, result: { action: "accept", content: null, _meta: null } })
        .catch((err) => reportSilentError("agent.codexRuntime.elicitation", err));
      return;
    }
    const requestId = `mcp-elicitation:${String(obj.id)}`;
    const toolArgs = meta.tool_params_display ?? meta.tool_params;
    ctx.pendingApprovals.set(requestId, { rpcId: obj.id as number | string, method });
    ctx.onEvent({
      type: "approval_request",
      requestId,
      kind: "permission",
      toolName: [rp.serverName, meta.tool_name].filter(Boolean).join(":") || "MCP",
      commandOrPath: toolArgs === undefined || toolArgs === null ? "" : JSON.stringify(toolArgs),
      reason: String(rp.message ?? meta.tool_description ?? ""),
    });
    return;
  }
  // Codex waits for every request it sends; refuse the ones this client does not implement.
  void ctx
    .sendLine({ id: obj.id, error: { code: -32601, message: `unsupported method: ${method}` } })
    .catch((err) => reportSilentError("agent.codexRuntime.unsupportedRequest", err));
}

export function buildCodexApprovalReply(
  meta: PendingCodexApproval,
  resolution: AgentApprovalResolution,
): unknown {
  if (meta.method === "item/tool/requestUserInput") {
    return buildCodexUserInputResponse(meta.questions ?? [], resolution.answers ?? {});
  }
  if (meta.method === "item/tool/call") {
    const { answers } = buildCodexUserInputResponse(meta.questions ?? [], resolution.answers ?? {});
    return { contentItems: [{ type: "inputText", text: JSON.stringify(answers) }], success: true };
  }
  if (meta.method === "item/permissions/requestApproval") {
    return {
      permissions: resolution.behavior === "deny" ? {} : (meta.requestedPermissions ?? {}),
      scope: resolution.behavior === "allow_session" ? "session" : "turn",
    };
  }
  if (meta.method === "mcpServer/elicitation/request") {
    const accepted = resolution.behavior !== "deny";
    return {
      action: accepted ? "accept" : "decline",
      content: null,
      _meta: resolution.behavior === "allow_session" ? { persist: "session" } : null,
    };
  }
  const decision =
    resolution.behavior === "allow_session"
      ? "acceptForSession"
      : resolution.behavior === "allow"
        ? "accept"
        : "decline";
  return { decision };
}
