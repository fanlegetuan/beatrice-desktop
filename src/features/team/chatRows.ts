/**
 * [INPUT]:  The messages of a team chat as the server lists them, and the replies as the engines wrote them.
 * [OUTPUT]: The messages as Solo keeps them, each with the entry of the server it stands for. A reply that is being written is
 *           the last one. What did not change stays the same object.
 * [POS]:    `src/features/team/`, pure. Upstream: `chat/useTeamConversation.ts` (`conversationMessages`).
 */
import { addText } from "../../state/app/replySteps";
import type { SoloMessage, TeamChatMessage } from "../../transport/types";
import { splitChatIssueRef } from "./employeesChatModel";

/** `[@Ann](mention://…)` is read as "@Ann", a skill as "/name". */
const plain = (text: string): string => text.replace(/\[([^\]]*)\]\((?:mention|slash):\/\/[^)]*\)/g, "$1");

export const isFailed = (message: TeamChatMessage): boolean => Boolean(message.failure_reason);

function rowOf(message: TeamChatMessage, reply: SoloMessage | undefined): SoloMessage {
  const at = Date.parse(message.created_at) || 0;
  const bare: SoloMessage = { id: message.id, sessionId: message.chat_id, role: message.role, content: "", createdAt: at };
  if (message.role === "user") return { ...bare, content: plain(splitChatIssueRef(message.content).text) };
  const done = reply?.completedAt ?? at;
  const work: SoloMessage = reply ? { ...reply, id: message.id, streaming: false, completedAt: done } : bare;
  // What a failure says stands in its card.
  if (isFailed(message) || work.content.trim() || !message.content) return work;
  return addText(work, message.content, done);
}

export interface ChatRows {
  messages: SoloMessage[];
  /** By the id of the row; a reply being written has none. */
  entries: ReadonlyMap<string, TeamChatMessage>;
}

/** `running` is the run under way. */
export function createChatRows(): (messages: readonly TeamChatMessage[], replies: ReadonlyMap<string, SoloMessage>, running: string | null) => ChatRows {
  let before = new Map<string, { message: TeamChatMessage; reply: SoloMessage | undefined; row: SoloMessage }>();
  return (messages, replies, running) => {
    const now: typeof before = new Map();
    const entries = new Map<string, TeamChatMessage>();
    for (const message of messages) {
      if (isFailed(message) && message.failure_dismissed) continue;
      const reply = message.role === "assistant" && message.run_id ? replies.get(message.run_id) : undefined;
      const known = before.get(message.id);
      const same = known && known.reply === reply && JSON.stringify(known.message) === JSON.stringify(message);
      now.set(message.id, same ? known : { message, reply, row: rowOf(message, reply) });
      entries.set(message.id, message);
    }
    before = now;
    const rows = [...now.values()].map(({ row }) => row);
    const written = running && !messages.some((message) => message.role === "assistant" && message.run_id === running) ? replies.get(running) : undefined;
    if (written && (written.steps?.length ?? 0) > 0) rows.push({ ...written, id: `run:${running}`, streaming: true });
    return { messages: rows, entries };
  };
}
