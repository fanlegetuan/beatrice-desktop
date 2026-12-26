/**
 * [INPUT]:  A team space.
 * [OUTPUT]: `fetchWakeupCues`: what the open issues of it wait for, up to three rules each, and which had theirs paused by the platform.
 * [POS]:    `src/transport/team/`. Server: `wakeups.py` (`wakeup-summaries`, `wakeups/paused`). Upstream: `wakeupCuesOptions` in
 *           `query/pageQueries.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials } from "../types";
import { extractList, teamRequest } from "./core";

export type WakeupCondition =
  | { type: "issue_field"; field: "status"; value: string }
  | { type: "issue_field"; field: "assignee"; assignee_type: string; assignee_id: string }
  | { type: "issue_field"; field: "label"; label_id: string }
  | { type: "issue_field"; field: "property"; property_id: string; value: unknown }
  | { type: "children_done"; stage?: number }
  | { type: "pull_request"; event: "checks_finished" | "merged" | "conflicts" }
  | { type: "other_issue"; state: "done" | "ended" | "in_review" | "blocked"; identifier?: string };

/** What a rule waits for and whom it wakes; as the server writes it. */
export interface WakeupPreview {
  id: string;
  employee_name: string;
  kind: "event" | "at" | "every" | "cron";
  event_types?: string[];
  filter_actor_type?: string | null;
  filter_actor_id?: string | null;
  filter_actor_name?: string;
  filter_employee_name?: string;
  interval_seconds?: number | null;
  cron_expression?: string | null;
  timezone?: string;
  next_fire_at?: string | null;
  condition?: WakeupCondition | null;
}

export interface WakeupCues {
  /** By issue; only those that wait for something. */
  waiting: Record<string, { count: number; previews: WakeupPreview[] }>;
  paused: ReadonlySet<string>;
}

export async function fetchWakeupCues(creds: AwbSessionCredentials, spaceId: string, refreshToken?: RefreshTokenFn): Promise<WakeupCues> {
  const base = `/team/v1/spaces/${encodeURIComponent(spaceId)}`;
  const [summaries, paused] = await Promise.all([
    teamRequest<Record<string, { active_count?: number; previews?: WakeupPreview[] }> | null>(creds, "GET", `${base}/wakeup-summaries`, undefined, refreshToken),
    teamRequest<unknown>(creds, "GET", `${base}/wakeups/paused`, undefined, refreshToken),
  ]);
  const waiting: WakeupCues["waiting"] = {};
  for (const [issueId, summary] of Object.entries(summaries ?? {})) {
    const previews = Array.isArray(summary?.previews) ? summary.previews : [];
    if (previews.length > 0) waiting[issueId] = { count: summary.active_count ?? previews.length, previews };
  }
  return { waiting, paused: new Set(extractList<{ issue_id?: string }>(paused, "wakeups").map((one) => String(one.issue_id ?? ""))) };
}
