/**
 * [INPUT]:  The parts of a reply as they come from an engine or stand in a transcript.
 * [OUTPUT]: The message with the part in it and, in `steps`, the order in which text, thinking and tool calls came.
 * [POS]:    `src/state/app/`, pure but for the data of pictures (`toolImageStore`). Read by `features/solo/workGroupModel.ts`.
 */
import { mergeTaskReport } from "../../agent/tasks/sessionTasks";
import { generatedPaths, type ToolImage } from "../../agent/toolImages";
import type { AgentEvent } from "../../agent/types";
import { keepToolImage } from "../toolImageStore";
import type { SoloMessage, SoloStep, SoloToolCall } from "../../transport/types";

/** Messages that began without an order go on without one. */
const ordered = (message: SoloMessage): SoloStep[] | null => message.steps ?? (message.content || message.thinking || message.toolCalls?.length ? null : []);

function begin(message: SoloMessage, step: SoloStep): SoloMessage {
  const steps = ordered(message);
  return steps ? { ...message, steps: [...steps, step] } : message;
}

export function addText(message: SoloMessage, text: string, at = Date.now()): SoloMessage {
  const next = message.steps?.at(-1)?.kind === "text" ? message : begin(message, { kind: "text", from: message.content.length, at });
  return { ...next, content: message.content + text };
}

export function addThinking(message: SoloMessage, text: string, at = Date.now()): SoloMessage {
  const before = message.thinking ?? "";
  const next = message.steps?.at(-1)?.kind === "thinking" ? message : begin(message, { kind: "thinking", from: before.length, at });
  return { ...next, thinking: before + text };
}

/** Engines name a call again when they know more about it. */
export function addTool(message: SoloMessage, call: SoloToolCall, at = Date.now()): SoloMessage {
  const calls = message.toolCalls ?? [];
  if (calls.some((known) => known.id === call.id)) {
    return {
      ...message,
      toolCalls: calls.map((known) => (known.id === call.id ? { ...known, name: call.name, summary: call.summary || known.summary, ...(call.input ? { input: call.input } : {}), ...(call.args ? { args: call.args, argsCut: call.argsCut } : {}) } : known)),
    };
  }
  return { ...begin(message, { kind: "tool", id: call.id, at }), toolCalls: [...calls, call] };
}

/** The pictures a call keeps of its result, their data by name. */
export function resultImages(call: SoloToolCall, output: string, images: readonly ToolImage[] = []): Pick<SoloToolCall, "images"> {
  const made = generatedPaths(call.name === "mcpToolCall" ? `${String(call.args?.server)}:` : call.name, output);
  const found = (made.length > 0 ? made : images).flatMap(({ src, delivered }) => {
    const name = keepToolImage(src);
    return name ? [{ src: name, ...(delivered ? { delivered } : {}) }] : [];
  });
  return found.length > 0 ? { images: found } : {};
}

/** Without an id it answers the call that is still open. */
export function endTool(message: SoloMessage, id: string, output: string, at = Date.now(), images?: readonly ToolImage[]): SoloMessage {
  return { ...message, toolCalls: (message.toolCalls ?? []).map((call) => (call.id === id || (!id && call.output === "") ? { ...call, output, endedAt: at, ...resultImages(call, output, images) } : call)) };
}

/** Puts what an engine reports into the reply. What concerns the conversation around it changes nothing here. */
export function addEvent(message: SoloMessage, event: AgentEvent, at = Date.now()): SoloMessage {
  switch (event.type) {
    case "text_delta":
      return addText(message, event.text, at);
    case "thinking_delta":
      return addThinking(message, event.text, at);
    case "tool_start": {
      const { type: _type, ...call } = event;
      return addTool(message, { ...call, output: "" }, at);
    }
    case "tool_result":
      return endTool(message, event.id, event.output, at, event.images);
    case "todo_update":
      return { ...message, inlinePlanTodos: event.clear ? [] : event.items };
    case "agent_task_update": {
      const tasks = message.agentTasks ?? [];
      const known = tasks.find((task) => task.taskId === event.update.taskId);
      const next = mergeTaskReport(known, event.update, at);
      return { ...message, agentTasks: known ? tasks.map((task) => (task === known ? next : task)) : [...tasks, next] };
    }
    case "turn_complete":
      return event.usage ? { ...message, usage: event.usage } : message;
    default:
      return message;
  }
}

/** The order of a later part of the same reply, put behind what is there. */
export function joinSteps(message: SoloMessage, later: readonly SoloStep[], contentFrom: number, thinkingFrom: number): SoloStep[] | undefined {
  const steps = ordered(message);
  return steps ? [...steps, ...later.map((step) => (step.kind === "tool" ? step : { ...step, from: step.from + (step.kind === "text" ? contentFrom : thinkingFrom) }))] : undefined;
}

/** What a reply says in the end: everything after its last tool call. */
export function finalAnswer(message: SoloMessage): string {
  const steps = message.steps ?? [];
  const first = steps.slice(steps.findLastIndex((step) => step.kind === "tool") + 1).find((step) => step.kind === "text");
  if (first?.kind === "text") return message.content.slice(first.from).trim();
  return message.steps && message.toolCalls?.length ? "" : message.content.trim();
}
