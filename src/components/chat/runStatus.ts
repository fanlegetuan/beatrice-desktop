/**
 * [INPUT]:  What an engine is at: a tool with its summary, or the last step of a reply that is being written.
 * [OUTPUT]: `toolStatus`, `replyStatus`: it in words, for the line above a composer. `null` before there is anything.
 * [POS]:    `src/components/chat/`, pure; for `RunningStatusBar.tsx` and `ChatRunStatus.tsx`. Upstream: `lib/localizeAgentStatus.ts`,
 *           `statusTextForItem` in `codex/translator.ts`.
 */
import { tr, trVars } from "../../i18n";
import type { SoloMessage } from "../../transport/types";
import { humanizeToolToken, parseToolName } from "./toolUse/toolUseDescriptor";

/** `npm` of `"C:\tools\npm.exe" run build`. */
function programOf(command: string): string {
  const [, quoted, bare] = /^\s*(?:["']([^"']+)["']|(\S+))/.exec(command) ?? [];
  return ((quoted ?? bare ?? "").split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, "") || "shell";
}

export function toolStatus(name: string, summary = ""): string {
  switch (name) {
    case "commandExecution":
      return trVars("ccAgent.agentStatus.runningTool", { tool: programOf(summary) });
    case "fileChange":
      return tr("ccAgent.agentStatus.editingFiles");
    case "webSearch":
      return tr("ccAgent.agentStatus.searchingWeb");
    case "imageGeneration":
      return tr("ccAgent.agentStatus.generatingImage");
    case "mcpToolCall":
    case "dynamicToolCall":
      return trVars("ccAgent.agentStatus.runningTool", { tool: humanizeToolToken(summary) || "tool" });
    default: {
      const known = parseToolName(name);
      if (known.kind === "collab") return tr(/^spawn/i.test(known.tool) ? "ccAgent.agentStatus.spawningAgent" : known.tool === "wait" ? "ccAgent.agentStatus.waitingSubagents" : "ccAgent.agentStatus.coordinatingSubagents");
      return trVars("ccAgent.agentStatus.runningTool", { tool: known.kind === "plain" ? name : humanizeToolToken(known.tool) });
    }
  }
}

export function replyStatus(reply: SoloMessage | undefined): string | null {
  const last = reply?.streaming ? reply.steps?.at(-1) : undefined;
  if (!last) return null;
  if (last.kind === "thinking") return tr("ccAgent.agentStatus.thinking");
  const call = last.kind === "tool" ? reply!.toolCalls?.find((one) => one.id === last.id) : undefined;
  return call && call.endedAt === undefined ? toolStatus(call.name, call.summary) : tr("ccAgent.agentStatus.generating");
}
