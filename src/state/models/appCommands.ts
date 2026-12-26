/**
 * [INPUT]:  Active engine and task context (whether a materialized session exists and whether it is a side chat).
 * [OUTPUT]: The commands of the app and agent builtins, plus localized descriptions, for the `/` palette and `/help`.
 * [POS]:    `src/state/models/appCommands.ts`, re-exported by `src/components/new-chat/appCommands.ts`.
 *           Handlers live in `state/app/{soloSlashCommands,soloTurnActions,taskCommands}.ts`.
 */
import { tr, trVars } from "../../i18n";
import type { AgentEngine } from "../../transport/types";

export const APP_COMMAND_NAMES = ["help", "clear", "cmd", "goal", "issue", "jump-session", "learn", "plan", "pwd", "review", "savepoint", "side", "status", "workflows"] as const;
export const AGENT_COMMAND_NAMES = ["compact", "context", "cost"] as const;

export const DESKTOP_BASE_COMMAND_NAMES = [
  "clear",
  "cmd",
  "goal",
  "help",
  "issue",
  "jump-session",
  "learn",
  "pwd",
  "review",
  "savepoint",
  "status",
  "workflows",
] as const;

export function getDesktopCommandNames(opts: {
  engine: AgentEngine;
  hasSession: boolean;
  isSideChat: boolean;
}): string[] {
  const composerPrefix: string[] = [
    ...(opts.hasSession && !opts.isSideChat ? ["side"] : []),
    "plan",
  ];
  const base: string[] = [
    ...DESKTOP_BASE_COMMAND_NAMES,
    ...(opts.engine === "codex" && opts.hasSession ? ["compact"] : []),
  ].sort((a, b) => a.localeCompare(b));
  return [...composerPrefix, ...base];
}

export function getAgentBuiltinCommandNames(engine: AgentEngine): string[] {
  if (engine === "codex") return ["cost"];
  return ["compact", "context", "cost"];
}

export const describeCommand = (
  name: string,
  kind?: "desktop" | "app" | "agent-builtin" | "agent",
): string => {
  if (name === "side") return tr("rightSidebar.tabs.sideChat.commandDescription");
  if (name === "plan") return tr("planMode.menuItem");
  if (name === "compact" && (kind === "desktop" || kind === "app")) {
    return tr("ccAgent.sidebar.sessionMenu.compact");
  }
  return trVars(`commandPalette.commands.${name}`, { appTitle: tr("app.title") });
};
