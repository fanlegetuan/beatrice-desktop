/**
 * [INPUT]:  A project and the account's memory on the server.
 * [OUTPUT]: `memoryScope`, the name of a project's part of it, the same one the Electron client uses; `readMemoryIndex`, what an agent is
 *           shown of it when it starts; `readMemories`, all of it.
 * [POS]:    `src/agent/`. Upstream: `maker-core/src/memory/storage.ts` (`buildMemoryScopeKey`), `maker-host/server-memory.ts`.
 */
import { parseSshProjectWorkingDir } from "../protocol/awbProfile";
import { reportSilentError } from "../utils/diagnostics";
import { nodeRpc, type RefreshTokenFn } from "../transport/nodeClient";
import type { AwbSessionCredentials } from "../transport/types";

export function memoryScope(rootUri: string): string {
  return `ssh:${encodeURIComponent(parseSshProjectWorkingDir(rootUri)?.host ?? "awb")}:${rootUri}`;
}

export interface MemoryRecord {
  filename: string;
  frontmatter: { title: string; description: string; type: string; updatedAt: string };
  body: string;
}

export interface MemoryPart {
  scope: string;
  records: MemoryRecord[];
}

export async function readMemories(creds: AwbSessionCredentials, refreshToken?: RefreshTokenFn): Promise<MemoryPart[]> {
  const res = await nodeRpc<{ partitions?: MemoryPart[] }>(creds, "memory", { op: "export" }, refreshToken);
  return Array.isArray(res.partitions) ? res.partitions : [];
}

const asFile = ({ filename, frontmatter, body }: MemoryRecord): { filename: string; content: string } => ({
  filename,
  // Quoted as JSON a value is valid YAML as well.
  content: `---\n${Object.entries(frontmatter).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n${body.trim()}\n`,
});

/** Earlier versions of this client named the parts by the project alone, where nobody else looked. */
async function adoptOldParts(creds: AwbSessionCredentials, refreshToken?: RefreshTokenFn): Promise<void> {
  const old = (await readMemories(creds, refreshToken)).filter((part) => /^(awb|ssh):\/\//.test(part.scope) && part.records.length > 0);
  for (const part of old) {
    await nodeRpc(creds, "memory", { op: "import", partitions: [{ scope: memoryScope(part.scope), files: part.records.map(asFile) }] }, refreshToken);
    for (const { filename } of part.records) await nodeRpc(creds, "memory", { op: "delete", scope: part.scope, filename }, refreshToken);
  }
}

const adopted = new Map<string, Promise<void>>();

/** `null`: it cannot be read now, and the agent had better not be told about it. */
export async function readMemoryIndex(creds: AwbSessionCredentials, rootUri: string, refreshToken?: RefreshTokenFn): Promise<string | null> {
  const account = `${creds.nodeUrl}\n${creds.userId}`;
  try {
    let moving = adopted.get(account);
    if (!moving) {
      moving = adoptOldParts(creds, refreshToken).catch((err) => {
        adopted.delete(account);
        reportSilentError("agent.memory.adopt", err);
      });
      adopted.set(account, moving);
    }
    await moving;
    const res = await nodeRpc<{ index?: unknown }>(creds, "memory", { op: "index", scope: memoryScope(rootUri) }, refreshToken);
    return typeof res.index === "string" ? res.index : "";
  } catch (err) {
    reportSilentError("agent.memory.index", err);
    return null;
  }
}
