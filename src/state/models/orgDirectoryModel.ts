/**
 * INPUT:  Team goals, projects, project files/resources, autopilots, squads, and skills domain items
 * OUTPUT: Pure filter/sort/group/validation models for Team org directory pages
 * POS:    Pure L4 org-directory model module (`src/state/models/`, re-exported by `orgPagesModel.ts`)
 */
import { resolveActorName } from "../../team/spaceCatalog";
import type {
  ProjectCloudFileEntry,
  ProjectFileVersionItem,
  TeamProjectResource,
} from "../../transport/teamP1Client";
import type {
  TeamAutopilotItem,
  TeamGoalItem,
  TeamProjectDetail,
  TeamSkillItem,
  TeamSquadDetail,
} from "../../transport/types";
import { matchesText } from "../../utils/pinyin";

// ---------------------------------------------------------------------------
// Generic List Filter Helpers
// ---------------------------------------------------------------------------

/** The chosen values of each property; none means all. */
export type ListFilters = Readonly<Record<string, readonly string[]>>;
/** What an entry has of each property one can filter by. */
export type ListProperties<T> = Readonly<Record<string, (entry: T) => string | readonly string[] | undefined>>;

const valuesOf = (value: string | readonly string[] | undefined): readonly string[] =>
  typeof value === "string" ? [value] : (value ?? []);

export function passesFilters<T>(entry: T, filters: ListFilters, properties: ListProperties<T>): boolean {
  return Object.entries(filters).every(
    ([key, chosen]) =>
      chosen.length === 0 ||
      !properties[key] ||
      valuesOf(properties[key](entry)).some((value) => chosen.includes(value)),
  );
}

/** How many of the entries have each value, in the order they come. */
export function countValues<T>(
  entries: readonly T[],
  property: (entry: T) => string | readonly string[] | undefined,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const value of valuesOf(property(entry))) {
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return counts;
}

export const toggleFilter = (filters: ListFilters, key: string, value: string): ListFilters => {
  const chosen = filters[key] ?? [];
  return {
    ...filters,
    [key]: chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value],
  };
};

// ---------------------------------------------------------------------------
// 1. Goals (`goals/model.ts`, `GoalsPage.tsx`)
// ---------------------------------------------------------------------------

export const GOAL_GROUP_ORDER = ["paused", "running", "achieved", "cancelled"] as const;
export type GoalGroupKey = (typeof GOAL_GROUP_ORDER)[number];

/** Upstream `goals/model.ts:322-323`: paused/waiting or running+halted => "paused" group first. */
export function isGoalHalted(goal: Pick<TeamGoalItem, "status" | "paused" | "situation">): boolean {
  if (goal.status === "paused" || goal.status === "waiting") return true;
  if (goal.status === "running" || goal.status === "active") {
    return Boolean(goal.paused) || Boolean(goal.situation);
  }
  return false;
}

export function goalGroupOf(goal: Pick<TeamGoalItem, "status" | "paused" | "situation">): GoalGroupKey {
  if (isGoalHalted(goal)) return "paused";
  if (goal.status === "achieved") return "achieved";
  if (goal.status === "cancelled") return "cancelled";
  return "running";
}

/** Upstream `goals/model.ts:327-337`: paused first -> running -> achieved -> cancelled; non-empty groups only; updated_at desc within group. */
export function groupGoals(goals: ReadonlyArray<TeamGoalItem>): Array<{ group: GoalGroupKey; goals: TeamGoalItem[] }> {
  const buckets: Record<GoalGroupKey, TeamGoalItem[]> = {
    paused: [],
    running: [],
    achieved: [],
    cancelled: [],
  };
  for (const g of goals) buckets[goalGroupOf(g)].push(g);
  return GOAL_GROUP_ORDER
    .map((group) => ({
      group,
      goals: buckets[group].sort(
        (a, b) => (Date.parse(b.updated_at ?? "") || 0) - (Date.parse(a.updated_at ?? "") || 0),
      ),
    }))
    .filter((entry) => entry.goals.length > 0);
}

/** Upstream `goals/model.ts:307-310`: calendar days until due date (0 = today, negative = overdue). */
export function goalDaysUntil(due: string, now = new Date()): number | null {
  const parts = due.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000,
  );
}

// ---------------------------------------------------------------------------
// 2. Projects (`ProjectsPage.tsx`, `projects/model.ts`)
// ---------------------------------------------------------------------------

export const PROJECT_STATUSES = ["planned", "in_progress", "paused", "completed", "cancelled"] as const;
export const PROJECT_PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;
export const PROJECT_SORTS = [
  "name",
  "priority",
  "status",
  "progress",
  "start_date",
  "due_date",
  "created_at",
  "last_activity_at",
] as const;
export const PROJECT_COLUMNS = [
  "priority",
  "progress",
  "lead",
  "issues",
  "start_date",
  "due_date",
  "created_at",
  "last_activity_at",
] as const;
export const PROJECT_GROUPS = ["none", "status", "priority", "lead"] as const;

export type ProjectSortField = (typeof PROJECT_SORTS)[number];
export type ProjectColumnKey = (typeof PROJECT_COLUMNS)[number];
export type ProjectGroupKey = (typeof PROJECT_GROUPS)[number];
export type ProjectViewMode = "table" | "board";

export const PROJECT_SORT_DEFAULT_DIR: Record<ProjectSortField, "asc" | "desc"> = {
  name: "asc",
  priority: "desc",
  status: "asc",
  progress: "desc",
  created_at: "desc",
  start_date: "asc",
  due_date: "asc",
  last_activity_at: "desc",
};

export interface ProjectListViewPrefs {
  sort: ProjectSortField;
  dir: "asc" | "desc";
  hidden: ProjectColumnKey[];
  mode: ProjectViewMode;
  group: ProjectGroupKey;
  filters: ListFilters;
}

/** Upstream `ProjectsPage.tsx:116-117`. */
export const DEFAULT_PROJECT_LIST_VIEW: ProjectListViewPrefs = {
  sort: "created_at",
  dir: "desc",
  hidden: ["start_date", "due_date", "last_activity_at"],
  mode: "table",
  group: "none",
  filters: {},
};

const PROJECT_PRIORITY_ORDER: Record<string, number> = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 };
const PROJECT_STATUS_ORDER: Record<string, number> = {
  planned: 0,
  in_progress: 1,
  active: 1,
  paused: 2,
  completed: 3,
  cancelled: 4,
};

export function normalizeProjectStatus(status: string): string {
  return status === "active" ? "in_progress" : status;
}

export function projectProgressRatio(p: TeamProjectDetail): number {
  const total = Math.max(0, (p.issue_count ?? p.open_issues) - (p.cancelled_count ?? 0));
  if (total <= 0) return -1;
  return (p.done_count ?? 0) / total;
}

export const PROJECT_PROPERTIES = {
  status: (p: TeamProjectDetail) => normalizeProjectStatus(p.status),
  priority: (p: TeamProjectDetail) => p.priority ?? "none",
  lead: (p: TeamProjectDetail) =>
    p.lead_id ? `${p.lead_type === "employee" ? "employee" : "member"}:${p.lead_id}` : undefined,
} satisfies ListProperties<TeamProjectDetail>;

export function filterAndSortProjects(
  projects: ReadonlyArray<TeamProjectDetail>,
  query: string,
  view: ProjectListViewPrefs,
  showArchived: boolean,
): TeamProjectDetail[] {
  const q = query.trim().toLowerCase();
  const filtered = projects.filter((p) => {
    const isArch = Boolean(p.archived_at);
    if (showArchived !== isArch) return false;
    if (q && !matchesText(p.name, q) && !p.summary.toLowerCase().includes(q)) return false;
    return passesFilters(p, view.filters, PROJECT_PROPERTIES);
  });
  const mul = view.dir === "asc" ? 1 : -1;
  return [...filtered].sort((a, b) => {
    const val = (p: TeamProjectDetail): string | number | null => {
      switch (view.sort) {
        case "priority":
          return PROJECT_PRIORITY_ORDER[p.priority ?? "none"] ?? 0;
        case "status":
          return PROJECT_STATUS_ORDER[p.status] ?? 99;
        case "progress":
          return projectProgressRatio(p);
        case "created_at":
          return Date.parse(p.created_at ?? "") || 0;
        case "last_activity_at":
          return Date.parse(p.last_activity_at ?? p.created_at ?? "") || 0;
        case "start_date":
          return p.start_date ?? null;
        case "due_date":
          return p.due_date ?? null;
        default:
          return p.name;
      }
    };
    const av = val(a);
    const bv = val(b);
    if (av === null && bv === null) return a.name.localeCompare(b.name);
    if (av === null) return 1;
    if (bv === null) return -1;
    const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
    return cmp !== 0 ? cmp * mul : a.name.localeCompare(b.name);
  });
}

/**
 * Lead display name. The Control Plane sends only `lead_type` / `lead_id` (`projects.py:_view`),
 * so the name comes from the space catalog; `lead_name` is a local fallback.
 */
export function projectLeadName(
  p: Pick<TeamProjectDetail, "lead_type" | "lead_id" | "lead_name">,
  spaceId: string | null | undefined,
): string {
  if (!p.lead_id) return p.lead_name;
  return resolveActorName(spaceId, p.lead_type === "employee" ? "employee" : "member", p.lead_id, p.lead_name);
}

export function groupProjects(
  projects: ReadonlyArray<TeamProjectDetail>,
  grouping: ProjectGroupKey,
): Array<{ key: string; rows: TeamProjectDetail[] }> {
  if (grouping === "none") return [{ key: "", rows: [...projects] }];
  const keyOf = (p: TeamProjectDetail) =>
    grouping === "status"
      ? normalizeProjectStatus(p.status)
      : grouping === "priority"
        ? (p.priority ?? "none")
        : p.lead_id
          ? `${p.lead_type === "employee" ? "employee" : "member"}:${p.lead_id}`
          : p.lead_name || "unassigned";
  const keys =
    grouping === "status"
      ? [...PROJECT_STATUSES]
      : grouping === "priority"
        ? [...PROJECT_PRIORITIES]
        : [...new Set(projects.map(keyOf))];
  return keys.map((key) => ({ key, rows: projects.filter((p) => keyOf(p) === key) }));
}

// ---------------------------------------------------------------------------
// 3. Project Files & Git/SSH Resources (strictly ZERO SVN per ADR-0039)
// ---------------------------------------------------------------------------

/** ADR-0039 red line: ONLY `awb` (shared/git) and `ssh` are browsable; `svn` is strictly forbidden. */
export function isBrowsableProjectResource(res: Pick<TeamProjectResource, "kind" | "ref"> | null | undefined): boolean {
  if (!res) return false;
  if ((res.kind as string) === "svn") return false;
  if (res.kind === "ssh") return true;
  if (res.kind === "awb") {
    const src = res.ref?.source;
    return src === "shared" || src === "git" || src === "new";
  }
  return false;
}

/** Upstream `ProjectFilesPage.tsx:532` hardened against `.`, `..`, path separators, and control chars. */
export function isValidProjectFileName(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean === "." || clean === "..") return false;
  if (/[\\/]/.test(name) || /[\x00-\x1f\x7f]/.test(name)) return false;
  return true;
}

export function projectFileBreadcrumbs(relPath: string): string[] {
  return relPath
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Folders first sorted alphabetically, then files sorted alphabetically. */
export function sortProjectFileEntries(entries: ReadonlyArray<ProjectCloudFileEntry>): ProjectCloudFileEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Filter flat Demo entries to direct children of `relPath`, or pass through Real per-dir entries cleanly. */
export function filterEntriesForDirectory(
  entries: ReadonlyArray<ProjectCloudFileEntry>,
  relPath: string,
  flatDemoMode: boolean,
): ProjectCloudFileEntry[] {
  if (!flatDemoMode) return sortProjectFileEntries(entries);
  const prefix = relPath ? `${relPath}/` : "";
  const direct = entries.filter((e) => {
    if (!prefix) return !e.path.includes("/");
    if (!e.path.startsWith(prefix)) return false;
    const rest = e.path.slice(prefix.length);
    return rest.length > 0 && !rest.includes("/");
  });
  return sortProjectFileEntries(direct);
}

/** Upstream `ProjectFilesPage.tsx:581`: exclude `delete` and `moved` history records. */
export function visibleFileVersions(versions: ReadonlyArray<ProjectFileVersionItem>): ProjectFileVersionItem[] {
  return versions.filter((v) => v.action !== "delete" && v.action !== "moved");
}

/** Upstream `skills/skills.ts` formatBytes. */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Auto-split browser repo URLs (`.../tree/<ref>` or GitLab `.../-/tree/<ref>`) into `{ url, ref }`. */
export function splitGitUrlRef(raw: string): { url: string; ref?: string } {
  const trimmed = raw.trim();
  const gl = trimmed.match(/^(https?:\/\/[^?#]+?)\/-\/tree\/([^/?#]+(?:\/[^/?#]+)*)(?:[?#].*)?$/i);
  if (gl) {
    return { url: `${gl[1].replace(/\/$/, "")}.git`, ref: decodeURIComponent(gl[2]) };
  }
  const gh = trimmed.match(/^(https?:\/\/[^?#]+?)\/tree\/([^/?#]+(?:\/[^/?#]+)*)(?:[?#].*)?$/i);
  if (gh) {
    return { url: `${gh[1].replace(/\/$/, "")}.git`, ref: decodeURIComponent(gh[2]) };
  }
  return { url: trimmed };
}

/** Validate a Git repository URL and reject embedded credentials/tokens. */
export function gitUrlProblem(raw: string): "empty" | "credentials" | "invalid" | null {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (/^https?:\/\/[^/\s]+:[^/\s@]+@/i.test(trimmed)) return "credentials";
  if (/^https?:\/\/[^/\s@]+@/i.test(trimmed) && !/^https?:\/\/git@/i.test(trimmed)) return "credentials";
  if (/^(https?|ssh|git):\/\/\S+$/i.test(trimmed)) return null;
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:\S+$/.test(trimmed)) return null;
  return "invalid";
}

/** Only space owner/admin or the human project lead can manage SSH machine resources. */
export function canManageSshMachine(
  spaceRole: string | undefined,
  project: { lead_type?: string | null; lead_id?: string | null } | null | undefined,
  currentUserId: string | undefined,
): boolean {
  if (spaceRole === "owner" || spaceRole === "admin") return true;
  return Boolean(currentUserId && project?.lead_type === "member" && project.lead_id === currentUserId);
}

/** Fallback display title for a project resource when `label` is empty. */
export function resourceTitle(res: Pick<TeamProjectResource, "kind" | "label" | "ref">): string {
  const lbl = (res.label ?? "").trim();
  if (lbl) return lbl;
  if (res.kind === "ssh") {
    const user = typeof res.ref?.user === "string" ? res.ref.user : "";
    const host = typeof res.ref?.host === "string" ? res.ref.host : "";
    if (host) return user ? `${user}@${host}` : host;
    return "SSH";
  }
  if (res.ref?.source === "git" && typeof res.ref.git_url === "string") {
    return res.ref.git_url.split("/").pop()?.replace(/\.git$/, "") || res.ref.git_url;
  }
  return "Shared";
}

const KNOWN_RESOURCE_ERRORS: Record<string, { zh: string; en: string }> = {
  team_gitlab_repo_not_configured: {
    zh: "尚未在空间设置 · 代码仓库中配置 GitLab 新建仓库群组",
    en: "GitLab group for new repositories is not configured in Space Settings · Code",
  },
  team_gitlab_repo_exists: { zh: "同名 GitLab 仓库已存在", en: "A GitLab repository with this name already exists" },
  team_resource_duplicate: { zh: "该项目已绑定相同资源", en: "This resource is already attached to the project" },
  team_ssh_machine_forbidden: {
    zh: "仅空间管理员或项目负责人可管理 SSH 资源",
    en: "Only space admins or the project lead can manage SSH resources",
  },
  team_ssh_login_failed: { zh: "SSH 登录失败，请检查地址与凭据", en: "SSH login failed; verify host and credentials" },
  team_solo_ssh_host_not_found: { zh: "未找到对应的已保存 SSH 主机", en: "Saved SSH host was not found" },
};

export function projectResourceErrorText(err: unknown, isZh: boolean): string {
  const code =
    err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : "";
  const hit = KNOWN_RESOURCE_ERRORS[code];
  if (hit) return isZh ? hit.zh : hit.en;
  const msg = String((err as { message?: unknown })?.message ?? err ?? "");
  for (const [k, pair] of Object.entries(KNOWN_RESOURCE_ERRORS)) {
    if (msg.includes(k)) return isZh ? pair.zh : pair.en;
  }
  return msg;
}

/** Detect a failed run with `environment_prepare_failed` matching a Git resource URL or host. */
export function matchResourcePrepareFailure<
  R extends { id?: string; status?: string; failure_reason?: string | null; error?: string | null },
>(res: Pick<TeamProjectResource, "kind" | "ref">, runs: readonly R[]): R | null {
  if (res.kind !== "awb" || res.ref?.source !== "git") return null;
  const rawUrl = typeof res.ref.git_url === "string" ? res.ref.git_url.trim().toLowerCase() : "";
  if (!rawUrl) return null;
  const slug = rawUrl.replace(/\.git$/, "").replace(/^[a-z]+:\/\//, "");
  for (const run of runs) {
    if (run.status !== "failed") continue;
    const reason = (run.failure_reason ?? "").toLowerCase();
    const err = (run.error ?? "").toLowerCase();
    if (reason !== "environment_prepare_failed" && !err.includes("environment_prepare_failed")) continue;
    if (!err || err.includes(rawUrl) || (slug && err.includes(slug))) return run;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Autopilots (`AutopilotsPage.tsx`)
// ---------------------------------------------------------------------------

export const AUTOPILOT_SCOPES = ["all", "active", "paused"] as const;
export const AUTOPILOT_SORTS = ["name", "lastRun", "nextRun", "created"] as const;
export const AUTOPILOT_HIDEABLE_COLS = [
  "assignee",
  "trigger",
  "lastRun",
  "nextRun",
  "mode",
  "creator",
  "created",
] as const;

export type AutopilotScope = (typeof AUTOPILOT_SCOPES)[number];
export type AutopilotSortField = (typeof AUTOPILOT_SORTS)[number];
export type AutopilotColumnKey = (typeof AUTOPILOT_HIDEABLE_COLS)[number];

export const AUTOPILOT_SORT_DEFAULT_DIR: Record<AutopilotSortField, "asc" | "desc"> = {
  name: "asc",
  lastRun: "desc",
  nextRun: "asc",
  created: "desc",
};

export interface AutopilotListViewPrefs {
  scope: AutopilotScope;
  sort: AutopilotSortField;
  dir: "asc" | "desc";
  hidden: AutopilotColumnKey[];
  filters: ListFilters;
}

export const DEFAULT_AUTOPILOT_LIST_VIEW: AutopilotListViewPrefs = {
  scope: "all",
  sort: "lastRun",
  dir: "desc",
  hidden: [],
  filters: {},
};

/** What each of them has. */
export const autopilotTriggerKinds = (a: TeamAutopilotItem): ReadonlyArray<"schedule" | "webhook"> => [
  ...new Set(a.triggers?.map((trigger) => trigger.kind) ?? a.trigger_kinds ?? (a.schedule ? ["schedule" as const] : [])),
];

export const AUTOPILOT_PROPERTIES = {
  assignee: (a: TeamAutopilotItem) => (a.assignee_id ? `${a.assignee_type ?? "employee"}:${a.assignee_id}` : undefined),
  creator: (a: TeamAutopilotItem) => a.creator_id,
  mode: (a: TeamAutopilotItem) => a.execution_mode ?? "create_issue",
  trigger: autopilotTriggerKinds,
} satisfies ListProperties<TeamAutopilotItem>;

export function autopilotStatusOf(a: Pick<TeamAutopilotItem, "status" | "enabled">): "active" | "paused" | "archived" {
  if (a.status === "archived" || a.status === "paused" || a.status === "active") return a.status;
  return a.enabled ? "active" : "paused";
}

export function autopilotScopeCounts(items: ReadonlyArray<TeamAutopilotItem>): Record<AutopilotScope, number> {
  const c = { all: 0, active: 0, paused: 0 };
  for (const a of items) {
    c.all += 1;
    const st = autopilotStatusOf(a);
    if (st === "active") c.active += 1;
    else if (st === "paused") c.paused += 1;
  }
  return c;
}

/** Upstream `AutopilotsPage.tsx:99-101`: missing next_run_at ALWAYS sorts last regardless of direction; missing last_run_at = 0. */
export function filterAndSortAutopilots(
  items: ReadonlyArray<TeamAutopilotItem>,
  view: AutopilotListViewPrefs,
): TeamAutopilotItem[] {
  const kept = items.filter((a) => {
    const st = autopilotStatusOf(a);
    if (view.scope !== "all" && st !== view.scope) return false;
    return passesFilters(a, view.filters, AUTOPILOT_PROPERTIES);
  });
  const mul = view.dir === "asc" ? 1 : -1;
  return [...kept].sort((a, b) => {
    if (view.sort === "nextRun") {
      const at = a.next_run_at ? Date.parse(a.next_run_at) : null;
      const bt = b.next_run_at ? Date.parse(b.next_run_at) : null;
      if (at === null && bt === null) return a.name.localeCompare(b.name);
      if (at === null) return 1;
      if (bt === null) return -1;
      return at !== bt ? (at - bt) * mul : a.name.localeCompare(b.name);
    }
    if (view.sort === "lastRun") {
      const at = a.last_run_at ? Date.parse(a.last_run_at) : 0;
      const bt = b.last_run_at ? Date.parse(b.last_run_at) : 0;
      return at !== bt ? (at - bt) * mul : a.name.localeCompare(b.name);
    }
    if (view.sort === "created") {
      const at = a.created_at ? Date.parse(a.created_at) : 0;
      const bt = b.created_at ? Date.parse(b.created_at) : 0;
      return at !== bt ? (at - bt) * mul : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name) * mul;
  });
}

// ---------------------------------------------------------------------------
// 5. Squads (`SquadsPage.tsx`)
// ---------------------------------------------------------------------------

export const SQUAD_PROPERTIES = {
  leader: (squad: TeamSquadDetail) => squad.leader_id,
  creator: (squad: TeamSquadDetail) => squad.creator_id,
} satisfies ListProperties<TeamSquadDetail>;

export const SQUAD_SCOPES = ["mine", "all", "archived"] as const;
export const SQUAD_SORTS = ["name", "members", "created"] as const;
export const SQUAD_COLUMNS = ["members", "creator", "created"] as const;

export type SquadScope = (typeof SQUAD_SCOPES)[number];
export type SquadSortField = (typeof SQUAD_SORTS)[number];
export type SquadColumnKey = (typeof SQUAD_COLUMNS)[number];

export const SQUAD_SORT_DEFAULT_DIR: Record<SquadSortField, "asc" | "desc"> = {
  name: "asc",
  members: "desc",
  created: "desc",
};

export interface SquadListViewPrefs {
  sort: SquadSortField;
  dir: "asc" | "desc";
  hidden: SquadColumnKey[];
  filters: ListFilters;
}

export const DEFAULT_SQUAD_LIST_VIEW: SquadListViewPrefs = {
  sort: "name",
  dir: "asc",
  hidden: [],
  filters: {},
};

export function squadScopeCounts(
  squads: ReadonlyArray<TeamSquadDetail>,
  myUserId?: string | null,
): Record<SquadScope, number> {
  const c = { mine: 0, all: 0, archived: 0 };
  for (const s of squads) {
    if (s.archived_at) c.archived += 1;
    else {
      c.all += 1;
      if (myUserId && s.creator_id === myUserId) c.mine += 1;
    }
  }
  return c;
}

export function filterAndSortSquads(
  squads: ReadonlyArray<TeamSquadDetail>,
  scope: SquadScope,
  view: SquadListViewPrefs,
  myUserId?: string | null,
): TeamSquadDetail[] {
  const kept = squads.filter((s) => {
    const arch = Boolean(s.archived_at);
    if (scope === "archived") {
      if (!arch) return false;
    } else {
      if (arch) return false;
      if (scope === "mine" && (!myUserId || s.creator_id !== myUserId)) return false;
    }
    return passesFilters(s, view.filters, SQUAD_PROPERTIES);
  });
  const mul = view.dir === "asc" ? 1 : -1;
  return [...kept].sort((a, b) => {
    if (view.sort === "members") {
      const diff = (a.member_count ?? a.member_ids.length) - (b.member_count ?? b.member_ids.length);
      return diff !== 0 ? diff * mul : a.name.localeCompare(b.name);
    }
    if (view.sort === "created") {
      const diff = (Date.parse(a.created_at ?? "") || 0) - (Date.parse(b.created_at ?? "") || 0);
      return diff !== 0 ? diff * mul : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name) * mul;
  });
}

// ---------------------------------------------------------------------------
// 6. Skills (`SkillsPage.tsx`, `skills/skills.ts`)
// ---------------------------------------------------------------------------

export const SKILL_SORTS = ["name", "usedBy", "updated", "created"] as const;
export const SKILL_COLUMNS = ["usedBy", "source", "createdBy", "updated", "created"] as const;
export const SKILL_REFRESHABLE_ORIGINS = ["github", "skills_sh", "clawhub"] as const;

export type SkillSortField = (typeof SKILL_SORTS)[number];
export type SkillColumnKey = (typeof SKILL_COLUMNS)[number];

export const SKILL_SORT_DEFAULT_DIR: Record<SkillSortField, "asc" | "desc"> = {
  name: "asc",
  usedBy: "desc",
  updated: "desc",
  created: "desc",
};

export interface SkillListViewPrefs {
  sort: SkillSortField;
  dir: "asc" | "desc";
  hidden: SkillColumnKey[];
  filters: ListFilters;
}

/** Upstream `SkillsPage.tsx:77`: `created` column hidden by default. */
export const DEFAULT_SKILL_LIST_VIEW: SkillListViewPrefs = {
  sort: "updated",
  dir: "desc",
  hidden: ["created"],
  filters: {},
};

/** `holders` names the digital employees that have a skill. */
export const skillProperties = (holders: ReadonlyMap<string, ReadonlyArray<{ id: string }>>) =>
  ({
    usage: (skill: TeamSkillItem) => ((skill.employee_count ?? 0) > 0 ? "used" : "unused"),
    origin: (skill: TeamSkillItem) => skill.origin?.type ?? "manual",
    employee: (skill: TeamSkillItem) => (holders.get(skill.id) ?? []).map((employee) => employee.id),
    creator: (skill: TeamSkillItem) => skill.created_by || skill.created_by_name,
    label: (skill: TeamSkillItem) => (skill.labels ?? []).map((label) => label.id),
  }) satisfies ListProperties<TeamSkillItem>;

/** Upstream `SkillsPage.tsx:115`: only github / skills_sh / clawhub with can_manage are refreshable. */
export function isSkillUpdatable(s: Pick<TeamSkillItem, "can_manage" | "origin">): boolean {
  if (s.can_manage === false || !s.origin?.type) return false;
  return (SKILL_REFRESHABLE_ORIGINS as readonly string[]).includes(s.origin.type);
}

export function filterAndSortSkills(
  skills: ReadonlyArray<TeamSkillItem>,
  query: string,
  view: SkillListViewPrefs,
  holders: ReadonlyMap<string, ReadonlyArray<{ id: string }>> = new Map(),
): TeamSkillItem[] {
  const q = query.trim().toLowerCase();
  const properties = skillProperties(holders);
  const kept = skills.filter((s) => {
    if (q && !matchesText(s.name, q) && !s.description.toLowerCase().includes(q)) return false;
    return passesFilters(s, view.filters, properties);
  });
  const mul = view.dir === "asc" ? 1 : -1;
  return [...kept].sort((a, b) => {
    if (view.sort === "usedBy") {
      const diff = (a.employee_count ?? 0) - (b.employee_count ?? 0);
      return diff !== 0 ? diff * mul : a.name.localeCompare(b.name);
    }
    if (view.sort === "updated") {
      const diff = (Date.parse(a.updated_at) || 0) - (Date.parse(b.updated_at) || 0);
      return diff !== 0 ? diff * mul : a.name.localeCompare(b.name);
    }
    if (view.sort === "created") {
      const diff = (Date.parse(a.created_at ?? "") || 0) - (Date.parse(b.created_at ?? "") || 0);
      return diff !== 0 ? diff * mul : a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name) * mul;
  });
}
