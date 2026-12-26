import { reportSilentError } from "../utils/diagnostics";
import type { TurnErrorCause } from "./turnErrors";
import { assertSameAuthAccount } from "../transport/controlPlane";
import type { RefreshTokenFn } from "../transport/nodeClient";
import type {
  AgentEngine,
  AwbSessionCredentials,
  PermissionMode,
  SoloMessageUsage,
} from "../transport/types";
import type { WorkflowProgressEntry } from "../components/chat/chatCardsModel";
import type { SoloToolInput } from "../transport/types";
import type { ToolImage } from "./toolImages";
import type { TokenSpeedSnapshot } from "./usage/runningTokenRateHistory";
import {
  openBeatriceSocket,
  UnauthorizedNodeSocketError,
  type BeatriceSocketHandle,
} from "../transport/wsAdapter";

export interface AskUserQuestionOption {
  label: string;
  description?: string;
}

export interface AskUserQuestionItem {
  id: string;
  header?: string;
  question: string;
  options: AskUserQuestionOption[];
  multiSelect?: boolean;
  isSecret?: boolean;
}

export interface SoloTodoItem {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
  activeForm?: string;
}

export interface TurnChangedFile {
  path: string;
  insertions: number;
  deletions: number;
  patch?: string;
}

export interface AgentTaskUpdatePayload {
  provider: AgentEngine;
  taskId: string;
  parentToolUseId?: string;
  status: "running" | "completed" | "failed" | "stopped";
  title?: string;
  agentName?: string;
  model?: string;
  description?: string;
  summary?: string;
  outputFile?: string;
  lastToolName?: string;
  taskType?: "local_agent" | "remote_agent" | "local_bash" | "local_workflow";
  workflowName?: string;
  /** Absent in a report that only says the workflow is still going. */
  workflowProgress?: WorkflowProgressEntry[];
  usage?: {
    totalTokens?: number;
    toolUses?: number;
    durationMs?: number;
  };
}

export interface RewindFilesResult {
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
}

export type AgentEvent =
  | { type: "session_ready"; serverSessionId: string; resumeId?: string | null }
  | { type: "text_delta"; text: string }
  | { type: "thinking_delta"; text: string }
  | { type: "tool_start"; id: string; name: string; summary: string; input?: SoloToolInput; args?: Record<string, unknown>; argsCut?: boolean }
  | { type: "tool_result"; id: string; output: string; images?: readonly ToolImage[] }
  | { type: "todo_update"; items: SoloTodoItem[]; source: "todo_write" | "task_tools" | "codex_plan"; clear?: boolean }
  | { type: "turn_diff_update"; diff: string; files?: TurnChangedFile[] }
  | { type: "agent_task_update"; update: AgentTaskUpdatePayload }
  | { type: "user_uuid"; uuid: string; confirmed?: boolean }
  | { type: "assistant_uuid"; uuid: string }
  | {
      type: "compact_boundary";
      trigger: "manual" | "auto";
      preTokens?: number;
      postTokens?: number;
    }
  | {
      type: "approval_request";
      requestId: string;
      kind: "permission" | "ask_user_question" | "plan_review";
      toolName: string;
      commandOrPath: string;
      reason: string;
      questions?: AskUserQuestionItem[];
      plan?: string;
      planFilePath?: string;
    }
  | { type: "token_speed"; speed: TokenSpeedSnapshot }
  /** `silent`: it ended as if done, though the model had said nothing. */
  | { type: "turn_complete"; usage?: SoloMessageUsage; turnId?: string; silent?: boolean }
  | { type: "plan_mode_changed"; enabled: boolean }
  | { type: "quota_exceeded"; message: string; resetAt?: number | null }
  /** `resetAt`: when a used up subscription is there again, in ms. */
  | { type: "error"; message: string; cause?: TurnErrorCause; resetAt?: number }
  | { type: "closed"; reason: string };

export const DEFAULT_AWB_CLAUDE_BIN = "/usr/bin/claude";

export interface AgentApprovalResolution {
  behavior: "allow" | "allow_session" | "deny";
  reason?: string;
  answers?: Record<string, string>;
  editedPlan?: string;
  restorePermissionMode?: PermissionMode;
  dismissed?: boolean;
}

/** A picture as Claude's messages have it, in base64. */
export interface ModelPicture {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  data: string;
}

export interface AgentRuntimeHandle {
  readonly engine: AgentEngine;
  readonly appliedModel: string;
  /** Codex takes images by their paths, Claude in the message itself. */
  send(text: string, imagePaths?: readonly string[], pictures?: readonly ModelPicture[]): Promise<void>;
  compact?(instructions?: string): Promise<void>;
  steer(text: string, pictures?: readonly ModelPicture[]): Promise<void>;
  interrupt(): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  setPlanMode?(enabled: boolean): Promise<void>;
  resolveApproval(requestId: string, resolution: AgentApprovalResolution): Promise<void>;
  getContextUsage?(): Promise<unknown>;
  rewindFiles?(userUuid: string, dryRun: boolean): Promise<RewindFilesResult>;
  stopTask?(taskId: string): Promise<void>;
  close(): Promise<void>;
}

const MAX_NDJSON_BUFFER_CHARS = 8 * 1024 * 1024;

/** Incremental NDJSON / standalone-JSON WebSocket frame parser handling both `\n`-delimited and newline-free WS text frames. */
export class NdjsonParser {
  private buffer = "";

  constructor(private readonly opts?: { onOverflow?: (droppedChars: number) => void }) {}

  push(chunk: string): unknown[] {
    this.buffer += chunk;
    if (this.buffer.length > MAX_NDJSON_BUFFER_CHARS) {
      // Prevent unbounded memory growth from malformed/unterminated frames.
      const dropped = this.buffer.length;
      this.buffer = "";
      reportSilentError("agent.ndjson.overflow", new Error(`NDJSON frame buffer exceeded ${MAX_NDJSON_BUFFER_CHARS} chars (dropped ${dropped})`));
      this.opts?.onOverflow?.(dropped);
      return [];
    }
    const out: unknown[] = [];
    let pos = 0;
    for (;;) {
      const idx = this.buffer.indexOf("\n", pos);
      if (idx < 0) break;
      const line = this.buffer.slice(pos, idx).trim();
      pos = idx + 1;
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // Skip malformed partial JSON line
      }
    }
    if (pos > 0) {
      this.buffer = pos >= this.buffer.length ? "" : this.buffer.slice(pos);
    }
    // Real `/codex-app-server` WS sends one complete JSON object per text frame without trailing `\n`
    // (upstream `awb-codex-transport.ts:306-310`). Emit immediately only when closing delimiter matches.
    const tail = this.buffer.trim();
    if (
      tail &&
      ((tail.startsWith("{") && tail.endsWith("}")) ||
        (tail.startsWith("[") && tail.endsWith("]")))
    ) {
      try {
        out.push(JSON.parse(tail));
        this.buffer = "";
      } catch {
        // Partial JSON split across chunks; keep buffered until remaining bytes arrive.
      }
    }
    return out;
  }

  flush(): unknown[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    if (!rest) return [];
    try {
      return [JSON.parse(rest)];
    } catch {
      // Ignore incomplete or non-JSON trailing fragment when flushing stream buffer.
      return [];
    }
  }
}

export async function connectNodeSocketWithRefresh(params: {
  creds: AwbSessionCredentials;
  getCreds?: () => AwbSessionCredentials | null;
  onCredsRefreshed?: (next: AwbSessionCredentials) => void;
  path: string;
  refreshToken?: RefreshTokenFn;
  onText: (chunk: string) => void;
  onClose: (code: number, reason: string) => void;
  onError: (err: Error) => void;
}): Promise<BeatriceSocketHandle> {
  const initialCreds = params.getCreds?.() ?? params.creds;
  const attempt = (active: AwbSessionCredentials) =>
    openBeatriceSocket({
      nodeUrl: active.nodeUrl,
      path: params.path,
      token: active.nodeAccessToken,
      onText: params.onText,
      onClose: params.onClose,
      onError: params.onError,
    });

  try {
    return await attempt(initialCreds);
  } catch (err) {
    if (err instanceof UnauthorizedNodeSocketError && params.refreshToken) {
      const refreshed = assertSameAuthAccount(
        initialCreds,
        await params.refreshToken(initialCreds.nodeAccessToken),
      );
      params.onCredsRefreshed?.(refreshed);
      return await attempt(refreshed);
    }
    throw err;
  }
}
