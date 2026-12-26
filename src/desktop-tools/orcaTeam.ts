/**
 * [INPUT]:  The Solo session of a Lead, its workers and the queues of both.
 * [OUTPUT]: What the tools of the Lead and of its workers have in common: where the team works, writing to the Lead,
 *           and what its queue holds.
 * [POS]:    `src/desktop-tools/`.
 */
import { reportSilentError } from "../utils/diagnostics";
import type { OrcaWorker } from "../state/orcaStore";
import type { OrcaReport } from "../state/orcaTurns";
import type { QueuedFollowUpItem } from "../state/soloInteractionStore";
import { desktopToolsHost } from "./hostBridge";
import { queueEditor } from "./messageQueue";

/** `folder` is the Lead's own, which may be a worktree; a new worktree has to come from the project. */
export function placeOf(leadSessionId: string): { id: string; rootUri: string; folder: string; branch?: string } | null {
  const { sessions, sessionWorkdir, workspaces } = desktopToolsHost();
  const session = sessions().find((item) => item.id === leadSessionId);
  const project = session && workspaces().find((item) => item.id === session.workspaceId);
  return project
    ? { id: project.id, rootUri: project.rootUri, folder: sessionWorkdir(session, project), ...(session.worktreeBranch ? { branch: session.worktreeBranch } : {}) }
    : null;
}

export type Delivered = { queued: false; steered?: boolean } | { queued: true; id: string; missed: boolean };

/** Reaches the Lead now, or waits behind what it does. `null` when its task is gone. */
export async function writeToLead(leadSessionId: string, worker: OrcaWorker, body: string, delivery: "queue" | "steer" = "queue"): Promise<Delivered | null> {
  const {
    enqueueFollowUpMessage,
    formatOrcaMessage,
    isSessionActivelyStreaming,
    queuePausedBySession,
    queuedMessagesBySession,
    resumeQueuedDrain,
    sendSoloMessage,
    sessions,
    steerActiveTurn,
  } = desktopToolsHost();
  const lead = sessions().find((item) => item.id === leadSessionId);
  if (!lead || lead.archived) return null;
  const text = formatOrcaMessage({ from: "worker", body, workerId: worker.id, role: worker.role });
  const busy = isSessionActivelyStreaming(leadSessionId);
  if (busy && delivery === "steer") {
    const steered = await steerActiveTurn(text, [], leadSessionId).catch((err: unknown) => {
      reportSilentError("orca.steerLead", err);
      return false;
    });
    if (steered) return { queued: false, steered: true };
  }
  const waiting = (queuedMessagesBySession()[leadSessionId] ?? []).length > 0;
  if (busy || waiting) {
    const item = enqueueFollowUpMessage(leadSessionId, text, { kind: "orca", label: worker.label, workerId: worker.id });
    if (!isSessionActivelyStreaming(leadSessionId) && !queuePausedBySession()[leadSessionId]) resumeQueuedDrain(leadSessionId);
    return { queued: true, id: item.id, missed: busy && delivery === "steer" };
  }
  // Its start takes a while, and what goes wrong there is shown in the task itself.
  void sendSoloMessage(text, { sessionId: leadSessionId, independent: true, literalText: true, background: true, attachments: [] }).catch((err) =>
    reportSilentError("orca.writeToLead", err),
  );
  return { queued: false };
}

export function deliverOrcaReports(): void {
  desktopToolsHost().onOrcaReport(({ leadSessionId, worker, text }: OrcaReport) => {
    void writeToLead(leadSessionId, worker, text);
  });
}

const orcaItem = (item: QueuedFollowUpItem): boolean => item.origin?.kind === "orca";
export const bodyOf = (item: QueuedFollowUpItem): string => desktopToolsHost().readOrcaMessage(item.text)?.body ?? item.text;

/** What waits for the Lead; a worker may only change its own reports, the Lead only what its workers wrote. */
export function leadQueue(leadSessionId: string, workerId?: string) {
  const { formatOrcaMessage, queuedMessagesBySession, readOrcaMessage } = desktopToolsHost();
  return queueEditor<QueuedFollowUpItem>({
    read: () => queuedMessagesBySession()[leadSessionId] ?? [],
    write: (items) => queuedMessagesBySession.set({ ...queuedMessagesBySession(), [leadSessionId]: items }),
    mine: (item) => orcaItem(item) && (workerId === undefined || item.origin?.workerId === workerId),
    withText: (item, body) => ({ ...item, text: formatOrcaMessage({ ...(readOrcaMessage(item.text) ?? { from: "worker" }), body }) }),
    foreign: { code: "NOT_ORCA_MESSAGE", hint: "这条消息不是协同消息，只能由用户自己处理。" },
  });
}
