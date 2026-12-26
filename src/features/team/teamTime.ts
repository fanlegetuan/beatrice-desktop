/**
 * [INPUT]:  Times as the server writes them.
 * [OUTPUT]: `timeLabel`: today as "5 minutes ago", before that "Dec 24 10:16"; `fullTime` for its tooltip; `createNow`: a clock for texts that count.
 * [POS]:    `src/features/team/`, no parts of the interface. Upstream: `components/TimeLabel.tsx`, `issues/detail/runTime.ts` (`useNow`).
 */
import { type Accessor } from "nsh";
import { currentLocale, tr, trCount } from "../../i18n";
import type { TeamIssueRunItem } from "../../transport/types";
import { useSharedClock } from "../../utils/sharedClock";
import { formatShortDateTime } from "./issueActivityFormat";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export function timeLabel(iso: string | undefined, now: number): string {
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at)) return iso ?? "";
  if (new Date(at).toDateString() !== new Date(now).toDateString()) return formatShortDateTime(iso);
  const passed = now - at;
  if (passed < MINUTE) return tr("chat.messageActionBar.relative.justNow");
  return passed < HOUR
    ? trCount("chat.messageActionBar.relative.minutesAgo", Math.floor(passed / MINUTE))
    : trCount("chat.messageActionBar.relative.hoursAgo", Math.floor(passed / HOUR));
}

export function fullTime(iso: string | undefined): string {
  const at = new Date(iso ?? "");
  return Number.isNaN(at.getTime()) ? (iso ?? "") : at.toLocaleString(currentLocale());
}

/** The time, anew every `every` milliseconds while `wanted`. */
export function createNow(every: number, wanted: () => boolean = () => true): Accessor<number> {
  return useSharedClock(every, wanted);
}

/** Upstream `issues/types.ts` `ACTIVE_RUN_STATUSES`. */
const UNDER_WAY = new Set(["deferred", "queued", "dispatched", "waiting_local_directory", "running"]);
export const isRunUnderWay = (run: Pick<TeamIssueRunItem, "status">): boolean => UNDER_WAY.has(run.status);

/** From when it was asked for, so also while it waits; `null` if nobody knows. */
export function runElapsed(run: TeamIssueRunItem, now: number): number | null {
  const start = Date.parse(run.started_at);
  if (!Number.isFinite(start)) return null;
  const end = Date.parse(run.completed_at ?? "");
  return Math.max(0, (Number.isFinite(end) ? end : now) - start);
}

/** "8s", "1m 19s", "44m 7s", "1h 2m" */
export function shortDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${Math.floor(minutes / 60)}h`;
}
