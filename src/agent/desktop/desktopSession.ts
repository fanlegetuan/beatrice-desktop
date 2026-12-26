/**
 * [INPUT]:  What an agent on the server asks of this computer over the connection of its conversation.
 * [OUTPUT]: `openDesktopSession`: answers for the tools the conversation was given when it started, and for the user's own
 *           MCP servers that are programs of this computer; other names are refused, whatever the server says.
 * [POS]:    `src/agent/desktop/`, one per running agent, made by `agentManager.ts`. Upstream:
 *           `mcp-integrations/{desktopMcpProxy,customMcpStream}.ts`.
 */
import { HostTools } from "beatrice-native";
import { reportSilentError } from "../../utils/diagnostics";
import { failed, readInput, textOf, type ToolServer } from "./toolServer";
import { messageOf } from "../../utils/errors";

/** A program the user configured as an MCP server. */
export interface LocalProgram {
  command: string;
  args?: readonly string[];
  env?: Record<string, string>;
}

type Refusal = { ok: false; errorCode: "HOST_NOT_READY" | "CAPABILITY_DISABLED" | "CALL_FAILED" | "STREAM_CLOSED"; message: string };
const refuse = (errorCode: Refusal["errorCode"], message: string): Refusal => ({ ok: false, errorCode, message });

/** The server gives up on a line after a minute. */
const PULL_WAIT_MS = 55_000;

export interface DesktopSession {
  /** `undefined` when the request is about something else. */
  answer(method: string, params: Record<string, unknown>): Promise<unknown> | undefined;
  close(): void;
}

let opened = 0;

/** A name of its own for each running agent: closing an old one must not end the shell of the one that follows. */
export const newDesktopSessionId = (serverSessionId: string): string => `${serverSessionId}#${(opened += 1)}`;

export function openDesktopSession(opts: {
  id: string;
  serverSessionId: string;
  servers: ReadonlyMap<string, ToolServer>;
  programs: ReadonlyMap<string, LocalProgram>;
}): DesktopSession {
  let closed = false;

  async function proxy(params: Record<string, unknown>): Promise<unknown> {
    const name = String(params.server ?? "");
    const server = opts.servers.get(name);
    if (!server) return refuse("CAPABILITY_DISABLED", `本会话未提供这项能力(${name})。在设置 → 工具中开启后，新建或重启会话才能使用。不要重试。`);
    if (params.op === "listTools") return { ok: true, payload: { tools: server.tools } };
    if (params.op !== "callTool") return refuse("CALL_FAILED", `unknown operation: ${String(params.op)}`);
    const call = (params.params ?? {}) as { name?: unknown; arguments?: unknown };
    const tool = server.tools.find((other) => other.name === call.name);
    if (!tool) return refuse("CALL_FAILED", `unknown tool: ${String(call.name)}`);
    const input = readInput(tool.inputSchema, call.arguments ?? {});
    if (!input.ok) return { ok: true, payload: failed(input.message, "INVALID_ARGS") };
    return { ok: true, payload: await server.call(tool.name, input.value as Record<string, unknown>) };
  }

  /** The program that submits feedback describes its tool itself and only asks for the submission. */
  async function submitFeedback(params: Record<string, unknown>): Promise<unknown> {
    const server = opts.servers.get("beatrice_issue");
    if (!server) return refuse("HOST_NOT_READY", "本会话未提供反馈提交。");
    const { ok, errorCode, data, ...rest } = JSON.parse(textOf(await server.call("submit_feedback", params))) as { ok: boolean; errorCode?: string; data?: { hint?: string } };
    return ok ? { ok, ...rest } : { ok, errorCode, message: data?.hint ?? "" };
  }

  async function stream(params: Record<string, unknown>): Promise<unknown> {
    const name = String(params.server ?? "");
    const program = opts.programs.get(name);
    if (!program) return refuse("HOST_NOT_READY", `本机未配置名为 "${name}" 的 MCP,或已被删除。`);
    const launch = JSON.stringify({ command: program.command, args: program.args ?? [], env: program.env ?? {} });
    if (params.op === "push") {
      if (typeof params.line !== "string") return refuse("CALL_FAILED", "push 请求缺少 line");
      await HostTools.programPush(opts.id, name, launch, params.line);
      return { ok: true, op: "push" };
    }
    const next = JSON.parse(await HostTools.programPull(opts.id, name, launch, PULL_WAIT_MS)) as { line?: string | null; ended?: boolean };
    return next.ended ? refuse("STREAM_CLOSED", "本机进程已退出") : { ok: true, op: "pull", line: next.line ?? null };
  }

  return {
    answer(method, params) {
      const work = method === "mcpProxy/call" ? proxy : method === "mcpStream/call" ? stream : method === "issue/submit" ? submitFeedback : null;
      if (!work) return undefined;
      if (closed || params.sessionId !== opts.serverSessionId) return Promise.resolve(refuse("HOST_NOT_READY", "桌面端没有这个会话。"));
      return work(params).catch((err: unknown) => {
        reportSilentError("agent.desktopSession", err);
        return refuse("CALL_FAILED", messageOf(err));
      });
    },
    close() {
      if (closed) return;
      closed = true;
      for (const server of opts.servers.values()) server.close?.();
      HostTools.close(opts.id);
    },
  };
}
