/**
 * [INPUT]:  Deferred Demo fixture payloads (`mockScenario.ts`) and domain store seeders.
 * [OUTPUT]: `enterDemoMode()` and `seedDemoM3State()` isolated from `authLifecycle.ts` and `m3Store.ts`
 *           so production startup never loads `mockScenario.ts` (40 KB) or Demo seed data eagerly.
 * [POS]:    `src/state/app/` (lazy-split target loaded only on test/host `enterDemo`).
 */
import { isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { registerDemoRuntimeData } from "../../transport/demoDefaults";
import {
  DEMO_CAPABILITIES,
  DEMO_CREDENTIALS,
  DEMO_ERROR_RETRY_TEXT,
  DEMO_FILE_CONTENTS,
  DEMO_FS_TREE,
  DEMO_INITIAL_MESSAGES,
  DEMO_PENDING_PLAN_TEXT,
  DEMO_PERSONAL_SKILLS,
  DEMO_PLAN_TODOS,
  DEMO_PLUGINS_BY_ENGINE,
  DEMO_QUOTA,
  DEMO_REVIEW_EVIDENCE,
  DEMO_SAVEPOINTS,
  DEMO_SESSIONS,
  DEMO_SOLO_AUTOMATIONS,
  DEMO_SSH_HOSTS,
  DEMO_STREAM_REPLY,
  DEMO_TEAM_INBOX,
  DEMO_TEAM_ISSUES,
  DEMO_TEAM_SPACES,
  DEMO_WORKSPACES,
} from "../../transport/mockScenario";
import type { SoloMessage } from "../../transport/types";
import { setLiveSessionError } from "../chatBannersStore";
import { composerAttachments } from "../composerDraftStore";
import { recordClientLog } from "../diagnosticsStore";
import {
  codexSmartSubagentRouting,
  personalSkills,
  pluginsByEngine,
  savepointPreview,
  savepointsBySession,
  showArchivedSessions,
  soloAutomations,
  soloSidebarViewMode,
  soloView,
  subagentModel,
  subscriptionWindowsByEngine,
  worktreeBranch,
  worktreeBranchesCurrent,
  worktreeBranchesFailed,
  worktreeBranchesList,
  worktreeBranchesLoading,
  worktreeCreatingBranch,
  worktreeDetectData,
  worktreeDetectLoading,
  worktreeEligible,
  worktreeEnabled,
} from "../m3Store";
import { resetMessages } from "../messageStore";
import { restoreDetachedSidebarWindowIfNeeded } from "../models/sidebarWindowModel";
import { seedDemoP2NodeState } from "../p2NodeStore";
import { resetRightSidebarExtrasDemo } from "../rightSidebarExtrasStore";
import { seedDemoWaveDState } from "../settingsWaveDStore";
import {
  errorRetryTextBySession,
  pendingPlanBySession,
  todosBySession,
} from "../soloInteractionStore";
import { seedDemoTaskTags } from "../taskTagsStore";
import { seedDemoTeamDomain } from "../teamDemoSeed";
import { loadIssueP1DetailsAction, seedDemoTeamP1State } from "../teamP1Store";
import { seedDemoTeamP2State } from "../teamP2Store";
import { seedDemoTeamSpaceSettings } from "../teamSpaceSettingsStore";
import { seedDemoTeamWaveC } from "../teamWaveCStore";
import {
  activeIssueId,
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  authError,
  bumpAuthEpoch,
  capabilitiesByEngine,
  clearTimers,
  connectionMode,
  credentials,
  credentialStoreUnavailable,
  filesDirPath,
  filesEntries,
  gitStatusFiles,
  issuesById,
  loginPassword,
  offlineFallbackCreds,
  quotaStatus,
  resetAccountScopedStores,
  reviewEvidence,
  selectedFileContent,
  selectedFilePath,
  sessions,
  signedOutReason,
  spaces,
  sshHosts,
  teamError,
  teamInbox,
  workspaces,
} from "./coreSignals";

export function seedDemoM3State(): void {
  soloView.set("chat");
  showArchivedSessions.set(false);
  soloSidebarViewMode.set("projects");
  subagentModel.set("");
  codexSmartSubagentRouting.set(false);
  composerAttachments.set([]);
  worktreeEnabled.set(false);
  worktreeBranch.set("main");
  worktreeBranchesList.set(["main", "feat/nsh-parity", "release/v0.2"]);
  worktreeBranchesCurrent.set("main");
  worktreeBranchesLoading.set(false);
  worktreeBranchesFailed.set(false);
  worktreeDetectLoading.set(false);
  worktreeDetectData.set({
    gitInstalled: true,
    isGitRepo: true,
    isInsideWorktree: false,
    currentBranch: "main",
    repoRoot: "awb://beatrice-client-nsh",
  });
  worktreeCreatingBranch.set(null);
  worktreeEligible.set(true);
  savepointsBySession.set({ ...DEMO_SAVEPOINTS });
  savepointPreview.set(null);
  pluginsByEngine.set({
    "claude-code": [...DEMO_PLUGINS_BY_ENGINE["claude-code"]],
    codex: [...DEMO_PLUGINS_BY_ENGINE.codex],
  });
  personalSkills.set([...DEMO_PERSONAL_SKILLS]);
  soloAutomations.set([...DEMO_SOLO_AUTOMATIONS]);
  subscriptionWindowsByEngine.set({
    "claude-code": [
      { label: "5 小时窗口", utilization: 24, resetsAt: "2 小时后重置" },
      { label: "7 天窗口", utilization: 18, resetsAt: "5 天后重置" },
    ],
    codex: [{ label: "Codex 5 小时窗口", utilization: 12, resetsAt: "3 小时后重置" }],
  });
}

export function enterDemoMode(): void {
  registerDemoRuntimeData({
    fileContents: DEMO_FILE_CONTENTS,
    fsTree: DEMO_FS_TREE,
    reviewEvidence: DEMO_REVIEW_EVIDENCE,
    streamReply: DEMO_STREAM_REPLY,
  });
  bumpAuthEpoch();
  clearTimers();
  resetAccountScopedStores();
  loginPassword.set("");
  credentialStoreUnavailable.set(false);
  offlineFallbackCreds.set(null);
  authError.set(null);
  signedOutReason.set(null);
  connectionMode.set("demo");
  credentials.set({ ...DEMO_CREDENTIALS });
  restoreDetachedSidebarWindowIfNeeded(isDesktopWindowAvailable);
  recordClientLog("info", "auth", "Entered local interactive demo mode");
  capabilitiesByEngine.set({
    "claude-code": DEMO_CAPABILITIES["claude-code"],
    codex: DEMO_CAPABILITIES.codex,
  });
  quotaStatus.set({ ...DEMO_QUOTA });
  sshHosts.set([...DEMO_SSH_HOSTS]);
  reviewEvidence.set({ ...DEMO_REVIEW_EVIDENCE });
  filesDirPath.set("");
  filesEntries.set([...DEMO_FS_TREE[""]]);
  selectedFilePath.set("nsh.json");
  selectedFileContent.set(DEMO_FILE_CONTENTS["nsh.json"]);

  // Keep Demo mode strictly in memory so it never pollutes real account SQLite persistence.
  const nextWorkspaces = [...DEMO_WORKSPACES];
  const nextSessions = [...DEMO_SESSIONS];
  const initialMap: Record<string, SoloMessage[]> = {};

  for (const s of nextSessions) {
    initialMap[s.id] = DEMO_INITIAL_MESSAGES.filter((m) => m.sessionId === s.id);
  }

  workspaces.set(nextWorkspaces);
  activeWorkspaceId.set(nextWorkspaces[0].id);
  sessions.set(nextSessions);
  activeSessionId.set(nextSessions[0].id);
  resetMessages(initialMap);

  spaces.set([...DEMO_TEAM_SPACES]);
  activeSpaceId.set(DEMO_TEAM_SPACES[0].id);
  seedDemoTeamDomain(DEMO_TEAM_SPACES[0].id);
  seedDemoTeamSpaceSettings(DEMO_TEAM_SPACES[0].id);
  seedDemoTeamWaveC();
  seedDemoTeamP1State();
  seedDemoTeamP2State();
  seedDemoP2NodeState();
  seedDemoTaskTags();
  seedDemoWaveDState();
  teamInbox.set([...DEMO_TEAM_INBOX]);
  issuesById.set({ ...DEMO_TEAM_ISSUES });
  activeIssueId.set(DEMO_TEAM_INBOX[0].issue_id);
  void loadIssueP1DetailsAction("demo", null, DEMO_TEAM_INBOX[0].issue_id);
  teamError.set(null);
  seedDemoM3State();
  resetRightSidebarExtrasDemo();
  gitStatusFiles.set([
    { path: "src/agent/codexRuntime.ts", kind: "added" },
    { path: "src/transport/wsAdapter.ts", kind: "modified" },
  ]);
  pendingPlanBySession.set({
    "sess-demo-plan": {
      requestId: "req-demo-plan-1",
      sessionId: "sess-demo-plan",
      plan: DEMO_PENDING_PLAN_TEXT,
      editedPlan: DEMO_PENDING_PLAN_TEXT,
      planFilePath: ".beatrice/plan-m2.md",
      viewerState: "half",
      lastExpandedState: "half",
      feedbackDraft: "",
      previousPermissionMode: "default",
      status: "pending",
      isDemo: true,
    },
  });
  todosBySession.set({
    "sess-demo-plan": {
      items: DEMO_PLAN_TODOS.map((item) => ({ ...item })),
      source: "todo_write",
      sealed: false,
      expanded: false,
    },
  });
  errorRetryTextBySession.set({
    "sess-demo-error": DEMO_ERROR_RETRY_TEXT,
  });
  setLiveSessionError("sess-demo-error", {
    message:
      'API Error: 504 Gateway Timeout {"error":{"message":"Execution node gateway timed out while syncing snapshot. Check status at https://status.example.com/incident/42 (token=sk-live-secret-99887766)."}}',
    retryText: DEMO_ERROR_RETRY_TEXT,
    queuedSendRecovery: false,
  });
}
