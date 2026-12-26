/**
 * [INPUT]:  User triggers for Settings navigation, Solo session goals, and engine/model/permission/plan/effort/fast controls.
 * [OUTPUT]: Settings navigation, Goal CRUD, and Solo session runtime control mutations re-exported by `soloWorkspaceCoreActions.ts`.
 * [POS]:    `src/state/app/`.
 */
import { inMainShown, inMainWindow } from "../windowState";
import { closeLiveAgent, setLivePermissionMode, setLivePlanMode } from "../../agent/agentManager";
import { invalidateSpaceShareLinksRequests } from "../teamP2Store";
import { loadSpaceSettingsP1Action } from "../teamP1Store";
import {
  getSpaceInviteUrlSpaceId,
  invalidateSpaceInviteUrl,
  invalidateSpaceSettingsRequests,
  loadRealTeamSpaceSettings,
  spaceSettingsTab,
  type TeamSpaceSettingsTab,
} from "../teamSpaceSettingsStore";
import { refreshSubscriptionQuotasAction } from "../p2NodeStore";
import { loadSpaceChannelsAction } from "../teamChannelsStore";
import { setNodeSessionEngine } from "../../transport/nodeClient";
import { reportSilentError } from "../diagnosticsStore";
import { getPreviousNonPlanPermissionMode, rememberNonPlanPermissionMode, setSessionFavoriteAnchor } from "../modelPrefsStore";
import { normalizeSessionControlsForEngine, planModeExitTarget } from "../models/composerControlsModel";
import { DEFAULT_GOAL_LIMITS, type GoalLimitValues } from "../models/goalPlanModel";
import { messageCount } from "../messageStore";
import type {
  AgentEngine,
  PermissionMode,
  SoloGoalInfo,
  SoloGoalStatus,
  SoloSessionItem,
} from "../../transport/types";
import {
  type SettingsTabId,
  activeSession,
  activeSpace,
  activeSpaceId,
  appMode,
  capabilitiesByEngine,
  connectionMode,
  credentials,
  messagesBySession,
  refreshCurrentCredentials,
  sessions,
  settingsOpen,
  settingsScope,
  settingsSpaceId,
  settingsTab,
  spaces,
  syncRealPersistence,
} from "./coreSignals";
import { invalidateSessionHistoryHydration } from "./soloSessionHistory";

export function openSettingsAt(
  tab: SettingsTabId,
  opts?: { preserveSpaceContext?: boolean; spaceId?: string | null },
): void {
  if (opts?.spaceId !== undefined) {
    if (settingsSpaceId() !== opts.spaceId) {
      invalidateSpaceSettingsRequests({ clearData: false });
      invalidateSpaceShareLinksRequests({ clearData: false, nextSpaceId: opts.spaceId ?? undefined });
    }
    settingsSpaceId.set(opts.spaceId);
  } else if (!opts?.preserveSpaceContext) {
    if (settingsSpaceId() !== null) {
      invalidateSpaceSettingsRequests({ clearData: false });
      invalidateSpaceShareLinksRequests({ clearData: false });
    }
    settingsSpaceId.set(null);
  }
  settingsScope.set("app");
  settingsTab.set(tab);
  const mode = connectionMode();
  const creds = credentials();
  if (tab === "usage") {
    void refreshSubscriptionQuotasAction(mode, creds, false, refreshCurrentCredentials).catch((err) =>
      reportSilentError("settings.refreshSubQuotas", err),
    );
  }
  settingsOpen.set(true);
}

/**
 * Handles HTTP 404 / 403 / guest downgrade reported for the currently attached Team space in Settings:
 * strips space context, returns to App Settings, and invalidates in-flight space loads without
 * touching a different space if the user has already switched away.
 */
export function handleInaccessibleSettingsSpace(failedSpaceId: string): void {
  if (!failedSpaceId || settingsSpaceId() !== failedSpaceId) return;
  invalidateSpaceSettingsRequests({ clearData: false });
  invalidateSpaceShareLinksRequests({ clearData: true });
  invalidateSpaceInviteUrl({ clearData: true });
  settingsSpaceId.set(null);
  if (settingsScope() === "team") {
    settingsScope.set("app");
  }
}

/**
 * Opens unified Settings attached to an explicit Team space (mirrors upstream Electron
 * `/settings?space=<spaceId>&team=<tab>`). If the space is missing, inaccessible, or guest,
 * clears space context and lands cleanly in App Settings instead of falling back to `spaces()[0]`.
 */
export function openTeamSpaceSettings(
  spaceId: string,
  tab: TeamSpaceSettingsTab = "general",
): boolean {
  if (!inMainWindow()) return inMainShown(() => openTeamSpaceSettings(spaceId, tab));
  const target = spaces().find((s) => s.id === spaceId) ?? null;
  if (!target || target.role === "guest") {
    openSettingsAt("general", { spaceId: null });
    return false;
  }
  const prevSpaceId = settingsSpaceId() || activeSpaceId();
  const switchingSpace = Boolean(prevSpaceId && prevSpaceId !== target.id);
  // Invalidate prior share-link & invite requests and immediately drop stale cross-space cache
  // without re-triggering full workspace network loads (`switchActiveSpace`).
  invalidateSpaceShareLinksRequests({ clearData: switchingSpace, nextSpaceId: target.id });
  invalidateSpaceInviteUrl({
    clearData: switchingSpace || (getSpaceInviteUrlSpaceId() !== null && getSpaceInviteUrlSpaceId() !== target.id),
    nextSpaceId: target.id,
  });
  settingsSpaceId.set(target.id);
  settingsScope.set("team");
  spaceSettingsTab.set(tab);
  if (activeSpaceId() !== target.id) {
    activeSpaceId.set(target.id);
  }
  settingsOpen.set(true);
  if (connectionMode() === "real" && credentials()) {
    const creds = credentials()!;
    void loadRealTeamSpaceSettings(creds, target.id, refreshCurrentCredentials, {
      expectedSpaceContext: "settings",
      onInaccessible: (failedId) => handleInaccessibleSettingsSpace(failedId),
    });
    // For every page: which one is opened next is not asked about again.
    void loadSpaceSettingsP1Action("real", creds, target.id, refreshCurrentCredentials, {
      expectedSpaceContext: "settings",
    });
    if (tab === "channels") {
      void loadSpaceChannelsAction("real", creds, target.id, refreshCurrentCredentials, {
        expectedSpaceContext: "settings",
      });
    }
  }
  return true;
}

/**
 * Context-aware settings entry (mirrors upstream Electron `useSettingsPath()`):
 * - In Team mode with an accessible non-guest space -> opens that space's unified Settings.
 * - In Solo mode, Guest space, or without an active space -> opens App Settings with NO space context.
 */
export function openContextSettings(defaultAppTab?: SettingsTabId): void {
  const sp = activeSpace();
  if (appMode() === "team" && sp && sp.role !== "guest") {
    openTeamSpaceSettings(sp.id, "general");
    return;
  }
  openSettingsAt(defaultAppTab ?? settingsTab());
}

export function closeSettings(): void {
  if (inMainWindow()) {
    invalidateSpaceSettingsRequests({ clearData: false });
    invalidateSpaceShareLinksRequests({ clearData: false });
  }
  settingsOpen.set(false);
  settingsScope.set("app");
  settingsSpaceId.set(null);
}

export type GoalChange = "set" | "updated" | "resumed" | "paused" | "cleared";
let goalChanged: (sessionId: string, change: GoalChange) => void = () => {};
/** Who works towards the goals of tasks (`goals.ts`). */
export function onGoalChange(listener: typeof goalChanged): void {
  goalChanged = listener;
}

export function isGoalOverBudget(goal: SoloGoalInfo): boolean {
  return (
    (goal.maxTurns != null && (goal.turnsUsed ?? 0) >= goal.maxTurns) ||
    (goal.budgetTokens != null && (goal.tokensUsed ?? 0) >= goal.budgetTokens)
  );
}

export function setSessionGoal(
  sessionId: string,
  objective: string | null,
  status: SoloGoalStatus = "active",
  limits?: Partial<GoalLimitValues>,
): void {
  const now = Date.now();
  sessions.set(
    sessions().map((s) => {
      if (s.id !== sessionId) return s;
      const clean = objective?.trim() ?? "";
      if (!clean) {
        return { ...s, goal: null, updatedAt: now };
      }
      const prev = s.goal;
      const sameObjective = prev?.objective === clean;
      return {
        ...s,
        goal: {
          objective: clean,
          status,
          updatedAt: now,
          startedAt: sameObjective ? (prev?.startedAt ?? now) : now,
          turnsUsed: sameObjective ? (prev?.turnsUsed ?? 0) : 0,
          tokensUsed: sameObjective ? (prev?.tokensUsed ?? 0) : 0,
          maxTurns:
            limits && "maxTurns" in limits
              ? (limits.maxTurns ?? null)
              : (prev?.maxTurns ?? DEFAULT_GOAL_LIMITS.maxTurns),
          budgetTokens:
            limits && "budgetTokens" in limits
              ? (limits.budgetTokens ?? null)
              : (prev?.budgetTokens ?? DEFAULT_GOAL_LIMITS.budgetTokens),
          noProgressLimit:
            limits && "noProgressLimit" in limits
              ? (limits.noProgressLimit ?? null)
              : (prev?.noProgressLimit ?? DEFAULT_GOAL_LIMITS.noProgressLimit),
          usageResetAt: status === "usageLimited" ? (prev?.usageResetAt ?? null) : null,
          lastReason: status === "active" ? null : (prev?.lastReason ?? null),
        },
        updatedAt: now,
      };
    }),
  );
  syncRealPersistence(sessionId);
  goalChanged(sessionId, objective?.trim() ? "set" : "cleared");
}

export function updateSessionGoal(
  sessionId: string,
  patch: {
    objective?: string;
    maxTurns?: number | null;
    budgetTokens?: number | null;
    noProgressLimit?: number | null;
  },
): void {
  const now = Date.now();
  const before = sessions().find((s) => s.id === sessionId)?.goal;
  const objective = patch.objective === undefined ? before?.objective : patch.objective.trim();
  if (!before || !objective) return;
  const goal: SoloGoalInfo = {
    ...before,
    objective,
    maxTurns: "maxTurns" in patch ? (patch.maxTurns ?? null) : (before.maxTurns ?? null),
    budgetTokens: "budgetTokens" in patch ? (patch.budgetTokens ?? null) : (before.budgetTokens ?? null),
    noProgressLimit:
      "noProgressLimit" in patch
        ? (patch.noProgressLimit ?? null)
        : (before.noProgressLimit ?? DEFAULT_GOAL_LIMITS.noProgressLimit),
    updatedAt: now,
  };
  const over = isGoalOverBudget(goal);
  const renamed = objective !== before.objective;
  // A goal is taken up again by new words for it, or by room for what had stopped it.
  const resumes =
    !over &&
    (before.status === "budgetLimited" || (renamed && ["paused", "blocked", "usageLimited"].includes(before.status)));
  if (resumes) Object.assign(goal, { status: "active", lastReason: null, usageResetAt: null });
  else if (over && before.status === "active") {
    Object.assign(goal, { status: "budgetLimited", lastReason: "budget limit lowered below current usage" });
  }
  sessions.set(sessions().map((s) => (s.id === sessionId ? { ...s, goal, updatedAt: now } : s)));
  syncRealPersistence(sessionId);
  if (renamed) goalChanged(sessionId, "updated");
  else if (resumes) goalChanged(sessionId, "resumed");
}

export function pauseSessionGoal(sessionId: string): void {
  const now = Date.now();
  sessions.set(
    sessions().map((s) =>
      s.id === sessionId && s.goal && (s.goal.status === "active" || s.goal.status === "usageLimited")
        ? {
            ...s,
            goal: { ...s.goal, status: "paused", usageResetAt: null, lastReason: "paused by user", updatedAt: now },
            updatedAt: now,
          }
        : s,
    ),
  );
  syncRealPersistence(sessionId);
  goalChanged(sessionId, "paused");
}

export function resumeSessionGoal(sessionId: string): void {
  const now = Date.now();
  sessions.set(
    sessions().map((s) =>
      s.id === sessionId &&
      s.goal &&
      (s.goal.status === "paused" || s.goal.status === "blocked" || s.goal.status === "usageLimited")
        ? {
            ...s,
            goal: {
              ...s.goal,
              status: "active",
              lastReason: null,
              usageResetAt: null,
              updatedAt: now,
            },
            updatedAt: now,
          }
        : s,
    ),
  );
  syncRealPersistence(sessionId);
  goalChanged(sessionId, "resumed");
}

/** The session a setting is for: the one named, else the open one. */
function settingsTarget(sessionId: string | undefined): SoloSessionItem | null {
  return sessionId === undefined ? activeSession() : (sessions().find((s) => s.id === sessionId) ?? null);
}

export function setSessionEffort(effort: string, sessionId?: string): void {
  const sess = settingsTarget(sessionId);
  if (!sess) return;
  sessions.set(sessions().map((s) => (s.id === sess.id ? { ...s, effort } : s)));
  syncRealPersistence(sess.id);
}

export function setSessionFastMode(enabled: boolean, sessionId?: string): void {
  const sess = settingsTarget(sessionId);
  if (!sess) return;
  sessions.set(sessions().map((s) => (s.id === sess.id ? { ...s, fastMode: enabled } : s)));
  syncRealPersistence(sess.id);
}

/** Ids given by one engine mean nothing to the other, so they must not be used to cut its conversation. */
function forgetRemoteMessageIds(sessionId: string): void {
  const list = messagesBySession()[sessionId];
  if (!list) return;
  messagesBySession.set({
    ...messagesBySession(),
    [sessionId]: list.map((m) => (m.remoteUuid ? { ...m, remoteUuid: undefined } : m)),
  });
}

/** What stays of the conversation when another engine is chosen; nothing is lost if the choice is taken back before anything was sent. */
function engineFields(sess: SoloSessionItem, engine: AgentEngine): Partial<SoloSessionItem> {
  const talked = messageCount(sess.id) > 0;
  const ranWith = sess.ranWith ?? (talked ? { engine: sess.engine, model: sess.model } : undefined);
  if (engine === sess.engine) return ranWith ? { ranWith } : {};
  if (ranWith?.engine === engine) return { resumeId: ranWith.resumeId, pendingBranch: null, ranWith };
  return {
    resumeId: undefined,
    pendingBranch: null,
    ...(ranWith
      ? { ranWith: ranWith.engine === sess.engine ? { ...ranWith, resumeId: sess.resumeId } : ranWith }
      : {}),
  };
}

export function setSessionEngine(engine: AgentEngine): void {
  const sess = activeSession();
  if (!sess || sess.engine === engine) return;
  const normalized = normalizeSessionControlsForEngine({
    prevPermissionMode: sess.permissionMode,
    prevEffort: sess.effort,
    prevFastMode: sess.fastMode,
    targetEngine: engine,
    capabilities: capabilitiesByEngine()[engine],
  });
  sessions.set(
    sessions().map((item) =>
      item.id === sess.id
        ? {
            ...item,
            engine,
            model: normalized.model,
            permissionMode: normalized.permissionMode,
            effort: normalized.effort,
            fastMode: normalized.fastMode,
            ...engineFields(item, engine),
            updatedAt: Date.now(),
          }
        : item,
    ),
  );
  setSessionFavoriteAnchor(sess.id, null);
  forgetRemoteMessageIds(sess.id);
  invalidateSessionHistoryHydration(sess.id);
  syncRealPersistence(sess.id);
  void closeLiveAgent(sess.id);
  if (connectionMode() === "real" && sess.serverSessionId && credentials()) {
    void setNodeSessionEngine(credentials()!, sess.serverSessionId, engine, refreshCurrentCredentials).catch((err) =>
      reportSilentError("solo.setSessionEngine", err),
    );
  }
}

export function setSessionModel(model: string, sessionId?: string): void {
  const sess = settingsTarget(sessionId);
  if (!sess || !model.trim()) return;
  sessions.set(
    sessions().map((item) =>
      item.id === sess.id
        ? { ...item, ...engineFields(item, item.engine), model: model.trim(), updatedAt: Date.now() }
        : item,
    ),
  );
  syncRealPersistence(sess.id);
}

/** Atomically applies an engine + model + effort + fast + favoriteAnchor selection on the active session. */
export function applyUnifiedSessionModelSelection(args: {
  engine: AgentEngine;
  model: string;
  effort?: string | null;
  fastMode?: boolean;
  favoriteUid?: string | null;
  sessionId?: string;
}): void {
  const sess = settingsTarget(args.sessionId);
  const nextModel = args.model.trim();
  if (!sess || !nextModel) return;
  const engineChanged = sess.engine !== args.engine;
  const normalized = normalizeSessionControlsForEngine({
    prevPermissionMode: sess.permissionMode,
    prevEffort: args.effort !== undefined ? (args.effort ?? undefined) : sess.effort,
    prevFastMode: args.fastMode !== undefined ? args.fastMode : sess.fastMode,
    targetEngine: args.engine,
    capabilities: capabilitiesByEngine()[args.engine],
    targetModel: nextModel,
  });
  sessions.set(
    sessions().map((item) =>
      item.id === sess.id
        ? {
            ...item,
            engine: args.engine,
            model: nextModel,
            permissionMode: normalized.permissionMode,
            ...(args.effort !== undefined
              ? { effort: args.effort ?? undefined }
              : engineChanged
                ? { effort: normalized.effort }
                : {}),
            ...(args.fastMode !== undefined
              ? { fastMode: args.fastMode }
              : engineChanged
                ? { fastMode: normalized.fastMode }
                : {}),
            ...engineFields(item, args.engine),
            updatedAt: Date.now(),
          }
        : item,
    ),
  );
  if (args.favoriteUid !== undefined) {
    setSessionFavoriteAnchor(sess.id, args.favoriteUid);
  }
  syncRealPersistence(sess.id);
  if (engineChanged) {
    forgetRemoteMessageIds(sess.id);
    invalidateSessionHistoryHydration(sess.id);
    void closeLiveAgent(sess.id);
    if (connectionMode() === "real" && sess.serverSessionId && credentials()) {
      void setNodeSessionEngine(credentials()!, sess.serverSessionId, args.engine, refreshCurrentCredentials).catch(
        (err) => reportSilentError("solo.applyUnifiedSessionEngine", err),
      );
    }
  }
}

export function setSessionPermissionMode(permissionMode: PermissionMode, sessionId?: string): void {
  const sess = settingsTarget(sessionId);
  if (!sess) return;
  const normalizedMode: PermissionMode =
    sess.engine === "codex" && (permissionMode === "acceptEdits" || permissionMode === "plan")
      ? "default"
      : permissionMode;
  if (normalizedMode === "plan" && sess.permissionMode !== "plan") {
    rememberNonPlanPermissionMode(sess.id, sess.permissionMode);
  } else if (normalizedMode !== "plan") {
    rememberNonPlanPermissionMode(sess.id, normalizedMode);
  }
  sessions.set(
    sessions().map((item) =>
      item.id === sess.id ? { ...item, permissionMode: normalizedMode, updatedAt: Date.now() } : item,
    ),
  );
  syncRealPersistence(sess.id);
  if (connectionMode() === "real") {
    void setLivePermissionMode(sess.id, normalizedMode);
  }
}

export function toggleSessionPlanMode(next?: boolean, sessionId?: string): boolean {
  const sess = settingsTarget(sessionId);
  if (!sess) return false;
  const cap = capabilitiesByEngine()[sess.engine];
  if (cap && cap.planModeSupported === false) return false;
  const inPlan = Boolean(sess.planModeEnabled) || sess.permissionMode === "plan";
  const target = next ?? !inPlan;
  if (!target) {
    exitPlanMode(sess.id);
    return true;
  }
  // Upstream ChatInput.tsx:508-516, claude-code/index.ts:6825-6894, codex/index.ts:13737-13752:
  // Plan Mode (`planModeEnabled`) is strictly orthogonal to `permissionMode` across BOTH
  // Claude Code and Codex. Arming Plan Mode preserves the user's underlying `permissionMode`
  // while instructing Claude runtime to run SDK `plan` mode (deferring underlying permission
  // wire changes until disarm) and Codex runtime to attach `collaborationMode.mode = "plan"`.
  sessions.set(
    sessions().map((item) =>
      item.id === sess.id ? { ...item, planModeEnabled: true, updatedAt: Date.now() } : item,
    ),
  );
  syncRealPersistence(sess.id);
  if (connectionMode() === "real") {
    void setLivePlanMode(sess.id, true);
  }
  return true;
}

export function exitPlanMode(sessionId?: string): void {
  const sess = settingsTarget(sessionId);
  if (!sess) return;
  const hadLegacyPlanPerm = sess.permissionMode === "plan";
  if (sess.planModeEnabled) {
    sessions.set(
      sessions().map((item) =>
        item.id === sess.id ? { ...item, planModeEnabled: false, updatedAt: Date.now() } : item,
      ),
    );
    syncRealPersistence(sess.id);
    if (connectionMode() === "real") {
      void setLivePlanMode(sess.id, false);
    }
  }
  if (!hadLegacyPlanPerm) return;
  const prev = getPreviousNonPlanPermissionMode(sess.id) as PermissionMode | null;
  const target = planModeExitTarget(prev, sess.engine);
  setSessionPermissionMode(target, sess.id);
}
