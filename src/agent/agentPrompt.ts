/**
 * [INPUT]:  Which engine starts, what is remembered about the project, and whether it may only read.
 * [OUTPUT]: `agentPrompt`: what every agent of this app is told before the user's own instructions, in upstream's order.
 * [POS]:    `src/agent/`, a leaf over the generated `upstream/prompts.ts`. Upstream: `maker-host/{runtime-configs,host-prompt}.ts`.
 */
import type { AgentEngine } from "../transport/types";
import { ACCESS_POLICY, ANSWER_DELIVERY, CLAUDE_HOST, CLAUDE_TOOL_NOTES, CODEX_HOST, MEMORY_RULES, SKILL_INSTALL, SKILL_SOURCES } from "./upstream/prompts";

export function agentPrompt(input: {
  engine: AgentEngine;
  /** `null`: this conversation has no memory, so nothing is said about it either. */
  memoryIndex: string | null;
  /** It reads and answers in plain text: a review. */
  readOnly?: boolean;
}): string {
  const claude = input.engine !== "codex";
  return [
    input.readOnly ? "" : ANSWER_DELIVERY,
    claude ? CLAUDE_TOOL_NOTES : "",
    input.memoryIndex === null ? "" : MEMORY_RULES,
    "You are Beatrice.",
    ACCESS_POLICY,
    SKILL_SOURCES,
    SKILL_INSTALL,
    claude ? CLAUDE_HOST : CODEX_HOST,
    input.memoryIndex ?? "",
  ]
    .map((section) => section.trim())
    .filter(Boolean)
    .join("\n\n");
}
