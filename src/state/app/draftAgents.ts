/**
 * [INPUT]:  A new task that is being written.
 * [OUTPUT]: `startForDraft`: its agent starts meanwhile, so that the first answer comes sooner; what it returns ends it again if nothing was
 *           sent. `startedBefore`: for the first message, what an agent that is on its way or there is called on the server.
 * [POS]:    `src/state/app/`, used by `NewChatHomeView.tsx` and `soloTurnActions.ts`. Upstream: `cc-agent/awbDraftWarmup.ts`,
 *           `NewMakerDraftRoute.tsx`. If the settings change after the start, the first message starts another one.
 */
import { closeLiveAgent, dispatchRealAgentTurn } from "../../agent/agentManager";
import { reportSilentError } from "../diagnosticsStore";
import { worktreeEnabled } from "../m3Store";
import { ensureModelCatalog, modelOfSession } from "../modelCatalogStore";
import { connectionMode, credentials, getAuthEpoch, isAuthEpochCurrent, registerAccountResetHook, sessions, sessionWorkdir, workspaces } from "./coreSignals";
import { launchOf } from "./soloLaunchSettings";
import { messageCount } from "../messageStore";

/** Not for one that only passes by. */
const AFTER_MS = 400;
export interface StartedAgent {
  serverSessionId: string;
  resumeId?: string | null;
}
const starting = new Map<string, Promise<StartedAgent | null>>();
registerAccountResetHook(() => starting.clear());

const unused = (sessionId: string) => {
  const session = sessions().find((entry) => entry.id === sessionId);
  return session?.ephemeralDraft && !session.pendingBranch && messageCount(sessionId) === 0 ? session : null;
};

async function start(sessionId: string, wanted: () => boolean): Promise<StartedAgent | null> {
  const creds = credentials();
  const engine = unused(sessionId)?.engine;
  if (connectionMode() !== "real" || !creds || !engine) return null;
  await ensureModelCatalog(engine);
  const session = unused(sessionId);
  const folder = workspaces().find((entry) => entry.id === session?.workspaceId);
  // The folder of a worktree is made with the first message; an SSH project may not be reachable.
  if (!wanted() || !session || !folder?.rootUri.startsWith("awb://") || worktreeEnabled()) return null;
  const model = modelOfSession(session);
  if (!model) return null;
  const bound: { agent: StartedAgent | null } = { agent: null };
  await dispatchRealAgentTurn({
    ...launchOf({ ...session, model, serverSessionId: null, resumeId: null }, folder),
    creds,
    workspaceRootUri: sessionWorkdir(session, folder),
    text: "",
    mode: "warm",
    fresh: true,
    isOwned: wanted,
    onSessionBound: ({ serverSessionId, resumeId }) => {
      bound.agent = { serverSessionId, resumeId };
    },
    onEvent: () => {},
  });
  return wanted() ? bound.agent : null;
}

export function startForDraft(sessionId: string): () => void {
  const epoch = getAuthEpoch();
  let left = false;
  const timer = setTimeout(() => {
    if (starting.has(sessionId) || !unused(sessionId)) return;
    const wanted = (): boolean => isAuthEpochCurrent(epoch) && !left;
    starting.set(
      sessionId,
      start(sessionId, wanted).catch((err: unknown) => {
        reportSilentError("solo.startForDraft", err);
        return null;
      }),
    );
  }, AFTER_MS);
  return () => {
    clearTimeout(timer);
    // It answers the message that was sent.
    if (!unused(sessionId)) return;
    left = true;
    if (starting.delete(sessionId)) void closeLiveAgent(sessionId);
  };
}

export async function startedBefore(sessionId: string): Promise<StartedAgent | null> {
  const started = starting.get(sessionId);
  starting.delete(sessionId);
  return (await started) ?? null;
}
