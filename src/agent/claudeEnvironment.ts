/**
 * [INPUT]:  The model Claude Code starts with and the models the server offers.
 * [OUTPUT]: `claudeEnvironment`, `claudeModelNames`, and what of Claude Code's own is switched off because its result would be
 *           shown somewhere else than here.
 * [POS]:    `src/agent/`, a leaf. Upstream: `claude-code/env-builder.ts`, `maker-host/{claude-behavior-flags,capability-routing}.ts`.
 */
import { claudeModelWindow } from "./claudeModelWindow";

export function claudeEnvironment(model: string): Record<string, string> {
  const name = model.trim();
  // Models Claude Code does not know would run its search agent on one the server may not have.
  const foreign = name !== "" && !/haiku|sonnet|opus|claude|fable/i.test(name);
  return {
    CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS: "1",
    ENABLE_TOOL_SEARCH: "true",
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
    // Automations are this app's; its own would end with the process.
    CLAUDE_CODE_DISABLE_CRON: "1",
    ...(name.includes("/") ? { ANTHROPIC_SMALL_FAST_MODEL: name } : {}),
    ...(foreign ? { CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP: "1" } : {}),
    DISABLE_TELEMETRY: "1",
    DISABLE_ERROR_REPORTING: "1",
    OTEL_SDK_DISABLED: "true",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    NO_COLOR: "1",
    CLICOLOR: "0",
    FORCE_COLOR: "0",
    TERM: "dumb",
    PSStyle__OutputRendering: "PlainText",
    CLAUDE_ENABLE_STREAM_WATCHDOG: "true",
    CLAUDE_STREAM_IDLE_TIMEOUT_MS: "300000",
    API_TIMEOUT_MS: "900000",
  };
}

/** Claude Code takes this list for the only models there are. */
export function claudeModelNames(ids: readonly string[], windows: Readonly<Record<string, number>> | undefined, current: string): string[] {
  return ids.length === 0 ? [] : [...new Set([...ids, current].filter(Boolean).map((id) => claudeModelWindow(id, windows?.[id]).model))];
}

const FEISHU_SKILL = "feishu-delegate:message-feishu-coworkers";

export const CLAUDE_OWN_OUTPUT_TOOLS: readonly string[] = ["SendUserFile", "Artifact"];

export const CLAUDE_ROUTING_SETTINGS = {
  skillOverrides: {
    [FEISHU_SKILL]: "user-invocable-only",
    "artifact-design": "off",
    "artifact-diagramming": "off",
    "artifact-capabilities": "off",
    "anthropic-skills:docs": "off",
  },
  deniedMcpServers: [{ serverName: "claude.ai Claude Docs" }],
};

/** Checked on the server before anything else, so also when nothing is asked about. */
export const CLAUDE_TOOL_GUARDS: ReadonlyArray<Record<string, unknown>> = [
  {
    toolNamePrefix: "mcp__plugin_feishu-delegate_feishu-delegate__",
    sourceServerId: "plugin:feishu-delegate:feishu-delegate",
    invocation: "explicit-only",
    explicitSelectors: [`/${FEISHU_SKILL}`],
    denialMessage: "This downstream source was not explicitly selected.",
  },
  {
    toolNamePrefix: "AskUserQuestion",
    sourceServerId: "claude-code",
    invocation: "root-only",
    denialMessage: "NATIVE_SUBAGENT_USER_INPUT_NOT_ALLOWED: report the question to the parent agent, which can decide whether to ask the user.",
  },
];
