/**
 * [INPUT]:  The messages of a run.
 * [OUTPUT]: `runSteps`: what a digital employee did, one line for each: a tool call with its result, what it said, thought or got wrong.
 *           `stepLine`: that line in words.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `issues/detail/ExecutionLog.tsx` (`buildTranscript`), `inlineSteps.ts`.
 */
import type { IconName } from "../../components/Icon";
import { rowText } from "../../components/chat/toolCallModel";
import { tr } from "../../i18n";
import type { TeamRunMessageEntry } from "../../transport/teamP2/issuesInboxApi";

export interface RunStep {
  seq: number;
  kind: "tool" | "text" | "thinking" | "error";
  text: string;
  at?: string;
  /** Of a tool. */
  call?: { name: string; input: unknown; output: string | null; /** The server kept only its beginning. */ truncated?: boolean };
}

export function runSteps(messages: readonly TeamRunMessageEntry[]): RunStep[] {
  const steps: RunStep[] = [];
  const calls = new Map<string, RunStep>();
  for (const message of [...messages].sort((a, b) => a.seq - b.seq)) {
    if (message.type === "tool_use") {
      const step: RunStep = { seq: message.seq, kind: "tool", text: "", at: message.created_at, call: { name: message.tool ?? "", input: message.input, output: null } };
      if (message.call_id) calls.set(message.call_id, step);
      steps.push(step);
      continue;
    }
    if (message.type === "tool_result") {
      const step = message.call_id ? calls.get(message.call_id) : undefined;
      const back = { output: message.output ?? "", ...(message.output_truncated ? { truncated: true } : {}) };
      if (step?.call) step.call = { ...step.call, ...back };
      else steps.push({ seq: message.seq, kind: "tool", text: "", at: message.created_at, call: { name: message.tool || "tool_result", input: null, ...back } });
      continue;
    }
    const text = message.content?.trim();
    if (text) steps.push({ seq: message.seq, kind: message.type === "error" || message.type === "thinking" ? message.type : "text", text, at: message.created_at });
  }
  return steps;
}

export const STEP_ICON: Record<RunStep["kind"], IconName> = { tool: "terminal", text: "message-square", thinking: "brain", error: "circle-alert" };

const firstLine = (text: string): string => text.split("\n").find((line) => line.trim())?.trim() ?? "";

export function stepLine(step: RunStep): string {
  if (!step.call) return firstLine(step.text) || tr(step.kind === "thinking" ? "teamRuns.inline.thinking" : step.kind === "error" ? "teamRuns.inline.error" : "teamRuns.inline.message");
  const input = step.call.input && typeof step.call.input === "object" ? (step.call.input as Record<string, unknown>) : {};
  // The team's tools are called through one of their own: `{name, args}`.
  const called = typeof input.name === "string" && /team[_:]+call_tool$/.test(step.call.name) ? input.name.replace(/_/g, " ") : "";
  if (called) return called;
  const { verb, text } = rowText({ id: String(step.seq), name: step.call.name === "shell" ? "exec" : step.call.name, summary: "", args: input, output: step.call.output ?? "" });
  return [verb, text].filter(Boolean).join(" ") || step.call.name || tr("teamRuns.inline.tool");
}

/** What a call was given or gave back, for reading. */
export function readable(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return JSON.stringify(value, null, 2);
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}
