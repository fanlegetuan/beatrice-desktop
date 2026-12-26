/**
 * [INPUT]:  Task inbox state (`status`, `snoozedUntil`, `snoozedAt`, `userSendAt`) and live lamp signals.
 * [OUTPUT]: Upstream-exact Solo task inbox classification (`taskInboxSection`, `taskSnoozeUntil`,
 *           `liveTaskPriorityRank`, `INDEFINITE_SNOOZE_UNTIL`) and snooze preset computation.
 * [POS]:    `src/features/solo/soloInboxModel.ts`. Upstream: `packages/maker-shared/src/liveTaskPriority.ts`.
 */

import {
  INDEFINITE_SNOOZE_UNTIL,
  taskSnoozeUntil,
  type TaskInboxState,
} from "../../state/soloInboxStore";

export { INDEFINITE_SNOOZE_UNTIL, taskSnoozeUntil, type TaskInboxState };

export const LIVE_TASK_PRIORITY = {
  waiting: 0,
  unread: 1,
  running: 2,
  rest: 3,
} as const;

export type LiveTaskPriorityRank = (typeof LIVE_TASK_PRIORITY)[keyof typeof LIVE_TASK_PRIORITY];

export interface LiveTaskPrioritySignals {
  waiting: boolean;
  unread: boolean;
  running: boolean;
}

export function liveTaskPriorityRank(signals: LiveTaskPrioritySignals): LiveTaskPriorityRank {
  if (signals.waiting) return LIVE_TASK_PRIORITY.waiting;
  if (signals.unread && !signals.running) return LIVE_TASK_PRIORITY.unread;
  if (signals.running) return LIVE_TASK_PRIORITY.running;
  return LIVE_TASK_PRIORITY.rest;
}

export type TaskInboxSection = "inbox" | "working" | "snoozed" | "archived";

export function taskInboxSection(
  task: TaskInboxState,
  signals: Pick<LiveTaskPrioritySignals, "waiting" | "running"> & {
    unread?: boolean;
    following?: boolean;
    teammate?: boolean;
  },
  nowMs: number,
): TaskInboxSection | null {
  if (task.status === "archived") return "archived";
  if (taskSnoozeUntil(task) > nowMs) return "snoozed";
  if (signals.waiting) return "inbox";
  if (signals.running) return "working";
  if (signals.teammate) return null;
  if (signals.following && !signals.unread) return "working";
  return "inbox";
}

export type SnoozePreset = "1h" | "3h" | "tomorrow" | "nextWeek" | "indefinite";

export function computeSnoozeUntil(preset: SnoozePreset, nowMs = Date.now()): string {
  if (preset === "indefinite") return INDEFINITE_SNOOZE_UNTIL;
  if (preset === "1h") return new Date(nowMs + 3_600_000).toISOString();
  if (preset === "3h") return new Date(nowMs + 3 * 3_600_000).toISOString();
  const d = new Date(nowMs);
  if (preset === "tomorrow") {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.toISOString();
  }
  d.setDate(d.getDate() + 7);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}
