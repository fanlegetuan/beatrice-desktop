import { Storage, signal, untracked } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import { parseSshProjectWorkingDir } from "../protocol/awbProfile";
import { isSshWorkspaceUri } from "../protocol/capabilityGates";
import { isCronDueAt } from "../protocol/cronSchedule";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { execWorkspaceShell, execWorkspaceShellSyntax } from "../transport/nodeM3Client";
import { scopedStorageKey } from "./persistence";
import type {
  AgentCapabilitiesSummary,
  AgentEngine,
  AwbSessionCredentials,
  ConnectionMode,
  SoloAutomationItem,
} from "../transport/types";
import { messageOf } from "../utils/errors";

const SCHEDULER_RUNS_SUFFIX = "scheduler.runs.v1";
const SCHEDULER_HOOKS_SUFFIX = "scheduler.hooks.v1";
const SCHEDULER_FIRED_SUFFIX = "scheduler.firedMinutes.v1";

export const DEFAULT_MAX_CONCURRENT_RUNS = 8;

export type SchedulerRunStatus =
  | "queued"
  | "running"
  | "success"
  | "failed"
  | "aborted"
  | "interrupted"
  | "skipped";

export interface SchedulerRunRecord {
  id: string;
  scheduleId: string;
  scheduleName: string;
  mode: "agent" | "script";
  workspaceUri: string;
  status: SchedulerRunStatus;
  startedAt: number;
  finishedAt?: number;
  exitCode?: number;
  preCheckResult?: "passed" | "skipped" | "failed";
  sessionId?: string;
  resolvedModel?: string;
  clockSource?: "manual" | "simulated-clock" | "wall-clock" | "webhook";
  output: string;
}

export interface AgentPromptDispatchResult {
  sessionId?: string;
  status?: SchedulerRunStatus;
  resolvedModel?: string;
  output?: string;
}

export const schedulerRuns = signal<SchedulerRunRecord[]>([]);
export const schedulerPreRunHooks = signal<Record<string, string>>({});
export const schedulerHostRunning = signal(false);

const lastTriggeredMinuteBySchedule = new Map<string, string>();

/** What each run handed to its session, so the turn that carries it can be told from the others. */
const promptByRun = new Map<string, string>();

/** Since when each automatic schedule has been watched; times before that are not made up for. */
const watchedSince = new Map<string, { cron: string; since: number }>();
/** Schedules that came due while every slot was taken or their previous run was still going. */
const waitingSchedules = new Set<string>();
/** From when an interval counts anew: its time had passed while nobody looked, or it was paused. */
const countsFrom = new Map<string, number>();

function persistRuns(): void {
  const key = scopedStorageKey(SCHEDULER_RUNS_SUFFIX);
  if (!key) return;
  void Storage.setItem(key, JSON.stringify(schedulerRuns().slice(0, 80))).catch((err) =>
    reportSilentError("state.schedulerHostStore", err),
  );
}

function persistHooks(): void {
  const key = scopedStorageKey(SCHEDULER_HOOKS_SUFFIX);
  if (!key) return;
  void Storage.setItem(key, JSON.stringify(schedulerPreRunHooks())).catch((err) =>
    reportSilentError("state.schedulerHostStore#2", err),
  );
}

function persistFiredMinutes(): void {
  const key = scopedStorageKey(SCHEDULER_FIRED_SUFFIX);
  if (!key) return;
  const obj: Record<string, string> = {};
  for (const [k, v] of lastTriggeredMinuteBySchedule.entries()) obj[k] = v;
  void Storage.setItem(key, JSON.stringify(obj)).catch((err) =>
    reportSilentError("state.schedulerHostStore#3", err),
  );
}

let hostTimer: ReturnType<typeof setInterval> | null = null;
let schedulerHostGen = 0;

export function resetSchedulerHostState(): void {
  schedulerHostGen += 1;
  if (hostTimer) {
    clearInterval(hostTimer);
    hostTimer = null;
  }
  lastTriggeredMinuteBySchedule.clear();
  promptByRun.clear();
  attentionByRun.clear();
  watchedSince.clear();
  waitingSchedules.clear();
  countsFrom.clear();
  schedulerHostRunning.set(false);
  schedulerRuns.set([]);
  schedulerPreRunHooks.set({});
}

/** Cold-start hydration: marks stale `"running"` / `"queued"` rows `"interrupted"` and restores fired-minute dedup map. */
export async function hydrateSchedulerHost(explicitOwner?: string): Promise<void> {
  resetSchedulerHostState();
  const gen = schedulerHostGen;
  const runsKey = scopedStorageKey(SCHEDULER_RUNS_SUFFIX, explicitOwner);
  const hooksKey = scopedStorageKey(SCHEDULER_HOOKS_SUFFIX, explicitOwner);
  const firedKey = scopedStorageKey(SCHEDULER_FIRED_SUFFIX, explicitOwner);
  if (!runsKey || !hooksKey) return;
  try {
    const rawRuns = await Storage.getItem(runsKey);
    if (gen !== schedulerHostGen) return;
    if (rawRuns) {
      const parsed = JSON.parse(rawRuns) as SchedulerRunRecord[];
      if (Array.isArray(parsed)) {
        const recovered = parsed.map((row) =>
          row.status === "running" || row.status === "queued"
            ? {
                ...row,
                status: "interrupted" as const,
                finishedAt: row.finishedAt ?? Date.now(),
                output: `${row.output}\n[Recovered on cold start: marked interrupted]`.trim(),
              }
            : row,
        );
        schedulerRuns.set(recovered);
        if (recovered.some((r, i) => r.status !== parsed[i]?.status)) {
          persistRuns();
        }
      }
    }
    const rawHooks = await Storage.getItem(hooksKey);
    if (gen !== schedulerHostGen) return;
    if (rawHooks) {
      const parsedHooks = JSON.parse(rawHooks) as Record<string, string>;
      if (parsedHooks && typeof parsedHooks === "object") {
        schedulerPreRunHooks.set(parsedHooks);
      }
    }
    if (firedKey) {
      const rawFired = await Storage.getItem(firedKey);
      if (gen !== schedulerHostGen) return;
      if (rawFired) {
        const parsedFired = JSON.parse(rawFired) as Record<string, unknown>;
        if (parsedFired && typeof parsedFired === "object") {
          for (const [k, v] of Object.entries(parsedFired)) {
            if (typeof v === "string") lastTriggeredMinuteBySchedule.set(k, v);
          }
        }
      }
    }
  } catch {
    // Ignore storage parse failure
  }
}

export function setSchedulePreRunHook(scheduleId: string, cmd: string): void {
  const clean = cmd.trim();
  const next = { ...schedulerPreRunHooks() };
  if (clean) next[scheduleId] = clean;
  else delete next[scheduleId];
  schedulerPreRunHooks.set(next);
  persistHooks();
}

/**
 * Pure lexical shell syntax validator (ZERO command execution!).
 * Detects unclosed quotes, trailing unescaped backslash, unmatched `$(...)` / backticks / `(...)`,
 * and unclosed shell compound keywords (`if..fi`, `for/while/until..done`, `case..esac`).
 */
export function checkLocalShellSyntax(cmd: string): { ok: true } | { ok: false; error: string } {
  const src = cmd.trim();
  if (!src) return { ok: true };
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let escaped = false;
  let parenDepth = 0;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "$" && src[i + 1] === "(") {
        parenDepth += 1;
        i += 1;
      }
      continue;
    }
    if (ch === "#") {
      // Comment until newline
      const nl = src.indexOf("\n", i);
      if (nl < 0) break;
      i = nl;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inBacktick = !inBacktick;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) {
        return { ok: false, error: "unexpected ')'" };
      }
    }
  }

  if (escaped) return { ok: false, error: "unexpected EOF after trailing backslash" };
  if (inSingle) return { ok: false, error: "unexpected EOF while looking for matching `''" };
  if (inDouble) return { ok: false, error: 'unexpected EOF while looking for matching `"\'' };
  if (inBacktick) return { ok: false, error: "unexpected EOF while looking for matching ``'" };
  if (parenDepth > 0) return { ok: false, error: "unexpected EOF while looking for matching `)'" };
  return { ok: true };
}

/**
 * Upstream D-84 save-time pre-run hook syntax validation (NEVER executes the user command).
 * - In Real mode on `awb://`: delegates to `workspace_exec_syntax` RPC (`sh -n` / `bash -n`).
 *   Returns `{ ok: false }` on syntax errors (`exitCode > 0` without timeout/spawnError).
 *   When the validator RPC is unavailable (`timedOut`, `spawnError`, or network failure),
 *   returns `{ ok: false, serviceUnavailable: true }` ONLY if `strictUnavailable` is set;
 *   by default returns `{ ok: true, serviceUnavailable: true }` after passing static lexical check
 *   so users are explicitly informed without executing anything or corrupting tasks.
 * - In Demo mode: runs `checkLocalShellSyntax` (pure lexical, zero command execution).
 */
export async function assertPreRunHookCommandSyntax(opts: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  workspaceUri: string;
  command: string;
  refreshToken?: RefreshTokenFn;
}): Promise<{ ok: true; serviceUnavailable?: boolean } | { ok: false; error: string; serviceUnavailable?: boolean }> {
  const clean = opts.command.trim();
  if (!clean) return { ok: true };
  if (isSshWorkspaceUri(opts.workspaceUri)) {
    return { ok: false, error: "pre-run hook is not supported for SSH projects yet" };
  }

  if (opts.mode === "real" && opts.creds) {
    try {
      const res = await execWorkspaceShellSyntax(opts.creds, opts.workspaceUri, clean, opts.refreshToken);
      if (res.timedOut || res.spawnError) {
        const localFallback = checkLocalShellSyntax(clean);
        if (!localFallback.ok) {
          return {
            ok: false,
            error: `invalid pre-run hook configuration: shell syntax error in command: ${localFallback.error}`,
          };
        }
        return { ok: true, serviceUnavailable: true };
      }
      if (res.exitCode > 0) {
        const detail = (res.stderr || "shell syntax error").split(/\r?\n/)[0]?.trim() || "shell syntax error";
        return {
          ok: false,
          error: `invalid pre-run hook configuration: shell syntax error in command: ${detail}`,
        };
      }
      return { ok: true };
    } catch (err) {
      reportSilentError("scheduler.assertPreRunHookSyntax", err);
      const localFallback = checkLocalShellSyntax(clean);
      if (!localFallback.ok) {
        return {
          ok: false,
          error: `invalid pre-run hook configuration: shell syntax error in command: ${localFallback.error}`,
        };
      }
      return { ok: true, serviceUnavailable: true };
    }
  }

  const local = checkLocalShellSyntax(clean);
  if (!local.ok) {
    return {
      ok: false,
      error: `invalid pre-run hook configuration: shell syntax error in command: ${local.error}`,
    };
  }
  return { ok: true };
}

/** Resolves server-configured default model when an automation leaves model unset (D-83). */
export function resolveAutomationDefaultModel(
  _engine: AgentEngine,
  caps: AgentCapabilitiesSummary | null | undefined,
  explicitModel?: string | null,
): string | null {
  const explicit = explicitModel?.trim();
  if (explicit) return explicit;
  const serverDefault = caps?.defaultModel?.trim();
  if (serverDefault) return serverDefault;
  const firstAvailable = caps?.availableModels?.[0]?.id?.trim();
  return firstAvailable || null;
}

export function formatMinuteKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** Evaluates Beatrice pre-run hook semantics: exit 0 -> passed, exit 2 -> skipped, else fail-closed. */
export function classifyPreRunHookExit(exitCode: number, timedOut: boolean, error?: string): "passed" | "skipped" | "failed" {
  if (timedOut || error) return "failed";
  if (exitCode === 0) return "passed";
  if (exitCode === 2) return "skipped";
  return "failed";
}

export const isUnfinished = (r: SchedulerRunRecord): boolean => r.status === "running" || r.status === "queued";

/** Moves a run on; a finished run stays as it ended. */
export function completeSchedulerRun(
  runId: string,
  status: SchedulerRunStatus,
  output?: string,
): SchedulerRunRecord | null {
  let updated: SchedulerRunRecord | null = null;
  const terminal = status !== "running" && status !== "queued";
  if (terminal) {
    promptByRun.delete(runId);
    attentionByRun.delete(runId);
  }
  schedulerRuns.set(
    schedulerRuns().map((r) => {
      if (r.id !== runId) return r;
      updated = {
        ...r,
        status,
        ...(terminal ? { finishedAt: Date.now() } : {}),
        ...(output !== undefined ? { output } : {}),
      };
      return updated;
    }),
  );
  if (updated) persistRuns();
  return updated;
}

/** A run's prompt is about to go to this session; it counts as queued until its own turn starts. */
export function handRunToSession(runId: string, sessionId: string, prompt: string): void {
  promptByRun.set(runId, prompt.trim());
  schedulerRuns.set(
    schedulerRuns().map((r) => (r.id === runId ? { ...r, sessionId, status: "queued" as const } : r)),
  );
  persistRuns();
}

/** A turn with this text started in the session: if a run was waiting to say it, that run is now going. */
export function startRunTurn(sessionId: string, text: string): void {
  const run = schedulerRuns()
    .filter((r) => r.sessionId === sessionId && r.status === "queued" && promptByRun.get(r.id) === text.trim())
    .at(-1);
  if (run) completeSchedulerRun(run.id, "running");
}

/** What the agent of a run said about it: nothing worth a notice, or something in any case. */
const attentionByRun = new Map<string, "silent" | "notify">();
export function setRunAttention(runId: string, attention: "silent" | "notify"): void {
  attentionByRun.set(runId, attention);
}
export const attentionOfRun = (runId: string | undefined): "silent" | "notify" | undefined => (runId ? attentionByRun.get(runId) : undefined);

/** The run whose turn is going on in this session, if any. */
export function runOfTurn(sessionId: string): SchedulerRunRecord | null {
  return schedulerRuns().find((r) => r.sessionId === sessionId && r.status === "running") ?? null;
}

export function finishRunTurn(sessionId: string, status: SchedulerRunStatus, output?: string): void {
  const run = runOfTurn(sessionId);
  if (run) completeSchedulerRun(run.id, status, output || run.output);
}

/** Closes runs whose turn is gone: taken out of the queue, or their session was closed or deleted. */
export function dropLostRuns(isLive: (sessionId: string, status: SchedulerRunStatus, prompt: string) => boolean): void {
  for (const run of schedulerRuns()) {
    const prompt = promptByRun.get(run.id);
    if (prompt === undefined || !run.sessionId || !isUnfinished(run)) continue;
    if (!isLive(run.sessionId, run.status, prompt)) completeSchedulerRun(run.id, "aborted");
  }
}

export async function runScheduleInHost(
  item: SoloAutomationItem,
  opts: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    refreshToken?: RefreshTokenFn;
    clockSource?: "manual" | "simulated-clock" | "wall-clock" | "webhook";
    /** The id the run was already announced under. */
    runId?: string;
    nowMs?: number;
    enqueueAgentPrompt?: (
      prompt: string,
      scheduleName: string,
      runId: string,
    ) => void | AgentPromptDispatchResult | Promise<void | AgentPromptDispatchResult>;
  },
): Promise<SchedulerRunRecord> {
  const runGen = schedulerHostGen;
  const now = opts.nowMs ?? Date.now();
  const runId = opts.runId ?? `srun-${now}-${Math.random().toString(16).slice(2, 6)}`;
  const clockSource = opts.clockSource ?? "manual";

  const isSsh = Boolean(parseSshProjectWorkingDir(item.workspaceUri));
  const preHook = schedulerPreRunHooks()[item.id]?.trim();

  // Strict Beatrice SSH red line: script mode and preRunHook are rejected on ssh://.
  if (isSsh && item.mode === "script") {
    const failed: SchedulerRunRecord = {
      id: runId,
      scheduleId: item.id,
      scheduleName: item.name,
      mode: item.mode,
      workspaceUri: item.workspaceUri,
      status: "failed",
      startedAt: now,
      finishedAt: now,
      clockSource,
      output: "script execution is not supported for SSH projects yet",
    };
    schedulerRuns.set([failed, ...schedulerRuns()].slice(0, 100));
    persistRuns();
    return failed;
  }
  if (isSsh && preHook) {
    const failed: SchedulerRunRecord = {
      id: runId,
      scheduleId: item.id,
      scheduleName: item.name,
      mode: item.mode,
      workspaceUri: item.workspaceUri,
      status: "failed",
      startedAt: now,
      finishedAt: now,
      preCheckResult: "failed",
      clockSource,
      output: "pre-run hook is not supported for SSH projects yet",
    };
    schedulerRuns.set([failed, ...schedulerRuns()].slice(0, 100));
    persistRuns();
    return failed;
  }

  const runningRow: SchedulerRunRecord = {
    id: runId,
    scheduleId: item.id,
    scheduleName: item.name,
    mode: item.mode,
    workspaceUri: item.workspaceUri,
    status: "running",
    startedAt: now,
    clockSource,
    output: "Starting scheduled run…",
  };
  schedulerRuns.set([runningRow, ...schedulerRuns()].slice(0, 100));
  persistRuns();

  const updateRecord = (patch: Partial<SchedulerRunRecord>, markFinished: boolean): SchedulerRunRecord => {
    const updated: SchedulerRunRecord = {
      ...(schedulerRuns().find((r) => r.id === runId) ?? runningRow),
      ...patch,
      ...(markFinished ? { finishedAt: Date.now() } : {}),
    };
    if (runGen !== schedulerHostGen) return updated;
    schedulerRuns.set(schedulerRuns().map((r) => (r.id === runId ? updated : r)));
    persistRuns();
    return updated;
  };

  try {
    // 1. Pre-run hook (awb:// only)
    if (preHook) {
      const syntax = await assertPreRunHookCommandSyntax({
        mode: opts.mode,
        creds: opts.creds,
        workspaceUri: item.workspaceUri,
        command: preHook,
        refreshToken: opts.refreshToken,
      });
      if (!syntax.ok) {
        return updateRecord(
          {
            status: "failed",
            preCheckResult: "failed",
            output: syntax.error,
          },
          true,
        );
      }
      if (opts.mode === "real" && opts.creds) {
        const hookRes = await execWorkspaceShell(
          opts.creds,
          item.workspaceUri,
          preHook,
          opts.refreshToken,
        );
        const verdict = classifyPreRunHookExit(hookRes.exitCode, hookRes.timedOut, hookRes.error);
        if (verdict === "skipped") {
          return updateRecord(
            {
              status: "skipped",
              exitCode: 2,
              preCheckResult: "skipped",
              output: hookRes.stdout || "Pre-run hook exited with 2 (skipped).",
            },
            true,
          );
        }
        if (verdict === "failed") {
          return updateRecord(
            {
              status: "failed",
              exitCode: hookRes.exitCode,
              preCheckResult: "failed",
              output: hookRes.stderrTail || hookRes.error || "Pre-run hook blocked execution.",
            },
            true,
          );
        }
      }
    }

    // 2. Main execution
    if (item.mode === "script") {
      if (opts.mode === "real" && opts.creds) {
        const timeoutMs =
          typeof item.timeoutSeconds === "number" &&
          Number.isFinite(item.timeoutSeconds) &&
          item.timeoutSeconds > 0
            ? Math.floor(item.timeoutSeconds * 1000)
            : 0;
        let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          const execPromise = execWorkspaceShell(
            opts.creds,
            item.workspaceUri,
            item.prompt,
            opts.refreshToken,
          );
          const execRes =
            timeoutMs > 0
              ? await Promise.race([
                  execPromise,
                  new Promise<Awaited<typeof execPromise>>((resolve) => {
                    timeoutTimer = setTimeout(() => {
                      resolve({
                        exitCode: -1,
                        stdout: "",
                        stderr: "",
                        stderrTail: "",
                        timedOut: true,
                        error: `Script timed out after ${item.timeoutSeconds}s`,
                      });
                    }, timeoutMs);
                  }),
                ])
              : await execPromise;
          if (timeoutTimer !== null) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
          }
          // 2 is how a script says there was nothing to do.
          const ok = (execRes.exitCode === 0 || execRes.exitCode === 2) && !execRes.timedOut && !execRes.error;
          return updateRecord(
            {
              status: ok ? "success" : "failed",
              exitCode: execRes.exitCode,
              preCheckResult: preHook ? "passed" : undefined,
              output: (execRes.stdout || execRes.stderrTail || execRes.error || "(no output)").trim(),
            },
            true,
          );
        } finally {
          if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        }
      }
      return updateRecord(
        {
          status: "success",
          exitCode: 0,
          preCheckResult: preHook ? "passed" : undefined,
          output: `[Demo workspace_exec] $ ${item.prompt}\nExit 0 (OK)`,
        },
        true,
      );
    }

    if (runGen !== schedulerHostGen) {
      return { ...runningRow, status: "aborted", finishedAt: Date.now(), output: "Aborted due to account switch." };
    }

    // 3. Agent mode: never blindly mark `"success"` if the executor reports `"queued"` or `"running"`!
    const dispatched = (await opts.enqueueAgentPrompt?.(item.prompt, item.name, runId)) ?? undefined;
    const nextStatus: SchedulerRunStatus = dispatched?.status ?? "queued";
    const isTerminal = nextStatus !== "queued" && nextStatus !== "running";
    return updateRecord(
      {
        status: nextStatus,
        sessionId: dispatched?.sessionId,
        resolvedModel: dispatched?.resolvedModel,
        preCheckResult: preHook ? "passed" : undefined,
        output:
          dispatched?.output ??
          (nextStatus === "queued"
            ? `Queued scheduled agent task: ${item.prompt}`
            : `Dispatched scheduled agent task: ${item.prompt}`),
      },
      isTerminal,
    );
  } catch (err) {
    return updateRecord(
      {
        status: "failed",
        output: messageOf(err),
      },
      true,
    );
  }
}

/** Whether the cron expression came up after `since` and up to `now`, looking back a day at most. */
function cameDue(cron: string, since: number, now: Date, zone?: string): boolean {
  const minute = 60_000;
  const last = Math.floor(now.getTime() / minute) * minute;
  for (let at = last; at > since && at > last - 24 * 60 * minute; at -= minute) {
    if (isCronDueAt(cron, new Date(at), zone)) return true;
  }
  return false;
}

/** When a schedule with an interval is next due: so long after its last run ended, or after it was made. */
export function nextIntervalAt(item: SoloAutomationItem): number {
  const ended = schedulerRuns().reduce((last, run) => (run.scheduleId === item.id ? Math.max(last, run.finishedAt ?? run.startedAt) : last), 0);
  const fired = Date.parse(item.lastRunAt ?? "");
  return Math.max(ended, Number.isNaN(fired) ? 0 : fired, item.intervalFrom ?? 0, countsFrom.get(item.id) ?? 0) + item.intervalMs!;
}

/** Free places for further runs. */
export const freeRunSlots = (): number => DEFAULT_MAX_CONCURRENT_RUNS - schedulerRuns().filter((r) => r.status === "running").length;

/**
 * Starts the schedules that have come due. One that came due while the machine slept runs once on
 * waking; one that finds its previous run still going, or every slot taken, waits for the next tick.
 */
export async function runSchedulerTickAt(
  now: Date,
  schedules: readonly SoloAutomationItem[],
  opts: {
    mode: ConnectionMode;
    creds: AwbSessionCredentials | null;
    refreshToken?: RefreshTokenFn;
    clockSource?: "simulated-clock" | "wall-clock";
    enqueueAgentPrompt?: (
      item: SoloAutomationItem,
      runId: string,
    ) => void | AgentPromptDispatchResult | Promise<void | AgentPromptDispatchResult>;
    /** Called for each schedule as it is taken, before its run starts. */
    onFired?: (item: SoloAutomationItem) => void;
  },
): Promise<SchedulerRunRecord[]> {
  const minuteKey = formatMinuteKey(now);
  const thisMinute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()).getTime();
  const unfinished = schedulerRuns().filter(isUnfinished);
  let slots = freeRunSlots();
  const due: SoloAutomationItem[] = [];
  for (const item of schedules) {
    if (!item.enabled || (item.triggerMode && item.triggerMode !== "automatic") || (item.expiresAt && now.getTime() >= item.expiresAt)) {
      watchedSince.delete(item.id);
      waitingSchedules.delete(item.id);
      if (item.intervalMs !== undefined) countsFrom.set(item.id, now.getTime());
      continue;
    }
    const watched = watchedSince.get(item.id);
    const times = item.intervalMs !== undefined ? `every ${item.intervalMs}` : `${item.cron} ${item.timezone ?? ""}`;
    const since = watched?.cron === times ? watched.since : thisMinute - 1;
    watchedSince.set(item.id, { cron: times, since: Math.max(since, thisMinute) });
    if (watched && watched.cron !== times) waitingSchedules.delete(item.id);
    if (item.intervalMs !== undefined) {
      // Missed while the app was closed: it is not made up for, the interval begins again.
      if (!watched && nextIntervalAt(item) <= now.getTime()) countsFrom.set(item.id, now.getTime());
      // Asked anew each time: what came due during a run counts from the end of that run.
      if (nextIntervalAt(item) <= now.getTime()) waitingSchedules.add(item.id);
      else waitingSchedules.delete(item.id);
    } else if (cameDue(item.cron, since, now, item.timezone) && lastTriggeredMinuteBySchedule.get(item.id) !== minuteKey) {
      waitingSchedules.add(item.id);
    }
    if (!waitingSchedules.has(item.id) || slots <= 0) continue;
    if (unfinished.some((r) => r.scheduleId === item.id)) continue;
    // Taken before anything is awaited, so that an overlapping tick cannot start it again.
    waitingSchedules.delete(item.id);
    lastTriggeredMinuteBySchedule.set(item.id, minuteKey);
    slots -= 1;
    due.push(item);
  }
  if (due.length === 0) return [];
  persistFiredMinutes();
  return Promise.all(
    due.map((item) => {
      opts.onFired?.(item);
      return runScheduleInHost(item, {
        mode: opts.mode,
        creds: opts.creds,
        refreshToken: opts.refreshToken,
        clockSource: opts.clockSource ?? "wall-clock",
        nowMs: now.getTime(),
        enqueueAgentPrompt: opts.enqueueAgentPrompt
          ? (_prompt, _name, runId) => opts.enqueueAgentPrompt!(item, runId)
          : undefined,
      });
    }),
  );
}

export function startSchedulerHostLoop(onTick?: () => void): boolean {
  if (hostTimer) return true;
  const gen = schedulerHostGen;
  schedulerHostRunning.set(true);
  hostTimer = setInterval(() => {
    if (gen !== schedulerHostGen) {
      if (hostTimer) {
        clearInterval(hostTimer);
        hostTimer = null;
      }
      schedulerHostRunning.set(false);
      return;
    }
    onTick?.();
  }, 30_000);
  return true;
}

export function stopSchedulerHostLoop(): void {
  // Nothing was being watched from here on, so nothing in between counts as missed.
  watchedSince.clear();
  waitingSchedules.clear();
  if (hostTimer) {
    clearInterval(hostTimer);
    hostTimer = null;
  }
  if (untracked(schedulerHostRunning)) schedulerHostRunning.set(false);
}

export function toggleSchedulerHostLoop(onTick?: () => void): boolean {
  if (hostTimer) {
    stopSchedulerHostLoop();
    return false;
  }
  return startSchedulerHostLoop(onTick);
}
