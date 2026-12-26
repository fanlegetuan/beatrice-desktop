/**
 * [INPUT]:  User personalization preferences, reference directories, and Solo automation definitions/templates.
 * [OUTPUT]: Core Solo view/composer/preference/automation signals and storage-backed actions for `m3Store.ts`.
 * [POS]:    `src/state/`.
 */
import { Storage, signal } from "nsh";
import { resetComposerEditorBus } from "./models/composerEditorBus";
import { composerAttachments } from "./composerDraftStore";
import { paneSignal, windowSignal } from "./windowState";
import { reportSilentError } from "./diagnosticsStore";
import { validateAutomationConfig } from "../protocol/capabilityGates";
import { withWebhook, type WebhookWish } from "../protocol/soloWebhook";
import { scopedStorageKey } from "./persistence";
import type {
  AgentEngine,
  SoloAutomationItem,
  SoloViewMode,
  SubscriptionUsageWindow,
} from "../transport/types";

export const soloView = windowSignal<SoloViewMode>("chat");
export const showArchivedSessions = signal(false);
export const soloSidebarViewMode = signal<"projects" | "tasks">("projects");

// --- Composer Attachments, Slash, Extra Dirs & Remote Project Modal ---
export { composerAttachments };
export const composerSlashOpen = paneSignal(false);
export const composerMentionOpen = paneSignal(false);
export const composerExtraDirsOpen = paneSignal(false);
export const composerPaletteFocusIndex = paneSignal(0);
export const addRemoteProjectModalOpen = windowSignal(false);
export const addRemoteProjectBusy = signal(false);
export const MAX_EXTRA_DIRS = 10;

/** Appends read-only reference directories to the agent system prompt when configured for the active workspace. */
export function appendReferenceDirsToSystemPrompt(
  baseSystemPrompt: string,
  refDirs: readonly string[],
): string {
  const clean = refDirs.map((d) => d.trim()).filter(Boolean).slice(0, MAX_EXTRA_DIRS);
  if (clean.length === 0) return baseSystemPrompt;
  const block = `[Additional read-only reference directories]\n${clean.map((d) => `- ${d}`).join("\n")}`;
  const trimmedBase = baseSystemPrompt.trim();
  return trimmedBase ? `${trimmedBase}\n\n${block}` : block;
}

export const referenceDirsByWorkspace = signal<Record<string, string[]>>({});
export const worktreeEnabled = signal(false);

// --- Solo Automations ---
export interface AutomationTemplateItem {
  id: string;
  name: string;
  description: string;
  category: string;
  categoryName: string;
  cron: string;
  prompt: string;
  engine?: AgentEngine;
  capabilities?: Array<"worktree" | "pr" | "web" | "params">;
}

export const DEFAULT_SOLO_AUTOMATION_TEMPLATES: AutomationTemplateItem[] = [
  {
    id: "nightly-test-heal",
    name: "夜间自愈测试",
    description: "每晚跑测试，失败项在隔离 worktree 尝试最小修复",
    category: "dev-automation",
    categoryName: "开发自动化",
    cron: "0 2 * * *",
    prompt:
      "运行项目的测试套件，如果有失败项，在隔离 worktree 尝试给出最小修复。\n约束：\n- 先按仓库文档或 package 脚本确定标准测试命令，再完整运行\n- 只修复有明确失败证据的问题，采用影响面最小的改法，避免顺手重构\n- 修复后重跑相关测试确认通过，并复核完整 diff\n- 按仓库工作流交付修复（如创建分支并开 PR），不要直接改动主分支\n- 无法安全修复的失败项，输出失败原因、疑点文件和建议的排查步骤",
    engine: "claude-code",
    capabilities: ["worktree", "pr"],
  },
  {
    id: "pr-gatekeeper",
    name: "PR 守门人",
    description: "工作日预审开放 PR 的新增改动，按严重程度报告风险",
    category: "dev-automation",
    categoryName: "开发自动化",
    cron: "0 10 * * 1-5",
    prompt:
      "检查仓库当前开放的 PR，对新增改动做一轮预审。\n约束：\n- 逐个查看过去 24 小时内有新提交的开放 PR（周一回看整个周末），引用 PR 编号、文件路径和具体 diff\n- 重点找正确性、安全、数据丢失和兼容性问题，按严重程度分级\n- 只报告有证据支撑的问题，说明失败场景，不要凭风格偏好挑刺\n- 除非用户明确授权，只输出审查结论，不要直接在 PR 上留言或改动代码",
    engine: "claude-code",
    capabilities: ["pr"],
  },
  {
    id: "domain-radar",
    name: "领域雷达",
    description: "定期搜集你关注领域的最新动态，输出有观点的摘要",
    category: "info-radar",
    categoryName: "信息雷达",
    cron: "0 9 * * 1-5",
    prompt:
      '围绕关注主题搜集过去 24 小时的最新动态（周一回看整个周末），输出一份有观点的摘要。\n约束：\n- 用 Web 搜索获取信息，交叉核对多个来源后再采信，标注每条信息的来源链接\n- 优先收录有实质内容的进展（发布、研究、政策、重要讨论），过滤营销软文和重复转载\n- 对每条动态给出一句"为什么值得关注"的判断，而不是罗列链接\n- 信息不足或来源存疑时如实说明，不要臆造',
    engine: "claude-code",
    capabilities: ["web", "params"],
  },
  {
    id: "competitor-watch",
    name: "竞品动态追踪",
    description: "每周汇总竞品的产品与市场动态，分析对我们的影响",
    category: "info-radar",
    categoryName: "信息雷达",
    cron: "0 9 * * 1",
    prompt:
      '追踪关注竞品最近一周的动态。\n约束：\n- 用 Web 搜索覆盖产品更新、版本发布、定价变化、市场动作和用户口碑，标注来源\n- 区分官方信息和第三方转述，未经证实的传闻要明确标注\n- 对每条重要动态给出"对我们意味着什么"的分析和建议\n- 没有实质动态时如实说明，不要凑数',
    engine: "claude-code",
    capabilities: ["web", "params"],
  },
  {
    id: "weekly-work-draft",
    name: "周报草稿助手",
    description: "从工作目录的文档和产出物整理本周工作，生成周报草稿",
    category: "office-docs",
    categoryName: "文档与办公",
    cron: "0 16 * * 5",
    prompt:
      '根据工作目录中本周的文档、笔记和产出物变化，整理一份周报草稿。\n约束：\n- 只使用工作目录内有实际修改痕迹的内容作为证据，注明对应文件\n- 按"本周完成 / 进行中 / 下周计划 / 需要协调"组织，语言简洁可直接提交\n- 区分实质进展和例行事务，突出有价值的产出\n- 材料不足以判断的部分留出占位并说明，方便用户补充',
    engine: "claude-code",
  },
  {
    id: "knowledge-freshness",
    name: "知识库保鲜",
    description: "每月体检工作目录文档，找出过期与矛盾内容",
    category: "office-docs",
    categoryName: "文档与办公",
    cron: "0 10 1 * *",
    prompt:
      '体检工作目录中的文档，找出需要更新的内容。\n约束：\n- 检查过期信息（旧日期、失效链接、已废弃的流程或工具）、前后矛盾和重复内容\n- 每个问题都注明文件路径和具体位置，说明判断依据\n- 按"建议更新 / 建议合并 / 建议删除"分类，给出修订建议清单\n- 只输出体检报告，不要直接修改文档',
    engine: "claude-code",
  },
];

export const soloAutomations = signal<SoloAutomationItem[]>([]);
export const automationTemplates = signal<AutomationTemplateItem[]>([...DEFAULT_SOLO_AUTOMATION_TEMPLATES]);

// --- Subscription Usage & Personalization ---
export const subscriptionWindowsByEngine = signal<Record<AgentEngine, SubscriptionUsageWindow[]>>({
  "claude-code": [],
  codex: [],
});
/** The model subagents of Claude Code use; empty leaves it to the agent. */
export const subagentModel = signal("");
export const codexSmartSubagentRouting = signal(false);
export const userSystemPrompt = signal("");
export const memoryEnabled = signal(true);
export const claudeMemoryEnabled = signal(true);
export const codexMemoryEnabled = signal(true);
export const composerSendKey = signal<"enter" | "mod+enter">("enter");
export const notificationsEnabled = signal(true);
export const streamFadeEnabled = signal(true);
/** Upstream useMessageNavRailPreference.ts:20 — defaults to enabled; only non-default override is stored. */
export const messageNavRailEnabled = signal(true);
export const messageNavRailCustomized = signal(false);
/** Upstream HomeUsageDashboard.tsx:44 (`homeUsageDashboard.collapsed`) & useHomeUsageDashboardPreference.ts:17 (`home.usageDashboard.enabled`). */
export const homeUsageDashboardCollapsed = signal(false);
export const homeUsageDashboardEnabled = signal(true);
export const homeUsageDashboardRefreshing = signal(false);

const AUTOMATIONS_SUFFIX = "automations.v1";
const REF_DIRS_SUFFIX = "refDirs.v1";
const MAX_REF_DIRS_PER_WORKSPACE = 10;

export function addReferenceDirForWorkspace(workspaceRootUri: string, dirPath: string): void {
  const cleanRoot = workspaceRootUri.trim();
  const cleanDir = dirPath.trim();
  if (!cleanRoot || !cleanDir) return;
  const map = referenceDirsByWorkspace();
  const prev = map[cleanRoot] ?? [];
  if (prev.includes(cleanDir) || prev.length >= MAX_REF_DIRS_PER_WORKSPACE) return;
  const nextMap = { ...map, [cleanRoot]: [...prev, cleanDir] };
  referenceDirsByWorkspace.set(nextMap);
  const key = scopedStorageKey(REF_DIRS_SUFFIX);
  if (key) {
    void Storage.setItem(key, JSON.stringify(nextMap)).catch((err) =>
      reportSilentError("state.m3Store.refDirs", err),
    );
  }
}

export function removeReferenceDirForWorkspace(workspaceRootUri: string, dirPath: string): void {
  const cleanRoot = workspaceRootUri.trim();
  if (!cleanRoot) return;
  const map = referenceDirsByWorkspace();
  const prev = map[cleanRoot] ?? [];
  const filtered = prev.filter((p) => p !== dirPath);
  const nextMap = { ...map, [cleanRoot]: filtered };
  referenceDirsByWorkspace.set(nextMap);
  const key = scopedStorageKey(REF_DIRS_SUFFIX);
  if (key) {
    void Storage.setItem(key, JSON.stringify(nextMap)).catch((err) =>
      reportSilentError("state.m3Store.refDirsRemove", err),
    );
  }
}

export function persistSoloAutomations(): void {
  const key = scopedStorageKey(AUTOMATIONS_SUFFIX);
  if (!key) return;
  void Storage.setItem(key, JSON.stringify(soloAutomations())).catch((err) => reportSilentError("state.m3Store", err));
}

let automationsHydrationGen = 0;
/** They have been read, even if there are none; not so when reading them failed. */
export const soloAutomationsLoaded = signal(false);

export async function hydrateAutomationsForAccount(owner: string): Promise<void> {
  const gen = ++automationsHydrationGen;
  soloAutomationsLoaded.set(false);
  const key = scopedStorageKey(AUTOMATIONS_SUFFIX, owner);
  if (!key) {
    soloAutomations.set([]);
    return;
  }
  try {
    const raw = await Storage.getItem(key);
    if (gen !== automationsHydrationGen) return;
    if (!raw) {
      soloAutomations.set([]);
      soloAutomationsLoaded.set(true);
      return;
    }
    const parsed = JSON.parse(raw) as SoloAutomationItem[];
    soloAutomations.set(Array.isArray(parsed) ? parsed : []);
    soloAutomationsLoaded.set(Array.isArray(parsed));
  } catch {
    if (gen !== automationsHydrationGen) return;
    soloAutomations.set([]);
  }
}

let personalPrefGeneration = 0;

export function getPersonalPrefGeneration(): number {
  return personalPrefGeneration;
}

export function resetM3PrefsAccountState(): void {
  personalPrefGeneration += 1;
  automationsHydrationGen += 1;
  soloAutomationsLoaded.set(false);
  soloView.set("chat");
  showArchivedSessions.set(false);
  soloSidebarViewMode.set("projects");
  subagentModel.set("");
  codexSmartSubagentRouting.set(false);
  resetComposerEditorBus();
  composerSlashOpen.set(false);
  composerMentionOpen.set(false);
  composerExtraDirsOpen.set(false);
  composerPaletteFocusIndex.set(0);
  addRemoteProjectModalOpen.set(false);
  addRemoteProjectBusy.set(false);
  referenceDirsByWorkspace.set({});
  worktreeEnabled.set(false);
  soloAutomations.set([]);
  subscriptionWindowsByEngine.set({ "claude-code": [], codex: [] });
  userSystemPrompt.set("");
  memoryEnabled.set(true);
  claudeMemoryEnabled.set(true);
  codexMemoryEnabled.set(true);
  composerSendKey.set("enter");
  notificationsEnabled.set(true);
  streamFadeEnabled.set(true);
  messageNavRailEnabled.set(true);
  messageNavRailCustomized.set(false);
  homeUsageDashboardCollapsed.set(false);
  homeUsageDashboardEnabled.set(true);
  homeUsageDashboardRefreshing.set(false);
}

/** User-owned worktree toggle preference (upstream WorktreeChipsRow.tsx:9-13). */
export function setWorktreeEnabledPref(next: boolean): void {
  worktreeEnabled.set(next);
  const storageKey = scopedStorageKey("pref.worktreeEnabled");
  if (storageKey) {
    void Storage.setItem(storageKey, next ? "true" : "false").catch((err) =>
      reportSilentError("state.m3Store.worktreeEnabled", err),
    );
  }
}

/** Upstream HomeUsageDashboard.tsx:44,112-118: per-account persisted collapse flag. */
export function setHomeUsageDashboardCollapsed(next: boolean): void {
  homeUsageDashboardCollapsed.set(next);
  const storageKey = scopedStorageKey("pref.homeUsageDashboard.collapsed");
  if (storageKey) {
    void Storage.setItem(storageKey, next ? "1" : "0").catch((err) =>
      reportSilentError("state.m3Store.homeUsageDashboardCollapsed", err),
    );
  }
}

/** Upstream useHomeUsageDashboardPreference.ts:17,39-47: programmatic per-account enabled toggle (defaults true). */
export function setHomeUsageDashboardEnabled(next: boolean): void {
  homeUsageDashboardEnabled.set(next);
  const storageKey = scopedStorageKey("pref.homeUsageDashboard.enabled");
  if (storageKey) {
    void Storage.setItem(storageKey, next ? "true" : "false").catch((err) =>
      reportSilentError("state.m3Store.homeUsageDashboardEnabled", err),
    );
  }
}

export function loadPersonalPrefsFromStorage(explicitOwner?: string): void {
  const gen = ++personalPrefGeneration;
  const readKey = (k: string) => scopedStorageKey(`pref.${k}`, explicitOwner) ?? `beatrice.pref.${k}`;
  const refDirsKey = scopedStorageKey(REF_DIRS_SUFFIX, explicitOwner);
  if (refDirsKey) {
    void Storage.getItem(refDirsKey)
      .then((raw) => {
        if (gen !== personalPrefGeneration) return;
        if (!raw) {
          referenceDirsByWorkspace.set({});
          return;
        }
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const sanitized: Record<string, string[]> = {};
          if (parsed && typeof parsed === "object") {
            for (const [ws, list] of Object.entries(parsed)) {
              if (ws === "__proto__" || ws === "constructor" || ws === "prototype") continue;
              if (Array.isArray(list)) {
                sanitized[ws] = list
                  .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                  .slice(0, MAX_REF_DIRS_PER_WORKSPACE);
              }
            }
          }
          referenceDirsByWorkspace.set(sanitized);
        } catch {
          referenceDirsByWorkspace.set({});
        }
      })
      .catch((err) => reportSilentError("state.m3Store.loadRefDirs", err));
  } else {
    referenceDirsByWorkspace.set({});
  }
  const readPref = (prefKey: string, apply: (v: string | null) => void) => {
    void Storage.getItem(readKey(prefKey))
      .then((v) => {
        if (gen !== personalPrefGeneration) return;
        apply(v);
      })
      .catch((err) => reportSilentError(`state.m3Store.loadPref.${prefKey}`, err));
  };
  readPref("worktreeEnabled", (v) => worktreeEnabled.set(v === "true"));
  readPref("homeUsageDashboard.collapsed", (v) => homeUsageDashboardCollapsed.set(v === "1"));
  readPref("homeUsageDashboard.enabled", (v) => homeUsageDashboardEnabled.set(v === "false" ? false : true));
  readPref("userPrompt", (v) => userSystemPrompt.set(typeof v === "string" ? v : ""));
  readPref("memoryEnabled", (v) => memoryEnabled.set(v === "false" ? false : true));
  readPref("claudeMemoryEnabled", (v) => claudeMemoryEnabled.set(v === "false" ? false : true));
  readPref("subagentModel", (v) => subagentModel.set(typeof v === "string" ? v : ""));
  readPref("codexMemoryEnabled", (v) => codexMemoryEnabled.set(v === "false" ? false : true));
  readPref("composerSendKey", (v) => composerSendKey.set(v === "mod+enter" ? "mod+enter" : "enter"));
  readPref("notificationsEnabled", (v) => notificationsEnabled.set(v === "false" ? false : true));
  readPref("streamFadeEnabled", (v) => streamFadeEnabled.set(v === "false" ? false : true));
  readPref("messageNavRailEnabled", (v) => {
    if (v === "false") {
      messageNavRailEnabled.set(false);
      messageNavRailCustomized.set(true);
    } else if (v === "true") {
      messageNavRailEnabled.set(true);
      messageNavRailCustomized.set(true);
    } else {
      messageNavRailEnabled.set(true);
      messageNavRailCustomized.set(false);
    }
  });
}

export function setPersonalPref(
  key:
    | "userPrompt"
    | "memoryEnabled"
    | "claudeMemoryEnabled"
    | "codexMemoryEnabled"
    | "subagentModel"
    | "composerSendKey"
    | "notificationsEnabled"
    | "streamFadeEnabled"
    | "messageNavRailEnabled",
  value: string,
): void {
  if (key === "userPrompt") userSystemPrompt.set(value);
  else if (key === "subagentModel") subagentModel.set(value);
  else if (key === "memoryEnabled") memoryEnabled.set(value === "true");
  else if (key === "claudeMemoryEnabled") claudeMemoryEnabled.set(value === "true");
  else if (key === "codexMemoryEnabled") codexMemoryEnabled.set(value === "true");
  else if (key === "composerSendKey" && (value === "enter" || value === "mod+enter")) {
    composerSendKey.set(value);
  } else if (key === "notificationsEnabled") notificationsEnabled.set(value === "true");
  else if (key === "streamFadeEnabled") streamFadeEnabled.set(value === "true");
  else if (key === "messageNavRailEnabled") {
    const enabled = value !== "false";
    messageNavRailEnabled.set(enabled);
    messageNavRailCustomized.set(!enabled);
    const storageKey = scopedStorageKey(`pref.${key}`) ?? `beatrice.pref.${key}`;
    if (enabled) {
      // Upstream Rule 20 (useMessageNavRailPreference.ts:69): resetting to system default removes override key.
      void Storage.removeItem(storageKey).catch((err) => reportSilentError("state.m3Store#3", err));
    } else {
      void Storage.setItem(storageKey, "false").catch((err) => reportSilentError("state.m3Store#4", err));
    }
    return;
  }
  const storageKey =
    scopedStorageKey(`pref.${key}`) ??
    (key === "composerSendKey" || key === "notificationsEnabled" || key === "streamFadeEnabled"
      ? `beatrice.pref.${key}`
      : null);
  if (storageKey) {
    void Storage.setItem(storageKey, value).catch((err) => reportSilentError("state.m3Store#2", err));
  }
}

export function createAutomationAction(input: {
  name: string;
  workspaceUri: string;
  engine: AgentEngine;
  model?: string;
  effort?: string;
  mode: "agent" | "script";
  timeoutSeconds?: number;
  fastMode?: boolean;
  triggerMode?: "automatic" | "manually" | "webhook";
  runOnce?: boolean;
  runSessionMode?: "fresh" | "persistent" | "bound";
  boundSessionId?: string | null;
  boundSessionExists?: boolean;
  silentIfNoop?: boolean;
  cron: string;
  timezone?: string;
  intervalMs?: number;
  webhook?: WebhookWish;
  expiresAt?: number;
  prompt: string;
}): { ok: true } | { ok: false; error: string } {
  const check = validateAutomationConfig(input);
  if (!check.ok) return check;
  const triggerMode = input.triggerMode ?? "automatic";
  const boundId =
    input.mode === "agent" &&
    (input.runSessionMode === "bound" || input.runSessionMode === "persistent") &&
    input.boundSessionId?.trim()
      ? input.boundSessionId.trim()
      : undefined;
  const cleanTimeout =
    input.mode === "script" &&
    typeof input.timeoutSeconds === "number" &&
    Number.isFinite(input.timeoutSeconds) &&
    input.timeoutSeconds > 0
      ? Math.floor(input.timeoutSeconds)
      : undefined;
  const item = withWebhook(undefined, {
    id: `auto-${Date.now()}`,
    name: input.name.trim(),
    workspaceUri: input.workspaceUri,
    engine: check.engine,
    ...(input.mode === "agent" && input.model?.trim() ? { model: input.model.trim() } : {}),
    ...(input.mode === "agent" && input.effort?.trim() ? { effort: input.effort.trim() } : {}),
    mode: input.mode,
    ...(cleanTimeout ? { timeoutSeconds: cleanTimeout } : {}),
    ...(input.mode === "agent" && input.fastMode === true ? { fastMode: true } : {}),
    triggerMode,
    ...(triggerMode === "automatic" && input.runOnce === true ? { runOnce: true } : {}),
    ...(input.mode === "agent" && input.runSessionMode ? { runSessionMode: input.runSessionMode } : {}),
    ...(boundId ? { boundSessionId: boundId } : {}),
    ...(input.mode === "agent" && input.silentIfNoop === true ? { silentIfNoop: true } : {}),
    cron: input.cron.trim(),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(triggerMode === "automatic" && input.intervalMs !== undefined
      ? { intervalMs: input.intervalMs, intervalFrom: Date.now() }
      : {}),
    ...(input.webhook ? { webhook: input.webhook } : {}),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    prompt: input.prompt.trim(),
    enabled: true,
    lastRunAt: "未执行",
  });
  soloAutomations.update((prev) => [item, ...prev]);
  persistSoloAutomations();
  return { ok: true };
}
