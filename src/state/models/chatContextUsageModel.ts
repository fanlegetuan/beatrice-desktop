/**
 * [INPUT]:  Solo session messages, token counts, and session IDs.
 * [OUTPUT]: Pure L4 domain helpers for `/context` usage breakdown (`ContextUsageData`, `buildLocalContextUsageEstimate`,
 *           token/percent formatters), `HelpCommandItem`, and `shortSessionId`.
 * [POS]:    `src/state/models/`, canonical L4 home re-exported by `src/components/chat/chatCardsModel.ts`.
 */
import type { SoloMessage } from "../../transport/types";

/** Exact port of upstream lib/sessionId.ts:8-11. */
export function shortSessionId(sessionId: string): string {
  if (sessionId.length <= 13) return sessionId;
  return `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}`;
}

export interface HelpCommandItem {
  name: string;
  description?: string;
  source: "desktop" | "agent-builtin" | "user" | "skill" | "plugin";
}

export interface ContextUsageData {
  categories: Array<{ id?: string; kind?: string; name: string; tokens: number; color?: string; isDeferred?: boolean }>;
  totalTokens: number;
  maxTokens: number;
  rawMaxTokens: number;
  percentage: number;
  model: string;
  memoryFiles: Array<{ path: string; type: string; tokens: number }>;
  mcpTools: Array<{ name: string; serverName: string; tokens: number; isLoaded?: boolean }>;
  agents: Array<{ agentType: string; source: string; tokens: number }>;
  slashCommands?: { totalCommands: number; includedCommands: number; tokens: number };
  skills?: {
    totalSkills: number;
    includedSkills: number;
    tokens: number;
    skillFrontmatter: Array<{ name: string; source: string; tokens: number }>;
  };
  messageBreakdown?: {
    toolCallTokens: number;
    toolResultTokens: number;
    attachmentTokens: number;
    assistantMessageTokens: number;
    userMessageTokens: number;
  };
  apiUsage: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
  } | null;
}

/** Exact port of upstream SystemCard.tsx:619-634. */
export function fmtPercent(tokens: number, total: number): string {
  if (total <= 0) return "0.0%";
  return `${((tokens / total) * 100).toFixed(1)}%`;
}

export function fmtContextTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(Math.max(0, Math.round(n)));
}

export function fmtCompactTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.max(0, Math.round(n)));
}

const CONTEXT_CATEGORY_KEY_MAP: Record<string, string> = {
  "System prompt": "systemPrompt",
  "System tools": "systemTools",
  "[ANT-ONLY] System tools": "systemTools",
  "MCP tools": "mcpTools",
  "MCP tools (deferred)": "mcpToolsDeferred",
  "System tools (deferred)": "systemToolsDeferred",
  "Custom agents": "customAgents",
  "Memory files": "memoryFiles",
  Skills: "skills",
  Messages: "messages",
  "Autocompact buffer": "autocompactBuffer",
  "Compact buffer": "compactBuffer",
  "Free space": "freeSpace",
};

export function contextCategoryI18nSuffix(name: string): string | null {
  return CONTEXT_CATEGORY_KEY_MAP[name] ?? null;
}

/** Matches direct hex/rgb/rgba/hsl/hsla colors that GPUI can render verbatim (excluding CSS `var(--...)`). */
export function isDirectCssColor(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return /^(#[0-9a-fA-F]{3,8}|rgb\(|rgba\(|hsl\(|hsla\()/.test(value.trim());
}

export function isContextUsageData(value: unknown): value is ContextUsageData {
  if (!value || typeof value !== "object") return false;
  const u = value as Partial<ContextUsageData>;
  return (
    Array.isArray(u.categories) &&
    typeof u.totalTokens === "number" &&
    typeof u.maxTokens === "number" &&
    typeof u.rawMaxTokens === "number" &&
    typeof u.percentage === "number" &&
    typeof u.model === "string"
  );
}

/**
 * Port of upstream `packages/maker-core/src/agents/claude-code/context-usage.ts`:
 * clears spurious per-tool `isLoaded: false` flags when no deferred MCP category exists,
 * and defaults omitted optional arrays to `[]`.
 */
export function normalizeClaudeContextUsage(usage: ContextUsageData): ContextUsageData {
  const memoryFiles = Array.isArray(usage.memoryFiles) ? usage.memoryFiles : [];
  const agents = Array.isArray(usage.agents) ? usage.agents : [];
  const mcpTools = Array.isArray(usage.mcpTools) ? usage.mcpTools : [];
  const hasDeferredMcp =
    Array.isArray(usage.categories) &&
    usage.categories.some((category) => {
      const isMcp = category.id === "mcp_tools_deferred" || category.name === "MCP tools (deferred)";
      return (
        isMcp &&
        (category.kind === "deferred" || (category.kind === undefined && category.isDeferred === true))
      );
    });
  const normalizedMcpTools =
    hasDeferredMcp || !mcpTools.some((tool) => tool.isLoaded === false)
      ? mcpTools
      : mcpTools.map((tool) => (tool.isLoaded === false ? { ...tool, isLoaded: undefined } : tool));
  return {
    ...usage,
    memoryFiles,
    agents,
    mcpTools: normalizedMcpTools,
  };
}

/**
 * Computes a deterministic local context-usage breakdown for `/context` from active session
 * messages when the node does not push a server-side snapshot.
 */
export function buildLocalContextUsageEstimate(
  messages: readonly SoloMessage[],
  model: string,
  maxTokens = 200_000,
): ContextUsageData {
  let userTokens = 0;
  let assistantTokens = 0;
  let toolCallTokens = 0;
  let toolResultTokens = 0;
  let inputApi = 0;
  let outputApi = 0;

  for (const m of messages) {
    if (m.systemCard) continue;
    const textEst = Math.max(1, Math.round(m.content.length / 3.5));
    if (m.role === "user") {
      userTokens += textEst;
    } else {
      assistantTokens += textEst + Math.round((m.thinking?.length ?? 0) / 3.5);
      for (const tc of m.toolCalls ?? []) {
        toolCallTokens += Math.max(1, Math.round((tc.name.length + tc.summary.length) / 3.5));
        toolResultTokens += Math.round((tc.output?.length ?? 0) / 3.5);
      }
    }
    if (m.usage) {
      inputApi += m.usage.inputTokens ?? 0;
      outputApi += m.usage.outputTokens ?? 0;
    }
  }

  const systemPromptTokens = 2_400;
  const systemToolsTokens = 4_800;
  const messagesTotal = userTokens + assistantTokens + toolCallTokens + toolResultTokens;
  const totalTokens = Math.min(maxTokens, systemPromptTokens + systemToolsTokens + messagesTotal);
  const freeSpace = Math.max(0, maxTokens - totalTokens);
  const percentage = maxTokens > 0 ? Math.min(100, (totalTokens / maxTokens) * 100) : 0;

  return {
    model,
    totalTokens,
    maxTokens,
    rawMaxTokens: maxTokens,
    percentage,
    categories: [
      { name: "System prompt", tokens: systemPromptTokens },
      { name: "System tools", tokens: systemToolsTokens },
      { name: "Messages", tokens: messagesTotal },
      { name: "Free space", tokens: freeSpace },
    ],
    memoryFiles: [],
    mcpTools: [],
    agents: [],
    messageBreakdown: {
      userMessageTokens: userTokens,
      assistantMessageTokens: assistantTokens,
      toolCallTokens,
      toolResultTokens,
      attachmentTokens: 0,
    },
    apiUsage:
      inputApi > 0 || outputApi > 0
        ? {
            input_tokens: inputApi,
            output_tokens: outputApi,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          }
        : null,
  };
}
