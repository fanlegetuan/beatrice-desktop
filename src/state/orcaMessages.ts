/**
 * [INPUT]:  -
 * [OUTPUT]: How the Lead and its workers write to each other, and how such a message is recognised again: the texts are
 *           all the agents see, so they are the same as upstream's.
 * [POS]:    `src/state/`. Upstream: `orca-workflow/src/orca-bridge-mcp.ts` (`formatAgentMessage`).
 */
export interface OrcaMessage {
  from: "lead" | "worker";
  body: string;
  workerId?: string;
  role?: string;
}

const NOTE = "\n\n---\n(Bridge note: your worker_id for tool calls is ";

export function formatOrcaMessage(message: OrcaMessage): string {
  if (message.from === "lead") return `[From Orca Lead]\n${message.body}${message.workerId ? `${NOTE}${message.workerId}.)` : ""}`;
  const role = message.role ? `, role=${message.role}` : "";
  return `[From Orca Worker]${message.workerId ? `\n(Worker identity: worker_id=${message.workerId}${role}.)` : ""}\n${message.body}`;
}

export function readOrcaMessage(text: string): OrcaMessage | null {
  if (text.startsWith("[From Orca Lead]\n")) {
    const [body = "", note] = text.slice("[From Orca Lead]\n".length).split(NOTE);
    return { from: "lead", body, ...(note ? { workerId: note.replace(/\.\)\s*$/, "") } : {}) };
  }
  const worker = /^\[From Orca Worker\](?:\n\(Worker identity: worker_id=([^,)\n]+?)(?:, role=([^\n]*?))?\.\))?\n/.exec(text);
  if (!worker) return null;
  return { from: "worker", body: text.slice(worker[0].length), ...(worker[1] ? { workerId: worker[1] } : {}), ...(worker[2] ? { role: worker[2] } : {}) };
}
