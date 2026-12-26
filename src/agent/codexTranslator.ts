/**
 * [INPUT]:  Raw Codex `/codex-app-server` JSON-RPC notifications.
 * [OUTPUT]: Pure event translators & helpers (`buildCodexUserInputResponse`, `buildCodexTurnSteerParams`,
 *           `translateCodexNotification`, `createCodexStreamTranslator`, `asRecord`).
 * [POS]:    `src/agent/`, decoupled from the WebSocket runtime so `codexRuntime.ts` can be lazy-split cleanly.
 */
import { toolInputField } from "./tasks/toolInput";
import { codexPicture, imagesIn, withoutImages, type ToolImage } from "./toolImages";
import { causeOfTurnError } from "./turnErrors";
import type { AgentEvent, AskUserQuestionItem, SoloTodoItem } from "./types";
import { CODEX_ASK_USER_TOOL } from "./upstream/prompts";
import { CodexTurnUsage } from "./usage/turnUsage";

export 
const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function codexFileChanges(item: Record<string, unknown>): Array<{ kind: string; path: string }> {
  if (!Array.isArray(item.changes)) return [];
  return item.changes
    .map((raw) => {
      const change = asRecord(raw);
      const kind = typeof change.kind === "string" ? change.kind : String(asRecord(change.kind).type ?? "update");
      return { kind, path: String(change.path ?? "") };
    })
    .filter((c) => c.path);
}

function codexToolSummary(item: Record<string, unknown>): string {
  const changes = codexFileChanges(item);
  if (changes.length > 0) return changes.map((c) => c.path).join(", ");
  const query = item.query || asRecord(item.action).query;
  return String(item.command ?? item.tool ?? (query || item.path || item.type));
}

function codexBlocks(item: Record<string, unknown>): unknown[] {
  const { content } = asRecord(item.result);
  return Array.isArray(content) ? content : Array.isArray(item.contentItems) ? item.contentItems : [];
}

function codexImages(item: Record<string, unknown>): ToolImage[] {
  if (item.type === "imageGeneration") return codexPicture(item);
  if (item.type === "imageView") return typeof item.path === "string" && item.path ? [{ src: item.path }] : [];
  return imagesIn(codexBlocks(item));
}

/** The node marks a turn it has stopped because the account's own quota is used up. */
function codexError(err: Record<string, unknown>, otherwise: string): AgentEvent {
  const message = String(err.message ?? otherwise);
  const quota = asRecord(err.awbQuota);
  if (quota.code === "QUOTA_EXCEEDED") return { type: "quota_exceeded", message, resetAt: typeof quota.resetAt === "number" ? quota.resetAt : null };
  const info = err.codexErrorInfo;
  const tag = typeof info === "string" ? info : Object.keys(asRecord(info))[0];
  const status = Number(asRecord(Object.values(asRecord(info))[0]).httpStatusCode) || undefined;
  const cause = causeOfTurnError({ message, tag, status });
  return { type: "error", message, ...(cause ? { cause } : {}) };
}

/** Upstream `translator.ts` `mcpToolCallResultToFullText`: text blocks, else the structured payload. */
function codexToolOutput(item: Record<string, unknown>): string {
  const error = asRecord(item.error).message;
  if (typeof error === "string" && error) return error;
  const direct = item.aggregatedOutput ?? item.output;
  if (typeof direct === "string") return direct;
  const changes = codexFileChanges(item);
  if (changes.length > 0) return changes.map((c) => `${c.kind} ${c.path}`).join("\n");
  // The picture itself is shown beside it.
  if (item.type === "imageGeneration") return String(item.revisedPrompt || item.status || "completed");
  if (typeof item.result === "string") return item.result;
  const result = asRecord(item.result);
  const blocks = withoutImages(codexBlocks(item));
  const texts = blocks
    .map((b) => (typeof b === "string" ? b : asRecord(b).text))
    .filter((text): text is string => typeof text === "string" && text.length > 0);
  if (texts.length > 0) return texts.join("\n");
  const payload = result.structuredContent ?? (blocks.length > 0 ? blocks : undefined);
  if (payload !== undefined) return JSON.stringify(payload, null, 2);
  return String(item.status ?? "completed");
}

export function parseCodexQuestions(raw: unknown): AskUserQuestionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: String(item.id ?? item.question ?? ""),
      header: item.header ? String(item.header) : undefined,
      question: String(item.question ?? ""),
      options: Array.isArray(item.options)
        ? item.options
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
            .map((o) => ({
              label: String(o.label ?? ""),
              description: o.description ? String(o.description) : undefined,
            }))
            .filter((o) => o.label.length > 0)
        : [],
      // Codex requestUserInput is always single-select in reference interaction-broker.ts.
      multiSelect: false,
      isSecret: Boolean(item.isSecret),
    }))
    .filter((q) => q.question.length > 0);
}

/** Build verified Codex `item/tool/requestUserInput` response (refuses isSecret questions with empty answers). */
export function buildCodexUserInputResponse(
  questions: readonly AskUserQuestionItem[],
  answers: Record<string, string>,
): { answers: Record<string, { answers: string[] }> } {
  const mapped: Record<string, { answers: string[] }> = {};
  for (const q of questions) {
    if (q.isSecret) {
      mapped[q.id] = { answers: [] };
      continue;
    }
    const raw = (answers[q.id] ?? answers[q.question] ?? "").trim();
    if (!raw) {
      mapped[q.id] = { answers: [] };
      continue;
    }
    if (raw.startsWith("[")) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          mapped[q.id] = { answers: parsed.map(String).filter(Boolean) };
          continue;
        }
      } catch {
        // Fallback to plain string below
      }
    }
    mapped[q.id] = { answers: [raw] };
  }
  return { answers: mapped };
}

/** Build verified Codex `turn/steer` mid-turn steering params (omits jsonrpc, uses expectedTurnId). */
export function buildCodexTurnSteerParams(
  threadId: string,
  expectedTurnId: string,
  text: string,
): Record<string, unknown> {
  return {
    threadId,
    input: [{ type: "text", text }],
    expectedTurnId,
  };
}

const CODEX_TOOL_ITEM_TYPES = new Set([
  "commandExecution",
  "mcpToolCall",
  "dynamicToolCall",
  "fileChange",
  "webSearch",
  "imageView",
  "imageGeneration",
  "sleep",
]);

function normalizeCodexAgentStateStatus(raw: unknown): "running" | "completed" | "failed" | "stopped" {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "failed" || s === "error") return "failed";
  if (s === "stopped" || s === "interrupted" || s === "cancelled" || s === "canceled") return "stopped";
  if (s === "done" || s === "completed" || s === "succeeded") return "completed";
  return "running";
}

export function summarizeCollabSpawnTitle(item: Record<string, unknown>, receiverIds: string[]): string {
  const agentPath = typeof item.agentPath === "string" ? item.agentPath.trim() : "";
  if (agentPath) {
    const leaf = agentPath.split("/").filter(Boolean).pop();
    if (leaf) return leaf;
  }
  const prompt = typeof item.prompt === "string" ? item.prompt.trim().replace(/\s+/g, " ") : "";
  if (prompt) return prompt.length > 48 ? `${prompt.slice(0, 48)}…` : prompt;
  return receiverIds[0] ? `Subagent ${receiverIds[0].slice(0, 6)}` : "Codex Subagent";
}

export function resolveCollabSpawnStatus(
  method: string,
  item: Record<string, unknown>,
  receiverIds: string[],
): "running" | "completed" | "failed" | "stopped" {
  if (String(item.status ?? "").toLowerCase() === "failed") return "failed";
  if (method !== "item/completed") return "running";
  const states =
    item.agentsStates && typeof item.agentsStates === "object"
      ? (item.agentsStates as Record<string, Record<string, unknown>>)
      : null;
  if (!states || receiverIds.length === 0) return "running";
  let sawAny = false;
  let allTerminal = true;
  let anyFailed = false;
  let anyStopped = false;
  for (const id of receiverIds) {
    const entry = states[id];
    if (!entry || typeof entry !== "object") {
      allTerminal = false;
      continue;
    }
    sawAny = true;
    const st = normalizeCodexAgentStateStatus(entry.status);
    if (st === "running") allTerminal = false;
    else if (st === "failed") anyFailed = true;
    else if (st === "stopped") anyStopped = true;
  }
  if (!sawAny || !allTerminal) return "running";
  if (anyFailed) return "failed";
  if (anyStopped) return "stopped";
  return "completed";
}

export function extractCollabReceiverIds(item: Record<string, unknown>): string[] {
  const raw = item.receiverThreadIds;
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => String(v ?? "").trim()).filter(Boolean);
}

export function extractCodexChildToolName(item: Record<string, unknown>): string | null {
  const t = String(item.type ?? "");
  if (t === "commandExecution") return "exec";
  if (t === "mcpToolCall") {
    const server = typeof item.server === "string" ? item.server.trim() : "";
    const tool = typeof item.tool === "string" ? item.tool.trim() : "";
    return server && tool ? `mcp:${server}:${tool}` : tool || "mcp";
  }
  if (t === "collabAgentToolCall") {
    const tool = typeof item.tool === "string" ? item.tool.trim() : "collab";
    return `collab:${tool}`;
  }
  if (CODEX_TOOL_ITEM_TYPES.has(t)) return t;
  return null;
}

/** Pure translator for Codex `/codex-app-server` NDJSON notifications (without `"jsonrpc": "2.0"`). */
export function translateCodexNotification(method: string, rawParams: unknown): AgentEvent[] {
  const params = (rawParams && typeof rawParams === "object" ? rawParams : {}) as Record<
    string,
    unknown
  >;

  if (method === "item/agentMessage/delta" && typeof params.delta === "string") {
    return [{ type: "text_delta", text: params.delta }];
  }

  if (
    (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") &&
    typeof params.delta === "string"
  ) {
    return [{ type: "thinking_delta", text: params.delta }];
  }

  if (method === "turn/plan/updated") {
    const planArr = Array.isArray(params.plan) ? params.plan : [];
    const items: SoloTodoItem[] = planArr
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
      .map((entry, idx) => {
        const st = String(entry.status ?? "pending").toLowerCase();
        const status: SoloTodoItem["status"] =
          st === "completed" || st === "done"
            ? "completed"
            : st === "in_progress" || st === "inprogress"
              ? "in_progress"
              : "pending";
        return {
          id: `codex-plan-${idx}`,
          content: String(entry.step ?? entry.content ?? "").trim(),
          status,
        };
      })
      .filter((it) => it.content.length > 0);
    return [{ type: "todo_update", items, source: "codex_plan", clear: items.length === 0 }];
  }

  if (method === "turn/diff/updated" && typeof params.diff === "string") {
    return [{ type: "turn_diff_update", diff: params.diff }];
  }

  if (
    (method === "item/started" || method === "item/updated" || method === "item/completed") &&
    params.item &&
    typeof params.item === "object"
  ) {
    const item = params.item as Record<string, unknown>;
    const t = String(item.type ?? "");
    if (t === "contextCompaction") {
      return method === "item/updated" ? [] : [{ type: "compact_boundary", trigger: "auto" }];
    }
    if (t === "collabAgentToolCall") {
      const id = String(item.id ?? `cx-collab-${Date.now()}`);
      const tool = String(item.tool ?? "collab").trim();
      const receiverIds = extractCollabReceiverIds(item);
      const out: AgentEvent[] = [];
      if (method === "item/started") {
        out.push({
          type: "tool_start",
          id,
          name: `collab:${tool}`,
          summary: String(item.prompt ?? receiverIds.join(", ") ?? tool),
          ...toolInputField(`collab:${tool}`, item),
        });
      } else if (method === "item/completed") {
        out.push({
          type: "tool_result",
          id,
          output: String(item.status ?? "completed"),
        });
      }
      if (tool.toLowerCase().startsWith("spawn") && receiverIds.length > 0) {
        const model = typeof item.model === "string" && item.model.trim() ? item.model.trim() : undefined;
        const prompt = typeof item.prompt === "string" && item.prompt.trim() ? item.prompt.trim() : undefined;
        out.push({
          type: "agent_task_update",
          update: {
            provider: "codex",
            taskId: id,
            parentToolUseId: id,
            taskType: "local_agent",
            status: resolveCollabSpawnStatus(method, item, receiverIds),
            title: summarizeCollabSpawnTitle(item, receiverIds),
            model,
            description: prompt,
          },
        });
      }
      return out;
    }
    if (t === "subAgentActivity") {
      const kind = String(item.kind ?? "").toLowerCase();
      const childId = typeof item.agentThreadId === "string" ? item.agentThreadId.trim() : "";
      if (kind === "started" && childId) {
        const id = String(item.id ?? `cx-sub-${childId}`);
        const model = typeof item.model === "string" && item.model.trim() ? item.model.trim() : undefined;
        return [
          {
            type: "agent_task_update",
            update: {
              provider: "codex",
              taskId: id,
              parentToolUseId: id,
              taskType: "local_agent",
              status: "running",
              title: summarizeCollabSpawnTitle(item, [childId]),
              model,
            },
          },
        ];
      }
      return [];
    }
    if (CODEX_TOOL_ITEM_TYPES.has(t)) {
      if (method === "item/started") {
        const summary = codexToolSummary(item);
        return [
          {
            type: "tool_start",
            id: String(item.id ?? `cx-${Date.now()}`),
            name: t,
            summary,
            ...toolInputField(t, item),
          },
        ];
      }
      if (method === "item/completed") {
        // Which files it was, or what was searched for, may only be known at the end.
        const named = t === "fileChange" || t === "webSearch" ? toolInputField(t, item) : {};
        const again: AgentEvent[] = named.args ? [{ type: "tool_start", id: String(item.id ?? ""), name: t, summary: codexToolSummary(item), ...named }] : [];
        const images = codexImages(item);
        return [...again, { type: "tool_result", id: String(item.id ?? ""), output: codexToolOutput(item), ...(images.length > 0 ? { images } : {}) }];
      }
    }
    return [];
  }

  if (method === "turn/completed" && params.turn && typeof params.turn === "object") {
    const turn = params.turn as Record<string, unknown>;
    if (turn.status === "failed") {
      const err = (turn.error && typeof turn.error === "object" ? turn.error : {}) as Record<
        string,
        unknown
      >;
      return [codexError(err, "Codex turn failed")];
    }
    return [{ type: "turn_complete", turnId: typeof turn.id === "string" ? turn.id : undefined }];
  }

  if (method === "error") {
    const err = (params.error && typeof params.error === "object" ? params.error : {}) as Record<
      string,
      unknown
    >;
    if (!params.willRetry) {
      return [codexError(err, "Codex transport error")];
    }
  }

  return [];
}

/**
 * Turns the notifications of one thread into reply text as it stands in the saved transcript: separate messages and reasoning
 * sections are joined with a blank line, and a message that never streamed is shown when it is complete.
 */
export function createCodexStreamTranslator(usage: CodexTurnUsage): { translate(method: string, params: unknown, now?: number): AgentEvent[]; startTurn(now?: number): void } {
  let lastTextItemId: string | null = null;
  let lastReasoningPart: string | null = null;
  const streamedTextItems = new Set<string>();
  return {
    startTurn(now) {
      lastTextItemId = null;
      lastReasoningPart = null;
      streamedTextItems.clear();
      usage.startTurn(now);
    },
    translate(method, rawParams, now) {
      const p = asRecord(rawParams);
      const events = translateCodexNotification(method, rawParams);
      if (method === "item/completed") {
        const item = asRecord(p.item);
        const id = String(item.id ?? "");
        if (item.type !== "agentMessage" || typeof item.text !== "string" || !item.text || streamedTextItems.has(id)) return events;
        const gap = lastTextItemId !== null && lastTextItemId !== id ? "\n\n" : "";
        lastTextItemId = id;
        return [...events, { type: "text_delta", text: gap + item.text }];
      }
      return events.map((ev) => {
        if (ev.type === "text_delta") {
          const id = String(p.itemId ?? "");
          const gap = lastTextItemId !== null && lastTextItemId !== id ? "\n\n" : "";
          lastTextItemId = id;
          streamedTextItems.add(id);
          return { ...ev, text: gap + ev.text };
        }
        if (ev.type === "thinking_delta") {
          const part = `${String(p.itemId ?? "")}:${String(p.summaryIndex ?? p.contentIndex ?? 0)}`;
          const gap = lastReasoningPart !== null && lastReasoningPart !== part ? "\n\n" : "";
          lastReasoningPart = part;
          return { ...ev, text: gap + ev.text };
        }
        if (ev.type === "turn_complete") {
          const turnUsage = usage.finish(now);
          return turnUsage ? { ...ev, usage: turnUsage } : ev;
        }
        return ev;
      });
    },
  };
}

/** Build verified Codex `thread/start` / `thread/resume` params matching maker-core codex/index.ts. */
