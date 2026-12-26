/**
 * [INPUT]:  A worker's agent that wants to reach its Lead.
 * [OUTPUT]: The set `orca_worker_bridge`: report, ask, read what the Lead talked about, change a report that waits.
 * [POS]:    `src/desktop-tools/`. Upstream: `orca-workflow/src/orca-bridge-mcp.ts`.
 */
import type { Conversation, ToolProvider } from "../agent/desktop/providers";
import { done, failed } from "../agent/desktop/toolServer";
import type { OrcaTeam, OrcaWorker } from "../state/orcaStore";
import { desktopToolsHost } from "./hostBridge";
import type { SoloMessage } from "../transport/types";
import { WORKER_PROMPT } from "./definitions/orcaPrompts";
import { orcaWorkerDefinitions } from "./definitions/orcaWorker";
import { bodyOf, leadQueue, writeToLead } from "./orcaTeam";
import { toolSet } from "./toolSet";

const HISTORY_PAGE = 20;
const MAX_MESSAGE = 8_000;

export function membershipOf(sessionId: string): { worker: OrcaWorker; team: OrcaTeam } | null {
  const { orcaTeamsByLead, orcaWorkers } = desktopToolsHost();
  const worker = orcaWorkers().find((item) => item.sessionId === sessionId && !item.archived);
  const team = worker && Object.values(orcaTeamsByLead()).find((item) => item.id === worker.teamId && item.status === "active");
  return team ? { worker, team } : null;
}

const shown = (message: SoloMessage): boolean => !message.systemCard && Boolean(message.content.trim());
const lastReply = (sessionId: string): SoloMessage | undefined => (desktopToolsHost().messagesBySession()[sessionId] ?? []).findLast((message) => message.role === "assistant" && shown(message));

function openTools({ sessionId }: Conversation) {
  const { isSessionActivelyStreaming, messagesBySession, queuedMessagesBySession, sessions, updateWorkerById } = desktopToolsHost();
  /** The worker's id is asked for because Codex shares its tools between conversations; ours are per conversation. */
  const own = (input: Record<string, unknown>) => {
    const membership = membershipOf(sessionId);
    if (!membership) throw new Error("这个 Worker 已不在协同中。");
    if (input.worker_id !== membership.worker.id) throw new Error(`worker identity mismatch: your worker_id is ${membership.worker.id}`);
    return { ...membership, lead: membership.team.leadSessionId };
  };
  const status = (lead: string) => ({
    status: isSessionActivelyStreaming(lead) ? "running" : "idle",
    session_status: isSessionActivelyStreaming(lead) ? "running" : "ready",
    idle_ms: Math.max(0, Date.now() - (sessions().find((item) => item.id === lead)?.updatedAt ?? Date.now())),
  });
  const reports = (lead: string, workerId: string) =>
    (queuedMessagesBySession()[lead] ?? []).flatMap((item, index) =>
      item.origin?.workerId === workerId ? [{ queued_message_id: item.id, position: index + 1, content: bodyOf(item), consuming: false }] : [],
    );

  return toolSet(orcaWorkerDefinitions, {
    async send_to_lead(input) {
      const { worker, lead } = own(input);
      const earlier = reports(lead, worker.id);
      const sent = await writeToLead(lead, worker, String(input.message), input.delivery === "steer" ? "steer" : "queue");
      if (!sent) return failed("Lead 的任务已不存在或已归档。", "LEAD_NOT_FOUND");
      // The Lead has heard from it; what the turn ends with needs no second message.
      updateWorkerById(worker.id, (w) => ({ ...w, owesReport: false }));
      return done({
        ...(sent.queued ? { queued: true, queued_message_id: sent.id, ...(earlier.length > 0 ? { earlier_queued_reports: earlier } : {}) } : {}),
        ...(sent.queued && sent.missed ? { steer_fallback_reason: "INPUT_BOUNDARY_BUSY" } : {}),
        ...(!sent.queued && sent.steered ? { steered: true } : {}),
        worker_id: worker.id,
        lead_session_id: lead,
      });
    },
    get_lead_queue_status(input) {
      const { worker, lead } = own(input);
      return done({ messages: reports(lead, worker.id) });
    },
    update_queued_report(input) {
      const { worker, lead } = own(input);
      const id = String(input.queued_message_id);
      return leadQueue(lead, worker.id).update(id, String(input.message)) ?? done({ queued_message_id: id });
    },
    cancel_queued_report(input) {
      const { worker, lead } = own(input);
      const id = String(input.queued_message_id);
      if (reports(lead, worker.id).length < 2) return failed("The final queued report must stay in the Lead queue. Update it instead.", "INVALID_ARGS");
      return leadQueue(lead, worker.id).cancel(id) ?? done({ queued_message_id: id });
    },
    merge_queued_reports(input) {
      const { worker, lead } = own(input);
      const ids = input.queued_message_ids as string[];
      return leadQueue(lead, worker.id).merge(ids, String(input.message)) ?? done({ queued_message_id: ids[0] });
    },
    read_lead_history(input) {
      const { worker, lead } = own(input);
      const messages = (messagesBySession()[lead] ?? []).filter(shown);
      const end = input.cursor === undefined ? messages.length : messages.findIndex((message) => message.id === input.cursor);
      if (end < 0) return failed("The cursor is no longer valid. Start again without one.", "INVALID_ARGS");
      const start = Math.max(0, end - Number(input.limit ?? HISTORY_PAGE));
      return done({
        worker_id: worker.id,
        lead_session_id: lead,
        messages: messages.slice(start, end).map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content.length > MAX_MESSAGE ? `${message.content.slice(0, MAX_MESSAGE)}…` : message.content,
          created_at: new Date(message.createdAt).toISOString(),
        })),
        next_cursor: start > 0 ? messages[start]!.id : null,
      });
    },
    read_lead(input) {
      const { worker, lead } = own(input);
      return done({ worker_id: worker.id, lead_session_id: lead, ...status(lead), result: lastReply(lead)?.content ?? "" });
    },
    lead_status(input) {
      const { worker, lead } = own(input);
      return done({ worker_id: worker.id, lead_session_id: lead, ...status(lead) });
    },
  });
}

export const orcaWorkerTools: ToolProvider = {
  name: "orca_worker_bridge",
  offer(conversation) {
    const membership = membershipOf(conversation.sessionId);
    if (!membership) return null;
    const { worker, team } = membership;
    const values: Record<string, string> = { workerId: worker.id, sessionId: worker.sessionId, teamId: team.id, leadSessionId: team.leadSessionId };
    return { instructions: WORKER_PROMPT.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole) };
  },
  open: openTools,
};
