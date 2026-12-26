/**
 * [INPUT]:  Tasks whose turn had begun and not ended when the app was closed (`SoloSessionItem.openTurnAt`), and what the server says of them.
 * [OUTPUT]: `interruptedTasks`: those that can go on, for the dialog after the start. `continueTasks`, `leaveInterrupted`;
 *           `isInterrupted` and `forgetInterruption` for the notice in the task itself.
 * [POS]:    `src/state/app/`. Upstream: `localDb/{interruptedResumeCandidates,sessionActiveTurn}.ts`, `InterruptedTasksResumeDialog.tsx`.
 */
import { signal } from "nsh";
import { fetchInterruptedResumeCandidates } from "../../transport/nodeM3Client";
import type { SoloSessionItem, SoloToolCall } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { CONTINUE_AFTER_APP_EXIT } from "./agentText";
import { activeStreamingSessionIds, connectionMode, credentials, getAuthEpoch, isAuthEpochCurrent, isListedSession, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, syncRealPersistence } from "./coreSignals";
import { sendSoloMessage } from "./soloTurnActions";

const STARTED = Date.now();
/** The server takes no more at once. */
const BATCH = 100;
const TRIES = 5;

export interface InterruptedTask {
  sessionId: string;
  startedAt: number;
  /** When it was last heard of. */
  interruptedAt: number;
  /** What it did then. */
  lastCall: SoloToolCall | null;
}

export const interruptedTasks = signal<readonly InterruptedTask[]>([]);
registerAccountResetHook(() => interruptedTasks.set([]));

export const isInterrupted = (session: SoloSessionItem | null | undefined): boolean =>
  Boolean(session?.openTurnAt && session.openTurnAt < STARTED && !session.archived && !session.purpose && !activeStreamingSessionIds()[session.id]);

async function readTasks(): Promise<InterruptedTask[]> {
  const creds = credentials();
  const open = sessions().filter((session) => isInterrupted(session) && isListedSession(session) && session.serverSessionId);
  if (connectionMode() !== "real" || !creds || open.length === 0) return [];
  const ids = open.map((session) => session.serverSessionId!);
  const allowed = new Set<string>();
  for (let from = 0; from < ids.length; from += BATCH) for (const id of await fetchInterruptedResumeCandidates(creds, ids.slice(from, from + BATCH), refreshCurrentCredentials)) allowed.add(id);
  return open
    .filter((session) => allowed.has(session.serverSessionId!))
    .map((session) => {
      const reply = (messagesBySession()[session.id] ?? []).filter((message) => message.createdAt >= session.openTurnAt!);
      const calls = reply.flatMap((message) => message.toolCalls ?? []);
      return { sessionId: session.id, startedAt: session.openTurnAt!, interruptedAt: Math.max(session.openTurnAt!, reply.at(-1)?.createdAt ?? 0), lastCall: calls.at(-1) ?? null };
    })
    .sort((a, b) => b.interruptedAt - a.interruptedAt);
}

/** Once after the tasks of an account have been read. */
export async function findInterrupted(): Promise<void> {
  const epoch = getAuthEpoch();
  for (let attempt = 1; attempt <= TRIES && isAuthEpochCurrent(epoch); attempt += 1) {
    try {
      const found = await readTasks();
      if (isAuthEpochCurrent(epoch)) interruptedTasks.set(found);
      return;
    } catch (err) {
      reportSilentError("solo.interruptedTasks", err);
      await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
    }
  }
}

export function continueTask(sessionId: string): Promise<void> {
  return sendSoloMessage(CONTINUE_AFTER_APP_EXIT, { sessionId, independent: true, literalText: true, hidden: true, background: true, attachments: [], origin: "user" });
}

/** How many could not go on. Whatever has begun or been left meanwhile is let be. */
export async function continueTasks(chosen: readonly InterruptedTask[]): Promise<number> {
  const epoch = getAuthEpoch();
  const now = new Map((await readTasks()).map((task) => [task.sessionId, task.startedAt]));
  if (!isAuthEpochCurrent(epoch)) return 0;
  const sent = await Promise.allSettled(chosen.filter((task) => now.get(task.sessionId) === task.startedAt).map((task) => continueTask(task.sessionId)));
  return sent.filter((result) => result.status === "rejected").length;
}

export const leaveInterrupted = (): void => interruptedTasks.set([]);

/** The user has seen it and does not want it to go on. */
export function forgetInterruption(sessionId: string): void {
  sessions.set(sessions().map((session) => (session.id === sessionId ? { ...session, openTurnAt: null } : session)));
  syncRealPersistence(sessionId);
}
