/**
 * Solo automations: hands a schedule's prompt to a session without disturbing what is on screen,
 * and runs the schedules that have come due.
 *
 * [INPUT]:  `schedulerHostStore.ts` (runs), `soloTurnActions.ts` (sending), `m3Store.ts` (automations).
 * [OUTPUT]: `runAutomationInSolo`, `runAutomationNow`, `runDueAutomations`, `runWebhookAutomation`, `patchAutomation`, `removeAutomation`.
 * [POS]:    Used by `AppRoot.tsx` (timer), `AutomationsView.tsx` (page) and `src/desktop-tools/schedulerTools.ts`.
 */
import { normalizeSessionControlsForEngine } from "../models/composerControlsModel";
import { showToast } from "../../utils/toast";
import { trVars } from "../../i18n";
import { withWebhook, type WebhookWish } from "../../protocol/soloWebhook";
import type { SoloAutomationItem, SoloSessionItem } from "../../transport/types";
import { persistSoloAutomations, soloAutomations } from "../m3Store";
import {
  completeSchedulerRun,
  dropLostRuns,
  handRunToSession,
  resolveAutomationDefaultModel,
  runScheduleInHost,
  runSchedulerTickAt,
  schedulerRuns,
  setSchedulePreRunHook,
  type AgentPromptDispatchResult,
  type SchedulerRunRecord,
  type SchedulerRunStatus,
} from "../schedulerHostStore";
import { queuedMessagesBySession } from "../soloInteractionStore";
import {
  capabilitiesByEngine,
  connectionMode,
  credentials,
  messagesBySession,
  refreshCurrentCredentials,
  sessions,
  syncRealPersistence,
  workspaces,
} from "./coreSignals";
import { isSessionActivelyStreaming, sendSoloMessage } from "./soloTurnActions";
import { selectSoloSession } from "./workspaceActions";

let sessionSeq = 0;

/** Forgets an automation with its check; what it has started goes on. */
export function removeAutomation(id: string): void {
  soloAutomations.update((list) => list.filter((a) => a.id !== id));
  setSchedulePreRunHook(id, "");
  persistSoloAutomations();
}

/** Other times count from now on; for the webhook only what the user can say of it is taken from `patch`. */
export function patchAutomation(id: string | undefined, patch: Omit<Partial<SoloAutomationItem>, "webhook"> & { webhook?: WebhookWish }): void {
  if (!id) return;
  const changed = (a: SoloAutomationItem): SoloAutomationItem => {
    const next = { ...a, ...patch };
    const anew = next.intervalMs !== undefined && (next.intervalMs !== a.intervalMs || (next.enabled && !a.enabled));
    return withWebhook(a, anew ? { ...next, intervalFrom: Date.now() } : next);
  };
  soloAutomations.update((list) => list.map((a) => (a.id === id ? changed(a) : a)));
  persistSoloAutomations();
}

/** Still ahead or under way in its session. */
function isRunLive(sessionId: string, status: SchedulerRunStatus, prompt: string): boolean {
  if (status === "running") return isSessionActivelyStreaming(sessionId);
  return (queuedMessagesBySession()[sessionId] ?? []).some((q) => q.text.trim() === prompt);
}

export async function runAutomationInSolo(
  auto: Pick<SoloAutomationItem, "name" | "workspaceUri" | "engine" | "prompt"> & Partial<SoloAutomationItem>,
  opts?: { navigate?: boolean; dispatchOnly?: boolean; runId?: string },
): Promise<AgentPromptDispatchResult> {
  const keepsSession = auto.runSessionMode === "persistent" || auto.runSessionMode === "bound";
  const reused = keepsSession ? sessions().find((s) => s.id === auto.boundSessionId) ?? null : null;
  const bound = auto.runSessionMode === "bound" ? reused : null;
  if (auto.runSessionMode === "bound" && !bound) {
    patchAutomation(auto.id, { enabled: false });
    showToast({ title: trVars("auto.boundMissingPaused", { name: auto.name }), tone: "error" });
    return {
      status: "failed",
      output: `Bound session "${auto.boundSessionId ?? ""}" no longer exists; automation paused.`,
    };
  }
  const workspace = workspaces().find((w) => w.rootUri === auto.workspaceUri);
  if (!reused && !workspace) {
    return { status: "failed", output: `Workspace ${auto.workspaceUri} is not available.` };
  }

  const engine = bound?.engine ?? auto.engine;
  const caps = capabilitiesByEngine()[engine];
  const controls = normalizeSessionControlsForEngine({
    prevPermissionMode: reused?.permissionMode ?? "default",
    prevEffort: auto.effort?.trim() || reused?.effort,
    prevFastMode: Boolean(auto.fastMode),
    targetEngine: engine,
    capabilities: caps,
  });
  const model =
    bound && !auto.model?.trim() ? bound.model : (resolveAutomationDefaultModel(engine, caps, auto.model) ?? controls.model);
  const session: SoloSessionItem = {
    ...(reused ?? { id: `sess-auto-${Date.now()}-${++sessionSeq}`, workspaceId: workspace!.id, title: auto.name, pinned: false }),
    archived: false,
    engine,
    model,
    permissionMode: controls.permissionMode,
    effort: controls.effort,
    fastMode: controls.fastMode,
    updatedAt: Date.now(),
  };
  if (reused) {
    sessions.set(sessions().map((s) => (s.id === session.id ? session : s)));
  } else {
    sessions.set([session, ...sessions()]);
    messagesBySession.set({ ...messagesBySession(), [session.id]: [] });
  }
  syncRealPersistence(session.id);
  patchAutomation(auto.id, {
    lastRunAt: new Date().toISOString(),
    ...(keepsSession ? { boundSessionId: session.id } : {}),
  });
  if (opts?.navigate !== false) selectSoloSession(session.id);

  const base = { sessionId: session.id, resolvedModel: model };
  if (opts?.dispatchOnly) {
    return { ...base, status: "queued", output: `Queued scheduled agent session (${model}): ${auto.prompt}` };
  }
  const prompt = auto.silentIfNoop
    ? `${auto.prompt}\n\n[If there are no actionable changes or findings, reply briefly with "NOOP".]`
    : auto.prompt;
  const runId = opts?.runId;
  if (runId) handRunToSession(runId, session.id, prompt);
  // A busy session keeps the prompt for after its current turn; it must not steer that turn.
  await sendSoloMessage(prompt, {
    sessionId: session.id,
    literalText: true,
    independent: true,
    background: true,
    delivery: "queue",
  });
  if (connectionMode() !== "real") {
    return { ...base, status: "success", output: `Completed demo agent run (${model}): ${auto.prompt}` };
  }
  let run = schedulerRuns().find((r) => r.id === runId);
  if (run?.status === "queued" && !isRunLive(session.id, "queued", prompt.trim())) {
    run = completeSchedulerRun(run.id, "failed", "The session did not take the message.") ?? run;
  }
  const status = run?.status ?? "queued";
  return {
    ...base,
    status,
    output: status === "queued" || status === "running" ? `Scheduled agent run (${model}): ${auto.prompt}` : run?.output,
  };
}

/** Runs one automation at the user's request; it does not use up a run-once schedule. */
export function runAutomationNow(item: SoloAutomationItem, navigate = false): Promise<SchedulerRunRecord> {
  patchAutomation(item.id, { lastRunAt: new Date().toISOString() });
  return runScheduleInHost(item, {
    mode: connectionMode(),
    creds: credentials(),
    refreshToken: refreshCurrentCredentials,
    clockSource: "manual",
    enqueueAgentPrompt: (_prompt, _name, runId) => runAutomationInSolo(item, { navigate, runId }),
  });
}

/** Closes runs that nothing carries on any more. */
export const dropRunsWithoutSession = (): void => dropLostRuns(isRunLive);

/** Runs one because an event came in, under the id the server knows the run by. */
export function runWebhookAutomation(item: SoloAutomationItem, runId: string): Promise<SchedulerRunRecord> {
  patchAutomation(item.id, { lastRunAt: new Date().toISOString() });
  return runScheduleInHost(item, {
    mode: connectionMode(),
    creds: credentials(),
    refreshToken: refreshCurrentCredentials,
    clockSource: "webhook",
    runId,
    enqueueAgentPrompt: (_prompt, _name, id) => runAutomationInSolo(item, { navigate: false, runId: id }),
  });
}

export function runDueAutomations(now = new Date()): Promise<SchedulerRunRecord[]> {
  dropLostRuns(isRunLive);
  return runSchedulerTickAt(now, soloAutomations(), {
    mode: connectionMode(),
    creds: credentials(),
    refreshToken: refreshCurrentCredentials,
    clockSource: "wall-clock",
    onFired: (item) =>
      patchAutomation(item.id, { lastRunAt: now.toISOString(), ...(item.runOnce ? { enabled: false } : {}) }),
    enqueueAgentPrompt: (item, runId) => runAutomationInSolo(item, { navigate: false, runId }),
  });
}
