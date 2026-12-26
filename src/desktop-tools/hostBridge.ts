/**
 * [INPUT]:  Concrete L4 state/app capabilities registered once by `src/state/desktopToolsHost.ts`.
 * [OUTPUT]: Strictly typed `DesktopToolsHost` inversion bridge (`registerDesktopToolsHost`, `desktopToolsHost`) so
 *           L5 `src/desktop-tools/*` invokes L4 `src/state/*` with zero reverse-layer runtime imports.
 * [POS]:    `src/desktop-tools/` (L5 leaf).
 */
import type { patchAutomation, removeAutomation, runAutomationNow } from "../state/app/automationActions";
import type {
  capabilitiesByEngine,
  connectionMode,
  credentials,
  ensureRightSidebarVisible,
  firstMessageAt,
  loadedMessages,
  messageCount,
  messagesBySession,
  readAhead,
  refreshCurrentCredentials,
  sessionWorkdir,
  sessions,
  syncRealPersistence,
  tasksContaining,
  workspaces,
} from "../state/app/coreSignals";
import type { modelIdsOf, orcaRuntime } from "../state/app/soloLaunchSettings";
import type {
  isSessionActivelyStreaming,
  resumeQueuedDrain,
  sendSoloMessage,
  steerActiveTurn,
  steerQueuedMessageAction,
  stopStreaming,
} from "../state/app/soloTurnActions";
import type { archiveSoloSession, renameSession } from "../state/app/workspaceActions";
import type { checkComputerDriver } from "../state/computerDriverStore";
import type { askAboutFeedback } from "../state/feedbackDraftStore";
import type { createAutomationAction, soloAutomations } from "../state/m3Store";
import type { ensureModelCatalog } from "../state/modelCatalogStore";
import type { whereTaskIsOpen } from "../state/openTask";
import type { formatOrcaMessage, readOrcaMessage } from "../state/orcaMessages";
import type {
  archiveOrcaWorker,
  createOrcaWorkerWithRuntime,
  endOrcaTeam,
  focusOrcaWorker,
  isOrcaWorkerSession,
  orcaTeamsByLead,
  orcaWorkerCreationPrefs,
  orcaWorkerHardLimit,
  orcaWorkers,
  saveOrcaWorkerCreationPrefs,
  startOrcaTeam,
  updateOrcaWorkerIdentity,
  updateWorkerById,
  validateOrcaWorktreeName,
  workersForLead,
} from "../state/orcaStore";
import type { onOrcaReport, replaceOrcaTurn, sendToOrcaWorkerWithRuntime } from "../state/orcaTurns";
import type {
  assertPreRunHookCommandSyntax,
  classifyPreRunHookExit,
  nextIntervalAt,
  runOfTurn,
  schedulerPreRunHooks,
  schedulerRuns,
  setRunAttention,
  setSchedulePreRunHook,
} from "../state/schedulerHostStore";
import type { customMcpServers, removeCustomMcpServer, saveCustomMcpServer } from "../state/settingsP1Store";
import type {
  enqueueFollowUpMessage,
  queuePausedBySession,
  queuedMessagesBySession,
} from "../state/soloInteractionStore";
import type {
  createTaskTag,
  sessionTagIds,
  tagsForSession,
  taskTags,
  toggleSessionTag,
} from "../state/taskTagsStore";

export interface DesktopToolsHost {
  // computerDriverStore
  checkComputerDriver: typeof checkComputerDriver;
  // settingsP1Store
  customMcpServers: typeof customMcpServers;
  removeCustomMcpServer: typeof removeCustomMcpServer;
  saveCustomMcpServer: typeof saveCustomMcpServer;
  // feedbackDraftStore
  askAboutFeedback: typeof askAboutFeedback;
  // openTask / modelCatalog / taskTags
  whereTaskIsOpen: typeof whereTaskIsOpen;
  ensureModelCatalog: typeof ensureModelCatalog;
  createTaskTag: typeof createTaskTag;
  sessionTagIds: typeof sessionTagIds;
  tagsForSession: typeof tagsForSession;
  taskTags: typeof taskTags;
  toggleSessionTag: typeof toggleSessionTag;
  // m3Store / schedulerHostStore / automationActions
  createAutomationAction: typeof createAutomationAction;
  soloAutomations: typeof soloAutomations;
  patchAutomation: typeof patchAutomation;
  removeAutomation: typeof removeAutomation;
  runAutomationNow: typeof runAutomationNow;
  assertPreRunHookCommandSyntax: typeof assertPreRunHookCommandSyntax;
  classifyPreRunHookExit: typeof classifyPreRunHookExit;
  nextIntervalAt: typeof nextIntervalAt;
  runOfTurn: typeof runOfTurn;
  schedulerPreRunHooks: typeof schedulerPreRunHooks;
  schedulerRuns: typeof schedulerRuns;
  setRunAttention: typeof setRunAttention;
  setSchedulePreRunHook: typeof setSchedulePreRunHook;
  // soloInteractionStore
  enqueueFollowUpMessage: typeof enqueueFollowUpMessage;
  queuePausedBySession: typeof queuePausedBySession;
  queuedMessagesBySession: typeof queuedMessagesBySession;
  // orcaMessages / orcaTurns / orcaStore
  formatOrcaMessage: typeof formatOrcaMessage;
  readOrcaMessage: typeof readOrcaMessage;
  onOrcaReport: typeof onOrcaReport;
  replaceOrcaTurn: typeof replaceOrcaTurn;
  sendToOrcaWorkerWithRuntime: typeof sendToOrcaWorkerWithRuntime;
  archiveOrcaWorker: typeof archiveOrcaWorker;
  createOrcaWorkerWithRuntime: typeof createOrcaWorkerWithRuntime;
  endOrcaTeam: typeof endOrcaTeam;
  focusOrcaWorker: typeof focusOrcaWorker;
  isOrcaWorkerSession: typeof isOrcaWorkerSession;
  orcaTeamsByLead: typeof orcaTeamsByLead;
  orcaWorkerCreationPrefs: typeof orcaWorkerCreationPrefs;
  orcaWorkerHardLimit: typeof orcaWorkerHardLimit;
  orcaWorkers: typeof orcaWorkers;
  saveOrcaWorkerCreationPrefs: typeof saveOrcaWorkerCreationPrefs;
  startOrcaTeam: typeof startOrcaTeam;
  updateOrcaWorkerIdentity: typeof updateOrcaWorkerIdentity;
  updateWorkerById: typeof updateWorkerById;
  validateOrcaWorktreeName: typeof validateOrcaWorktreeName;
  workersForLead: typeof workersForLead;
  // app/coreSignals, soloLaunchSettings, soloTurnActions, workspaceActions
  capabilitiesByEngine: typeof capabilitiesByEngine;
  connectionMode: typeof connectionMode;
  credentials: typeof credentials;
  ensureRightSidebarVisible: typeof ensureRightSidebarVisible;
  firstMessageAt: typeof firstMessageAt;
  loadedMessages: typeof loadedMessages;
  messageCount: typeof messageCount;
  messagesBySession: typeof messagesBySession;
  readAhead: typeof readAhead;
  refreshCurrentCredentials: typeof refreshCurrentCredentials;
  sessionWorkdir: typeof sessionWorkdir;
  sessions: typeof sessions;
  syncRealPersistence: typeof syncRealPersistence;
  tasksContaining: typeof tasksContaining;
  workspaces: typeof workspaces;
  modelIdsOf: typeof modelIdsOf;
  orcaRuntime: typeof orcaRuntime;
  isSessionActivelyStreaming: typeof isSessionActivelyStreaming;
  resumeQueuedDrain: typeof resumeQueuedDrain;
  sendSoloMessage: typeof sendSoloMessage;
  steerActiveTurn: typeof steerActiveTurn;
  steerQueuedMessageAction: typeof steerQueuedMessageAction;
  stopStreaming: typeof stopStreaming;
  archiveSoloSession: typeof archiveSoloSession;
  renameSession: typeof renameSession;
}

let activeHost: DesktopToolsHost | null = null;

export function registerDesktopToolsHost(host: DesktopToolsHost): void {
  activeHost = host;
}

export function desktopToolsHost(): DesktopToolsHost {
  if (!activeHost) {
    throw new Error("DesktopToolsHost not registered: call ensureDesktopToolsHostRegistered() before invoking desktop tools");
  }
  return activeHost;
}
