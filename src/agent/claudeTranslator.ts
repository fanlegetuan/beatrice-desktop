/**
 * [INPUT]:  Raw Claude `/cc-mgr` SDK NDJSON messages.
 * [OUTPUT]: Pure event translators (`normalizeAskQuestions`, `translateClaudeEvent`, `createClaudeStreamTranslator`).
 * [POS]:    `src/agent/`, decoupled from the WebSocket runtime so `claudeRuntime.ts` can be lazy-split cleanly.
 */
import { claudeModelWindow } from "./claudeModelWindow";
import { toolInputField } from "./tasks/toolInput";
import { readWorkflowProgress } from "./tasks/workflowProgress";
import { imagesIn, withoutImages } from "./toolImages";
import { causeOfTurnError } from "./turnErrors";
import type { AgentEvent, AskUserQuestionItem, SoloTodoItem } from "./types";
import { ClaudeTurnUsage } from "./usage/turnUsage";

/** True for messages a subagent produced; they belong to its task card, not the main reply. */
function isSubagentMessage(msg: Record<string, unknown>): boolean {
  return typeof msg.parent_tool_use_id === "string" && msg.parent_tool_use_id.length > 0;
}

export function summarizeInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const obj = input as Record<string, unknown>;
  if (typeof obj.command === "string") return obj.command;
  if (typeof obj.file_path === "string") return obj.file_path;
  if (typeof obj.path === "string") return obj.path;
  if (typeof obj.pattern === "string") return obj.pattern;
  return JSON.stringify(obj).slice(0, 120);
}

function normalizeTodoStatus(raw: unknown): SoloTodoItem["status"] {
  const s = String(raw ?? "pending").toLowerCase();
  if (s === "completed" || s === "done") return "completed";
  if (s === "in_progress" || s === "inprogress" || s === "running") return "in_progress";
  return "pending";
}

export function normalizeAskQuestions(raw: unknown): AskUserQuestionItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AskUserQuestionItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const question = String(obj.question ?? "").trim();
    if (!question) continue;
    const opts = Array.isArray(obj.options)
      ? obj.options
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
          .map((o) => ({
            label: String(o.label ?? ""),
            description: o.description ? String(o.description) : undefined,
          }))
          .filter((o) => o.label.length > 0)
      : [];
    out.push({
      id: String(obj.id ?? question),
      header: obj.header ? String(obj.header) : undefined,
      question,
      options: opts,
      multiSelect: Boolean(obj.multiSelect),
      isSecret: Boolean(obj.isSecret),
    });
  }
  return out;
}

function extractTodosFromToolUse(name: string, input: unknown): AgentEvent | null {
  if (!input || typeof input !== "object") return null;
  const obj = input as Record<string, unknown>;
  if (name === "TodoWrite" && Array.isArray(obj.todos)) {
    const items: SoloTodoItem[] = obj.todos
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .map((t, idx) => ({
        id: String(t.id ?? `todo-${idx}`),
        content: String(t.content ?? t.subject ?? "").trim(),
        status: normalizeTodoStatus(t.status),
        activeForm: t.activeForm ? String(t.activeForm) : undefined,
      }))
      .filter((t) => t.content.length > 0);
    return { type: "todo_update", items, source: "todo_write", clear: obj.todos.length === 0 };
  }
  if (name === "TaskCreate" || name === "TaskUpdate") {
    const id = String(obj.taskId ?? obj.task_id ?? obj.id ?? `task-${Date.now()}`);
    const statusRaw = String(obj.status ?? "pending").toLowerCase();
    const label = String(
      obj.subject ?? obj.content ?? obj.description ?? obj.activeForm ?? obj.title ?? obj.text ?? "",
    ).trim();
    if (!label && statusRaw !== "deleted") return null;
    return {
      type: "todo_update",
      source: "task_tools",
      items:
        statusRaw === "deleted"
          ? []
          : [
              {
                id,
                content: label,
                status: normalizeTodoStatus(statusRaw),
                activeForm: obj.activeForm ? String(obj.activeForm) : undefined,
              },
            ],
      clear: statusRaw === "deleted",
    };
  }
  return null;
}

/** Pure translator for Claude Code `/cc-mgr` `query/event.message` wire frames. */
export function translateClaudeEvent(rawMsg: unknown): AgentEvent[] {
  if (!rawMsg || typeof rawMsg !== "object") return [];
  const msg = rawMsg as Record<string, unknown>;
  const type = msg.type;

  if ((type === "stream_event" || type === "assistant" || type === "user") && isSubagentMessage(msg)) return [];

  if (type === "x-beatrice-file-preimage" && typeof msg.path === "string") {
    return [
      {
        type: "turn_diff_update",
        diff: "",
        files: [{ path: msg.path, insertions: 0, deletions: 0 }],
      },
    ];
  }

  if (type === "system" && typeof msg.subtype === "string") {
    const sub = msg.subtype;
    if (sub === "compact_boundary") {
      const meta =
        msg.compact_metadata && typeof msg.compact_metadata === "object"
          ? (msg.compact_metadata as Record<string, unknown>)
          : undefined;
      return [
        {
          type: "compact_boundary",
          trigger: meta?.trigger === "manual" ? "manual" : "auto",
          preTokens: typeof meta?.pre_tokens === "number" ? meta.pre_tokens : undefined,
          postTokens: typeof meta?.post_tokens === "number" ? meta.post_tokens : undefined,
        },
      ];
    }
    if (
      sub === "task_started" ||
      sub === "task_progress" ||
      sub === "task_notification" ||
      sub === "task_updated"
    ) {
      const taskId = String(msg.task_id ?? msg.taskId ?? "");
      if (!taskId) return [];
      const patch =
        sub === "task_updated" && msg.patch && typeof msg.patch === "object"
          ? (msg.patch as Record<string, unknown>)
          : undefined;
      if (sub === "task_updated" && patch && patch.status === undefined && patch.error === undefined) {
        return [];
      }
      const rawStatus = String(
        patch?.status ??
          (patch?.error ? "failed" : undefined) ??
          msg.status ??
          (sub === "task_started" || sub === "task_progress" ? "running" : "completed"),
      ).toLowerCase();
      const status: "running" | "completed" | "failed" | "stopped" =
        rawStatus === "failed" || rawStatus === "error"
          ? "failed"
          : rawStatus === "stopped" || rawStatus === "cancelled" || rawStatus === "aborted" || rawStatus === "killed"
            ? "stopped"
            : rawStatus === "completed" || rawStatus === "done" || rawStatus === "success"
              ? "completed"
              : "running";
      const usageObj =
        msg.usage && typeof msg.usage === "object"
          ? (msg.usage as Record<string, unknown>)
          : undefined;
      const desc = patch?.description ?? patch?.error ?? msg.description;
      const workflowProgress = readWorkflowProgress(msg.workflow_progress);
      return [
        {
          type: "agent_task_update",
          update: {
            provider: "claude-code",
            taskId,
            parentToolUseId:
              msg.tool_use_id || msg.parent_tool_use_id
                ? String(msg.tool_use_id ?? msg.parent_tool_use_id)
                : undefined,
            status,
            // Only task_started.description establishes title; task_progress.description is live activity.
            ...(sub === "task_started" && desc ? { title: String(desc) } : {}),
            ...(msg.prompt || desc ? { description: String(msg.prompt || desc) } : {}),
            ...(patch?.error || msg.summary ? { summary: String(patch?.error || msg.summary) } : {}),
            ...(typeof msg.workflow_name === "string" && msg.workflow_name ? { workflowName: msg.workflow_name } : {}),
            ...(workflowProgress ? { workflowProgress } : {}),
            ...(msg.output_file || msg.outputFile
              ? { outputFile: String(msg.output_file ?? msg.outputFile) }
              : {}),
            ...(msg.last_tool_name || msg.lastToolName
              ? { lastToolName: String(msg.last_tool_name ?? msg.lastToolName) }
              : {}),
            ...(msg.task_type || msg.taskType
              ? {
                  taskType: String(msg.task_type ?? msg.taskType) as
                    | "local_agent"
                    | "remote_agent"
                    | "local_bash"
                    | "local_workflow",
                }
              : {}),
            ...(usageObj
              ? {
                  usage: {
                    totalTokens:
                      typeof usageObj.total_tokens === "number"
                        ? usageObj.total_tokens
                        : typeof usageObj.totalTokens === "number"
                          ? usageObj.totalTokens
                          : undefined,
                    toolUses:
                      typeof usageObj.tool_uses === "number"
                        ? usageObj.tool_uses
                        : typeof usageObj.toolUses === "number"
                          ? usageObj.toolUses
                          : undefined,
                    durationMs:
                      typeof usageObj.duration_ms === "number"
                        ? usageObj.duration_ms
                        : typeof usageObj.durationMs === "number"
                          ? usageObj.durationMs
                          : undefined,
                  },
                }
              : {}),
          },
        },
      ];
    }
  }

  if (type === "stream_event" && msg.event && typeof msg.event === "object") {
    const ev = msg.event as Record<string, unknown>;
    if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta === "object") {
      const delta = ev.delta as Record<string, unknown>;
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        return [{ type: "text_delta", text: delta.text }];
      }
      if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        return [{ type: "thinking_delta", text: delta.thinking }];
      }
    }
    if (ev.type === "content_block_start" && ev.content_block && typeof ev.content_block === "object") {
      const block = ev.content_block as Record<string, unknown>;
      if (block.type === "tool_use") {
        const name = String(block.name ?? "Tool");
        const out: AgentEvent[] = [
          {
            type: "tool_start",
            id: String(block.id ?? `tc-${Date.now()}`),
            name,
            summary: summarizeInput(block.input),
            ...toolInputField(name, block.input),
          },
        ];
        const todoEv = extractTodosFromToolUse(name, block.input);
        if (todoEv) out.push(todoEv);
        return out;
      }
    }
    return [];
  }

  if (type === "assistant") {
    if (msg.error === "awb_quota_exceeded") {
      const quota = (msg.awb_quota && typeof msg.awb_quota === "object"
        ? msg.awb_quota
        : {}) as Record<string, unknown>;
      return [
        {
          type: "quota_exceeded",
          message: "Operator quota exceeded",
          resetAt: typeof quota.resetAt === "number" ? quota.resetAt : null,
        },
      ];
    }
    const inner = msg.message as Record<string, unknown> | undefined;
    const blocks = Array.isArray(inner?.content) ? inner!.content : [];
    const out: AgentEvent[] = [];
    if (typeof msg.uuid === "string" && msg.uuid) {
      out.push({ type: "assistant_uuid", uuid: msg.uuid });
    }
    for (const item of blocks) {
      if (!item || typeof item !== "object") continue;
      const b = item as Record<string, unknown>;
      if (b.type === "tool_use") {
        const name = String(b.name ?? "Tool");
        out.push({
          type: "tool_start",
          id: String(b.id ?? `tc-${Date.now()}`),
          name,
          summary: summarizeInput(b.input),
          ...toolInputField(name, b.input),
        });
        const todoEv = extractTodosFromToolUse(name, b.input);
        if (todoEv) out.push(todoEv);
      }
    }
    return out;
  }

  if (type === "user" && msg.message && typeof msg.message === "object") {
    const inner = msg.message as Record<string, unknown>;
    const blocks = Array.isArray(inner.content) ? inner.content : [];
    const out: AgentEvent[] = [];
    // Tool results also arrive as `user` messages with their own uuid; only a real prompt echo
    // may confirm the prompt's rewind anchor.
    const isToolResult = blocks.some((b) => (b as { type?: unknown } | null)?.type === "tool_result");
    if (!isToolResult && typeof msg.uuid === "string" && msg.uuid) {
      out.push({ type: "user_uuid", uuid: msg.uuid, confirmed: true });
    }
    for (const item of blocks) {
      if (!item || typeof item !== "object") continue;
      const b = item as Record<string, unknown>;
      if (b.type === "tool_result") {
        const rawContent = b.content;
        const images = imagesIn(rawContent);
        const text =
          typeof rawContent === "string"
            ? rawContent
            : Array.isArray(rawContent)
              ? withoutImages(rawContent)
                  .map((part) =>
                    part && typeof part === "object" && "text" in part
                      ? String((part as Record<string, unknown>).text ?? "")
                      : JSON.stringify(part),
                  )
                  .join("\n")
              : JSON.stringify(rawContent ?? "");
        out.push({
          type: "tool_result",
          id: String(b.tool_use_id ?? msg.parent_tool_use_id ?? ""),
          output: text,
          ...(images.length > 0 ? { images } : {}),
        });
      }
    }
    return out;
  }

  if (type === "result") {
    const usageObj = (msg.usage && typeof msg.usage === "object" ? msg.usage : {}) as Record<
      string,
      unknown
    >;
    if (msg.is_error) {
      const errs = Array.isArray(msg.errors) ? msg.errors.map(String).join("; ") : "";
      return [{ type: "error", message: errs || String(msg.result || "Turn failed") }];
    }
    return [
      {
        type: "turn_complete",
        usage: {
          inputTokens: typeof usageObj.input_tokens === "number" ? usageObj.input_tokens : undefined,
          outputTokens: typeof usageObj.output_tokens === "number" ? usageObj.output_tokens : undefined,
          costUsd: typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : undefined,
        },
      },
    ];
  }

  return [];
}

/**
 * Rebuilds Claude's task list from TaskCreate / TaskUpdate / TaskList. Ids exist only in the results
 * ("Task #3 created successfully: ..."), and updates usually carry just an id and a status.
 * Ports `maker-shared/messageRender.ts` `applyTaskPlanTool`.
 */
function createTaskPlanTracker() {
  const tasks = new Map<string, SoloTodoItem>();
  const toolById = new Map<string, string>();
  let createdThisTurn = false;

  const snapshot = (): AgentEvent => ({
    type: "todo_update",
    source: "todo_write",
    items: [...tasks.values()],
    clear: tasks.size === 0,
  });
  const label = (o: Record<string, unknown>) => String(o.subject ?? o.content ?? o.title ?? o.description ?? "").trim();

  return {
    startTurn() {
      createdThisTurn = false;
    },
    onToolUse(toolUseId: string, name: string, rawInput: unknown): AgentEvent[] {
      const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
      if (name === "TaskList") toolById.set(toolUseId, name);
      if (name === "TaskCreate") {
        const content = label(input);
        if (!content) return [];
        if (!createdThisTurn) tasks.clear();
        createdThisTurn = true;
        toolById.set(toolUseId, name);
        tasks.set(toolUseId, {
          id: toolUseId,
          content,
          status: "pending",
          activeForm: input.activeForm ? String(input.activeForm) : undefined,
        });
        return [snapshot()];
      }
      if (name !== "TaskUpdate") return [];
      const id = String(input.taskId ?? input.task_id ?? input.id ?? "");
      const existing = tasks.get(id);
      const content = label(input) || existing?.content;
      if (!id || !content) return [];
      if (input.status === "deleted") {
        tasks.delete(id);
      } else {
        tasks.set(id, {
          id,
          content,
          status: input.status === undefined ? (existing?.status ?? "pending") : normalizeTodoStatus(input.status),
          activeForm: input.activeForm ? String(input.activeForm) : existing?.activeForm,
        });
      }
      return [snapshot()];
    },
    onToolResult(toolUseId: string, output: string): AgentEvent[] {
      const name = toolById.get(toolUseId);
      if (!name) return [];
      toolById.delete(toolUseId);
      if (name === "TaskCreate") {
        const id = /^\s*task\s+#(\S+)\s+created successfully:/im.exec(output)?.[1];
        const created = tasks.get(toolUseId);
        if (!id || !created) return [];
        // Re-key in place so the list keeps its order.
        const entries = [...tasks.entries()].map(([key, item]): [string, SoloTodoItem] =>
          key === toolUseId ? [id, { ...item, id }] : [key, item],
        );
        tasks.clear();
        for (const [key, item] of entries) tasks.set(key, item);
        return [snapshot()];
      }
      const listed = [...output.matchAll(/^\s*#(\S+)\s+\[([^\]]+)\]\s*(.*?)(?:\s+\[[^\]]*\])?\s*$/gm)];
      if (listed.length === 0) return [];
      const previous = new Map(tasks);
      tasks.clear();
      for (const [, id, status, subject] of listed) {
        const content = subject.trim() || previous.get(id)?.content;
        if (content) tasks.set(id, { ...previous.get(id), id, content, status: normalizeTodoStatus(status) });
      }
      return [snapshot()];
    },
  };
}

/**
 * Turns the SDK stream of one session into reply text that matches the saved transcript:
 *   - separates text blocks with a blank line (tool calls sit between them),
 *   - shows text and thinking that never streamed (slash-command output, some gateways),
 *   - keeps the readable explanation of an API failure for the `result` that ends the turn.
 */
export function createClaudeStreamTranslator(options: { resumed?: boolean } = {}): {
  /** `now` is when it came; a saved stream is read with the times it was saved with. */
  translate(message: unknown, now?: number): AgentEvent[];
  startTurn(now?: number): void;
  readonly usage: ClaudeTurnUsage;
} {
  const usage = new ClaudeTurnUsage(options);
  let hasText = false;
  let blockBreakPending = false;
  let textStreamed = false;
  let thinkingStreamed = false;
  let apiErrorText = "";
  let apiErrorTag: string | undefined;
  /** The last message of the model held something: a text or a tool to run. */
  let substance = false;
  let compacted = false;
  /** By window of the subscription; it stays known after the turn. */
  const usedUpUntil = new Map<string, number>();
  const taskPlan = createTaskPlanTracker();

  const startTurn = () => {
    taskPlan.startTurn();
    hasText = false;
    blockBreakPending = false;
    textStreamed = false;
    thinkingStreamed = false;
    apiErrorText = "";
    apiErrorTag = undefined;
    substance = false;
    compacted = false;
  };

  const textEvent = (text: string): AgentEvent => {
    const prefix = blockBreakPending && hasText ? "\n\n" : "";
    blockBreakPending = false;
    hasText = true;
    return { type: "text_delta", text: prefix + text };
  };

  const translate = (message: unknown, now = Date.now()): AgentEvent[] => {
    const events = translateClaudeEvent(message).filter(
      (e) => !(e.type === "todo_update" && e.source === "task_tools"),
    );
    if (!message || typeof message !== "object") return events;
    const msg = message as Record<string, unknown>;
    usage.observe(msg, now);
    if (isSubagentMessage(msg)) return events;
    if (msg.type === "system" && msg.subtype === "compact_boundary") compacted = true;
    if (msg.type === "rate_limit_event") {
      const info = (msg.rate_limit_info ?? {}) as { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown };
      const window = String(info.rateLimitType ?? "");
      if (info.status !== "rejected") usedUpUntil.delete(window);
      else if (typeof info.resetsAt === "number" && info.resetsAt > 0) usedUpUntil.set(window, info.resetsAt > 1e12 ? info.resetsAt : info.resetsAt * 1000);
      return events;
    }

    if (msg.type === "stream_event") {
      const ev = msg.event as { type?: unknown; content_block?: { type?: unknown } } | undefined;
      if (ev?.type === "content_block_start" && ev.content_block?.type === "text") blockBreakPending = hasText;
      return events.map((e) => {
        if (e.type === "thinking_delta") thinkingStreamed = true;
        if (e.type !== "text_delta" || !e.text) return e;
        textStreamed = true;
        return textEvent(e.text);
      });
    }

    if (msg.type === "assistant") {
      const content = (msg.message as { content?: unknown } | undefined)?.content;
      const blocks = (Array.isArray(content) ? content : []) as Array<Record<string, unknown> | null>;
      const textOf = (kind: "text" | "thinking") =>
        blocks
          .filter((b) => b?.type === kind && typeof b[kind] === "string")
          .map((b) => String(b![kind]))
          .join("\n\n");
      const text = textOf("text");
      if (msg.error) {
        apiErrorText = text || `SDK error: ${String(msg.error)}`;
        apiErrorTag = String(msg.error);
        return events;
      }
      substance = Boolean(text.trim()) || blocks.some((b) => b?.type === "tool_use");
      apiErrorText = "";
      const missed: AgentEvent[] = [];
      const thinking = textOf("thinking");
      if (thinking) {
        if (!thinkingStreamed) missed.push({ type: "thinking_delta", text: thinking });
        thinkingStreamed = false;
      }
      if (text) {
        if (!textStreamed) {
          blockBreakPending = hasText;
          missed.push(textEvent(text));
        }
        textStreamed = false;
      }
      const planEvents = blocks
        .filter((b) => b?.type === "tool_use")
        .flatMap((b) => taskPlan.onToolUse(String(b!.id ?? ""), String(b!.name ?? ""), b!.input));
      return [...missed, ...events, ...planEvents];
    }

    if (msg.type === "user") {
      return [...events, ...events.flatMap((e) => (e.type === "tool_result" ? taskPlan.onToolResult(e.id, e.output) : []))];
    }

    if (msg.type === "result") {
      const readable = apiErrorText;
      const tag = apiErrorTag;
      const answered = hasText;
      const silent = !answered && !substance && !compacted && !(typeof msg.result === "string" && msg.result.trim());
      // Anything after this belongs to a new reply.
      startTurn();
      const turnUsage = usage.finish(msg, now);
      if (msg.is_error) {
        const resets = [...usedUpUntil.values()].filter((at) => at > now);
        return events.map((e) => {
          if (e.type !== "error") return e;
          const text = e.message === "Turn failed" && readable ? readable : e.message;
          const cause = causeOfTurnError({ message: text, tag, ...(typeof msg.api_error_status === "number" ? { status: msg.api_error_status } : {}) });
          return { ...e, message: text, ...(cause ? { cause } : {}), ...(cause === "usage-limit" && resets.length > 0 ? { resetAt: Math.max(...resets) } : {}) };
        });
      }
      const completed = events.map((e) => (e.type === "turn_complete" ? { ...e, usage: turnUsage, ...(silent ? { silent } : {}) } : e));
      if (!answered && typeof msg.result === "string" && msg.result.trim()) {
        return [{ type: "text_delta", text: msg.result }, ...completed];
      }
      return completed;
    }
    return events;
  };

  return {
    translate,
    startTurn: (now) => {
      startTurn();
      usage.startTurn(now);
    },
    usage,
  };
}

