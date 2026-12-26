/**
 * [INPUT]:  Raw Claude SDK messages and Codex app-server notifications of one session.
 * [OUTPUT]: `ClaudeTurnUsage` / `CodexTurnUsage`: live speed snapshots while a turn runs, and the turn's
 *           whole usage (tokens, cache, context, model time, wall time, model, chart) once it ends.
 * [POS]:    Usage side of the agent runtimes (`src/agent/usage/`). Ports the parts of upstream
 *           `maker-core/agents/{claude-code,codex}` that feed `CalibratedTokenSpeedMeter`.
 *           Display only: nothing here bills or limits anything.
 */
import { bareModelId } from "../claudeModelWindow";
import type { SoloMessageUsage } from "../../transport/types";
import type { TokenSpeedSnapshot } from "./runningTokenRateHistory";
import {
  CLAUDE_SUMMARY_LEAD_TOKENS,
  CLAUDE_THINKING_SUMMARY_SCALE,
  CalibratedTokenSpeedMeter,
  estimateWordTokens,
} from "./tokenSpeedMeter";

type Rec = Record<string, unknown>;

const rec = (value: unknown): Rec => (value && typeof value === "object" ? (value as Rec) : {});
const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/** Everything a turn used, cache included: the number shown beside a message. */
export function totalUsageTokens(usage: SoloMessageUsage | undefined): number {
  if (!usage) return 0;
  return (
    count(usage.inputTokens) + count(usage.outputTokens) + count(usage.cacheReadTokens) + count(usage.cacheCreateTokens)
  );
}

/** How full the conversation was at the turn's last request; older messages only know their new input. */
export function usageContextTokens(usage: SoloMessageUsage | undefined): number {
  return count(usage?.contextTokens) || count(usage?.inputTokens);
}

/** The model's own working time in a turn: from each request being sent until its output is complete. */
class GenerationClock {
  private startedAt: number | null = null;
  private totalMs = 0;
  private readonly pauses = new Set<string>();
  private readonly settled = new Set<string>();

  get paused(): boolean {
    return this.pauses.size > 0;
  }

  reset(): void {
    this.startedAt = null;
    this.totalMs = 0;
    this.pauses.clear();
    this.settled.clear();
  }

  begin(now: number): void {
    if (this.startedAt === null && !this.paused) this.startedAt = now;
  }

  /** A new request proves the previous one's tools are over, reported or not. */
  beginRequest(now: number): void {
    for (const id of this.pauses) this.settled.add(id);
    this.pauses.clear();
    this.begin(now);
  }

  pause(id: string, now: number): boolean {
    if (!id || this.pauses.has(id) || this.settled.has(id)) return false;
    if (!this.paused) this.close(now);
    this.pauses.add(id);
    return true;
  }

  resume(id: string, now: number): void {
    if (!this.pauses.delete(id)) return;
    this.settled.add(id);
    if (!this.paused) this.startedAt = now;
  }

  close(now: number): void {
    if (this.startedAt !== null) this.totalMs += Math.max(0, now - this.startedAt);
    this.startedAt = null;
  }

  elapsed(now: number): number {
    return this.totalMs + (this.startedAt === null ? 0 : Math.max(0, now - this.startedAt));
  }
}

interface UsageSegment {
  main: boolean;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

const MAIN = "main";

export class ClaudeTurnUsage {
  private readonly speed = new CalibratedTokenSpeedMeter({
    thinkingScale: CLAUDE_THINKING_SUMMARY_SCALE,
    summaryLeadTokens: CLAUDE_SUMMARY_LEAD_TOKENS,
  });
  private readonly clock = new GenerationClock();
  private segments: UsageSegment[] = [];
  private readonly openSegment = new Map<string, UsageSegment>();
  private requestTools = new Set<string>();
  private thinkingTokens: number | undefined;
  private outputMs = 0;
  private model = "";
  private turnStartedAt: number | null = null;
  private sawSubagent = false;
  private reliable = true;
  private due = false;
  /** `total_cost_usd` grows over the whole query; null until the total to count from is known. */
  private lastTotalCost: number | null;

  constructor(options: { resumed?: boolean } = {}) {
    this.lastTotalCost = options.resumed ? null : 0;
  }

  startTurn(now = Date.now()): void {
    this.reset();
    this.turnStartedAt = now;
    this.clock.begin(now);
  }

  /** The connection dropped: what is replayed arrives at once and says nothing about speed. */
  markTimingUnreliable(): void {
    this.reliable = false;
    this.speed.invalidate();
  }

  /** The latest speed, when something changed since it was last read. */
  takeSpeed(): TokenSpeedSnapshot | undefined {
    if (!this.due) return undefined;
    this.due = false;
    return this.reliable ? this.speed.snapshot() : undefined;
  }

  observe(message: unknown, now = Date.now()): void {
    const msg = rec(message);
    const parent = typeof msg.parent_tool_use_id === "string" && msg.parent_tool_use_id ? msg.parent_tool_use_id : MAIN;
    const isMain = parent === MAIN;
    if (msg.type === "stream_event") {
      if (this.turnStartedAt === null) this.turnStartedAt = now;
      if (!isMain) this.sawSubagent = true;
      this.observeStream(rec(msg.event), parent, now);
      return;
    }
    if (!isMain) return;
    const content = rec(msg.message).content;
    const blocks = Array.isArray(content) ? content.map(rec) : [];
    if (msg.type === "assistant") {
      // The full message means the tool's arguments are complete: from here on the tool owns the time.
      for (const block of blocks) if (block.type === "tool_use") this.pauseFor(String(block.id ?? ""), now);
    } else if (msg.type === "user") {
      for (const block of blocks) if (block.type === "tool_result") this.clock.resume(String(block.tool_use_id ?? ""), now);
    }
  }

  /** The turn's usage from its result message; resets for the next one. */
  finish(result: unknown, now = Date.now()): SoloMessageUsage {
    const msg = rec(result);
    this.settleRequest(now);
    this.clock.close(now);
    const sum = (pick: (s: UsageSegment) => number) => this.segments.reduce((total, s) => total + pick(s), 0);
    const reported = rec(msg.usage);
    // The result's own numbers cover every turn of the query, so the requests seen here come first.
    const seen = this.segments.some((s) => s.output > 0);
    const usage: SoloMessageUsage = seen
      ? {
          inputTokens: sum((s) => s.input),
          outputTokens: sum((s) => s.output),
          cacheReadTokens: sum((s) => s.cacheRead),
          cacheCreateTokens: sum((s) => s.cacheCreate),
        }
      : {
          inputTokens: typeof reported.input_tokens === "number" ? reported.input_tokens : undefined,
          outputTokens: typeof reported.output_tokens === "number" ? reported.output_tokens : undefined,
          ...(typeof reported.cache_read_input_tokens === "number"
            ? { cacheReadTokens: reported.cache_read_input_tokens }
            : {}),
          ...(typeof reported.cache_creation_input_tokens === "number"
            ? { cacheCreateTokens: reported.cache_creation_input_tokens }
            : {}),
        };
    const lastMain = this.segments.findLast((s) => s.main && s.input + s.cacheRead + s.cacheCreate > 0);
    if (lastMain) usage.contextTokens = lastMain.input + lastMain.cacheRead + lastMain.cacheCreate;

    const cost = this.takeCost(msg);
    if (cost > 0) usage.costUsd = cost;

    this.speed.stop(this.mainOutput(), now);
    if (this.reliable) {
      if (!this.sawSubagent && this.outputMs > 0) usage.durationMs = Math.round(this.outputMs);
      const trace = this.speed.trace();
      if (trace) usage.trace = trace;
    }
    const wallMs = this.turnStartedAt !== null ? now - this.turnStartedAt : count(msg.duration_ms);
    if (wallMs > 0) usage.turnDurationMs = Math.round(wallMs);
    if (this.model) usage.model = this.model;
    this.reset();
    return usage;
  }

  /** What was spent since the last result; also for a stopped turn, whose cost is not the next one's. */
  takeCost(result: unknown): number {
    const total = rec(result).total_cost_usd;
    if (typeof total !== "number" || !Number.isFinite(total)) return 0;
    const from = this.lastTotalCost;
    this.lastTotalCost = total;
    if (from === null) return 0;
    // A smaller total means the process behind the query was replaced and counts from zero again.
    return Math.max(0, total - (total < from ? 0 : from));
  }

  private reset(): void {
    this.speed.reset();
    this.clock.reset();
    this.segments = [];
    this.openSegment.clear();
    this.requestTools.clear();
    this.thinkingTokens = undefined;
    this.outputMs = 0;
    this.model = "";
    this.turnStartedAt = null;
    this.sawSubagent = false;
    this.reliable = true;
    this.due = false;
  }

  private mainOutput(): number {
    return this.segments.reduce((total, s) => total + (s.main ? s.output : 0), 0);
  }

  private pauseFor(toolUseId: string, now: number): void {
    if (this.clock.pause(toolUseId, now)) this.speed.pause(now);
  }

  private settleRequest(now: number): void {
    if (this.mainOutput() > 0) this.speed.settle(this.mainOutput(), now, this.thinkingTokens);
    this.thinkingTokens = undefined;
    this.requestTools.clear();
  }

  private mergeUsage(parent: string, raw: unknown, now: number): void {
    const usage = rec(raw);
    let segment = this.openSegment.get(parent);
    if (!segment) {
      segment = { main: parent === MAIN, input: 0, output: 0, cacheRead: 0, cacheCreate: 0 };
      this.openSegment.set(parent, segment);
      this.segments.push(segment);
    }
    // Some gateways repeat the input side in both frames of a request, so the largest report counts.
    segment.input = Math.max(segment.input, count(usage.input_tokens));
    segment.cacheRead = Math.max(segment.cacheRead, count(usage.cache_read_input_tokens));
    segment.cacheCreate = Math.max(segment.cacheCreate, count(usage.cache_creation_input_tokens));
    const output = count(usage.output_tokens);
    if (output > segment.output) {
      segment.output = output;
      if (segment.main) this.outputMs = this.clock.elapsed(now);
    }
  }

  private observeStream(event: Rec, parent: string, now: number): void {
    const isMain = parent === MAIN;
    if (event.type === "message_start") {
      const message = rec(event.message);
      if (isMain) {
        // A request that was cut off never said it ended.
        this.settleRequest(now);
        this.clock.beginRequest(now);
        if (typeof message.model === "string" && message.model) this.model = bareModelId(message.model);
      }
      this.openSegment.delete(parent);
      this.mergeUsage(parent, { ...rec(message.usage), output_tokens: 0 }, now);
    } else if (event.type === "content_block_start") {
      const block = rec(event.content_block);
      if (isMain && block.type === "tool_use" && block.id) this.requestTools.add(String(block.id));
    } else if (event.type === "content_block_delta") {
      if (!isMain || this.clock.paused) return;
      const delta = rec(event.delta);
      const refresh =
        delta.type === "thinking_delta"
          ? typeof delta.estimated_tokens === "number"
            ? this.speed.recordTokens(delta.estimated_tokens, now)
            : this.speed.recordDelta(String(delta.thinking ?? ""), now, "thinking")
          : this.speed.recordDelta(String(delta.text ?? delta.partial_json ?? ""), now);
      if (refresh) this.due = true;
    } else if (event.type === "message_delta") {
      // Arrives once the whole message, tool arguments included, is written.
      if (isMain) {
        for (const id of this.requestTools) this.pauseFor(id, now);
        const thinking = rec(rec(event.usage).output_tokens_details).thinking_tokens;
        if (typeof thinking === "number") this.thinkingTokens = thinking;
      }
      if (event.usage) this.mergeUsage(parent, event.usage, now);
    } else if (event.type === "message_stop" && isMain) {
      this.settleRequest(now);
      this.due = true;
    }
  }
}

/** Items during which Codex waits for something other than the model. */
const CODEX_PAUSE_ITEMS: ReadonlySet<string> = new Set([
  "commandExecution",
  "mcpToolCall",
  "dynamicToolCall",
  "collabAgentToolCall",
  "webSearch",
  "imageGeneration",
  "imageView",
  "contextCompaction",
]);

export class CodexTurnUsage {
  private readonly speed = new CalibratedTokenSpeedMeter({
    estimate: estimateWordTokens,
    thinkingScale: 1,
    summarizedThinking: true,
  });
  private readonly clock = new GenerationClock();
  /** `thread/tokenUsage/updated` repeats rows on resume; only a growing total is new usage. */
  private countedThreadTokens = 0;
  private usage: SoloMessageUsage = {};
  private outputMs = 0;
  private unpairedOutput = 0;
  private turnStartedAt: number | null = null;
  private reliable = true;
  private due = false;

  constructor(private readonly model: string) {}

  startTurn(now = Date.now()): void {
    this.speed.reset();
    this.clock.reset();
    this.usage = {};
    this.outputMs = 0;
    this.unpairedOutput = 0;
    this.turnStartedAt = now;
    this.reliable = true;
    this.due = false;
    this.clock.begin(now);
  }

  /** Replayed events arrive at once and say nothing about streaming speed. */
  markTimingUnreliable(): void {
    this.reliable = false;
    this.speed.invalidate();
  }

  takeSpeed(): TokenSpeedSnapshot | undefined {
    if (!this.due) return undefined;
    this.due = false;
    return this.reliable ? this.speed.snapshot() : undefined;
  }

  /** One notification of the session's own thread. */
  observe(method: string, rawParams: unknown, now = Date.now()): void {
    const p = rec(rawParams);
    if (method === "thread/tokenUsage/updated") {
      this.recordUsage(rec(p.tokenUsage), now);
      return;
    }
    if (method === "item/started" || method === "item/completed") {
      const item = rec(p.item);
      const started = method === "item/started";
      if (started && !this.clock.paused) {
        if (item.type === "reasoning") this.speed.start(now, "thinking");
        if (item.type === "agentMessage") this.speed.start(now, "visible");
      }
      if (typeof item.type !== "string" || !CODEX_PAUSE_ITEMS.has(item.type)) return;
      const id = String(item.id ?? "");
      if (started) {
        if (this.clock.pause(id, now)) this.speed.pause(now);
      } else {
        this.clock.resume(id, now);
      }
      return;
    }
    const delta = typeof p.delta === "string" ? p.delta : "";
    if (!delta || this.clock.paused) return;
    let refresh = false;
    if (method === "item/agentMessage/delta") {
      refresh = this.speed.recordDelta(delta, now);
    } else if (method === "item/reasoning/summaryTextDelta") {
      this.speed.setSummarizedThinking(true);
      refresh = this.speed.recordDelta(delta, now, "thinking");
    } else if (method === "item/reasoning/textDelta") {
      this.speed.setSummarizedThinking(false);
      refresh = this.speed.recordTokens(estimateWordTokens(delta), now, "thinking");
    }
    if (refresh) this.due = true;
  }

  /** The turn's usage, or undefined when Codex reported none. */
  finish(now = Date.now()): SoloMessageUsage | undefined {
    this.clock.close(now);
    const output = count(this.usage.outputTokens);
    this.speed.stop(Math.max(0, output - this.unpairedOutput), now);
    if (totalUsageTokens(this.usage) === 0) return undefined;
    const usage: SoloMessageUsage = { ...this.usage };
    if (this.reliable) {
      if (this.outputMs > 0) usage.durationMs = Math.round(this.outputMs);
      const trace = this.speed.trace();
      if (trace) usage.trace = trace;
    }
    if (this.turnStartedAt !== null && now > this.turnStartedAt) usage.turnDurationMs = now - this.turnStartedAt;
    if (this.model) usage.model = this.model;
    return usage;
  }

  private recordUsage(tokenUsage: Rec, now: number): void {
    const last = rec(tokenUsage.last);
    const total = count(rec(tokenUsage.total).totalTokens);
    if (!(total > this.countedThreadTokens)) return;
    this.countedThreadTokens = total;
    const cacheRead = count(last.cachedInputTokens);
    const cacheCreate = count(last.cacheWriteInputTokens);
    const input = count(last.inputTokens);
    const output = count(last.outputTokens);
    this.usage = {
      inputTokens: count(this.usage.inputTokens) + Math.max(0, input - cacheRead - cacheCreate),
      outputTokens: count(this.usage.outputTokens) + output,
      cacheReadTokens: count(this.usage.cacheReadTokens) + cacheRead,
      cacheCreateTokens: count(this.usage.cacheCreateTokens) + cacheCreate,
      contextTokens: input || this.usage.contextTokens,
    };
    if (output === 0) return;
    const elapsed = this.clock.elapsed(now);
    const requestMs = elapsed - this.outputMs;
    this.outputMs = elapsed;
    if (requestMs <= 0) {
      // Reported while a tool already had the turn: there is no time to pair it with.
      this.unpairedOutput += output;
      this.speed.discardRequest(now);
    } else {
      const thinking = last.reasoningOutputTokens;
      this.speed.settle(
        count(this.usage.outputTokens) - this.unpairedOutput,
        now,
        typeof thinking === "number" ? thinking : undefined,
        requestMs,
      );
    }
    this.due = true;
  }
}
