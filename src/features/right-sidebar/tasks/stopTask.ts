/** Stopping a task of the open session from a panel; `stopping` while the answer is awaited. */
import { signal } from "nsh";
import type { SessionTask } from "../../../agent/tasks/sessionTasks";
import { activeSession } from "../../../state/appStore";
import { stopSessionTask } from "../../../state/sidebarTaskStore";

export function taskStopper(task: () => SessionTask): { stopping: () => boolean; stop: () => Promise<void> } {
  const stopping = signal(false);
  async function stop(): Promise<void> {
    const sessionId = activeSession()?.id;
    const { taskId } = task();
    if (!sessionId || !taskId || stopping()) return;
    stopping.set(true);
    try {
      await stopSessionTask(sessionId, taskId);
    } finally {
      stopping.set(false);
    }
  }
  return { stopping, stop };
}
