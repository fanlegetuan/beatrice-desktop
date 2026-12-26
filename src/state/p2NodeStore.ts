import { signal } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import {
  homeUsageDashboardCollapsed,
  homeUsageDashboardRefreshing,
  personalSkills,
  pluginsByEngine,
} from "./m3Store";
import { fetchPackageArchiveFromUrl } from "../transport/teamP2/orgSpaceApi";
import { base64ToBytes } from "../utils/base64";
import { operatorUsageRecords } from "./settingsWaveDStore";
import { DEMO_FIXED_TS } from "../transport/demoDefaults";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { fetchOperatorUsage } from "../transport/nodeM3Client";
import {
  addSshProjectRpc,
  checkGitIgnoredPaths,
  fetchClaudeSubscriptionUsage,
  fetchCodexSubscriptionUsage,
  fetchPersonalUsageHistory,
  fetchPersonalUsageTaskTotals,
  fetchSshHostSecret,
  installPluginPackage,
  installSkillPackage,
  listSkillFiles,
  readSkillFile,
  worktreeRemove,
  worktreeRestore,
  writeSkillFile,
  type ClaudeSubscriptionUsageResult,
  type CodexSubscriptionUsageResult,
  type PersonalUsageTaskRow,
  type SkillDirEntry,
  type UsageHistoryRow,
} from "../transport/nodeP2Client";
import type { AgentEngine, AwbSessionCredentials, ConnectionMode } from "../transport/types";
import { messageOf } from "../utils/errors";

const HOME_USAGE_HEATMAP_DAYS = 140;
const HOME_USAGE_DEBOUNCE_MS = 2000;

function formatYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function defaultUsageRange(days = 30): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  return { startDate: formatYmd(start), endDate: formatYmd(end) };
}

// ---------------------------------------------------------------------------
// Reactive State — Usage, Subscriptions, Skills Editor, Worktree, Git Ignore, Feedback
// ---------------------------------------------------------------------------

export const claudeSubUsage = signal<ClaudeSubscriptionUsageResult | null>(null);
export const codexSubUsage = signal<CodexSubscriptionUsageResult | null>(null);
export const personalUsageHistoryRows = signal<UsageHistoryRow[]>([]);
export const personalUsageTaskRanking = signal<PersonalUsageTaskRow[]>([]);
export const sessionTokenTotalsById = signal<Record<string, number>>({});
export const homeUsageDashboardLoaded = signal(false);

let homeUsageSeq = 0;
let homeUsageDebounceTimer: ReturnType<typeof setTimeout> | null = null;

// Skill file browser/editor state
export const inspectedSkillFiles = signal<SkillDirEntry[]>([]);
export const inspectedSkillFilePath = signal<string>("");
export const inspectedSkillFileContent = signal<string>("");
export const inspectedSkillFileDirty = signal(false);
export const inspectedSkillLoading = signal(false);
export const inspectedSkillError = signal<string | null>(null);

// Git ignored paths cache for FilesTab dimming
export const gitIgnoredPathsByWorkspace = signal<Record<string, string[]>>({});

// Worktree restore status notice
export const worktreeRestoreProbeStatus = signal<{
  name: string;
  state: "present" | "restorable" | "gone";
  branch?: string;
} | null>(null);


let p2NodeAccountGen = 0;
let skillFileSeq = 0;

export function resetP2NodeState(): void {
  p2NodeAccountGen += 1;
  skillFileSeq += 1;
  homeUsageSeq += 1;
  if (homeUsageDebounceTimer !== null) {
    clearTimeout(homeUsageDebounceTimer);
    homeUsageDebounceTimer = null;
  }
  homeUsageDashboardLoaded.set(false);
  homeUsageDashboardRefreshing.set(false);
  claudeSubUsage.set(null);
  codexSubUsage.set(null);
  personalUsageHistoryRows.set([]);
  personalUsageTaskRanking.set([]);
  sessionTokenTotalsById.set({});
  inspectedSkillDirPath.set("");
  inspectedSkillFiles.set([]);
  inspectedSkillFilePath.set("");
  inspectedSkillFileContent.set("");
  inspectedSkillFileDirty.set(false);
  inspectedSkillLoading.set(false);
  inspectedSkillError.set(null);
  gitIgnoredPathsByWorkspace.set({});
  worktreeRestoreProbeStatus.set(null);
}

export function seedDemoP2NodeState(): void {
  const fixedSec = Math.floor(DEMO_FIXED_TS / 1000);
  homeUsageDashboardLoaded.set(true);
  claudeSubUsage.set({
    available: true,
    planDisplayName: "Claude Max",
    fiveHour: { utilization: 34, resetsAt: fixedSec + 7200 },
    sevenDay: { utilization: 21, resetsAt: fixedSec + 259200 },
    updatedAt: DEMO_FIXED_TS,
  });
  codexSubUsage.set({
    available: true,
    plan_type: "plus",
    rate_limit: {
      limit_reached: false,
      primary_window: { limit_window_seconds: 18000, used_percent: 18, reset_at: fixedSec + 9600 },
      secondary_window: { limit_window_seconds: 604800, used_percent: 12, reset_at: fixedSec + 345600 },
    },
  });
  personalUsageHistoryRows.set([
    { day: "2026-12-09", engine: "claude-code", model: "claude-sonnet-4-6", input_tokens: 94200, output_tokens: 21300 },
    { day: "2026-12-10", engine: "codex", model: "gpt-5.4", input_tokens: 68100, output_tokens: 15400 },
    { day: "2026-12-11", engine: "claude-code", model: "claude-sonnet-4-6", input_tokens: 128500, output_tokens: 30400 },
  ]);
  personalUsageTaskRanking.set([
    { session_id: "sess-1", title: "P2 Wire Contract Parity", total_tokens: 148200, model: "claude-sonnet-4-6", engine: "claude-code", auth_mode: "claude_subscription" },
    { session_id: "sess-2", title: "Right Sidebar Diff & Editor", total_tokens: 83500, model: "gpt-5.4", engine: "codex", auth_mode: "gateway" },
  ]);
  sessionTokenTotalsById.set({
    "sess-1": 148200,
    "sess-2": 83500,
  });
}

// ---------------------------------------------------------------------------
// Actions — Usage & Subscriptions
// ---------------------------------------------------------------------------

const NO_SUBSCRIPTION_REASONS = new Set([
  "gateway",
  "unconfigured",
  "missing_credentials",
  "unauthorized",
  "empty",
]);

export const inspectedSkillDirPath = signal<string>("");

export async function refreshSubscriptionQuotasAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  force = false,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) return;
  const gen = p2NodeAccountGen;
  const [claudeRes, codexRes] = await Promise.all([
    fetchClaudeSubscriptionUsage(creds, force, refreshToken).catch((err) => {
      reportSilentError("usage.claudeSubscription", err);
      return null;
    }),
    fetchCodexSubscriptionUsage(creds, refreshToken).catch((err) => {
      reportSilentError("usage.codexSubscription", err);
      return null;
    }),
  ]);
  if (gen !== p2NodeAccountGen) return;
  if (claudeRes) {
    if (
      claudeRes.available === false &&
      claudeRes.reason &&
      !NO_SUBSCRIPTION_REASONS.has(claudeRes.reason) &&
      claudeSubUsage()?.available
    ) {
      // Preserve last valid snapshot on transient fetch/rate-limit errors per useAwbClaudeSubscriptionUsage.ts
    } else {
      claudeSubUsage.set(claudeRes);
    }
  }
  if (codexRes) {
    if (codexRes.available === false && codexRes.reason === "gateway_mode_no_subscription") {
      codexSubUsage.set(null);
    } else {
      codexSubUsage.set(codexRes);
    }
  }
}

/**
 * Fetches the full 140-day (20-week) window for HomeUsageDashboard from both Execution Node
 * `operator_usage` and Control Plane `POST /me/usage-history` (upstream `useUsageHistory.ts:101`).
 */
export async function refreshHomeUsageDashboardAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo") {
    homeUsageDashboardLoaded.set(true);
    return;
  }
  if (!creds) return;
  const mySeq = ++homeUsageSeq;
  homeUsageDashboardRefreshing.set(true);
  try {
    const [opRows, hist] = await Promise.all([
      fetchOperatorUsage(creds, HOME_USAGE_HEATMAP_DAYS, refreshToken).catch((err) => {
        reportSilentError("p2NodeStore.homeUsage.operator", err);
        return null;
      }),
      fetchPersonalUsageHistory(creds, HOME_USAGE_HEATMAP_DAYS, refreshToken).catch((err) => {
        reportSilentError("p2NodeStore.homeUsage.history", err);
        return null;
      }),
    ]);
    if (mySeq !== homeUsageSeq) return;
    if (opRows) operatorUsageRecords.set(opRows);
    if (hist) personalUsageHistoryRows.set(hist.daily_by_engine_model);
    if (opRows !== null || hist !== null) {
      homeUsageDashboardLoaded.set(true);
    }
  } finally {
    if (mySeq === homeUsageSeq) {
      homeUsageDashboardRefreshing.set(false);
    }
  }
}

/** Upstream `useUsageHistory.ts:14-17,102`: 2s debounced refresh after turn completion; no-op while collapsed. */
export function scheduleHomeUsageDashboardRefresh(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  refreshToken?: RefreshTokenFn,
): void {
  if (mode !== "real" || !creds || homeUsageDashboardCollapsed()) return;
  if (homeUsageDebounceTimer !== null) {
    clearTimeout(homeUsageDebounceTimer);
  }
  homeUsageDebounceTimer = setTimeout(() => {
    homeUsageDebounceTimer = null;
    if (homeUsageDashboardCollapsed()) return;
    void refreshHomeUsageDashboardAction(mode, creds, refreshToken);
  }, HOME_USAGE_DEBOUNCE_MS);
}

export async function hydrateSessionTokenTotalsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  serverSessionIds: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds || !serverSessionIds.length) return;
  const gen = p2NodeAccountGen;
  const { startDate, endDate } = defaultUsageRange(30);
  const res = await fetchPersonalUsageTaskTotals(creds, serverSessionIds, startDate, endDate, refreshToken).catch(
    () => ({ totals: {}, errors: [] }),
  );
  if (gen !== p2NodeAccountGen) return;
  if (Object.keys(res.totals).length > 0) {
    sessionTokenTotalsById.set({ ...sessionTokenTotalsById(), ...res.totals });
  }
}

// ---------------------------------------------------------------------------
// Actions — Skills File Editor & Package Installers
// ---------------------------------------------------------------------------

/**
 * Normalizes a skill path returned by `skill_list` (which is typically a `.../SKILL.md` or
 * `.../.claude/commands/<name>.md` file path) into its directory path and optional initial markdown file path.
 * Matches upstream `awbSkillGrantRoot` (`awbRemoteInstall.ts:147-154`, `#3`).
 */
export function resolveSkillInspectionPaths(rawPath?: string): {
  dirPath: string;
  initialFilePath: string | null;
} {
  const trimmed = (rawPath ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return { dirPath: "", initialFilePath: null };
  if (/\.md$/i.test(trimmed)) {
    const slashIdx = trimmed.lastIndexOf("/");
    const dirPath = slashIdx > 0 ? trimmed.slice(0, slashIdx) : "";
    return { dirPath, initialFilePath: trimmed };
  }
  return { dirPath: trimmed, initialFilePath: null };
}

/** Strips YAML frontmatter (`--- ... ---`) for clean Skill markdown body rendering. */
export function stripSkillFrontmatter(raw: string): string {
  const m = raw.match(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  return m ? raw.slice(m[0].length).trimStart() : raw;
}

export async function loadSkillFilesAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  skillName: string,
  skillPathOrDir?: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const seq = ++skillFileSeq;
  const gen = p2NodeAccountGen;
  const { dirPath, initialFilePath } = resolveSkillInspectionPaths(skillPathOrDir);
  const resolvedDir = dirPath || (mode === "demo" ? `/demo/skills/${skillName}` : "");
  inspectedSkillDirPath.set(resolvedDir);
  inspectedSkillFiles.set([]);
  inspectedSkillFilePath.set("");
  inspectedSkillFileContent.set("");
  inspectedSkillFileDirty.set(false);
  inspectedSkillError.set(null);
  if (mode === "demo" || !creds) {
    inspectedSkillLoading.set(false);
    inspectedSkillFiles.set([
      { name: "SKILL.md", kind: "file" },
      { name: "references", kind: "dir" },
    ]);
    inspectedSkillFilePath.set(initialFilePath || `${resolvedDir}/SKILL.md`);
    inspectedSkillFileContent.set(`---\nname: ${skillName}\n---\n\n# ${skillName}\nDemo skill instructions.`);
    inspectedSkillFileDirty.set(false);
    return;
  }
  if (!resolvedDir && !initialFilePath) {
    inspectedSkillLoading.set(false);
    return;
  }
  inspectedSkillLoading.set(true);
  try {
    const entriesPromise = resolvedDir
      ? listSkillFiles(creds, resolvedDir, refreshToken).catch((err) => {
          reportSilentError("skills.listDir", err);
          return [] as SkillDirEntry[];
        })
      : Promise.resolve([] as SkillDirEntry[]);
    const initialReadPromise = initialFilePath
      ? readSkillFile(creds, initialFilePath, false, refreshToken)
          .then((res) => ({ ok: true as const, res }))
          .catch((err) => ({ ok: false as const, error: messageOf(err) }))
      : Promise.resolve(null);

    const [entries, initialRead] = await Promise.all([entriesPromise, initialReadPromise]);
    if (seq !== skillFileSeq || gen !== p2NodeAccountGen) return;
    inspectedSkillFiles.set(entries);

    if (initialRead?.ok) {
      inspectedSkillFilePath.set(initialRead.res.path);
      inspectedSkillFileContent.set(initialRead.res.content);
      inspectedSkillFileDirty.set(false);
      inspectedSkillError.set(null);
      inspectedSkillLoading.set(false);
      return;
    }

    const firstFile =
      entries.find((e) => e.name.toLowerCase() === "skill.md") ?? entries.find((e) => e.kind === "file");
    if (firstFile && resolvedDir) {
      const filePath = `${resolvedDir.replace(/\/+$/, "")}/${firstFile.name}`;
      const read = await readSkillFile(creds, filePath, false, refreshToken);
      if (seq !== skillFileSeq || gen !== p2NodeAccountGen) return;
      inspectedSkillFilePath.set(read.path);
      inspectedSkillFileContent.set(read.content);
      inspectedSkillFileDirty.set(false);
      inspectedSkillError.set(null);
      inspectedSkillLoading.set(false);
      return;
    }

    if (initialRead && !initialRead.ok) {
      inspectedSkillError.set(initialRead.error);
    }
    inspectedSkillLoading.set(false);
  } catch (err) {
    if (seq !== skillFileSeq || gen !== p2NodeAccountGen) return;
    inspectedSkillError.set(messageOf(err));
    inspectedSkillLoading.set(false);
  }
}

export async function openSkillFileAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  fullPath: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const seq = ++skillFileSeq;
  const gen = p2NodeAccountGen;
  if (mode === "demo" || !creds) {
    inspectedSkillFilePath.set(fullPath);
    inspectedSkillFileContent.set(`# ${fullPath}\n(Editable skill content in Demo mode)`);
    inspectedSkillFileDirty.set(false);
    return;
  }
  const res = await readSkillFile(creds, fullPath, false, refreshToken);
  if (seq !== skillFileSeq || gen !== p2NodeAccountGen) return;
  inspectedSkillFilePath.set(res.path);
  inspectedSkillFileContent.set(res.content);
  inspectedSkillFileDirty.set(false);
}

export async function saveSkillFileAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  refreshToken?: RefreshTokenFn,
): Promise<boolean> {
  const path = inspectedSkillFilePath();
  if (!path) return false;
  if (mode === "real" && creds) {
    await writeSkillFile(creds, path, inspectedSkillFileContent(), refreshToken);
  }
  inspectedSkillFileDirty.set(false);
  return true;
}

export async function installSkillPackageAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  input: { archiveBytes: Uint8Array; overwrite: boolean; name?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ ok: boolean; name?: string }> {
  if (mode === "demo" || !creds) {
    return { ok: true, name: input.name || "imported-skill" };
  }
  const res = await installSkillPackage(creds, input, refreshToken);
  return { ok: Boolean(res.installed ?? true), name: res.name ?? input.name };
}

export async function installPluginPackageAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  input: { agent: AgentEngine; archiveBase64: string; overwrite: boolean; name?: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ ok: boolean; name?: string }> {
  if (mode === "demo" || !creds) {
    return { ok: true, name: input.name || "imported-plugin" };
  }
  const res = await installPluginPackage(creds, input, refreshToken);
  return { ok: Boolean(res.installed ?? true), name: res.name ?? input.name };
}

/** Builds SKILL.md from the form; both engines need the name and description at its head. */
export function buildManualSkillMd(name: string, description: string, body: string): string {
  const line = (text: string) => JSON.stringify(text.replace(/\s+/g, " ").trim());
  const content = body.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, "").trimStart();
  return `---\nname: ${line(name)}\ndescription: ${line(description)}\n---\n\n${content}`;
}

function inferPackageNameFromUrl(rawUrl: string, kind: "skill" | "plugin"): string {
  const cleaned = rawUrl.trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
  const last = cleaned.split("/").filter(Boolean).pop() ?? "";
  const safe = last.replace(/\.git$/i, "").replace(/[^a-zA-Z0-9._-]/g, "");
  return safe || (kind === "plugin" ? "url-plugin" : "url-skill");
}

/** The node already has a skill or plugin of that name and was not told to replace it. */
export function isPackageConflictError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  if (code === "skill_exists" || code === "package_exists") return true;
  const msg = messageOf(err);
  return /\b(skill_exists|package_exists)\b/i.test(msg);
}

/**
 * Fetches a remote Skill or Plugin archive via verified Control Plane `POST /team/v1/skills/fetch-url`
 * and installs it onto the Execution Node (`plugin_install_package` / `skill_install_package`).
 */
export async function installPackageFromUrlAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  input: {
    kind: "skill" | "plugin";
    agent?: AgentEngine;
    url: string;
    overwrite: boolean;
  },
  refreshToken?: RefreshTokenFn,
): Promise<{ ok: boolean; conflict: boolean; name: string }> {
  const cleanUrl = input.url.trim();
  if (!cleanUrl) throw new Error("URL is required");

  if (mode === "demo" || !creds) {
    const inferred = inferPackageNameFromUrl(cleanUrl, input.kind);
    if (input.kind === "plugin") {
      const targetAgent = input.agent ?? "claude-code";
      const existing = (pluginsByEngine()[targetAgent] ?? []).some((p) => p.name === inferred);
      if (existing && !input.overwrite) {
        return { ok: false, conflict: true, name: inferred };
      }
      pluginsByEngine.update((map) => ({
        ...map,
        [targetAgent]: [
          {
            name: inferred,
            version: "1.0.0",
            description: `Imported from ${cleanUrl}`,
            enabled: true,
            marketplace: "beatrice-local",
          },
          ...(map[targetAgent] ?? []).filter((p) => p.name !== inferred),
        ],
      }));
      return { ok: true, conflict: false, name: inferred };
    }
    const existingSkill = personalSkills().some((s) => s.name === inferred);
    if (existingSkill && !input.overwrite) {
      return { ok: false, conflict: true, name: inferred };
    }
    personalSkills.update((prev) => [
      {
        name: inferred,
        scope: "user",
        description: `Imported from ${cleanUrl}`,
        enabled: true,
      },
      ...prev.filter((s) => s.name !== inferred),
    ]);
    return { ok: true, conflict: false, name: inferred };
  }

  const fetched = await fetchPackageArchiveFromUrl(
    creds,
    {
      url: cleanUrl,
      kind: input.kind,
      ...(input.kind === "plugin" && input.agent ? { agent: input.agent } : {}),
    },
    refreshToken,
  );
  const pkgName = fetched.name?.trim() || inferPackageNameFromUrl(cleanUrl, input.kind);
  try {
    if (input.kind === "plugin") {
      const res = await installPluginPackage(
        creds,
        {
          agent: input.agent ?? "claude-code",
          archiveBase64: fetched.archive_base64,
          overwrite: input.overwrite,
        },
        refreshToken,
      );
      return { ok: Boolean(res.installed ?? true), conflict: false, name: res.name ?? pkgName };
    }
    const res = await installSkillPackage(
      creds,
      {
        archiveBytes: base64ToBytes(fetched.archive_base64),
        overwrite: input.overwrite,
      },
      refreshToken,
    );
    return { ok: Boolean(res.installed ?? true), conflict: false, name: res.name ?? pkgName };
  } catch (err) {
    if (isPackageConflictError(err)) {
      return { ok: false, conflict: true, name: pkgName };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Actions — Worktree Restore/Remove, SSH Projects/Secret/Chunks, Git Ignore, Binary Write, Feedback
// ---------------------------------------------------------------------------

export async function probeOrRestoreWorktreeAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  name: string,
  apply: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<{ state: "present" | "restorable" | "gone"; branch?: string }> {
  if (mode === "demo" || !creds) {
    const res = { state: apply ? ("present" as const) : ("restorable" as const), branch: `beatrice/${name}` };
    worktreeRestoreProbeStatus.set({ name, ...res });
    return res;
  }
  const res = await worktreeRestore(creds, workdir, name, apply, undefined, refreshToken);
  worktreeRestoreProbeStatus.set({ name, ...res });
  return res;
}

export async function removeManagedWorktreeAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<boolean> {
  if (mode === "demo" || !creds) {
    worktreeRestoreProbeStatus.set(null);
    return true;
  }
  const res = await worktreeRemove(creds, workdir, name, undefined, refreshToken);
  if (res.removed) worktreeRestoreProbeStatus.set(null);
  return res.removed;
}

export async function registerSshProjectAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  host: string,
  dir: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    await addSshProjectRpc(creds, host, dir, refreshToken);
  }
}

export async function loadSshHostSecretAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  hostId: string,
  refreshToken?: RefreshTokenFn,
): Promise<{ auth?: string; secret?: string }> {
  if (mode === "demo" || !creds) {
    return { auth: "key", secret: "-----BEGIN DEMO KEY-----" };
  }
  return fetchSshHostSecret(creds, hostId, refreshToken);
}

export async function refreshGitIgnoredForWorkspaceAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  workdir: string,
  paths: string[],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (!paths.length) return;
  if (mode === "demo" || !creds) {
    const ignored = paths.filter((p) => p.includes("node_modules") || p.startsWith(".") || p.endsWith(".log"));
    gitIgnoredPathsByWorkspace.set({ ...gitIgnoredPathsByWorkspace(), [workdir]: ignored });
    return;
  }
  const res = await checkGitIgnoredPaths(creds, workdir, paths, undefined, refreshToken).catch((err) => {
    reportSilentError("workspace.checkGitIgnored", err);
    return {
      paths: [],
      truncated: false,
    };
  });
  gitIgnoredPathsByWorkspace.set({ ...gitIgnoredPathsByWorkspace(), [workdir]: res.paths });
}

