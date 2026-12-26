/**
 * INPUT:  Space catalog, `IssueTimelineEntry`, `TeamStatusEntry[]`, `TeamProjectEntry[]`,
 *         `TeamLabelEntry[]`, and `currentLocale()`.
 * OUTPUT: Pure formatting & scheduling helpers for Team Issue/Inbox Detail parity with Electron 2.2.1:
 *         - `resolveIssueStatusLabel`: localized builtin & custom status labels (never leaks raw `"Done"` in zh-CN)
 *         - `resolveActorWithMe`: actor display name + avatar resolution with current-user & catalog fallback
 *         - `formatIssueActivity`: localized Electron `Timeline.tsx` activity sentences
 *         - `preserveCommentLineBreaks`: CommonMark hard-break preservation for multi-line comments
 *         - `presetSnoozeTime` / `formatSnoozePresetTime` / `SNOOZE_PRESETS`: Electron `InboxSnooze.tsx` presets
 *         - `localIsoDateFromNow`: local `YYYY-MM-DD` date offset helper for start/due date menus
 * POS:    Pure helper module for Team Issue Detail & Inbox Detail (`src/features/team/`).
 */
import { currentLocale, tr, trVars, isChinese } from "../../i18n";
import { employeeById, getSpaceCatalog, resolveActorAvatar, resolveActorName } from "../../team/spaceCatalog";
import type { IssueTimelineEntry } from "../../transport/teamP1Client";
import type { TeamIssueDetail, TeamLabelEntry, TeamProjectActivity, TeamProjectEntry, TeamStatusEntry } from "../../transport/types";
import { localizedStatusName } from "./statusNames";

const RAW_ENGLISH_STATUS_MAP: Record<string, string> = {
  backlog: "backlog",
  todo: "todo",
  "to do": "todo",
  in_progress: "in_progress",
  "in progress": "in_progress",
  in_review: "in_review",
  "in review": "in_review",
  blocked: "blocked",
  done: "done",
  completed: "done",
  cancelled: "cancelled",
  canceled: "cancelled",
};

/** Resolves a status key or raw English status label into the localized display name. */
export function resolveIssueStatusLabel(
  statusKey: string | undefined | null,
  statusName: string | undefined | null,
  statuses: readonly TeamStatusEntry[],
): string {
  const key = (statusKey ?? "").trim();
  const rawName = (statusName ?? "").trim();
  const matched =
    (key ? statuses.find((s) => s.key === key || s.id === key) : undefined) ??
    (rawName ? statuses.find((s) => s.name === rawName || s.key === rawName.toLowerCase()) : undefined);
  if (matched) {
    return localizedStatusName(matched, matched.key ?? key ?? rawName);
  }
  const normalizedKey = RAW_ENGLISH_STATUS_MAP[(key || rawName).toLowerCase()];
  if (normalizedKey) {
    return localizedStatusName(undefined, normalizedKey);
  }
  return rawName || key || tr("team.detail.activity.empty");
}

function formatPriorityDisplay(raw: string | undefined | null): string {
  const norm = (raw ?? "none").toLowerCase();
  if (norm === "urgent" || norm === "high" || norm === "medium" || norm === "low" || norm === "none") {
    return tr(`team.inbox.priority.${norm}`);
  }
  return raw || tr("team.inbox.priority.none");
}

function isRawInternalId(val: string | undefined | null): boolean {
  if (!val) return false;
  return /^(user|emp|usr|member|squad)_[0-9a-f]{12,}$/i.test(val.trim());
}

/** Resolves actor name & avatar, preferring live space catalog and current-user identity over raw IDs. */
export function resolveActorWithMe(opts: {
  spaceId: string | undefined | null;
  actorType?: string | null;
  actorId?: string | null;
  fallbackName?: string | null;
  currentUserId?: string | null;
  currentDisplayName?: string | null;
}): { name: string; kind: "member" | "employee" | "squad" | "system"; avatar: string | null } {
  const kind: "member" | "employee" | "squad" | "system" =
    opts.actorType === "employee"
      ? "employee"
      : opts.actorType === "squad"
        ? "squad"
        : opts.actorType === "system"
          ? "system"
          : "member";
  if (kind === "system") {
    return { name: tr("team.detail.activity.system"), kind, avatar: null };
  }
  const actorId = opts.actorId ?? undefined;
  const avatar = resolveActorAvatar(opts.spaceId, kind, actorId);
  const cleanFallback =
    opts.fallbackName && opts.fallbackName.trim() && opts.fallbackName !== "Unassigned" && !isRawInternalId(opts.fallbackName)
      ? opts.fallbackName.trim()
      : null;

  // Check catalog directly first so even if fallbackSnapshot was a raw ID we get the real name.
  if (actorId) {
    const cat = getSpaceCatalog(opts.spaceId);
    if (kind === "employee") {
      const emp = employeeById(opts.spaceId, actorId);
      if (emp) return { name: emp.display_name || emp.name, kind, avatar: emp.avatar_url ?? avatar };
    } else if (kind === "squad") {
      const sq = cat.squads[actorId];
      if (sq) return { name: sq.name, kind, avatar: null };
    } else {
      const mem = cat.members[actorId];
      if (mem) return { name: mem.display_name || mem.name, kind, avatar: mem.avatar_url ?? avatar };
    }
    if (kind === "member" && opts.currentUserId && actorId === opts.currentUserId && opts.currentDisplayName) {
      return { name: opts.currentDisplayName, kind, avatar };
    }
  }
  if (cleanFallback) {
    return { name: cleanFallback, kind, avatar };
  }
  const resolved = resolveActorName(opts.spaceId, kind, actorId, cleanFallback);
  if (resolved && !isRawInternalId(resolved)) {
    return { name: resolved, kind, avatar };
  }
  return { name: tr("team.detail.activity.someone"), kind, avatar };
}

export interface FormattedActivityLine {
  id: string;
  actorName: string;
  actorKind: "member" | "employee" | "squad" | "system";
  actorAvatar: string | null;
  actionText: string;
  createdAt: string;
  action?: string;
  /** What it was changed to: a status or a priority. */
  to?: string;
  /** How many changes in a row it stands for. */
  count?: number;
}

/** The same person changing the same thing again within this time makes one line of it (upstream `Timeline.tsx` `COALESCE_MS`). */
const COALESCE_MS = 5 * 60 * 1000;
const COALESCED = new Set(["status_changed", "priority_changed", "assignee_changed", "title_changed", "description_updated", "start_date_changed", "due_date_changed", "project_changed", "parent_changed", "labels_changed"]);

/** From where the first of them began to where the last one ended. */
export function coalesceActivities(entries: readonly IssueTimelineEntry[]): Array<{ entry: IssueTimelineEntry; count: number }> {
  const rows: Array<{ entry: IssueTimelineEntry; count: number }> = [];
  const lastOf = new Map<string, { entry: IssueTimelineEntry; count: number }>();
  for (const entry of entries) {
    const key = `${entry.action}|${entry.actor_type}|${entry.actor_id}`;
    const last = COALESCED.has(entry.action ?? "") ? lastOf.get(key) : undefined;
    if (last && Math.abs(Date.parse(entry.created_at) - Date.parse(last.entry.created_at)) <= COALESCE_MS) {
      const began = Object.fromEntries(["from", "from_id", "from_type"].flatMap((name) => (name in (last.entry.details ?? {}) ? [[name, last.entry.details![name]]] : [])));
      last.entry = { ...entry, details: { ...entry.details, ...began } };
      last.count += 1;
      continue;
    }
    const row = { entry, count: 1 };
    rows.push(row);
    lastOf.set(key, row);
  }
  return rows;
}

/** Ports Electron `Timeline.tsx` `useActivitySentence` into localized `{ actorName, actionText }`. */
export function formatIssueActivity(opts: {
  spaceId: string | undefined | null;
  entry: IssueTimelineEntry;
  statuses: readonly TeamStatusEntry[];
  projects?: readonly TeamProjectEntry[];
  labels?: readonly TeamLabelEntry[];
  currentUserId?: string | null;
  currentDisplayName?: string | null;
}): FormattedActivityLine {
  const { spaceId, entry, statuses, projects = [], labels = [], currentUserId, currentDisplayName } = opts;
  const actor = resolveActorWithMe({
    spaceId,
    actorType: entry.actor_type,
    actorId: entry.actor_id,
    fallbackName: entry.content,
    currentUserId,
    currentDisplayName,
  });
  const d = (entry.details ?? {}) as Record<string, unknown>;
  const str = (k: string): string => (typeof d[k] === "string" ? String(d[k]) : "");
  const val = (v: string): string => v || tr("team.detail.activity.empty");
  const statusOf = (k: string): string => resolveIssueStatusLabel(k, k, statuses);
  const nameOf = (typeVal: string, idVal: string, fallback?: string): string =>
    resolveActorWithMe({
      spaceId,
      actorType: typeVal || "member",
      actorId: idVal || undefined,
      fallbackName: fallback,
      currentUserId,
      currentDisplayName,
    }).name;

  let actionText: string;
  switch (entry.action) {
    case "created":
      actionText = tr("team.detail.activity.created");
      break;
    case "status_changed":
      actionText = trVars("team.detail.activity.status", {
        from: statusOf(str("from")),
        to: statusOf(str("to")),
      });
      break;
    case "workflow_handoff": {
      const toId = str("to_id");
      const st = statusOf(str("status"));
      actionText = toId
        ? trVars("team.detail.activity.workflowHandoff", {
            status: st,
            to: nameOf(str("to_type"), toId),
          })
        : trVars("team.detail.activity.workflowStatus", { status: st });
      break;
    }
    case "priority_changed":
      actionText = trVars("team.detail.activity.priority", {
        from: formatPriorityDisplay(str("from")),
        to: formatPriorityDisplay(str("to")),
      });
      break;
    case "assignee_changed": {
      const toId = str("to_id");
      actionText = toId
        ? trVars("team.detail.activity.assignee", {
            to: nameOf(str("to_type"), toId, str("to_name")),
          })
        : tr("team.detail.activity.unassigned");
      break;
    }
    case "title_changed":
      actionText = trVars("team.detail.activity.title", { to: val(str("to")) });
      break;
    case "description_updated":
      actionText = tr("team.detail.activity.description");
      break;
    case "start_date_changed":
      actionText = trVars("team.detail.activity.startDate", { to: val(str("to")) });
      break;
    case "due_date_changed":
      actionText = trVars("team.detail.activity.dueDate", { to: val(str("to")) });
      break;
    case "project_changed": {
      const pid = str("to");
      const proj = pid ? projects.find((p) => p.id === pid)?.name : "";
      actionText = trVars("team.detail.activity.project", { to: proj || val(pid ? "…" : "") });
      break;
    }
    case "parent_changed":
      actionText = str("to") ? tr("team.detail.activity.parent") : tr("team.detail.activity.parentRemoved");
      break;
    case "archived":
      actionText = tr("team.detail.activity.archived");
      break;
    case "unarchived":
      actionText = tr("team.detail.activity.unarchived");
      break;
    case "run_cancelled":
      actionText = trVars("team.detail.activity.runCancelled", {
        employee: nameOf("employee", str("employee_id")),
      });
      break;
    case "pr_auto_completed":
      actionText = trVars("team.detail.activity.prAutoCompleted", {
        prs: str("pull_requests") || "MR",
        to: statusOf(str("to")),
      });
      break;
    case "wakeup_created":
      actionText = tr("team.detail.activity.wakeupCreated");
      break;
    case "wakeup_triggered":
      actionText = tr("team.detail.activity.wakeupTriggered");
      break;
    case "blocked_on": {
      const issuesArr = Array.isArray(d.issues) ? (d.issues as Array<{ identifier?: string }>) : [];
      const identifiers = issuesArr.map((i) => i.identifier).filter(Boolean).join(", ") || str("identifier");
      actionText = identifiers
        ? trVars("team.detail.activity.blockedOnIssue", { identifier: identifiers })
        : trVars("team.detail.activity.blockedOn", {
            name: nameOf(str("owner_type"), str("owner_id"), str("owner_name")),
            ask: val(str("ask")),
          });
      break;
    }
    case "duplicate_marked":
      actionText = trVars("team.detail.activity.duplicateMarked", {
        identifier: val(str("original_identifier")),
      });
      break;
    case "duplicate_unmarked":
      actionText = tr("team.detail.activity.duplicateUnmarked");
      break;
    case "labels_changed": {
      const from = Array.isArray(d.from) ? (d.from as string[]) : [];
      const to = Array.isArray(d.to) ? (d.to as string[]) : [];
      const recorded = (d.names && typeof d.names === "object" ? (d.names as Record<string, string>) : {});
      const labelNames = (ids: string[]) =>
        ids.map((id) => labels.find((l) => l.id === id)?.name ?? recorded[id] ?? "…").join("、");
      const added = to.filter((id) => !from.includes(id));
      const removed = from.filter((id) => !to.includes(id));
      if (added.length && removed.length) {
        actionText = trVars("team.detail.activity.labelsChanged", {
          added: labelNames(added),
          removed: labelNames(removed),
        });
      } else if (added.length) {
        actionText = trVars("team.detail.activity.labelsAdded", { names: labelNames(added) });
      } else {
        actionText = trVars("team.detail.activity.labelsRemoved", { names: labelNames(removed) });
      }
      break;
    }
    default:
      actionText = entry.action ? entry.action.replace(/_/g, " ") : tr("team.detail.activity.created");
      break;
  }

  return {
    id: entry.id,
    actorName: actor.name,
    actorKind: actor.kind,
    actorAvatar: actor.avatar,
    actionText,
    createdAt: entry.created_at,
    action: entry.action,
    to: str("to") || str("status"),
  };
}

/** "Waiting on X: do Y" / "Waiting on ABC-12" (upstream `issues/unblock.ts` `unblockText`). */
export function unblockText(unblock: TeamIssueDetail["unblock"]): string {
  if (!unblock) return "";
  if (unblock.issues?.length) {
    return trVars("team.detail.blockedOnIssue", { identifier: unblock.issues.map((i) => i.identifier).join(", ") });
  }
  if (!unblock.owner_id && !unblock.owner_name) return unblock.ask ?? "";
  return trVars("team.detail.blockedOnOwner", {
    name: unblock.owner_name || tr("team.detail.activity.someone"),
    ask: unblock.ask ?? "",
  });
}

/** One project activity line. Real rows carry `action` + actor ids; rows without them keep their own summary. */
export function describeProjectActivity(
  activity: TeamProjectActivity,
  ctx: Omit<Parameters<typeof formatIssueActivity>[0], "entry">,
): string {
  if (!activity.action) return `${activity.actor_name} ${activity.summary}`;
  const line = formatIssueActivity({
    ...ctx,
    entry: {
      id: activity.id,
      type: "activity",
      action: activity.action,
      actor_type: activity.actor_type ?? "member",
      actor_id: activity.actor_id ?? "",
      details: activity.details ?? {},
      created_at: activity.created_at,
    },
  });
  const title = activity.issue?.title ? ` · ${activity.issue.title}` : "";
  return `${line.actorName} ${line.actionText}${title}`;
}

/**
 * Mirrors Electron `remark-breaks` for issue comments: turns single `\n` between non-blank lines
 * outside fenced code blocks and GFM tables into CommonMark hard breaks (`  \n`).
 */
export function preserveCommentLineBreaks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
      } else if (ch === fenceChar && len >= fenceLen) {
        inFence = false;
      }
      out.push(line);
      continue;
    }
    if (inFence || i === lines.length - 1) {
      out.push(line);
      continue;
    }
    const next = lines[i + 1];
    const isBlank = !line.trim() || !next.trim();
    const isTable = /^\s*\|/.test(line) || /^\s*\|/.test(next);
    const isHeading = /^\s*#{1,6}\s/.test(line) || /^\s*#{1,6}\s/.test(next);
    const isHr = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line);
    const alreadyBreak = /  $|\\$/.test(line);
    if (!isBlank && !isTable && !isHeading && !isHr && !alreadyBreak) {
      out.push(`${line}  `);
    } else {
      out.push(line);
    }
  }
  return out.join("\n");
}

export const SNOOZE_PRESETS = [
  { key: "oneHour", hours: 1, days: 0 },
  { key: "threeHours", hours: 3, days: 0 },
  { key: "oneDay", hours: 0, days: 1 },
  { key: "threeDays", hours: 0, days: 3 },
  { key: "oneWeek", hours: 0, days: 7 },
] as const;

/** Exact port of Electron `InboxSnooze.tsx:26-35`. */
export function presetSnoozeTime(now: Date, hours: number, days: number): string {
  const time = new Date(now);
  if (hours) return new Date(time.getTime() + hours * 60 * 60 * 1000).toISOString();
  const hour = time.getHours();
  time.setDate(time.getDate() + days);
  if (hour >= 22 || hour < 6) {
    time.setHours(9, 0, 0, 0);
  }
  return time.toISOString();
}

export function formatSnoozePresetTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  try {
    return d.toLocaleString(currentLocale(), { weekday: "short", hour: "numeric", minute: "2-digit" });
  } catch {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

export function localIsoDateFromNow(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** "12月22日 14:42"; a text that is no date as it is. */
export function formatShortDateTime(iso: string | undefined): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (isChinese()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  }
  const mon = d.toLocaleString("en-US", { month: "short" });
  return `${mon} ${d.getDate()} ${hh}:${mm}`;
}
