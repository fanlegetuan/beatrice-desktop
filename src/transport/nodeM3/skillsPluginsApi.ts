/**
 * INPUT:  Operator `AwbSessionCredentials`, target `AgentEngine`, and RPC-specific arguments.
 * OUTPUT: Typed Execution Node M3 JSON-RPC wrappers (`plugin_*`, `skill_*`, `transcript_list`,
 *         chunked `transcript_read`, `memory`, `operator_usage`, `model_oneshot`, `ssh_host_*`, `team_solo_*`).
 * POS:    Execution Node transport slice (`src/transport/nodeM3/`). See `src/transport/nodeM3/AGENTS.md`.
 */
import { assertRequiredAgentEngine } from "../../protocol/capabilityGates";
import { reportSilentError } from "../../utils/diagnostics";
import { nodeRpc, type RefreshTokenFn } from "../nodeClient";
import type {
  AgentEngine,
  AwbPluginItem,
  AwbSessionCredentials,
  AwbSkillItem,
  SubagentSettings,
  SubscriptionUsageWindow,
} from "../types";

// --- Dual-Engine Plugins & Personal Skills (agent is always required) ---

export async function listNodePlugins(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  refreshToken?: RefreshTokenFn,
): Promise<AwbPluginItem[]> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  const raw = await nodeRpc<{ plugins?: Array<Record<string, unknown>>; commands?: Array<Record<string, unknown>> }>(
    creds,
    "plugin_list",
    { agent: checked.engine },
    refreshToken,
  );
  const commandsOf = (plugin: string) =>
    (raw.commands ?? []).flatMap((command) => {
      const name = String(command.runtime_command_name ?? "").trim();
      return name.startsWith(`${plugin}:`) ? [{ name, ...(typeof command.description === "string" ? { description: command.description } : {}) }] : [];
    });
  return (raw.plugins ?? []).map((p) => ({
    name: String(p.name ?? ""),
    marketplace: typeof p.marketplace === "string" ? p.marketplace : undefined,
    description: typeof p.description === "string" ? p.description : undefined,
    version: typeof p.version === "string" ? p.version : undefined,
    enabled: p.enabled !== false,
    sourceUrl: typeof p.sourceUrl === "string" ? p.sourceUrl : undefined,
    path: typeof p.path === "string" && p.path.trim() ? p.path : undefined,
    ...(Array.isArray(raw.commands) ? { commands: commandsOf(String(p.name ?? "")) } : {}),
  }));
}

export async function setNodePluginEnabled(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  name: string,
  enabled: boolean,
  marketplace?: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  await nodeRpc(
    creds,
    "plugin_set_enabled",
    { agent: checked.engine, name, enabled, marketplace },
    refreshToken,
  );
}

export async function uninstallNodePlugin(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  name: string,
  marketplace?: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  await nodeRpc(
    creds,
    "plugin_uninstall",
    { agent: checked.engine, name, marketplace },
    refreshToken,
  );
}

export async function listNodeSkills(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  workspace?: string,
  refreshToken?: RefreshTokenFn,
): Promise<AwbSkillItem[]> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  const raw = await nodeRpc<{ skills?: Array<Record<string, unknown>> }>(
    creds,
    "skill_list",
    { agent: checked.engine, workspace },
    refreshToken,
  );
  return (raw.skills ?? []).map((s) => ({
    name: String(s.name ?? ""),
    scope: s.scope === "project" ? "project" : "user",
    path: typeof s.path === "string" && s.path.trim() ? s.path.trim() : undefined,
    description: typeof s.description === "string" ? s.description : undefined,
    enabled: s.enabled !== false,
  }));
}

export async function installNodeSkill(
  creds: AwbSessionCredentials,
  name: string,
  skillMd: string,
  overwrite: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "skill_install", { name, skill_md: skillMd, scope: "user", overwrite }, refreshToken);
}

export async function setNodeSkillEnabled(
  creds: AwbSessionCredentials,
  name: string,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "skill_set_enabled", { name, enabled }, refreshToken);
}

export async function uninstallNodeSkill(
  creds: AwbSessionCredentials,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "skill_uninstall", { name }, refreshToken);
}

export async function fetchSubscriptionUsageWindows(
  creds: AwbSessionCredentials,
  engine: AgentEngine,
  refreshToken?: RefreshTokenFn,
): Promise<SubscriptionUsageWindow[]> {
  const checked = assertRequiredAgentEngine(engine);
  if (!checked.ok) throw new Error(checked.error);
  const method = checked.engine === "codex" ? "codex_subscription_usage" : "claude_subscription_usage";
  const raw =
    (await nodeRpc<Record<string, unknown> | null>(creds, method, {}, refreshToken).catch((err) => {
      reportSilentError("node.subscriptionUsage", err);
      return null;
    })) ?? {};
  if (Array.isArray(raw.windows)) {
    return raw.windows as SubscriptionUsageWindow[];
  }
  const out: SubscriptionUsageWindow[] = [];
  if (checked.engine === "claude-code") {
    const pushClaude = (label: string, w: unknown) => {
      if (!w || typeof w !== "object") return;
      const obj = w as { utilization?: number; resetsAt?: number | null };
      if (typeof obj.utilization !== "number" || !Number.isFinite(obj.utilization)) return;
      out.push({
        label,
        utilization: Math.max(0, Math.min(100, Math.round(obj.utilization))),
        resetsAt: obj.resetsAt ? new Date(obj.resetsAt * 1000).toISOString() : undefined,
      });
    };
    pushClaude("5h", raw.fiveHour);
    pushClaude("7d", raw.sevenDay);
    if (Array.isArray(raw.scoped)) {
      for (const sc of raw.scoped) {
        const obj = sc as { modelDisplayName?: string; modelId?: string; utilization?: number; resetsAt?: number | null };
        pushClaude(obj.modelDisplayName || obj.modelId || "Scoped", obj);
      }
    }
    return out;
  }
  const rateLimit =
    raw.rate_limit && typeof raw.rate_limit === "object"
      ? (raw.rate_limit as {
          primary_window?: { used_percent?: number; reset_at?: number; limit_window_seconds?: number };
          secondary_window?: { used_percent?: number; reset_at?: number; limit_window_seconds?: number };
        })
      : null;
  const pushCodex = (fallbackLabel: string, w?: { used_percent?: number; reset_at?: number; limit_window_seconds?: number }) => {
    if (!w || typeof w.used_percent !== "number" || !Number.isFinite(w.used_percent)) return;
    const label =
      typeof w.limit_window_seconds === "number" && w.limit_window_seconds >= 86400
        ? `${Math.round(w.limit_window_seconds / 86400)}d`
        : typeof w.limit_window_seconds === "number" && w.limit_window_seconds >= 3600
          ? `${Math.round(w.limit_window_seconds / 3600)}h`
          : fallbackLabel;
    out.push({
      label,
      utilization: Math.max(0, Math.min(100, Math.round(w.used_percent))),
      resetsAt: typeof w.reset_at === "number" ? new Date(w.reset_at * 1000).toISOString() : undefined,
    });
  };
  pushCodex("5h", rateLimit?.primary_window);
  pushCodex("7d", rateLimit?.secondary_window);
  return out;
}

export async function fetchSubagentSettings(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<SubagentSettings> {
  const raw = await nodeRpc<Record<string, unknown> | null>(
    creds,
    "subagent_settings_get",
    {},
    refreshToken,
  ).catch((err) => {
    reportSilentError("node.experimentalFeatures", err);
    return null;
  });
  return {
    codexSmartSubagentRouting: raw?.codexSmartSubagentRouting === true,
  };
}

export async function saveSubagentSettings(
  creds: AwbSessionCredentials,
  settings: { codexSmartSubagentRouting: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(
    creds,
    "subagent_settings_set",
    { codexSmartSubagentRouting: Boolean(settings.codexSmartSubagentRouting) },
    refreshToken,
  );
}

export async function uploadClientLogs(
  creds: AwbSessionCredentials,
  payload: {
    meta: Record<string, string | number>;
    logs: Array<Record<string, string>>;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ uploadCode: string; records: number; day: string }> {
  return nodeRpc<{ uploadCode: string; records: number; day: string }>(
    creds,
    "client_log_upload",
    payload,
    refreshToken,
  );
}

// --- Wave A: Side Chat one-shot, FS grep/rename/download, Git status/exec, Savepoint delete, Interrupted resume ---

/** Executes an assistive one-shot model query on the Execution Node (`model_oneshot` RPC). */
export async function runModelOneshot(
  creds: AwbSessionCredentials,
  prompt: string,
  agent: AgentEngine,
  opts?: { model?: string; maxTokens?: number; workspace?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ text: string }> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  const res = await nodeRpc<{ text?: string; reply?: string }>(
    creds,
    "model_oneshot",
    {
      prompt,
      agent: checked.engine,
      ...(opts?.model ? { model: opts.model } : {}),
      ...(opts?.maxTokens ? { max_tokens: opts.maxTokens } : {}),
      ...(opts?.workspace ? { workspace: opts.workspace } : {}),
    },
    refreshToken,
  );
  return { text: String(res.text ?? res.reply ?? "").trim() };
}

export async function fetchInterruptedResumeCandidates(
  creds: AwbSessionCredentials,
  sessionIds: ReadonlyArray<string>,
  refreshToken?: RefreshTokenFn,
): Promise<string[]> {
  if (sessionIds.length === 0) return [];
  const res = await nodeRpc<{ session_ids?: string[] }>(
    creds,
    "session_interrupted_resume_candidates",
    { session_ids: [...sessionIds] },
    refreshToken,
  );
  return Array.isArray(res.session_ids) ? res.session_ids.map(String) : [];
}

// --- Wave D: Memory RPC, Operator Usage, Transcripts, Personal Stat, SSH Update, team_solo ---

export async function resetServerMemory(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<{ removedCount: number }> {
  const res = await nodeRpc<{ removedCount?: number }>(
    creds,
    "memory",
    { op: "reset" },
    refreshToken,
  );
  return { removedCount: Number(res.removedCount ?? 0) };
}

export interface OperatorUsageRecord {
  id: string;
  date: string;
  engine: AgentEngine;
  model: string;
  /** Including what was read from and written to the cache. */
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Token use per day, engine and model on this node (`history: true`); the node keeps no prices. */
export async function fetchOperatorUsage(
  creds: AwbSessionCredentials,
  days = 30,
  refreshToken?: RefreshTokenFn,
): Promise<OperatorUsageRecord[]> {
  const res = await nodeRpc<{
    daily_by_engine_model?: Array<{
      day?: string;
      engine?: string;
      model?: string;
      input_tokens?: number;
      output_tokens?: number;
      cache_read_tokens?: number;
      cache_creation_tokens?: number;
    }>;
  }>(creds, "operator_usage", { days, history: true }, refreshToken);
  return (res.daily_by_engine_model ?? []).map((r) => {
    const engine: AgentEngine = r.engine === "codex" ? "codex" : "claude-code";
    const model = r.model || "unknown";
    return {
      id: `${r.day}:${engine}:${model}`,
      date: r.day ?? "",
      engine,
      model,
      inputTokens: (r.input_tokens ?? 0) + (r.cache_read_tokens ?? 0) + (r.cache_creation_tokens ?? 0),
      outputTokens: r.output_tokens ?? 0,
      costUsd: 0,
    };
  });
}

export const MAX_TRANSCRIPT_READ_BYTES = 32 * 1024 * 1024;
export const MAX_TRANSCRIPT_READ_CHUNKS = 64;

export type TranscriptIncompleteReason =
  | "aborted"
  | "max-bytes"
  | "max-chunks"
  | "stalled-offset"
  | "offset-mismatch"
  | "content-shortfall"
  | "disappeared-mid-read"
  | "unexpected-shape"
  | "not-eof";

export interface ReadServerTranscriptResult {
  content: string;
  complete: boolean;
  eof: boolean;
  truncated: boolean;
  incompleteReason?: TranscriptIncompleteReason;
  bytesRead: number;
  totalSize?: number;
  lastOffset: number;
  chunksRead: number;
  resets: number;
}

export interface ReadServerTranscriptOptions {
  shouldContinue?: () => boolean;
  getLatestCreds?: () => AwbSessionCredentials | null;
  /** Override UTF-8 byte cap (defaults to `MAX_TRANSCRIPT_READ_BYTES` = 32 MiB). */
  maxBytes?: number;
  /** Override chunk pagination cap (defaults to `MAX_TRANSCRIPT_READ_CHUNKS` = 64). */
  maxChunks?: number;
}

export class TranscriptIncompleteError extends Error {
  readonly code = "transcript_incomplete";
  readonly reason: TranscriptIncompleteReason;
  readonly result: ReadServerTranscriptResult;

  constructor(result: ReadServerTranscriptResult) {
    const reason = result.incompleteReason ?? "not-eof";
    const sizeNote = typeof result.totalSize === "number" ? ` / ${result.totalSize} bytes` : "";
    super(
      `Incomplete transcript read (${reason}): read ${result.bytesRead}${sizeNote} across ${result.chunksRead} chunk(s) without reaching EOF`,
    );
    this.name = "TranscriptIncompleteError";
    this.reason = reason;
    this.result = result;
  }
}

const transcriptUtf8Encoder = new TextEncoder();

function measureUtf8ByteLength(text: string): number {
  return text ? transcriptUtf8Encoder.encode(text).byteLength : 0;
}

export async function listServerTranscripts(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  refreshToken?: RefreshTokenFn,
): Promise<Array<{ agent: AgentEngine; path: string; size: number; mtimeMs?: number }>> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);
  const res = await nodeRpc<{ files?: Array<Record<string, unknown> | string> }>(
    creds,
    "transcript_list",
    { agent: checked.engine },
    refreshToken,
  );
  return (res.files ?? []).map((item) => {
    if (typeof item === "string") {
      return { agent: checked.engine, path: item, size: 0 };
    }
    const mtimeMs = Number(item.mtimeMs ?? item.mtime_ms ?? 0);
    return {
      agent: checked.engine,
      path: String(item.path ?? item.name ?? ""),
      size: Number(item.size ?? 0),
      ...(Number.isFinite(mtimeMs) && mtimeMs > 0 ? { mtimeMs } : {}),
    };
  });
}

/**
 * Reads a remote Execution Node transcript file via `transcript_read` RPC and reports exact
 * completeness metadata (`complete`, `eof`, `truncated`, `incompleteReason`, UTF-8 `bytesRead`).
 *
 * Matches server contract (`awb_node/workspace/fs.py:read_agent_transcript`):
 * - Server returns `{ transcript: { path, size, mtimeMs, offset, nextOffset, eof, reset, content } | null }`.
 * - Paginates strictly by UTF-8 byte `offset -> nextOffset` until explicit EOF (`eof === true` and
 *   `nextOffset >= size` when `size` is present).
 * - Clears accumulated chunks on `reset: true` (requiring `offset === 0`).
 * - NEVER silently reports a partial read as complete when hitting `maxBytes` (32 MiB), `maxChunks`
 *   (64 chunks), stalled `nextOffset`, offset discontinuity, mid-read disappearance, or non-EOF.
 */
export async function readServerTranscriptDetailed(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  path: string,
  refreshToken?: RefreshTokenFn,
  opts?: ReadServerTranscriptOptions,
): Promise<ReadServerTranscriptResult> {
  const checked = assertRequiredAgentEngine(agent);
  if (!checked.ok) throw new Error(checked.error);

  const maxBytes =
    typeof opts?.maxBytes === "number" && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.floor(opts.maxBytes)
      : MAX_TRANSCRIPT_READ_BYTES;
  const maxChunks =
    typeof opts?.maxChunks === "number" && Number.isFinite(opts.maxChunks) && opts.maxChunks > 0
      ? Math.floor(opts.maxChunks)
      : MAX_TRANSCRIPT_READ_CHUNKS;

  const parts: string[] = [];
  let offset = 0;
  let totalBytes = 0;
  let totalSize: number | undefined;
  let chunksRead = 0;
  let resets = 0;

  const incomplete = (
    incompleteReason: TranscriptIncompleteReason,
    lastOffset = offset,
    bytesRead = totalBytes,
  ): ReadServerTranscriptResult => ({
    content: "",
    complete: false,
    eof: false,
    truncated: incompleteReason !== "aborted",
    incompleteReason,
    bytesRead,
    ...(totalSize !== undefined ? { totalSize } : {}),
    lastOffset,
    chunksRead,
    resets,
  });

  for (let chunkIdx = 0; chunkIdx < maxChunks; chunkIdx += 1) {
    if (opts?.shouldContinue && !opts.shouldContinue()) {
      return incomplete("aborted");
    }
    const activeCreds = opts?.getLatestCreds?.() ?? creds;
    const res = await nodeRpc<{ transcript?: unknown }>(
      activeCreds,
      "transcript_read",
      { agent: checked.engine, path, offset },
      refreshToken,
    );
    if (opts?.shouldContinue && !opts.shouldContinue()) {
      return incomplete("aborted");
    }
    const raw = res.transcript;
    if (raw === null || raw === undefined) {
      if (chunkIdx === 0 && parts.length === 0) {
        return {
          content: "",
          complete: true,
          eof: true,
          truncated: false,
          bytesRead: 0,
          totalSize: 0,
          lastOffset: 0,
          chunksRead: 1,
          resets,
        };
      }
      return incomplete("disappeared-mid-read");
    }
    if (typeof raw === "string") {
      const strBytes = measureUtf8ByteLength(raw);
      chunksRead += 1;
      totalSize = strBytes;
      if (strBytes > maxBytes) {
        return incomplete("max-bytes", 0, strBytes);
      }
      return {
        content: raw,
        complete: true,
        eof: true,
        truncated: false,
        bytesRead: strBytes,
        totalSize: strBytes,
        lastOffset: strBytes,
        chunksRead,
        resets,
      };
    }
    if (typeof raw !== "object" || Array.isArray(raw)) {
      return incomplete("unexpected-shape");
    }

    const rec = raw as Record<string, unknown>;
    chunksRead += 1;

    const isReset = rec.reset === true;
    const recOffset = rec.offset === undefined ? offset : Number(rec.offset);
    const nextOffsetRaw = rec.nextOffset ?? rec.next_offset;
    const nextOffset = nextOffsetRaw === undefined ? Number.NaN : Number(nextOffsetRaw);
    const size =
      typeof rec.size === "number" && Number.isFinite(rec.size) && rec.size >= 0
        ? Math.floor(rec.size)
        : undefined;
    if (size !== undefined) {
      totalSize = size;
    }

    if (!Number.isFinite(recOffset) || recOffset < 0) {
      return incomplete("offset-mismatch");
    }
    const flooredRecOffset = Math.floor(recOffset);
    if (isReset) {
      if (flooredRecOffset !== 0) {
        return incomplete("offset-mismatch", flooredRecOffset);
      }
      parts.length = 0;
      totalBytes = 0;
      offset = 0;
      resets += 1;
    } else if (flooredRecOffset !== offset) {
      return incomplete("offset-mismatch", flooredRecOffset);
    }

    if (rec.content !== undefined && typeof rec.content !== "string") {
      return incomplete("unexpected-shape", flooredRecOffset);
    }
    const chunkContent = typeof rec.content === "string" ? rec.content : "";
    const chunkUtf8Bytes = measureUtf8ByteLength(chunkContent);

    if (rec.eof !== undefined && typeof rec.eof !== "boolean") {
      return incomplete("unexpected-shape", flooredRecOffset, totalBytes);
    }

    if (Number.isFinite(nextOffset) && Math.floor(nextOffset) < flooredRecOffset) {
      return incomplete("offset-mismatch", Math.floor(nextOffset));
    }
    const wireAdvance = Number.isFinite(nextOffset)
      ? Math.max(0, Math.floor(nextOffset) - flooredRecOffset)
      : 0;
    // Server decodes raw bytes with `decode("utf-8", errors="replace")` (RFC 3629 maximal-subpart
    // replacement): valid bytes preserve UTF-8 length and invalid 1..3-byte sequences expand to
    // 3-byte U+FFFD, so `chunkUtf8Bytes >= wireAdvance` always holds on a truthful chunk.
    // A strictly shorter `content` (`chunkUtf8Bytes < wireAdvance`) means bytes were silently
    // dropped or fabricated by a malformed/contradictory response and must never be marked complete.
    if (Number.isFinite(nextOffset) && wireAdvance > 0 && chunkUtf8Bytes < wireAdvance) {
      return incomplete("content-shortfall", Math.floor(nextOffset), totalBytes + chunkUtf8Bytes);
    }
    const effectiveChunkBytes = Math.max(chunkUtf8Bytes, wireAdvance);
    const nextTotalBytes = totalBytes + effectiveChunkBytes;

    // Resolve EOF strictly: never accept premature `eof: true` when `nextOffset < size`,
    // and never silently infer `eof: true` when `eof` is missing unless `nextOffset >= size`.
    let reachedEof = false;
    if (typeof rec.eof === "boolean") {
      if (rec.eof) {
        if (size !== undefined && Number.isFinite(nextOffset) && Math.floor(nextOffset) < size) {
          return incomplete("not-eof", Math.floor(nextOffset), nextTotalBytes);
        }
        if (
          size !== undefined &&
          !Number.isFinite(nextOffset) &&
          (flooredRecOffset + chunkUtf8Bytes < size || nextTotalBytes < size)
        ) {
          return incomplete("not-eof", flooredRecOffset, nextTotalBytes);
        }
        reachedEof = true;
      } else {
        reachedEof = false;
      }
    } else if (rec.eof === undefined && size !== undefined && Number.isFinite(nextOffset)) {
      reachedEof = Math.floor(nextOffset) >= size;
    } else {
      reachedEof = false;
    }

    if (nextTotalBytes > maxBytes) {
      return incomplete(
        "max-bytes",
        Number.isFinite(nextOffset) ? Math.floor(nextOffset) : flooredRecOffset,
        nextTotalBytes,
      );
    }

    if (chunkContent) {
      parts.push(chunkContent);
    }
    totalBytes = nextTotalBytes;

    if (reachedEof) {
      const finalOffset = Number.isFinite(nextOffset)
        ? Math.floor(nextOffset)
        : flooredRecOffset + chunkUtf8Bytes;
      return {
        content: parts.join(""),
        complete: true,
        eof: true,
        truncated: false,
        bytesRead: totalBytes,
        ...(totalSize !== undefined ? { totalSize } : {}),
        lastOffset: finalOffset,
        chunksRead,
        resets,
      };
    }

    if (!Number.isFinite(nextOffset) || Math.floor(nextOffset) <= flooredRecOffset) {
      return incomplete("stalled-offset", flooredRecOffset, totalBytes);
    }
    offset = Math.floor(nextOffset);
    if (totalBytes >= maxBytes) {
      return incomplete("max-bytes", offset, totalBytes);
    }
  }

  return incomplete("max-chunks", offset, totalBytes);
}

/**
 * Convenience wrapper returning complete transcript text, returning `""` on cooperative abort,
 * and throwing `TranscriptIncompleteError` whenever pagination stops without reaching EOF.
 */
export async function readServerTranscript(
  creds: AwbSessionCredentials,
  agent: AgentEngine,
  path: string,
  refreshToken?: RefreshTokenFn,
  opts?: ReadServerTranscriptOptions,
): Promise<string> {
  const result = await readServerTranscriptDetailed(creds, agent, path, refreshToken, opts);
  if (!result.complete) {
    if (result.incompleteReason === "aborted") {
      return "";
    }
    throw new TranscriptIncompleteError(result);
  }
  return result.content;
}

export async function updateNodeSshHost(
  creds: AwbSessionCredentials,
  payload: {
    id: string;
    new_id?: string;
    host: string;
    port: number;
    user: string;
    auth: "key" | "password";
    secret?: string;
  },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "ssh_host_update", payload, refreshToken);
}

export async function attachNodeTeamSolo(
  creds: AwbSessionCredentials,
  sessionId: string,
  token: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "team_solo_attach", { session_id: sessionId, token }, refreshToken);
}

export async function detachNodeTeamSolo(
  creds: AwbSessionCredentials,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await nodeRpc(creds, "team_solo_detach", { session_id: sessionId }, refreshToken);
}
