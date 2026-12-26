/**
 * [INPUT]:  The messages of a run and what the server says of it (`GET runs/{id}`).
 * [OUTPUT]: `runLog`: its steps to be read one by one, tools of the team space in words, nothing said twice, with the result at the end; which
 *           of them fit a search; how much time each took; why the run failed and what can be done about it.
 * [POS]:    `src/features/team/`, no parts of the interface; for `RunTranscriptDialog.tsx`. Upstream: `buildTranscript`, `normalizeTool`,
 *           `summarizeTeamResult` in `issues/detail/ExecutionLog.tsx`, `useFailure`, `parseRawError` in `issues/detail/RunFailureNotice.tsx`.
 */
import { tr, trCount, trVars } from "../../i18n";
import type { SoloToolCall } from "../../transport/types";
import type { TeamRunMessageEntry } from "../../transport/teamP2/issuesInboxApi";
import { isRecord } from "../../utils/values";
import { readable, runSteps, type RunStep } from "./runSteps";

export interface LogEntry extends Omit<RunStep, "call" | "at"> {
  /** From one on, over all of them. */
  number: number;
  at: number | null;
  /** Until the next one began, or the run ended. */
  tookMs: number | null;
  tool?: SoloToolCall & { done: boolean; truncated: boolean; /** What was sent and came back, where that is told in other words. */ raw: string };
}

export interface RunFacts {
  error?: string | null;
  result_output?: string | null;
  completed_at?: string | null;
}

const TEAM_CALL = /^mcp(?:__beatrice_team__|:beatrice_team:)call_tool$/;
const TEAM_LIST = /^mcp(?:__beatrice_team__|:beatrice_team:)list_tools$/;
/** The first of these that can be read says what the call was about. */
const TELLING = ["issue_id", "query", "status", "name", "title", "label", "project_id", "employee_id", "category"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;
/** Empty for a key that has no text. */
const maybe = (key: string): string => {
  const none = "-";
  const text = tr(key, none);
  return text === none ? "" : text;
};

/** `issue_comment_add`: "add issue comment". */
export function teamToolName(name: string): string {
  const whole = maybe(`teamRuns.teamTool.name.${name}`);
  if (whole) return whole;
  const words = name.split("_");
  const verb = words.length > 1 ? maybe(`teamRuns.teamTool.verb.${words.at(-1)}`) : "";
  if (!verb) return name.replace(/_/g, " ");
  const noun = words.slice(0, -1).map((word) => tr(`teamRuns.teamTool.noun.${word}`, word)).join(maybe("teamRuns.teamTool.joiner"));
  return trVars("teamRuns.teamTool.phrase", { verb, noun });
}

const parsed = (text: string): unknown => {
  try {
    const value: unknown = JSON.parse(text);
    // As MCP wraps it: `[{type: "text", text: "{…}"}]`.
    return Array.isArray(value) && value.length > 0 && value.every((part) => isRecord(part) && part.type === "text") ? JSON.parse(value.map((part) => String((part as { text?: unknown }).text ?? "")).join("")) : value;
  } catch {
    // Plain-text tool output is not JSON; caller renders raw text.
    return undefined;
  }
};

/** What a tool of the team space gave back, in a few words. */
export function teamToolResult(output: string): string {
  const value = parsed(output);
  if (value === undefined) return output.length > 200 ? `${output.slice(0, 200)}…` : output;
  if (isRecord(value) && value.ok === false) return trVars("teamRuns.teamTool.result.failed", { error: String(value.error ?? value.code ?? "") });
  const body = isRecord(value) && "data" in value ? value.data : value;
  const list = Array.isArray(body) ? body : isRecord(body) ? Object.values(body).find(Array.isArray) : undefined;
  const key = isRecord(body) ? ["identifier", "title", "name", "id"].map((name) => body[name]).find((one): one is string => typeof one === "string" && one !== "") : undefined;
  if (key) return trVars("teamRuns.teamTool.result.done", { key: key.length > 20 ? `${key.slice(0, 12)}…` : key });
  return list ? trCount("teamRuns.teamTool.result.list", list.length) : tr("teamRuns.teamTool.result.ok");
}

function toolOf(step: RunStep): LogEntry["tool"] {
  const { name: called, input, output } = step.call!;
  const args = isRecord(input) ? input : {};
  const base = { id: String(step.seq), summary: "", done: output !== null, truncated: step.call!.truncated === true };
  const server = tr("teamRuns.teamServer");
  if (TEAM_LIST.test(called)) return { ...base, name: `mcp__${server}__${tr("teamRuns.teamTool.listTools")}`, args, output: output ?? "", raw: "" };
  if (TEAM_CALL.test(called) && typeof args.name === "string") {
    const given = isRecord(args.args) ? args.args : {};
    const key = TELLING.map((one) => given[one]).find((one): one is string => typeof one === "string" && one !== "" && !UUID.test(one));
    const about = key ? ` ${key.length > 40 ? `${key.slice(0, 40)}…` : key}` : "";
    return { ...base, name: `mcp__${server}__${teamToolName(args.name)}${about}`, args: given, output: output === null ? "" : teamToolResult(output), raw: [readable(given), readable(output)].filter(Boolean).join("\n\n") };
  }
  // Codex calls its shell so, and other servers `server.tool`.
  const name = called === "shell" ? "exec" : /^[\w-]+\.[\w.-]+$/.test(called) && !called.startsWith("mcp") ? `mcp:${called.replace(".", ":")}` : called;
  return { ...base, name, args, output: output ?? "", raw: "" };
}

const same = (text: string | null | undefined): string => (text ?? "").trim();

export function runLog(messages: readonly TeamRunMessageEntry[], run: RunFacts, now: number): LogEntry[] {
  const steps = runSteps(messages);
  const error = same(run.error);
  const errors = new Set([error, ...steps.filter((step) => step.kind === "error").map((step) => same(step.text))].filter(Boolean));
  const told = new Set<string>();
  const kept = steps.filter((step) => {
    const text = same(step.text);
    if (step.kind === "text") return !errors.has(text);
    if (step.kind !== "error") return true;
    // The card above says why it failed.
    if (text === error || told.has(text)) return false;
    told.add(text);
    return true;
  });
  const result = same(run.result_output);
  if (result && !kept.some((step) => step.kind === "text" && same(step.text) === result)) kept.push({ seq: (kept.at(-1)?.seq ?? 0) + 1, kind: "text", text: result, at: run.completed_at ?? undefined });
  const times = kept.map((step) => Date.parse(step.at ?? "")).map((at) => (Number.isFinite(at) ? at : null));
  const completed = Date.parse(run.completed_at ?? "");
  const end = Number.isFinite(completed) ? completed : now;
  return kept.map(({ call: _call, ...step }, at) => {
    const from = times[at] ?? null;
    const to = at + 1 < times.length ? (times[at + 1] ?? null) : end;
    return { ...step, number: at + 1, at: from, tookMs: from === null || to === null ? null : Math.max(0, to - from), ...(step.kind === "tool" ? { tool: toolOf(kept[at]!) } : {}) };
  });
}

/** All there is to read of it. */
export const entryText = (entry: LogEntry): string => (entry.tool ? [entry.tool.name.replace(/^mcp(?:__|:)/, "").replace(/__|:/g, " · "), readable(entry.tool.args), entry.tool.output].filter(Boolean).join("\n") : entry.text);

export function shownEntries(log: readonly LogEntry[], asked: { kinds: readonly RunStep["kind"][]; query: string; newestFirst: boolean }): LogEntry[] {
  const wanted = asked.query.trim().toLowerCase();
  const found = log.filter((entry) => (asked.kinds.length === 0 || asked.kinds.includes(entry.kind)) && (!wanted || entryText(entry).toLowerCase().includes(wanted)));
  return asked.newestFirst ? found.reverse() : found;
}

const GRAVE: Record<RunStep["kind"], number> = { error: 3, text: 2, tool: 1, thinking: 0 };

/** The run as a line: a part for each step, as long as it took, neither too short to press nor so long that the others go. With very many, some share one. */
export function timeline(log: readonly LogEntry[], most = 200): { number: number; kind: RunStep["kind"]; weight: number }[] {
  const each = Math.max(1, Math.ceil(log.length / most));
  const parts: { number: number; kind: RunStep["kind"]; weight: number }[] = [];
  for (let at = 0; at < log.length; at += each) {
    const some = log.slice(at, at + each);
    const chief = some.reduce((a, b) => (GRAVE[b.kind] > GRAVE[a.kind] ? b : a));
    parts.push({ number: chief.number, kind: chief.kind, weight: Math.round(some.reduce((sum, entry) => sum + Math.min(120_000, Math.max(1_000, entry.tookMs ?? 1_000)), 0) / 1_000) });
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

const EXHAUSTED = "quota.window_exhausted";
const QUOTA_TAIL = /\[quota\.window_exhausted(?: resets_at=([^\]\s]+))?(?: payer=([^\]\s]+))?\]/;
/** Trying again is of no use: its model has to be changed, or an admin has to do something. */
const NEEDS_SETTINGS = new Set(["agent_error.provider_quota_limit", "agent_error.model_not_found_or_unavailable", "agent_error.provider_auth_or_access"]);

export interface Failure {
  label: string;
  hint: string;
  cause: string;
  code: string;
  needsSettings: boolean;
  requestId: string;
}

export function failureOfRun(reason: string | null | undefined, raw: string | null | undefined, me: string | undefined): Failure {
  const code = reason || "agent_error.unknown";
  const status = /\b([45]\d{2})\b/.exec(raw ?? "")?.[1];
  const known = maybe(`teamRuns.failureCause.${code}`);
  const more = { code: code.replace(/^agent_error\./, ""), cause: known && status ? `${known}（${status}）` : known, needsSettings: NEEDS_SETTINGS.has(code), requestId: /request[\s_-]*id["'\s:=]*([\w-]{6,})/i.exec(raw ?? "")?.[1] ?? "" };
  if (code !== EXHAUSTED) return { ...more, label: tr(`teamRuns.failure.${code}`, code), hint: maybe(`teamRuns.failureHint.${code}`) };
  const [, until, payer] = QUOTA_TAIL.exec(raw ?? "") ?? [];
  const at = new Date(until ?? "");
  const key = `teamRuns.failure.quota.${!payer ? "window_exhausted" : payer === me ? "payer_self_exhausted" : "payer_exhausted"}`;
  const clock = Number.isNaN(at.getTime()) ? "" : `${at.toDateString() === new Date().toDateString() ? "" : `${at.getMonth() + 1}/${at.getDate()} `}${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return { ...more, label: clock ? trVars(key, { time: clock }) : tr(`${key}_soon`), hint: tr("teamRuns.failureHint.quota.window_exhausted") };
}
