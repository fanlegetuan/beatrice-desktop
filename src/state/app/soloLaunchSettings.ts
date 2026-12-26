/**
 * [INPUT]:  The settings of the user that agents are started with.
 * [OUTPUT]: `soloRuntimePrefs`, and `orcaRuntime`: what a worker of a team needs to run in a project.
 * [POS]:    `src/state/app/`, for whoever starts an agent: the task itself, the workers panel, the Lead's tools.
 */
import type { SoloRuntimePreferences } from "../../agent/agentManager";
import { compactionPct, silentEncryptedRetryEnabled } from "../models/settingsAdvancedBatchModel";
import type { AgentEngine, SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import { appendReferenceDirsToSystemPrompt, claudeMemoryEnabled, codexMemoryEnabled, memoryEnabled, referenceDirsByWorkspace, subagentModel, userSystemPrompt } from "../m3Store";
import type { OrcaRuntime } from "../orcaTurns";
import { builtinToolsState, customMcpServers } from "../settingsP1Store";
import { ensureModelCatalog, serverModelIds, serverModelWindows } from "../modelCatalogStore";
import { capabilitiesByEngine, connectionMode, credentials, refreshCurrentCredentials } from "./coreSignals";

export function soloRuntimePrefs(): SoloRuntimePreferences {
  return {
    compactionPct: compactionPct(),
    memoryEnabled: memoryEnabled(),
    claudeMemoryEnabled: claudeMemoryEnabled(),
    codexMemoryEnabled: codexMemoryEnabled(),
    subagentModel: subagentModel(),
    builtinTools: builtinToolsState(),
    silentEncryptedRetry: silentEncryptedRetryEnabled(),
  };
}

/** While the server has not told them, asks for them. */
export const modelIdsOf = (engine: AgentEngine): string[] => {
  if (connectionMode() !== "real") return (capabilitiesByEngine()[engine]?.availableModels ?? []).map((model) => model.id);
  void ensureModelCatalog(engine);
  return serverModelIds(engine);
};

/** What an agent of the task is started with, whether or not there is a message for it yet. */
export const launchOf = (session: SoloSessionItem, folder: SoloWorkspaceItem) => ({
  session,
  catalogIds: serverModelIds(session.engine),
  contextWindows: serverModelWindows(session.engine),
  userSystemPrompt: appendReferenceDirsToSystemPrompt(userSystemPrompt(), referenceDirsByWorkspace()[folder.rootUri] ?? []),
  customMcpServers: customMcpServers(),
  claudeBin: capabilitiesByEngine()["claude-code"]?.claudeBin ?? null,
  runtimePrefs: soloRuntimePrefs(),
  refreshToken: refreshCurrentCredentials,
});

export function orcaRuntime(engine: AgentEngine, project: { id: string; rootUri: string } | null | undefined): OrcaRuntime {
  return {
    mode: connectionMode(),
    creds: credentials(),
    workspaceId: project?.id ?? "ws-1",
    workspaceRootUri: project?.rootUri ?? "awb://default",
    catalogIds: modelIdsOf(engine),
    contextWindows: serverModelWindows(engine),
    refreshToken: refreshCurrentCredentials,
    launch: {
      userSystemPrompt: userSystemPrompt(),
      customMcpServers: customMcpServers(),
      claudeBin: capabilitiesByEngine()["claude-code"]?.claudeBin ?? null,
      runtimePrefs: soloRuntimePrefs(),
    },
  };
}
