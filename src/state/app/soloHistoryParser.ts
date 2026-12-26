/**
 * INPUT:  Raw Claude Code / Codex JSONL transcript strings and Execution Node `transcript_list` file lists
 * OUTPUT: Pure `parseTranscriptJsonlToSoloMessages` and `matchTranscriptPathForSession` helpers
 * POS:    Pure leaf parser for Solo remote history recovery (`src/state/app/`, re-exported by `soloSessionHistory.ts`)
 */
import { toolInputField } from "../../agent/tasks/toolInput";
import { imagesIn, type ToolImage } from "../../agent/toolImages";
import type {
  SoloMessage,
  SoloMessageUsage,
  SoloSessionItem,
  SoloStep,
  SoloToolCall,
} from "../../transport/types";
import { spokenText } from "./agentText";
import { joinSteps, resultImages } from "./replySteps";

const SYNTHETIC_CLAUDE_XML_TAGS =
  /<(local-command-caveat|command-name|command-message|command-args|local-command-stdout|local-command-stderr|task-notification|ide_opened_file)\b[^>]*>[\s\S]*?<\/\1>/gi;
const CODEX_FILE_CITATION_RE = /:codex-file-citation\{[^}]*\}/g;

function sanitizeTranscriptText(raw: string, role: "user" | "assistant"): string {
  let cleaned = raw;
  if (role === "user") {
    cleaned = spokenText(cleaned.replace(SYNTHETIC_CLAUDE_XML_TAGS, ""));
  } else {
    cleaned = cleaned.replace(CODEX_FILE_CITATION_RE, "");
  }
  return cleaned.trim();
}

function stringifyToolResultContent(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const part of raw) {
      if (typeof part === "string" && part.trim()) {
        parts.push(part.trim());
      } else if (part && typeof part === "object") {
        const obj = part as Record<string, unknown>;
        if (typeof obj.text === "string" && obj.text.trim()) {
          parts.push(obj.text.trim());
        }
      }
    }
    return parts.join("\n").trim();
  }
  if (raw && typeof raw === "object") {
    try {
      return JSON.stringify(raw);
    } catch {
      // Non-serializable object falls back to empty string.
      return "";
    }
  }
  return "";
}

function parseJsonObject(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    // Non-JSON string falls back to null; caller treats it as raw text.
    return null;
  }
}

function extractTextAndBlocks(
  rawContent: unknown,
  role: "user" | "assistant",
  at: number,
): {
  text: string;
  thinking: string;
  toolCalls: SoloToolCall[];
  steps: SoloStep[];
  toolResults: Array<{ toolUseId: string; output: string; images: ToolImage[] }>;
} {
  if (typeof rawContent === "string") {
    const text = sanitizeTranscriptText(rawContent, role);
    return {
      text,
      thinking: "",
      toolCalls: [],
      steps: text ? [{ kind: "text", from: 0, at }] : [],
      toolResults: [],
    };
  }
  if (!Array.isArray(rawContent)) {
    return { text: "", thinking: "", toolCalls: [], steps: [], toolResults: [] };
  }
  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const toolCalls: SoloToolCall[] = [];
  const steps: SoloStep[] = [];
  const put = (kind: "text" | "thinking", parts: string[], part: string, gap: string) => {
    steps.push({ kind, from: parts.reduce((length, before) => length + before.length + gap.length, 0), at });
    parts.push(part);
  };
  const toolResults: Array<{ toolUseId: string; output: string; images: ToolImage[] }> = [];
  for (const part of rawContent) {
    if (!part || typeof part !== "object") continue;
    const block = part as Record<string, unknown>;
    const kind = String(block.type ?? "");
    if ((kind === "text" || kind === "input_text" || kind === "output_text") && typeof block.text === "string") {
      const cleaned = sanitizeTranscriptText(block.text, role);
      if (cleaned) put("text", textParts, cleaned, "\n\n");
    } else if (kind === "thinking" && typeof block.thinking === "string") {
      if (block.thinking.trim()) put("thinking", thinkingParts, block.thinking.trim(), "\n");
    } else if (kind === "tool_use" && typeof block.name === "string") {
      const id = String(block.id ?? `tool-${toolCalls.length + 1}`);
      const summary =
        block.input && typeof block.input === "object"
          ? JSON.stringify(block.input).slice(0, 160)
          : String(block.input ?? "");
      toolCalls.push({
        id,
        name: block.name,
        summary,
        ...toolInputField(block.name, block.input),
        output: "",
      });
      steps.push({ kind: "tool", id, at });
    } else if (kind === "tool_result") {
      const toolUseId = typeof block.tool_use_id === "string" ? block.tool_use_id.trim() : "";
      const output = stringifyToolResultContent(block.content);
      if (toolUseId) {
        toolResults.push({ toolUseId, output, images: imagesIn(block.content) });
      }
    }
  }
  return {
    text: textParts.join("\n\n").trim(),
    thinking: thinkingParts.join("\n").trim(),
    toolCalls,
    steps,
    toolResults,
  };
}

function extractMessageUsage(rawMsg: Record<string, unknown> | undefined): SoloMessageUsage | undefined {
  const usageObj = rawMsg?.usage as Record<string, unknown> | undefined;
  if (!usageObj || typeof usageObj !== "object") return undefined;
  const rawIn = Number(usageObj.input_tokens ?? usageObj.inputTokens ?? 0);
  const rawOut = Number(usageObj.output_tokens ?? usageObj.outputTokens ?? 0);
  const rawCost = Number(usageObj.cost_usd ?? usageObj.costUsd ?? 0);
  const rawRead = Number(usageObj.cache_read_input_tokens ?? 0);
  const rawCreate = Number(usageObj.cache_creation_input_tokens ?? 0);
  const inputTokens = Number.isFinite(rawIn) && rawIn > 0 ? rawIn : 0;
  const cacheReadTokens = Number.isFinite(rawRead) && rawRead > 0 ? rawRead : 0;
  const cacheCreateTokens = Number.isFinite(rawCreate) && rawCreate > 0 ? rawCreate : 0;
  const contextTokens = inputTokens + cacheReadTokens + cacheCreateTokens;
  const outputTokens = Number.isFinite(rawOut) && rawOut > 0 ? rawOut : 0;
  const costUsd = Number.isFinite(rawCost) && rawCost > 0 ? rawCost : 0;
  if (contextTokens === 0 && outputTokens === 0 && costUsd === 0) {
    return undefined;
  }
  return {
    ...(cacheReadTokens > 0 || cacheCreateTokens > 0
      ? { cacheReadTokens, cacheCreateTokens, contextTokens }
      : {}),
    ...(typeof rawMsg?.model === "string" && rawMsg.model && !rawMsg.model.startsWith("<")
      ? { model: rawMsg.model }
      : {}),
    ...(inputTokens > 0 ? { inputTokens } : {}),
    ...(outputTokens > 0 ? { outputTokens } : {}),
    ...(costUsd > 0 ? { costUsd } : {}),
  };
}

function parseTimestampMs(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function attachToolOutput(
  out: SoloMessage[],
  toolUseId: string,
  output: string,
  completedAt?: number,
  images?: readonly ToolImage[],
): void {
  if (!toolUseId) return;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const calls = out[i].toolCalls;
    if (!calls || calls.length === 0) continue;
    const target = calls.find((tc) => tc.id === toolUseId);
    if (target) {
      if (output) {
        target.output = output.slice(0, 8000);
      }
      Object.assign(target, resultImages(target, output, images));
      if (completedAt !== undefined && Number.isFinite(completedAt)) {
        target.endedAt = completedAt;
        out[i].completedAt = Math.max(out[i].completedAt ?? out[i].createdAt, completedAt);
      }
      return;
    }
  }
}

/**
 * Pure parser converting Claude Code / Codex JSONL transcript content into SoloMessage[].
 *
 * - Ignores non-conversational metadata records (`isMeta`, `isSidechain`, `summary`,
 *   `session_meta`, `turn_context`, `event_msg`, `developer`/`system` messages) and strips
 *   synthetic Claude command/IDE XML wrappers & Codex internal file citation syntax.
 * - Pairs Claude `tool_result` blocks and Codex `function_call_output` items back onto
 *   matching assistant `toolCalls`.
 * - Merges consecutive Claude assistant lines sharing the same `message.id`.
 * - Scopes every generated ID with `sessionId` (and disambiguates duplicate UUIDs) so
 *   SQLite `PRIMARY KEY (owner, id)` can never collide across forked/sibling sessions (H-3).
 */
export function parseTranscriptJsonlToSoloMessages(
  rawJsonl: string,
  sessionId: string,
): SoloMessage[] {
  const lines = rawJsonl.split(/\r?\n/);
  const out: SoloMessage[] = [];
  const seenIds = new Set<string>();
  let seq = 0;
  let lastAssistantMessageKey: string | null = null;

  const allocId = (rawUuid: unknown): string => {
    seq += 1;
    const base =
      typeof rawUuid === "string" && rawUuid.trim()
        ? `hist-${sessionId}-${rawUuid.trim()}`
        : `hist-${sessionId}-${seq}`;
    const id = seenIds.has(base) ? `${base}-${seq}` : base;
    seenIds.add(id);
    return id;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      // Skip malformed JSONL transcript lines without aborting history recovery.
      continue;
    }
    if (rec.isMeta === true || rec.isSidechain === true) continue;

    const topType = String(rec.type ?? "");
    const createdAt = parseTimestampMs(rec.timestamp ?? rec.createdAt ?? rec.created_at, Date.now() + seq);

    // Codex non-message response_items: function_call, function_call_output, reasoning
    if (topType === "response_item") {
      const payload = rec.payload as Record<string, unknown> | undefined;
      const payloadType = String(payload?.type ?? "");
      if (payloadType === "function_call_output" || payloadType === "custom_tool_call_output") {
        const callId = typeof payload?.call_id === "string" ? payload.call_id.trim() : "";
        const output = stringifyToolResultContent(payload?.output);
        attachToolOutput(out, callId, output, createdAt, imagesIn(payload?.output));
        continue;
      }
      if (payloadType === "function_call" || payloadType === "custom_tool_call") {
        const callId =
          typeof payload?.call_id === "string" && payload.call_id.trim()
            ? payload.call_id.trim()
            : `codex-tool-${seq + 1}`;
        const name = typeof payload?.name === "string" ? payload.name : "tool";
        const argsRaw = payload?.arguments ?? payload?.input ?? "";
        const summary =
          typeof argsRaw === "string" ? argsRaw.slice(0, 160) : JSON.stringify(argsRaw).slice(0, 160);
        const toolCall: SoloToolCall = {
          id: callId,
          name,
          summary,
          ...toolInputField(name, parseJsonObject(argsRaw) ?? argsRaw),
          output: "",
        };
        const step: SoloStep = { kind: "tool", id: callId, at: createdAt };
        const prev = out[out.length - 1];
        if (prev && prev.role === "assistant") {
          prev.steps = joinSteps(prev, [step], 0, 0);
          prev.toolCalls = [...(prev.toolCalls ?? []), toolCall];
        } else {
          out.push({
            id: allocId(undefined),
            sessionId,
            role: "assistant",
            content: "",
            toolCalls: [toolCall],
            steps: [step],
            createdAt,
            completedAt: createdAt,
            streaming: false,
          });
        }
        lastAssistantMessageKey = null;
        continue;
      }
      if (payloadType === "reasoning") {
        const summaryArr = Array.isArray(payload?.summary) ? payload.summary : [];
        const summaryTexts = summaryArr
          .map((item) =>
            item && typeof item === "object" && typeof (item as Record<string, unknown>).text === "string"
              ? String((item as Record<string, unknown>).text).trim()
              : "",
          )
          .filter(Boolean);
        if (summaryTexts.length > 0) {
          const thinkingText = summaryTexts.join("\n");
          const prev = out[out.length - 1];
          if (prev && prev.role === "assistant" && !prev.content) {
            prev.steps = joinSteps(
              prev,
              [{ kind: "thinking", from: 0, at: createdAt }],
              0,
              prev.thinking ? prev.thinking.length + 1 : 0,
            );
            prev.thinking = prev.thinking ? `${prev.thinking}\n${thinkingText}` : thinkingText;
          } else {
            out.push({
              id: allocId(undefined),
              sessionId,
              role: "assistant",
              content: "",
              thinking: thinkingText,
              steps: [{ kind: "thinking", from: 0, at: createdAt }],
              createdAt,
              completedAt: createdAt,
              streaming: false,
            });
          }
        }
        continue;
      }
    }

    let role: "user" | "assistant" | null = null;
    let contentField: unknown = null;
    let msgObj: Record<string, unknown> | undefined;

    if (topType === "user" || topType === "assistant") {
      role = topType;
      msgObj = rec.message as Record<string, unknown> | undefined;
      contentField = msgObj?.content ?? rec.content;
    } else if (topType === "response_item") {
      const payload = rec.payload as Record<string, unknown> | undefined;
      const payloadType = String(payload?.type ?? "");
      if (payloadType && payloadType !== "message") continue;
      const payloadRole = String(payload?.role ?? "");
      if (payloadRole === "user" || payloadRole === "assistant") {
        role = payloadRole;
        contentField = payload?.content;
      }
    } else if (rec.role === "user" || rec.role === "assistant") {
      role = rec.role;
      contentField = rec.content;
    }

    if (!role) continue;
    const { text, thinking, toolCalls, steps, toolResults } = extractTextAndBlocks(
      contentField,
      role,
      createdAt,
    );

    if (role === "user" && toolResults.length > 0) {
      for (const trItem of toolResults) {
        attachToolOutput(out, trItem.toolUseId, trItem.output, createdAt, trItem.images);
      }
    }

    if (!text && !thinking && toolCalls.length === 0) continue;

    const usage = role === "assistant" ? extractMessageUsage(msgObj) : undefined;
    const msgGroupId =
      role === "assistant" && typeof msgObj?.id === "string" && msgObj.id.trim()
        ? msgObj.id.trim()
        : null;

    if (
      role === "assistant" &&
      msgGroupId &&
      lastAssistantMessageKey === msgGroupId &&
      out.length > 0 &&
      out[out.length - 1].role === "assistant"
    ) {
      const prev = out[out.length - 1];
      prev.steps = joinSteps(
        prev,
        steps,
        prev.content ? prev.content.length + 2 : 0,
        prev.thinking ? prev.thinking.length + 1 : 0,
      );
      if (text) prev.content = prev.content ? `${prev.content}\n\n${text}` : text;
      if (thinking) prev.thinking = prev.thinking ? `${prev.thinking}\n${thinking}` : thinking;
      if (toolCalls.length > 0) prev.toolCalls = [...(prev.toolCalls ?? []), ...toolCalls];
      if (usage) prev.usage = usage;
      prev.completedAt = Math.max(prev.completedAt ?? prev.createdAt, createdAt);
      continue;
    }

    const rawRemoteUuid = typeof rec.uuid === "string" && rec.uuid.trim() ? rec.uuid.trim() : undefined;
    out.push({
      id: allocId(rec.uuid),
      sessionId,
      role,
      content: text,
      ...(rawRemoteUuid ? { remoteUuid: rawRemoteUuid } : {}),
      ...(thinking ? { thinking } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(role === "assistant" ? { steps } : {}),
      ...(usage ? { usage } : {}),
      createdAt,
      ...(role === "assistant" ? { completedAt: createdAt } : {}),
      streaming: false,
    });
    lastAssistantMessageKey = role === "assistant" ? msgGroupId : null;
  }

  return out;
}

function posixBasename(remotePath: string): string {
  const normalized = remotePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function isSubagentTranscriptPath(remotePath: string): boolean {
  const normalized = remotePath.replace(/\\/g, "/").toLowerCase();
  return normalized.includes("/subagents/");
}

/**
 * Matches a remote transcript file path against a session's `resumeId` / `serverSessionId`.
 *
 * Strictly excludes `/subagents/` files (no fallback, matching upstream `claude-local-sessions.ts`)
 * and inspects ONLY file basenames (`<needle>.jsonl`, Codex `rollout-...-<needle>.jsonl`, or
 * basename substring) so parent workspace/project directory slugs can never falsely match an
 * unrelated session (H-4).
 */
export function matchTranscriptPathForSession(
  files: ReadonlyArray<{ path: string; size: number }>,
  session: Pick<SoloSessionItem, "id" | "serverSessionId" | "resumeId">,
): string | null {
  const needles = [session.resumeId, session.serverSessionId, session.id]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= 6);
  if (needles.length === 0 || files.length === 0) return null;

  const mainFiles = files.filter((f) => Boolean(f.path) && !isSubagentTranscriptPath(f.path));
  if (mainFiles.length === 0) return null;

  for (const needle of needles) {
    const lowerNeedle = needle.toLowerCase();
    // 1. Exact main transcript filename match (`<needle>.jsonl` or Codex `rollout-...-<needle>.jsonl`)
    const exactFile = mainFiles.find((f) => {
      const base = posixBasename(f.path).toLowerCase();
      return base === `${lowerNeedle}.jsonl` || base.endsWith(`-${lowerNeedle}.jsonl`);
    });
    if (exactFile) return exactFile.path;

    // 2. Basename substring match (strictly basename, never parent directory segments)
    const baseMatch = mainFiles.find((f) => posixBasename(f.path).toLowerCase().includes(lowerNeedle));
    if (baseMatch) return baseMatch.path;
  }
  return null;
}
