/**
 * [INPUT]:  -
 * [OUTPUT]: What a set of tools on this computer looks like to an agent on the server (Model Context Protocol), and how
 *           they are mounted there: a program of the server passes every question on to this client.
 * [POS]:    `src/agent/desktop/`. Upstream: `maker-cc-manager/src/protocol.ts`, `mcp-integrations/desktopMcpProxy.ts`.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Schema;
}

/** The part of JSON Schema the tools use. */
export interface Schema {
  type?: string | readonly string[];
  description?: string;
  properties?: Record<string, unknown>;
  required?: readonly string[];
  additionalProperties?: unknown;
  propertyNames?: unknown;
  items?: unknown;
  enum?: readonly unknown[];
  const?: unknown;
  anyOf?: readonly unknown[];
  default?: unknown;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
}

const KINDS: Record<string, (value: unknown) => boolean> = {
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  number: (value) => typeof value === "number" && Number.isFinite(value),
  integer: (value) => Number.isSafeInteger(value),
  null: (value) => value === null,
  array: Array.isArray,
  object: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
};

/** The value with its defaults filled in and without what the schema does not know, or what is wrong with it. */
export function readInput(schema: Schema, value: unknown, at = "arguments"): { ok: true; value: unknown } | { ok: false; message: string } {
  const wrong = (message: string) => ({ ok: false as const, message: `${at}: ${message}` });
  if (schema.anyOf) {
    const tries = schema.anyOf.map((option) => readInput(option as Schema, value, at));
    return tries.find((tried) => tried.ok) ?? tries[0]!;
  }
  if (schema.const !== undefined && value !== schema.const) return wrong(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) return wrong(`must be one of ${schema.enum.map(String).join(", ")}`);
  const kinds = schema.type === undefined ? null : typeof schema.type === "string" ? [schema.type] : schema.type;
  if (kinds && !kinds.some((kind) => KINDS[kind]?.(value))) return wrong(`must be of type ${kinds.join(" or ")}`);
  if (typeof value === "string") {
    if (value.length < (schema.minLength ?? 0)) return wrong("too short");
    if (value.length > (schema.maxLength ?? Infinity)) return wrong(`longer than ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return wrong(`must match ${schema.pattern}`);
  }
  if (typeof value === "number") {
    if (value < (schema.minimum ?? -Infinity) || value <= (schema.exclusiveMinimum ?? -Infinity)) return wrong("too small");
    if (value > (schema.maximum ?? Infinity)) return wrong(`greater than ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) return wrong(`needs at least ${schema.minItems} entries`);
    if (value.length > (schema.maxItems ?? Infinity)) return wrong(`more than ${schema.maxItems} entries`);
    if (!schema.items) return { ok: true, value };
    const read: unknown[] = [];
    for (const [index, item] of value.entries()) {
      const entry = readInput(schema.items as Schema, item, `${at}[${index}]`);
      if (!entry.ok) return entry;
      read.push(entry.value);
    }
    return { ok: true, value: read };
  }
  if (value !== null && typeof value === "object") {
    const given = value as Record<string, unknown>;
    const read: Record<string, unknown> = schema.additionalProperties || !schema.properties ? { ...given } : {};
    for (const [name, inner] of Object.entries(schema.properties ?? {})) {
      const filled = given[name] === undefined ? (inner as Schema).default : given[name];
      const field = filled === undefined ? null : readInput(inner as Schema, filled, `${at}.${name}`);
      const required = schema.required?.includes(name);
      if (field?.ok) read[name] = field.value;
      else if (field && (filled !== null || required)) return field;
      // Models write `null` where they mean to leave something out.
      else if (required) return wrong(`missing ${name}`);
    }
    return { ok: true, value: read };
  }
  return { ok: true, value };
}

export interface ToolAnswer {
  content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>;
  isError?: true;
}

export interface ToolServer {
  tools: readonly ToolDefinition[];
  call(name: string, input: Record<string, unknown>): Promise<ToolAnswer>;
  /** The conversation has ended: gives back what the tools hold. */
  close?(): void;
}

/** The program on the server that stands for a set of tools of this computer. */
export const PROXY_COMMAND = "node";
export const proxyArgs = (server: string): string[] => ["/opt/awb/cc-mgr/beatrice-mcp-proxy.cjs", "--server", server];

export const done = (data: Record<string, unknown>): ToolAnswer => ({ content: [{ type: "text", text: JSON.stringify({ ok: true, ...data }) }] });

export const failed = (hint: string, errorCode = "INTERNAL", data: Record<string, unknown> = {}): ToolAnswer => ({
  content: [{ type: "text", text: JSON.stringify({ ok: false, errorCode, data: { hint, ...data } }) }],
  isError: true,
});

export const textOf = (answer: ToolAnswer): string => answer.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

const described = (type: string) => (description: string, more: Record<string, unknown> = {}) => ({ type, description, ...more });
/** Short forms for schemas. */
export const text = described("string");
export const flag = described("boolean");
export const integer = described("integer");
