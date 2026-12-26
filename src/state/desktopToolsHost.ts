/**
 * [INPUT]:  L4 reactive state and action modules in `src/state/*`.
 * [OUTPUT]: `ensureDesktopToolsHostRegistered` wiring concrete state bindings into `src/desktop-tools/hostBridge.ts` (L4 -> L5).
 * [POS]:    `src/state/`, lazy-loaded alongside `src/desktop-tools/index.ts` from `AppRoot.tsx` (never eager).
 */
import { registerDesktopToolsHost } from "../desktop-tools/hostBridge";
import { patchAutomation, removeAutomation, runAutomationNow } from "./app/automationActions";
import {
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
} from "./app/coreSignals";
import { modelIdsOf, orcaRuntime } from "./app/soloLaunchSettings";
import {
  isSessionActivelyStreaming,
  resumeQueuedDrain,
  sendSoloMessage,
  steerActiveTurn,
  steerQueuedMessageAction,
  stopStreaming,
} from "./app/soloTurnActions";
import { archiveSoloSession, renameSession } from "./app/workspaceActions";
import { checkComputerDriver } from "./computerDriverStore";
import { askAboutFeedback } from "./feedbackDraftStore";
import { createAutomationAction, soloAutomations } from "./m3Store";
import { ensureModelCatalog } from "./modelCatalogStore";
import { whereTaskIsOpen } from "./openTask";
import { formatOrcaMessage, readOrcaMessage } from "./orcaMessages";
import {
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
} from "./orcaStore";
import { onOrcaReport, replaceOrcaTurn, sendToOrcaWorkerWithRuntime } from "./orcaTurns";
import {
  assertPreRunHookCommandSyntax,
  classifyPreRunHookExit,
  nextIntervalAt,
  runOfTurn,
  schedulerPreRunHooks,
  schedulerRuns,
  setRunAttention,
  setSchedulePreRunHook,
} from "./schedulerHostStore";
import { customMcpServers, removeCustomMcpServer, saveCustomMcpServer } from "./settingsP1Store";
import {
  enqueueFollowUpMessage,
  queuePausedBySession,
  queuedMessagesBySession,
} from "./soloInteractionStore";
import {
  createTaskTag,
  sessionTagIds,
  tagsForSession,
  taskTags,
  toggleSessionTag,
} from "./taskTagsStore";

let registered = false;

export function ensureDesktopToolsHostRegistered(): void {
  if (registered) return;
  registered = true;
  registerDesktopToolsHost({
    checkComputerDriver,
    customMcpServers,
    removeCustomMcpServer,
    saveCustomMcpServer,
    askAboutFeedback,
    whereTaskIsOpen,
    ensureModelCatalog,
    createTaskTag,
    sessionTagIds,
    tagsForSession,
    taskTags,
    toggleSessionTag,
    createAutomationAction,
    soloAutomations,
    patchAutomation,
    removeAutomation,
    runAutomationNow,
    assertPreRunHookCommandSyntax,
    classifyPreRunHookExit,
    nextIntervalAt,
    runOfTurn,
    schedulerPreRunHooks,
    schedulerRuns,
    setRunAttention,
    setSchedulePreRunHook,
    enqueueFollowUpMessage,
    queuePausedBySession,
    queuedMessagesBySession,
    formatOrcaMessage,
    readOrcaMessage,
    onOrcaReport,
    replaceOrcaTurn,
    sendToOrcaWorkerWithRuntime,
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
    modelIdsOf,
    orcaRuntime,
    isSessionActivelyStreaming,
    resumeQueuedDrain,
    sendSoloMessage,
    steerActiveTurn,
    steerQueuedMessageAction,
    stopStreaming,
    archiveSoloSession,
    renameSession,
  });
}
