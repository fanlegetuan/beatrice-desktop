/**
 * [INPUT]:  A tool's name and arguments, live or from a transcript.
 * [OUTPUT]: `input`: the part of the arguments the panels read: what was started, whether it runs in the background,
 *           and which files an edit names. `args`: all of them for the row of the tool, without the bulk of huge ones.
 * [POS]:    `src/agent/tasks/`.
 */
import type { SoloToolInput } from "../../transport/types";

const TEXT_LIMIT = 4000;
const MAX_PATHS = 200;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "edit", "write"]);

/** Tools that hand work to a subagent. */
export function isSubagentTool(name: string): boolean {
  return name === "Agent" || name === "Task" || name === "collab:spawn" || name === "collab:spawnAgent" || name === "spawn_agent";
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim().slice(0, TEXT_LIMIT) || undefined;
}

/** The document tools of the server, by whatever name an engine gives them. */
const DOCUMENT_TOOL = /(?:^|[_:.])(?:make_docx|make_pptx|make_xlsx|render_pdf)$/;

/** Files a patch in Codex's own format names. */
function patchedPaths(raw: unknown): string[] {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const command = input.command ?? input.cmd;
  const patch = [raw, input.patch, input.input, Array.isArray(command) ? command.join("\n") : command].find((part): part is string => typeof part === "string" && part.includes("*** Begin Patch"));
  if (!patch) return [];
  return [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((match) => match[1]!.trim()).slice(0, MAX_PATHS);
}

/** `undefined` while the arguments are still being written, or when nothing in them is of use. */
export function readToolInput(name: string, raw: unknown): SoloToolInput | undefined {
  const patched = patchedPaths(raw);
  if (patched.length > 0) return { paths: patched };
  if (!raw || typeof raw !== "object") return undefined;
  const input = raw as Record<string, unknown>;
  if (Object.keys(input).length === 0) return undefined;
  if (name === "Bash") {
    if (input.run_in_background !== true) return { background: false };
    return { background: true, ...defined({ command: text(input.command), description: text(input.description) }) };
  }
  if (isSubagentTool(name) || name === "Workflow") {
    return defined({
      description: text(input.description) ?? text(input.task) ?? text(input.name),
      prompt: text(input.prompt) ?? text(input.message),
      model: text(input.model),
    });
  }
  // Codex names every MCP tool alike and tells which in `tool`.
  if (DOCUMENT_TOOL.test(name) || (name === "mcpToolCall" && DOCUMENT_TOOL.test(String(input.tool ?? "")))) {
    const args = name === "mcpToolCall" && input.arguments && typeof input.arguments === "object" ? (input.arguments as Record<string, unknown>) : input;
    const outPath = text(args.outPath);
    return outPath ? { outPath } : undefined;
  }
  if (EDIT_TOOLS.has(name)) {
    const path = text(input.file_path) ?? text(input.notebook_path) ?? text(input.path);
    return path ? { paths: [path] } : undefined;
  }
  if (name === "fileChange" || name === "file_change") {
    const changes = Array.isArray(input.changes) ? input.changes : [];
    const paths: string[] = [];
    for (const change of changes) {
      if (!change || typeof change !== "object") continue;
      const record = change as Record<string, unknown>;
      const kind = record.kind && typeof record.kind === "object" ? (record.kind as Record<string, unknown>) : {};
      for (const candidate of [record.path, kind.move_path, kind.movePath]) {
        const path = text(candidate);
        if (path) paths.push(path);
      }
    }
    return paths.length > 0 ? { paths: paths.slice(0, MAX_PATHS) } : undefined;
  }
  return undefined;
}

const ARG_TEXT_LIMIT = 60_000;
const ARGS_LIMIT = 120_000;
/** What an item of Codex says beside the call itself (its id, state and result) is not kept twice. */
const CODEX_ARGS = ["command", "cwd", "commandActions", "server", "namespace", "tool", "arguments", "changes", "query", "action", "path", "prompt", "model"];

/** `undefined` when there are none yet. */
export function readToolArgs(name: string, raw: unknown): { args?: Record<string, unknown>; argsCut?: boolean } {
  if (typeof raw === "string") return raw.trim() ? readToolArgs(name, { input: raw }) : {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  let source = raw as Record<string, unknown>;
  if (source.type === name || name.startsWith("collab:")) {
    source = Object.fromEntries(CODEX_ARGS.filter((key) => source[key] !== undefined && source[key] !== null).map((key) => [key, source[key]]));
  }
  if (Object.keys(source).length === 0) return {};
  let left = ARGS_LIMIT;
  let cut = false;
  const fit = (value: unknown): unknown => {
    if (typeof value === "string") {
      const kept = value.slice(0, Math.min(ARG_TEXT_LIMIT, Math.max(0, left)));
      left -= kept.length;
      if (kept.length === value.length) return value;
      cut = true;
      return `${kept}…`;
    }
    left -= 8;
    if (!value || typeof value !== "object") return value;
    const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value);
    const kept: Array<readonly [string, unknown]> = [];
    for (const [key, item] of entries) {
      if (left <= 0) {
        cut = true;
        break;
      }
      kept.push([key, fit(item)]);
    }
    return Array.isArray(value) ? kept.map(([, item]) => item) : Object.fromEntries(kept);
  };
  const args = fit(source) as Record<string, unknown>;
  return { args, ...(cut ? { argsCut: true } : {}) };
}

/** The same, as fields to spread into a tool call. */
export function toolInputField(name: string, raw: unknown): { input?: SoloToolInput; args?: Record<string, unknown>; argsCut?: boolean } {
  const input = readToolInput(name, raw);
  return { ...(input ? { input } : {}), ...readToolArgs(name, raw) };
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
