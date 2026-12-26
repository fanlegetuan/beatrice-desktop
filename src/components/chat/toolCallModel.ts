/**
 * [INPUT]:  A tool call as stored: the engine's own name for it and its arguments, or for messages of older versions
 *           only a shortened line of them.
 * [OUTPUT]: What its row shows: `namedCall` under the names `toolUse/` knows, the words, the file, the changed lines,
 *           what unfolds and what a click opens.
 * [POS]:    `src/components/chat/`. Upstream: `AgentActionRow.tsx`, `actionPresentation.ts`, `verbAggregator.ts`,
 *           `agentActionVerbKeys.ts`; for Codex `maker-core/src/agents/codex/translator.ts`.
 */
import { tr, trVars } from "../../i18n";
import type { SoloToolCall } from "../../transport/types";
import { buildUnifiedDiffFromStrings, type ToolDiffFile } from "./chatMediaModel";
import { redactSensitiveText } from "./errorRedactionModel";
import { normalizeDisplayCommand } from "./toolUse/commandDisplay";
import type { CommandIntent } from "./toolUse/commandIntent";
import { describeToolUse, truncateToolText, type ToolUseDescriptor } from "./toolUse/toolUseDescriptor";

type Args = Record<string, unknown>;

export interface NamedCall {
  name: string;
  input: Args | null;
}

const record = (value: unknown): Args | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Args) : null);
const string = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** What a shortened line of arguments still tells. */
function argsOfSummary(name: string, summary: string): Args | null {
  const text = summary.trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    try {
      return record(JSON.parse(text));
    } catch {
      const found: Args = {};
      for (const [, key, value] of text.matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) found[key!] ??= value!.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1");
      return Object.keys(found).length > 0 ? found : null;
    }
  }
  if (/^(bash|exec|commandExecution)$/i.test(name)) return { command: text };
  if (/^(edit|write|multiedit|read|ls|notebookedit)$/i.test(name)) return { file_path: text };
  if (/^(grep|glob|find)$/i.test(name)) return { pattern: text };
  if (/(?:make_docx|make_pptx|make_xlsx|render_pdf)$/.test(name) && !text.includes("\n")) return { outPath: text };
  return name === "webSearch" ? { query: text } : null;
}

/** Files of a patch in Codex's own format, each with its lines. */
function changesOfPatch(patch: string): Args[] {
  const changes: Array<{ path: string; kind: Args; diff: string }> = [];
  for (const line of patch.split("\n")) {
    const file = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    const last = changes.at(-1);
    if (file) changes.push({ path: file[2]!.trim(), kind: { type: file[1]!.toLowerCase() }, diff: "" });
    else if (line.startsWith("*** Move to: ") && last) last.kind.move_path = line.slice(13).trim();
    else if (last && !line.startsWith("*** ")) last.diff += `${line}\n`;
  }
  return changes;
}

function webSearchQuery(input: Args): string {
  const action = record(input.action);
  const queries = Array.isArray(action?.queries) ? action.queries.map(string).filter(Boolean) : [];
  const [url, pattern] = [string(action?.url), string(action?.pattern)];
  const detail = string(action?.query) || (queries.length > 1 ? `${queries[0]} ...` : queries[0]) || (pattern && url ? `"${pattern}" in ${url}` : pattern ? `"${pattern}"` : url);
  return detail || string(input.query);
}

export function namedCall(call: Pick<SoloToolCall, "name" | "summary" | "args">): NamedCall {
  const { name } = call;
  const input = call.args ?? argsOfSummary(name, call.summary);
  switch (name) {
    case "commandExecution":
      return { name: "exec", input };
    case "exec_command":
    case "shell":
    case "local_shell":
    case "shell_command": {
      const raw = input?.command ?? input?.cmd;
      const command = Array.isArray(raw) ? (raw.length > 2 && /^-l?c$/.test(String(raw[1])) ? String(raw[2]) : raw.join(" ")) : string(raw);
      if (command.includes("*** Begin Patch")) return { name: "file_change", input: { changes: changesOfPatch(command) } };
      return { name: "exec", input: { ...input, command } };
    }
    case "apply_patch": {
      const patch = [input?.input, input?.patch].find((part): part is string => typeof part === "string") ?? "";
      return { name: "file_change", input: { changes: changesOfPatch(patch) } };
    }
    case "fileChange":
      return { name: "file_change", input };
    case "webSearch":
      return { name: "web_search", input: input && { ...input, query: webSearchQuery(input) } };
    case "mcpToolCall":
      return input?.server && input.tool ? { name: `mcp:${String(input.server)}:${String(input.tool)}`, input: record(input.arguments) } : { name: string(input?.tool) || call.summary || name, input };
    case "dynamicToolCall": {
      const tool = string(input?.tool) || call.summary || "tool";
      return { name: `dynamic:${input?.namespace ? `${String(input.namespace)}:` : ""}${tool}`, input: record(input?.arguments) };
    }
    default:
      return { name, input };
  }
}

/** The names are fixed and few, a long conversation has thousands of calls. */
const descriptors = new WeakMap<object, { named: NamedCall; descriptor: ToolUseDescriptor }>();

export function describeCall(call: SoloToolCall): { named: NamedCall; descriptor: ToolUseDescriptor } {
  const key = call.args ?? call;
  const known = descriptors.get(key);
  if (known) return known;
  const named = namedCall(call);
  const fresh = { named, descriptor: describeToolUse(named.name, named.input) };
  descriptors.set(key, fresh);
  return fresh;
}

// ---------------------------------------------------------------------------
// The words of the row
// ---------------------------------------------------------------------------

const VERBS: Record<string, string> = {
  Edit: "edited",
  MultiEdit: "edited",
  file_change: "edited",
  Write: "created",
  Bash: "ran",
  exec: "ran",
  Read: "read",
  TodoWrite: "updated",
  Glob: "searched",
  Grep: "searched",
  WebFetch: "fetched",
  WebSearch: "fetched",
  web_search: "fetched",
};

/** What a command is seen to do, where its verb is not named after it. */
const INTENT_VERBS: Partial<Record<CommandIntent["action"], string>> = {
  list: "listed",
  search: "searched",
  fetch: "fetched",
  install: "installedDeps",
  test: "ranTests",
  build: "built",
  lint: "linted",
  typecheck: "typechecked",
};

const FILE_CHANGES = {
  add: "chat.agentActionRow.verb.created",
  delete: "chat.agentActionRow.fileChange.deleted",
  move: "chat.agentActionRow.fileChange.renamed",
  update: "chat.agentActionRow.verb.edited",
  unknown: "chat.agentActionRow.verb.updated",
};

const COLLAB_TOOLS = new Set(["spawn", "spawnAgent", "wait", "sendInput", "resumeAgent", "closeAgent"]);

export interface RowText {
  /** `null` when the text is a sentence of its own. */
  verb: string | null;
  text: string | null;
  /** The file the row is about: `text` is its name then. */
  file: string | null;
  /** A command nothing is known about, shown on a line below. */
  rawCommand: string | null;
}

function paramOf(descriptor: ToolUseDescriptor): string | null {
  switch (descriptor.kind) {
    case "command":
      return descriptor.description ?? (descriptor.intent?.target ? truncateToolText(descriptor.intent.target, 60) : null);
    case "file":
      return descriptor.fileName;
    case "fileChange": {
      const [change] = descriptor.changes;
      if (descriptor.changes.length !== 1) return trVars("chat.agentActionRow.fileChange.files", { count: descriptor.changes.length });
      return change!.action === "move" && change!.moveFileName ? `${change!.fileName} → ${change!.moveFileName}` : change!.fileName;
    }
    case "search":
      return descriptor.pattern;
    case "web":
      return descriptor.target;
    case "task":
      return descriptor.description ?? null;
    case "mcp":
      return `${descriptor.serverLabel} · ${descriptor.toolLabel}`;
    case "dynamic":
      return descriptor.namespace ? `${descriptor.namespace} · ${descriptor.toolLabel}` : descriptor.toolLabel;
    case "collab":
      return COLLAB_TOOLS.has(descriptor.tool) ? tr(`chat.agentActionRow.collab.${descriptor.tool}`) : descriptor.toolLabel;
    case "generic":
      return descriptor.toolName;
    default:
      return null;
  }
}

/** `intent`: one of the several steps Codex found in a command. */
export function rowText(call: SoloToolCall, intent?: CommandIntent): RowText {
  let { descriptor } = describeCall(call);
  if (intent && descriptor.kind === "command" && !descriptor.description) descriptor = { ...descriptor, intent };
  const text = paramOf(descriptor);
  if (descriptor.kind === "command") {
    if (descriptor.description) return { verb: null, text, file: null, rawCommand: null };
    const action = descriptor.intent?.action;
    const verb = tr(`chat.agentActionRow.verb.${action ? (INTENT_VERBS[action] ?? action) : "ranCommand"}`);
    return { verb, text, file: null, rawCommand: action ? null : descriptor.command || null };
  }
  if (descriptor.kind === "fileChange") {
    const single = descriptor.changes.length === 1 ? descriptor.changes[0]! : null;
    return { verb: tr(FILE_CHANGES[single?.action ?? "unknown"]), text, file: single ? (single.movePath ?? single.path) : null, rawCommand: null };
  }
  const verb = tr(`chat.agentActionRow.verb.${VERBS[descriptor.toolName] ?? "used"}`);
  return { verb, text, file: descriptor.kind === "file" ? descriptor.filePath : null, rawCommand: null };
}

// ---------------------------------------------------------------------------
// Changed lines
// ---------------------------------------------------------------------------

/** The changes of an edit, each as a diff; `null` for a call that edits nothing or whose text was too long to keep. */
export function diffFilesOf(call: SoloToolCall): ToolDiffFile[] | null {
  const { named, descriptor } = describeCall(call);
  if (descriptor.kind === "fileChange") {
    return descriptor.changes.map((change, index) => ({
      key: `${change.path}:${index}`,
      filePath: change.movePath ?? change.path,
      diffs: change.diff.trim() ? [{ key: `file-change:${index}`, rawDiff: change.action === "add" && !/^[+@]/.test(change.diff) ? buildUnifiedDiffFromStrings("", change.diff) : change.diff }] : [],
    }));
  }
  if (descriptor.kind !== "file" || descriptor.action === "read" || !named.input || !call.args || call.argsCut) return null;
  const input = named.input;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const parts: Array<[string, string]> =
    descriptor.action === "create"
      ? [["", text(input.content)]]
      : Array.isArray(input.edits)
        ? input.edits.map((edit) => [text(record(edit)?.old_string), text(record(edit)?.new_string)] as [string, string])
        : [[text(input.old_string), text(input.new_string)]];
  return [{ key: descriptor.filePath, filePath: descriptor.filePath, diffs: parts.map(([before, after], index) => ({ key: `edit:${index}`, rawDiff: buildUnifiedDiffFromStrings(before, after) })) }];
}

const counted = new WeakMap<object, { add: number; del: number } | null>();

export function changedLines(call: SoloToolCall): { add: number; del: number } | null {
  const key = call.args;
  if (!key) return null;
  const known = counted.get(key);
  if (known !== undefined) return known;
  const files = diffFilesOf(call);
  const stats = files && { add: 0, del: 0 };
  for (const file of files ?? []) {
    for (const diff of file.diffs) {
      for (const line of "rawDiff" in diff ? diff.rawDiff.split("\n") : []) {
        if (line.startsWith("+") && !line.startsWith("+++ ")) stats!.add += 1;
        else if (line.startsWith("-") && !line.startsWith("--- ")) stats!.del += 1;
      }
    }
  }
  counted.set(key, stats);
  return stats;
}

// ---------------------------------------------------------------------------
// What unfolds below the row
// ---------------------------------------------------------------------------

const lines = (parts: Array<string | false>): string => parts.filter(Boolean).join("\n");

/** The arguments to read; a command as it is, others as JSON. */
export function inputText(call: SoloToolCall): string {
  const { name, input } = describeCall(call).named;
  if (!input) return "";
  const field = (key: string) => (typeof input[key] === "string" && input[key] ? `${key}: ${input[key]}` : "");
  switch (name) {
    case "Bash":
    case "exec": {
      const command = string(input.command);
      const rest = Object.entries(input)
        .filter(([key]) => !["command", "cmd", "commandActions", "description", "cwd"].includes(key))
        .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
      return redactSensitiveText(lines([normalizeDisplayCommand(command) ?? command, field("cwd"), ...rest]));
    }
    case "Grep":
      return lines([field("pattern"), field("path"), field("glob"), field("type"), field("output_mode")]);
    case "Glob":
      return lines([string(input.pattern), Boolean(input.path) && `in: ${string(input.path)}`]);
    case "WebFetch":
      return lines([string(input.url), Boolean(input.prompt) && `---\n${string(input.prompt)}`]);
    case "WebSearch":
    case "web_search":
      return string(input.query);
    default:
      return JSON.stringify(input, null, 2);
  }
}

/** Of a failed document tool only the advice is for the user. */
export function resultText(call: SoloToolCall): string {
  const { name } = describeCall(call).named;
  if (/(?:make_docx|make_pptx|make_xlsx|render_pdf|read_sheet|inspect_pdf)$/.test(name) && call.output.trimStart().startsWith("{")) {
    try {
      const answer = record(JSON.parse(call.output));
      const data = record(answer?.data);
      const advice = answer?.ok === false ? string(data?.hint) || string(data?.message) : "";
      if (advice) return advice;
    } catch {
      // Shown as it is.
    }
  }
  return call.output;
}
