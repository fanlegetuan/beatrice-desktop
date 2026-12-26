/**
 * [INPUT]:  The entry of one MCP server.
 * [OUTPUT]: The same as fields and back, which entries fields can show, and what is wrong with a name or with JSON.
 * [POS]:    `src/features/team/`. Upstream: `mcp/McpServerDialog.tsx`, `mcp/mcp.ts`.
 */
import { isRecord } from "../../utils/values";
import { pairsOf, type Pair } from "../settings/pairs";

export const MCP_NAME = /^(?!mcpServers$)[A-Za-z0-9_-]+$/;

type Config = Record<string, unknown>;

export interface McpForm {
  transport: "stdio" | "http";
  command: string;
  args: string[];
  env: Pair[];
  url: string;
  headers: Pair[];
  /** What the fields do not show; kept as it is. */
  extras: Config;
}

const typeOf = (config: Config): string => (typeof config.type === "string" ? config.type.trim().toLowerCase() : "");
const texts = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {};
const toRecord = (pairs: readonly Pair[]): Record<string, string> =>
  Object.fromEntries(pairs.flatMap(({ name, value }) => (name.trim() ? [[name.trim(), value]] : [])));

export const emptyMcpForm = (transport: McpForm["transport"] = "stdio"): McpForm => ({ transport, command: "", args: [], env: [], url: "", headers: [], extras: {} });

export function mcpFormOf(config: Config): McpForm {
  const { type: _type, command, args, env, url, headers, ...extras } = config;
  const stdio = Boolean(command) || ["local", "stdio"].includes(typeOf(config));
  return {
    transport: stdio ? "stdio" : "http",
    command: typeof command === "string" ? command : "",
    args: Array.isArray(args) ? args.filter((arg): arg is string => typeof arg === "string") : [],
    env: pairsOf(texts(env)),
    url: typeof url === "string" ? url : "",
    headers: pairsOf(texts(headers)),
    extras,
  };
}

export function mcpConfigOf(form: McpForm): Config {
  if (form.transport === "stdio") {
    const env = toRecord(form.env);
    return { ...form.extras, command: form.command.trim(), ...(form.args.length > 0 ? { args: form.args } : {}), ...(Object.keys(env).length > 0 ? { env } : {}) };
  }
  const headers = toRecord(form.headers);
  return { ...form.extras, type: "http", url: form.url.trim(), ...(Object.keys(headers).length > 0 ? { headers } : {}) };
}

/** Entries of another kind, such as `sse`, can only be changed as JSON: the fields would turn them into something else. */
export function mcpFormShows(config: Config): boolean {
  const type = typeOf(config);
  if (type) return ["local", "stdio", "remote", "http", "streamable-http"].includes(type);
  return config.command !== undefined || config.url !== undefined;
}

export function parseMcpJson(text: string): { value: Config } | { error: "object" | "target" | "syntax" } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "syntax" };
  }
  if (!isRecord(value)) return { error: "object" };
  return value.command || value.url ? { value } : { error: "target" };
}

export function mcpNameProblem(name: string, taken: readonly string[], own?: string): "nameRequired" | "nameInvalid" | "nameDuplicate" | null {
  if (name === own) return null;
  if (!name) return "nameRequired";
  if (!MCP_NAME.test(name)) return "nameInvalid";
  return taken.includes(name) ? "nameDuplicate" : null;
}

/** A server of an employee's own, and whether it stands at the top of its configuration or under `mcpServers`. */
export interface OwnMcpServer {
  name: string;
  config: Config;
  nested: boolean;
  transport: string;
  enabled: boolean;
}

function transportOf(config: Config): string {
  const type = typeOf(config);
  if (config.command || type === "local" || type === "stdio") return "stdio";
  if (type === "sse") return "sse";
  return config.url || ["remote", "http", "streamable-http"].includes(type) ? "http" : "unknown";
}

/** Both ways of writing are read; under the same name the one in `mcpServers` counts, as when the employee runs. */
export function ownMcpServers(doc: unknown): OwnMcpServer[] {
  if (!isRecord(doc)) return [];
  const found = new Map<string, OwnMcpServer>();
  const add = (nested: boolean, servers: Config): void => {
    for (const [name, config] of Object.entries(servers)) {
      if (!isRecord(config) || (!nested && name === "mcpServers")) continue;
      found.set(name, { name, config, nested, transport: transportOf(config), enabled: config.enabled !== false && config.disabled !== true });
    }
  };
  add(false, doc);
  if (isRecord(doc.mcpServers)) add(true, doc.mcpServers);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const without = (servers: Config, name: string): Config => Object.fromEntries(Object.entries(servers).filter(([other]) => other !== name));
const nestedOf = (doc: Config): Config => (isRecord(doc.mcpServers) ? doc.mcpServers : {});

export function withoutMcpServer(value: unknown, server: OwnMcpServer): Config {
  const doc = isRecord(value) ? value : {};
  return server.nested ? { ...doc, mcpServers: without(nestedOf(doc), server.name) } : without(doc, server.name);
}

/** Adds a server, or puts it in the place of `previous`. */
export function withMcpServer(value: unknown, previous: OwnMcpServer | null, name: string, config: Config): Config {
  const doc = previous ? withoutMcpServer(value, previous) : isRecord(value) ? value : {};
  const nested = previous ? previous.nested : isRecord(doc.mcpServers);
  return nested ? { ...doc, mcpServers: { ...nestedOf(doc), [name]: config } } : { ...doc, [name]: config };
}
