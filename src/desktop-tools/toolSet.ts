/**
 * [INPUT]:  The generated definitions (`definitions/`) and what each tool does.
 * [OUTPUT]: `toolSet`: a tool server of them. Tools without an implementation are not offered at all.
 * [POS]:    `src/desktop-tools/`.
 */
import { failed, type ToolAnswer, type ToolDefinition, type ToolServer } from "../agent/desktop/toolServer";
import { tr } from "../i18n";
import { messageOf } from "../utils/errors";

export type Run = (input: Record<string, unknown>) => ToolAnswer | Promise<ToolAnswer>;

/** The product's name is the user's to choose. */
const named = <T,>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll("{appTitle}", JSON.stringify(tr("app.title")).slice(1, -1))) as T;

export function toolSet(definitions: readonly ToolDefinition[], tools: Record<string, Run>): ToolServer {
  return {
    tools: definitions.filter((tool) => tools[tool.name]).map(({ name, description, inputSchema }) => named({ name, description, inputSchema })),
    call: async (name, input) => {
      try {
        return await tools[name]!(input);
      } catch (err) {
        return failed(messageOf(err));
      }
    },
  };
}

/** Models sometimes write an object as text. */
export function asArguments(value: unknown): unknown {
  if (typeof value !== "string") return value ?? {};
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}
