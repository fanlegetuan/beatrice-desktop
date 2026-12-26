/**
 * [INPUT]:  An MCP server that is a program of this computer.
 * [OUTPUT]: `openMcpProgram`: its tools and calls to them. It is started with the first question and ended by `close`.
 * [POS]:    `src/agent/desktop/`. The user's own servers do not come here: their lines are passed on as they are
 *           (`desktopSession.ts`).
 */
import { HostTools } from "beatrice-native";
import type { LocalProgram } from "./desktopSession";
import type { ToolAnswer, ToolDefinition } from "./toolServer";

const PROTOCOL = "2025-06-18";
const PULL_WAIT_MS = 20_000;
const START_MS = 20_000;

export interface McpResult {
  content?: ToolAnswer["content"];
  structuredContent?: unknown;
  isError?: boolean;
}

export interface McpProgram {
  tools(): Promise<ToolDefinition[]>;
  call(name: string, input: Record<string, unknown>, timeoutMs: number): Promise<McpResult>;
  close(): void;
}

interface Waiting {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}

export function openMcpProgram(id: string, program: LocalProgram): McpProgram {
  const launch = JSON.stringify({ command: program.command, args: program.args ?? [], env: program.env ?? {} });
  const NAME = "server";
  const waiting = new Map<number, Waiting>();
  let nextId = 1;
  let reading = false;
  let ready: Promise<ToolDefinition[]> | null = null;

  const failAll = (err: Error): void => {
    ready = null;
    for (const caller of [...waiting.values()]) caller.reject(err);
    waiting.clear();
  };

  /** Reads as long as somebody waits for an answer. */
  async function read(): Promise<void> {
    if (reading) return;
    reading = true;
    try {
      while (waiting.size > 0) {
        const next = JSON.parse(await HostTools.programPull(id, NAME, launch, PULL_WAIT_MS)) as { line?: string | null; ended?: boolean };
        if (next.ended) throw new Error("the program has ended");
        if (next.line) take(next.line);
      }
    } catch (err) {
      failAll(err instanceof Error ? err : new Error(String(err)));
    } finally {
      reading = false;
    }
  }

  function take(line: string): void {
    let message: { id?: unknown; method?: string; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(line) as typeof message;
    } catch {
      return; // Something else than its protocol; the user's screen is not the place for it.
    }
    const caller = typeof message.id === "number" && !message.method ? waiting.get(message.id) : undefined;
    if (caller) {
      waiting.delete(message.id as number);
      if (message.error) caller.reject(new Error(message.error.message ?? "failed"));
      else caller.resolve(message.result);
    } else if (message.method && message.id !== undefined) {
      // It asks for something only a full client has.
      void send({ id: message.id, error: { code: -32601, message: "not supported" } });
    }
  }

  const send = (message: Record<string, unknown>): Promise<void> => HostTools.programPush(id, NAME, launch, JSON.stringify({ jsonrpc: "2.0", ...message }));

  function ask(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const own = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(own);
        reject(new Error(`timed out after ${Math.round(timeoutMs / 1000)}s: ${method}`));
      }, timeoutMs);
      const settle = <T,>(use: (value: T) => void) => (value: T) => {
        clearTimeout(timer);
        use(value);
      };
      waiting.set(own, { resolve: settle(resolve), reject: settle(reject) });
      send({ id: own, method, params }).then(read, (err: unknown) => {
        waiting.delete(own);
        settle(reject)(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  async function start(): Promise<ToolDefinition[]> {
    await ask("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "beatrice-nsh", version: "1" } }, START_MS);
    await send({ method: "notifications/initialized" });
    const tools: ToolDefinition[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const answer = (await ask("tools/list", cursor ? { cursor } : {}, START_MS)) as { tools?: ToolDefinition[]; nextCursor?: string };
      tools.push(...(answer.tools ?? []));
      cursor = answer.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  const tools = (): Promise<ToolDefinition[]> => {
    ready ??= start().catch((err: unknown) => {
      HostTools.close(id);
      ready = null;
      throw err;
    });
    return ready;
  };

  return {
    tools,
    async call(name, input, timeoutMs) {
      await tools();
      return (await ask("tools/call", { name, arguments: input }, timeoutMs)) as McpResult;
    },
    close() {
      failAll(new Error("closed"));
      HostTools.close(id);
    },
  };
}
