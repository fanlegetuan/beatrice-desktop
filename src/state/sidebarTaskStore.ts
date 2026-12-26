/**
 * [INPUT]:  The open conversation's messages; which task a card or the user asked to see.
 * [OUTPUT]: Its subagents and background work, and the actions the two panels offer on them.
 * [POS]:    `src/state/`. The rules are in `agent/tasks/sessionTasks.ts`.
 */
import { stopLiveAgentTask } from "../agent/agentManager";
import { listSessionTasks, type SessionTask } from "../agent/tasks/sessionTasks";
import {
  activeMessages,
  activeSession,
  connectionMode,
  isStreaming,
  messagesBySession,
  registerAccountResetHook,
} from "./app/coreSignals";
import { patchMessage } from "./app/soloTurnActions";
import { windowComputed, windowSignal } from "./windowState";

export type SidebarTaskTab = "subagents" | "tasks";

const allTasks = windowComputed(() => listSessionTasks(activeMessages(), isStreaming()));

/** Subagents have a panel of their own. */
export const sessionSubagents = windowComputed(() => allTasks().filter((task) => task.kind === "agent"));
export const sessionBackgroundTasks = windowComputed(() => allTasks().filter((task) => task.kind !== "agent"));

/** The task open in each panel, for the conversation it belongs to. */
export const openSidebarTask = windowSignal<Partial<Record<SidebarTaskTab, { sessionId: string; key: string }>>>({});

registerAccountResetHook(() => openSidebarTask.set({}));

export function openedTask(tab: SidebarTaskTab): SessionTask | null {
  const open = openSidebarTask()[tab];
  if (!open || open.sessionId !== activeSession()?.id) return null;
  const tasks = tab === "subagents" ? sessionSubagents() : sessionBackgroundTasks();
  return tasks.find((task) => task.key === open.key || task.taskId === open.key) ?? null;
}

export function openTask(tab: SidebarTaskTab, key: string | null): void {
  const sessionId = activeSession()?.id;
  const next = { ...openSidebarTask() };
  delete next[tab];
  if (key && sessionId) next[tab] = { sessionId, key };
  openSidebarTask.set(next);
}

/** Asks the engine to stop a task. Its own report settles the status; nothing is painted as stopped before. */
export async function stopSessionTask(sessionId: string, taskId: string): Promise<void> {
  if (connectionMode() === "real") return stopLiveAgentTask(sessionId, taskId);
  // Nothing runs in the demo, so nothing would report.
  const holder = (messagesBySession()[sessionId] ?? []).findLast((m) => m.agentTasks?.some((t) => t.taskId === taskId));
  if (!holder) return;
  patchMessage(sessionId, holder.id, (m) => ({
    ...m,
    agentTasks: m.agentTasks?.map((t) => (t.taskId === taskId ? { ...t, status: "stopped" } : t)),
  }));
}
