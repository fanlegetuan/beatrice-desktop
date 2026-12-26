/**
 * [INPUT]:  Execution Node plugin, skill, and subagent RPCs plus decomposed Solo pref/worktree/savepoint modules.
 * [OUTPUT]: Unified M3 Solo store preserving 100% of exports across plugins/skills/subagents, `m3PrefsAndTemplates.ts`, and `m3WorktreeSavepointActions.ts`.
 * [POS]:    `src/state/`.
 */
import { signal } from "nsh";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { parseAwbWorkdir, parseSshProjectWorkingDir } from "../protocol/awbProfile";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  fetchSubagentSettings,
  fetchSubscriptionUsageWindows,
  installNodeSkill,
  listNodePlugins,
  listNodeSkills,
  saveSubagentSettings,
  setNodePluginEnabled,
  setNodeSkillEnabled,
  uninstallNodePlugin,
  uninstallNodeSkill,
} from "../transport/nodeM3Client";
import type {
  AgentEngine,
  AwbPluginItem,
  AwbSessionCredentials,
  AwbSkillItem,
  ConnectionMode,
} from "../transport/types";
import { orNothing } from "./orNothing";
import {
  codexSmartSubagentRouting,
  getPersonalPrefGeneration,
  resetM3PrefsAccountState,
} from "./m3PrefsAndTemplates";
import {
  refreshWorktreeForWorkspace,
  resetM3WorktreeSavepointState,
} from "./m3WorktreeSavepointActions";

// Keep reference alive for transport export parity audit until usage panel switches to direct windows.
void fetchSubscriptionUsageWindows;

export {
  DEFAULT_SOLO_AUTOMATION_TEMPLATES,
  MAX_EXTRA_DIRS,
  addReferenceDirForWorkspace,
  addRemoteProjectBusy,
  addRemoteProjectModalOpen,
  appendReferenceDirsToSystemPrompt,
  automationTemplates,
  claudeMemoryEnabled,
  codexMemoryEnabled,
  codexSmartSubagentRouting,
  composerAttachments,
  composerExtraDirsOpen,
  composerMentionOpen,
  composerPaletteFocusIndex,
  composerSendKey,
  composerSlashOpen,
  createAutomationAction,
  homeUsageDashboardCollapsed,
  homeUsageDashboardEnabled,
  homeUsageDashboardRefreshing,
  hydrateAutomationsForAccount,
  loadPersonalPrefsFromStorage,
  memoryEnabled,
  messageNavRailCustomized,
  messageNavRailEnabled,
  notificationsEnabled,
  persistSoloAutomations,
  referenceDirsByWorkspace,
  removeReferenceDirForWorkspace,
  setHomeUsageDashboardCollapsed,
  setHomeUsageDashboardEnabled,
  setPersonalPref,
  setWorktreeEnabledPref,
  showArchivedSessions,
  soloAutomations,
  soloAutomationsLoaded,
  soloSidebarViewMode,
  soloView,
  streamFadeEnabled,
  subagentModel,
  subscriptionWindowsByEngine,
  userSystemPrompt,
  worktreeEnabled,
  type AutomationTemplateItem,
} from "./m3PrefsAndTemplates";

export {
  pickLocalFiles,
  captureSavepointAction,
  createManagedWorktreeForSession,
  deleteSavepointAction,
  loadSavepointsAction,
  previewSavepointAction,
  refreshWorktreeBranchesAction,
  refreshWorktreeForWorkspace,
  restoreSavepointAction,
  savepointPreview,
  savepointStatusMessage,
  savepointsBySession,
  worktreeBranch,
  worktreeBranchesCurrent,
  worktreeBranchesFailed,
  worktreeBranchesList,
  worktreeBranchesLoading,
  worktreeCreatingBranch,
  worktreeDetectData,
  worktreeDetectLoading,
  worktreeEligible,
} from "./m3WorktreeSavepointActions";

// --- Plugins & Personal Skills ---
export const pluginsByEngine = signal<Record<AgentEngine, AwbPluginItem[]>>({
  "claude-code": [],
  codex: [],
});
export const personalSkills = signal<AwbSkillItem[]>([]);

let pluginsRefreshSeq = 0;
let skillsRefreshSeq = 0;

export function resetM3AccountState(): void {
  resetM3PrefsAccountState();
  resetM3WorktreeSavepointState();
  pluginsRefreshSeq += 1;
  skillsRefreshSeq += 1;
  pluginsByEngine.set({ "claude-code": [], codex: [] });
  personalSkills.set([]);
}

function resolveSkillWorkspaceParam(workspaceRootUri: string): string | undefined {
  const clean = workspaceRootUri.trim();
  if (!clean || parseSshProjectWorkingDir(clean)) return undefined;
  return parseAwbWorkdir(clean).workspace || undefined;
}

export function isSamePluginIdentity(
  plugin: Pick<AwbPluginItem, "name" | "marketplace">,
  name: string,
  marketplace?: string,
): boolean {
  return plugin.name === name && (plugin.marketplace ?? "") === (marketplace ?? "");
}

/** Refreshes dual-engine plugin lists from the Execution Node, guarded by auth epoch & sequence. */
export async function refreshPluginsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds) return;
  const seq = ++pluginsRefreshSeq;
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const [ccPlugins, cxPlugins] = await Promise.all([
    listNodePlugins(creds, "claude-code", refreshToken).catch((err) => {
      reportSilentError("plugins.listClaude", err);
      return null;
    }),
    listNodePlugins(creds, "codex", refreshToken).catch((err) => {
      reportSilentError("plugins.listCodex", err);
      return null;
    }),
  ]);
  if (seq !== pluginsRefreshSeq || gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) {
    return;
  }
  const cur = pluginsByEngine();
  pluginsByEngine.set({
    "claude-code": ccPlugins ?? cur["claude-code"],
    codex: cxPlugins ?? cur.codex,
  });
}

/** Refreshes personal & workspace skills for the active engine (`D-50` / `D-51`), guarded by auth epoch & sequence. */
export async function refreshPersonalSkillsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  engine: AgentEngine,
  workspaceRootUri: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode !== "real" || !creds) return;
  const seq = ++skillsRefreshSeq;
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const wsName = resolveSkillWorkspaceParam(workspaceRootUri);
  try {
    const skills = await listNodeSkills(creds, engine, wsName, refreshToken);
    if (seq !== skillsRefreshSeq || gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) {
      return;
    }
    personalSkills.set(skills);
  } catch (err) {
    if (seq !== skillsRefreshSeq || gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) {
      return;
    }
    reportSilentError("state.m3Store.refreshSkills", err);
  }
}

export async function refreshM3RealState(
  creds: AwbSessionCredentials,
  workspaceRootUri: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const wsName = resolveSkillWorkspaceParam(workspaceRootUri);
  const [ccPlugins, cxPlugins, skills, subCfg] = await Promise.all([
    orNothing(listNodePlugins(creds, "claude-code", refreshToken), "m3.plugins.claude"),
    orNothing(listNodePlugins(creds, "codex", refreshToken), "m3.plugins.codex"),
    orNothing(listNodeSkills(creds, "claude-code", wsName, refreshToken), "m3.skills"),
    orNothing(fetchSubagentSettings(creds, refreshToken), "m3.subagents"),
  ]);
  if (gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) return;
  // What could not be read stays; only the skills belong to the project just opened.
  pluginsByEngine.set({
    "claude-code": ccPlugins ?? pluginsByEngine()["claude-code"],
    codex: cxPlugins ?? pluginsByEngine().codex,
  });
  personalSkills.set(skills ?? []);
  if (subCfg) codexSmartSubagentRouting.set(subCfg.codexSmartSubagentRouting === true);
  await refreshWorktreeForWorkspace("real", creds, workspaceRootUri, refreshToken);
}

export async function togglePluginAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  engine: AgentEngine,
  name: string,
  enabled: boolean,
  marketplace?: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const prevItem = (pluginsByEngine()[engine] ?? []).find((p) => isSamePluginIdentity(p, name, marketplace));
  const prevEnabled = prevItem ? prevItem.enabled : !enabled;

  pluginsByEngine.update((map) => ({
    ...map,
    [engine]: (map[engine] ?? []).map((p) => (isSamePluginIdentity(p, name, marketplace) ? { ...p, enabled } : p)),
  }));
  if (mode === "real" && creds) {
    try {
      await setNodePluginEnabled(creds, engine, name, enabled, marketplace, refreshToken);
      if (gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) return;
      // Read back authoritative server list for this engine only (X02 / P01).
      const seq = ++pluginsRefreshSeq;
      const latest = await listNodePlugins(creds, engine, refreshToken).catch((err) => {
        reportSilentError("plugins.refreshEngine", err);
        return null;
      });
      if (latest && seq === pluginsRefreshSeq && gen === getPersonalPrefGeneration() && isAuthEpochCurrent(epoch)) {
        pluginsByEngine.update((map) => ({ ...map, [engine]: latest }));
      }
    } catch (err) {
      if (gen === getPersonalPrefGeneration() && isAuthEpochCurrent(epoch)) {
        pluginsByEngine.update((map) => ({
          ...map,
          [engine]: (map[engine] ?? []).map((p) =>
            isSamePluginIdentity(p, name, marketplace) ? { ...p, enabled: prevEnabled } : p,
          ),
        }));
      }
      throw err;
    }
  }
}

export async function uninstallPluginAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  engine: AgentEngine,
  name: string,
  marketplace?: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const prevList = pluginsByEngine()[engine] ?? [];
  const removedItem = prevList.find((p) => isSamePluginIdentity(p, name, marketplace));

  pluginsByEngine.update((map) => ({
    ...map,
    [engine]: (map[engine] ?? []).filter((p) => !isSamePluginIdentity(p, name, marketplace)),
  }));
  if (mode === "real" && creds) {
    try {
      await uninstallNodePlugin(creds, engine, name, marketplace, refreshToken);
    } catch (err) {
      if (removedItem && gen === getPersonalPrefGeneration() && isAuthEpochCurrent(epoch)) {
        pluginsByEngine.update((map) => ({
          ...map,
          [engine]: (map[engine] ?? []).some((p) => isSamePluginIdentity(p, name, marketplace))
            ? map[engine]
            : [...(map[engine] ?? []), removedItem],
        }));
      }
      throw err;
    }
  }
}

export async function installSkillAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  name: string,
  content: string,
  overwrite: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName || !content.trim()) return;
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  if (mode === "real" && creds) {
    await installNodeSkill(creds, cleanName, content, overwrite, refreshToken);
    if (gen !== getPersonalPrefGeneration() || !isAuthEpochCurrent(epoch)) return;
  }
  const next: AwbSkillItem = {
    name: cleanName,
    scope: "user",
    description:
      /^description:\s*"?(.*?)"?\s*$/m.exec(content)?.[1] ||
      content.split("\n").find((l) => l.trim() && !/^(#|---|name:)/.test(l)),
    content,
    enabled: true,
  };
  personalSkills.update((prev) => [next, ...prev.filter((s) => s.name !== cleanName)]);
}

export async function toggleSkillAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  name: string,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const prevItem = personalSkills().find((s) => s.name === name);
  const prevEnabled = prevItem ? prevItem.enabled : !enabled;

  personalSkills.update((prev) => prev.map((s) => (s.name === name ? { ...s, enabled } : s)));
  if (mode === "real" && creds) {
    try {
      await setNodeSkillEnabled(creds, name, enabled, refreshToken);
    } catch (err) {
      if (gen === getPersonalPrefGeneration() && isAuthEpochCurrent(epoch)) {
        personalSkills.update((prev) => prev.map((s) => (s.name === name ? { ...s, enabled: prevEnabled } : s)));
      }
      throw err;
    }
  }
}

export async function uninstallSkillAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  name: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const gen = getPersonalPrefGeneration();
  const epoch = getAuthEpoch();
  const removedItem = personalSkills().find((s) => s.name === name);
  personalSkills.update((prev) => prev.filter((s) => s.name !== name));
  if (mode === "real" && creds) {
    try {
      await uninstallNodeSkill(creds, name, refreshToken);
    } catch (err) {
      if (removedItem && gen === getPersonalPrefGeneration() && isAuthEpochCurrent(epoch)) {
        personalSkills.update((prev) => (prev.some((s) => s.name === name) ? prev : [removedItem, ...prev]));
      }
      throw err;
    }
  }
}

export async function setCodexSmartSubagentRoutingAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  enabled: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const prev = codexSmartSubagentRouting();
  codexSmartSubagentRouting.set(enabled);
  if (mode === "real" && creds) {
    try {
      await saveSubagentSettings(creds, { codexSmartSubagentRouting: enabled }, refreshToken);
    } catch (err) {
      codexSmartSubagentRouting.set(prev);
      reportSilentError("state.m3Store.setCodexSmartSubagentRouting", err);
      throw err;
    }
  }
}
