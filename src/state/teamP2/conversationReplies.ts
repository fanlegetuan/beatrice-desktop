/**
 * [INPUT]:  The events of a team chat as the server keeps them: what the engine of each run sent and was sent.
 * [OUTPUT]: For each run its reply, as Solo keeps one: text, thinking, tool calls and their order; the files it changed, turn by
 *           turn, and the copies of files the server put aside.
 *           Rolled-back runs are left out.
 * [POS]:    `src/state/teamP2/`, pure; the translators are those of Solo (`agent/`). Upstream: `main/team/teamConversation.ts`,
 *           `maker-core/team-engine-adapter.ts`.
 */
import { createClaudeStreamTranslator } from "../../agent/claudeTranslator";
import { createCodexStreamTranslator } from "../../agent/codexTranslator";
import type { AgentEvent, TurnChangedFile } from "../../agent/types";
import { CodexTurnUsage } from "../../agent/usage/turnUsage";
import type { TeamRawConversationEvent } from "../../transport/teamP2/chatApi";
import type { SoloMessage, SoloMessageUsage } from "../../transport/types";
import { addEvent } from "../app/replySteps";
import { parseUnifiedDiffFiles, type TurnChangesRecord } from "../soloInteractionStore";

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** What one turn of the engine changed; the server can take it back as long as it says so. */
interface TurnChanges {
  id: string;
  diff: string;
  files: TurnChangedFile[];
  undone: boolean;
  reversible: boolean;
  partial: boolean;
}

/** What a run changed. */
export interface RunChanges extends TurnChangesRecord {
  turns: ReadonlyArray<Pick<TurnChanges, "id" | "undone">>;
  reversible: boolean;
}

/** A file the server put aside in the folder of the chat, or (`blobId`) among the files of the space. */
export interface ConversationFile {
  runId: string;
  seq: number;
  sourcePath: string;
  path: string;
  blobId?: string;
}

interface Run {
  reply: SoloMessage;
  turns: Map<string, TurnChanges>;
  /** When each call began, by the number of the event. */
  calls: Map<string, number>;
  translate: (event: Fields, at: number) => AgentEvent[];
}

/** Notifications of the root thread only: those of a subagent carry another id. */
function codexReader(model: string, at: number): Run["translate"] {
  const usage = new CodexTurnUsage(model);
  const translator = createCodexStreamTranslator(usage);
  translator.startTurn(at);
  usage.markTimingUnreliable();
  let root = "";
  return (event, now) => {
    const method = text(event.method);
    const params = fields(event.params);
    // The answer to the request that began or resumed the thread.
    if (!method) root ||= text(fields(fields(event.result).thread).id);
    if (!method || event.id !== undefined) return [];
    const thread = fields(params.thread);
    const own = text(params.threadId) || text(thread.id) || text(fields(params.item).threadId);
    if (method === "thread/started" && !text(thread.parentThreadId) && !("subAgent" in fields(thread.source))) root ||= own;
    if (root && own && own !== root) return [];
    usage.observe(method, params, now);
    return translator.translate(method, params, now);
  };
}

function claudeReader(at: number): Run["translate"] {
  const translator = createClaudeStreamTranslator();
  translator.startTurn(at);
  translator.usage.markTimingUnreliable();
  return (event, now) => translator.translate(event, now);
}

/** Records from before the server kept the events themselves. */
function fromHistory(message: Fields, seq: number): AgentEvent[] {
  if (message.role === "user") return [];
  const id = text(message.call_id) || `history-${seq}`;
  switch (message.type) {
    case "text":
      return [{ type: "text_delta", text: text(message.content) }];
    case "thinking":
      return [{ type: "thinking_delta", text: text(message.content) }];
    case "tool_use":
      return [{ type: "tool_start", id, name: text(message.tool) || "tool", summary: "", args: fields(message.input) }];
    case "tool_result":
      return [{ type: "tool_result", id, output: text(message.output) || text(message.content) }];
    default:
      return [];
  }
}

export class ConversationReplies {
  private kept: TeamRawConversationEvent[] = [];
  private runs = new Map<string, Run>();
  private aside: ConversationFile[] = [];
  /** Made again after a turn changed something. */
  private changed: ReadonlyMap<string, RunChanges> | null = null;

  constructor(private readonly chatId: string) {}

  get events(): readonly TeamRawConversationEvent[] {
    return this.kept;
  }

  /** By the id of the run. */
  replies(): ReadonlyMap<string, SoloMessage> {
    return new Map([...this.runs].map(([id, run]) => [id, run.reply]));
  }

  completedRunIds(): string[] {
    return [...this.runs.entries()]
      .filter(([, run]) => !run.reply.streaming)
      .map(([id]) => id);
  }

  applyRunUsage(runId: string, usage: SoloMessageUsage): boolean {
    const run = this.runs.get(runId);
    if (!run) return false;
    const prev = run.reply.usage;
    if (prev && sameUsage(prev, usage)) {
      return false;
    }
    run.reply = { ...run.reply, usage };
    return true;
  }

  /** The files a run changed, by its id. */
  changes(): ReadonlyMap<string, RunChanges> {
    return (this.changed ??= new Map(
      [...this.runs].flatMap(([id, run]) => {
        const turns = [...run.turns.values()].filter((turn) => turn.files.length > 0 || turn.partial);
        if (turns.length === 0) return [];
        const files = new Map<string, TurnChangedFile>();
        for (const file of turns.flatMap((turn) => turn.files)) {
          const before = files.get(file.path);
          files.set(file.path, before ? { path: file.path, insertions: before.insertions + file.insertions, deletions: before.deletions + file.deletions, patch: `${before.patch}\n${file.patch}` } : file);
        }
        const written = turns.filter((turn) => turn.files.length > 0);
        const undone = written.length > 0 && written.every((turn) => turn.undone);
        return [[id, { diff: turns.map((turn) => turn.diff).join("\n"), files: [...files.values()], undone, turns: written, reversible: written.length > 0 && written.every((turn) => turn.reversible), partial: turns.some((turn) => turn.partial) }] as const];
      }),
    ));
  }

  files(): readonly ConversationFile[] {
    return this.aside;
  }

  /** The number of the event a call began with. */
  callSeq(runId: string, callId: string): number | undefined {
    return this.runs.get(runId)?.calls.get(callId);
  }

  add(events: readonly TeamRawConversationEvent[]): void {
    for (const raw of events) {
      const event = fields(raw.event);
      if (event.type === "team_branch_reset" && typeof event.cutoff_seq === "number") {
        const { cutoff_seq: cutoff, mode } = event;
        const rest = this.kept.filter((other) => (mode === "before" ? other.seq < cutoff : other.seq <= cutoff));
        this.kept = [];
        this.runs.clear();
        this.aside = [];
        this.changed = null;
        for (const other of rest) this.take(other);
        continue;
      }
      this.take(raw);
    }
  }

  private take(raw: TeamRawConversationEvent): void {
    this.kept.push(raw);
    const event = fields(raw.event);
    const at = Date.parse(raw.created_at ?? "") || Date.now();
    const known = this.runs.get(raw.run_id);
    const run: Run = known ?? {
      reply: { id: raw.run_id, sessionId: this.chatId, role: "assistant", content: "", createdAt: at, streaming: true },
      turns: new Map(),
      calls: new Map(),
      translate: raw.engine === "codex" ? codexReader(text(event.model), at) : claudeReader(at),
    };
    if (!known) this.runs.set(raw.run_id, run);
    if (event.type === "team_run_finished") {
      run.reply = { ...run.reply, streaming: false, completedAt: at };
      return;
    }
    if (event.type === "team_history_message") {
      const parts = fromHistory(fields(event.message), raw.seq);
      for (const part of parts) run.reply = { ...addEvent(run.reply, part, at), streaming: false, completedAt: at };
      return;
    }
    if (event.type === "team_media") {
      const blobId = text(event.blob_id);
      this.aside = [...this.aside, { runId: raw.run_id, seq: raw.seq, sourcePath: text(event.source_path), path: text(event.path), ...(blobId ? { blobId } : {}) }];
      return;
    }
    const turn = (id: string, patch: Partial<TurnChanges>): void => {
      if (!id) return;
      this.changed = null;
      run.turns.set(id, { ...(run.turns.get(id) ?? { id, diff: "", files: [], undone: false, reversible: false, partial: false }), ...patch, ...(patch.diff === undefined ? {} : { files: parseUnifiedDiffFiles(patch.diff) }) });
    };
    if (event.type === "team_turn_change_set") return turn(text(event.native_turn_id), { diff: text(event.diff), partial: event.isComplete === false || event.hasOpaqueWrite === true });
    if (event.type === "team_turn_change_state") return turn(text(event.native_turn_id), { undone: event.workspace_state === "undone", reversible: event.is_reversible === true });
    if (raw.direction !== "inbound") return;
    for (const part of run.translate(event, at)) {
      if (part.type === "tool_start" && !run.calls.has(part.id)) run.calls.set(part.id, raw.seq);
      if (part.type === "turn_diff_update") turn(text(fields(event.params).turnId) || raw.run_id, { diff: part.diff });
      else if (part.type === "turn_complete" && part.usage?.costUsd) {
        run.reply = addEvent(run.reply, { ...part, usage: { ...part.usage, costIsEstimate: true } }, at);
      } else run.reply = addEvent(run.reply, part, at);
    }
  }
}

type UsageTrace = NonNullable<SoloMessageUsage["trace"]>;

function sameTrace(a: UsageTrace | undefined, b: UsageTrace | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.durationMs !== b.durationMs ||
    a.requests !== b.requests ||
    a.reportedOutputTokens !== b.reportedOutputTokens ||
    a.speed.length !== b.speed.length ||
    a.marks.length !== b.marks.length
  ) {
    return false;
  }
  const aRates = a.requestRateTimes;
  const bRates = b.requestRateTimes;
  if (Boolean(aRates) !== Boolean(bRates)) return false;
  if (aRates && bRates) {
    if (aRates.length !== bRates.length) return false;
    for (let i = 0; i < aRates.length; i += 1) {
      if (aRates[i] !== bRates[i]) return false;
    }
  }
  for (let i = 0; i < a.speed.length; i += 1) {
    if (a.speed[i]![0] !== b.speed[i]![0] || a.speed[i]![1] !== b.speed[i]![1]) return false;
  }
  for (let i = 0; i < a.marks.length; i += 1) {
    const am = a.marks[i]!;
    const bm = b.marks[i]!;
    if (am[0] !== bm[0] || am[1] !== bm[1] || am[2] !== bm[2]) return false;
  }
  return true;
}

function sameUsage(a: SoloMessageUsage, b: SoloMessageUsage): boolean {
  return (
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.cacheReadTokens === b.cacheReadTokens &&
    a.cacheCreateTokens === b.cacheCreateTokens &&
    a.contextTokens === b.contextTokens &&
    a.costUsd === b.costUsd &&
    a.costIsEstimate === b.costIsEstimate &&
    a.durationMs === b.durationMs &&
    a.turnDurationMs === b.turnDurationMs &&
    a.model === b.model &&
    sameTrace(a.trace, b.trace)
  );
}
