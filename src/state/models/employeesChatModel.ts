/**
 * Pure models & account-isolated persistence for M6 Batch 4:
 *   - `M6:team/EmployeesPage` (`features/team/pages/EmployeesPage.tsx`, `employees/activity.ts`, `employees/types.ts`)
 *   - `M6:team/EmployeeDetailPage` (`features/team/pages/EmployeeDetailPage.tsx`, `employees/EmployeeTabs.tsx`)
 *   - `M6:team/ChatPage` & `M6:team/ChatWindow` (`features/team/pages/ChatPage.tsx`, `chat/ChatThreadList.tsx`, `chat/ChatWindow.tsx`, `chat/model.ts`, `chat/useChatData.ts`)
 *
 * AWB Hide List / ADR-0039 red lines strictly enforced:
 *   - Employee Detail `capabilities` sub-views NEVER include `integrations` (IM channels/bots).
 */
import { Storage, signal } from "nsh";
import { isAuthEpochCurrent } from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import { scopedStorageKey } from "../persistence";
import { pad2 } from "../../utils/values";
import type {
  AgentEngine,
  TeamChatSession,
  TeamEmployeeDetail,
} from "../../transport/types";
import {
  TEAM_MENTION_RE,
  TEAM_SLASH_SKILL_RE,
  mentionMarkdown,
} from "./issueDetailModel";
import { matchesText } from "../../utils/pinyin";

// ---------------------------------------------------------------------------
// 1. Upstream Constants
// ---------------------------------------------------------------------------

/** Upstream `employees/types.ts:10-15` (matches `awb_cp/team/employees.py`). */
export const EMP_MAX_STARTERS = 3;
export const EMP_MIN_CONCURRENT = 1;
export const EMP_MAX_CONCURRENT = 50;
export const EMP_NAME_MAX = 128;
export const EMP_DESC_MAX = 255;

export const EMP_ROW_HEIGHT = 56;
export const EMP_COLUMN_KEYS = [
  "workload",
  "owner",
  "engine",
  "access",
  "lastActive",
  "runs",
  "activity",
  "created",
] as const;
export type EmployeeColumnKey = (typeof EMP_COLUMN_KEYS)[number];

export type EmployeeListScope = "mine" | "all" | "archived";
export type EmployeeSortField = "lastActive" | "name" | "runs" | "created";
export type EmployeeSortDirection = "asc" | "desc";

/** Upstream `employees/activity.ts:120-122`. */
export const EMP_SORT_FIELDS: readonly EmployeeSortField[] = [
  "lastActive",
  "name",
  "runs",
  "created",
];
export const EMP_SORT_DEFAULT: Record<EmployeeSortField, EmployeeSortDirection> = {
  lastActive: "desc",
  name: "asc",
  runs: "desc",
  created: "desc",
};

export interface EmployeeListFilters {
  engine: AgentEngine | "";
  access: "private" | "members" | "space" | "";
  owners: string[];
  models: string[];
}

export const EMP_EMPTY_FILTERS: EmployeeListFilters = {
  engine: "",
  access: "",
  owners: [],
  models: [],
};

export interface EmployeeListViewPrefs {
  sortField: EmployeeSortField;
  sortDirection: EmployeeSortDirection;
  hidden: EmployeeColumnKey[];
}

/** Upstream `employees/activity.ts:142`: `created` column hidden by default. */
export const DEFAULT_EMP_LIST_VIEW: EmployeeListViewPrefs = {
  sortField: "lastActive",
  sortDirection: "desc",
  hidden: ["created"],
};

/** Upstream `chat/model.ts:75,273` & `ChatPage.tsx:5`. */
export const MAX_PINNED_EMPLOYEES = 5;
export const FALLBACK_STARTERS = ["capabilities", "firstTask", "recommend"] as const;
export const CHAT_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// 2. Employee Pure Helpers (`employees/types.ts`, `employees/activity.ts`)
// ---------------------------------------------------------------------------

/** Upstream `employees/types.ts:18`: integer in [1, 50]. */
export function concurrencyValid(n: number): boolean {
  return Number.isInteger(n) && n >= EMP_MIN_CONCURRENT && n <= EMP_MAX_CONCURRENT;
}

/** Upstream `employees/types.ts:21-22`. */
export function identityTooLong(v: { name: string; description: string }): boolean {
  return v.name.length > EMP_NAME_MAX || v.description.length > EMP_DESC_MAX;
}

export function engineDisplayLabel(engine: AgentEngine): string {
  return engine === "codex" ? "Codex" : "Claude Code";
}

export type EmployeeWorkloadState = "working" | "queued" | "idle";

const RUNNING_RUN_STATUSES = new Set(["dispatched", "running", "waiting_local_directory"]);
const QUEUED_RUN_STATUSES = new Set(["queued", "deferred"]);

/** Upstream `employees/types.ts:105-114`. */
export function workloadOf(
  runs: ReadonlyArray<{ employee_id?: string; status: string }>,
  employeeId: string,
): { state: EmployeeWorkloadState; running: number; queued: number } {
  let running = 0;
  let queued = 0;
  for (const run of runs) {
    if (run.employee_id !== employeeId) continue;
    if (RUNNING_RUN_STATUSES.has(run.status)) running += 1;
    else if (QUEUED_RUN_STATUSES.has(run.status)) queued += 1;
  }
  return {
    state: running ? "working" : queued ? "queued" : "idle",
    running,
    queued,
  };
}

export interface EmployeeDayBucket {
  total: number;
  failed: number;
  completed: number;
  cancelled: number;
}

export interface EmployeeActivityWindow {
  buckets: EmployeeDayBucket[];
}

/** Build 30-day per-employee daily buckets matching upstream `employees/activity.ts:40-60`. */
export function buildEmployeeActivityMap(
  rows: ReadonlyArray<{
    employee_id: string;
    date: string;
    run_count: number;
    failed_count: number;
    cancelled_count: number;
  }>,
  days = 30,
  today = new Date(),
): Map<string, EmployeeActivityWindow> {
  const keys: string[] = [];
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 86_400_000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    keys.push(`${y}-${m}-${day}`);
  }
  const index = new Map(keys.map((k, idx) => [k, idx]));
  const out = new Map<string, EmployeeActivityWindow>();
  for (const r of rows) {
    const slot = index.get(r.date);
    if (slot === undefined) continue;
    let a = out.get(r.employee_id);
    if (!a) {
      a = {
        buckets: Array.from({ length: days }, () => ({ total: 0, failed: 0, completed: 0, cancelled: 0 })),
      };
      out.set(r.employee_id, a);
    }
    const b = a.buckets[slot];
    const total = Math.max(0, Number(r.run_count) || 0);
    const failed = Math.max(0, Number(r.failed_count) || 0);
    const cancelled = Math.max(0, Number(r.cancelled_count) || 0);
    b.total += total;
    b.failed += failed;
    b.cancelled += cancelled;
    b.completed += Math.max(0, total - failed - cancelled);
  }
  return out;
}

/** Upstream `employees/activity.ts:85-88`: cancelled runs excluded; null when 0 outcomes. */
export function successRate(completed: number, failed: number): number | null {
  const outcomes = completed + failed;
  return outcomes > 0 ? Math.round((completed / outcomes) * 100) : null;
}

/** Upstream `employees/activity.ts:72-82`. */
export function windowSummary(
  activity: EmployeeActivityWindow | undefined,
  days: number,
): { runs: number; rate: number | null } {
  let runs = 0;
  let completed = 0;
  let failed = 0;
  for (const b of activity?.buckets.slice(-days) ?? []) {
    runs += b.total;
    completed += b.completed;
    failed += b.failed;
  }
  return { runs, rate: successRate(completed, failed) };
}

/** Upstream `employees/activity.ts:63-69`: days since latest run (0 = today), null if none in window. */
export function lastActiveDays(activity: EmployeeActivityWindow | undefined): number | null {
  if (!activity) return null;
  for (let i = activity.buckets.length - 1; i >= 0; i--) {
    if (activity.buckets[i].total > 0) return activity.buckets.length - 1 - i;
  }
  return null;
}

export function isEmployeeArchived(emp: Pick<TeamEmployeeDetail, "status" | "archived_at">): boolean {
  return Boolean(emp.archived_at) || emp.status === "archived";
}

/** Matches upstream `EmployeesPage.tsx:133`: `is_owner` boolean or explicit `owner_id === currentUserId`; never fail-open when absent. */
export function isEmployeeOwner(emp: TeamEmployeeDetail, currentUserId?: string | null): boolean {
  if (typeof emp.is_owner === "boolean") return emp.is_owner;
  if (currentUserId && emp.owner_id) return emp.owner_id === currentUserId;
  return false;
}

/** Upstream `EmployeesPage.tsx:127-137`. */
export function employeeScopeCounts(
  employees: ReadonlyArray<TeamEmployeeDetail>,
  currentUserId?: string | null,
): { mine: number; all: number; archived: number } {
  const counts = { mine: 0, all: 0, archived: 0 };
  for (const emp of employees) {
    if (isEmployeeArchived(emp)) {
      counts.archived += 1;
    } else {
      counts.all += 1;
      if (isEmployeeOwner(emp, currentUserId)) counts.mine += 1;
    }
  }
  return counts;
}

/** Upstream `employees/activity.ts:110-114` (substring or pinyin across name/display_name/description/owner_name/model). */
export function matchesEmployeeSearch(
  emp: Pick<TeamEmployeeDetail, "name" | "display_name" | "description" | "owner_name" | "role">,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [emp.display_name, emp.name, emp.description, emp.role, emp.owner_name].some(
    (field) => matchesText(field, q),
  );
}

export interface EmployeeListRow {
  employee: TeamEmployeeDetail;
  activity: EmployeeActivityWindow | undefined;
  runCount: number;
  lastActive: number | null;
}

export function filterEmployeeRows(
  employees: ReadonlyArray<TeamEmployeeDetail>,
  scope: EmployeeListScope,
  filters: EmployeeListFilters,
  search: string,
  currentUserId?: string | null,
): TeamEmployeeDetail[] {
  return employees.filter((e) => {
    const archived = isEmployeeArchived(e);
    if (scope === "archived") {
      if (!archived) return false;
    } else {
      if (archived) return false;
      if (scope === "mine" && !isEmployeeOwner(e, currentUserId)) return false;
    }
    if (filters.engine && e.engine !== filters.engine) return false;
    if (filters.access && (e.access ?? "space") !== filters.access) return false;
    if (filters.owners.length > 0 && (!e.owner_id || !filters.owners.includes(e.owner_id))) return false;
    if (filters.models.length > 0 && !filters.models.includes(e.model)) return false;
    return matchesEmployeeSearch(e, search);
  });
}

/** Upstream `employees/activity.ts:176-188`. */
export function sortEmployeeRows(
  rows: ReadonlyArray<EmployeeListRow>,
  field: EmployeeSortField,
  direction: EmployeeSortDirection,
): EmployeeListRow[] {
  const dir = direction === "asc" ? 1 : -1;
  const byName = (a: EmployeeListRow, b: EmployeeListRow) =>
    (a.employee.display_name || a.employee.name).localeCompare(b.employee.display_name || b.employee.name);
  return [...rows].sort((a, b) => {
    if (field === "name") return byName(a, b) * dir;
    if (field === "runs") return (a.runCount - b.runCount) * dir || byName(a, b);
    if (field === "created") {
      const at = Date.parse(a.employee.created_at ?? "") || 0;
      const bt = Date.parse(b.employee.created_at ?? "") || 0;
      return (at - bt) * dir || byName(a, b);
    }
    const av = a.lastActive ?? Number.POSITIVE_INFINITY;
    const bv = b.lastActive ?? Number.POSITIVE_INFINITY;
    const byDays = direction === "desc" ? av - bv : bv - av;
    return (Number.isNaN(byDays) ? 0 : byDays) || b.runCount - a.runCount || byName(a, b);
  });
}

// ---------------------------------------------------------------------------
// 3. Employee Detail Navigation (`EmployeeDetailPage.tsx:105-119`, NO `integrations`)
// ---------------------------------------------------------------------------

export type EmployeeDetailSection = "overview" | "work" | "capabilities" | "workspace" | "settings";
export type EmployeeDetailTab =
  | "overview"
  | "work"
  | "instructions"
  | "skills"
  | "mcp"
  | "tools"
  | "integrations"
  | "workspace"
  | "general"
  | "access"
  | "env"
  | "ssh"
  | "history";

/**
 * Upstream `EmployeeDetailPage.tsx:109-113`:
 * `integrations` (Team chat channels, ADR-0043) appears under `capabilities` iff Control Plane enables channels.
 */
export function employeeSectionViews(
  section: EmployeeDetailSection,
  canManage: boolean,
  channelsEnabled = false,
): EmployeeDetailTab[] {
  if (section === "capabilities") {
    return channelsEnabled
      ? ["instructions", "skills", "mcp", "tools", "integrations"]
      : ["instructions", "skills", "mcp", "tools"];
  }
  if (section === "settings") {
    return canManage ? ["general", "access", "env", "ssh", "history"] : ["general", "access", "history"];
  }
  return [section];
}

export function employeeSectionOf(tab: EmployeeDetailTab): EmployeeDetailSection {
  if (
    tab === "instructions" ||
    tab === "skills" ||
    tab === "mcp" ||
    tab === "tools" ||
    tab === "integrations"
  ) {
    return "capabilities";
  }
  if (tab === "general" || tab === "access" || tab === "env" || tab === "ssh" || tab === "history") {
    return "settings";
  }
  return tab;
}

export function employeeVisibleSections(canManage: boolean): EmployeeDetailSection[] {
  return canManage
    ? ["overview", "work", "capabilities", "workspace", "settings"]
    : ["overview", "work", "capabilities", "settings"];
}

// ---------------------------------------------------------------------------
// 4. Team Chat Pure Helpers (`chat/model.ts`, `chat/useChatData.ts`, `ChatPage.tsx`)
// ---------------------------------------------------------------------------

/** Upstream `chat/useChatData.ts:17`: non-archived employees user can invoke. */
export function usableChatEmployees(employees: ReadonlyArray<TeamEmployeeDetail>): TeamEmployeeDetail[] {
  return employees.filter((e) => !isEmployeeArchived(e) && e.can_invoke !== false);
}

/** Upstream `chat/useChatData.ts:42-51`: last used -> built-in Beatrice -> first usable. */
export function defaultChatEmployee(
  spaceId: string,
  employees: ReadonlyArray<TeamEmployeeDetail>,
  rememberedOverride?: string | null,
): string | null {
  const usable = usableChatEmployees(employees);
  const remembered = rememberedOverride !== undefined ? rememberedOverride : getLastChatEmployee(spaceId);
  return (
    usable.find((e) => e.id === remembered)?.id ??
    usable.find((e) => e.system_key === "beatrice")?.id ??
    usable[0]?.id ??
    null
  );
}

/** Upstream `chat/model.ts:187-195`: Pinned by pinned_at desc, Recent & Archived by updated_at desc. */
export function groupTeamChats(chats: ReadonlyArray<TeamChatSession>): {
  pinned: TeamChatSession[];
  recent: TeamChatSession[];
  archived: TeamChatSession[];
} {
  const isArchived = (c: TeamChatSession) => c.status === "archived" || Boolean(c.archived);
  const byRecent = (a: TeamChatSession, b: TeamChatSession) =>
    (b.updated_at ?? "").localeCompare(a.updated_at ?? "");
  const active = chats.filter((c) => !isArchived(c));
  return {
    pinned: active
      .filter((c) => Boolean(c.pinned))
      .sort((a, b) => (b.pinned_at ?? b.updated_at ?? "").localeCompare(a.pinned_at ?? a.updated_at ?? "")),
    recent: active.filter((c) => !c.pinned).sort(byRecent),
    archived: chats.filter(isArchived).sort(byRecent),
  };
}

/** Upstream `ChatPage.tsx:68-75`: next non-archived neighbor after archiving the active chat. */
export function nextChatAfterArchive(
  chats: ReadonlyArray<TeamChatSession>,
  archivedChatId: string,
): TeamChatSession | null {
  const groups = groupTeamChats(
    chats.map((c) => (c.id === archivedChatId ? { ...c, archived: false, status: "active" } : c)),
  );
  const list = [...groups.pinned, ...groups.recent];
  const idx = list.findIndex((c) => c.id === archivedChatId);
  if (idx < 0) return list[0] ?? null;
  return list[idx + 1] ?? list[idx - 1] ?? null;
}

/** Upstream `chat/useChatData.ts:54-62`: active run per chat wins over queued/deferred. */
export function headChatRuns(
  list: ReadonlyArray<{ run_id: string; status: string; chat_id: string }>,
): Map<string, string> {
  const out = new Map<string, { runId: string; active: boolean }>();
  for (const r of list) {
    const active = r.status !== "queued" && r.status !== "deferred";
    const cur = out.get(r.chat_id);
    if (!cur || (active && !cur.active)) {
      out.set(r.chat_id, { runId: r.run_id, active });
    }
  }
  return new Map([...out].map(([chatId, v]) => [chatId, v.runId]));
}

/** Upstream `chat/model.ts:260-271`. */
export type ChatRunStage = "retrying" | "queued" | "waiting" | "starting" | "agent";

export function pickChatStage(
  status: string | null | undefined,
  agentStatus: string | null,
): ChatRunStage {
  if (status === "deferred") return "retrying";
  if (status === "waiting_local_directory") return "waiting";
  if (status === "queued") return "queued";
  return agentStatus ? "agent" : "starting";
}

/** Upstream `chat/model.ts:226-236`. */
export function toChatPreview(content: string): string {
  return content
    .replace(new RegExp(TEAM_MENTION_RE.source, "g"), "$1")
    .replace(new RegExp(TEAM_SLASH_SKILL_RE.source, "g"), "/$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*`>~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ChatIssueRef {
  id: string;
  identifier: string;
  title: string;
}

/** Upstream `chat/model.ts:207-209`. */
export function withChatIssueRef(ref: ChatIssueRef, text: string): string {
  return `${mentionMarkdown("issue", ref.id, `${ref.identifier} ${ref.title}`)}\n\n${text}`;
}

const LEADING_ISSUE_REF_RE = /^\[([^\]]+)\]\(mention:\/\/issue\/([0-9A-Za-z_-]+)\)\s*/;

/** Upstream `chat/model.ts:214-217`. */
export function splitChatIssueRef(content: string): {
  ref: { id: string; label: string } | null;
  text: string;
} {
  const m = LEADING_ISSUE_REF_RE.exec(content);
  return m
    ? { ref: { id: m[2], label: m[1] }, text: content.slice(m[0].length) }
    : { ref: null, text: content };
}

/** Upstream `chat/model.ts:239-245` with deterministic 24-hour formatting (no QuickJS English AM/PM fallback). */
export function formatChatListTime(iso: string, _locale: string, now = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (d.toDateString() === now.toDateString()) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** Upstream `chat/model.ts:247-257`: deterministic localized 24h timestamp for replies, comments, and runs (never raw ISO or AM/PM in zh-CN). */
export function formatTeamReplyTime(value: string | null | undefined, _locale = "zh-CN", now = new Date()): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) {
    return hhmm;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()} ${hhmm}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${hhmm}`;
}

export type ChatBlockedReason = "archived" | "employeeArchived" | "noAccess" | "noEmployee" | null;

/** Upstream `ChatWindow.tsx:380-394`. */
export function chatBlockedReason(
  chat: TeamChatSession | null,
  employee: TeamEmployeeDetail | undefined,
): ChatBlockedReason {
  if (chat) {
    if (chat.status === "archived" || chat.archived) return "archived";
    if (chat.employee_archived || (employee && isEmployeeArchived(employee))) return "employeeArchived";
    if (chat.can_invoke === false || employee?.can_invoke === false) return "noAccess";
    return null;
  }
  if (!employee) return "noEmployee";
  if (isEmployeeArchived(employee)) return "employeeArchived";
  if (employee.can_invoke === false) return "noAccess";
  return null;
}

// ---------------------------------------------------------------------------
// 5. Account-Scoped Persistence (Generation-Guarded)
// ---------------------------------------------------------------------------

const EMP_VIEW_STORAGE_SUFFIX = "team.employees.views";
const CHAT_LAST_EMP_STORAGE_SUFFIX = "team.chat.lastEmployee";
const CHAT_DRAFTS_STORAGE_SUFFIX = "team.chat.drafts";

export interface TeamChatDraftEntry {
  content: string;
  updatedAt: number;
  pendingRequestId?: string;
  pendingSignature?: string;
}

export const employeeListViewBySpace = signal<Record<string, EmployeeListViewPrefs>>({});
export const lastChatEmployeeBySpace = signal<Record<string, string>>({});
export const teamChatDrafts = signal<Record<string, TeamChatDraftEntry>>({});

let batch4PrefGen = 0;
const draftEditVersionByKey = new Map<string, number>();
const pendingRetryBySignature = new Map<string, string>();
let draftPersistTail: Promise<void> = Promise.resolve();

export interface TeamChatDraftOwnership {
  authEpoch: number;
  spaceId: string;
  chatId: string | null;
  draftKey: string;
  ownedVersion: number;
  windowId: "page" | "dock" | "floating";
}

export function getTeamChatDraftVersion(draftKey: string): number {
  return draftEditVersionByKey.get(draftKey) ?? 0;
}

export function bumpTeamChatDraftVersion(draftKey: string): number {
  const next = (draftEditVersionByKey.get(draftKey) ?? 0) + 1;
  draftEditVersionByKey.set(draftKey, next);
  return next;
}

export function isTeamChatDraftStillOwned(token: TeamChatDraftOwnership): boolean {
  if (!isAuthEpochCurrent(token.authEpoch)) return false;
  return getTeamChatDraftVersion(token.draftKey) === token.ownedVersion;
}

/** Awaits all queued serialized Storage writes for Team chat drafts (used by persistence tests & clean shutdown). */
export function flushTeamChatDraftPersistence(): Promise<void> {
  return draftPersistTail;
}

function retryMapKey(draftKey: string, signature: string): string {
  return `${draftKey}::${signature}`;
}

function enqueueDraftPersist(explicitOwner?: string, expectedAuthEpoch?: number): Promise<void> {
  const writeGen = batch4PrefGen;
  const storageKey = keyFor(CHAT_DRAFTS_STORAGE_SUFFIX, explicitOwner);
  const task = draftPersistTail.then(async () => {
    if (writeGen !== batch4PrefGen) return;
    if (expectedAuthEpoch !== undefined && !isAuthEpochCurrent(expectedAuthEpoch)) return;
    const payload = JSON.stringify(teamChatDrafts());
    try {
      await Storage.setItem(storageKey, payload);
    } catch (err) {
      reportSilentError("team.chat.drafts.save", err);
    }
  });
  draftPersistTail = task.catch(() => {
    // Keep serial draft-persistence queue unblocked; caller observes `task`.
  });
  return task;
}

function keyFor(suffix: string, explicitOwner?: string): string {
  return scopedStorageKey(suffix, explicitOwner) ?? `beatrice.${suffix}`;
}

export function getEmployeeListView(spaceId: string): EmployeeListViewPrefs {
  const saved = employeeListViewBySpace()[spaceId];
  if (!saved) return DEFAULT_EMP_LIST_VIEW;
  return {
    sortField: EMP_SORT_FIELDS.includes(saved.sortField) ? saved.sortField : DEFAULT_EMP_LIST_VIEW.sortField,
    sortDirection: saved.sortDirection === "asc" ? "asc" : "desc",
    hidden: Array.isArray(saved.hidden)
      ? saved.hidden.filter((k): k is EmployeeColumnKey => (EMP_COLUMN_KEYS as readonly string[]).includes(k))
      : DEFAULT_EMP_LIST_VIEW.hidden,
  };
}

export async function saveEmployeeListView(
  spaceId: string,
  view: EmployeeListViewPrefs,
  explicitOwner?: string,
): Promise<void> {
  if (!spaceId) return;
  const next = { ...employeeListViewBySpace(), [spaceId]: view };
  employeeListViewBySpace.set(next);
  try {
    await Storage.setItem(keyFor(EMP_VIEW_STORAGE_SUFFIX, explicitOwner), JSON.stringify(next));
  } catch (err) {
    reportSilentError("team.employees.view.save", err);
  }
}

export function getLastChatEmployee(spaceId: string): string | null {
  if (!spaceId) return null;
  return lastChatEmployeeBySpace()[spaceId] ?? null;
}

export async function rememberChatEmployee(
  spaceId: string,
  employeeId: string,
  explicitOwner?: string,
): Promise<void> {
  if (!spaceId || !employeeId) return;
  const next = { ...lastChatEmployeeBySpace(), [spaceId]: employeeId };
  lastChatEmployeeBySpace.set(next);
  try {
    await Storage.setItem(keyFor(CHAT_LAST_EMP_STORAGE_SUFFIX, explicitOwner), JSON.stringify(next));
  } catch (err) {
    reportSilentError("team.chat.lastEmployee.save", err);
  }
}

export function teamChatDraftKey(spaceId: string, chatId: string | null): string {
  return `${spaceId}:${chatId || "new"}`;
}

export function getTeamChatDraft(draftKey: string): TeamChatDraftEntry | null {
  const entry = teamChatDrafts()[draftKey];
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > CHAT_DRAFT_TTL_MS) return null;
  return entry;
}

export async function saveTeamChatDraft(
  draftKey: string,
  content: string,
  explicitOwner?: string,
  opts?: {
    expectedVersion?: number;
    expectedAuthEpoch?: number;
    attachPending?: { requestId: string; signature: string };
  },
): Promise<void> {
  if (opts?.expectedAuthEpoch !== undefined && !isAuthEpochCurrent(opts.expectedAuthEpoch)) return;
  if (opts?.expectedVersion !== undefined && getTeamChatDraftVersion(draftKey) !== opts.expectedVersion) return;

  const cur = { ...teamChatDrafts() };
  const prev = cur[draftKey];
  if (!content.trim()) {
    delete cur[draftKey];
  } else {
    cur[draftKey] = {
      content,
      updatedAt: Date.now(),
      ...(opts?.attachPending
        ? {
            pendingRequestId: opts.attachPending.requestId,
            pendingSignature: opts.attachPending.signature,
          }
        : prev?.pendingRequestId && prev.pendingSignature && prev.content.trim() === content.trim()
          ? {
              pendingRequestId: prev.pendingRequestId,
              pendingSignature: prev.pendingSignature,
            }
          : {}),
    };
  }
  teamChatDrafts.set(cur);
  await enqueueDraftPersist(explicitOwner, opts?.expectedAuthEpoch);
}

export async function getOrCreateChatRequestId(
  draftKey: string,
  signature: string,
  explicitOwner?: string,
  opts?: {
    expectedVersion?: number;
    expectedAuthEpoch?: number;
    skipDraftMirror?: boolean;
  },
): Promise<string> {
  const rKey = retryMapKey(draftKey, signature);
  const cached = pendingRetryBySignature.get(rKey);
  if (cached) return cached;

  const cur = { ...teamChatDrafts() };
  const prev = cur[draftKey];
  if (prev?.pendingRequestId && prev.pendingSignature === signature) {
    pendingRetryBySignature.set(rKey, prev.pendingRequestId);
    return prev.pendingRequestId;
  }

  const reqId = `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  pendingRetryBySignature.set(rKey, reqId);
  // Keep retry identity decoupled from empty/new drafts: only mirror onto an existing non-empty draft entry
  // that still matches the caller's pre-await ownership version and authEpoch.
  const canMirror =
    !opts?.skipDraftMirror &&
    Boolean(prev && prev.content.trim()) &&
    (opts?.expectedAuthEpoch === undefined || isAuthEpochCurrent(opts.expectedAuthEpoch)) &&
    (opts?.expectedVersion === undefined || getTeamChatDraftVersion(draftKey) === opts.expectedVersion);
  if (canMirror && prev) {
    cur[draftKey] = {
      content: prev.content,
      updatedAt: Date.now(),
      pendingRequestId: reqId,
      pendingSignature: signature,
    };
    teamChatDrafts.set(cur);
    await enqueueDraftPersist(explicitOwner, opts?.expectedAuthEpoch);
  }
  return reqId;
}

export function clearChatRequestId(draftKey: string, signature: string, explicitOwner?: string): void {
  pendingRetryBySignature.delete(retryMapKey(draftKey, signature));
  const cur = teamChatDrafts();
  const prev = cur[draftKey];
  if (prev && prev.pendingSignature === signature) {
    const next = { ...cur };
    next[draftKey] = {
      content: prev.content,
      updatedAt: prev.updatedAt,
    };
    teamChatDrafts.set(next);
    void enqueueDraftPersist(explicitOwner);
  }
}

export async function clearTeamChatDraft(
  draftKey: string,
  explicitOwner?: string,
  opts?: { expectedVersion?: number; expectedAuthEpoch?: number },
): Promise<void> {
  if (opts?.expectedAuthEpoch !== undefined && !isAuthEpochCurrent(opts.expectedAuthEpoch)) return;
  if (opts?.expectedVersion !== undefined && getTeamChatDraftVersion(draftKey) !== opts.expectedVersion) return;
  const cur = { ...teamChatDrafts() };
  if (!(draftKey in cur)) return;
  delete cur[draftKey];
  teamChatDrafts.set(cur);
  await enqueueDraftPersist(explicitOwner, opts?.expectedAuthEpoch);
}

export function resetEmployeesChatPrefs(): void {
  batch4PrefGen += 1;
  draftEditVersionByKey.clear();
  pendingRetryBySignature.clear();
  employeeListViewBySpace.set({});
  lastChatEmployeeBySpace.set({});
  teamChatDrafts.set({});
}

export async function loadEmployeesChatPrefs(explicitOwner?: string): Promise<void> {
  const gen = ++batch4PrefGen;
  const vKey = keyFor(EMP_VIEW_STORAGE_SUFFIX, explicitOwner);
  const eKey = keyFor(CHAT_LAST_EMP_STORAGE_SUFFIX, explicitOwner);
  const dKey = keyFor(CHAT_DRAFTS_STORAGE_SUFFIX, explicitOwner);
  try {
    const [rawViews, rawLastEmp, rawDrafts] = await Promise.all([
      Storage.getItem(vKey),
      Storage.getItem(eKey),
      Storage.getItem(dKey),
    ]);
    if (gen !== batch4PrefGen) return;
    if (rawViews) {
      const parsed = JSON.parse(rawViews) as Record<string, EmployeeListViewPrefs>;
      if (parsed && typeof parsed === "object") employeeListViewBySpace.set(parsed);
    } else {
      employeeListViewBySpace.set({});
    }
    if (rawLastEmp) {
      const parsed = JSON.parse(rawLastEmp) as Record<string, string>;
      if (parsed && typeof parsed === "object") lastChatEmployeeBySpace.set(parsed);
    } else {
      lastChatEmployeeBySpace.set({});
    }
    if (rawDrafts) {
      const parsed = JSON.parse(rawDrafts) as Record<string, TeamChatDraftEntry>;
      if (parsed && typeof parsed === "object") {
        const now = Date.now();
        const fresh: Record<string, TeamChatDraftEntry> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v.content === "string" && typeof v.updatedAt === "number" && now - v.updatedAt <= CHAT_DRAFT_TTL_MS) {
            fresh[k] = v;
          }
        }
        teamChatDrafts.set(fresh);
      }
    } else {
      teamChatDrafts.set({});
    }
  } catch (err) {
    reportSilentError("team.employeesChat.prefs.load", err);
  }
}
