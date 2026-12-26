/**
 * [INPUT]:  The sets of tools other parts of this client offer (`src/desktop-tools/`).
 * [OUTPUT]: Which of them a conversation gets, what its agent is told about them, and the tools themselves once the
 *           conversation has its session on the server.
 * [POS]:    `src/agent/desktop/`. The agents know nothing of tasks, workers or schedules; whoever does registers here.
 */
import type { BuiltinToolsState } from "../../state/settingsP1Store";
import type { AgentEngine } from "../../transport/types";
import type { ProjectFiles } from "../browser/browserFiles";
import { proxyArgs, type ToolServer } from "./toolServer";

export interface Conversation {
  /** Of this client, not of the server. */
  sessionId: string;
  engine: AgentEngine;
  workspaceRootUri: string;
  tools: BuiltinToolsState;
}

export interface ToolProvider {
  /** How the agent knows the set; permission rules and prompts name it too. */
  name: string;
  /** Set when a program of the server has the tools already and only asks this computer for some of them. */
  asked?: true;
  /** What `node` runs on the server for the set; the program that passes everything on when left out. */
  program?: readonly string[];
  /** `null` keeps the set away from the conversation. */
  offer(conversation: Conversation): { instructions?: string } | null;
  open(conversation: Conversation, project?: ProjectFiles): ToolServer;
}

const providers = new Map<string, ToolProvider>();
let desktopToolsLoader: (() => Promise<void>) | null = null;
let desktopToolsLoaded = false;
let desktopToolsInflight: Promise<void> | null = null;

export function setDesktopToolsLoader(loader: () => Promise<void>): void {
  desktopToolsLoader = loader;
}

export async function ensureDesktopToolsLoaded(): Promise<void> {
  if (desktopToolsLoaded || !desktopToolsLoader) return;
  if (!desktopToolsInflight) {
    desktopToolsInflight = desktopToolsLoader()
      .then(() => {
        desktopToolsLoaded = true;
      })
      .catch((err) => {
        desktopToolsInflight = null;
        throw err;
      });
  }
  await desktopToolsInflight;
}

export function provideTools(provider: ToolProvider): void {
  providers.set(provider.name, provider);
}

export interface OfferedTools {
  /** What the server has to mount, by name: the arguments of `node`. */
  programs: Record<string, readonly string[]>;
  instructions: string[];
  /** Another key means the running agent was started with other tools. */
  key: string;
  open(project?: ProjectFiles): Map<string, ToolServer>;
}

export function offeredTools(conversation: Conversation | null): OfferedTools {
  const offered = conversation
    ? [...providers.values()].flatMap((provider) => {
        const offer = provider.offer(conversation);
        return offer ? [{ provider, instructions: offer.instructions }] : [];
      })
    : [];
  const instructions = offered.flatMap((entry) => (entry.instructions ? [entry.instructions] : []));
  return {
    programs: Object.fromEntries(offered.filter((entry) => !entry.provider.asked).map(({ provider }) => [provider.name, provider.program ?? proxyArgs(provider.name)])),
    instructions,
    key: [...offered.map((entry) => entry.provider.name), ...instructions].join("\n"),
    open: (project) => new Map(offered.map(({ provider }) => [provider.name, provider.open(conversation!, project)])),
  };
}
